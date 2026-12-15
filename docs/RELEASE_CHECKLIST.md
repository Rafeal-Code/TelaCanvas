# TelaCanvas 发布验收清单

适用范围：正式发布候选版本

每项必须记录：

状态
证据
执行环境
执行版本
负责人
执行日期

允许状态：

PASS
FAIL
BLOCKED
NOT_APPLICABLE
NOT_RUN

BLOCKED、NOT_RUN 不计为通过。

## A. 代码与工程质量

[ ] Git 工作区与发布版本一致。
[ ] 所有发布变更经过独立审查。
[ ] 无意外调试代码。
[ ] 无新增未说明依赖。
[ ] lint 通过。
[ ] 类型检查通过。
[ ] 构建或完整组装验证通过。
[ ] 单元测试通过。
[ ] E2E 通过。
[ ] 关键逻辑具有回归测试。
[ ] README 与实际行为一致。
[ ] CHANGELOG 已更新。

## B. 数据可靠性

[ ] 正常保存与加载。
[ ] 旧版画布兼容。
[ ] 损坏存档不会被静默覆盖。
[ ] 存储不足具有明确反馈。
[ ] 备份导出和恢复验证通过。
[ ] 多标签页冲突安全处理。
[ ] 异常退出可恢复。
[ ] 数据迁移具有回滚方案。
[ ] 删除操作具有明确提示。

## C. 生成任务

[ ] 任务提交。
[ ] 排队状态。
[ ] 执行进度。
[ ] 取消与失败。
[ ] 临时断线恢复。
[ ] 页面刷新恢复。
[ ] 任务历史恢复。
[ ] 不确定状态不会触发盲目重提。
[ ] 自动下游不会重复执行。
[ ] Studio 契约验证。
[ ] Mie 契约验证。
[ ] SeedVR2 契约验证。
[ ] 真实模型链路验证。

## D. 界面

[ ] 默认主题。
[ ] 深色模式。
[ ] 浅色模式。
[ ] 现有主题兼容。
[ ] 自定义颜色兼容。
[ ] 键盘可达。
[ ] 减少动效。
[ ] 窄窗口。
[ ] 高 DPI。
[ ] 长中文文本。
[ ] 空状态。
[ ] 错误状态。
[ ] 加载状态。
[ ] 关键按钮对比度。
[ ] 对话框焦点与关闭行为。

## E. 性能

[ ] 空画布。
[ ] 10 节点。
[ ] 50 节点。
[ ] 100 节点。
[ ] 200 节点。
[ ] 长时间空闲。
[ ] 多次切换项目。
[ ] 大量媒体缩略图。
[ ] 无明显持续性资源增长。
[ ] 无严重新增性能退化。

## F. 安装与运行

[ ] Windows x64 干净环境。
[ ] 中文路径。
[ ] 含空格路径。
[ ] 非管理员权限。
[ ] 网络中断。
[ ] 磁盘不足。
[ ] 缺失 GPU 环境。
[ ] 外部服务未安装。
[ ] 已有端口占用。
[ ] 启动失败诊断。
[ ] 服务退出与进程回收。
[ ] 更新及回滚。
[ ] 卸载不误删用户数据。

## G. 发布与合规

[ ] 第三方来源与版本清单。
[ ] 授权文件与分发义务核对。
[ ] 用户隐私说明经所有者确认。
[ ] 日志不泄漏密钥和私人素材。
[ ] 安装包完整性校验。
[ ] 发布版本号与更新日志一致。
[ ] 已知问题公开说明。
[ ] 回滚包可用。
[ ] 正式发布获得项目所有者授权。

## H. 发布决策

存在以下情况时默认不放行：

- 未解决的数据丢失风险。
- 可重复触发的严重任务重复执行。
- 核心工作流不可用。
- 未确认的分发许可边界。
- 关键安全与隐私风险。
- 核心质量门禁失败。
- 缺少正式对外发布授权。

## I. 证据与执行口径（TC-M1-001 补充）

本章只补充每类检查对应的仓库路径、已验证命令与审计证据，
不改变 A–H 的检查项、允许状态或放行条件。

### I.1 检查项与证据位置

| 清单章节 | 仓库路径 | 审计证据 |
| --- | --- | --- |
| A 代码与工程质量 | `server.py`、`js/*.js`、`tests/py`、`tests/js`、`tests/e2e`、`requirements.txt` | `06-qa/test-results.csv`、`10-qa-review/test-results-final.csv` |
| B 数据可靠性 | `js/app.js`、`js/persistence.js`、`js/board-graph.js` | `11-reliability/evidence/durability-r1.json`、`corrupt-after-reload.png`、`07-release/logs/savefault-raw.json` |
| C 生成任务 | `js/engines.js`、`js/director.js`、`js/job-tracker.js`、`engine_adapters.py`、`mie-template/app/server.py` | `03-backend/logs/browser-probe.log`、`03-backend/logs/seed-status-semantics.log` |
| D 界面 | `style.css`、`skins.css`、`nodes.css`、`js/app.js` | `05-design/screenshots/`、`05-design/contrast.csv` |
| E 性能 | `js/app.js`、`render_planner.py`、`media_workspace.py` | `07-release/logs/perf-raw.json`、`07-release/logs/durability-raw.json` |
| F 安装与运行 | `launch.py`、`process_supervisor.py`、`setup_manager.py`、`system_probe.py`、`bootstrap.ps1`、`启动画布.cmd` | `07-release/logs/host-runtime.txt` |
| G 发布与合规 | `requirements.txt`、`LICENSE`（当前缺失）、`mie-template/custom_nodes/MieTela-H3Upscale/LICENSE` | `07-release/licenses.csv`、`00-lead/dependencies.csv` |
| H 发布决策 | 以上全部 | `08-review/verified-issues.csv`、`issues.csv` |

### I.2 已验证命令与当前结果

```bash
# 依赖与语法
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m compileall -q server.py engine_adapters.py \
  media_workspace.py media_cli.py render_planner.py \
  setup_manager.py process_supervisor.py system_probe.py

# 单元测试
.venv/bin/python -m unittest discover -s tests/py -v
node --test tests/js/*.test.mjs

# 基线 5d43e7f 的浏览器 E2E（mock host）
CHROME_PATH=/opt/google/chrome/chrome node tests/e2e/run.mjs
```

以上为 Linux 审计环境写法；Windows 发布验证必须在
PowerShell 中使用 `.\.venv\Scripts\python.exe` 执行同一组命令，
并以 Windows 实机结果为准。

本轮已在基线 `5d43e7f` 独立复跑 Python、JS、E2E 与语法检查，
结果与审计证据一致；真实宿主 CJS 采用 `06-qa` 证据，本轮未复跑；
Windows 实机仍为 BLOCKED。

| 检查 | 本任务工作区（276168b） | 基线 5d43e7f（复跑/证据） | 判定 |
| --- | --- | --- | --- |
| Python 单元测试 | 33 例 / 31 通过 / 1F / 1E | 110 例 / 108 通过 / 1F / 1E（本轮复跑） | FAIL（两项已归因） |
| JS 单元测试 | 21 / 21 | 92 / 92（本轮复跑） | PASS |
| Python 语法 | 8 文件 exit 0 | 8 文件 exit 0（本轮复跑） | PASS（仅语法） |
| 浏览器 E2E（mock） | 该快照无套件 | 29 场景 / 123 断言（本轮复跑） | PASS |
| 真实宿主 CJS | 未运行 | 7 脚本 / 6 PASS / 1 FAIL（`06-qa` 证据） | FAIL（`resize-test`） |
| lint / 类型 / 覆盖率 / CI | 未配置 | 未配置 | MISSING |

两项 Python 失败为：
`TEST-002`（`Workbench()` 缺 `config`，测试缺陷）与
`TEST-003`（POSIX 下 Windows 路径语义，环境差异）。
`resize-test` 失败对应 `TC-DSN-UI-004`（CSS 优先级覆盖）。
上述失败均不能计为通过。

### I.3 当前放行结论（审计证据，不替代发布授权）

基线 `5d43e7f` 的审计结论为 **不通过**：

| 等级 | 数量 | 代表条目 |
| --- | ---: | --- |
| P0 | 2 | `TC-REL-001` 许可证边界；`TC-REL-DATA-001` 条件触发存档覆盖 |
| P1 | 19 | 任务幂等/状态、数据耐久、发布可复现、视觉可判读、性能、CI、架构技术债 |
| P2 | 19 | 产品可发现性、测试缺陷、主题与布局 |
| P3 | 2 | 拖拽期连线重建、切画布清空撤销栈 |

`TC-REL-DATA-001` 的边界必须原样保留：
仅当 `telaBoards` 已被外部损坏时触发；
正常的 `setItem` 是原子操作，产品自身不会写出截断 JSON，
不存在“每次启动都会丢数据”；
配额不足已有“未保存 · 重试 + 内存保留”闭环，不计为缺陷。

### I.4 BLOCKED 与 NOT_RUN 范围

以下项不得以现有证据判定为 PASS：

| 范围 | 原因 |
| --- | --- |
| Windows x64 启动链（`bootstrap.ps1`、`.cmd`、PowerShell 拉起、WMI 温度） | 审计环境为 Linux |
| GPU / 显存 / 模型加载 | 无 NVIDIA 驱动 |
| Tela Studio 17860、Mie 17870、ComfyUI 8191、SeedVR2 8192 | 外部服务未安装 |
| 真实生成、真实计费、模型下载 | 审计约束禁止 |
| Blender 场景导出 | 无 Blender |
| Windows 真机性能数值 | 现有数值为 headless + loopback |

`BLOCKED`、`NOT_RUN`、`MISSING` 均不计为通过。
正式发布仍需项目所有者授权。
