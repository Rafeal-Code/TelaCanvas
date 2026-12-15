"""Rehearse a local development build without publishing or starting inference."""
import argparse
from datetime import datetime
from hashlib import sha256
from importlib import metadata
import json
from pathlib import Path
import os
import platform
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import portable


def clean_revision():
    if portable.git("status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("有未提交文件。请用干净的工作区验证，确保测试与开发包使用同一份代码。")
    return portable.git("rev-parse", "HEAD").decode().strip()


def package_name(spec):
    match = re.match(r"[A-Za-z0-9][A-Za-z0-9_.-]*", spec.strip())
    if not match:
        raise ValueError("请核对依赖名称 " + spec)
    return re.sub(r"[-_.]+", "-", match[0]).lower()


def inventory(lock, requirements=""):
    rows = []
    seen = set()
    required = {package_name(s) for s in requirements.splitlines() if s.strip() and not s.lstrip().startswith("#")}
    for block in lock.replace("\\\n", " ").splitlines():
        line = block.strip()
        if not line or line.startswith("#"):
            continue
        if not re.fullmatch(r"[\w.-]+==[\w.+-]+(?:\s+--hash=sha256:[0-9a-f]{64})+", line):
            raise ValueError("请用 uv 重新生成包含 SHA-256 的 Windows 依赖清单")
        name, version = line.split()[0].split("==")
        key = package_name(name)
        if key in seen:
            raise ValueError(f"重复的锁定依赖 {name}")
        seen.add(key)
        dist = metadata.distribution(name)
        required.update(package_name(s) for s in dist.requires or () if ";" not in s)
        if dist.version != version:
            raise ValueError(f"{name} 应为 {version}，实际 {dist.version}，请使用匹配的环境")
        texts = {}
        for file in dist.files or ():
            if file.name.upper().startswith(("LICENSE", "NOTICE", "COPYING")):
                content = Path(dist.locate_file(file)).read_bytes()
                if content.strip():
                    texts[str(file)] = sha256(content).hexdigest()
        if not texts:
            raise ValueError(f"未找到 {name} 的许可文件，请核对安装来源")
        rows.append(dict(package=name, version=version, textSha256=texts,
                         license=dist.metadata.get("License-Expression") or dist.metadata.get("License")))
    if not rows:
        raise ValueError("依赖清单为空")
    missing = required - seen
    if missing:
        raise ValueError("锁文件缺少依赖 " + ", ".join(sorted(missing)))
    return rows


def compare_versions(previous, files):
    if portable.sources(previous) == files:
        raise ValueError("回滚需要运行文件确实发生变化的旧版本")


def check(command, log):
    print("运行", *command, flush=True)
    env = {k: v for k, v in os.environ.items() if k.lower() not in {"node_options", "npm_config_node_options"}}
    env.update(PYTHONUTF8="1", PYTHONOPTIMIZE="0", TELA_PYTHON=sys.executable)
    with log.open("xb") as stream:
        result = subprocess.run(command, cwd=ROOT, stdout=stream, stderr=subprocess.STDOUT,
                                env=env)
    if result.returncode or not log.read_bytes().strip():
        raise RuntimeError(f"检查失败或没有输出，退出码 {result.returncode}。请查看 {log}")
    print("通过", log, flush=True)


def main():
    parser = argparse.ArgumentParser(description="本地开发包预检，不执行发布")
    parser.add_argument("previous", help="用于回滚演练的已知旧开发包提交")
    args = parser.parse_args()
    commit = clean_revision()
    previous = portable.git("rev-parse", "--verify", "--end-of-options", args.previous + "^{commit}").decode().strip()
    portable.git("merge-base", "--is-ancestor", previous, commit)
    files = portable.sources(commit)
    compare_versions(previous, files)
    deps = inventory(files["requirements-win.lock"].decode(), files["requirements.txt"].decode())
    folder = ROOT / "output/playwright" / datetime.now().strftime("preflight-%Y%m%d-%H%M%S-%f")
    folder.mkdir(parents=True)
    print("本机证据", folder, flush=True)
    commands = {
        "quality": [shutil.which("npm") or "npm", "run", "check"],
        "creation": ["node", "tests/e2e/creation-chain.mjs"],
        "media": [sys.executable, "tests/e2e/media_smoke.py"],
        "rollback": [sys.executable, "tests/e2e/portable_smoke.py", previous],
    }
    for name, command in commands.items():
        check(command, folder / (name + ".log"))
    if clean_revision() != commit:
        raise ValueError("运行期间提交已变化，请重新验证")
    package = portable.build(folder)
    built, data = portable.verify(package)
    if built != commit or data != portable.archive(commit, files):
        raise ValueError("开发包与已验证版本不符")
    info = dict(commit=commit, previous=previous, version=portable.version(files),
                platform=platform.platform(), python=platform.python_version(),
                package=package.name, bytes=len(data), sha256=sha256(data).hexdigest(),
                files={k: sha256(v).hexdigest() for k, v in files.items()},
                installedPython=deps, checks=list(commands), publication="BLOCKED")
    with (folder / "inventory.json").open("x", encoding="utf8") as report:
        json.dump(info, report, ensure_ascii=False, indent=2)
    print(f"开发包已核验 {package.name} · {len(data)} 字节 · SHA-256 {info['sha256']}")
    print("本地自动检查通过。真实模型、全新系统、授权与隐私等人工检查请见 docs/RELEASE_CHECKLIST.md。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, metadata.PackageNotFoundError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
