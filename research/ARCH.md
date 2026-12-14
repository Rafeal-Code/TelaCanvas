# ARCH · Tela Canvas 架构与长篇视频可扩展点

> 基线：分支 `explore/long-video`，HEAD `cfb8f71`（main `276168b` + 第 1/2 轮功能 commit + 调研留档）。
> 第 2 轮已按 `2bdd31d` 逐行复核；第 3 轮按 `cfb8f71` 复核了**渲染/媒体链路**（第 7 节为新增），前端行号沿用第 2 轮实测（本轮未改前端）。
> Windows 专属链路仍未在 Linux 验证，已标注。

## 1. 运行时拓扑

- 单进程 `CanvasHost`（[server.py](file:///workspace/explore-longvideo/server.py#L60-L604)）同时承载两个 aiohttp Application：
  - 主应用 17888：`create_main_app`（[server.py](file:///workspace/explore-longvideo/server.py#L513-L554)），路由 `/ports`、`/metrics`、`/paths`、`/setup/*`、`/graph`、`/{engine:t|m|c}/*` 代理、`/lib/*` 素材库、`/vault/*`、`/seed/*`、`/tools/*`、`/prod/*`、静态兜底（L539-L553）。
  - 原生设置代理 17891：`create_native_app`（[server.py](file:///workspace/explore-longvideo/server.py#L556-L604)），转发给 Studio 原生设置（仅 Windows 可用）。
- 同源策略：`local_guard`（[server.py](file:///workspace/explore-longvideo/server.py#L515-L517)）调用 `_check_local_request`（L111）校验 Host；`native_guard`（L560）拒绝跨站 `Sec-Fetch-Site` 与危险路径 token。
- `/prod` 是业务 seam（[server.py](file:///workspace/explore-longvideo/server.py#L454-L534)）：`/capabilities`、`/catalog`、`/book`、`/movie/*`、`/frame/<name>` 走 GET；`/trash`、`/cpu`、`/ai`、`/render`、`/scene` 走 POST；`/ai`、`/render`、`/scene` 共用 `self.studio.ai_gate` 串行锁（L510-L526）。

## 2. 前端模块划分（原生 ESM，无框架）

| 模块 | 职责 | 关键位置（本轮实测） |
| --- | --- | --- |
| [js/app.js](file:///workspace/explore-longvideo/js/app.js) | 视图渲染、DOM 事件分发、装配纯模块 | 创作节点参考面板 L735-L751；`longPlanHtml` L753-L759；`prepWorkspaceHtml` L761-L792；`workCardHtml` L794-L818；`askDirector` L3232 起；参数渲染 L2770-L2827；`restoreTake` L3032-L3065 |
| [js/director.js](file:///workspace/explore-longvideo/js/director.js) | 叙事领域：导演技能、分镜解析、拆镜、托管状态机 | `STORY_SKILL` L7-L18；`PREP_TABS` L20-L27；`STORYBOARD_FORMAT` L32-L33；`OUTLINE_FORMAT` L35-L36；`storyInstruction` L38-L49；`parseShots` L65-L82；`prepBrief` L89-L103；`decodePrep` L167-L194；`rememberStoryboard` L196-L218；`parseBeats` L220-L248；`referenceList` L263-L284；`prepRequest` L286-L310；`createShotNodes` L322-L357；`DirectorEngine` L386 起，`execute` L440，批处理主循环 L696-L818 |
| [js/story-plan.js](file:///workspace/explore-longvideo/js/story-plan.js) | 时长预算纯函数（第 1 轮） | `SHOT_SECONDS` L4；`ACT_RATIO` L7；`planLongVideo` L55-L83；`storyboardBriefing` L86-L95；`storyboardBudgetClause` L98-L105 |
| [js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js) | 画布数据模型、节点类型、布局、剪辑清单校验 | `isPic` L113；`fileTitle` L115-L120；`createNode` L122-L170（`video` 默认 L134，`mie` 默认 L136-L147，`hd` 默认 L148-L160）；`createNativeBoard` L185-L217；`isAllowedConnection` L248-L269；`clipList` L432-L435；`validateClipEdits` L436-L448 |
| [js/engines.js](file:///workspace/explore-longvideo/js/engines.js) | 多后端适配与状态 | `seedvrAdapter` L137；`mieAdapter`；`studioAdapter.buildInput` L302-L343（`fl2va` L317-L319，`shots` L320-L321，`inpaint` L322-L324，默认 multiref L325-L328）；`validate` L345-L359；`ENGINE_ADAPTERS` L442 |
| [js/setup-view.js](file:///workspace/explore-longvideo/js/setup-view.js) | 安装与环境诊断 | — |
| [js/api.js](file:///workspace/explore-longvideo/js/api.js) | 三个 origin 与请求封装 | `STUDIO_ORIGIN` 等 |

## 3. 数据流：叙事 → 镜头 → 成片

1. 创作节点保存 `idea / script / outline / md / inventory / missing / questions`（页签定义 [js/director.js](file:///workspace/explore-longvideo/js/director.js#L20-L27)）。
2. 点「追问 / 分幕大纲 / 写剧本 / 盘点素材 / 按意见修改 / 生成分镜」→ `DirectorEngine.execute`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L440)）→ `askDirector`（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L3232)）→ `POST /prod/ai`（[server.py](file:///workspace/explore-longvideo/server.py#L488-L492)）→ `StudioGateway.chat_director`（[engine_adapters.py](file:///workspace/explore-longvideo/engine_adapters.py#L289-L325)）。系统提示 = `"你是影视导演。" + 托管工作手册 + storyInstruction`（L315）；有 `refs` 时另走 `prepare_story_material` 拼「参考清单」（L317-L325）。
3. 分镜回稿先过 `rememberStoryboard`：从 1 连续编号、每镜有正文、**最多 8 镜**（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L196-L218)）。分镜提示词格式见 `STORYBOARD_FORMAT`（L32-L33），长篇预算子句由 `boardTask()` 拼在末尾（L492）。
4. 「拆为镜头」→ `createShotNodes`：每镜生成 `text` 提示词节点 + `video` 生成节点；`storyNode.carry[id]` 为真的图片会连入**每一个**新视频节点（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L338-L355)，carry 在 L344）；上限 **32 镜**，旧节点保留（L328-L330）。
5. 视频节点提交时 `studioAdapter.buildInput` 决定参考图怎么用：`fl2va` → 前两张图作 `first_frame`/`last_frame`；`shots` → 塞 `ref_items`；`inpaint` → `canvas_path`/`mask_path`；其余 → `ref_items` 且强制 `multiref`（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L314-L341)）。`fl2va` 另有「只接受首尾两帧」校验（L349-L357）。
6. 托管批处理：`script → board → video → review → (hd → reviewHD) → next → edit → export`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L696-L818)），每阶段经 ports seam 调 AI、`runStageNode`、`renderCut`；AI 抽帧审片在 L763-L782。
7. 剪辑台 `cut` 节点按 `clipList` 顺序取入出点（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L432-L447)）→ `renderCut`（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L3342-L3351)，发 `{clips}`、把 `{path,url}` 整体 `Object.assign` 回节点）→ `POST /prod/render`（[server.py](file:///workspace/explore-longvideo/server.py#L518-L519)）→ `RenderPlanner.render`（[render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L142-L188)）→ `build_render_plan` 生成 ffmpeg `filter_complex`（L58-L118），输出到 `outputs/edits`。细节见第 7 节。

## 4. 长篇（≥10 分钟）的硬边界

| 边界 | 证据 | 对长篇的影响 |
| --- | --- | --- |
| AI 分镜 ≤8 镜 | 提示词 L32-L33 + 校验 L196-L218 | 5 秒/镜时一次只覆盖约 40 秒 |
| 手动拆镜 ≤32 镜 | [js/director.js](file:///workspace/explore-longvideo/js/director.js#L328-L330) | 32×5 秒 ≈ 2.7 分钟 |
| 单次合成 ≤32 段 | [render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L65-L66)、L143-L144 | 600 秒需至少 4 段中间片再拼；**第 3 轮实测：32 段不是 ffmpeg 上限，而是 1080p 下 ≈3.6 GB 的内存闸门**（见第 7 节） |
| 参考素材 ≤12 份 / ≤12 帧 | [js/director.js](file:///workspace/explore-longvideo/js/director.js#L292-L298)；服务端同样限制 12（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L712-L716)） | 角色卡 + 场景卡 + 关键道具很快触顶 |
| 每个视频参考按 3 帧计 | 错误文案 L297；`prepare_story_material` 按视频 3 帧累加（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L739-L749)） | 一个视频参考就吃掉 3/12 预算 |
| 镜头时长无预算 | `video` 默认 `seconds: 5`（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L134)）；分镜提示词无时长字段 | 总时长只能成片后才知道 |
| 无幕/场层级 | `story.shots` 是扁平 id 数组（L336-L352） | 长篇无法按幕分批推进与局部重做 |
| 一致性只有文本约束 | `STORY_SKILL.board` 要求「复述角色外形」「逐镜核对轴线/光向」（L15-L17），但无校验、无资产 | 角色/场景漂移只能靠人眼与重跑 |

按 5 秒/镜估算：600 秒 ≈ 120 镜 ≈ 15 批 AI 分镜、4 段合成。

## 5. 一致性专章（第 2 轮新增）

### 5.1 现有可复用的三个锚点

1. **文本锚点**：`prepBrief`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L89-L103)）把创作节点全部字段拼成 AI 上下文。新增 `cast` / `scenes` 字段即可让「角色卡/场景卡」自动进入每一次调用（生成分镜、修改、盘点），不需要新接口。
2. **视觉锚点**：参考面板已能把画布上的图片/视频/音频连入创作节点，并给每份素材写 `notes`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L263-L284)；UI 在 [js/app.js](file:///workspace/explore-longvideo/js/app.js#L735-L750)）；`carry` 决定拆镜时是否把该图连进每个视频节点（L743 复选框 → L344 连线）。
3. **生成锚点**：`fl2va` 首尾帧（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L317-L319)、校验 L349-L357）与 `multiref` 多参考（L325-L328），两者互斥。

### 5.2 缺口

- 角色卡/场景卡没有**数据结构**：既不是字段，也不是可解析格式，AI 每次只能从剧本里「猜」外形。
- `carry` 是**全量布尔**：勾一张就等于勾进所有镜头，无法按「该镜是否出现该角色」筛选；参考图也没有角色/视角标签。
- 没有**接镜手段**：相邻镜之间只能靠文字描述衔接，无法把上一镜尾帧喂给下一镜。
- 没有**检查**：`rememberStoryboard` 只查编号与长度，不查「角色是否复述」「服装是否一致」。
- 没有**度量**：审片靠 AI 主观 verdict（L763-L782），无可对比数值。

### 5.3 扩展点（按侵入性排序，本轮结论）

1. **纯函数层（低风险）**：新增 `js/consistency.js`（零 DOM、零依赖），承载 `parseCast`/`castBrief`/`auditShots`/`shotAnchors`，可被 `node:test` 直接覆盖。与第 1 轮 `story-plan.js` 同一路径。
2. **字段与提示词（低风险）**：`cast`/`scenes` 字段 + `prepBrief` 注入 + `STORY_SKILL.board` 增加「按角色卡复述」子句；UI 挂在 `prepWorkspaceHtml` 左栏（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L772-L773)）。
3. **carry 升级（中低风险）**：布尔 → `{role, view}`，`createShotNodes` 按镜筛选；需兼容旧画布（`true` 视为通用）。
4. **首帧链（中风险）**：新增 `/prod/frame` 导出单帧（走 `handle_prod`，[server.py](file:///workspace/explore-longvideo/server.py#L454-L534)，路由块 L474-L506；**服务端已实现**，见 STATE 第 2 节）；前端在拆分后按「接镜模式」建 file 节点并连到下一镜 `video`，同时把该节点 `video_submode` 置 `fl2va`。
5. **审片增强（中风险）**：review 指令带上角色卡与场景卡（当前只传提示词 + 三帧，L767-L770），让 AI 按卡核对而不是自由发挥。
6. **引擎侧（高风险/需实机）**：Studio `shots`（多镜头 JSON）参数的 schema 未知，`video_submode` 枚举含 `shots`（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L2796)）、参数标签为「多镜头 JSON」（L2688），但适配层误把它当参考图容器（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L320-L321)）。**未验证前不改**。

## 6. 本轮改造落点

- 第 2 轮调研产出 3 份 proposal：
  - `proposals/角色卡与场景卡.md`（L12 + L13）
  - `proposals/随镜参考与首帧链接镜.md`（L14 + L15）
  - `proposals/分镜一致性检查清单.md`（L16）
- 其中 `随镜参考与首帧链接镜.md` 第 6 节（单帧导出）**服务端已实现**：`MediaCLI.export_frame`（`media_cli.py` L138-L170）、`MediaWorkspace.frames_dir`/`frame_dest`/`resolve_frame_file`（`media_workspace.py` L143、L659-L680）、`POST|GET /prod/frame`（`server.py` L474-L506）。
- 待人类决策：Studio `shots` schema、是否引入人脸 embedding 指标、是否允许外部/云模型。

## 7. 渲染与媒体链路专章（第 3 轮新增；行号按实现后 `746e0fb` 更新）

### 7.1 真实调用链与行号

| 环节 | 位置 | 关键事实 |
| --- | --- | --- |
| 前端剪辑清单 | [js/board-graph.js L432-L447](file:///workspace/explore-longvideo/js/board-graph.js#L432-L447) | `clipList` 只产出 `{id, start, end?}`，**没有转场/淡入淡出字段**；`validateClipEdits` 只校验索引、有限数、`end > start` |
| 前端提交 | [js/app.js L3342-L3351](file:///workspace/explore-longvideo/js/app.js#L3342-L3351) | 请求体 `{clips}`；响应被 `Object.assign(n, result)` 写回画布节点，**响应多一个字段就会污染节点** |
| 路由 | [server.py L518-L519](file:///workspace/explore-longvideo/server.py#L518-L519) | 一行转发 `payload["clips"]`；无独立超时，整段持有 `ai_gate`（L510-L512），渲染期间 `/prod/ai`、`/prod/scene` 会被「已有创作任务」挡住 |
| 规划 | [render_planner.py L109-L179](file:///workspace/explore-longvideo/render_planner.py#L109-L179) | 单批 1..32 段校验（L117-L118）；首段定 width/height 并向下取偶，或用 `size=` 统一多批画幅；每段 `-ss/-t`，时长经 `snap_duration` 吸附整帧并拒绝越界；视频链 `scale/pad/setsar=1/fps=24/format=yuv420p/setpts`；无音轨补 `anullsrc`；音频链 `aformat 48k stereo/apad/atrim/asetpts`；最后 `concat=n=N:v=1:a=1`；`RenderPlan.duration` 记录吸附后总长 |
| 执行 | [render_planner.py L200-L517](file:///workspace/explore-longvideo/render_planner.py#L200-L517) | `render`（L200）先校验 1..10000 段（L223-L231）并按片长估算磁盘（L233-L244）；≤32 段走 `_render_single`（L274-L300，命令/命名/画质与旧版一致）；>32 段由 `_render_batches`（L371）写 `seg_XX.mp4` + `manifest.json`，再 `_assemble`（L481）用 `-f concat -safe 0` 顺序读并一次重编码；临时名 `.<name>`，`probe` 后 `rename`，`finally` 清理 |
| CLI | [media_cli.py L96-L126](file:///workspace/explore-longvideo/media_cli.py#L96-L126) | `probe_video` 返回 `VideoInfo`（L20-L28）：duration/has_audio/width/height + `fps/pix_fmt/sample_rate/channels`（带默认值），供批级签名闸门；仍只调用一次 ffprobe |
| 输出位置 | [media_workspace.py L141-L143、L192-L197、L715-L729](file:///workspace/explore-longvideo/media_workspace.py#L141-L143) | 成片在 `outputs/edits`；`edits` 属于 `generated_roots`；`production_catalog` 只列该目录一层的 `*.mp4` 且跳过点开头 |

### 7.2 `/prod/render` 契约（外部，不得破坏）

```http
POST /prod/render  { "clips": [ {"path": "...", "start": 1.2, "end": 4.8 } ] }
200 { "path": ".../outputs/edits/cut_<hex12>.mp4", "url": "/prod/movie/剪辑成片/cut_<hex12>.mp4" }
400 { "detail": "一次合成最多 10000 段" | "磁盘不足，需要约 N GB" | "第 N 批参数不一致（字段差异）" | "<ffmpeg stderr 末 300 字>" }
```

- `start` 可省略（默认 0），`end` 可省略（默认源片长），两者都是秒；`end` 必须 `> start` 且 `<= 片长+0.04`。
- 响应只有 `path`/`url` 两个键，`url` 由 `/prod/movie/剪辑成片/<name>` 路由提供（[server.py L468-L473](file:///workspace/explore-longvideo/server.py#L468-L473)、[media_workspace.py L642-L654](file:///workspace/explore-longvideo/media_workspace.py#L642-L654)）。

### 7.3 32 段边界的真实性质（本轮实测）

- **不是 ffmpeg 语法限制**：40 段单次 `filter_complex concat` 成功；官方文档只要求「同流数、同尺寸、同帧率、同 SAR」。
- **是内存闸门**：1080p 每段约 110 MB；32 段 3576 MB、48 段 5191 MB、64 段 6988 MB、120 段在 9 GB 可用内存下被 OOM kill。
- **汇编方式决定接缝质量**：中间片 + `-c copy` 会在每个接缝留下 1 个 0 间隔音频包、整体音频比视频长约 21 ms；改用 concat demuxer 顺序读 + 一次重编码后 `avg_frame_rate` 归一为 `24/1`，120 段成片峰值内存仅 394 MB。
- **段时长必须吸附到整帧**：`atrim=duration=D`（音频精确 D）与 `fps=24`（视频向上取整）天然差 ≤1 帧；120 段最坏可累积数秒。

### 7.4 可扩展点（按侵入性排序）

> 第 1–4 项已在 `746e0fb` 落地（分批、整帧吸附、参数闸门、续跑清单）；以下保留原始评估，第 5–8 项仍待后续轮次或人类决策。

1. **分批 + 中间片 + 顺序汇编（低风险，已实现）**：只改 `render_planner.py`；`build_render_plan` 已保证参数一致，中间片放 `outputs/edits/.segments/` 不会进素材列表。见 `proposals/分段渲染与长片合成.md`。
2. **时长吸附（极低风险，已实现）**：`snap_duration` + `build_render_plan` 的时长计算已落地；`RenderPlan.duration` 已记录吸附后总长。
3. **参数闸门（低风险，已实现）**：`VideoInfo` 扩 `fps/pix_fmt/sample_rate/channels`（带默认值，测试用位置参数不受影响），在每批 `probe` 后比对。
4. **断点续渲（中风险，已实现）**：`edits/.segments/<key>/manifest.json`，key = 规范化 clips + 编码参数的哈希；命中即复用，成功后删目录。
5. **转场（中高风险）**：`clipList` 没有转场字段、`RenderPlan` 没有总时长语义，需要前后端一起改；且转场必须重编码，会失去「内存与段数无关」的优势。
6. **响度（中风险）**：`build_render_plan` 音频链可插 `loudnorm`，但需两遍（先测后放）且输出必须 `aresample=48000`（实测会被留在 96 kHz）；仓库没有目标响度配置。
7. **进度与续跑可见性（需契约变更）**：清单已经是进度真相，但 `/prod/render` 是同步阻塞调用，要暴露进度就得加轮询接口——属外部契约变更，需产品确认。
8. **`ai_gate` 与长渲染的冲突（架构债）**：10 分钟成片在 1080p 下约需 3–4 分钟 CPU，期间 AI 任务全被串行锁挡住。若要「边渲边写下一批分镜」，必须把渲染锁从 `ai_gate` 拆出去；本轮不做，记为已知边界。
