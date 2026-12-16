"""DeepSeek chat adapter (OpenAI-compatible). Mock by default; live only on explicit opt-in.

运行时约定：
- 密钥只从环境变量 `DEEPSEEK_API_KEY` 读取，不写仓库、不写日志、不进异常文案。
- 默认 base URL `https://api.deepseek.com`，默认模型 `deepseek-chat`。
- 只有 `live=True`（CLI 的 `--live`）且密钥存在时才发起真实请求，其余一律走 mock。
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence

DEFAULT_BASE_URL = "https://api.deepseek.com"
DEFAULT_MODEL = "deepseek-chat"
DEFAULT_TIMEOUT = 60.0
DEFAULT_TEMPERATURE = 0.7
DEFAULT_MAX_TOKENS = 2048
MAX_TOKENS_LIMIT = 8192
API_KEY_ENV = "DEEPSEEK_API_KEY"
BASE_URL_ENV = "DEEPSEEK_BASE_URL"
MODEL_ENV = "DEEPSEEK_MODEL"
TIMEOUT_ENV = "DEEPSEEK_TIMEOUT"
MAX_TOKENS_ENV = "DEEPSEEK_MAX_TOKENS"
CHAT_PATH = "/chat/completions"
ERROR_TAIL = 300
MOCK_CONTENT = "（mock）未配置 mock 回复"

# opener(url_request, timeout) -> (status, body bytes)
Opener = Callable[[urllib.request.Request, float], tuple[int, bytes]]
MockReply = Callable[[Sequence[Mapping[str, str]]], str]


class DeepSeekError(RuntimeError):
    """配置、传输或响应结构错误；文案里不会出现密钥。"""


def redact(text: object, secret: str) -> str:
    """把密钥从任意文案里抹掉，供异常与日志复用。"""
    raw = str(text)
    return raw.replace(secret, "***") if secret else raw


def _validate_max_tokens(value: object, *, label: str = "max_tokens") -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise DeepSeekError(f"{label} 必须是整数")
    if not 1 <= value <= MAX_TOKENS_LIMIT:
        raise DeepSeekError(f"{label} 需在 1–{MAX_TOKENS_LIMIT} 之间")
    return value


@dataclass(frozen=True)
class DeepSeekConfig:
    api_key: str = ""
    base_url: str = DEFAULT_BASE_URL
    model: str = DEFAULT_MODEL
    timeout: float = DEFAULT_TIMEOUT
    temperature: float = DEFAULT_TEMPERATURE
    max_tokens: int = DEFAULT_MAX_TOKENS

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> "DeepSeekConfig":
        env = os.environ if environ is None else environ
        raw_timeout = str(env.get(TIMEOUT_ENV) or "").strip()
        timeout = DEFAULT_TIMEOUT
        if raw_timeout:
            try:
                timeout = float(raw_timeout)
            except ValueError:
                raise DeepSeekError(f"{TIMEOUT_ENV} 必须是数字")
            if not 0 < timeout <= 600:
                raise DeepSeekError(f"{TIMEOUT_ENV} 需在 0–600 秒之间")
        raw_max_tokens = str(env.get(MAX_TOKENS_ENV) or "").strip()
        max_tokens = DEFAULT_MAX_TOKENS
        if raw_max_tokens:
            try:
                parsed_tokens = int(raw_max_tokens)
            except ValueError:
                raise DeepSeekError(f"{MAX_TOKENS_ENV} 必须是整数")
            max_tokens = _validate_max_tokens(parsed_tokens, label=MAX_TOKENS_ENV)
        return cls(
            api_key=str(env.get(API_KEY_ENV) or "").strip(),
            base_url=str(env.get(BASE_URL_ENV) or DEFAULT_BASE_URL).strip() or DEFAULT_BASE_URL,
            model=str(env.get(MODEL_ENV) or DEFAULT_MODEL).strip() or DEFAULT_MODEL,
            timeout=timeout,
            max_tokens=max_tokens,
        )

    @property
    def endpoint(self) -> str:
        base = self.base_url.rstrip("/")
        return base + CHAT_PATH

    def describe(self) -> dict[str, Any]:
        """可安全落盘/打印的配置摘要，不含密钥本体。"""
        return {
            "base_url": self.base_url,
            "model": self.model,
            "key_present": bool(self.api_key),
            "timeout": self.timeout,
            "max_tokens": self.max_tokens,
        }

    def validate(self) -> None:
        base = self.base_url.strip()
        if not base.startswith(("https://", "http://")):
            raise DeepSeekError("base URL 必须是 http(s) 地址")
        if not self.model:
            raise DeepSeekError("模型名不能为空")
        _validate_max_tokens(self.max_tokens)


def _default_opener(request: urllib.request.Request, timeout: float) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return int(response.status), response.read()
    except urllib.error.HTTPError as error:
        body = error.read() if hasattr(error, "read") else b""
        return int(error.code), body or b""


class DeepSeekClient:
    """One adapter, two modes: deterministic mock (default) or live HTTP chat."""

    def __init__(
        self,
        config: DeepSeekConfig | None = None,
        *,
        live: bool = False,
        opener: Opener | None = None,
        mock_reply: MockReply | None = None,
    ) -> None:
        self.config = config or DeepSeekConfig()
        self.config.validate()
        if live and not self.config.api_key:
            raise DeepSeekError(
                f"--live 需要环境变量 {API_KEY_ENV}；未设置时只能用 mock 模式"
            )
        self.live = bool(live)
        self._opener = opener or _default_opener
        self._mock_reply = mock_reply

    @property
    def mode(self) -> str:
        return "live" if self.live else "mock"

    def describe(self) -> dict[str, Any]:
        return {"mode": self.mode, **self.config.describe()}

    def build_payload(
        self,
        messages: Sequence[Mapping[str, str]],
        *,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        response_format: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        if not isinstance(messages, (list, tuple)) or not messages:
            raise DeepSeekError("messages 不能为空")
        clean: list[dict[str, str]] = []
        for index, item in enumerate(messages, 1):
            if not isinstance(item, Mapping):
                raise DeepSeekError(f"第 {index} 条消息不是对象")
            role = str(item.get("role") or "").strip()
            content = item.get("content")
            if role not in ("system", "user", "assistant") or not isinstance(content, str):
                raise DeepSeekError(f"第 {index} 条消息缺少 role/content")
            clean.append({"role": role, "content": content})
        payload: dict[str, Any] = {
            "model": str(model or self.config.model),
            "messages": clean,
            "stream": False,
            "temperature": float(
                self.config.temperature if temperature is None else temperature
            ),
        }
        if max_tokens is not None:
            payload["max_tokens"] = _validate_max_tokens(max_tokens)
        elif self.live:
            payload["max_tokens"] = self.config.max_tokens
        if response_format is not None:
            payload["response_format"] = dict(response_format)
        return payload

    def chat(
        self,
        messages: Sequence[Mapping[str, str]],
        *,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        response_format: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Return {"content", "mode", "model", "usage"}；mock 模式不触网。"""
        payload = self.build_payload(
            messages,
            model=model,
            temperature=temperature,
            max_tokens=max_tokens,
            response_format=response_format,
        )
        if not self.live:
            content = (
                self._mock_reply(messages) if self._mock_reply else MOCK_CONTENT
            )
            return {
                "content": str(content),
                "mode": "mock",
                "model": payload["model"],
                "usage": None,
            }
        return self._request(payload)

    def _request(self, payload: dict[str, Any]) -> dict[str, Any]:
        request = urllib.request.Request(
            self.config.endpoint,
            data=json.dumps(payload, ensure_ascii=False).encode("utf8"),
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Authorization": "Bearer " + self.config.api_key,
            },
        )
        try:
            status, body = self._opener(request, self.config.timeout)
        except DeepSeekError:
            raise
        except Exception as error:  # 网络层异常：只保留类型与脱敏文案
            raise DeepSeekError(
                "请求 DeepSeek 失败：" + redact(f"{type(error).__name__}: {error}", self.config.api_key)
            ) from None
        text = body.decode("utf8", errors="replace") if isinstance(body, bytes) else str(body)
        if status >= 400:
            raise DeepSeekError(
                f"DeepSeek 返回 {status}：" + redact(text[-ERROR_TAIL:], self.config.api_key)
            )
        try:
            data = json.loads(text)
        except ValueError:
            raise DeepSeekError("DeepSeek 响应不是 JSON")
        choices = data.get("choices") if isinstance(data, dict) else None
        if not isinstance(choices, list) or not choices:
            raise DeepSeekError("DeepSeek 响应缺少 choices")
        first = choices[0] if isinstance(choices[0], dict) else {}
        message = first.get("message") if isinstance(first.get("message"), dict) else {}
        content = message.get("content")
        if not isinstance(content, str) or not content.strip():
            raise DeepSeekError("DeepSeek 响应缺少 message.content")
        return {
            "content": content,
            "mode": "live",
            "model": str(data.get("model") or payload["model"]),
            "usage": data.get("usage") if isinstance(data.get("usage"), dict) else None,
        }
