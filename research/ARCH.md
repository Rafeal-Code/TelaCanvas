# ARCH · Tela Canvas 架构与长篇视频可扩展点

> 基线：分支 `explore/long-video`，HEAD `2bdd31d`（main `276168b` + 第 1 轮 2 个功能 commit + 调研留档）。
> 第 2 轮已按真实代码逐行复核，**第 1 轮的部分行号已过期（`director.js` 因新增 outline 阶段整体下移）**，以下全部为本轮实测行号。Windows 专属链路仍未在 Linux 验证，已标注。

## 1. 运行时拓扑

- 单进程 `CanvasHost`（[server.py](file:///workspace/explore-longvideo/server.py#L60-L604)）同时承载两个 aiohttp Application：
  - 主应用 17888：`create_main_app`（[server.py](file:///workspace/explore-longvideo/server.py#L513-L554)），路由 `/ports`、`/metrics`、`/paths`、`/setup/*`、`/graph`、`/{engine:t|m|c}/*` 代理、`/lib/*` 素材库、`/vault/*`、`/seed/*`、`/tools/*`、`/prod/*`、静态兜底（L539-L553）。
  - 原生设置代理 17891：`create_native_app`（[server.py](file:///workspace/explore-longvideo/server.py#L556-L604)），转发给 Studio 原生设置（仅 Windows 可用）。
- 同源策略：`local_guard`（[server.py](file:///workspace/explore-longvideo/server.py#L515-L517)）调用 `_check_local_request`（L111）校验 Host；`native_guard`（L560）拒绝跨站 `Sec-Fetch-Site` 与危险路径 token。
- `/prod` 是业务 seam（[server.py](file:///workspace/explore-longvideo/server.py#L453-L499)）：`/capabilities`、`/catalog`、`/book`、`/movie/*` 走 GET；`/trash`、`/cpu`、`/ai`、`/render`、`/scene` 走 POST；`/ai` 与 `/render` 共用 `self.studio.ai_gate` 串行锁（L485-L494）。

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
7. 剪辑台 `cut` 节点按 `clipList` 顺序取入出点（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L432-L448)）→ `POST /prod/render` → `RenderPlanner.render`（[render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L121-L188)）→ `build_render_plan` 生成 ffmpeg `filter_complex`（L58-L118），输出到 `outputs/edits`。

## 4. 长篇（≥10 分钟）的硬边界

| 边界 | 证据 | 对长篇的影响 |
| --- | --- | --- |
| AI 分镜 ≤8 镜 | 提示词 L32-L33 + 校验 L196-L218 | 5 秒/镜时一次只覆盖约 40 秒 |
| 手动拆镜 ≤32 镜 | [js/director.js](file:///workspace/explore-longvideo/js/director.js#L328-L330) | 32×5 秒 ≈ 2.7 分钟 |
| 单次合成 ≤32 段 | [render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L64-L66)、L142-L144 | 600 秒需至少 4 段中间片再拼 |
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
