# TelaCanvas 产品路线图

版本：1.0
状态：执行中

## 1. 产品定位

TelaCanvas 是面向个人 AI 视频创作者的本地创作工作台。

通过节点式画布连接创作意图、角色与场景参考、
剧本、分镜、视频生成、高清重建、
超分辨率以及成片管理。

核心使用者不需要具备深度模型部署知识。

产品应允许用户逐步完成创作，
并随时恢复之前的工作。

## 2. 核心产品原则

1. 创作数据优先于所有界面便利性。
2. 长时间任务必须可追踪、可解释、可恢复。
3. 操作结果清晰，失败后提供可执行的下一步。
4. 默认界面简单，高级能力逐步展开。
5. 适合长时间连续创作。
6. 保留本地工作能力。
7. 保持已有画布、节点和用户主题兼容。
8. 用实际性能测量决定优化方向。
9. 避免不必要的技术栈迁移。
10. 任何可能产生费用的行为都需要明确授权。

## 3. 目标核心工作流

创建项目
→ 导入角色与场景参考
→ 编写剧本
→ 拆分镜头
→ 编辑提示词
→ 低分辨率预览
→ 多版本比较
→ 高清重建
→ 超分辨率
→ 素材整理
→ 剪辑与导出

允许不同后端具有不同的能力。

不可用能力必须明确显示原因，
不能将未连接服务显示为正常空结果。

## 4. M1 数据保护与任务可靠性

目标：

保护用户工作成果，避免错误覆盖、
重复提交、状态丢失和未经确认的任务重试。

M1-001 存档损坏保护
M1-002 多标签页写入冲突与旧状态覆盖保护
M1-003 本地备份与恢复机制设计及实现
M1-004 任务提交去重与提交中断恢复
M1-005 统一后端任务状态语义
M1-006 任务恢复与自动下游可靠性
M1-007 现有失败测试归因和修复
M1-008 建立基础质量门禁

任务编号表示管理顺序，
执行时允许将无文件冲突的内容安全并行。

完成标准：

- 损坏存档不会被静默覆盖。
- 多标签页不能无提示覆盖较新记录。
- 用户能够恢复受支持的备份。
- 模拟响应丢失场景不会触发无条件自动重提。
- 状态未知与任务失败有明确区别。
- 关键异常路径具有回归测试。
- 已有测试失败得到修复或有可核验的环境归因。
- 建立 lint、类型检查、构建或等效验证、
  单元测试和 E2E 的可执行门禁。

## 5. M2 架构与性能

目标：

建立可以长期维护的小模块架构，
降低画布复杂度提高后的交互成本。

工作内容：

- 按职责逐步拆分 js/app.js。
- 分离数据模型、渲染、交互和任务调度。
- 整理 Python 宿主与业务服务边界。
- 分离导演台的状态与调度逻辑。
- 降低完整 DOM 重建次数。
- 降低重复布局读取。
- 优化连线和图标更新。
- 保留输入焦点、光标和滚动位置。
- 检查轮询与资源释放。
- 完善媒体缓存失效规则。

性能基线：

原始审计环境下：

10 节点完整重绘约 15.7ms。
50 节点完整重绘约 73.4ms。
100 节点完整重绘约 159.9ms。
200 节点完整重绘约 336.5～379.8ms。

阶段目标：

- 在相同测量环境下，200 节点完整重绘中位数降低至少 50%。
- 普通节点参数修改不触发无关节点全面重建。
- 典型平移缩放场景帧耗时 P95 不高于 20ms。
- 100 节点典型交互反馈 P95 目标低于 100ms。
- 不引入持续性内存增长和重复监听。
- 不降低现有功能完整性。

具体指标需使用对照测试验证。
云端浏览器测试不能替代目标 Windows 设备验证。

## 6. M3 设计系统与界面升级

目标：

建立温润、克制、清晰、耐看的专业创作界面。

工作内容：

- 统一设计变量。
- 统一基础控件与状态。
- 优化顶部导航和底部工具栏。
- 优化节点头部、内容和操作区。
- 解决 AI 创作节点过窄问题。
- 优化生成参数面板。
- 优化剪辑片段行与操作对齐。
- 统一任务状态反馈。
- 优化设置与安装界面。
- 优化窄窗口和高 DPI 表现。
- 完整支持深浅色主题。
- 完善键盘操作与减少动效选项。
- 保留已有主题 ID 和自定义颜色兼容。

具体规范见 DESIGN.md。

## 7. M4 创作工作流

目标：

减少创作者在页面之间的重复切换、
重复录入和寻找功能的时间。

工作内容：

- 项目入口与最近工作。
- 角色、场景和参考素材管理。
- 剧本与分镜编辑。
- 批量操作。
- 多版本生成结果比较。
- 生成参数复用。
- 预览到高清重建流程。
- 任务队列与历史管理。
- 素材缺失提示与重新关联。
- 导出前检查。

审片、时间线、复杂调色和高级缓存等能力，
先验证真实需求与现有实现，再决定范围。

禁止未经评审扩张为完整专业剪辑软件。

## 8. M5 桌面 App 产品化

目标平台：

优先 Windows x64。

优先支持主流个人创作者电脑，
包括 RTX 4060 Laptop 8GB 和 24GB 内存配置。

工作内容：

- 首次启动与环境诊断。
- 安装、修复与卸载体验。
- 用户数据目录规划。
- 服务生命周期与端口冲突处理。
- 模型目录管理。
- 版本管理。
- 日志与故障诊断。
- 更新机制与回滚。
- 桌面外壳技术评估。
- 打包与分发验证。

默认保留现有原生前端与 Python 宿主。

Tauri、Electron 或其他桌面方案，
通过最小原型对比后再决定。

需测量安装体积、启动速度、内存、
服务管理复杂度和维护成本。

## 9. M6 发布与长期维护

目标：

建立可重复验证、可回滚、可持续维护的发布流程。

工作内容：

- 发布候选版本。
- 完整 Windows 环境测试。
- 第三方组件许可清单。
- 隐私与用户数据说明。
- 更新日志。
- 安装包完整性验证。
- 自动化回归。
- 发布后问题追踪。

未经项目所有者明确授权，
不得正式对外发布。

## 10. 变更管理

所有新增需求记录：

- 提出原因。
- 对用户的实际价值。
- 所属里程碑。
- 前置依赖。
- 风险与回滚方式。
- 验收方法。

重大架构调整需要独立决策记录。

优先解决阻碍创作和数据可靠性的问题。

## 11. 仓库落地与验证（TC-M1-001 补充）

本章只补充仓库实际路径、已验证命令与审计证据，
不改变第 1–10 章的优先级、路线、范围或架构决策。

### 11.1 基线

| 项 | 值 |
| --- | --- |
| 仓库 | `TT-106/TelaCanvas` |
| 审计分支 | `explore/long-video` |
| 基线 SHA | `5d43e7f62a8a28ac77d6ac5360cf7e29110503b6`（98 个跟踪文件） |
| 运行时 | 单进程 `server.py`（`CanvasHost`，17888 主接口 + 17891 原生设置代理） |
| 前端 | 原生 HTML + 浏览器原生 ES Modules（`js/*.js`），无构建步骤 |
| 测试 | `tests/py`（unittest）、`tests/js`（node:test）、`tests/e2e`（mock host） |

审计报告 `docs/AUDIT.md` 属于审计分支交付物，不在产品仓库中。
本路线图只引用其共享证据包，不把审计文档纳入产品分发物。

### 11.2 里程碑对应的仓库实际路径

| 里程碑 | 主要落地位置 |
| --- | --- |
| M1 数据保护与任务可靠性 | `js/app.js`、`js/persistence.js`、`js/board-graph.js`、`js/engines.js`、`js/director.js`、`server.py`、`engine_adapters.py`、`render_planner.py`、`tests/py`、`tests/js` |
| M2 架构与性能 | `js/app.js`、`js/board-graph.js`、`js/director.js`、`js/job-tracker.js`、`server.py`、`render_planner.py`、`media_workspace.py` |
| M3 设计系统与界面升级 | `style.css`、`skins.css`、`nodes.css`、`setup-ui.css`、`js/app.js`、`js/board-graph.js` |
| M4 创作工作流 | `js/director.js`、`js/takes.js`、`js/voice.js`、`js/story-plan.js`、`js/consistency.js`、`js/app.js`、`media_workspace.py`、`render_planner.py` |
| M5 桌面 App 产品化 | `launch.py`、`process_supervisor.py`、`setup_manager.py`、`system_probe.py`、`bootstrap.ps1`、`启动画布.cmd`、`sensor.ps1` |
| M6 发布与长期维护 | `requirements.txt`、`bootstrap.ps1`、`mie-template/custom_nodes/MieTela-H3Upscale/LICENSE`、`README.md`、`tests/e2e` |

### 11.3 已验证命令

以下命令已在 Linux 任务工作区实际执行。
本任务工作区为拆分提交 `276168b` 快照（52 个跟踪文件），
测试数量少于基线 `5d43e7f`，因此同时列出基线结果（本轮已独立复跑）。

```bash
# Python 依赖（隔离环境，不改系统 Python）
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# Python 单元测试
.venv/bin/python -m unittest discover -s tests/py -v

# JS 单元测试
node --test tests/js/*.test.mjs

# Python 语法检查（仅语法，不代表运行时正确）
.venv/bin/python -m compileall -q server.py engine_adapters.py \
  media_workspace.py media_cli.py render_planner.py \
  setup_manager.py process_supervisor.py system_probe.py

# 基线 5d43e7f 的浏览器 E2E（mock host）
CHROME_PATH=/opt/google/chrome/chrome node tests/e2e/run.mjs
```

以上为 Linux 审计环境的可执行写法；
Windows 对应入口为 README 中的 `.\.venv\Scripts\python.exe`
与 PowerShell 命令，命令语义相同。

本轮已在基线 `5d43e7f` 独立复跑：
Python 110 例（108 通过 / 1F / 1E）、JS 92/92、
E2E 29 场景 / 123 断言、`compileall` exit 0，
结果与审计证据一致。

| 命令 | 本任务工作区（276168b） | 基线 5d43e7f（本轮复跑） |
| --- | --- | --- |
| `python -m unittest discover -s tests/py -v` | 33 例：31 通过，1 failure（POSIX 路径语义），1 error（`Workbench()` 缺 `config`） | 110 例：108 通过，1 failure + 1 error（同上两项） |
| `node --test tests/js/*.test.mjs` | 21 通过 / 0 失败 | 92 通过 / 0 失败 |
| `python -m compileall -q ...` | exit 0 | 8 文件 exit 0 |
| `node tests/e2e/run.mjs` | 该快照无 `tests/e2e` | 29 场景 / 123 断言全部 PASS |

两项 Python 失败已由审计归因：
`Workbench()` 签名漂移属测试缺陷，POSIX 路径语义属环境差异，
均不等于产品功能失败。详见 `10-qa-review/REVIEW.md`。

### 11.4 审计证据索引

证据根目录：
`/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/audit-tc-p0-001/TelaCanvas-Audit-5d43e7f/`

| 里程碑 | 审计条目（TC 编号） | 证据位置 |
| --- | --- | --- |
| M1 | `TC-REL-DATA-001`、`TC-REL-DATA-002`、`TC-BE-DATA-001`、`TC-BE-DATA-002`、`TC-BE-TASK-001`～`004`、`TC-QA-TEST-001`～`004`、`TC-REL-004` | `11-reliability/evidence/durability-r1.json`、`03-backend/logs/browser-probe.log`、`07-release/logs/durability-raw.json`、`06-qa/test-results.csv`、`07-release/logs/pytests.log` |
| M2 | `TC-REL-PERF-001`～`003`、`TC-ARCH-001`～`003`、`TC-ARCH-010`、`TC-FE-CODE-002`、`TC-FE-CODE-013` | `07-release/logs/perf-raw.json`、`02-frontend/logs/probe-run1.json`、`01-architecture/hotspots.csv` |
| M3 | `TC-DSN-UI-001`～`006`、`TC-DSN-UI-008`、`TC-DSN-UI-021`、`TC-DSN-UI-023` | `05-design/screenshots/`、`05-design/contrast.csv`、`05-design/tokens.csv` |
| M4 | `TC-PRD-UX-001`～`006`、`TC-PRD-UX-008`、`TC-PRD-UX-016` | `04-product/screenshots/S01`～`S22`、`04-product/issues.csv` |
| M5 | `TC-REL-002` | `07-release/logs/host-runtime.txt`、`process_supervisor.py`、`launch.py` |
| M6 | `TC-REL-001`、`TC-REL-003` | `07-release/licenses.csv`、`00-lead/dependencies.csv` |

完整的原始条目 → 最终编号 → 处置 → 里程碑映射见
`docs/AUDIT-TRACEABILITY.md`。
