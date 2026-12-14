# ledger · 长篇 AI 视频方法清单（第 1–3 轮）

> 第 1 轮（L1–L11）：叙事规划。第 2 轮（L12–L26）：角色与场景一致性。第 3 轮（L27–L36）：时长扩展与分段渲染。

评分口径：适配性 5 = 现有模块可直接承接、零外部依赖；1 = 需改模型/换引擎/推翻数据结构。
结论四档：采纳（本轮落地）、试验（下轮做小样）、观望（条件不成熟）、放弃（与本仓库边界冲突）。

---

## L1 Dramatron 分层叙事生成

- **名称/出处/年份**：Dramatron — Co-Writing Screenplays and Theatre Scripts with Language Models（DeepMind，arXiv:2209.14958，2022；CHI 2023 正式版 10.1145/3544548.3581225）
- **解决的问题**：长文本生成缺乏长程语义一致性，直接让模型写完整剧本会跑题、丢线索。
- **核心思路**：用提示链分层：logline（一句话核心冲突）→ 角色 / 地点 / 情节大纲 → 节拍与场景 → 对白；每层以上一层为上下文，用户可在任一层介入改写。
- **依赖**：任意 LLM；无需训练。
- **对本仓库适配性**：**5**。`js/director.js` 的 `STORY_SKILL` + `storyInstruction` 已经是「分阶段提示链」（L6-L42），创作节点已有 idea/script/md 三层页签（`PREP_TABS` L18-L24），只缺 logline→节拍这一层；`DirectorEngine.execute` 的 action 分支（L442）可直接加阶段。
- **落地成本**：低。一个提示段 + 一个解析校验函数 + 一个页签/按钮。
- **风险局限**：节拍质量取决于模型；中文剧本的节拍粒度需要给示例；页签增多会让节点变高（UI 密度）。
- **结论**：**采纳**。本轮实现「大纲/节拍」阶段（`STORY_SKILL.outline`、`parseBeats`、`outline` 页签）。

---

## L2 三幕时长占比（建置/对抗/结局）

- **名称/出处/年份**：麦基《故事》三幕比例（第一幕 25%、第二幕 60%、第三幕 ≤20 分钟）；中国电影编剧研究院与腾讯新闻转述为约 3:7:2
- **解决的问题**：长篇没有时间骨架，容易出现中段拖沓、结尾仓促。
- **核心思路**：按 0.25 / 0.60 / 0.15 切分总时长，每幕承担固定的叙事职能（建置并完成激励事件、升级对抗、收束）。
- **依赖**：无。
- **对本仓库适配性**：**5**。可做成纯函数，输入目标秒数输出三幕秒数与镜数；`STORY_SKILL.draft` 已要求「按场号＋起止秒数」写剧本（`js/director.js` L11），把幕预算写进提示词即可对齐。
- **落地成本**：极低（常数表 + 取整分配）。
- **风险局限**：比例是经验值；短片/广告/实验片不适用；只给时长不给内容，仍需 L1 的节拍来填充。
- **结论**：**采纳**。作为 `js/story-plan.js` 的 `ACT_RATIO` 与 `planLongVideo` 输出。

---

## L3 平均镜长（ASL）与每镜秒数

- **名称/出处/年份**：Cinemetrics（芝加哥大学）ASL 方法；Stephen Follows 统计（1990–2015 平均 4.3 秒，2020s 约 4.1 秒）
- **解决的问题**：把「10 分钟」翻译成「多少镜、每镜几秒」，否则无法估工程量与批次。
- **核心思路**：镜头数 ≈ 总秒数 / 平均镜长；平均镜长按体裁取 4–6 秒，动作/音乐类更短，纪录/对白类更长。
- **依赖**：无（先验参数）。
- **对本仓库适配性**：**4**。`video` 节点已有 `p.seconds`（`js/board-graph.js` L134，默认 5），但分镜提示词没有时长字段（`STORYBOARD_FORMAT` L29-L30），成片时长不可控；该参数可直接接进预算函数与提示词。扣 1 分是因为真实引擎可用时长未探测（`engine_adapters.py` 无 seconds 约束），默认值只能当规划值。
- **落地成本**：极低。
- **风险局限**：ASL 是电影统计，不适用于 AI 短片（模型 5–10 秒硬上限）；镜头过短会让转场更碎。
- **结论**：**采纳**。`SHOT_SECONDS = {min:2, max:10, default:5}`，并在预算摘要里显式标注「规划值」。

---

## L4 PenShot：按时长切分剧本 → 结构化分镜 JSON

- **名称/出处/年份**：PenShot 0.3.7（PyPI，2026）
- **解决的问题**：剧本长度远超 T2V 模型单次时长，需要按模型约束切段并保持连贯。
- **核心思路**：多智能体（LangGraph）解析任意剧本格式，输出含 `prompt / negative_prompt / duration / model / audio_prompt` 的片段 JSON；文档自述「精确时长规划」。
- **依赖**：Python、LangChain/LangGraph、可选向量库、LLM。
- **对本仓库适配性**：**3**。思想（每条镜头带 duration）与 `clipList`/`RenderPlanner` 天然相容，但引入 LangGraph + 向量库与「单进程轻依赖」定位冲突；本仓库已有 `parseShots` 与 8/32 镜约束，重写解析器收益不高。
- **落地成本**：中高（新依赖、新数据格式、双栈测试）。
- **风险局限**：外部包质量与维护未知（仅包页，未安装验证）；`duration` 是模型侧估计，不等于引擎实际产出；与现有 `md` 文本协议不兼容。
- **结论**：**试验**。只借「时长字段」进 `md`/预算摘要，不引入其框架与依赖。

---

## L5 Vlogger：渐进式脚本 + 场次时长 + 角色设计

- **名称/出处/年份**：Vlogger: Make Your Dream A Vlog（arXiv:2401.09414，2024）
- **解决的问题**：从故事到 vlog，需要脚本、角色、素材的联合规划。
- **核心思路**：LLM Director 用由粗到细的指令把故事转成「若干拍摄场次 + 每场时长」的脚本，再总结角色并生成参考图，最后逐段生成。
- **依赖**：LLM + 图像模型 + 视频生成模型（端到端训练/管线）。
- **对本仓库适配性**：**3**。「场次 + 时长」正是本轮预算要补的；但角色参考图生成与逐段生成已由 `media_workspace`/Studio 承担，Vlogger 的核心贡献（模型侧）无法移植。
- **落地成本**：低（只借脚本格式），高（若要复刻整条管线）。
- **风险局限**：vlog 体裁，叙事强度低；论文级系统不可直接用于本地单机。
- **结论**：**试验**。把「场次 + 起止秒数」写进 `draft` 提示词与节拍解析（与 L1 合并实现）。

---

## L6 VideoGen-of-Thought：五维电影约束 + 逐镜自校验

- **名称/出处/年份**：VideoGen-of-Thought（arXiv:2412.02259，2024）
- **解决的问题**：多镜头之间角色、背景、因果、运镜、光照漂移。
- **核心思路**：给定镜头数 N，先生成 N 条镜头描述草稿，再按五维约束逐镜扩写；用相邻镜语义相似度阈值 + 规则完整性做自校验，不达标重写。
- **依赖**：LLM + 文本编码器（相似度）；论文用 GLM 特征。
- **对本仓库适配性**：**4**。`STORY_SKILL.board` 已要求「逐镜核对轴线、视线、运动方向、左右手、持物、光向、时间」（`js/director.js` L15），与五维高度重合；但本仓库没有本地文本编码器，语义相似度阈值不适合硬接。可落地的是「规则化自检清单 + 不合格退回」。
- **落地成本**：低（提示词与校验规则）；中（若引入编码器）。
- **风险局限**：阈值 0.85 是论文特定设置；规则检查会误杀创意表达；增加一次模型调用成本。
- **结论**：**试验**。下轮做成「分镜连续性检查清单」纯函数（检查每镜是否含主体/动作/运镜/光向/结束状态），不引入编码器。

---

## L7 短剧 12 镜模板（60–90 秒 10–14 镜）

- **名称/出处/年份**：DramaCanvas 博客（2026）；Flux Art「三幕九镜」；AI 全书「30 秒 3–5 镜」
- **解决的问题**：短视频节奏与 AI 模型稳定性之间的折中。
- **核心思路**：60–90 秒拆 10–14 镜（重点镜 2.5–3.5 秒）；少于 8 镜单镜过长易形变，多于 16 镜工程量陡增。
- **依赖**：无。
- **对本仓库适配性**：**4**。可作 `SHOT_SECONDS` 的下界依据与提示词「单镜 2–10 秒」约束；但体裁是竖屏短剧，直接套到 10 分钟长片会得到 400+ 镜，必须配合 L2/L3 与分批。
- **落地成本**：极低。
- **风险局限**：厂商博客经验值，无公开数据；「12 镜」不是普适标准。
- **结论**：**观望**（作为参数区间参考，不作为规则）。

---

## L8 ComfyUI LTX-2.5 原生多镜头

- **名称/出处/年份**：ComfyUI 官方文档 · LTX-2.5 视频/音频/多镜头工作流（2026）
- **解决的问题**：一次生成多个连接镜头并在切点保持角色/环境/光影/声音一致。
- **核心思路**：模型原生 multishot，在单次推理内产出多镜头；配套 T2V/I2V/FLF2V/DFR 工作流。
- **依赖**：LTX-2.5 模型、ComfyUI、相应显存。
- **对本仓库适配性**：**2**。本仓库只对接已安装的 Studio(17860)/Mie(17870/8191)/SeedVR2(8192)，不含引擎本体与权重；能否用上取决于外部 Mie/Studio 是否升级到该模型，仓库侧无法保证。
- **落地成本**：高（外部环境升级 + 适配层 + 一致性回归）。
- **风险局限**：模型可用性与许可未知；多镜头输出仍是单次推理，无法覆盖 10 分钟。
- **结论**：**观望**。记录为「引擎能力候选」，待确认外部服务版本后再评估（写入待人类决策）。

---

## L9 OneStory / ReCA：自回归跨镜记忆与递归上下文分配

- **名称/出处/年份**：OneStory（CVPR'26，经量子位转述）；ReCA（arXiv:2605.26525，2026）
- **解决的问题**：长视频跨镜一致性、上下文预算分配。
- **核心思路**：把多镜生成改为 next-shot generation，按语义相关性选历史帧作记忆；或把长任务递归拆成上下文受限子问题，在叶节点调冻结生成器并传递结构化状态。
- **依赖**：模型内部改造 / 推理框架改造。
- **对本仓库适配性**：**2**。本仓库是编排层，不训练也不改推理；`DirectorEngine` 的顺序批处理与「结构化状态传递」思想一致，但记忆选择需要帧级语义检索，仓库没有编码器与向量库。
- **落地成本**：极高（模型侧）。
- **风险局限**：论文级改造；本地单机显存不可行。
- **结论**：**放弃**（作为编排层可借鉴「上一镜结束状态 → 下一镜起始状态」的文本传递，已存在于 `STORY_SKILL.board` L15）。

---

## L10 FFmpeg concat 分段合成（突破单次 32 段）

- **名称/出处/年份**：FFmpeg 官方文档 `concat` demuxer / `concat:` 协议
- **解决的问题**：10 分钟成片远超单次 `filter_complex` 32 段上限。
- **核心思路**：先把镜头按 ≤32 段合成若干中间片，再用 concat demuxer（清单文件，要求流参数一致）拼成总片。
- **依赖**：FFmpeg/FFprobe（仓库已依赖，`media_cli.py` L137）。
- **对本仓库适配性**：**4**。`build_render_plan`（`render_planner.py` L58-L118）已统一分辨率/帧率/采样率并补静音，输出参数一致，天然适合二次 concat；只需新增分段规划与中间文件清理。
- **落地成本**：中。涉及 `RenderPlanner`、磁盘预算（`MIN_FREE_BYTES` L14）与临时文件生命周期。
- **风险局限**：中间片体积大；`-c copy` 拼接对关键帧有要求，可能需要二次编码；Windows 路径转义。
- **结论**：**试验**（下轮方向，本轮只做预算里的分段数估算）。

---

## L11 UniMAGE：统一导演模型

- **名称/出处/年份**：UniMAGE（arXiv:2512.23222，预印本）
- **解决的问题**：剧本创作与关键帧生成割裂，导致叙事逻辑与视觉一致性不足。
- **核心思路**：单个 MoT 模型统一生成「全局描述 + 逐镜内容 + 关键帧」，用特殊 token 绑定角色/环境 ID，支持续写。
- **依赖**：专用权重与训练。
- **对本仓库适配性**：**1**。仓库明确不含模型权重与引擎本体；特殊 token 协议也无从落地。
- **落地成本**：不可行。
- **风险局限**：预印本；权重未公开可用性未知。
- **结论**：**放弃**（仅保留「全局描述 G + 逐镜 C」这一剧本结构作为提示词参考，已在 `STORY_SKILL.draft` 中体现）。

---

# 第 2 轮：角色与场景一致性

评分口径同第 1 轮。本轮额外硬约束：**只在编排层（提示词、画布数据结构、参考图调度、检查与重跑）做文章，不改模型、不训练、不加 GPU 推理依赖**。

## L12 角色卡 / 角色圣经（character sheet + 属性表）

- **名称/出处/年份**：角色卡实践（fal.ai「AI Character Consistency」2026；AI Film Academy Field Guide 02；Par2 Labs「character sheets」2026；ScreenWeaver「character sheet for film」2026）；论文侧对应 Lights, Camera, Consistency（arXiv:2512.16954，2025）的「每角色一致图作 I2V 锚点」与 DramaFlow（arXiv:2612.00084，2026）的「常驻角色肖像」层。
- **解决的问题**：同一个角色在不同镜头里脸型、发型、服装、体型漂移；提示词里的外形描述每次重写都会变。
- **核心思路**：把身份从「每镜提示词」搬到「一份可复用资产」：先产出一张多角度角色表（正/四分之三/侧/背 + 面部特写 + 纯色背景）和一段固定的中文属性串；此后每镜都引用同一份资产，而不是重新描述。
- **依赖**：一个图像生成节点（本仓库已有 `image` 节点与 Studio 图像接口）；无模型改造。
- **对本仓库适配性**：**5**。`prepBrief`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L89-L103)）已把 idea/script/outline/inventory/missing/questions/md/feedback 全部拼给模型，只要加入 `cast`/`scenes` 两个字段，角色卡就会自动进入每一次 AI 调用；`STORY_SKILL.board`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L15-L17)）已要求「复述必要的角色外形和服饰」，缺的只是「复述哪一份」。创作节点左栏（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L772-L773)）已有 `area()` 多行输入可挂载角色卡编辑区。零新依赖。
- **落地成本**：低。纯函数解析 + 一个页签/折叠区 + 提示词注入；无需改引擎适配。
- **风险局限**：角色表本身要靠图像模型产出，第一张表的质量决定上限；文字属性过长会挤占分镜提示词预算；多角色同镜时两张表可能互相干扰（Studio multiref 对每视频参考张数有限）。
- **结论**：**采纳**。做成 `js/consistency.js` 的 `parseCast` / `castBrief`，`cast` 作为创作节点字段进入 `prepBrief` 与分镜提示词（详见 `research/proposals/角色卡与场景卡.md`）。

---

## L13 场景卡 / 场景圣经（scene bible）

- **名称/出处/年份**：场景圣经实践（CIARO「AI Continuity Checklist」2026；ScreenWeaver 2026；StarveAI「Comic Scene Continuity Checklist」2026）；论文侧对应 DramaFlow 的「场景全景 + 幕级重打光背景」与 InfinityStory（arXiv:2603.03646，2026）的「每镜复用该场背景」。
- **解决的问题**：同一地点在不同镜头里门窗位置、家具、光源方向、时段变来变去；越轴与空间跳变。
- **核心思路**：为每个地点维护一段固定描述（地点、时段、光向、主色、关键陈设、摄影机可站的位置），再配一张「空镜」参考图；分镜生成与视频生成都以它为准。
- **依赖**：同 L12（文本 + 一张图）；可选 `scene` 节点（仓库已有草模，但与本方法无关）。
- **对本仓库适配性**：**5**。与 L12 共用同一注入路径；`STORY_SKILL.board` 已要求「光源和结束状态」与「逐镜核对光向和时间」，场景卡正好提供可比对的基准；`referenceList` 的 `notes` 自由文本（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L263-L284)、[js/app.js](file:///workspace/explore-longvideo/js/app.js#L744)）已能承载「只参考陈设与光向」这类用途标注。
- **落地成本**：低（与 L12 合并实现，仅多一个数组与一种图注）。
- **风险局限**：场景卡描述越细越容易与剧本冲突（例如剧本要求「夜里停电」）；需要允许「本场覆盖」。
- **结论**：**采纳**。与 L12 同一份 proposal，`scenes` 按场号索引，允许单场覆盖字段。

---

## L14 参考图「随镜」升级：参考角色标注 + 每镜预算

- **名称/出处/年份**：参考图随镜实践（fal.ai 2026「把 turnaround 裁切图喂给每个下游模型」；CapCut 2026「每次新姿势都附同一张原图」；Soap2Soap arXiv:2605.17423，2026 的「视觉桥 + 按镜最小记忆包」）。
- **解决的问题**：角色表/场景图生成了却没用上；或者一股脑全连，导致超出引擎参考上限、或让无关参考污染画面。
- **核心思路**：给每张参考图标注角色/场景/道具身份与视角（正/侧/背/特写），拆分镜头时按「该镜出现的角色 + 该镜所在场景」筛出最小集合连入视频节点，而不是全量连入。
- **依赖**：无（纯前端调度）。
- **对本仓库适配性**：**5**。`carry` 机制已经存在：`createShotNodes` 把勾选「随镜头」的图片连入每个新视频节点（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L344)），UI 在参考面板（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L743)）；`prepRequest` 已有 12 份素材 / 12 帧上限（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L292-L298)），`referenceList` 已区分图片/视频/音频（L263-L284）。缺的是「按镜筛选」与「参考角色标签」，不是新通道。
- **落地成本**：中低。`carry` 从布尔升级为 `{role, view}` 需要迁移既有布尔值（向后兼容：`true` 视为 `role: "通用"`）；`createShotNodes` 增加筛选函数；补 JS 测试。
- **风险局限**：Studio 每个视频只吃少量参考（现有文案是「每个视频占 3 张」，`prepare_story_material` 也按 3 帧/视频计，[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L739-L757)），角色多了会超；多角色同镜时谁在前排无法用图表达。
- **结论**：**采纳**。见 `research/proposals/随镜参考与首帧链接镜.md`。

---

## L15 首帧链：上一镜尾帧 → 下一镜首帧（FLF2V / Keyframes）

- **名称/出处/年份**：Wan2.2 FLF2V（Comfy 官方工作流，2026）；LTX-2.5 FLF2V（LTX 官方博客，2026）；Kling 4.0 Keyframes（官方用户指南，2026）；论文侧 Soap2Soap 的「关键帧作视觉锚点」与 Taomate-F1（arXiv:2611.38003，2026）对「终点一致性」的分析。
- **解决的问题**：相邻镜头之间人物位置、朝向、光线、持物对不上，剪辑时观众能感到「换人了」。
- **核心思路**：从上一镜成片抽最后一帧，作为下一镜的首帧条件（或同时给首尾两帧），让模型在两帧之间补运动；这是目前唯一不训练就能拿到「像素级连续」的手段。
- **依赖**：引擎支持首/尾帧条件（本仓库视频节点已有 `video_submode: "fl2va"`，[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L317-L319)）；一次抽帧落盘（`MediaCLI.sample_frames` 已可按比例抽帧，[media_cli.py](file:///workspace/explore-longvideo/media_cli.py#L107-L135)，但只回 base64，需要新增落盘）。
- **对本仓库适配性**：**4**。链路已通：`fl2va` 会取前两张图作 `first_frame`/`last_frame` 并校验「只接受首尾两帧」（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L345-L359)）；缺的是「抽尾帧 → 建 file 节点 → 连到下一镜」的自动化。扣 1 分是因为依赖 ffmpeg 落盘、Windows 路径与 Studio 输出目录可见性未在 Linux 验证，且首帧链会让镜头运动被上一镜锁死（不适合跳切/时间跳跃）。
- **落地成本**：中。需要服务端一个「按时间点导出单帧」的接口（`/prod/frame`，走现有 `handle_prod` seam，[server.py](file:///workspace/explore-longvideo/server.py#L453-L499)），前端一个「接镜模式」开关与批量连边。
- **风险局限**：首帧模式与多参考模式互斥（不能同时用角色表）；尾帧画质/抖动会被下一镜继承；每镜都要等上一镜完成，无法并行，批量时间变长。
- **结论**：**采纳**（作为可选开关，默认关闭）。见 `research/proposals/随镜参考与首帧链接镜.md`。

---

## L16 分镜一致性检查清单（规则化纯函数）

- **名称/出处/年份**：行业检查表（Story2Board 2026、CIARO 2026、AI Film Academy 2026）；论文侧对应 VideoGen-of-Thought（arXiv:2412.02259，2024，第 1 轮 L6）的五维约束与 Soap2Soap 的 Verification Agent 四维核查。
- **解决的问题**：分镜稿「看起来都有字」，但漏了角色、漏了服装、整段复制、没有光向，等到生成失败才发现。
- **核心思路**：用可解释的规则逐镜检查：是否提到本场角色名、是否带角色卡关键词（发型/服装）、是否带场景锚点（地点/时段/光向）、是否出现「同上」等禁用词、相邻镜是否首尾状态可衔接；不合格项列成清单给人和模型看。
- **依赖**：无。纯字符串规则，零依赖，可 `node:test` 直接覆盖。
- **对本仓库适配性**：**5**。`parseShots` 已产出逐镜 `{number, text}`（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L65-L82)），检查器可直接消费；`rememberStoryboard` 已有严格的「1 起连续编号 + 每镜有正文 + ≤8 镜」校验（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L196-L218)），本方法只是在其上加语义层；`DirectorEngine` 的 review 阶段已有「AI 抽帧审片」可并排展示（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L756-L788)）。
- **落地成本**：低。一个纯函数 + 一个「一致性检查」按钮 + 结果列表；不阻断流程，只提示。
- **风险局限**：规则会误杀创意表达（角色故意改妆、闪回）；中文同义词/别名需要维护词表；不能判断「像不像」，只能判断「说没说」。
- **结论**：**采纳**。见 `research/proposals/分镜一致性检查清单.md`。

---

## L17 实体记忆库：按镜检索/新建参考（retrieve-or-generate）

- **名称/出处/年份**：VideoMemory（arXiv:2601.03655，2026，角色/道具/背景三库 + LLM 语义匹配）；Soap2Soap（arXiv:2605.17423，2026，`Allocate(S_json, shot)` 最小记忆包）；CoTriSyGen（arXiv:2606.16184，2026，实体中心可变视觉状态）。
- **解决的问题**：长篇里角色会换装、变老、受伤，场景会从白天变夜晚；单一固定参考图无法覆盖「同一实体的不同状态」。
- **核心思路**：给每个实体建一条记录 `(实体, 属性, 参考图)`，逐镜按属性检索最接近的旧参考；检索不到才新建并入库，于是参考图随剧情演进但不丢身份。
- **依赖**：论文用 LLM 做语义匹配或用图像编码器；本仓库无向量库/编码器，只能用「显式键」（角色+场次+状态标签）替代。
- **对本仓库适配性**：**3**。数据结构可以落地（画布上就是「角色卡 + 若干 file 节点 + 场次标签」），但「自动检索」在无编码器条件下只能退化为字符串键匹配，收益接近人工点选；且会显著增加画布节点数量与 `prepRequest` 的 12 份上限压力（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L292-L298)）。
- **落地成本**：中高（新数据结构 + 画布节点膨胀 + UI）。
- **风险局限**：无编码器时语义匹配名不副实；实体状态一多，用户难以维护键。
- **结论**：**试验**。先只做「场次级覆盖」（同一角色在不同幕可挂不同参考图），不做自动检索。

---

## L18 站位图与宫格关键帧（standing layout / 2×2、3×3 grid keyframes）

- **名称/出处/年份**：DramaFlow（arXiv:2612.00084，2026，站位图自回归更新）；Soap2Soap（4/9 帧宫格联合合成以共享注意力）。
- **解决的问题**：多角色互动镜的左右站位与越轴；单张关键帧之间缺共享上下文。
- **核心思路**：先用一张俯视/平面站位图固定演员坐标与摄影机侧，再按站位生成关键帧；或把同场 4–9 个关键帧拼成一张宫格一次生成再切开，让它们在同一个注意力上下文里。
- **依赖**：图像模型支持多图输入与宫格输出；需要切图能力。
- **对本仓库适配性**：**3**。`image` 节点已支持多参考（`ref_images`，[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L330-L331)），宫格切开可用 ffmpeg/Pillow 做；但「站位图」是新的美术资产类型，且宫格会放大单次生成失败的影响面。与第 1 轮 L11 的「关键帧」思路重叠。
- **落地成本**：中高（新资产类型 + 切图 + 关键帧回填）。
- **风险局限**：宫格分辨率有限，切出的单帧可能不够 1080p；站位图准确性依赖人工。
- **结论**：**试验**。下轮若做「关键帧先行」，再评估宫格。

---

## L19 无依赖一致性代理指标（色板/亮度/哈希）

- **名称/出处/年份**：自建方法，指标口径参照 VBench 的背景一致性（CLIP 帧特征余弦，arXiv:2311.17982 / PAI-Bench CVPR2026 公式）与主体一致性（DINO 余弦），但用可离线计算的代理量替代。
- **解决的问题**：抽帧审片目前只有 AI 主观判断（`DirectorEngine` review），没有可对比的客观数值；人工逐镜比对成本高。
- **核心思路**：用 Pillow 计算每镜代表帧的主色板、平均亮度/色温、以及感知哈希（dHash）；跨镜比较同场镜头的色板距离与亮度差，突跳的镜头列为「疑似场景漂移」。
- **依赖**：仅 Pillow（已在 `requirements.txt`）。
- **对本仓库适配性**：**4**。`MediaCLI.sample_frames` 已能抽 3 帧（[media_cli.py](file:///workspace/explore-longvideo/media_cli.py#L107-L135)），`encode_jpeg_white` 已做缩放（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L111-L125)）；新增一个纯 Pillow 的度量函数即可，无需新依赖。扣 1 分：色板/亮度只能反映「场景/光」漂移，对「脸是不是同一张」几乎无效，容易被误读为一致性总分。
- **落地成本**：低（一个函数 + 一段报告文本）。
- **风险局限**：指标语义窄，不能替代人脸相似度；阈值需按素材实测标定，否则误报。
- **结论**：**试验**。先只报「同场镜头亮度/主色突变」，命名上明确写「场景漂移代理」，不叫一致性分。

---

## L20 seed 锁定与沿镜继承

- **名称/出处/年份**：Runware 文档（2026，同种子可复现）；LTX 博客（2026，种子影响运动模式与整段时间连贯）；阿里云 Wan2.7-I2V API（seed 范围与「建议固定」）；反例见 Longform Studio（2026，「同种子只得到相似的脸」）。
- **解决的问题**：想通过固定种子减少镜间随机性；也想让「重跑某镜」可复现。
- **核心思路**：给每个镜头记录实际使用的 seed（Studio 返回 `task.seed`），支持「沿用上一镜 seed」「整场锁定 seed」「重跑保持 seed」三种策略；`seed = -1` 时把服务端回填的真实种子写回节点。
- **依赖**：引擎返回真实 seed（`restoreTake` 已读 `task.seed`，[js/app.js](file:///workspace/explore-longvideo/js/app.js#L3055)）。
- **对本仓库适配性**：**4**。`video` 节点参数可写 `seed`（原生画板默认 `-1` 或固定值，[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L190-L215)），`p.seed` 在参数面板可编辑（`PARAM_LABELS.seed`，[js/app.js](file:///workspace/explore-longvideo/js/app.js#L2709)）；`restoreTake` 已示范如何从历史任务取回 seed。缺的是「策略」与「审计记录」，不是通道。
- **落地成本**：低（策略三选一 + 记录字段）。
- **风险局限**：**不要高估收益**——同 seed 跨不同提示词不保证同一张脸；固定 seed 反而可能让整片运动模式雷同；不同后端对 seed 的解释不同（Studio/Mie 语义未必一致）。
- **结论**：**试验**。先只做「记录 seed + 重跑继承」，不承诺一致性提升。

---

## L21 人脸 embedding / VBench 式一致性指标

- **名称/出处/年份**：Face Consistency Benchmark（arXiv:2505.11425，2025，ArcFace/Facenet/SFace 余弦距离）；VBench（arXiv:2311.17982）与 VBench++（arXiv:2411.13503）的 subject/background consistency；MAGREF（arXiv:2505.23742）ID-Sim/Subj-Sim/Bg-Sim。
- **解决的问题**：需要可复核的「脸像不像、场景稳不稳」数值，而不是主观判断。
- **核心思路**：抽帧后用预训练人脸识别模型提 embedding，算跨镜余弦距离；背景用 CLIP/DINO 帧特征余弦。
- **依赖**：DeepFace/ArcFace/CLIP/DINO 等模型权重与推理框架（torch/onnx）。
- **对本仓库适配性**：**2**。仓库运行时只装了 aiohttp/psutil/Pillow（`requirements.txt`），且定位是「单进程轻宿主」；引入人脸模型意味着数百 MB 权重 + GPU/CPU 推理栈，与「不含模型权重、靠外部引擎」的边界冲突。
- **落地成本**：高（依赖、权重分发、许可证、Windows 安装包体积）。
- **风险局限**：指标依赖人脸检测成功与否（侧脸/遮挡会跳帧）；跨模型不可比；许可证需逐一确认。
- **结论**：**观望**。若未来要做「审片打分」，优先放到外部引擎侧（Studio/ComfyUI 节点）而不是宿主内。

---

## L22 ID / embedding 注入（IP-Adapter、InstantID、Role-Attention Loss）

- **名称/出处/年份**：Identity Memory & Automatic Reranking（arXiv:2611.32383，2026，LoRA+ControlNet+IP-Adapter）；GroupVideo（arXiv:2607.21027，2026，ID embedding 融进视觉与语义空间）；DreamShot（arXiv:2604.17195，2026，Role-Attention Consistency Loss）；Mv²ID（arXiv:2603.21299，2026）；Gloria（CVPR2026，content anchors + RoPE 弱条件）。
- **解决的问题**：像素级身份保持，效果显著优于「参考图 + 提示词」。
- **核心思路**：把人脸/主体编码成 embedding 或专用 token，注入扩散模型的条件通路；或在训练时用一致性损失约束参考-生成的注意力。
- **依赖**：模型权重、适配器插件、训练/微调。
- **对本仓库适配性**：**1**。仓库不含引擎本体与权重，也不训练；这些方法要么改模型结构，要么改采样器。唯一可期待的路径是外部 Studio/Mie 已内置 IP-Adapter 类节点，那属于「引擎能力」而非本仓库实现。
- **落地成本**：不可行（仓库侧）。
- **风险局限**：预印本居多；权重许可与显存要求未知。
- **结论**：**放弃**（仓库侧）。仅记录为「若外部引擎提供 IP-Adapter/InstantID 节点，可在适配层暴露参数」的未来接口。

---

## L23 LoRA / 角色微调

- **名称/出处/年份**：fal.ai 2026（「角色复用足够多再上 LoRA」）；Identity Memory 论文（2026）的 LoRA 角色个性化。
- **解决的问题**：高频复用的主角，靠参考图仍不稳时，用少量图训练角色 LoRA 可显著提升身份保持。
- **核心思路**：采集 10–30 张同角色多角度图，训练低秩适配器，生成时挂载。
- **依赖**：训练脚本、GPU、数据集管理。
- **对本仓库适配性**：**1**。与「不训练」的硬约束直接冲突；且仓库不管理权重。`extra_lora` 参数虽在 Mie 节点存在（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L136-L147)），但那是「使用已训练 LoRA」，不是训练。
- **落地成本**：不可行（本轮约束内）。
- **风险局限**：训练数据版权；LoRA 会降低对其他提示词的响应。
- **结论**：**放弃**（本轮约束内）。保留「挂载已训练 LoRA」的现有能力，不做训练。

---

## L24 Studio 原生 `shots`（多镜头 JSON）参数

- **名称/出处/年份**：Tela Studio 参数契约（本仓库 `video_submode` 枚举含 `shots`，[js/app.js](file:///workspace/explore-longvideo/js/app.js#L2796)；参数标签 `shots: "多镜头 JSON"`，[js/app.js](file:///workspace/explore-longvideo/js/app.js#L2688)）；外部同类能力见 Kling 4.0 Keyframes/Omni Reference（官方指南，2026）。
- **解决的问题**：如果 Studio 原生支持一次推理多镜，切点处的一致性由模型保证，优于逐镜拼接。
- **核心思路**：把一组镜头描述作为 JSON 交给 Studio，一次生成含多个切点的片段。
- **依赖**：Studio 17860 的实际版本与 JSON schema（仓库无文档，Linux 无法探测）。
- **对本仓库适配性**：**3**。适配层已有 `shots` 分支，但当前只是把参考图塞进 `ref_items`（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L320-L321)），并未构造 `shots` JSON；参数面板按 Studio schema 渲染，说明参数确实存在，但语义与字段未知。**证据不足，不能据此改代码**。
- **落地成本**：未知（取决于 schema 复杂度与实机验证）。
- **风险局限**：若 `shots` 是实验性参数，可能随时变更；单次多镜仍受模型时长上限约束，覆盖不了 10 分钟。
- **结论**：**观望**，并写入待人类决策：需要 Windows 实机抓一次 `/t/api/schema` 与一条含 `shots` 的成功任务样本。

---

## L25 外部模型原生一致性能力（Kling 4.0 Omni Reference / Seedance 2.5 / LTX-2.5 多镜头）

- **名称/出处/年份**：Kling 4.0 User Guide（官方，2026：Omni Reference 控外观/风格/动作/运镜，Keyframes 控关键时刻分布）；可灵 O1 发布公告（快手 IR，2026：「记住主角、道具和场景」）；即梦 Seedance 2.5 产品页（2026：长镜头内保持身份/服装/光线）；ComfyUI LTX-2.5 多镜头（第 1 轮 L8）。
- **解决的问题**：模型侧直接提供跨镜身份与关键时刻控制，减少编排层补偿。
- **核心思路**：用「主体绑定（element/reference）」或「关键帧」把身份与时间线交给模型原生处理。
- **依赖**：对应厂商服务或本地已装模型；本仓库只对接 Studio/Mie/SeedVR2。
- **对本仓库适配性**：**2**。这些能力不在本仓库运行时内；能否使用取决于外部 Studio/Mie 是否升级、以及是否愿意引入云服务（涉及付费与素材外发）。
- **落地成本**：高（外部升级 + 适配 + 回归）。
- **风险局限**：厂商宣传口径未经第三方复现；云服务涉及素材与隐私；API 频繁变更。
- **结论**：**观望**。作为「引擎能力候选」记录，与待决策项合并，不进入本轮实现。

---

## L26 后期换脸 / 角色替换修复

- **名称/出处/年份**：LivingSwap（arXiv:2512.07951，2025，视频参考引导换脸）；阿里云 wan2.2-animate-mix API（2026，用一张图替换主角并保留场景/光照）；MagicBoat 修复流程（2026）。
- **解决的问题**：成片里个别镜头脸崩，重生成成本高，直接局部替换更省。
- **核心思路**：先用换脸/角色替换模型处理问题镜头，再匹配纹理与噪声，按播放尺寸验收。
- **依赖**：换脸模型或云 API；需要逐镜检测与回填。
- **对本仓库适配性**：**2**。仓库无换脸引擎；若走云 API 则违反「本地运行」定位，若走 Mie 自定义节点则属于 mie-template 范围（当前存在签名漂移问题）。
- **落地成本**：高（外部模型 + 逐镜回填 + 质量验收）。
- **风险局限**：换脸后表情/牙齿/侧脸易崩；伦理与肖像权风险；与「不引入外部素材」边界冲突。
- **结论**：**观望**。仅作为「审片不过 → 局部修复」的备选路径记录。

---

# 第 3 轮：时长扩展与分段渲染

评分口径同前两轮。本轮硬约束：**只动编排与媒体 CLI 层（分批、汇编、参数一致性、失败清理），不改前端交互、不改 `/prod/render` 外部契约、不新增依赖**。
与 L10 的关系：L10 已确认「concat 可突破 32 段」，当时结论是「试验」。本轮不再重复立「concat 能不能用」，而是补齐 L10 没回答的三件事——**批多大、怎么汇编、接缝会不会漂**，并给出本机实测数字（见 `research/search-log.md` 本轮末「本机实测」）。

## L27 分批渲染清单与断点续渲（chunk manifest）

- **名称/出处/年份**：RenderMan 26「Checkpointing and Recovery」（Pixar 官方文档，2026）；V-Ray「Resumable Rendering」（Chaos 官方文档，2026：`.vrimg`/`.vrprog` 续渲）；Arnold for Katana「Checkpoint or append renders」（Autodesk 官方文档，2026：必须显式 `append` 否则从头渲）；After Effects「按文件大小/静帧数切段输出」（Adobe 官方文档，2026）。
- **解决的问题**：10 分钟成片必须分多批合成，一旦第 4 批失败，前面 3 批的算力与时间全部作废；用户也无法知道「哪些段已经好了」。
- **核心思路**：把剪辑清单按批切成若干组，每批渲染成一份参数完全一致的中间片；旁挂一个清单文件，记录批序号、源片段指纹（路径 + 入出点 + 输出参数哈希）、中间片路径与 probe 结果。重跑时指纹命中就复用中间片，只补渲染未命中的批。
- **依赖**：ffmpeg / ffprobe（仓库已有，[media_cli.py](file:///workspace/explore-longvideo/media_cli.py#L172-L173)）、文件系统；无需新依赖。
- **对本仓库适配性**：**5**。[RenderPlanner.render](file:///workspace/explore-longvideo/render_planner.py#L142-L188) 已经是「临时文件 → probe 校验 → 原子 rename → finally 清理」的模式（L155-L184），把它从「一个成片」推广成「一批一个中间片」不需要新机制；[build_render_plan](file:///workspace/explore-longvideo/render_planner.py#L58-L118) 已把每段统一到首段分辨率、`fps=24`、`setsar=1`、`format=yuv420p`、48 kHz 立体声（L89-L108），天然满足二次拼接的前提；中间片放在 `exports_dir`（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L141-L143)）的点目录下即可，因为 `edits` 已在 `generated_roots` 里（L192-L197），而 [production_catalog](file:///workspace/explore-longvideo/media_workspace.py#L715-L729) 只 glob 一层 `*.mp4` 且跳过点开头，不会把中间片当成作品列出来。
- **落地成本**：中。`render_planner.py` 新增「切批 + 清单读写 + 命中判定」；测试要扩展 FakeCLI 记录调用次数（现有夹具见 [test_setup_and_render.py](file:///workspace/explore-longvideo/tests/py/test_setup_and_render.py#L229-L248)）。
- **风险局限**：清单与磁盘不一致会「假命中」（源文件被移入回收区后指纹仍相同）；中间片占盘；Windows 上杀软扫描或文件占用会让 `rename` 偶发失败，需要重试或换名。DCC 的 checkpoint 是「单帧像素级状态」，本方法只是「段级产物级」续跑，粒度粗但实现简单，不要混淆两者。
- **结论**：**采纳**。见 `research/proposals/分段渲染与长片合成.md`。

---

## L28 内存预算驱动的批大小（memory-bounded batch size）

- **名称/出处/年份**：本机实测（ffmpeg 7.1.5，2026-12-15）：1080p 单次 `filter_complex concat` 32 段峰值 3576 MB、48 段 5191 MB、64 段 6988 MB、**120 段被 OOM kill**（可用约 9 GB）；40 段在 180p 下 1.26 s / 638 MB 可跑通。旁证：FFmpeg 官方 concat filter 文档（trac Wiki）只约束「同流数、同尺寸、同帧率、同 SAR」，**从未声明段数上限**。
- **解决的问题**：`1–32` 这个数字既没有注释也没有依据；如果它只是产品拍的，那把上限直接调到 120 会在大分辨率下 OOM；如果它其实是内存保护，那 720p 时又过于保守。
- **核心思路**：把「每次合成的段数」从硬编码常量改成「按可用内存 ÷ 每段近似占用」推导的批大小，并给一个绝对上限（默认 32，1080p 及以下）；内存不足时先减小批，而不是直接失败。
- **依赖**：`psutil`（已在 `requirements.txt`，[system_probe.py](file:///workspace/explore-longvideo/system_probe.py#L15) 已 import，L166-L173 读 `virtual_memory().available`）。
- **对本仓库适配性**：**5**。约束点只有两处：`build_render_plan` 的 [L65-L66](file:///workspace/explore-longvideo/render_planner.py#L65-L66) 与 `RenderPlanner.render` 的 [L143-L144](file:///workspace/explore-longvideo/render_planner.py#L143-L144)，都在同一个模块内；`psutil` 已经是运行时依赖，`SystemProbe` 已有可注入的探针写法（[system_probe.py](file:///workspace/explore-longvideo/system_probe.py#L44-L60) 的 `available_gb`），可以照抄注入风格做 `free_memory_fn`。
- **落地成本**：低（一个常量 + 一个估算函数 + 一处循环）。
- **风险局限**：**每段 110 MB 是本机 1080p 测试素材的经验值，不是模型**；解码器内存与码率、GOP、线程数、B 帧都相关，Windows 上会更保守；读「可用内存」是瞬时值，渲染期间会被 Studio 占用而变化。因此估算只用于「选批大小」，不能当作硬保证。
- **结论**：**采纳**（作为批大小的启发式，保留 32 的保守默认；不做「自动调到 120」）。

---

## L29 整帧时长对齐（frame-grid duration snapping）

- **名称/出处/年份**：本机实测（2026-12-15）：同一 24 fps 素材按 `start=0.05,end=0.88`（0.83 s，19.92 帧）切 32 段，输出 640 帧（每段被 `fps` 向上取整为 20 帧），视频 26.667 s vs 音频 26.663 s，**累计差 4 ms**；单段偏差最大 1 帧。旁证：FFmpeg 官方文档 `fps` 滤镜职责是「enforce given constant framerate」，输出侧 `-r` 会在编码前复制/丢帧。
- **解决的问题**：`atrim=duration=D` 把音频精确裁到 D，而 `fps=24` 把视频取整到帧网格，两者天然不等长；段数越多，误差越可能累积成「音画偏移」或「最后一镜黑帧」。
- **核心思路**：在规划阶段就把每段时长吸附到 `1/fps` 的整数倍（`round(D*fps)/fps`），音频与视频共用吸附后的 D；并在响应里回报吸附后的真实总长，而不是假装等于入出点之和。
- **依赖**：无。
- **对本仓库适配性**：**5**。[build_render_plan](file:///workspace/explore-longvideo/render_planner.py#L84-L89) 在 L88 算出 `duration = end - start`，L89 把它同时用于 `-t` 与后续 `atrim`（L105-L108），**只需在 L88 之后加一行吸附**，其它代码不用动；`RenderPlan`（[L17-L22](file:///workspace/explore-longvideo/render_planner.py#L17-L22)）目前没有总时长字段，可加一个 `duration` 供上层回报。
- **落地成本**：极低。
- **风险局限**：吸附会让成片总长与用户设定的入出点有 ≤半帧/段的偏差（120 段最坏约 2.5 秒），必须显式回报；若引擎实际帧率不是 24，吸附基准要跟着变（当前 `fps=24` 是硬编码在 L92，未来接 `p.fps` 时需一起改）。
- **结论**：**采纳**。

---

## L30 中间片参数闸门（probe gate，防「非单调 DTS」）

- **名称/出处/年份**：FFmpeg 官方 Wiki「Concatenate」（concat filter 要求同流数、同尺寸、同帧率、同 stream aspect ratio，否则需先 `scale`/`scale2ref`）；社区症状表（concat 报 `Non-monotonic DTS` → 片段 codec/参数不一致 → 改走 concat filter 重编码）；本机实测：`-c copy` 汇编后 `avg_frame_rate` 变成 `24.0000001`，重编码后归一为 `24/1`。
- **解决的问题**：只要有**一段**中间片的分辨率、帧率、像素格式、采样率与其它段不同，二次拼接就报错或产出绿帧；而现在没有任何地方在「渲染完一批」时检查过这件事。
- **核心思路**：每批中间片落盘后立刻 `ffprobe`，把 width/height/fps/pix_fmt/采样率/声道数与首批基准比对，不一致就删掉该批并抛出可读错误；最终汇编前再整体校验一次清单。
- **依赖**：ffprobe（已有）。
- **对本仓库适配性**：**5**。[MediaCLI.probe_video](file:///workspace/explore-longvideo/media_cli.py#L82-L106) 已经解析 `-show_streams`，但 [VideoInfo](file:///workspace/explore-longvideo/media_cli.py#L19-L23) 只保留 duration/has_audio/width/height，缺 fps、pix_fmt、sample_rate；`RenderPlanner.render` 在 [L181](file:///workspace/explore-longvideo/render_planner.py#L181) 已有「probe 临时文件」的校验点，扩展到这里即可。注意 `VideoInfo` 是 frozen dataclass，测试里用位置参数构造（[test_setup_and_render.py](file:///workspace/explore-longvideo/tests/py/test_setup_and_render.py#L196-L197)、`test_media_workspace.py` L50、`test_canvas_host.py` L39），新增字段必须带默认值放在末尾。
- **落地成本**：低（VideoInfo 扩 3 个可选字段 + 一个比对函数）。
- **风险局限**：`pix_fmt` 在不同 ffmpeg 版本里字符串可能不同（`yuv420p` vs `yuvj420p`），比对要归一；中间片若用硬件编码器（NVENC）输出 SAR 可能不同；probe 本身要多花一次进程启动（每批 <100 ms）。
- **结论**：**采纳**。

---

## L31 终混一次重编码（final-pass re-encode，避开 `-c copy` 接缝）

- **名称/出处/年份**：FFmpeg 官方格式文档（concat demuxer 用文件 duration 推算下一段起点，duration 不准会产生瑕疵）；AAC priming 工程分析（每段约 2112 个 priming 采样 ≈ 44 ms，`-c copy` 拼接会保留成 20–80 ms 静音/爆音）；本机实测：32+8 两段 `-c copy` 汇编后**音频包比单次合成多 1 个、接缝处出现 0 间隔包、音频比视频长 21.3 ms**；120 段（4×30 批）`-c copy` 汇编 **5760 帧正确、视频 PTS 恒为 1/24**，但音频同样多 21.3 ms、接缝 3 个 0 间隔包；同一清单改为「顺序读 + 一次性重编码」后 `avg_frame_rate` 归一为 `24/1`，240 s 成片耗时 43.6 s、峰值内存仅 **394 MB**（与段数无关）。
- **解决的问题**：`-c copy` 最快但会留下接缝；每段都重编码又会反复代际损失。需要明确「中间片只负责规整，最终只编码一次」。
- **核心思路**：中间片按统一参数编码；最终汇编用 `-f concat -safe 0 -i list.txt -map 0:v -map 0:a` 顺序解复用后**整体重编码一次**。因为 concat demuxer 是顺序读，内存与段数无关，这是唯一能同时满足「120 段」「不 OOM」「接缝无 AAC priming」的组合。
- **依赖**：ffmpeg（已有）。
- **对本仓库适配性**：**5**。[RenderPlanner.render](file:///workspace/explore-longvideo/render_planner.py#L157-L180) 已经把编码参数写死为 `libx264/veryfast/threads 4/aac/+faststart`，最终汇编可原样复用这段参数；只需把 `-filter_complex ... -map [v] -map [a]` 换成 concat demuxer 的输入与 `-map 0:v -map 0:a`。
- **落地成本**：中（多一遍编码；实测 1080p 约 5.5× 实时，600 s 成片约 110 s）。
- **风险局限**：两代编码有质量损失（中间片用 `-crf 18`、终片 `-crf 20` 可缓解，但会增大中间片体积）；总耗时约为单次合成的 2 倍；`-safe 0` 在 Windows 上是必须的（清单里是绝对路径）。
- **结论**：**采纳**。

---

## L32 跨段响度归一化（EBU R128 / loudnorm 两遍）

- **名称/出处/年份**：EBU R128 / ITU-R BS.1770-4（Wwise 文档口径）；GY/T 262《节目响度和真峰值音频电平测量算法》（广电行业标准报批稿，K 加权 + LKFS）；FFmpeg `loudnorm` 源码（默认 `I=-24`、`LRA=7`、`TP=-2`，支持 `measured_*` 第二遍线性化）；CSMPTE 技术文档（中国电视节目 -23±2 LKFS）。
- **解决的问题**：不同镜头由不同任务生成，音量忽大忽小；无音轨镜头靠 `anullsrc` 补齐（[render_planner.py](file:///workspace/explore-longvideo/render_planner.py#L95-L104)），拼接后会出现「有声 → 绝对静音 → 有声」的落差。
- **核心思路**：终混时先空跑一遍测量整片 IL/TP/LRA，再用 `measured_I/measured_TP/measured_LRA/measured_thresh` 做**线性增益**（尽量不压缩动态）；输出后必须接 `aresample=48000`，否则采样率会被留在 96 kHz。
- **依赖**：ffmpeg 自带 `loudnorm`（无需新依赖）。
- **对本仓库适配性**：**4**。音频链在 [build_render_plan L105-L108](file:///workspace/explore-longvideo/render_planner.py#L105-L108) 可插 `loudnorm`，但两遍法要求在渲染前多跑一次「只测量」的 ffmpeg（[MediaCLI.run_ffmpeg](file:///workspace/explore-longvideo/media_cli.py#L172-L173) 只有单次调用），并且仓库**没有目标响度配置**（前端参数面板无此项）。扣 1 分还因为：本机实测 loudnorm 输出采样率变成 96000 Hz，忘加 `aresample` 会直接改变音频时长。
- **落地成本**：中（一次额外测量 + 一个可选参数 + 单测）。
- **风险局限**：动态模式会压缩动态范围；纯静音段会让测量值失真（LRA 极端）；-16 LUFS 是网络口径，-23 LUFS 是广播口径，选错会被平台压限或听感偏小；两遍法对超长片要多花一次全片解码。
- **结论**：**试验**（不进 MVP：会改变现有成片听感，需先与产品确认目标响度；本轮只记录参数与坑）。

---

## L33 段边界转场（xfade / acrossfade）

- **名称/出处/年份**：FFmpeg `filters.texi`（`xfade`：`duration` 0–60 s 默认 1 s，`offset` 为相对第一路输入的起始秒数）；中文 xfade 参数图解（offset = 转场在 A 场何处开始，duration = 转场时长）；`acrossfade`（`d=`、`o=0` 可做不重叠的先淡出再淡入）；本机实测：3×1 s 段、`duration=0.5`、`offset=0.5/1.0` → 输出 2.000 s / 48 帧，与 `Σd−(n−1)·d` 完全吻合。
- **解决的问题**：硬切会把 AI 片段之间的「换人/跳变」直接暴露；交叉溶解能掩盖接缝，也是「隐藏剪辑」最省事的一种。
- **核心思路**：成对链式 `xfade`，第 k 个转场的 `offset = 前面所有段时长之和 − 转场时长`；音频用同 `d` 的 `acrossfade` 对齐；成片总时长按 `Σd−(n−1)·d` 重算并写回。
- **依赖**：ffmpeg 自带滤镜；无新依赖。
- **对本仓库适配性**：**3**。当前 [build_render_plan L112](file:///workspace/explore-longvideo/render_planner.py#L112) 是 `concat=n=N`，改成 xfade 要逐对串联；[RenderPlan](file:///workspace/explore-longvideo/render_planner.py#L17-L22) 没有「总时长」字段，转场后时长变化无处回报；前端剪辑清单 [clipList](file:///workspace/explore-longvideo/js/board-graph.js#L432-L434) 只有 `start/end`，**没有转场字段**，要做就得同时改 `trims` 数据结构与 `validateClipEdits`（L436-L447），这与本轮「不改前端交互」的边界冲突。
- **落地成本**：中高（数据结构 + 时长重算 + 前端字段 + 转场预览）。
- **风险局限**：转场必须在同一时间基与像素格式下做，链式 xfade 内存随段数增长（每个 xfade 要同时持两路）；两帧差异大时会出现重影/闪烁；转场吃掉时长会让「镜头表秒数」与成片不符。
- **结论**：**试验**（下轮或独立任务；本轮不做，proposal 里列为「明确不做」）。

---

## L34 长镜头 / 隐藏剪辑（invisible cut、body-crossing、Texas switch）

- **名称/出处/年份**：No Film School「How These 8 Movies Shot Long Takes」（2026 检索）：body-crossing（人体挡切）、Texas switch（替身交换）、布景遮挡；In Depth Cine「The Art of the Long Take」：把长镜头拆成多个短片再用不可见切点缝合；《1917》伪一镜到底的中文解析（黑场、遮挡物藏切点）；中文仿拍解析（运动模糊、黑场、遮罩转场、Texas Switch）。
- **解决的问题**：分段渲染的接缝必然落在镜头边界；而「一镜到底」的段落又只能由多个 5–10 秒片段拼成，接缝正好在观众最注意的地方。
- **核心思路**：在剧本/分镜阶段就为接缝设计遮挡：让主体或前景横穿画面、用门框/柱子/烟雾挡住镜头、或用黑场与闪光过渡；提示词把「本镜结尾被遮挡 / 下一镜开头从遮挡中露出」写成硬约束。
- **依赖**：无（纯提示词与分镜规则）。
- **对本仓库适配性**：**4**。[STORY_SKILL.board](file:///workspace/explore-longvideo/js/director.js#L28-L31) 已经要求「上一镜的落点要能接下一镜起点」「切点落在动作或视线变化处」，加一条「接缝遮挡」与现成句式同构；[consistency.js 的 auditShots](file:///workspace/explore-longvideo/js/consistency.js#L288-L353) 是固定规则表（7 条），加第 8 条「本镜是否写了结束遮挡」成本很低。扣 1 分：这条规则无法判断模型是否真的生成了遮挡，只能检查「写没写」。
- **落地成本**：低（提示词 1 句 + 规则 1 条 + 单测）。
- **风险局限**：规则化会误杀创意表达（故意硬切、闪回）；AI 未必按提示做出可信遮挡；「遮挡」在 5 秒片段里会吃掉有效表演时间。与 L15 首帧接镜互补——接镜解决「像素连续」，隐藏剪辑解决「观众不察觉」。
- **结论**：**试验**（本轮只记录；属前端提示词范畴，不进服务端 proposal）。

---

## L35 剪辑清单交换（OpenTimelineIO / CMX 3600 EDL）

- **名称/出处/年份**：OpenTimelineIO 官方文档与仓库（ASWF，2026：`.otio` 数据模型 + FCP XML/AAF/CMX 3600 adapter）；Animal Logic「Editorial Pipeline Conversion」（2023：整条剪辑管线迁 OTIO，扩 AAF adapter 支持 marker）；DaVinci Resolve 18.5 新功能指南（支持 `.otio`/`.otioz`）。
- **解决的问题**：成片在外部 NLE 里通常还要再剪；仓库 `cut` 节点的顺序与入出点无法带出去，也无法把外部剪辑决策带回来。
- **核心思路**：把剪辑清单导出成 EDL/OTIO（片段名、源时间码、入出点、记录时间码），交给 Resolve/Premiere 继续剪；反向导入可让外部剪辑结果回到画布。
- **依赖**：`opentimelineio`（新 Python 依赖）；纯 CMX 3600 EDL 是文本格式，可零依赖生成。
- **对本仓库适配性**：**3**。[clipList](file:///workspace/explore-longvideo/js/board-graph.js#L432-L434) 与 [validateClipEdits](file:///workspace/explore-longvideo/js/board-graph.js#L436-L447) 已经是「有序 + 入出点」的剪辑清单，语义与 EDL 事件一一对应；服务端 `/prod` seam（[server.py](file:///workspace/explore-longvideo/server.py#L454-L534)）加一个 GET 路由即可导出。但 OTIO 要新依赖，与「单进程轻宿主」冲突；EDL 只支持整数帧、单轨，表达不了转场与多轨。
- **落地成本**：低（仅 EDL 文本导出）/ 高（OTIO + 双向同步）。
- **风险局限**：EDL 的时间码有 drop/non-drop 之分，24 fps 下易错；中文文件名只能放进注释且编码不一；导出后成片与清单会「双份真相」，需要版本对账。
- **结论**：**观望**（MVP 不做；若未来要交片给 NLE，先做零依赖的 CMX 3600 导出，再评估 OTIO）。

---

## L36 成片接缝自检（scene 检测对照预期切点）

- **名称/出处/年份**：PySceneDetect 官方文档（`detect-content`/`detect-adaptive` 找硬切、`detect-threshold` 找淡入淡出、`HashDetector` 按帧哈希距离判定、`list-scenes` 导出 CSV 与首/中/尾帧）；FFmpeg 亦有 `select='gt(scene,0.3)'` 的 scene 元数据。
- **解决的问题**：拼完之后没人知道接缝处有没有闪黑、重复帧、意外硬切；10 分钟成片人工逐段看成本太高。
- **核心思路**：对成片跑一次切点检测，把检出的切点与清单里的预期边界比对：**多出来的切点 = 疑似接缝瑕疵（黑帧/闪烁）**，缺失的切点 = 某段被吞或时长吸附错位。
- **依赖**：PySceneDetect（新依赖）或 ffmpeg `select` 元数据（零依赖）。
- **对本仓库适配性**：**3**。[MediaCLI.exec_tool](file:///workspace/explore-longvideo/media_cli.py#L50-L61) 已封装外部进程，跑一条 ffmpeg 命令即可拿 scene 分数；但仓库**没有「预期切点表」**（要先有 L27 的清单），也没有展示报告的位置——现有审片是前端 `DirectorEngine` 的 AI 抽帧（[js/director.js](file:///workspace/explore-longvideo/js/director.js#L763-L782) 一带），属于「看画面」而不是「查结构」。
- **落地成本**：中（解析 stderr 元数据 + 和清单对账 + 报告文本）。
- **风险局限**：运动镜头、快速摇移会误报；阈值必须按素材标定；scene 检测对溶解/淡入淡出天然不敏感（需换 `detect-threshold`）；只能证明「有异常切点」，不能证明「接缝好看」。
- **结论**：**试验**（排在 L27 之后做，复用清单里的预期边界；本轮不实现）。
