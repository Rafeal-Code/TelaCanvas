# ARCH · Tela Canvas 架构与长篇视频可扩展点

> 基线：分支 `explore/long-video`，HEAD `2391afe`（round-5 收口）+ round-6 合并 `4b20c9f`；main 仍为 `276168b`。第 6 轮合并后 `js/app.js` 因 take 栈 +62 行，本文所有 `app.js` 行号仍按 `2391afe`，定位以函数名为准。
> 第 2 轮按 `2bdd31d` 逐行复核；第 3 轮按 `cfb8f71` 复核渲染/媒体链路（第 7 节）；第 4 轮按 `69ec8db` 复核第 2/3 节与新增第 8 节；第 5 轮按 **`66eb815`** 复核第 1/2/3/4/7/8 节受影响行号（round-4 的音频改动使 `server.py`、`media_workspace.py`、`media_cli.py` 行号整体下移），并新增第 9 节「交互与可编辑性」；第 6 轮按 **`2391afe`** 复核第 7 节渲染链路（round-5 未改 Python，行号与 `66eb815` 一致），新增第 10 节「成本与资源预算」；第 7 轮按 **`e810764`**（含 take 栈）复核审片相关行号，新增第 11 节「评估与审片」，仅第 11 节保证行号对应该 HEAD。第 8 轮按 **`7ed97e2`** 新增第 12 节「传统影视方法论」，仅第 12 节保证行号对应该 HEAD。
> Windows 专属链路仍未在 Linux 验证，已标注。

## 1. 运行时拓扑

- 单进程 `CanvasHost`（[server.py](file:///workspace/explore-longvideo/server.py#L129-L1106)）同时承载两个 aiohttp Application：
  - 主应用 17888：`create_main_app`（[server.py](file:///workspace/explore-longvideo/server.py#L1017-L1058)），路由 `/ports`、`/metrics`、`/paths`、`/setup/*`、`/graph`、`/{engine:t|m|c}/*` 代理、`/lib/*` 素材库、`/vault/*`、`/seed/*`、`/tools/*`、`/prod/*`、静态兜底（L1043-L1057）。
  - 原生设置代理 17891：`create_native_app`（[server.py](file:///workspace/explore-longvideo/server.py#L1060-L1106)），转发给 Studio 原生设置（仅 Windows 可用）。
- 同源策略：`local_guard`（[server.py](file:///workspace/explore-longvideo/server.py#L1019-L1021)）调用 `_check_local_request`（L181）校验 Host；`native_guard`（L1064）拒绝跨站 `Sec-Fetch-Site` 与危险路径 token。
- `/prod` 是业务 seam（[server.py](file:///workspace/explore-longvideo/server.py#L523-L636)）：`/capabilities`、`/catalog`、`/book`、`/movie/*`、`/frame/<name>`、`/audio/<name>`、`/subtitle/<name>` 走 GET（L526-L566）；`/trash`、`/cpu`、`/ai`、`/render`、`/scene`、`/tts`、`/subtitle`、`/mix`、`/frame` 走 POST（L567-L628）；`/ai`、`/render`、`/scene` 共用 `self.studio.ai_gate` 串行锁（L612-L628，锁定义在 [engine_adapters.py L103](file:///workspace/explore-longvideo/engine_adapters.py#L103)），`/mix` 用独立 `mix_gate`（[server.py L175](file:///workspace/explore-longvideo/server.py#L175)、L585-L589）。

## 2. 前端模块划分（原生 ESM，无框架）

| 模块 | 职责 | 关键位置（本轮实测） |
| --- | --- | --- |
| [js/app.js](file:///workspace/explore-longvideo/js/app.js) | 视图渲染、DOM 事件分发、装配纯模块 | 侧栏 `show()` L433-L440；`referencePanelHtml` L742-L765；`longPlanHtml` L766-L788；`prepWorkspaceHtml` L811-L845；`workCardHtml` L846-L892（剪辑台 UI 在 L876-L889）；参数渲染 `controlHtml` L2819-L2881；任务完成写回 L1694-L1718；`askDirector` L3295 起；`restoreTake` L3085-L3114；`renderCut` L3342-L3351；剪辑台单镜操作 L3729-L3744；入出点输入 L3840-L3849 |
| [js/director.js](file:///workspace/explore-longvideo/js/director.js) | 叙事领域：导演技能、分镜解析、拆镜、托管状态机 | `STORY_SKILL` L20-L32；`PREP_TABS` L34-L42；`STORYBOARD_FORMAT` L59-L60；`OUTLINE_FORMAT` L62-L63；`storyInstruction` L65-L76；`parseShots` L92-L109；`prepBrief` L116-L132；`decodePrep` L198-L225；`rememberStoryboard` L227-L256；`parseBeats` L258-L286；`referenceList` L301-L322；`prepRequest` L324-L348；`createShotNodes` L402-L480（`s.sceneId` L458、`shots` 重置 L426、`push` L469）；`placeShotPairs` L482-L505；`reviewInstruction` L508-L530；`DirectorEngine` L534 起，`execute` L645，批处理主循环 L660-L1050（单镜重跑 L802-L812、批次选择 L822-L859、`edit` 建剪辑台 L927-L942），AI 审片 L1002-L1017 |
| [js/story-plan.js](file:///workspace/explore-longvideo/js/story-plan.js) | 时长预算纯函数（第 1 轮） | `SHOT_SECONDS` L4；`ACT_RATIO` L7；`planLongVideo` L55-L83；`storyboardBriefing` L86-L95；`storyboardBudgetClause` L98-L105 |
| [js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js) | 画布数据模型、节点类型、布局、剪辑清单校验 | `isPic` L113；`fileTitle` L115-L120；`createNode` L122-L170（`video` 默认 L134，`mie` 默认 L136-L147，`hd` 默认 L148-L160）；`createNativeBoard` L185-L217；`isAllowedConnection` L248-L269；`clipList` L432-L435；`validateClipEdits` L436-L448 |
| [js/engines.js](file:///workspace/explore-longvideo/js/engines.js) | 多后端适配与状态 | `seedvrAdapter` L137；`mieAdapter`；`studioAdapter.buildInput` L302-L343（`fl2va` L317-L319，`shots` L320-L321，`inpaint` L322-L324，默认 multiref L325-L328）；`validate` L345-L359；`ENGINE_ADAPTERS` L442 |
| [js/setup-view.js](file:///workspace/explore-longvideo/js/setup-view.js) | 安装与环境诊断 | — |
| [js/api.js](file:///workspace/explore-longvideo/js/api.js) | 三个 origin 与请求封装 | `STUDIO_ORIGIN` 等 |

## 3. 数据流：叙事 → 镜头 → 成片

1. 创作节点保存 `idea / script / outline / md / inventory / missing / questions`（页签定义 [js/director.js](file:///workspace/explore-longvideo/js/director.js#L34-L42)；角色卡/场景卡另走 `CARD_SECTIONS` L44-L48）。
2. 点「追问 / 分幕大纲 / 写剧本 / 盘点素材 / 按意见修改 / 生成分镜」→ `DirectorEngine.execute`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L645)）→ `askDirector`（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L3295)）→ `POST /prod/ai`（[server.py](file:///workspace/explore-longvideo/server.py#L615-L619)）→ `StudioGateway.chat_director`（[engine_adapters.py](file:///workspace/explore-longvideo/engine_adapters.py#L289-L325)）。系统提示 = `"你是影视导演。" + 托管工作手册 + storyInstruction`（L315）；有 `refs` 时另走 `prepare_story_material` 拼「参考清单」（L317-L325）。
3. 分镜回稿先过 `rememberStoryboard`：从 1 连续编号、每镜有正文、**最多 8 镜**（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L227-L256)）。分镜提示词格式见 `STORYBOARD_FORMAT`（L59-L60），长篇预算子句由 `boardTask()` 拼在末尾（L697-L703）。
4. 「拆为镜头」→ `createShotNodes`：每镜生成 `text` 提示词节点 + `video` 生成节点；`storyNode.carry[id]` 为真的图片会按镜筛选后连入视频节点（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L402-L480)，连线在 L434-L447）；上限 **32 镜**（L408-L410），旧节点保留（L427）。
5. 视频节点提交时 `studioAdapter.buildInput` 决定参考图怎么用：`fl2va` → 前两张图作 `first_frame`/`last_frame`；`shots` → 塞 `ref_items`；`inpaint` → `canvas_path`/`mask_path`；其余 → `ref_items` 且强制 `multiref`（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L302-L343)）。`fl2va` 另有「只接受首尾两帧」校验（L345-L359）。
6. 托管批处理：`script → board → video → review → (hd → reviewHD) → next → edit → export`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L660-L1050)），每阶段经 ports seam 调 AI、`runStageNode`、`renderCut`；AI 抽帧审片在 L1002-L1017。
7. 剪辑台 `cut` 节点按 `clipList` 顺序取入出点（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L432-L447)）→ `renderCut`（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L3342-L3351)，发 `{clips}`、把 `{path,url}` 整体 `Object.assign` 回节点）→ `POST /prod/render`（[server.py](file:///workspace/explore-longvideo/server.py#L620-L621)）→ `RenderPlanner.render`（[render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L200-L219)）→ `build_render_plan` 生成 ffmpeg `filter_complex`（L109-L178），输出到 `outputs/edits`。细节见第 7 节。

## 4. 长篇（≥10 分钟）的硬边界

| 边界 | 证据 | 对长篇的影响 |
| --- | --- | --- |
| AI 分镜 ≤8 镜 | 提示词 L59-L60 + 校验 L227-L256 | 5 秒/镜时一次只覆盖约 40 秒 |
| 手动拆镜 ≤32 镜 | [js/director.js](file:///workspace/explore-longvideo/js/director.js#L408-L410) | 32×5 秒 ≈ 2.7 分钟 |
| 单次合成 ≤32 段 | [render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L117-L118)、L223-L231 | 600 秒需至少 4 段中间片再拼；**第 3 轮实测：32 段不是 ffmpeg 上限，而是 1080p 下 ≈3.6 GB 的内存闸门**（见第 7 节） |
| 参考素材 ≤12 份 / ≤12 帧 | [js/director.js](file:///workspace/explore-longvideo/js/director.js#L330-L335)；服务端同样限制 12（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L801-L802)） | 角色卡 + 场景卡 + 关键道具很快触顶；**音频引用占 0 帧但占 1 份名额** |
| 每个视频参考按 3 帧计 | 错误文案 L335；`prepare_story_material` 按视频 3 帧累加（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L825-L835)） | 一个视频参考就吃掉 3/12 预算 |
| 镜头时长无预算 | `video` 默认 `seconds: 5`（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L134)）；分镜提示词无时长字段 | 总时长只能成片后才知道 |
| 无幕/场层级 | `story.shots` 是扁平 id 数组（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L426-L469)）；每镜已有 `s.sceneId`（L458），**但没有按场聚合的视图与批量操作** | 长篇无法按场浏览、按场重做或按场交付（第 9.2 节）；幕信息只在大纲 `parseBeats` 里有 |
| 一致性只有文本约束 | `STORY_SKILL.board` 要求「复述角色外形」「逐镜核对轴线/光向」（L20-L32），但无校验、无资产 | 角色/场景漂移只能靠人眼与重跑 |
| 声音只有备注 | 音频引用只读 `note`，服务端明确「不得声称听过」（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L844-L847)） | 对白/旁白无法参与分镜与时长规划 |

按 5 秒/镜估算：600 秒 ≈ 120 镜 ≈ 15 批 AI 分镜、4 段合成。

## 5. 一致性专章（第 2 轮新增）

### 5.1 现有可复用的三个锚点

1. **文本锚点**：`prepBrief`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L116-L132)）把创作节点全部字段拼成 AI 上下文。新增 `cast` / `scenes` 字段即可让「角色卡/场景卡」自动进入每一次调用（生成分镜、修改、盘点），不需要新接口。
2. **视觉锚点**：参考面板已能把画布上的图片/视频/音频连入创作节点，并给每份素材写 `notes`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L301-L322)；UI 在 [js/app.js](file:///workspace/explore-longvideo/js/app.js#L742-L765)）；`carry` 决定拆镜时是否把该图连进每个视频节点（「随镜头」复选框 L749-L756 → 拆镜连线 [js/director.js L434-L440](file:///workspace/explore-longvideo/js/director.js#L434-L440)）。
3. **生成锚点**：`fl2va` 首尾帧（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L317-L319)、校验 L349-L357）与 `multiref` 多参考（L325-L328），两者互斥。

### 5.2 缺口

- 角色卡/场景卡没有**数据结构**：既不是字段，也不是可解析格式，AI 每次只能从剧本里「猜」外形。
- `carry` 是**全量布尔**：勾一张就等于勾进所有镜头，无法按「该镜是否出现该角色」筛选；参考图也没有角色/视角标签。
- 没有**接镜手段**：相邻镜之间只能靠文字描述衔接，无法把上一镜尾帧喂给下一镜。
- 没有**检查**：`rememberStoryboard` 只查编号与长度，不查「角色是否复述」「服装是否一致」。
- 没有**度量**：审片靠 AI 主观 verdict（[js/director.js L1002-L1017](file:///workspace/explore-longvideo/js/director.js#L1002-L1017)），无可对比数值。

### 5.3 扩展点（按侵入性排序，本轮结论）

1. **纯函数层（低风险）**：新增 `js/consistency.js`（零 DOM、零依赖），承载 `parseCast`/`castBrief`/`auditShots`/`shotAnchors`，可被 `node:test` 直接覆盖。与第 1 轮 `story-plan.js` 同一路径。
2. **字段与提示词（低风险）**：`cast`/`scenes` 字段 + `prepBrief` 注入 + `STORY_SKILL.board` 增加「按角色卡复述」子句；UI 挂在 `prepWorkspaceHtml` 左栏（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L811-L845)）。
3. **carry 升级（中低风险）**：布尔 → `{role, view}`，`createShotNodes` 按镜筛选；需兼容旧画布（`true` 视为通用）。
4. **首帧链（中风险）**：新增 `/prod/frame` 导出单帧（走 `handle_prod`，[server.py](file:///workspace/explore-longvideo/server.py#L523-L636)，路由块 L590-L608；**服务端已实现**，见 STATE 第 2 节）；前端在拆分后按「接镜模式」建 file 节点并连到下一镜 `video`，同时把该节点 `video_submode` 置 `fl2va`。
5. **审片增强（中风险）**：review 指令带上角色卡与场景卡（当前只传提示词 + 三帧，[js/director.js L508-L530](file:///workspace/explore-longvideo/js/director.js#L508-L530)、调用点 L1002-L1017），让 AI 按卡核对而不是自由发挥。
6. **引擎侧（高风险/需实机）**：Studio `shots`（多镜头 JSON）参数的 schema 未知，`video_submode` 枚举含 `shots`（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L2796)）、参数标签为「多镜头 JSON」（L2688），但适配层误把它当参考图容器（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L320-L321)）。**未验证前不改**。

## 6. 本轮改造落点

- 第 2 轮调研产出 3 份 proposal：
  - `proposals/角色卡与场景卡.md`（L12 + L13）
  - `proposals/随镜参考与首帧链接镜.md`（L14 + L15）
  - `proposals/分镜一致性检查清单.md`（L16）
- 其中 `随镜参考与首帧链接镜.md` 第 6 节（单帧导出）**服务端已实现**：`MediaCLI.export_frame`（`media_cli.py` L193-L225）、`MediaWorkspace.frames_dir`/`frame_dest`/`resolve_frame_file`（`media_workspace.py` L147、L672-L686）、`POST|GET /prod/frame`（`server.py` L543-L547、L590-L608）。
- 待人类决策：Studio `shots` schema、是否引入人脸 embedding 指标、是否允许外部/云模型。

## 7. 渲染与媒体链路专章（第 3 轮新增；行号按 `69ec8db` 复核）

### 7.1 真实调用链与行号

| 环节 | 位置 | 关键事实 |
| --- | --- | --- |
| 前端剪辑清单 | [js/board-graph.js L432-L447](file:///workspace/explore-longvideo/js/board-graph.js#L432-L447) | `clipList` 只产出 `{id, start, end?}`，**没有转场/淡入淡出字段**；`validateClipEdits` 只校验索引、有限数、`end > start` |
| 前端提交 | [js/app.js L3342-L3351](file:///workspace/explore-longvideo/js/app.js#L3342-L3351) | 请求体 `{clips}`；响应被 `Object.assign(n, result)` 写回画布节点，**响应多一个字段就会污染节点** |
| 路由 | [server.py L620-L621](file:///workspace/explore-longvideo/server.py#L620-L621) | 一行转发 `payload["clips"]`；无独立超时，整段持有 `ai_gate`（L612-L614），渲染期间 `/prod/ai`、`/prod/scene` 会被「已有创作任务」挡住 |
| 规划 | [render_planner.py L109-L178](file:///workspace/explore-longvideo/render_planner.py#L109-L178) | 单批 1..32 段校验（L117-L118）；首段定 width/height 并向下取偶，或用 `size=` 统一多批画幅；每段 `-ss/-t`，时长经 `snap_duration` 吸附整帧并拒绝越界；视频链 `scale/pad/setsar=1/fps=24/format=yuv420p/setpts`；无音轨补 `anullsrc`；音频链 `aformat 48k stereo/apad/atrim/asetpts`；最后 `concat=n=N:v=1:a=1`；`RenderPlan.duration` 记录吸附后总长 |
| 执行 | [render_planner.py L200-L513](file:///workspace/explore-longvideo/render_planner.py#L200-L513) | `render`（L200）先校验 1..10000 段（L223-L231）并按片长估算磁盘（L233-L244）；≤32 段走 `_render_single`（L274-L299，命令/命名/画质与旧版一致）；>32 段由 `_render_batches`（L371）写 `seg_XX.mp4` + `manifest.json`，再 `_assemble`（L481）用 `-f concat -safe 0` 顺序读并一次重编码；临时名 `.<name>`，`probe` 后 `rename`，`finally` 清理 |
| CLI | [media_cli.py L104-L134](file:///workspace/explore-longvideo/media_cli.py#L104-L134) | `probe_video` 返回 `VideoInfo`（L20-L29）：duration/has_audio/width/height + `fps/pix_fmt/sample_rate/channels`（带默认值），供批级签名闸门；仍只调用一次 ffprobe；`probe_audio` 在 L136-L161 |
| 输出位置 | [media_workspace.py L146-L149、L198-L203、L775-L794](file:///workspace/explore-longvideo/media_workspace.py#L146-L149) | 成片在 `outputs/edits`；`edits` 属于 `generated_roots`；`production_catalog` 只列该目录一层的 `*.mp4` 且跳过点开头 |

### 7.2 `/prod/render` 契约（外部，不得破坏）

```http
POST /prod/render  { "clips": [ {"path": "...", "start": 1.2, "end": 4.8 } ] }
200 { "path": ".../outputs/edits/cut_<hex12>.mp4", "url": "/prod/movie/剪辑成片/cut_<hex12>.mp4" }
400 { "detail": "一次合成最多 10000 段" | "磁盘不足，需要约 N GB" | "第 N 批参数不一致（字段差异）" | "<ffmpeg stderr 末 300 字>" }
```

- `start` 可省略（默认 0），`end` 可省略（默认源片长），两者都是秒；`end` 必须 `> start` 且 `<= 片长+0.04`。
- 响应只有 `path`/`url` 两个键，`url` 由 `/prod/movie/剪辑成片/<name>` 路由提供（[server.py L537-L542](file:///workspace/explore-longvideo/server.py#L537-L542)、[media_workspace.py L648-L663](file:///workspace/explore-longvideo/media_workspace.py#L648-L663)）。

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

## 8. 音频 / 对白 / 字幕链路专章（第 4 轮新增，行号按 `69ec8db` 实测）

### 8.1 现状：音频能进来，但只作为「备注」

| 环节 | 位置 | 关键事实 |
| --- | --- | --- |
| 音频参考分类 | [js/director.js L301-L322](file:///workspace/explore-longvideo/js/director.js#L301-L322) | `referenceList` 已把 `mp3/ogg/m4a/flac/wav` 标为 `kind:"音频"`（L316-L318），与图片/视频/文本区分 |
| 音频参考 UI | [js/app.js L742-L765](file:///workspace/explore-longvideo/js/app.js#L742-L765) | 参考面板给音频显示音乐图标；备注框 placeholder 是「仅备注，如轻快钢琴」（L757）；没有播放、转写、时长或对白字段 |
| 参考预算 | [js/director.js L324-L348](file:///workspace/explore-longvideo/js/director.js#L324-L348) | 音频进入 `refs` 但不计入 `frameCount`（只算视频 3 帧、图片 1 帧，L330-L333）；`mediaRefs.length > 12` 仍会占名额 |
| 服务端参考处理 | [media_workspace.py L798-L848](file:///workspace/explore-longvideo/media_workspace.py#L798-L848) | 图片编码、视频抽 3 帧；音频只生成标签「只能依据用户备注，不得声称听过」（L844-L847） |
| 素材类型与暂存 | [media_workspace.py L27-L35、L576-L600](file:///workspace/explore-longvideo/media_workspace.py#L27-L35) | `MEDIA_TYPES` 支持 `wav/mp3/m4a/flac/ogg`；`/tools/stage`（[server.py L497-L504](file:///workspace/explore-longvideo/server.py#L497-L504)）可把音频复制到 `outputs/uploads/canvas_*` |
| 生成目录白名单 | [media_workspace.py L198-L203、L637-L646](file:///workspace/explore-longvideo/media_workspace.py#L198-L203) | `generated_roots` 只有 videos/images/swaps/upscales/edits + SeedVR2 + Mie；`GENERATED_SUFFIXES` 不含音频，所以音频不能走 `resolve_generated_source` |
| 音频探测 | [media_cli.py L104-L134、L136-L161](file:///workspace/explore-longvideo/media_cli.py#L104-L134) | `probe_video` 在 L121-L122 对「无视频流」直接报错；`VideoInfo`（L20-L29）已有 `duration/has_audio/sample_rate/channels`；**round-4 已新增 `probe_audio`（L136-L161）** |
| 引擎音频参数 | [js/app.js L2819-L2881、L1579-L1594](file:///workspace/explore-longvideo/js/app.js#L2819-L2881) | 参数枚举含 `audio_mode: generate/forced/custom_file/none`（L2850）；`prepareMedia` 会把 `audio_file` 送 `/tools/stage`（L1586）；但 `studioAdapter.buildInput` 没有从音频引用写 `audio_file`（[js/engines.js L302-L343](file:///workspace/explore-longvideo/js/engines.js#L302-L343)），音频若混在 `refs` 里会被塞进 `ref_items` |
| 成片音轨 | [render_planner.py L155-L170](file:///workspace/explore-longvideo/render_planner.py#L155-L170) | 每段有音轨就 `aformat`，没有就 `anullsrc` 补静音，最后 `concat`；没有全片旁白/BGM/ducking 层 |
| 最终汇编 | [render_planner.py L481-L513](file:///workspace/explore-longvideo/render_planner.py#L481-L513) | `-f concat -safe 0` 顺序读中间片，一次重编码；这是字幕烧录/混音唯一合适的挂载点，但当前只输出 `path/url` |
| 作品目录 | [media_workspace.py L775-L794](file:///workspace/explore-longvideo/media_workspace.py#L775-L794) | `production_catalog` 只列 `SeedVR2` 与 `剪辑成片` 的 `*.mp4`；SRT/WAV 不会出现在作品列表，也没有对应 GET 路由 |

### 8.2 缺口（按对长篇的影响排序）

1. **没有音频时长入口**：`probe_video` 拒绝纯音频，TTS/旁白的真实时长拿不到，L37 的「音频先行」无法落地。
2. **没有音频产物目录与读取白名单**：TTS 结果只能塞进 `outputs/uploads`（ASCII 暂存目录），与「生成物」混在一起；没有 `/prod/audio/<name>` 路由。
3. **没有对白/旁白数据结构**：分镜只有画面文本，没有「镜头 → 台词 → 音色 → 语速 → 时长」的映射；`createShotNodes` 也不写逐镜 `seconds`。
4. **没有字幕产物**：没有 SRT/ASS 写入器，也没有 `subtitles`/`mov_text` 的挂载参数。
5. **没有全片混音层**：`build_render_plan` 的音频是「逐段拼接」，无法把一条与成片等长的旁白轨、BGM、ducking 一次性混进去。
6. **音频引用语义断裂**：前端能连音频、Studio 有 `audio_file`/`audio_mode` 参数，但适配层没有把两者接起来；音频是否真的驱动口型未验证。
7. **`ai_gate` 仍会挡住长任务**：`/prod/tts` 若逐句合成 120 条，不能整段持有 `ai_gate`；`/prod/mix`/字幕更不应与创作任务共用串行锁（[server.py L612-L628](file:///workspace/explore-longvideo/server.py#L612-L628)；`/tts`、`/subtitle`、`/frame` 已在锁外，`/mix` 用独立 `mix_gate`）。

### 8.3 扩展点（按侵入性排序，本轮结论）

> 第 1/2/4/5 项的**服务端**已在 round-4 落地（`probe_audio`、`outputs/audio|subtitles`、`/prod/tts|subtitle|mix`、`mix_gate`）；第 3 项（逐句时间线纯函数）与前端配音表/字幕台仍未落地，见第 9 节与 `proposals/字幕配音编辑台.md`。

1. **音频探测（极低风险，已实现）**：`MediaCLI.probe_audio`（[media_cli.py L136-L161](file:///workspace/explore-longvideo/media_cli.py#L136-L161)）返回 `duration/sample_rate/channels/codec`。
2. **音频目录与路由（低风险，已实现）**：`audio_dir`/`subtitles_dir`（[media_workspace.py L148-L149](file:///workspace/explore-longvideo/media_workspace.py#L148-L149)）、`audio_dest`/`resolve_audio_file`（L712-L725）、`subtitle_dest`/`resolve_subtitle_file`（L727-L740）；`GET /prod/audio|subtitle/<name>`（[server.py L548-L566](file:///workspace/explore-longvideo/server.py#L548-L566)）；`production_catalog` 仍只列 mp4。
3. **逐句时间线（低风险，未实现）**：纯函数 `plan_voice_timeline(lines, durations, gap)` → `{cues, total, shots}`；输出 SRT 与每镜 `seconds`；前端拆镜时写 `v.p.seconds`，不改服务端契约。
4. **字幕写入（低风险，已实现）**：`/prod/subtitle` 落盘 SRT/ASS（[server.py L580-L583、L678-L716](file:///workspace/explore-longvideo/server.py#L580-L583)）；ASS 只生成最小合法头，不含样式编辑。
5. **混音/ducking（中风险，已实现）**：`/prod/mix`（[server.py L584-L589、_prod_mix](file:///workspace/explore-longvideo/server.py#L584-L589)）独立 `mix_gate`；`burn:true` 仍拒绝。
6. **TTS 适配器（中风险，仅 external）**：`/prod/tts` 当前只接受 `engine:"external"`（[server.py L640-L643](file:///workspace/explore-longvideo/server.py#L640-L643)）；edge/piper 待人类决策。
7. **引擎原生音频（需实机）**：抓 Studio schema + 一条含 `audio_file` 的成功任务，确认 `audio_mode` 语义；确认后再改 `studioAdapter.buildInput`，并把音频从 `ref_items` 分流。
8. **后期口型（高风险/需人类决策）**：LatentSync/MuseTalk 只能按外部 GPU 服务接（参考 SeedVR2 8192 模式）；Wav2Lip 判为不做。

### 8.4 契约（服务端已实现，前端未接）

```http
POST /prod/tts      { "lines": [ {"id":"1","text":"...","voice":"","rate":0} ], "engine": "edge|piper|external" }
200 { "items": [ {"id":"1","path":"<Tela>/outputs/audio/line_<hex>.wav","url":"/prod/audio/line_<hex>.wav","duration":2.34} ], "total": 2.34 }
400 { "detail": "第 N 句为空" | "TTS 引擎不可用" | "仅支持 wav/mp3" }

POST /prod/subtitle { "cues": [ {"start":0.5,"end":2.0,"text":"..."} ], "format": "srt|ass", "name": "可选" }
200 { "path":"<Tela>/outputs/subtitles/sub_<hex>.srt", "url":"/prod/subtitle/sub_<hex>.srt" }

POST /prod/mix      { "video":"<成片>", "narration":"<可选 wav>", "bgm":"<可选音频>", "subtitle":"<可选 srt>",
                      "burn": false, "ducking": {"threshold":0.02,"ratio":10,"attack":20,"release":400} }
200 { "path":"<Tela>/outputs/edits/mix_<hex>.mp4", "url":"/prod/movie/剪辑成片/mix_<hex>.mp4" }
```

- `GET /prod/audio/<name>`、`GET /prod/subtitle/<name>` 只允许 `[A-Za-z0-9_.-]+` 且父目录必须是新目录；与 `/prod/frame/<name>` 同一安全模板。
- 三个 POST 都不应长持有 `ai_gate`；`/prod/tts` 逐句串行或小并发，`/prod/mix` 与渲染同级的独立锁更合适（架构债，见第 7.4 节第 8 项）。
- 与 `/prod/render` 的关系：`render` 继续只负责「画面 + 片段音轨」；`mix` 只负责「成片 + 旁白 + BGM + 字幕」；两者通过 `outputs/edits/*.mp4` 衔接，避免污染前端 `Object.assign` 的节点字段。

## 9. 交互与可编辑性专章（第 5 轮新增，行号按 `66eb815` 实测）

> 行号提示：本节实测于 `66eb815`（round-4 末）；round-5 前端实现 `2f919a7` 在 `js/app.js` 插入约 324 行，`js/app.js` 的行号整体后移，引用请以函数名/模块为准；`js/voice.js` 为新增模块。

### 9.1 现有可复用锚点

| 能力 | 位置 | 关键事实 |
| --- | --- | --- |
| 迷你时间线（剪辑台） | [js/app.js L876-L889](file:///workspace/explore-longvideo/js/app.js#L876-L889) | 按 `end-start` 分配 `flex` 的按钮条 + 逐段入/出点 number 输入 + 「AI 调整」「导出 MP4」；**这就是时长比例的雏形**，但只有按钮条，没有播放头/轨道/滚动 |
| 剪辑数据模型 | [js/board-graph.js L432-L447](file:///workspace/explore-longvideo/js/board-graph.js#L432-L447) | `clipList(n)` = `links` 顺序 + `trims[id]`；`validateClipEdits` 只查索引唯一/有限数/`end>start`；**没有转场、没有 take、没有场号/镜号** |
| 剪辑操作 | [js/app.js L3729-L3744](file:///workspace/explore-longvideo/js/app.js#L3729-L3744)（移动/删除）、[L3840-L3849](file:///workspace/explore-longvideo/js/app.js#L3840-L3849)（改入出点）、[L3429-L3448](file:///workspace/explore-longvideo/js/app.js#L3429-L3448)（AI 调整） | 每次都先 `snapshot()` 再改；AI 调整会**重写 `n.links` 与 `n.trims`**，失败时保留原时间线 |
| 单段预览 | [js/app.js L3540-L3558](file:///workspace/explore-longvideo/js/app.js#L3540-L3558) | 用上游 `url` + `currentTime`/`ontimeupdate` 播一段；是时间线视图可直接复用的最小播放器 |
| 产物写回（版本缺口所在） | [js/app.js L1694-L1718](file:///workspace/explore-longvideo/js/app.js#L1694-L1718) | 完成时直接覆盖 `n.url`/`n.path` 并 `store.undoStack.clear()`（L1698）；**旧产物在节点上不留痕** |
| 历史与复原 | [js/app.js L2985-L3042](file:///workspace/explore-longvideo/js/app.js#L2985-L3042)（Studio 历史 + `/prod/catalog`）、[L3085-L3114](file:///workspace/explore-longvideo/js/app.js#L3085-L3114)（`restoreTake`） | 历史面板可看旧产物，但「复原为新画布」是**另开一块画布**，不是原节点的第 N 个 take |
| 持久化 | [js/app.js L145、L161-L165](file:///workspace/explore-longvideo/js/app.js#L145)；[js/board-graph.js L649-L672、L674-L730](file:///workspace/explore-longvideo/js/board-graph.js#L649-L672) | 只存 `localStorage.telaBoards`；`UndoStack(40)` 存整块画布 JSON 全量快照 |
| 场号 | [js/director.js L458](file:///workspace/explore-longvideo/js/director.js#L458)；[js/consistency.js L126-L156、L199-L229](file:///workspace/explore-longvideo/js/consistency.js#L126-L156) | 拆镜时已把 `s.sceneId` 写到镜头节点；`parseScenes`/`findScene`/`detectSceneId` 可直接做聚合键 |
| 渲染复用 | [render_planner.py L303-L321](file:///workspace/explore-longvideo/render_planner.py#L303-L321)（会话键）、[L405-L412](file:///workspace/explore-longvideo/render_planner.py#L405-L412)（manifest）、[L418-L424](file:///workspace/explore-longvideo/render_planner.py#L418-L424)（三重命中）、[L215](file:///workspace/explore-longvideo/render_planner.py#L215)（成功即删） | 复用只到**批**级别，且键是整份 clips 的 sha1；改一镜即全片失效 |

### 9.2 缺口（按对长篇的影响排序）

1. **重跑即覆盖**：没有 take 概念，节点只有一个 `path`；`undoStack` 在任务完成时被清空（app.js L1698），所以「刚才那版」不可回退。
2. **没有场/幕聚合**：120 镜平铺在画布上，`story.shots` 是扁平数组；场号只有 `s.sceneId` 这个字段，没有视图、没有批量操作、没有「只渲染第 3 场」。
3. **时间线不是视图**：剪辑台是节点内部的一行按钮（app.js L876-L889），30 镜以上没有滚动、缩放、播放头，也无法看出「这是第几场第几镜」。
4. **没有可交付的剪辑描述**：产物只有 mp4；`production_catalog`（media_workspace L775-L794）只列 mp4，外部精剪/调色无法接手（第 9.5 节讨论格式）。
5. **工程不可携带**：只有 `localStorage`，换机器/清缓存即丢；`UndoStack(40)` 是内存快照，刷新即失效。
6. **改一镜整片重渲**：`_session_dir` 对整份 clips 取 sha1（render_planner L303-L321），任何入点改动都会换 key；`<32` 段的单批路径完全没有缓存。
7. **字幕/配音没有编辑面**：round-4 的服务端已能落 SRT 与逐句音频，但前端没有 cue 表、试听与波形。
8. **剪辑台不认 take/场号**：`clipList` 只产出 `{id,start,end}`，时间线与「镜头/场/take」之间没有稳定引用。

### 9.3 扩展点（按侵入性排序，本轮结论）

1. **纯函数层（极低风险）**：新增 `js/timeline.js`（零 DOM/零依赖）：`buildTimeline(cut, getNode, story)` → `{items:[{nodeId, take, start, end, frames, sceneId, shotNo}], total}`；`toOtio()`/`toEdl()`/`toCsv()` 纯函数，`node:test` 直接覆盖。与第 1 轮 `story-plan.js`、第 2 轮 `consistency.js` 同一路径。
2. **节点字段（低风险）**：`video` 节点加 `takes[]`/`take`（L52）；`cut` 节点复用 `trims` 的写法加 `takeRefs`（或直接存在 `trims[id].take`）；旧画布无字段时按 `path` 兜底。
3. **侧栏视图（低风险）**：复用 `show()`（app.js L433-L440）新增「时间线」「场景浏览器」「字幕台」三个视图；`show()` 会先清掉 `matrix/historyView/library/editor/expanded` 五类类名，新视图只需加一个类名与对应 CSS，不重排页签。
4. **导出（低风险，前端即可）**：`.otio`/`.csv` 用 `Blob` + `a.download`，不新增路由；若要服务端落盘，再新增 `outputs/edits` 下的白名单扩展（`/prod/movie` 只接受 `.mp4`，不能复用，见 media_workspace L648-L663）。
5. **渲染缓存下沉（中风险）**：把 manifest 的键从「整份 clips」改为「单段键 + 参数」，`<32` 段也走缓存路径；需要清理策略（L55，proposal 里只做试验）。
6. **工程文件（低风险）**：`store.db` 导出/导入（L56），带 `version` 与缺失素材清单；导入全量转义。
7. **双视图联动（中风险）**：时间线选择 → 画布 `selectNodes`/`fitNodes`（已有 ports，app.js L3411-L3414）；播放头 → 画布高亮当前镜（L51）。

### 9.4 时间线数据模型约定（本轮结论，不改现有字段）

- **基准**：内部以**帧整数 @ 24 fps** 为准（`FRAME_RATE`，render_planner L19；`snap_duration` L54-L58 已是同一思想）；`clipList` 的 `start/end`（秒）继续作为 UI 输入，导出前统一换算成帧。
- **引用**：片段引用 = `{nodeId, take}`；场号 = `s.sceneId`（director.js L458）；镜号 = `s.shot`（导演节点里的「镜头 N」）；稳定 ID 用 `node.id`（12 位），可写进 OTIO `metadata`。
- **边界换算**：OTIO `RationalTime(value, rate=24)`；EDL 非丢帧 24 fps 时码；FCPXML 有理数（Apple 示例用 `1000/30000s`）；SRT 用 `HH:MM:SS,mmm`（服务端 `_prod_subtitle`，server.py L678-L716）。
- **不外泄**：OTIO/CSV 里只放路径、帧号、场号、take 序号与生成参数摘要；不放 API key、绝对用户目录以外的隐私信息。

### 9.5 建议契约（proposal 目标态，尚未实现）

```http
# 方案 A（MVP，推荐）：前端生成并下载，不经服务端
Blob: <Tela>/outputs/edits/timeline_<hex>.otio   (text/plain; application/json)
Blob: <Tela>/outputs/edits/manifest_<hex>.csv

# 方案 B（可选，需新增白名单）：服务端落盘
POST /prod/timeline { "format":"otio|csv", "fps":24, "name":"可选",
                      "clips":[{"path":"...","start":0,"end":5,"frames":120,
                                "sceneId":"S03","shot":"镜头 12","take":2}] }
200 { "path":"<Tela>/outputs/edits/timeline_<hex>.otio" }
400 { "detail":"格式仅支持 otio/csv" | "片段缺少路径" | "帧率仅支持 24" }
```

- 方案 A 不触碰 `handle_prod` 与路径白名单，风险最低；方案 B 需要新的后缀白名单（`.otio`/`.csv`），且 **不能** 走 `/prod/movie`（media_workspace L648-L663 只接受 mp4）。
- 无论 A/B，都不写回节点：导出是只读动作，避免再次出现 `Object.assign` 污染。

### 9.6 与既有专章的关系

- 第 2 轮的**角色卡/场景卡**给了「场号」这一稳定键（`s.sceneId`），第 9 节的「场景浏览器」直接吃它，不需要新数据结构。
- 第 4 轮的**音频/字幕服务端**给了 `/prod/audio|subtitle` 与 `outputs/audio|subtitles`，第 9 节的「字幕配音编辑台」只补前端。
- 第 3 轮的**分段渲染**给了 manifest 与批级复用，第 9 节的「逐段缓存」是把它下沉到段级（L55，试验）。
- 本轮**不改** `server.py` 路由、不改 `clipList`/`trims` 字段、不改 `/prod/render` 契约；所有改动都落在新增纯函数、节点附加字段与侧栏视图。

## 10. 成本与资源预算专章（第 6 轮新增，行号按 `2391afe` 实测）

### 10.1 现有闸门与成本相关实现（盘点）

| 闸门/能力 | 位置 | 现状 | 缺口 |
| --- | --- | --- | --- |
| `ai_gate` 串行锁 | [server.py L612-L628](file:///workspace/explore-longvideo/server.py#L612-L628) | `/prod/ai`、`/prod/render`、`/prod/scene` 共用一把锁；忙时直接 400「已有创作任务」 | 渲染 10 分钟片期间创作接口全被挡（round-3 已知架构债，未改） |
| `mix_gate` 独立锁 | [server.py L175](file:///workspace/explore-longvideo/server.py#L175)、L584-L589 | `/prod/mix` 有自己的锁，不占 `ai_gate` | 与渲染可并行，但两者都要抢 CPU/磁盘 |
| 磁盘闸门 `_ensure_disk` | [render_planner.py L233-L244](file:///workspace/explore-longvideo/render_planner.py#L233-L244) | `max(1 GB, 段数 × 8 s × 1 MB/s × 2.5)`；不足则 400 并给 GB | **内容无关**：AI 风格高估 8–25×，高细节素材低估约 4×（本轮实测） |
| 内存闸门 `_batch_size` | [render_planner.py L257-L270](file:///workspace/explore-longvideo/render_planner.py#L257-L270) | `psutil.virtual_memory().available < 批大小 × 200 MB + 1 GB` 就减半，下限 4 | 只看可用内存，不看显存/磁盘；16 段/批在 1080p 实测峰值 1.89 GB |
| 断点续跑 manifest | [render_planner.py L303-L321](file:///workspace/explore-longvideo/render_planner.py#L303-L321)、L405-L424、L470-L477 | 会话键 = 整份 clips + 参数 sha1；每批记录 `done/signature/duration`，三重命中即复用 | 键粒度过粗（改一镜全失效）；成功后 `rmtree`（L215），跨次零缓存 |
| 参数一致性闸门 | [render_planner.py L331-L340](file:///workspace/explore-longvideo/render_planner.py#L331-L340)、L460-L466 | 每批 probe 后比对宽/高/帧率/像素格式/采样率/声道 | 未包含编码器/preset/CRF；引入硬件编码会漏检 |
| 请求体上限 | [server.py L1024](file:///workspace/explore-longvideo/server.py#L1024) | `client_max_size=512 MB` | 与 10 分钟片无关（clips 只是路径），但大 base64 请求会打满内存 |
| 忙状态查询 | [server.py L526-L529](file:///workspace/explore-longvideo/server.py#L526-L529) | `/prod/capabilities` 只返回 `story_refs` 与 `busy` | 没有「预计需要多少盘/多少时间」 |
| 前端磁盘感知 | [js/app.js L2706](file:///workspace/explore-longvideo/js/app.js#L2706) | 监控浮层显示「磁盘剩余 X GB」 | 只展示，不参与预检；没有配额概念 |
| 内存/显存释放 | [js/app.js L2407](file:///workspace/explore-longvideo/js/app.js#L2407)、[engine_adapters.py L392-L444](file:///workspace/explore-longvideo/engine_adapters.py#L392-L444) | 手动「立即释放」：Mie/SeedVR2 `/free` + Ollama 卸载 + 空工作集 | 不自动；渲染前后都不会触发 |
| 回收区 | [media_workspace.py L154](file:///workspace/explore-longvideo/media_workspace.py#L154)、L744-L773 | 删除只是 `rename` 到 `回收区/`，可恢复 | **只移不删**，长期占盘；`production_catalog`（L775-L794）的 `trash` 会一直增长 |
| 超分压力提示 | [js/engines.js L98-L129](file:///workspace/explore-longvideo/js/engines.js#L98-L129) | 纯前端经验：`resolution>1088→1088`、`batch_size>5→5`、`target_mp>2→2` | 与真实显存/耗时无关；没有磁盘/时间预算 |
| take 写回 | [js/app.js L1694-L1718](file:///workspace/explore-longvideo/js/app.js#L1694-L1718) | 完成即覆盖 `url/path` 并清空 `undoStack` | 没有 take 数上限，也没有每镜磁盘配额（L52 未实现） |
| 重试 | [js/director.js L1028-L1032](file:///workspace/explore-longvideo/js/director.js#L1028-L1032) | 审片不通过/`shotGate` 时 `pause` 等人工 | 没有重试次数、没有全局预算、没有熔断 |
| 渲染入口 | [js/app.js L3598-L3607](file:///workspace/explore-longvideo/js/app.js#L3598-L3607) → [server.py L620-L621](file:///workspace/explore-longvideo/server.py#L620-L621) | `{clips}` 同步阻塞；响应被 `Object.assign` 写回节点 | 无进度、无 ETA、无「预览/终渲」档位 |

### 10.2 成本模型（本机实测常数，Linux 5 vCPU / 9 GB / 无 GPU）

> 口径：素材为 1080p24、`testsrc2` + 轻模糊/轻噪点（「AI 风格」）；另用高噪点素材做上界。所有数字是**本机实测外推**，不是引擎或 Windows 承诺。脚本与素材在 `/tmp/cost-r6/`，不入库。

**体积**：`bytes ≈ 总时长 × w × h × fps × bpp / 8`，`bpp` 与分辨率近似无关（720p/1080p 同为 0.019，480p 0.024，2160p 0.016）：

| 场景 | CRF | preset | bpp | 1080p 10 分钟 |
| --- | --- | --- | --- | --- |
| 中间片（多批） | 16 | veryfast | 0.057 | ≈ 214 MB |
| 终片（单批/汇编） | 23 | veryfast | 0.019 | ≈ 78 MB |
| 高质量终片 | 18 | veryfast | 0.042 | ≈ 172 MB |
| 小体积终片 | 28 | veryfast | 0.010 | ≈ 41 MB |
| 预览代理 | 28 | veryfast | 0.016 @480p | ≈ 11.5 MB |
| 高细节上界 | 16 | veryfast | 1.47 | ≈ 5.5 GB |

**耗时**：`t ≈ 段数 × 0.15 s + 总时长 × k(分辨率,preset) × m(路径) + 汇编`：

- `k(1080p, veryfast) = 0.196 s/s`；720p `0.13`；480p `0.09`；2160p `0.72`（同内容重编码实测 1.96 s / 1.30 s / 0.92 s / 7.19 s 每 10 s）。
- preset 乘子：ultrafast `0.58`、veryfast `1.0`、medium `1.89`、slow `2.42`（1080p crf23 实测 1.14/1.96/3.70/4.74 s）。
- `m`：单批 `1.0`；多批且重编码汇编 `≈2.1 + 汇编`（80 s 实测 37.49 s）。
- 汇编：重编码 `0.16 s/s`（80 s → 12.78 s）；`-c copy` `≈0.004 s/s`（0.33 s），但体积停在中片、音频 +21 ms。

**10 分钟成片对照（1080p/24，veryfast，含 5 s/镜 ×120）**：

| 档位 | 时间 | 峰值磁盘 | 说明 |
| --- | --- | --- | --- |
| 预览代理 480p | ≈ 55 s | ≈ 12 MB | 只用于看全片/审片，交付仍回原片 |
| 1080p 终片（单批 ≤32 段） | ≈ 2.0 min + 0.15 s×120 | ≈ 78 MB | 120 段必然走多批 |
| 1080p 终片（多批 + 重编码汇编） | **≈ 4.7 min** | **≈ 78 MB + 214 MB 中间片** | 本轮实测 80 s 用 37.5 s，线性外推 |
| 1080p 只改一镜（段缓存命中） | 一段 1 s + **汇编 1.6 min** | 同会话 | 受 10.3 第 4 项限制 |
| 1080p 只改一镜（`-c copy` 汇编） | ≈ 3 s | 约 2.8× 终片 | 有 +21 ms/接缝级音频外溢 |
| 2160p 终片 | ≈ 7 min+ | ≈ 270 MB | 4× 像素：体积 3.5×、时间 3.7× |

### 10.3 缺口（按对长篇的影响排序）

1. **没有预检估算**：用户只看到「磁盘剩余」，不知道「这条片要多少盘、多久」。渲染前唯一反馈是 400 文案。
2. **`_ensure_disk` 与内容无关**：固定 1 MB/s 对 AI 风格高估 8–25×（实测 0.13 MB/s 终片），对高细节素材低估约 4×（实测 1.47 bpp ≈ 9.1 MB/s）；且用「段数 × 8 s」而不是真实时长。
3. **没有缓存配额与清理**：成功即 `rmtree`，跨次零复用；若要开启缓存，没有上限、没有 LRU/GDSF、没有「回收区只移不删」的兜底。
4. **汇编下限未建模**：段级缓存只能省批编码，`_assemble` 仍重编码整条时间线（10 分钟 ≈ 1.6 min），「改一镜秒级重渲」在当前架构下**不成立**。
5. **重试没有预算**：托管遇到审片不通过就停，人工反复点「重跑」会线性放大生成时间与磁盘（每个 take 一份产物）。
6. **`ai_gate` 长渲染挡创作**：4.7 min 渲染期间 `/prod/ai` 全被串行锁挡住（第 7.4 节第 8 项）。
7. **回收区是配额黑洞**：`archive_or_restore` 只 `rename`（L744-L773），删除不释放空间；`production_catalog` 还把 `trash` 全量返回给前端。
8. **超分没有预算**：只有 `estimateLocalPressure` 的像素级经验（engines.js L98-L129），既无显存也无时间；官方 H100 门槛与社区 2–3 s/帧都未在本机验证。
9. **没有进度/ETA**：`/prod/render` 是同步阻塞调用；manifest 已是进度真相，但没有读接口。
10. **硬件编码未探测**：本机 `h264_nvenc`/`h264_qsv` 均因无设备失败；`ENCODE_ARGS` 是全局常量，换编码器会影响批参数签名。

### 10.4 扩展点（按侵入性排序，本轮结论）

1. **纯函数预算层（极低风险）**：`render_planner.estimate_cost(clips, *, size, crf, preset, content_bpp)` → `{bytes, seconds, batches, intermediate_bytes}`；`node:test`/`unittest` 直接覆盖。与 `snap_duration`/`plan_render_batches` 同一路径（L54-L73），不碰 ffmpeg。
2. **字节化磁盘闸门（低风险）**：`_ensure_disk` 改为 `Σ(段时长 × probe 码率) × 2.5 + 保底`；`build_render_plan` 已经在 probe（L131），多批路径每批也 probe（L425-L430），只需把结果累加。400 文案保持「磁盘不足，需要约 N GB」。
3. **缓存配额（低风险）**：manifest 每条加 `bytes`/`last_used`；成功时调用 `trim_cache(limit)` 而不是无条件 `rmtree`；上限 `min(盘 × 10%, 32 GB)` + 保留 10 GB 空闲（L67）。
4. **汇编档位（中风险）**：`render` 增加可选 `assemble="reencode"|"copy"`，默认 `reencode`；`copy` 走现有 `_assemble` 的 list.txt，只是去掉编码参数。需要接缝音画验收（实测 +21 ms）。
5. **预检与配额可见（低风险）**：`/prod/capabilities` 增加只读 `budget` 字段；前端在剪辑台显示「预计 X MB / Y 秒，剩余 Z GB」。
6. **take 配额（低风险）**：节点 `takes[]` 加保留上限；超过时只标「已归档」不静默删（L52 proposal 已有字段）。
7. **重试预算（低风险）**：托管 `job` 加 `retries`/`budget`/`consecutiveFailures`，在 `pause` 前判断（director.js L1028-L1032）。
8. **超分预算（低-中）**：先做「定性 + 样本实测填表」，不写死秒/帧；`seedvr` 节点参数已有（board-graph L124-L133）。
9. **`render_gate` 拆分（架构债，需决策）**：把 `/prod/render` 从 `ai_gate` 拆出，允许边渲边写下一批分镜；属契约/并发语义变更。
10. **进度接口（契约变更，观望）**：`GET /prod/render/<key>` 读 manifest；需产品确认是否值得新增外部接口。

### 10.5 建议契约（proposal 目标态，尚未实现）

```http
GET /prod/capabilities
200 { "story_refs": true, "busy": false,
      "budget": { "disk_free_gb": 214.3,
                  "cache_used_gb": 0.9, "cache_limit_gb": 12.8,
                  "estimate": { "clips": 120, "seconds": 281.0,
                                "final_mb": 78.0, "intermediate_mb": 214.0,
                                "batches": 8, "content_bpp": 0.057 } } }

POST /prod/render
{ "clips": [...],
  "quality": "final",            // final（默认）| preview
  "assemble": "reencode" }       // reencode（默认）| copy
200 { "path": ".../cut_<hex>.mp4", "url": "/prod/movie/剪辑成片/cut_<hex>.mp4" }   // 响应不变
400 { "detail": "磁盘不足，需要约 N GB（剩余 M GB）" }
```

- `quality`/`assemble` 都是**可选**，缺省时行为与当前完全一致；响应仍只有 `path`/`url`，避免污染前端 `Object.assign`。
- `budget` 只读，失败不影响 `/capabilities` 的既有字段；计算放在 `asyncio.to_thread`（磁盘扫描不能阻塞事件循环）。
- 预算常数必须带版本号（`model_version`），Windows 实机采样后再校准。

### 10.6 与既有专章的关系

- 第 3 轮的**分段渲染**给了批与 manifest；本章不改它，只把「批/汇编/缓存」的成本显式化（L62–L64）。
- 第 5 轮的 **L52 take 栈 / L55 段缓存** 在本章得到容量与杠杆的量化（L73）；L55 的「试验」结论不变，但新增「汇编下限」这一反例。
- 第 4 轮的**音频/字幕**不进入渲染预算（`/prod/mix` 独立锁）；混音与硬字幕的耗时为秒级，不是瓶颈。
- 第 2 轮的**超分节点**（SeedVR2）在本章只做定性预算（L71），等实机采样。
- 本章**不改**任何业务代码；所有落点都是 proposal 里的纯函数、可选参数与只读字段。

## 11. 评估与审片专章（第 7 轮新增，行号按 `e810764` 实测）

> 本章只回答两件事：**现在能审什么**、**10 分钟长片缺什么**。所有行号在含 take 栈的 `e810764` 上重新核对；`js/app.js` 因 round-5/6 插入 386 行，旧章节的行号引用请以函数名为准。

### 11.1 现有审片能力盘点（真实调用链）

| 能力 | 位置 | 关键事实 |
| --- | --- | --- |
| 审片提示词 | [js/director.js L509-L531](file:///workspace/explore-longvideo/js/director.js#L509-L531) | `reviewInstruction` = 「检查三张按时间排序的抽帧，返回 JSON {status, reason}」+ 本镜锚点 + 规则检查；`status` 四值：通过/返工/复用/待审 |
| 批量审片分支 | [js/director.js L995-L1034](file:///workspace/explore-longvideo/js/director.js#L995-L1034) | 每次取 `target.path` 走 `ai(...)`；失败**不抛错**，降级为 `{status:"待审"}`（L1019-L1022）；结论写 `target.audit`、`target.msg` 与 `setTakeVerdict`（L1023-L1027） |
| 审片闸门 | [js/director.js L1030-L1033](file:///workspace/explore-longvideo/js/director.js#L1030-L1033) | 非「通过」或 `shotGate`/`target.gate` 为真 → `pause` 等人工；**没有重试预算，也没有队列** |
| 托管选项 | [js/app.js L1143](file:///workspace/explore-longvideo/js/app.js#L1143) | 「剧本确认 / 逐镜确认 / AI 抽帧审片 / SeedVR2 超分 / 导出前确认」五个开关；审片默认**关** |
| 单节点审片 | [js/app.js L3808-L3836](file:///workspace/explore-longvideo/js/app.js#L3808-L3836) | `reviewOne` 用 `prompt()` 收要求、调 `askDirector`，把**整段自由文本**写进 `n.audit` 与 `take.verdict`（L3825-L3826）——与批量路径的结构化 `status` 词汇不一致 |
| 抽帧来源 | [engine_adapters.py L306-L313](file:///workspace/explore-longvideo/engine_adapters.py#L306-L313) → [media_cli.py L163-L191](file:///workspace/explore-longvideo/media_cli.py#L163-L191) | `/prod/ai` 带 `path` 时固定抽 3 帧（0.12/0.5/0.88），`scale=512:-2`、MJPEG、base64；**`refs` 与 `path` 互斥**（L308-L309） |
| 单帧导出 | [media_cli.py L193-L225](file:///workspace/explore-longvideo/media_cli.py#L193-L225)、[media_workspace.py L672-L686](file:///workspace/explore-longvideo/media_workspace.py#L672-L686)、[server.py L590-L608](file:///workspace/explore-longvideo/server.py#L590-L608) | `at` 是 0–1 比例，夹紧到 `duration-0.05`；输出 `frames/frame_<sha1>.png`，同源同 `at` 幂等 |
| take 栈 | [js/takes.js L53-L97](file:///workspace/explore-longvideo/js/takes.js#L53-L97) | `takeVerdict` 只读取字符串；`setTakeVerdict` 写 `list[i].verdict`；`pushTake` 在产物完成时追加一版（[js/app.js L1976-L1982](file:///workspace/explore-longvideo/js/app.js#L1976-L1982)） |
| 剪辑台 take 选择 | [js/app.js L1113-L1124](file:///workspace/explore-longvideo/js/app.js#L1113-L1124)、[js/takes.js L105-L125](file:///workspace/explore-longvideo/js/takes.js#L105-L125) | `take i/N` 下拉 + verdict 小字；`clipListWithTakes` 输出 `{id,start,end,path,url,take}`，`renderCut` 只把 `{id,start,end,path}` 发给服务端（[js/app.js L3632-L3638](file:///workspace/explore-longvideo/js/app.js#L3632-L3638)） |
| 分镜期规则检查 | [js/consistency.js L288-L363](file:///workspace/explore-longvideo/js/consistency.js#L288-L363)、[js/app.js L1068-L1110](file:///workspace/explore-longvideo/js/app.js#L1068-L1110) | 7 条文本规则（缺角色/缺服装/缺场景/缺光向/过短/重复/「同上」），**只查文本，不查画面**；结果不阻断，只在拆镜前 `confirm` |
| 渲染清单 | [render_planner.py L394-L412](file:///workspace/explore-longvideo/render_planner.py#L394-L412)、L470-L477 | 每批记 `index/clips/file/signature/duration/done`；**成功后 `rmtree` 删除会话（L215）**，清单不留档 |
| 成片与目录 | [media_workspace.py L775-L794](file:///workspace/explore-longvideo/media_workspace.py#L775-L794)、L198-L203 | `production_catalog` 只列 `SeedVR2` 与 `剪辑成片` 的 `*.mp4`；`generated_roots` 含 `edits`，**不含 `frames/`** |
| 串行锁 | [server.py L612-L628](file:///workspace/explore-longvideo/server.py#L612-L628) | `/prod/ai`、`/prod/render`、`/prod/scene` 共用 `ai_gate`；`/prod/frame` 在锁外（L590） |

**一句话结论**：现有审片是「**逐镜、三帧、一次 LLM 调用、自由文本结论**」；技术层（黑帧/冻帧/静音/响度/帧数）完全空白，整片层（跨场连贯、集级门禁）完全空白，报告层（评分卡/导出）完全空白。

### 11.2 10 分钟长片下的评估缺口

1. **审片粒度错位**：120 镜 = 120 次「三帧 + 自由文本」调用；既没有抽样策略，也没有「先便宜检查、再贵模型」的分层，时间与 token 成本随镜数线性上升。
2. **结论不可计算**：批量路径给 `status`，单节点路径给一段话，两者都写进同一个 `verdict` 字段；没有分数、没有缺陷码，无法排序、汇总、比较 take。
3. **技术缺陷零覆盖**：黑场、冻帧、静音、爆音、帧数不符、音画不同步、接缝掉段，目前没有任何自动检查；`manifest` 的 `duration` 有值但**从未被读回来对账**。
4. **接缝无预期切点表**：`_session_dir` 的清单在成功后删除（L215），`/prod/render` 响应又只有 `path/url`，所以「这条成片应该有 120 个切点」这一事实在渲染结束后就丢了。
5. **一致性只有人工**：L19 的代理指标仍是「试验」且未实现；L21 的人脸/CLIP 指标仍是「观望」；`reviewInstruction` 只能让模型「看着像不像」，没有数值。
6. **无整片叙事评审**：`auditShots` 是逐镜文本规则，`parseBeats` 只产出大纲；没有「场与场之间是否承接」的检查，审片永远发现不了跳场与因果断裂。
7. **没有评分卡与报告**：`production_catalog` 只列文件名；交付时无法附一份「这条片哪些项通过、哪些项实测多少」的记录。
8. **审片与 take 未联动**：L58 仍是「试验」，`pause` 之后只能人工点单镜重跑；返工原因不会回写提示词，也没有「最多 N 次」的预算。
9. **长任务与审片抢锁**：审片走 `/prod/ai`，与 `/prod/render` 共用 `ai_gate`；10 分钟片渲染期间（≈4.7 min）连审片都做不了（第 7.4 节第 8 项、第 10.3 节第 6 项）。
10. **没有交付口径**：没有响度、真峰、字幕存在性、可解码性、时长一致性的检查项表；`/prod/mix` 虽能挂字幕，但没人验证「字幕真的在」。

### 11.3 扩展点（按侵入性排序）

1. **纯函数评分卡层（极低风险）**：新增 `js/review.js`（零 DOM、零依赖、不抛异常）：`parseReview(json)`、`scorecard(review)`、`aggregate(reviews)`、`verdictOf(review)`、`reportMarkdown(cards)`。与 `story-plan.js`/`consistency.js`/`takes.js` 同一路径，`node:test` 直接覆盖。
2. **verdict 归一（低风险）**：把 `verdict` 从「字符串」升级为「结构化对象 + 兼容旧字符串」；`takes.js` 的 `setTakeVerdict`/`takeVerdict` 增加对象分支，旧画布字符串仍可读。**不改 `clipList` 形状**。
3. **审片指令模板化（低风险）**：`reviewInstruction` 增加「维度表 + 1–5 级判据 + 证据必填」段落，仍返回 JSON；`jsonAnswer` 已有解析与降级路径。
4. **只读自检接口（中风险，新增路由）**：`POST /prod/check` 接收成片路径与可选预期切点，返回结构化缺陷；不触碰 `/prod/render` 契约，不复用 `ai_gate`（应像 `/prod/frame` 一样在锁外，或用独立 `check_gate`）。
5. **报告导出（低风险，纯前端）**：`Blob` + `a.download` 生成 `review_<hex>.md`/`.json`/`.csv`，不新增路由、不写回节点（避免 `Object.assign` 污染）。
6. **复核队列（低风险，前端）**：把「待审/返工」的 take 收进一个列表，支持按场号分组、逐条跳转、批量重跑（复用 L58 的 take 追加）。
7. **集级门禁（低风险，需标定）**：`aggregate` 增加「离群镜头」统计（低于均值 N 分、极差超阈值），只提示不拦停。
8. **重模型指标外置（高风险/需决策）**：ArcFace/CLIP/DINO/SyncNet/VBench 全部走外部 GPU 服务或 Studio 节点，宿主只保存「外部指标 URL + 数值」，不装权重（承 L21/L82 的观望结论）。

### 11.4 建议契约（proposal 目标态，尚未实现）

```http
POST /prod/check
{ "path": "<Tela>/outputs/edits/cut_<hex>.mp4",
  "expect": { "cuts": [3.0, 6.5, 8.0], "fps": 24, "duration": 600.0 },
  "checks": ["black", "freeze", "silence", "loudness", "sync", "frames"] }
200 { "path": "...", "duration": 600.0, "frames": 14400,
      "defects": [ { "code": "black", "start": 3.04, "end": 3.54,
                     "severity": "error", "detail": "黑场 0.5 s" } ],
      "checks": { "frames": {"ok": true, "got": 14400, "want": 14400},
                  "loudness": {"ok": false, "i": -21.8, "target": -23.0, "tp": -16.1} },
      "version": "check-v1" }
400 { "detail": "成片不在生成目录" | "预期切点必须递增" | "<ffmpeg stderr 末 300 字>" }
```

- **响应不回写节点**：前端只在审片面板展示，避免 `Object.assign`（[js/app.js L3643](file:///workspace/explore-longvideo/js/app.js#L3643)）把 `defects/checks` 灌进画布节点。
- **`path` 白名单复用 `resolve_generated_source`**（[media_workspace.py L637-L663](file:///workspace/explore-longvideo/media_workspace.py#L637-L663)），只允许 `generated_roots` 下的 mp4；不接受 `frames/`。
- **`expect.cuts` 可选**：不传则只报「缺陷区间」，不判定「多切/少切」；传了才做接缝对账。
- **不新增依赖**：`blackdetect`/`freezedetect`/`silencedetect`/`ebur128`/`-count_frames` 都是 ffmpeg/ffprobe 自带（本机实测 10 分钟总耗时 ≈15 s，640×360）。
- **失败不阻断**：任一检查超时或解析失败，返回该项 `{"ok": null, "detail": "超时"}`，其余项照常返回；整体 200。

### 11.5 复核流程建议（产品语义，非代码）

1. **三档结论**：`通过` / `待审` / `返工`。取消「复用」（含义与「通过」重叠，且会把「用了旧 take」误记成质量结论）。
2. **分层检查**：先跑零成本技术检查（黑/冻/静音/帧数/响度）→ 再跑单镜 rubric → 最后才跑整片叙事 rubric；任何一层失败都不必往上烧模型调用。
3. **人工只复核异常**：默认只把「返工 + 待审 + 技术缺陷」推到人面前，`通过` 项折叠；10 分钟片的人工面从 120 镜降到个位数。
4. **take 选择以「首选」为准**：AI 分数只做排序建议，`pick` 字段由人写；剪辑台按 `pick > 当前 take > 第 1 版` 解析。

### 11.6 与既有专章的关系

- 第 2 轮的**一致性锚点**（角色卡/场景卡/`s.sceneId`）是 L84 叙事 rubric 的输入，不需要新数据结构。
- 第 3 轮的**分段渲染与 manifest** 是 L80 接缝对账的数据源，但清单在成功后删除，需要额外保留或重算。
- 第 5 轮的 **take 栈**是 L85 的落点：审片结论与「首选」都挂在 take 上，不改 `clipList`/`/prod/render`。
- 第 6 轮的**成本预算**给出审片的时间量级：技术检查 ≈15 s / 10 分钟片，VLM rubric 是 120 次调用，二者差两个数量级。
- 本章**不改**任何业务代码；所有落点都是 proposal 里的纯函数、只读接口与导出产物。

---

## 12. 传统影视方法论专章（第 8 轮新增，行号按 `7ed97e2` 实测）

> 前 11 章回答「怎么规划、怎么一致、怎么渲染、怎么审」。本章回答一个更基础的问题：**这套画布懂不懂镜头语法**。结论先行：提示词层已经写了不少正确的话（轴线、落点、光向），但**没有一条能判定**；数据层缺景别、场/序列、节奏、色彩脚本、场记与转场六类字段。本章只盘点与设计，不改业务代码。

### 12.1 现有能力盘点（真实调用链）

| 能力 | 位置 | 关键事实 |
| --- | --- | --- |
| 导演技能文本 | [js/director.js L21-L33](file:///workspace/TelaCanvas/js/director.js#L21-L33) | `STORY_SKILL.board` 已要求「用景别变化引导注意」「切点落在动作或视线变化处」（L29）、「逐镜核对轴线、视线、运动方向、左右手、持物状态、光向和时间」「上一镜的落点要能接下一镜起点」（L31）——**全是自然语言要求，无字段、无判定** |
| 分镜输出契约 | [js/director.js L60-L61](file:///workspace/TelaCanvas/js/director.js#L60-L61) | `STORYBOARD_FORMAT`：`## 镜头 N` + 一段英文提示词（主体/环境/动作/镜头/光线），最多 8 镜；**没有景别、机位、时长、转场字段** |
| 页签与资产卡 | [js/director.js L35-L42](file:///workspace/TelaCanvas/js/director.js#L35-L42)、L44-L50 | 6 个 `PREP_TABS`；角色卡/场景卡走 `CARD_SECTIONS` 不进页签，理由写在注释里（避免页签与导入正则连锁改动） |
| 场景卡解析 | [js/consistency.js L126-L156](file:///workspace/TelaCanvas/js/consistency.js#L126-L156) | 列序为「场号 地点·时段｜光向与主色｜关键陈设｜可用机位」；`angles` 已解析但**只进锚点，没有任何规则消费它** |
| 拆镜与锚点 | [js/director.js L93-L110](file:///workspace/TelaCanvas/js/director.js#L93-L110)、L431-L459、[js/consistency.js L236-L250](file:///workspace/TelaCanvas/js/consistency.js#L236-L250) | `parseShots` 按标题切段；每镜写 `s.shot = "镜头 N"`、`s.sceneId`；`shotAnchorLine` 注入 ≤120 字锚点（角色外形/服装 + 场景光向/陈设） |
| 节拍与场次 | [js/director.js L259-L300](file:///workspace/TelaCanvas/js/director.js#L259-L300)、[js/story-plan.js L55-L95](file:///workspace/TelaCanvas/js/story-plan.js#L55-L95) | `parseBeats` 产出「幕-节拍｜地点·时段｜秒数｜变化」；`planLongVideo` 只分三幕与总镜数，**没有「场」这一级预算** |
| 分镜期规则检查 | [js/consistency.js L252-L363](file:///workspace/TelaCanvas/js/consistency.js#L252-L363) | 7 条：`banned-ref`/`duplicate`/`no-cast`/`no-wardrobe`/`no-scene`/`no-light`/`too-short`；**没有轴线、景别覆盖、跳切、节奏、色温冲突** |
| 时长与节奏 | [js/story-plan.js L4](file:///workspace/TelaCanvas/js/story-plan.js#L4)、L55-L83；[js/board-graph.js L134](file:///workspace/TelaCanvas/js/board-graph.js#L134)；[js/app.js L784-L790](file:///workspace/TelaCanvas/js/app.js#L784-L790) | 只有 `SHOT_SECONDS` 常数与 `video.p.seconds=5`；「长篇目标/分钟」只输出一行 briefing；**没有任何镜头长度分布统计** |
| 生成参数 | [js/board-graph.js L134](file:///workspace/TelaCanvas/js/board-graph.js#L134)、L185-L217 | video 默认 `{aspect,mp,seconds}`；原生画板带 `audio_mode:"generate"`（生成视频自带音轨，与外部声音会打架） |
| 审片提示词 | [js/director.js L508-L531](file:///workspace/TelaCanvas/js/director.js#L508-L531) | `reviewInstruction` 只让模型看三张抽帧判「通过/返工/复用/待审」；锚点与规则检查是上下文，**不是评分维度** |
| 单节点审片 | [js/app.js L3808-L3836](file:///workspace/TelaCanvas/js/app.js#L3808-L3836) | `reviewOne` 把整段自由文本写进 `n.audit` 与 take verdict，与批量路径的 `status` 词汇不一致（round-7 已记录） |
| 剪辑与合成 | [js/app.js L3632-L3646](file:///workspace/TelaCanvas/js/app.js#L3632-L3646)、[render_planner.py L424](file:///workspace/TelaCanvas/render_planner.py#L424) | 剪辑台只传 `{id,start,end,path}`；渲染器用 `concat=n=N:v=1:a=1` **硬切拼接**，无 `xfade`/`fade`，音视频同段同长 |
| 声音链路 | [js/app.js L843-L865](file:///workspace/TelaCanvas/js/app.js#L843-L865)、[server.py L588-L593](file:///workspace/TelaCanvas/server.py#L588-L593)、L722-L782 | 配音表 + 测时长；`/prod/mix` 接 narration / bgm / ducking / loudnorm / 软字幕；**没有环境声、room tone、foley 层**；参考音频「只读备注」L775 |
| 单帧与抽帧 | [media_cli.py L163-L225](file:///workspace/TelaCanvas/media_cli.py#L163-L225)、[server.py L594-L612](file:///workspace/TelaCanvas/server.py#L594-L612) | `sample_frames` 固定 0.12/0.5/0.88 三帧；`export_frame` 按 0–1 比例导出 PNG，幂等；**目前只服务审片，不做预演** |
| take 与场记 | [js/takes.js L59-L97](file:///workspace/TelaCanvas/js/takes.js#L59-L97)、[js/app.js L1113-L1124](file:///workspace/TelaCanvas/js/app.js#L1113-L1124) | take = `{path,url,at,seed,verdict}`；剪辑台只有 `take i/N` 下拉 + verdict 小字；**没有景别/机位/连续性/补拍字段** |
| 成片清单 | [media_workspace.py L775-L794](file:///workspace/TelaCanvas/media_workspace.py#L775-L794) | `production_catalog` 只列 SeedVR2 与剪辑成片的 `*.mp4`，无任何镜头级元数据 |

**一句话结论**：现有系统是「**提示词里懂电影、数据结构里不懂电影**」。所有镜头语法都以自然语言形式存在，既不能被规则检查，也不能被统计、排序、复现或审片。

### 12.2 10 分钟长片下的缺口

1. **没有景别与覆盖结构**：120 镜全是「一段英文提示词」，同场戏可能没有主镜头、没有正反打、没有插入，剪辑时无料可切。
2. **轴线不可判定**：`STORY_SKILL` 要求「逐镜核对轴线」，但场景卡的「可用机位」列没有规则消费，规则表 7 条里没有一条与方向有关。
3. **没有场/序列层**：从「三幕」直接跳到「8 镜/批」，中间的「场」既没有预算也没有转折检查；按 48 秒/场估算，10 分钟约 12–13 场，每场 9–10 镜，**刚好超过 8 镜/批**。
4. **没有节奏指标**：只有 `SHOT_SECONDS.default=5` 与总镜数，看不到高潮段是否更短、段落收尾是否更长；`/prod/budget` 虽有实测时长，但只回聚合值。
5. **没有全片色彩表**：场景卡一次只写一场的光向与主色，跨场的光影走向（同一天内日夜跳变、冷暖乱切）无人检查。
6. **没有转场表达通道**：渲染器只有 `concat` 硬切，剪辑台数据结构里没有转场字段，J/L cut 无法表达。
7. **没有非对白声音层**：环境声、room tone、foley、静音都没有入口；`/prod/mix` 只有对白 + 一条 BGM。
8. **没有预演**：静帧导出只用于「审片看三帧」，没有被用来「先拼节奏再生成」。
9. **没有场记**：`镜头 N` 是拆镜顺序，不是稳定的场-镜编号；take 上没有景别/机位/连续性/补拍标记，返工只能靠记忆。
10. **审片只看「像不像」**：`reviewInstruction` 没有「景别是否按覆盖、轴线是否连续、动作是否匹配、光色是否跳」这些可评审的电影语法维度。

### 12.3 扩展点（按任务要求的五类归口，侵入性从低到高）

**（a）导演提示词（零数据结构，最低风险）**
- `STORY_SKILL.board` 增两句：本场覆盖要求（主镜头/过肩/插入/切出至少各一，按戏需要取舍）、镜内调度类型（纵深或平面 + 起止位置）。只改常量字符串，`storyInstruction` 原样带出（L66-L77），不动任何解析。
- 风险：提示词变长会稀释指令；8 镜上限下覆盖与「一镜一事件」冲突，必须写清「覆盖优先于凑满 8 镜」。

**（b）分镜格式（中风险，建议延后）**
- 不建议改 `STORYBOARD_FORMAT`（L60-L61）的「一段英文提示词」结构：一旦加入元数据行，`createShotNodes` 会把它原样写进镜头文本节点（L442-L455），污染视频提示词。
- 折中方案：**先做关键词推断**（`wide/medium/close/extreme close/over-the-shoulder/insert/cutaway` 中英词表），零格式改动即可算覆盖；若第二阶段确需显式字段，用行首 `@@` 前缀并在 `createShotNodes` 里剥离，`parseShots` 的 `text` 仍保持纯提示词。

**（c）一致性规则（低风险，收益最高）**
- 在 `js/consistency.js` 的 `AUDIT_CODES` 增 4 条：`no-master`（本场无主镜头）、`cross-axis`（方向/视线冲突且无豁免）、`jump-cut`（同景别无角度变化，试验）、`light-clash`（与色彩表冲突）。
- 规则自动进入现有 `storyAudit`（[js/app.js L792-L799](file:///workspace/TelaCanvas/js/app.js#L792-L799)）与 `auditPanelHtml`（L1068-L1076），**不需要新 UI**；只提示不阻断，与 L16 的现有语义一致。

**（d）审片 rubric（低风险，复用现有 JSON 契约）**
- `reviewInstruction`（L508-L531）的 JSON 从 `{status,reason}` 扩为 `{status,reason,grammar:{coverage,axis,action,light}}`，每个维度 1–3 档 + 必填证据；解析仍走 `jsonAnswer`（L79-L81），旧字段保留，`target.audit` 拼接方式不变。
- 与 round-7 的评分卡 proposal 合并即可，不新开一套评分体系。

**（e）前端字段（低-中风险）**
- 场记字段挂 take：`pushTake` 已接受任意附加字段（L59-L74），只需在 `takeMarkHtml`（[js/app.js L1113-L1124](file:///workspace/TelaCanvas/js/app.js#L1113-L1124)）加一行小字与一个「场记」折叠区。
- 色彩脚本表：建议作为 `CARD_SECTIONS` 的第三项（与角色卡/场景卡同级），复用 `prepExport` / `parseMarkdownImport` 的通用 `# 标题` 机制（[js/director.js L135-L156](file:///workspace/TelaCanvas/js/director.js#L135-L156)）；代价是 `SECTION_LABELS` 与导入正则的连锁改动（注释 L44 已警告），需要一条导入回归用例。
- 节奏曲线：`story-plan.js` 加 `shotRhythm(durations)` 纯函数，结果渲染成 `longPlanHtml`（L784-L790）下方的一行摘要 + 迷你柱状图，不引入图表库。

### 12.4 建议数据结构（proposal 目标态，尚未实现）

```text
# 场景卡（沿用现有 4 列，不新增列；轴线写在「可用机位」里）
S1 站台·夜｜顶灯冷白、湿地面反光｜铁栅栏、长椅、电子屏｜东侧；轴:A→B；越轴需标「有意越轴」

# 色彩脚本（一行一场，6 列）
场号｜时段｜主光源方向｜色温｜主色｜情绪
S1｜夜｜顶光+湿地面反射｜5600K/2800K 混合｜青灰+琥珀｜疏离
S2｜夜｜台灯单侧｜2800K｜暖黄+深棕｜亲密

# 场记字段（挂在 take 上，不新增第二套存储）
{ path, url, at, seed, verdict,
  slate: "S1-3B", size: "中景", side: "东侧", eyeline: "向画面右",
  props: ["车票"], note: "左手持票，袖口有水", pickup: false }

# 覆盖清单（纯函数输出，只读）
{ scene: "S1", master: 1, ots: 2, single: 2, insert: 1, cutaway: 0, missing: ["cutaway"] }

# 节奏曲线（纯函数输出，明确标注来源）
{ source: "planned" | "probed", asl: 4.7, median: 4.5, spread: 7.5,
  longest: 9.0, shortest: 1.5, thirds: [5.8, 4.9, 3.4], shortRun: 2 }
```

- **不改** `clipList` 形状（`{id,start,end,path}`）、**不改** `/prod/render` 请求/响应、**不新增依赖**。
- 若要「实测节奏」，唯一安全的做法是给 `/prod/budget` **新增** `spans: [float]`（additive，不改既有 `clips` 计数字段），而不是新增路由；本轮不实现。

### 12.5 与既有专章的关系

- 第 2 章的**角色卡/场景卡**是本章所有规则的输入（景别/轴线/色彩表都以场景卡为锚），不需要新数据结构。
- 第 5 章的**take 栈与场分组**是场记字段（L100）的落点；第 7 章的**审片 rubric** 是镜头语法维度（12.3d）的容器。
- 第 3/6 章的**渲染与预算**给出边界：`concat` 硬切（L424）与冻结的 `/prod/render` 契约决定了转场（L95）只能观望。
- 第 11 章的**缺口清单**（审片粒度、结论不可计算）在本章得到互补答案：镜头语法是「文本层可算、画面层不可算」的一半，另一半仍要靠抽帧与人工。
- 本章**不改**任何业务代码；所有落点都写在 `proposals/镜头语法与节奏检查.md` 与 `proposals/色彩脚本与光影连续性.md` 里。
