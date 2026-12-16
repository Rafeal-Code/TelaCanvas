import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.llm_deepseek import (
    API_KEY_ENV,
    DEFAULT_BASE_URL,
    DEFAULT_MAX_TOKENS,
    DEFAULT_MODEL,
    MAX_TOKENS_ENV,
    MAX_TOKENS_LIMIT,
    MOCK_CONTENT,
    DeepSeekClient,
    DeepSeekConfig,
    DeepSeekError,
    redact,
)


class FakeDeepSeekServer:
    """Loopback HTTP server standing in for api.deepseek.com; no external network."""

    def __init__(self, *, status: int = 200, reply: dict | None = None) -> None:
        self.requests: list[dict] = []
        self.status = status
        self.reply = reply if reply is not None else {
            "model": "deepseek-chat",
            "choices": [{"message": {"role": "assistant", "content": "镜头 1 ｜ 建站"}}],
            "usage": {"prompt_tokens": 11, "completion_tokens": 7},
        }
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args) -> None:  # keep test output clean
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length)
                outer.requests.append(
                    {
                        "method": self.command,
                        "path": self.path,
                        "headers": {k.lower(): v for k, v in self.headers.items()},
                        "body": body,
                    }
                )
                payload = json.dumps(outer.reply, ensure_ascii=False).encode("utf8")
                self.send_response(outer.status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self._httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self._httpd.server_address[1]
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def close(self) -> None:
        self._httpd.shutdown()
        self._httpd.server_close()


class DeepSeekMockModeTests(unittest.TestCase):
    def test_default_mode_is_mock(self) -> None:
        client = DeepSeekClient(DeepSeekConfig(api_key="sk-unit-test"))
        self.assertEqual(client.mode, "mock")
        self.assertEqual(client.describe()["mode"], "mock")

    def test_mock_never_touches_the_network(self) -> None:
        def opener(_request, _timeout):
            raise AssertionError("mock 模式不允许发起网络请求")

        client = DeepSeekClient(DeepSeekConfig(api_key="sk-unit-test"), opener=opener)
        result = client.chat([{"role": "user", "content": "写一镜"}])
        self.assertEqual(result["mode"], "mock")
        self.assertEqual(result["content"], MOCK_CONTENT)
        self.assertIsNone(result["usage"])

    def test_mock_uses_injected_reply(self) -> None:
        client = DeepSeekClient(mock_reply=lambda messages: "MOCK:" + messages[0]["content"])
        result = client.chat([{"role": "user", "content": "剧本"}])
        self.assertEqual(result["content"], "MOCK:剧本")

    def test_live_requires_api_key(self) -> None:
        with self.assertRaises(DeepSeekError) as ctx:
            DeepSeekClient(DeepSeekConfig(api_key=""), live=True)
        self.assertIn(API_KEY_ENV, str(ctx.exception))

    def test_live_flag_false_ignores_present_key(self) -> None:
        client = DeepSeekClient(DeepSeekConfig(api_key="sk-unit-test"))
        self.assertFalse(client.live)
        self.assertEqual(client.chat([{"role": "user", "content": "hi"}])["mode"], "mock")


class DeepSeekRequestShapeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.server = FakeDeepSeekServer()
        self.addCleanup(self.server.close)

    def _client(self, key: str = "sk-unit-test-123", base: str | None = None) -> DeepSeekClient:
        return DeepSeekClient(
            DeepSeekConfig(api_key=key, base_url=base or self.server.base_url),
            live=True,
        )

    def test_live_request_matches_openai_chat_shape(self) -> None:
        client = self._client()
        result = client.chat(
            [
                {"role": "system", "content": "你是导演"},
                {"role": "user", "content": "写三个镜头"},
            ],
            temperature=0.2,
            max_tokens=256,
        )
        self.assertEqual(result["mode"], "live")
        self.assertEqual(result["content"], "镜头 1 ｜ 建站")
        self.assertEqual(result["usage"], {"prompt_tokens": 11, "completion_tokens": 7})
        self.assertEqual(len(self.server.requests), 1)
        sent = self.server.requests[0]
        self.assertEqual(sent["method"], "POST")
        self.assertEqual(sent["path"], "/chat/completions")
        self.assertEqual(sent["headers"]["authorization"], "Bearer sk-unit-test-123")
        self.assertEqual(sent["headers"]["content-type"], "application/json")
        body = json.loads(sent["body"].decode("utf8"))
        self.assertEqual(body["model"], DEFAULT_MODEL)
        self.assertFalse(body["stream"])
        self.assertEqual(body["temperature"], 0.2)
        self.assertEqual(body["max_tokens"], 256)
        self.assertEqual([m["role"] for m in body["messages"]], ["system", "user"])
        self.assertEqual(body["messages"][1]["content"], "写三个镜头")

    def test_base_url_with_api_prefix_keeps_path(self) -> None:
        client = self._client(base=self.server.base_url + "/v1/")
        client.chat([{"role": "user", "content": "hi"}])
        self.assertEqual(self.server.requests[0]["path"], "/v1/chat/completions")

    def test_default_base_url_and_model(self) -> None:
        config = DeepSeekConfig.from_env({})
        self.assertEqual(config.base_url, DEFAULT_BASE_URL)
        self.assertEqual(config.model, DEFAULT_MODEL)
        self.assertEqual(config.endpoint, DEFAULT_BASE_URL + "/chat/completions")

    def test_env_overrides(self) -> None:
        config = DeepSeekConfig.from_env(
            {
                API_KEY_ENV: "  sk-from-env  ",
                "DEEPSEEK_BASE_URL": "https://example.invalid/v1",
                "DEEPSEEK_MODEL": "deepseek-reasoner",
                "DEEPSEEK_TIMEOUT": "12.5",
            }
        )
        self.assertEqual(config.api_key, "sk-from-env")
        self.assertEqual(config.base_url, "https://example.invalid/v1")
        self.assertEqual(config.model, "deepseek-reasoner")
        self.assertEqual(config.timeout, 12.5)

    def test_invalid_base_url_rejected(self) -> None:
        with self.assertRaises(DeepSeekError):
            DeepSeekClient(DeepSeekConfig(api_key="sk-x", base_url="file:///etc/passwd"))

    def test_describe_and_redact_never_expose_key(self) -> None:
        client = self._client("sk-secret-do-not-print")
        described = json.dumps(client.describe(), ensure_ascii=False)
        self.assertNotIn("sk-secret-do-not-print", described)
        self.assertTrue(client.describe()["key_present"])
        self.assertEqual(redact("bad sk-secret-do-not-print", "sk-secret-do-not-print"), "bad ***")


class DeepSeekFailureTests(unittest.TestCase):
    def test_http_error_is_redacted(self) -> None:
        key = "sk-error-leak-456"
        server = FakeDeepSeekServer(
            status=401, reply={"error": {"message": f"invalid key {key}"}}
        )
        self.addCleanup(server.close)
        client = DeepSeekClient(
            DeepSeekConfig(api_key=key, base_url=server.base_url), live=True
        )
        with self.assertRaises(DeepSeekError) as ctx:
            client.chat([{"role": "user", "content": "hi"}])
        message = str(ctx.exception)
        self.assertIn("401", message)
        self.assertNotIn(key, message)

    def test_transport_error_is_redacted(self) -> None:
        key = "sk-transport-789"

        def opener(_request, _timeout):
            raise TimeoutError(f"connect failed for {key}")

        client = DeepSeekClient(
            DeepSeekConfig(api_key=key), live=True, opener=opener
        )
        with self.assertRaises(DeepSeekError) as ctx:
            client.chat([{"role": "user", "content": "hi"}])
        self.assertNotIn(key, str(ctx.exception))
        self.assertIn("***", str(ctx.exception))

    def test_missing_choices_rejected(self) -> None:
        server = FakeDeepSeekServer(reply={"model": "deepseek-chat"})
        self.addCleanup(server.close)
        client = DeepSeekClient(
            DeepSeekConfig(api_key="sk-unit", base_url=server.base_url), live=True
        )
        with self.assertRaises(DeepSeekError):
            client.chat([{"role": "user", "content": "hi"}])

    def test_empty_messages_rejected(self) -> None:
        client = DeepSeekClient()
        with self.assertRaises(DeepSeekError):
            client.chat([])

    def test_live_enforces_default_and_bounded_max_tokens(self) -> None:
        server = FakeDeepSeekServer()
        self.addCleanup(server.close)
        client = DeepSeekClient(
            DeepSeekConfig(api_key="sk-unit", base_url=server.base_url),
            live=True,
        )
        client.chat([{"role": "user", "content": "hi"}])
        body = json.loads(server.requests[0]["body"].decode("utf8"))
        self.assertEqual(body["max_tokens"], DEFAULT_MAX_TOKENS)
        self.assertLessEqual(body["max_tokens"], MAX_TOKENS_LIMIT)

        # Invalid max_tokens rejected before touching network
        def fail_opener(_req, _timeout):
            raise AssertionError("非法 max_tokens 不得触网")

        guarded = DeepSeekClient(
            DeepSeekConfig(api_key="sk-unit"), live=True, opener=fail_opener
        )
        for bad in (0, -5, MAX_TOKENS_LIMIT + 1, True):
            with self.assertRaises(DeepSeekError):
                guarded.chat([{"role": "user", "content": "hi"}], max_tokens=bad)
        for bad_env in ("abc", "0", str(MAX_TOKENS_LIMIT + 1)):
            with self.assertRaises(DeepSeekError):
                DeepSeekConfig.from_env({MAX_TOKENS_ENV: bad_env})


if __name__ == "__main__":
    unittest.main()
