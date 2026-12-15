# Windows 一键验收（RC1）

发布门禁只认 Windows 结果。Linux 上最多做脚本静态审查与本地预检，**不能**用 Linux 结果替代本页任一验收项。脚本本身不判断"是否发布"，只负责把每一步的真实退出码、用例数与原始日志固化下来，并给出 `PASS` / `FAIL` 与非零退出码。

- 脚本：[scripts/win-verify.ps1](../scripts/win-verify.ps1)
- 基线：`TT-106/TelaCanvas` 的 `integration/rc1` = `2c77ca23b18c2236877b4c6094db26e1885986dd`（合并前基线为 `f99020ee0c7b7a73465337d35d61deba6aeb8799`，也是 `explore/long-video` 所在提交，因此无需退化到后者）
- 本页所有"预期基线"数字都标注了来源：`本地Linux实测` 只作对照，`作者Windows` / `需求基线` 才是放行依据。

## 1. 运行前提

| 项目 | 要求 | 说明 |
| --- | --- | --- |
| 系统 | Windows 10 / 11 x64 | 脚本调用 `cmd.exe`、`Get-CimInstance`、`Compress-Archive`，非 Windows 上会直接标记失败 |
| PowerShell | 5.1 或 7.x | 脚本为纯 ASCII + UTF-8 BOM，两个宿主解析一致 |
| Git | 完整历史，**必须包含 `5d43e7f`** | `tests/e2e/mock-host.mjs` 用 `git show 5d43e7f:...` 读取改版前 UI，浅克隆会让 `S01` 与 `npm run check` 内的 e2e 抛错。浅克隆请先 `git fetch --unshallow` |
| Node | >= 22.14（`package.json` engines） | `npm ci` 需要网络；`node --test` 的 glob 由 node 自行展开 |
| Python | 3.13 + `requirements.txt`/`requirements-win.lock` | 需要 `aiohttp`、`psutil`、`Pillow`；CI 用 `requirements-win.lock` 加哈希安装 |
| Chrome | 稳定版真实 Chrome | E2E 与 `host_smoke.py` 都驱动真实 Chrome；脚本按 `-ChromePath` → `CHROME_PATH` → 三个默认安装位置查找 |
| 工作区 | 干净工作区 | 脏树不会中止，但会逐条写进 `versions.txt` 并计入警告；按发布清单 A 章必须先提交 |
| 磁盘 | >= 2 GB 空闲 | `npm ci` 的 `node_modules`、Chrome 临时 profile、`tests/e2e/artifacts` 截图 |

## 2. 建立独立工作树并运行

```powershell
git -C <repo> fetch origin integration/rc1
git -C <repo> worktree add ..\TelaCanvas-rc1 -b verify/rc1-win-acceptance origin/integration/rc1
cd ..\TelaCanvas-rc1
npm ci
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\win-verify.ps1 `
  -RepoRoot . `
  -Python .\.venv\Scripts\python.exe `
  -Output .\output\win-verify
```

PowerShell 7 直接把 `powershell` 换成 `pwsh` 即可。

### 参数

| 参数 | 默认值 | 作用 |
| --- | --- | --- |
| `-RepoRoot` | 当前目录 | 被验收的 Git 工作树，支持 `.git` 为文件的 linked worktree |
| `-Python` | `<RepoRoot>\.venv\Scripts\python.exe` | Python 3.13 解释器；同时导出为 `TELA_PYTHON`，保证 `npm run check` 里的 `scripts/check.mjs` 用同一个解释器 |
| `-Output` | `<RepoRoot>\output\win-verify` | 运行目录与 zip 的落点 |
| `-ChromePath` | `CHROME_PATH` → 三个默认安装位置 | E2E 使用的 `chrome.exe` |
| `-TimeoutMinutes` | 45 | 单步超时；超时记为 `TIMEOUT` 并判定失败 |
| `-StopOnFirstFailure` | 关 | 默认继续跑完后续步骤以收集完整证据 |

退出码：`0` = 全部通过；`1` = 有 `FAIL`/`TIMEOUT`/`BLOCKED`，或证据包生成失败；`2` = 参数/前置条件错误（不是 Git 工作树、找不到 Python/node/npm/git）。

## 3. 执行顺序与产物

每步都通过一个临时 `.cmd` 包装执行，原始 stdout/stderr 直接重定向进日志（不经 PowerShell 管道，避免 5.1 把 stderr 变成 ErrorRecord 污染原文），并记录退出码、耗时与从日志里提取的用例/断言数。

| # | 步骤 | 日志 | 何时跳过 |
| --- | --- | --- | --- |
| 1 | `npm ci --no-audit --no-fund` | `01-npm-ci.log` | 无 `package-lock.json` 时 `SKIP` |
| 2 | `npm run build` | `02-npm-build.log` | **`2c77ca2` 的 `package.json` 仍没有 build 脚本 → `SKIP`**（见 §4） |
| 3 | `npm run check` | `03-npm-check.log` | 无 check 脚本时 `SKIP` |
| 4 | `node --test tests/js/*.test.mjs` | `04-js-test.log` | 无 |
| 5 | `python -m unittest discover -s tests/py -v` | `05-py-test.log` | 无 |
| 6 | `python scripts/host_smoke.py` | `06-host-smoke.log` | 该路径不存在时回落到 `tests/e2e/host_smoke.py`；两者都没有则 `SKIP`；找不到 Chrome 则 `BLOCKED` |
| 7 | `node tests/e2e/run.mjs` | `07-e2e.log` | 无 runner 时 `SKIP`；无 Chrome 或 git 缺 `5d43e7f` 时 `BLOCKED` |

注意三点：

- `npm run check` 内部已经是 `lint + typecheck + test:js + scripts/check.mjs`，而 `scripts/check.mjs` 又会跑 Python 单测、`host_smoke.py`、`tests/e2e/run.mjs` 和 `resize-test.cjs`。因此第 3 步与第 4–7 步是**有意的重复执行**：第 3 步是项目自带门禁的原始证据，第 4–7 步给出分项日志。总耗时较长属正常。
- 指标提取规则：JS 取 `# tests/# pass/# fail`（TAP）或 `ℹ tests/ℹ pass`（spec reporter）；Python 取 `Ran N tests`；E2E 取 `cases N · assertions M` 与 `failed N`。脚本**只记录不设阈值**，与基线对比由人核对。
- 浏览器隔离：脚本把进程级 `TEMP`/`TMP` 指向 `<Output>\tmp-<stamp>`，playwright-core 每次 `launch` 本身也使用一次性 profile，因此不会读写操作者的真实 Chrome 用户数据；运行结束删除该临时目录。

## 4. 预期基线（`2c77ca2`）

| 项目 | 预期 | 来源 |
| --- | --- | --- |
| JS `node --test tests/js/*.test.mjs` | 195 / 195 通过，0 skipped | 本地 Linux 复核实测 `# tests 195 / # pass 195 / # fail 0`（node v22.23.4）；需求基线旧的 177 已随本提交作废 |
| Python `unittest discover -s tests/py -v` | Linux 179；Windows 预期 186 | 本地 Linux 干净 venv 实测 `Ran 179 tests ... OK`（Python 3.13.5）。Windows 多出的 7 例来自 `tests/py/test_windows_bootstrap.py` 的 `WindowsBootstrapTests`，该类整体位于 `if os.name == "nt":` 内，Linux 上不收集；179 + 7 = 186 **是推导值，本次未在 Windows 上实测** |
| Chrome E2E | 以当前 `tests/e2e` 为准：29 个文件、20 个 `.spec.mjs`，`run.mjs` 依次跑 18 个功能套件 + `storage-recovery`（E01–E12）+ `visual`（S01–S10），共 20 个套件 | 仓库实测文件计数；需求基线旧的"28 套件"数字已过时。断言总数随版本增长，脚本只记录不设阈值 |
| preferences 对话框高度 | Linux 44 CSS px / Windows 54 CSS px | 需求基线；**属字体差异，Windows 上必须复核**：若 Windows 仍为 44，说明字体或样式回归 |
| `npm run build` | 无此脚本 | `package.json` scripts 只有 `check/lint/typecheck/test:js/test:e2e`，`2c77ca2` 仍没有构建产物概念。缺 build 记为 `SKIP` 并在警告中说明；如后续引入 build 脚本，脚本自动改为执行并纳入判定 |
| `scripts/host_smoke.py` | 不存在 | `2c77ca2` 的真实位置仍是 `tests/e2e/host_smoke.py`，脚本自动回落到该路径并在警告中记录，日志里写清实际执行路径 |

> 脚本冻结说明：本次只校准文档，`scripts/win-verify.ps1` 字节未变，其内部 `expected rc1 baseline` 常量仍写死 `f99020e`。因此 `versions.txt` 里的 `head is rc1 baseline` 在被验收提交为 `2c77ca2` 时会显示 `False`——这是预期现象，逐条核对时以本页基线 `2c77ca2` 为准；脚本常量待后续独立变更调整。

`SKIP` 与 `BLOCKED` 的区别：`SKIP` 只用于"该提交客观上没有这个脚本/文件"，不算失败；`BLOCKED` 表示"有这一步、但环境不满足"（缺 Chrome、缺 `5d43e7f`），按失败处理，最终退出码非零。

## 5. 回传内容

运行成功后向发布负责人回传：

- `output/win-verify/Windows-Verify-<timestamp>.zip` 与其同名 `.sha256.txt`
- zip 内结构：
  - `summary.md`（含结论、步骤表、环境、警告、失败步骤日志末尾 25 行）
  - `summary.json`（`scripts/win-verify.ps1` 逐字段可机读的同一份数据，含每步 metrics）
  - `versions.txt`（HEAD、分支、脏树条目、Windows 版本、PowerShell、Python/Node/npm/Chrome 版本、是否等于脚本内记录的 `f99020e` 基线（见 §4 冻结说明）、是否浅克隆）
  - `logs/01..07-*.log` 原始日志与对应的 `*.log.cmd`（实际执行的命令行，便于复现）
  - `collect/package.json`、`package-lock.json`、`tsconfig.json`、`biome.json`
  - `collect/playwright/...`：本次运行新建的 `tests/e2e/artifacts/<runId>/` 截图与证据（`index.md`、`screenshots/`、`logs/`），以及 `output/playwright` 下本次新增的文件
  - `collect/build/...`：仅当仓库存在 `dist/build/out/publish` 时才收集
- 收集采用白名单：`node_modules`、`.venv`、`.packages`、模型权重、`.git`、`.canvas-backups`、用户数据与任何密钥都不进入 zip。

## 6. 失败如何定位

| 失败步骤 | 先看 | 常见原因 |
| --- | --- | --- |
| `npm-ci` | `01-npm-ci.log` | 无网络、registry 不通、`package-lock.json` 与 `package.json` 不一致 |
| `npm-build` | — | 只会在引入了 build 脚本后出现；失败看 `02-*.log` |
| `npm-check` | `03-npm-check.log` | 顺序是 lint → typecheck → test:js → `scripts/check.mjs`（含 Python、host smoke、e2e、resize）。日志里第一个退出点就是原因；类型存量与 lint 规则变化要单独确认 |
| `js-test` | `04-js-test.log` | TAP 里 `not ok` 的具体断言名；先确认不是 Node 版本差异（需 >= 22.14） |
| `py-test` | `05-py-test.log` | `ERROR:` 与 `FAIL:` 的文件/行号；Windows 路径语义（UNC/ADS/junction）与 Workbench 签名漂移是已知历史失败点，先确认预期行为再改测试 |
| `host-smoke` | `06-host-smoke.log` | `PASS Python 主宿主重启...` 未出现即失败；多为 Chrome 无法启动、端口占用、备份目录内容不符 |
| `e2e` | `07-e2e.log` + `collect/playwright/<runId>/index.md` | 先看 `failed N` 与 `S01`：`S01` 失败几乎都是缺 `5d43e7f`（浅克隆）。再看对应截图对比与 `logs/` |
| 全部步骤都 `FAIL` 且日志只有 `step did not start` | `summary.md` 的 Note 列 | 非 Windows 环境、`ComSpec` 缺失、PowerShell 执行策略拦截 |
| `zip FAILED` | 控制台 | `Compress-Archive` 受 2 GB 与 260 字符路径限制；把 `-Output` 换到短路径重跑 |

排障顺序建议：先读 `versions.txt` 确认环境与 HEAD 是否就是被验收提交，再读 `summary.md` 的步骤表与失败尾部，最后才进原始日志与截图。**不要**为了让门禁变绿去改测试阈值、跳过用例或改用 Linux 结果——这三件事都直接违反发布清单。

## 7. 当前状态（重要）

- 本脚本**尚未在 Windows 上执行**（NOT RUN）。本文档不构成任何 Windows 通过结论。
- Linux 侧只做了三件事：静态审查；`pwsh 7.4.6` 语法解析（0 解析错误，并用同一 `pwsh` 对脚本内 `Get-Metrics` 做真实日志取样验证）；一次控制流冒烟（Linux 无 `cmd.exe`，各步骤按设计记为 FAIL、脚本以退出码 1 结束，证明失败路径、汇总与打包路径可用）。冒烟结果不代表 Windows 结果。
- Linux 实测（`2c77ca2` 基线）：`node --test tests/js/*.test.mjs` = 195/195，`python -m unittest discover -s tests/py` = 179/179 OK。这两项只作对照，不能替代 Windows 结果。
- 仍未验证：Windows PowerShell 5.1 实际运行、`Compress-Archive` 在中文/空格路径下的行为、真实 Chrome 的 E2E 断言数、preferences 高度在 Windows 是否为 54、`requirements-win.lock` 安装后的 Python 186 例（186 = Linux 179 + 7 个仅在 `os.name=="nt"` 收集的 `WindowsBootstrapTests`，为推导值）。
