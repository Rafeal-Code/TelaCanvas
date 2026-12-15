import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";

const local = process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python";
const python = process.env.TELA_PYTHON || (existsSync(local) ? local : "python");
const sources = readdirSync(".").filter((name) => name.endsWith(".py"));
const options = { stdio: "inherit", env: { ...process.env, PYTHONUTF8: "1", PYTHONOPTIMIZE: "0" } };

execFileSync(python, ["-m", "compileall", "-f", ...sources, "assets", "mie-template", "tests/py"], options);
execFileSync(python, ["-m", "unittest", "discover", "-s", "tests/py", "-v"], options);
execFileSync(python, ["tests/e2e/host_smoke.py"], options);
execFileSync(process.execPath, ["tests/e2e/run.mjs"], options);
execFileSync(process.execPath, ["resize-test.cjs", "--mock"], options);
