# TelaCanvas 审计问题追溯表

版本：1.0（TC-M1-001 / Agent B）

## 1. 用途与口径

本文件把 TC-P0-001 各审计 Agent 的**全部原始条目**映射到
最终问题编号、处置、状态、未纳入原因和里程碑，确保：

- 每个原始 Agent、原始 ID 都能被定位；
- 最终 42 条有效问题都能回溯到原始证据；
- 未进入最终 42 条的条目都有明确处置原因；
- 不扩大 42 条有效问题，也不遗漏任何原始条目。

| 项 | 值 |
| --- | --- |
| 仓库 | `TT-106/TelaCanvas` |
| 分支 | `explore/long-video` |
| 基线 SHA | `5d43e7f62a8a28ac77d6ac5360cf7e29110503b6` |
| 证据根目录 | `/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/audit-tc-p0-001/TelaCanvas-Audit-5d43e7f/` |
| 最终问题清单 | `issues.csv`（42 条） |
| 裁定池 | `08-review/verified-issues.csv`（55 行） |
| 编号映射 | `issue-id-map.csv`（55 行） |

### 1.1 状态词

| 状态 | 含义 |
| --- | --- |
| ACCEPTED | 进入最终 42 条，保留为独立问题 |
| MERGED | 与另一条问题同一根因，合并计数，不单独进入 42 条 |
| REJECTED | 统计、索引或基线口径不成立，撤销 |
| DEFERRED | 原始条目有效，但未进入 08 R1 复核抽样，42 条不扩大 |
| NEEDS_EVIDENCE | 证据包不可访问或未交付，不能映射到最终编号 |

### 1.2 计数口径

55 行裁定池 = 42 条有效问题 + 4 条并入行 + 3 条撤销 + 3 条待补证据 + 3 条 Git 范围检查。
因此 42 不是对 55 的删减，而是“合并去重、剔除统计/范围项”后的实质问题数。

本表的 MERGED 共 17 条：

- 4 条为 08 明示并入（`UX-007`、`ARCH-004`、`DATA-003-BE`、`CODE-005`）；
- 13 条为追溯判定同源并入（同一代码路径或同一现象），
  用于避免同一问题在多个 Agent 下重复计数，不改变 08 的裁定与等级。

## 2. 总览

| 指标 | 数量 |
| --- | ---: |
| 原始条目（02–07 CSV + 01 架构 + 06 QA） | **150** |
| 已追踪原始条目 | **150** |
| 遗漏原始条目 | **0** |
| 最终有效问题 | **42** |
| ACCEPTED | 42 |
| MERGED | 17 |
| DEFERRED | 91 |
| 另：统计/索引类 REJECTED | 3 |
| 另：覆盖类 NEEDS_EVIDENCE | 3 |
| 另：Git 范围检查（非产品问题） | 3 |

### 2.1 分 Agent 统计

| 原始 Agent | 原始条目 | ACCEPTED | MERGED | DEFERRED |
| --- | ---: | ---: | ---: | ---: |
| 01-architecture | 31 | 4 | 5 | 22 |
| 02-frontend | 19 | 2 | 1 | 16 |
| 03-backend | 17 | 6 | 4 | 7 |
| 04-product | 22 | 8 | 6 | 8 |
| 05-design | 23 | 9 | 0 | 14 |
| 06-qa | 15 | 4 | 0 | 11 |
| 07-release | 23 | 9 | 1 | 13 |
| **合计** | **150** | **42** | **17** | **91** |

## 3. 最终 42 条问题索引

| TC 编号 | 等级 | 领域 | 标题 | 原始条目（含并入） | 里程碑 | 复核裁定 |
| --- | --- | --- | --- | --- | --- | --- |
| `TC-REL-001` | P0 | 发布/合规 | 仓库无根 LICENSE，内置 GPL-3.0 与无许可声明文件 | 07/REL-001 | M6 | CONFIRMED |
| `TC-REL-DATA-001` | P0 | 数据/本地存储 | JSON 损坏静默回退默认画布并覆盖原数据（唯一副本不可逆丢失） | 07/DATA-001 | M1 | UPGRADED |
| `TC-ARCH-001` | P1 | 架构/宿主 | CanvasHost 承担路由+业务+媒体编排 | 01/ARCH-001 | M2 | CONFIRMED |
| `TC-ARCH-002` | P1 | 架构/前端单体 | js/app.js 4694 行、185 函数，视图+调度+装配 | 01/ARCH-002 | M2 | CONFIRMED |
| `TC-ARCH-003` | P1 | 架构/状态机 | DirectorEngine.execute 427 行/154 … | 01/ARCH-003 | M2 | CONFIRMED |
| `TC-ARCH-010` | P1 | 架构/长片缓存 | 中间片缓存签名不含源文件版本 | 01/ARCH-010、03/DATA-003 | M2 | CONFIRMED |
| `TC-BE-DATA-001` | P1 | 数据/前端持久化 | 陈旧标签页整块保存覆盖 job id | 03/DATA-001 | M1 | CONFIRMED |
| `TC-BE-TASK-001` | P1 | 后端/幂等 | 提交响应丢失或提交中刷新导致重复受理 | 03/TASK-001 | M1 | CONFIRMED |
| `TC-BE-TASK-002` | P1 | 后端/并发 | 双标签页对同一节点重复提交 | 03/TASK-002 | M1 | CONFIRMED |
| `TC-BE-TASK-003` | P1 | 后端/状态判定 | Studio 任意 JSON 404 被判为任务确认不存在 | 03/TASK-003 | M1 | CONFIRMED |
| `TC-BE-TASK-004` | P1 | 后端/SeedVR2 | 不在队列且无历史被判 error 并清除 job | 03/TASK-004 | M1 | CONFIRMED |
| `TC-DSN-UI-001` | P1 | 设计/响应式 | 1441–1574px 底部提示与工具栏重叠 | 05/UI-001 | M3 | CONFIRMED |
| `TC-DSN-UI-002` | P1 | 设计/状态反馈 | 失败/丢失/排队/生成中视觉完全一致 | 05/UI-002 | M3 | CONFIRMED |
| `TC-DSN-UI-003` | P1 | 设计/对齐 | 剪辑台片段行 × 换行错位、行高不一 | 05/UI-003 | M3 | CONFIRMED |
| `TC-DSN-UI-004` | P1 | 设计/布局 | AI 创作节点被压成 324px 窄高条 | 04/UX-017、05/UI-004 | M3 | CONFIRMED |
| `TC-DSN-UI-008` | P1 | 设计/对比度 | 深色主按钮文字 3.65:1 低于 AA | 05/UI-008 | M3 | CONFIRMED |
| `TC-QA-TEST-004` | P1 | QA/流程 | 仓库无任何 CI/lint/类型/覆盖率门禁 | 01/ARCH-011、06/TEST-004 | M1-008 | CONFIRMED |
| `TC-REL-002` | P1 | 发布/更新 | 无版本号/更新检查/回滚，端口已开即复用旧宿主 | 01/ARCH-009、07/REL-002 | M5 | CONFIRMED |
| `TC-REL-003` | P1 | 发布/依赖 | 无离线安装包，pip 依赖未锁定 | 07/REL-003 | M6 | CONFIRMED |
| `TC-REL-DATA-002` | P1 | 数据/持久化 | 画布唯一副本在 localStorage，无磁盘副本与自动导出 | 01/ARCH-004、04/UX-007、07/DATA-002 | M1 | MERGED |
| `TC-REL-PERF-001` | P1 | 性能 | draw() 全量重建 + 逐节点强制回流 | 01/CODE-002、02/CODE-005、07/PERF-001、07/PERF-008 | M2 | DOWNGRADED |
| `TC-BE-DATA-002` | P2 | 后端/任务索引 | 宿主无服务端任务登记，恢复完全依赖 localStorage | 03/DATA-002 | M1 | CONFIRMED |
| `TC-DSN-UI-005` | P2 | 设计/留白 | 参数侧栏约 70% 垂直空白 | 04/UX-010、05/UI-005 | M3 | CONFIRMED |
| `TC-DSN-UI-006` | P2 | 设计/弹窗 | 设置弹窗宽度随页签 495↔810 跳变 | 05/UI-006 | M3 | CONFIRMED |
| `TC-DSN-UI-021` | P2 | 设计/缩放 | 整理画布后 fit 到不可读缩放 | 05/UI-021 | M3 | CONFIRMED |
| `TC-DSN-UI-023` | P2 | 设计/主题 | 四个经典配色缩略图渲染为同一渐变 | 05/UI-023 | M3 | CONFIRMED |
| `TC-FE-CODE-002` | P2 | 前端/撤销 | 只有撤销没有重做 | 02/CODE-002、04/UX-021 | M2 | CONFIRMED |
| `TC-PRD-UX-001` | P2 | 产品/信息架构 | 无“项目”概念，新建入口深 | 04/UX-001、04/UX-022 | M4 | DOWNGRADED |
| `TC-PRD-UX-002` | P2 | 产品/素材导入 | 无 Studio 时导入失败且无错误态/重试 | 04/UX-002、04/UX-019 | M4 | DOWNGRADED |
| `TC-PRD-UX-003` | P2 | 产品/分镜布局 | 拆分/整理后 fit 到不可读缩放 | 04/UX-003 | M4 | DOWNGRADED |
| `TC-PRD-UX-004` | P2 | 产品/反馈 | 每节点重复红色预检块 | 04/UX-004 | M4 | DOWNGRADED |
| `TC-PRD-UX-005` | P2 | 产品/空状态 | 离线历史显示“还没有生成结果” | 03/CODE-002、04/UX-005 | M4 | DOWNGRADED |
| `TC-PRD-UX-006` | P2 | 产品/版本管理 | take 多版本不可发现 | 04/UX-006 | M4 | DOWNGRADED |
| `TC-PRD-UX-008` | P2 | 产品/配置 | 未配置模型无前置状态，点击后才报错 | 04/UX-008 | M4 | DOWNGRADED |
| `TC-PRD-UX-016` | P2 | 产品/响应式 | 1280 顶栏“显存一 ›”，保存状态不可读 | 04/UX-016 | M3 | CONFIRMED |
| `TC-QA-TEST-001` | P2 | QA/产品缺陷 | resize-test 在 story 节点稳定失败 | 06/TEST-001 | M1-008 | CONFIRMED |
| `TC-QA-TEST-002` | P2 | QA/测试缺陷 | Workbench() 构造缺 config，用例必然 error | 03/CODE-003、06/TEST-002 | M1-008 | CONFIRMED |
| `TC-QA-TEST-003` | P2 | QA/可移植性 | POSIX 上 Windows 路径语义用例必然失败 | 06/TEST-003 | M1-008 | CONFIRMED |
| `TC-REL-004` | P2 | 发布/测试口径 | 测试基线数字与派发口径不符 | 07/REL-004 | M1-008 | DOWNGRADED |
| `TC-REL-PERF-003` | P2 | 发布/轮询 | 空闲 60s 33 次固定轮询，不随可见性收敛 | 01/CODE-013、03/CODE-004、07/PERF-003 | M2 | CONFIRMED |
| `TC-FE-CODE-013` | P3 | 前端/状态 | 切画布清空撤销栈；x=0 时重置视口 | 02/CODE-013 | M2 | CONFIRMED |
| `TC-REL-PERF-002` | P3 | 性能 | 拖拽/框选期间每次 pointermove 重建全部连线 | 07/PERF-002 | M2 | DOWNGRADED |

> `TC-REL-DATA-002` 的“复核裁定”为 MERGED，表示它是吸收
> `07/DATA-002`、`04/UX-007`、`01/ARCH-004` 三条同根因条目的合并主条，
> 在 42 条清单中按 1 条 P1 计数，并非未采纳。
## 4. 逐 Agent 原始条目追踪

### 4.1 01-architecture

| 原始 ID | 原级 | 标题 | 最终 ID / 处置 | 状态 | 未纳入原因 / 处置依据 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- |
| `ARCH-001` | P1 | `CanvasHost` 承担路由 + 业务 + 媒体编排，宿主未变薄 | `TC-ARCH-001` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M2 |
| `ARCH-002` | P1 | `js/app.js` 是视图 + 控制器 + 装配 + 调度的单体 | `TC-ARCH-002` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M2 |
| `ARCH-003` | P1 | 托管状态机单函数 427 行，且 phase 与轮询跨模块隐式耦合 | `TC-ARCH-003` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M2 |
| `ARCH-004` | P1 | 工作副本仅 `localStorage` 单键，无 schema 版本与迁移 | `TC-REL-DATA-002` | MERGED | 08 明示 MERGED：与 DATA-002、UX-007 同一根因 | M1 |
| `ARCH-005` | P2 | 端口与 Origin 常量分散，无单一配置源 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `ARCH-006` | P2 | 外部后端契约靠正则/字符串/脚本注入，已出现漂移 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `ARCH-007` | P2 | 全局 `ai_gate` 串行 AI、渲染与场景导出，渲染期间 AI 不可用 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `ARCH-008` | P2 | 无日志/可观测层 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `ARCH-009` | P2 | 启动以“端口已开”判定服务就绪，可能打开错误服务 | `TC-REL-002` | MERGED | 同源并入：端口已开即复用旧宿主（process_supervisor.py:81-84） | M5 |
| `ARCH-010` | P1 | 长片中间片缓存签名不含源文件版本，同路径重渲可能复用旧段 | `TC-ARCH-010` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M2 |
| `ARCH-011` | P2 | 测试与工具链重复，且无 CI/lint/包清单 | `TC-QA-TEST-004` | MERGED | 同源并入：无 CI/lint/包清单 | M1-008 |
| `ARCH-012` | P3 | 本地只读接口无 Origin/Referer 校验，也无 token | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M6 |
| `ARCH-013` | P3 | 原生设置代理通过改写 Studio HTML 注入脚本 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M5 |
| `ARCH-014` | P3 | 架构文档行号漂移，易误导后续审计 | —（未纳入） | DEFERRED | 文档行号漂移，属文档口径问题；未进入裁定池 | M6 |
| `ARCH-015` | P2 | 生成物写入外部 Tela 目录，存储根分裂 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-001` | P2 | `shotNumber` 与 `shotNumberOf` 双实现且语义不同 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-002` | P2 | `draw()` 全量 `innerHTML` 重绘 + 全局图标重建 | `TC-REL-PERF-001` | MERGED | 同源并入：draw() 全量重绘 | M2 |
| `CODE-003` | P2 | 任务轮询 O(n²)：每节点一次全量查询 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-004` | P2 | 异常吞噬与错误码扁平化 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-005` | P3 | `/prod/render` 直接索引 `payload["clips"]` | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `CODE-006` | P3 | 预留分支以硬编码拒绝存在（burn / 非 external TTS） | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-007` | P2 | 全局 512 MB 请求体上限，无按路由细分 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-008` | P2 | `icons.js` 524 KB 同步加载 + 每次渲染重建图标 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-009` | P3 | 单文件全局 CSS，13 处 `!important` | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-010` | P3 | `window.telaCanvas` 暴露 20+ 内部对象，测试依赖内部结构 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-011` | P3 | 事件循环内同步 I/O | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-012` | P3 | 中间产物清理不完整 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `CODE-013` | P3 | 前端轮询无可见性门控/停止路径 | `TC-REL-PERF-003` | MERGED | 同源并入：轮询无可见性门控 | M2 |
| `CODE-014` | P3 | ASS 字幕未转义 `{}`，覆写标签可注入 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `CODE-015` | P3 | `parseBackup` 不校验节点类型白名单与链接引用 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `CODE-016` | P3 | 静态资源一律 `no-store`，无 ETag/条件请求 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |

### 4.2 02-frontend

| 原始 ID | 原级 | 标题 | 最终 ID / 处置 | 状态 | 未纳入原因 / 处置依据 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- |
| `CODE-001` | P2 | draw() 整表重建导致焦点/光标/播放/滚动丢失 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-002` | P2 | 只有撤销没有重做 | `TC-FE-CODE-002` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M2 |
| `CODE-003` | P2 | 参数编辑不进入撤销栈且撤销会跳过参数改动 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `CODE-004` | P2 | 新增节点与整理画布强制 fit() 重置用户视口 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-005` | P2 | 大画布整表重绘与拖动超出单帧预算 | `TC-REL-PERF-001` | MERGED | 08 明示 MERGED：同一现象同一测量路径 | M2 |
| `CODE-006` | P2 | 多选后 Delete 不删除且无批量删除入口 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M4 |
| `CODE-007` | P3 | 滚轮缩放锚点纵向偏移 56px | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-008` | P3 | 低缩放下端口命中面过小 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-009` | P3 | dragBand 覆盖标题按钮顶部 6px | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-010` | P3 | 右键节点主体无任何菜单 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-011` | P3 | 长镜头名截断且无提示 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-012` | P3 | 同端口多连线完全重叠且无连线级交互 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-013` | P3 | 切画布清空撤销栈且 x=0 时重置视口 | `TC-FE-CODE-013` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P3） | M2 |
| `CODE-014` | P3 | 有任务运行时撤销被整体拒绝 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `CODE-015` | P3 | 缺键盘批量与微移操作 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `CODE-016` | P3 | pollNode 完成分支死代码写入 undefined | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `UI-001` | P3 | 超长标题/窄节点下的截断与换行观感 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-002` | P3 | 特殊节点端口语义不一致 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UX-001` | P3 | 节点高度只能增高不能压缩 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |

### 4.3 03-backend

| 原始 ID | 原级 | 标题 | 最终 ID / 处置 | 状态 | 未纳入原因 / 处置依据 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- |
| `CODE-001` | P2 | Mie /api/jobs 只返回最近 60 条 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `CODE-002` | P3 | 历史面板吞掉 Studio/Mie 错误 | `TC-PRD-UX-005` | MERGED | 08 指出同源：历史面板吞错/空态误导 | M4 |
| `CODE-003` | P3 | mie-template Workbench 测试签名漂移 | `TC-QA-TEST-002` | MERGED | 同源并入：Workbench() 签名漂移 | M1-008 |
| `CODE-004` | P3 | /metrics 每 2.2s 拉起 nvidia-smi 并做 150ms CPU 采样 | `TC-REL-PERF-003` | MERGED | 同源并入：/metrics 2.2s 固定轮询 | M2 |
| `TASK-001` | P1 | 提交响应丢失或提交中刷新会导致重复受理与重复计算 | `TC-BE-TASK-001` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M1 |
| `TASK-002` | P1 | 两个标签页可对同一节点重复提交 | `TC-BE-TASK-002` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M1 |
| `TASK-003` | P1 | Studio 任意 JSON 404 都被当作任务确认不存在 | `TC-BE-TASK-003` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M1 |
| `TASK-004` | P1 | SeedVR2 未在队列且无历史被判 error 并清除 job | `TC-BE-TASK-004` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M1 |
| `TASK-005` | P2 | Mie 重启后 job 永久 unknown 无法自动恢复 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `TASK-006` | P2 | 取消语义不一致，取消后可能继续计算 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `TASK-007` | P2 | 自动下游可能取消正在运行的子任务 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `TASK-008` | P2 | 轮询固定 1.1s 无退避、unknown 永久、串行且整板写盘 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `TASK-009` | P2 | 三后端 not_found/done/进度语义不统一 | —（未纳入） | DEFERRED | 统一状态语义的直接前身，建议随 M1-005 一并处理；未进入裁定池 | M1 |
| `TASK-010` | P3 | Studio/Mie 结果 URL 直连后端 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M4 |
| `DATA-001` | P1 | 陈旧标签页整块保存覆盖 job id | `TC-BE-DATA-001` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M1 |
| `DATA-002` | P2 | 宿主无服务端任务登记，恢复完全依赖浏览器 localStorage | `TC-BE-DATA-002` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M1 |
| `DATA-003` | P2 | 分段缓存键不含源文件内容标识 | `TC-ARCH-010` | MERGED | 08 明示 MERGED：同一缓存签名缺陷 | M2 |

### 4.4 04-product

| 原始 ID | 原级 | 标题 | 最终 ID / 处置 | 状态 | 未纳入原因 / 处置依据 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- |
| `UX-001` | P1 | 首次引导/项目概念 | `TC-PRD-UX-001` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M4 |
| `UX-002` | P1 | 素材导入 | `TC-PRD-UX-002` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M4 |
| `UX-003` | P1 | 分镜/画布可读性 | `TC-PRD-UX-003` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M4 |
| `UX-004` | P1 | 分镜/全局状态 | `TC-PRD-UX-004` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M4 |
| `UX-005` | P1 | 历史/空状态 | `TC-PRD-UX-005` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M4 |
| `UX-006` | P1 | 挑片/版本管理 | `TC-PRD-UX-006` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M4 |
| `UX-007` | P1 | 项目/持久化 | `TC-REL-DATA-002` | MERGED | 08 明示 MERGED：仅 localStorage 单副本 | M1 |
| `UX-008` | P1 | 剧本/模型配置 | `TC-PRD-UX-008` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M4 |
| `UX-009` | P2 | 术语/信息密度 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UX-010` | P2 | 参数面板 | `TC-DSN-UI-005` | MERGED | 同源并入：参数侧栏大面积留白 | M3 |
| `UX-011` | P2 | 面板/遮挡 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UX-012` | P2 | 素材库 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M4 |
| `UX-013` | P2 | 剪辑/导出 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M4 |
| `UX-014` | P2 | 环境配置 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M5 |
| `UX-015` | P2 | 表单校验 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UX-016` | P2 | 响应式/状态 | `TC-PRD-UX-016` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M3 |
| `UX-017` | P2 | 剧本编辑/按钮层级 | `TC-DSN-UI-004` | MERGED | 同源并入：AI 创作节点过窄/信息过密 | M3 |
| `UX-018` | P2 | 批量操作 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M4 |
| `UX-019` | P3 | 错误文案 | `TC-PRD-UX-002` | MERGED | 同源并入：直接暴露底层原始异常 | M4 |
| `UX-020` | P3 | AI 扩写弹窗 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UX-021` | P3 | 编辑恢复 | `TC-FE-CODE-002` | MERGED | 同源并入：只有撤销、没有重做 | M2 |
| `UX-022` | P3 | 首屏示例 | `TC-PRD-UX-001` | MERGED | 同源并入：首次启动示例画布与项目心智 | M4 |

### 4.5 05-design

| 原始 ID | 原级 | 标题 | 最终 ID / 处置 | 状态 | 未纳入原因 / 处置依据 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- |
| `UI-001` | P1 | 底部提示胶囊与底部工具栏重叠 | `TC-DSN-UI-001` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M3 |
| `UI-002` | P1 | 任务失败、丢失、排队、生成中在视觉上完全一致 | `TC-DSN-UI-002` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M3 |
| `UI-003` | P1 | 剪辑台片段行的删除按钮换行错位 | `TC-DSN-UI-003` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M3 |
| `UI-004` | P1 | AI 创作节点呈 324×1517 的窄高条 | `TC-DSN-UI-004` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M3 |
| `UI-005` | P2 | 参数侧栏约 70% 垂直空间为空 | `TC-DSN-UI-005` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M3 |
| `UI-006` | P2 | 全局设置弹窗宽度随页签翻倍 | `TC-DSN-UI-006` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M3 |
| `UI-007` | P2 | 模态遮罩过弱 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-008` | P1 | 深色模式主按钮文字对比度不足 | `TC-DSN-UI-008` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M3 |
| `UI-009` | P2 | 连线在浅色主题下对比不足 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-010` | P2 | 提示条文字对比不足 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-011` | P2 | 画布节点无法用键盘选中/移动/删除 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-012` | P2 | 端口命中区过小 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-013` | P3 | 图标尺寸与笔画混用 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-014` | P2 | 连接错误提示条遮挡顶栏操作按钮 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-015` | P2 | 加载态无骨架与进度 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-016` | P2 | 禁用态仅降透明度 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-017` | P2 | 素材库把文件夹与媒体混排同一网格 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M4 |
| `UI-018` | P2 | 添加节点菜单 12 项平铺且远离触发按钮 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-019` | P3 | 历史分组标题使用 ISO 日期 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-020` | P3 | 节点类型标签 9.5px | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-021` | P2 | 整理画布后自动拟合到 37%，内容不可读 | `TC-DSN-UI-021` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M3 |
| `UI-022` | P3 | 蓝图 21 的“21 蓝图/TELA”签名与右下缩放控件争位 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M3 |
| `UI-023` | P2 | 经典配色缩略图完全相同 | `TC-DSN-UI-023` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M3 |

### 4.6 06-qa

| 原始 ID | 原级 | 标题 | 最终 ID / 处置 | 状态 | 未纳入原因 / 处置依据 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- |
| `TEST-001` | P2 | AI 创作节点宽度被更高优先级规则覆盖 | `TC-QA-TEST-001` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M1-008 |
| `TEST-002` | P2 | Workbench() 构造缺少 config 参数 | `TC-QA-TEST-002` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M1-008 |
| `TEST-003` | P2 | Windows 路径语义用例在 POSIX 必然失败 | `TC-QA-TEST-003` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M1-008 |
| `TEST-004` | P1 | 仓库无任何 CI 配置 | `TC-QA-TEST-004` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M1-008 |
| `TEST-005` | P2 | 无 lint、格式化与类型检查 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1-008 |
| `TEST-006` | P2 | 无覆盖率采集 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1-008 |
| `TEST-007` | P2 | E2E 只跑 mock host | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1-008 |
| `TEST-008` | P2 | 7 个 cjs 脚本非 hermetic | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1-008 |
| `TEST-009` | P3 | 开发依赖未声明未锁定 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1-008 |
| `TEST-010` | P3 | Windows 脚本与路径行为无自动化 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M5 |
| `TEST-011` | P3 | 音频与字幕无浏览器端到端 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M6 |
| `TEST-012` | P3 | 无大画布与长时轮询测试 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `TEST-013` | P3 | 原生设置 iframe 无浏览器验证 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M5 |
| `TEST-014` | P3 | 外部服务契约全部为 mock 假设 | —（未纳入） | DEFERRED | 外部服务不可达（BLOCKED）；未进入裁定池 | M6 |
| `TEST-015` | P3 | 无干净机器安装冒烟 | —（未纳入） | DEFERRED | 干净 Windows 安装未执行（NOT RUN）；未进入裁定池 | M5 |

### 4.7 07-release

| 原始 ID | 原级 | 标题 | 最终 ID / 处置 | 状态 | 未纳入原因 / 处置依据 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- |
| `DATA-001` | P1 | 本地存储 JSON 损坏时静默回退默认画布并立刻覆盖原数据 | `TC-REL-DATA-001` | ACCEPTED | —（进入最终 42 条；08 裁定 UPGRADED / P0） | M1 |
| `DATA-002` | P1 | 画布唯一副本在浏览器 localStorage，无磁盘副本、无自动导出 | `TC-REL-DATA-002` | ACCEPTED | —（进入最终 42 条；合并主条，08 裁定 MERGED / P1，吸收 3 条同根因） | M1 |
| `DATA-003` | P2 | 备份 JSON 不含媒体与偏好，跨机恢复后素材引用必然失效 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M1 |
| `DATA-004` | P2 | 节点引用磁盘绝对路径；画布内“移动”是真实 rename，外部移动无法自动修复 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M4 |
| `DATA-005` | P3 | LLM API Key 由外部 Studio 明文保存在 studio_config.js… | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M6 |
| `DATA-006` | P3 | 删除进入“回收区”（rename + sidecar json），无清理策略 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M6 |
| `PERF-001` | P0 | draw() 全量重建所有节点并对每个节点强制回流，200 节点单次重绘 379.8ms | `TC-REL-PERF-001` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P1） | M2 |
| `PERF-002` | P1 | 拖拽/连线期间每次 pointermove 重建全部连线，200 节点输入延迟劣化并出现长… | `TC-REL-PERF-002` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P3） | M2 |
| `PERF-003` | P2 | 空闲轮询固定 60 秒 33 次请求，不随页面可见性或后端状态收敛 | `TC-REL-PERF-003` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P2） | M2 |
| `PERF-004` | P2 | 撤销快照对整块画布做全量 JSON.stringify，最多保留 40 份 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `PERF-005` | P3 | 512KB 同步脚本阻塞首屏，且每次 draw 重建全部图标 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `PERF-006` | P3 | 素材库缩略图无缓存，每次请求重新解码并编码 JPEG | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `PERF-007` | P3 | 素材索引按根全量驻留内存，大目录无上限保护 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M2 |
| `PERF-008` | P2 | 200 节点画布首次加载 749ms（load event），其中约 380ms 为一次性… | `TC-REL-PERF-001` | MERGED | 同源并入：首屏 draw()，原文标注同 PERF-001 | M2 |
| `REL-001` | P0 | 仓库无根 LICENSE，却内置 GPL-3.0 代码与无声明文件，再分发合规不可判定 | `TC-REL-001` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P0） | M6 |
| `REL-002` | P1 | 无版本号、无更新检查、无回滚；宿主已在运行时启动器直接复用旧进程 | `TC-REL-002` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M5 |
| `REL-003` | P1 | 无安装包/签名/离线安装；依赖区间约束，构建不可复现 | `TC-REL-003` | ACCEPTED | —（进入最终 42 条；08 裁定 CONFIRMED / P1） | M6 |
| `REL-004` | P1 | 测试基线漂移：本 SHA 实际 Python 110 例（1 失败 1 错误）、JS 92… | `TC-REL-004` | ACCEPTED | —（进入最终 42 条；08 裁定 DOWNGRADED / P2） | M1-008 |
| `REL-005` | P2 | 日志无轮转、无级别控制，全部追加写安装目录 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M6 |
| `REL-006` | P2 | 运行期写入安装目录，只读/受保护目录会静默降级 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M5 |
| `REL-007` | P2 | 仅 Windows x64 链路可验证；Linux 容器无法复现外部服务与温度链路 | —（未纳入） | DEFERRED | 环境限制说明，非产品缺陷；未进入裁定池 | M6 |
| `REL-008` | P3 | 响应头缺少 CSP/X-Content-Type-Options 等加固项 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M6 |
| `REL-009` | P3 | 无桌面封装，依赖 .cmd + 系统浏览器手工打开 | —（未纳入） | DEFERRED | P2/P3，未进入 08 R1 复核抽样；最终 42 条不扩大 | M5 |

## 5. 统计、覆盖与范围专项

### 5.1 统计/索引类（REJECTED）

| 来源 | 原始 ID | 最终处置 | 状态 | 未纳入原因 | 证据 |
| --- | --- | --- | --- | --- | --- |
| 00-lead | `STAT-107` | 撤销（不进入终榜） | REJECTED | 算术错误：110−1F−1E=108，BASELINE 与三份报告均为 108 | issues.csv / 08-review |
| 07-release | `IDX-MAKEISSUES` | 撤销（不进入终榜） | REJECTED | 07-release/logs 下不存在该文件（只有 make_csv.py、make_licenses.py） | issue-id-map.csv |
| 团队知识 | `TEAM-33-21` | 撤销（不进入终榜） | REJECTED | 实测 110/92；33/21 描述更早的 276168b 拆分提交 | issue-id-map.csv |

### 5.2 覆盖类（NEEDS_EVIDENCE）

| 来源 | 原始 ID | 最终处置 | 状态 | 未纳入原因 | 里程碑 |
| --- | --- | --- | --- | --- | --- |
| 00-lead 委派 04-product | `COV-RESEARCH` | 待补证据（不进入终榜） | NEEDS_EVIDENCE | research/** 21 篇提案的逐篇落地判定未随证据交付，保持 INVENTORIED | M4 |
| 00-lead 委派 03-backend | `COV-ASSETS` | 待补证据（不进入终榜） | NEEDS_EVIDENCE | assets/scene_build.py 与 seed.json 仅被提及一次；无 Blender，结论按 BLOCKED | M4 |
| 00-lead | `GIT-WORKTREE` | 待补证据（不进入终榜） | NEEDS_EVIDENCE | 审计 worktree 在其他沙箱不可访问，docs/AUDIT.md 无法核验 | N/A |

### 5.3 Git 范围检查（非产品问题）

| 来源 | 原始 ID | 检查项 | 状态 | 结论 |
| --- | --- | --- | --- | --- |
| 08-review 上一轮 | `GIT-LEAK` | 审计报告被写入产品仓库并 push | ACCEPTED | origin trae/agent-44952e3e7c25f518 仅多 audit/07-release/REPORT.md；范围外修改，已记录未清理 |
| 08-review 上一轮 | `GIT-NOAUDITBRANCH` | 是否有审计分支被推送 | ACCEPTED | git ls-remote --heads origin '*audit*' 为空；审计分支未 push |
| 08-review 上一轮 | `GIT-CLEAN` | 产品工作区是否有范围外修改 | ACCEPTED | 审计时工作区 git status --porcelain 为空；HEAD=276168b |

## 6. 里程碑视图

### 6.1 M1 子项

| 子项 | 对应最终条目 | 原始条目 |
| --- | --- | --- |
| M1-001 存档损坏保护 | `TC-REL-DATA-001` | 07/DATA-001 |
| M1-002 多标签页写入冲突与旧状态覆盖 | `TC-BE-DATA-001`、`TC-BE-TASK-002` | 03/DATA-001、03/TASK-002 |
| M1-003 本地备份与恢复 | `TC-REL-DATA-002` | 01/ARCH-004、04/UX-007、07/DATA-002 |
| M1-004 任务提交去重与提交中断恢复 | `TC-BE-TASK-001`、`TC-BE-TASK-002` | 03/TASK-001、03/TASK-002 |
| M1-005 统一后端任务状态语义 | `TC-BE-TASK-003`、`TC-BE-TASK-004` | 03/TASK-003、03/TASK-004 |
| M1-006 任务恢复与自动下游可靠性 | `TC-BE-DATA-002` | 03/DATA-002（另：03/TASK-005、03/TASK-007、03/CODE-001 DEFERRED） |
| M1-007 现有失败测试归因和修复 | `TC-QA-TEST-001`、`TC-QA-TEST-002`、`TC-QA-TEST-003` | 03/CODE-003、06/TEST-001、06/TEST-002、06/TEST-003 |
| M1-008 建立基础质量门禁 | `TC-QA-TEST-004`、`TC-REL-004` | 01/ARCH-011、06/TEST-004、07/REL-004 |

M1 相关但未进入 42 条的原始条目（DEFERRED）：
`03/TASK-005`、`03/TASK-006`、`03/TASK-007`、`03/TASK-009`、`03/CODE-001`、
`01/CODE-012`、`01/CODE-014`、`01/CODE-015`、`02/CODE-014`、`07/DATA-003`。
其中 `07/DATA-003`（备份不含媒体清单）属于 M1-003 的已知范围缺口，
`03/TASK-009`（三后端状态语义不统一）是 M1-005 的直接前身。

### 6.2 M2–M6

| 里程碑 | 最终条目数 | 主要 TC 编号 |
| --- | ---: | --- |
| M2 | 9 | `TC-ARCH-001`、`TC-ARCH-002`、`TC-ARCH-003`、`TC-ARCH-010`、`TC-REL-PERF-001`、`TC-FE-CODE-002`、`TC-REL-PERF-003`、`TC-FE-CODE-013`、`TC-REL-PERF-002` |
| M3 | 10 | `TC-DSN-UI-001`、`TC-DSN-UI-002`、`TC-DSN-UI-003`、`TC-DSN-UI-004`、`TC-DSN-UI-008`、`TC-DSN-UI-005`、`TC-DSN-UI-006`、`TC-DSN-UI-021`、`TC-DSN-UI-023`、`TC-PRD-UX-016` |
| M4 | 7 | `TC-PRD-UX-001`、`TC-PRD-UX-002`、`TC-PRD-UX-003`、`TC-PRD-UX-004`、`TC-PRD-UX-005`、`TC-PRD-UX-006`、`TC-PRD-UX-008` |
| M5 | 1 | `TC-REL-002` |
| M6 | 2 | `TC-REL-001`、`TC-REL-003` |

## 7. 未纳入原因分类汇总

| 原因类别 | 条数 | 说明 |
| --- | ---: | --- |
| 进入最终 42 条 | 42 | 08 R1 复核后保留的实质问题 |
| 同根因合并 | 17 | 4 条 08 明示 MERGED + 13 条同源并入（见第 4 章“处置依据”） |
| P2/P3 未抽样 | 91 | 08 R1 只复核 P0/P1 与抽样 P2/P3；不扩大 42 条 |
| 统计/索引不成立 | 3 | 107 通过数、make_issues.py、33/21 用例数 |
| 覆盖证据缺失 | 3 | research 提案、assets 审查、审计 worktree 不可达 |
| Git 范围检查 | 3 | 非产品问题，单独记录 |
| **合计** | **159** | 150 条原始条目 + 6 条统计/覆盖专项 + 3 条 Git 检查 |

## 8. 证据缺口与限制

1. `01-architecture` 没有 `issues.csv`，其 31 条原始条目取自
   `01-architecture/REPORT.md` 的 `#### ARCH-xxx / CODE-xxx` 小节；
   章节顺序与编号均保持原文，不改写等级或结论。
2. `06-qa` 没有 `issues.csv`，其 15 条原始条目取自 `06-qa/gaps.csv`；
   `06-qa/test-results.csv` 是执行记录，不重复计为问题。
3. `GIT-WORKTREE` 无法访问审计 worktree，`docs/AUDIT.md` 在共享证据包中不存在；
   该项保持 NEEDS_EVIDENCE / BLOCKED，不做推断映射。
4. 本任务沙箱只有 `276168b` 快照（52 个跟踪文件），
   基线 `5d43e7f` 对象不可用；本文件的行号、条目与证据均引用审计证据包，
   不把 `276168b` 的行号冒充基线行号。
5. 原始条目里的同号不同义（如 01/CODE-002 与 02/CODE-002、
   03/DATA-001 与 07/DATA-001）在本表中以“目录/编号”区分，
   与 `issue-id-map.csv` 的 `-BE` / `-REL` 后缀口径一致。

## 9. 校验方法

```bash
# 原始条目计数
python3 - <<'PY'
import csv,glob
for f in sorted(glob.glob('0[2-7]-*/issues.csv')):
    print(f, len(list(csv.DictReader(open(f, encoding='utf-8-sig')))))
PY

# 最终问题与裁定池
python3 -c "import csv;print(len(list(csv.DictReader(open('issues.csv',encoding='utf-8-sig')))))"
python3 -c "import csv;print(len(list(csv.DictReader(open('08-review/verified-issues.csv',encoding='utf-8-sig')))))"
```

预期：`issues.csv` 42 行；`verified-issues.csv` 55 行；
本表第 2 章“遗漏原始条目”为 0。
