# ARCH · Tela Canvas 架构与长篇视频可扩展点

> 基线：分支 `explore/long-video`，commit `276168b`（main HEAD）。以下行号均来自该 commit 的真实文件，未在 Linux 上验证的 Windows 专属链路已标注。

## 1. 运行时拓扑

- 单进程 `CanvasHost`（[server.py](file:///workspace/explore-longvideo/server.py#L60-L129)）同时承载两个 aiohttp Application：
  - 主应用 17888：`create_main_app`（[server.py](file:///workspace/explore-longvideo/server.py#L513-L553)），路由 `/ports`、`/metrics`、`/setup/*`、`/graph`、`/{engine:t|m|c}/*` 代理、`/lib/*` 素材库、`/vault/*`、`/seed/*`、`/tools/*`、`/prod/*`、静态兜底。
  - 原生设置代理 17891：`create_native_app`（[server.py](file:///workspace/explore-longvideo/server.py#L556-L600)），把请求转发给 Studio 原生设置（Windows 端才可用，Linux 无法复现）。
- 同源策略：`local_guard` 校验 Host（[server.py](file:///workspace/explore-longvideo/server.py#L514-L518)）；`native_guard` 拒绝跨站 `Sec-Fetch-Site` 与危险路径 token（[server.py](file:///workspace/explore-longvideo/server.py#L559-L567)）。

## 2. 前端模块划分（原生 ESM，无框架）

| 模块 | 职责 | 关键位置 |
| --- | --- | --- |
| [js/app.js](file:///workspace/explore-longvideo/js/app.js) | 视图渲染、DOM 事件分发、装配纯模块 | 导入清单 L5-L75；创作节点 UI L752-L808；动作分发 L3560-L3620；输入绑定 L3777-L3819 |
| [js/director.js](file:///workspace/explore-longvideo/js/director.js) | 叙事领域：导演技能、分镜解析、拆镜、9 阶段托管状态机 | `STORY_SKILL` L6-L16；`parseShots` L58-L75；`rememberStoryboard` L188-L210；`createShotNodes` L271-L306；`DirectorEngine` L335-L763 |
| [js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js) | 画布数据模型、节点类型、布局、剪辑清单校验 | `NODE_NAMES` L5-L18；`createNode` L122-L170；`clipList` L432-L435；`validateClipEdits` L436-L448 |
| [js/engines.js](file:///workspace/explore-longvideo/js/engines.js) | 多后端（Studio / Mie / SeedVR2）适配与状态 | `getAdapter`、`EngineStatusStore` |
| [js/setup-view.js](file:///workspace/explore-longvideo/js/setup-view.js) | 安装与环境诊断 | — |
| [js/api.js](file:///workspace/explore-longvideo/js/api.js) | 三个 origin 与请求封装 | `STUDIO_ORIGIN` 等 |

## 3. 数据流：叙事 → 镜头 → 成片

1. 创作节点保存 `idea / script / md / inventory / missing / questions`（页签定义见 [js/director.js](file:///workspace/explore-longvideo/js/director.js#L18-L24)）。
2. 点「追问 / 写剧本 / 盘点素材 / 按意见修改 / 生成分镜」→ `DirectorEngine.execute`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L442-L474)）→ `askDirector`（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L3232-L3277)）→ `POST /prod/ai`（[server.py](file:///workspace/explore-longvideo/server.py#L488-L492)）→ `StudioGateway.chat_director`（[engine_adapters.py](file:///workspace/explore-longvideo/engine_adapters.py#L289-L321)），系统提示 = `"你是影视导演。" + 托管工作手册 + storyInstruction`（[engine_adapters.py](file:///workspace/explore-longvideo/engine_adapters.py#L315)）。
3. 分镜回稿先过 `rememberStoryboard`：从 1 连续编号、每镜有正文、**最多 8 镜**（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L188-L210)）。
4. 「拆为镜头」→ `createShotNodes`：每镜生成 `text` 提示词节点 + `video` 生成节点，`carry` 勾选的图片随镜连入（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L271-L306)）；上限 **32 镜**，旧节点保留。
5. 托管批处理：`script → board → video → review → (hd → reviewHD) → next → edit → export`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L633-L751)），每阶段经 `ports` seam 调 AI、`runNode`、`renderCut`。
6. 剪辑台 `cut` 节点按 `clipList` 顺序取入出点（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L432-L448)）→ `POST /prod/render`（[server.py](file:///workspace/explore-longvideo/server.py#L493-L494)）→ `RenderPlanner.render`（[render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L142-L188)）→ `build_render_plan` 生成 ffmpeg `filter_complex` 拼接（[render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L58-L118)），输出到 `outputs/edits`（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L140)）。

## 4. 长篇（≥10 分钟）的现有硬边界

| 边界 | 证据 | 对长篇的影响 |
| --- | --- | --- |
| AI 分镜 ≤8 镜 | prompt [js/director.js](file:///workspace/explore-longvideo/js/director.js#L29-L30) + 校验 L188-L210 | 5 秒/镜时一次只覆盖约 40 秒 |
| 手动拆镜 ≤32 镜 | [js/director.js](file:///workspace/explore-longvideo/js/director.js#L277-L279) | 32×5 秒 ≈ 2.7 分钟 |
| 单次合成 ≤32 段 | [render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L65-L66)、[render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L143-L144) | 600 秒需至少 4 段合成再拼接 |
| 镜头时长无预算 | `video` 节点默认 `seconds: 5`（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L134)）；分镜提示词无时长字段 | 总时长不可控，只能成片后才知道 |
| 无幕/场层级 | `story.shots` 是扁平 id 数组（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L286-L305)）；节点无分组字段 | 长篇无法按幕分批推进与局部重做 |
| 参考素材 ≤12 份/12 帧 | [js/director.js](file:///workspace/explore-longvideo/js/director.js#L241-L247) | 角色一致性靠少量参考图 + 文本复述 |

按 5 秒/镜估算：600 秒 ≈ 120 镜 ≈ 15 批 AI 分镜、4 段合成。

## 5. 可扩展点（按侵入性排序）

1. **纯函数层（低风险）**：新增零 DOM 模块，只做时长预算/节拍解析，可被 `node:test` 直接覆盖。本轮 `js/story-plan.js`（时长预算）与 `js/director.js` 新增 `parseBeats` 走这条路径。
2. **阶段扩展（低风险）**：`storyInstruction` 的 `steps` 表（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L32-L42)）+ `DirectorEngine.execute` 的 action 列表（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L442)）+ 节点 UI 按钮（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L777-L781)）。
3. **页签扩展（中风险）**：`PREP_TABS`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L18-L24)）联动 `parseMarkdownImport`（L104-L116）、`prepExport`（L97-L102）、UI（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L764-L775)）；需同步补 Markdown 导入正则。
4. **批次编排（中风险）**：`job.queue / job.done / job.index`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L575-L585)）已支持多镜顺序执行，可扩展为「按幕分批」。
5. **渲染分批（中高风险）**：`build_render_plan` + `MediaCLI.run_ffmpeg`（[media_cli.py](file:///workspace/explore-longvideo/media_cli.py#L137-L139)）；需二次拼接与中间文件清理，Windows 路径/磁盘预算另算。
6. **引擎时长能力（高风险）**：`video.p.seconds` 与各后端约束（[engine_adapters.py](file:///workspace/explore-longvideo/engine_adapters.py)），不同 Studio/Mie 版本可用时长不同，需探测而非硬编码。

## 6. 本轮改造落点

- 采纳 1：时长预算与分批规划 → `js/story-plan.js` + `js/director.js` 提示词约束 + 创作节点摘要。
- 采纳 2：分层节拍大纲 → `STORY_SKILL.outline`、`parseBeats`、`outline` 阶段与页签。
- 详见 `research/proposals/` 与 `research/STATE.md`。
