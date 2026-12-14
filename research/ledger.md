# ledger · 长篇 AI 视频方法清单（第 1–6 轮）

> 第 1 轮（L1–L11）：叙事规划。第 2 轮（L12–L26）：角色与场景一致性。第 3 轮（L27–L36）：时长扩展与分段渲染。第 4 轮（L37–L47）：音频/对白/口型/字幕。第 5 轮（L48–L61）：交互与可编辑性。第 6 轮（L62–L73）：成本与资源预算。第 7 轮（L74–L89）：评估与审片。
> 第 5 轮行号按 HEAD `66eb815`；第 6 轮行号按 HEAD `2391afe` 实测；**第 7 轮行号按 HEAD `e810764`（含 take 栈）实测**。链接里的 worktree 路径沿用前几轮写法（`/workspace/explore-longvideo`），实际文件与行号以本仓库 HEAD 为准。

> 第 8 轮（L90–L102）：传统影视方法论。行号按 HEAD `7ed97e2` 实测；本轮未建 worktree，链接路径为 `/workspace/TelaCanvas`（与前几轮 `explore-longvideo` 指向同一份代码）。每条新增条目附「与既有条目的区别」，用来回答「为什么不是 L6/L16/L36/L85 的重复」。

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

---

# 第 4 轮：音频 / 对白 / 口型 / 字幕

评分口径同前三轮。本轮硬约束：**只做编排层与媒体 CLI 层能承载的音频能力；不引入 torch 级重依赖、不在运行时依赖 HuggingFace、不改 `main`、不改 `/prod/render` 现有契约**。与 L32/L33 的关系：L32 已评估「整片响度归一化」，L33 已评估「段边界转场」；本轮不再重复，只补齐它们没有覆盖的 **对白时间线、TTS 时长、字幕、口型与混音**。
本轮所有行号按 `69ec8db` 实测；本机实验见 `research/search-log.md` 的「本机实测（round-4）」。

## L37 音频先行：逐句时长驱动分镜（audio-first / voice-driven storyboard）

- **名称/出处/年份**：影视解说智能生产链路（腾讯云开发者社区，2026：脚本→配音→字幕时间轴/镜头匹配→字幕烧录）；VoxClone 长视频多语言旁白管线（DEV Community，2026：切句→逐段 TTS→FFmpeg 归一/拼接→校验总时长并对齐时间线）；Viibeo（2026：每个场景一句台词、每场景一个音频文件）；Hypeart（2026：TTS 后由自动对齐器把语音节拍对齐到场景切点）；中文语速口径：GF 0025—2021（正常 200–220 字/分）与央视报道（日常 160–170、播音约 300 字/分）。
- **解决的问题**：当前分镜先按固定 5 秒/镜规划，成片总时长只有渲染完才知道；若先出画面再配旁白，只能事后拉伸/裁剪画面，长片会出现大量「画面等声音」或「声音被截断」。
- **核心思路**：先写「每镜一句」的旁白/对白，逐句合成并测出真实时长，再把「该句时长 + 句间停顿」写回镜头的 `seconds`，最后按这个时间线生成/剪辑画面。镜头切点因此落在句读边界，而不是固定 5 秒网格。
- **依赖**：任意 TTS（可先由用户外部生成）+ `ffprobe`；不需要新 Python 依赖。
- **对本仓库适配性**：**5**。[planLongVideo](file:///workspace/explore-longvideo/js/story-plan.js#L55-L83) 已经接受 `shotSeconds` 参数，`storyboardBriefing`/`storyboardBudgetClause` 也会把秒数写进提示词（L86-L105），只是现在 `shotSeconds` 是全局单值；[video 节点默认 `seconds: 5`](file:///workspace/explore-longvideo/js/board-graph.js#L122-L135)，而 [createShotNodes](file:///workspace/explore-longvideo/js/director.js#L402-L480) 建节点时**没有把逐镜秒数写进 `v.p.seconds`**，这正是最小改动点。`parseShots`（L92-L109）目前只解析「镜头 N：文本」，不解析时长，需新增可选的秒数/台词分隔。
- **落地成本**：中（纯函数解析 + 拆镜时写 `v.p.seconds` + 规划摘要；不改服务端）。
- **风险局限**：TTS 语速会随文本/音色漂移，实测时长必须回写而不是估算；Studio 的 `seconds` 是否有最小/最大与帧对齐未知（`board-graph.js` L563-L566 只对 `mie` 的帧数做了 17 帧步进换算，不能套到 `video`）；逐镜重生成成本高，长片应先做「音频锁定」再批量出画面；若旁白一句话超过引擎单镜上限（如 10 秒），必须拆句而不是硬塞。
- **结论**：**采纳**。见 `research/proposals/音频先行与逐句配音.md`。

---

## L38 逐句 TTS + ffprobe 实测时长（segment-level timing，不依赖 token 时间戳）

- **名称/出处/年份**：Piper 模型时长字幕报告（loudness.ai，2026：按句切段合成、精确静音拼接，再用 duration 输出反推逐词时间）；VoxClone 管线（2026：每段一个音频文件，最后归一/拼接并校验总时长）；SegmentFault 中文实践（2026：批量 TTS 后生成 SRT，含分段合并与 FFmpeg 压制）；本机实测 E/F（2026-12-15：两条 1.0 s WAV 用 `adelay` 放到 0.5 s/3.0 s，`amix` 后精确 6.000 s；纯音频 ffprobe 可直接读 `duration/sample_rate/channels`）。
- **解决的问题**：大多数开源 TTS 不提供词级/句级时间戳；如果等「token 级时间戳」才能做字幕与镜头对齐，可选引擎会被砍掉一大半。反过来，只要**按句合成**，每句的时长就是天然的时间戳。
- **核心思路**：把旁白按「一镜一句」切分，逐句合成独立 WAV；用 `ffprobe` 读每句 `duration`；按「上一句结束 + 停顿」累加得到每句的 `start/end`，同时写入 SRT 与镜头时间线。词级高亮是可选增强，不是 MVP 前置条件。
- **依赖**：TTS + `ffprobe`（仓库已有）；无新依赖。
- **对本仓库适配性**：**5**。[MediaCLI.probe_video](file:///workspace/explore-longvideo/media_cli.py#L96-L126) 已经解析 format/streams，但 **L111-L113 在无视频流时直接抛「未检测到视频流」**，所以 TTS 的 WAV 不能复用它；`VideoInfo`（L20-L28）已有 `duration/has_audio/sample_rate/channels`，新增一个 `probe_audio` 或放宽 `probe_video` 即可。[stage_media](file:///workspace/explore-longvideo/media_workspace.py#L570-L600) 已支持 `wav/mp3/m4a/flac/ogg`（`MEDIA_TYPES` L27-L33），但会把外部音频复制进 `outputs/uploads/canvas_*`，TTS 产物更适合放独立 `outputs/audio/`。
- **落地成本**：低（一个 `probe_audio` + 一个时间线纯函数 + SRT 写入）。
- **风险局限**：逐句合成会丢失跨句韵律，句尾/句首需要 3–12 ms 淡入淡出与固定停顿，否则接缝可闻；每句一次进程/请求，120 句的长片要控制并发；TTS 返回的采样率可能不是 48 kHz，混音前必须 `aformat` 统一；`duration` 是容器时长，含编码器 priming，和听感长度有毫秒级差异。
- **结论**：**采纳**（作为音频链路的 MVP 主路径）。

---

## L39 Piper / piper1-gpl：本地 ONNX TTS（CPU 可跑）

- **名称/出处/年份**：Rhasspy Piper（MIT，原仓库 2025-10-06 归档）；OHF-Voice `piper1-gpl`（GPL-3.0，2026-12 仍活跃，包名迁移到 `piper_tts`）；piper-plus 第三方包页（2026：从 VITS duration predictor 取音素级 timing）；Piper 模型时长字幕报告（loudness.ai，2026）。
- **解决的问题**：需要一个不依赖云、不依赖 torch、能在单进程 Python 宿主旁边跑的中文/英文 TTS；同时希望能拿到音素/词级时间。
- **核心思路**：用 ONNX Runtime 跑 VITS 小模型，每个音色一个 20–100 MB 的 `.onnx`；按句合成，语速用 `length_scale`/`--length-scale` 调整；若需要音素时间，从 VITS duration predictor 的输出反推（piper-plus 的做法），而不是再引入强制对齐模型。
- **依赖**：`piper-tts`（Python 包）+ `onnxruntime` + espeak-ng 数据；音色模型需单独下载/随包分发；Windows wheel 与 `piper-phonemize` 可用性未验证。
- **对本仓库适配性**：**3**。[MediaCLI.exec_tool](file:///workspace/explore-longvideo/media_cli.py#L58-L74) 已经是可注入的外部进程封装，新增 `tts` 子进程与 ffmpeg 同构；但仓库定位是「单进程轻宿主」，引入 `onnxruntime`（数十 MB）与音色文件属于运行时膨胀；原 Piper 已归档，后继 `piper1-gpl` 是 **GPL-3.0**，若分发闭源安装包需法务确认；模型下载通常走 HuggingFace，与「用户明确避免 HuggingFace」冲突，只能由用户手动放置或改用非 HF 镜像。
- **落地成本**：中（适配器 + 音色管理 + 失败回退；不含模型体积）。
- **风险局限**：中文音色质量与覆盖不如 IndexTTS2/Edge；GPL 传染性；Windows 上 espeak-ng 数据与 `piper-phonemize` 的 wheel 需要实机确认；`length_scale` 只能整体缩放，不能精确到「必须 4.2 秒」。
- **结论**：**试验**（作为可选本地适配器；不把权重放进仓库，不作为默认引擎）。

---

## L40 Edge-TTS：在线免费 + WordBoundary 直出 SRT

- **名称/出处/年份**：`rany2/edge-tts` 官方仓库（2026：Microsoft Edge 在线 TTS，无需 Edge/API key，`--write-subtitles` 输出 SRT，支持 `--rate/--volume/--pitch`，不支持自定义 SSML）；Go 版 `SubMaker.Feed/GetSRT/MergeCues`（2026）；中文博客的 `WordBoundary` offset/duration 用法（2023）。
- **解决的问题**：零模型、零显存、中文音色自然，且直接给出词边界，可省掉逐句合成与对齐。
- **核心思路**：调用 Edge 在线语音服务，边收音频边收 `WordBoundary`/`SentenceBoundary` 事件；音频落 MP3，事件按句合并成 SRT；长文按标点切段，避免单次请求过长。
- **依赖**：网络 + Microsoft 服务；`edge-tts` pip 包很小；无本地模型。
- **对本仓库适配性**：**3**。接入成本最低：一个 `/prod/tts` 适配器即可，词边界可直接生成字幕；但它是**在线服务**，与「Windows 本地运行」的定位有张力——文本会离开本机，服务可能限流/变更，且用户明确要求「本地可跑」。仓库已有 17860/17870/8191/8192 外部服务先例，可作为**显式可选的在线适配器**，默认关闭并提示隐私。
- **落地成本**：低（一个适配器 + 开关 + 失败回退）。
- **风险局限**：ToS/可用性/隐私；不支持自定义 SSML，无法精确控制停顿与音色参数；长文需要自行切分；离线不可用。
- **结论**：**试验**（可选在线适配器；不进默认链路）。

---

## L41 IndexTTS2：token 数精确控时长的零样本 TTS

- **名称/出处/年份**：IndexTTS2 论文（arXiv:2506.21619，2025/2026）；官方项目页（0.75x/1.0x/1.25x 目标时长 demo）；第三方 `indextts2.org` 部署页（2026）。
- **解决的问题**：自回归 TTS 很难精确控制时长，而配音/口型/字幕需要「这句话必须占 4.2 秒」；IndexTTS2 把「生成 token 数」作为可控变量。
- **核心思路**：T2S 模块接受可选的 speech token 数，在指定 token 数下生成固定长度语义序列；不指定时按自然韵律自由生成；情感与音色通过 style/timbre prompt 解耦。
- **依赖**：PyTorch、数 GB 权重、GPU 推荐；权重在 HuggingFace/ModelScope。
- **对本仓库适配性**：**2**。能力最匹配「精确时长」，但与「单进程轻宿主、避免 HuggingFace、零/低重依赖」三条同时冲突；只能按 SeedVR2 的模式做成**外部 GPU 服务**（仓库已有 8192 外部服务先例），本轮不新建服务。
- **落地成本**：高（独立环境 + 权重 + 服务封装 + 显存排队）。
- **风险局限**：显存/延迟；权重许可与商用条款需核实；长句仍可能吞字/重复；token 数与秒数的换算依赖模型帧率，需标定。
- **结论**：**观望**（记录为「精确时长」的上限方案；若未来允许外部 GPU 服务再评估）。

---

## L42 引擎原生音频驱动 / 口型（Studio `audio_mode` + `audio_file`）

- **名称/出处/年份**：本仓库前端参数表（`audio_mode` 枚举 `generate/forced/custom_file/none`，[js/app.js](file:///workspace/explore-longvideo/js/app.js#L2848-L2852)）；`prepareMedia` 已把 `audio_file` 列入需要 `/tools/stage` 的键（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L1579-L1594)）；`studioAdapter.buildInput`（[js/engines.js](file:///workspace/explore-longvideo/js/engines.js#L302-L343)）。
- **解决的问题**：如果 Studio 的 video 任务本身支持「给一段音频，生成对口型/跟随音频的视频」，那就不需要后期 Wav2Lip/LatentSync，也不需要把画面导出再送外部模型。
- **核心思路**：把画布上的音频 file 节点映射为 `audio_file`，并按产品意图设 `audio_mode="custom_file"`；默认仍用 `generate`/`none`。先在实机抓 Studio schema 与一条成功任务，确认字段名、音频格式/时长限制、是否真的做口型。
- **依赖**：Studio 17860 的 schema 与任务样本；无新 Python 依赖。
- **对本仓库适配性**：**3**。参数与暂存键确实存在，但适配层**没有把音频引用写进 `audio_file`**：`buildInput` 只处理 `images` 与 `refs`，`refs` 里若混入音频会被塞进 `ref_items`（L325-L328），这是一处具体缺口；`isAllowedConnection` 对 video 目标放行音频（[js/board-graph.js](file:///workspace/explore-longvideo/js/board-graph.js#L248-L269)），所以 UI 上能连，但语义没接上。
- **落地成本**：低-中（前端映射 + 服务端无需改；真正成本在实机探测）。
- **风险局限**：schema/语义未知，可能只是「生成时附带音轨」而非口型；字段名随 Studio 版本漂移；音频驱动会锁死表演，和角色表/多参考可能互斥；失败时没有可信回退。
- **结论**：**试验**（先探测，不默认开启；探测结果回填 ARCH 与 L24）。

---

## L43 Wav2Lip：后期口型的低成本基线

- **名称/出处/年份**：MuseTalk 论文（arXiv:2410.10122，2024/2026）给出的对比：Wav2Lip 在 HDTF 的 FID 11.55，明显差于 MuseTalk 的 6.52；HighSync 论文（arXiv:2605.16918，2026）静音测试中 Wav2Lip 0.84、MuseTalk 0.68、LatentSync 0.81。
- **解决的问题**：已有成片、只想改嘴型时，重生成整镜太贵；Wav2Lip 类方法可以直接用音频替换嘴部。
- **核心思路**：检测人脸/嘴部区域，按音频 mel 生成 96×96 嘴部帧，再与原帧融合；流程简单、速度快，但只改嘴，不改表情/头部姿态。
- **依赖**：PyTorch、人脸检测器、预训练权重；需要独立环境或外部服务。
- **对本仓库适配性**：**1**。仓库没有 torch，也没有人脸检测；把 Wav2Lip 塞进单进程宿主会直接破坏「轻宿主」定位；且 96×96 的嘴部在 1080p 长片里会明显糊，侧脸/遮挡/牙齿场景不可用。
- **落地成本**：中（独立环境 + 逐镜裁脸/回贴 + 人工验收）。
- **风险局限**：画质与身份保持差；快速运动/遮挡/侧脸崩；只改嘴不改变表演；权重许可需逐个核实（不少镜像标注为仅研究用途）；逐镜处理 120 镜的耗时不可忽略。
- **结论**：**放弃**（不作为默认路线；仅作为「已有成片、只修一处嘴型」的最后兜底记录）。

---

## L44 LatentSync / MuseTalk：高质量后期口型

- **名称/出处/年份**：LatentSync 官方仓库（ByteDance，2024-12 首发，1.6 于 2025-06；推理最低显存 1.5=8 GB、1.6=18 GB）；LatentSync 论文（arXiv:2412.09262）；MuseTalk 论文（arXiv:2410.10122，实时 30 fps 级、256×256）；sync.so 与 AIFilms 的二手参数表（2026：1.5 8–10 GB、256×256、4090 约 12 fps、OpenRAIL++）。
- **解决的问题**：Wav2Lip 画质不够；LatentSync 用音频条件 latent diffusion + SyncNet 监督，MuseTalk 用时空采样做实时配音，目标是「看起来像原片在说这句话」。
- **核心思路**：逐镜检测人脸并裁剪到 256/512，按音频生成嘴部区域，再按仿射变换贴回原帧；LatentSync 额外用 TREPA 降闪烁，MuseTalk 用时空采样提速度。
- **依赖**：PyTorch + 8–18 GB 显存 + HuggingFace 权重 + InsightFace/人脸对齐；必须独立 GPU 服务。
- **对本仓库适配性**：**2**。能力上可以按 SeedVR2 的外部服务模式接（仓库已有 8192 外部服务与 `/seed/*` 代理先例），但本轮没有该服务，且单进程宿主不能内嵌；另外它只处理裁剪人脸，长片里的大远景/侧脸/遮挡镜头仍需逐镜判断是否适用。
- **落地成本**：高（GPU 服务 + 逐镜裁脸/回贴 + 质量验收 + 失败回退）。
- **风险局限**：显存与速度（1.6 的 512 模型 18 GB，长片 120 镜耗时很长）；裁剪边界与原始运动不一致会出现「脸在动、背景不跟」；静音段仍可能唇动（论文已指出泄漏问题）；OpenRAIL++ 等许可需法务确认；1080p 回贴后仍需超分/锐化。
- **结论**：**观望**（只有产品明确要「说话特写」时才值得立项；需人类决策 GPU 服务与授权）。

---

## L45 字幕：SRT/ASS 生成、软字幕与 libass 烧录

- **名称/出处/年份**：FFmpeg `subtitles`/`ass` 滤镜（libass；官方 filters 文档与 ffmpeg-cookbook 教程，2026）；Aegisub ASS Override Tags 官方文档（`\an`、`\pos`、`\fad` 等）；CapCut 官方帮助（自动字幕→导出 SRT，保留时间码）；本机实测 C/D（2026-12-15：中文 SRT 在 180p 上烧录成功、成片 6.000 s；`mov_text` 软字幕成功，流 2 为 subtitle）。
- **解决的问题**：长篇必须同时有「可编辑字幕」与「平台可播的成片」；当前 `render_planner` 只合成画面/音轨，没有任何字幕产物。
- **核心思路**：由逐句时间线生成 SRT（零依赖文本写入）；需要样式时生成 ASS；最终汇编二选一：①软字幕 `-c:s mov_text`（不重编码视频、可开关）；②硬字幕 `-vf subtitles=...`（libass 烧录，平台兼容最好但不可逆）。
- **依赖**：ffmpeg；硬字幕要求构建带 `--enable-libass`，并需要 CJK 字体；软字幕无额外依赖。
- **对本仓库适配性**：**5**。[_assemble](file:///workspace/explore-longvideo/render_planner.py#L481-L517) 已经是「最终一次重编码」的天然挂载点；`production_catalog`（[media_workspace.py](file:///workspace/explore-longvideo/media_workspace.py#L715-L729)）只列 `*.mp4`，字幕 sidecar 不会污染作品列表，但也意味着需要新的 `outputs/subtitles/` 与读取白名单；`/prod` seam（[server.py](file:///workspace/explore-longvideo/server.py#L454-L536)）加 GET/POST 路由即可。
- **落地成本**：低（SRT 写入 + 路由 + 可选烧录参数）。
- **风险局限**：Windows 发行版 ffmpeg 可能不带 libass；`force_style` 的字体名在中文 Windows 上要匹配「微软雅黑」等实际字体；路径含盘符/空格/中文时 `subtitles=` 的转义很容易错；硬字幕会二次编码并放大压缩瑕疵；软字幕在部分平台/播放器不显示。
- **结论**：**采纳**（sidecar SRT + 可选 `mov_text` 软字幕；硬字幕烧录列为**试验**，需实机确认 libass 与字体）。

---

## L46 旁白/BGM 混音与 ducking（sidechaincompress）

- **名称/出处/年份**：FFmpeg `sidechaincompress` 官方源码（`af_sidechaincompress.c`，两输入 main+sidechain）；ffmpeg-cookbook / SuperClonica 教程（2026：`asplit` 复制旁白作 key，`sidechaincompress=threshold=0.02:ratio=10:attack=20:release=400`，再 `amix normalize=0`）；本机实测 A/B（2026-12-15：BGM 在旁白段被压低 **10.26 dB**，空隙恢复；`loudnorm` 后补 `aresample=48000` 保持 6.000 s / 48 kHz）。
- **解决的问题**：旁白与 BGM 同时存在时，BGM 会盖住人声；手动关键帧在 10 分钟长片里不可维护。现有 `build_render_plan` 只处理每个片段自带的音轨或静音，没有「全片旁白 + BGM」这一层。
- **核心思路**：先把逐句旁白按时间线拼成一条与成片等长的 narration 轨；BGM 作为 main 输入，narration 作为 sidechain key，用 `sidechaincompress` 在说话时自动压低 BGM；再用 `amix normalize=0` 合并，最后可选 `loudnorm` 统一响度。
- **依赖**：ffmpeg 自带滤镜；无新依赖。
- **对本仓库适配性**：**4**。[_assemble](file:///workspace/explore-longvideo/render_planner.py#L481-L517) 的最终重编码可以增加 `-i narration -i bgm` 与 filter；但 `build_render_plan` 的音频链是「逐段 aformat/apad/atrim/concat」（L155-L170），不适合承载全片旁白；`/prod/render` 只接受 `{clips}`（[server.py](file:///workspace/explore-longvideo/server.py#L518-L519)），要加音频就得新路由或可选字段，且响应被前端 `Object.assign` 整体写回（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L3342-L3351)），多字段会污染节点。
- **落地成本**：中（时间线拼接 + 混音 filter + 响度策略 + 新路由/契约）。
- **风险局限**：`threshold` 是线性值不是 dB，参数不当会全程压或完全不压；`amix normalize=0` 有削波风险，需要 `volume`/`alimiter`；loudnorm 动态模式会改变听感，且实测会把采样率留到 96 kHz；BGM 版权；原片段自带的人声/音效会与旁白打架，需要「保留/压低/静音」三选一。
- **结论**：**采纳**（作为音频 MVP 的后处理；默认关闭，需显式参数与试听）。

---

## L47 强制对齐：aeneas / WhisperX（给已有音频补词级字幕）

- **名称/出处/年份**：aeneas 官方仓库（AGPLv3，1.7.3，2017：文本+音频→同步映射，纯强制对齐，不做 ASR）；WhisperX 论文（arXiv:2303.00747）与官方仓库（2026：VAD 预切 + Whisper 批处理 + wav2vec2 对齐，large-v2 <8 GB 显存、70x 实时、pyannote 说话人分离）。
- **解决的问题**：如果音频是外部配音/真人录制的，没有逐句时间戳；或者想给已有成片补词级字幕，就需要把已知文本对齐到音频。
- **核心思路**：aeneas 用 MFCC + DTW 把文本片段对齐到音频（轻、老、AGPL）；WhisperX 先 ASR 再 wav2vec2 强制对齐（准、重、需要 GPU/权重）。
- **依赖**：aeneas（Python/C + espeak，AGPL）；WhisperX（torch + faster-whisper + wav2vec2 + pyannote，权重多来自 HuggingFace）。
- **对本仓库适配性**：**2**。如果 L38 的「逐句合成」成立，绝大多数场景不需要强制对齐；aeneas 的 AGPL 与年久失修、WhisperX 的 torch/GPU/HF 依赖都与「轻宿主」冲突；只有「用户自带整段旁白 WAV」时才可能需要，且应作为外部可选工具。
- **落地成本**：中-高（独立环境 + 模型 + 语言/噪声调参）。
- **风险局限**：音乐/噪声/口音会让对齐漂移；aeneas 对中文支持有限；WhisperX 的说话人分离还需 pyannote 授权；对齐错误会直接体现在字幕上。
- **结论**：**观望**（不作为 MVP；若未来支持「整段外部旁白」再评估 aeneas/WhisperX 的外部调用）。

---

## L48 OpenTimelineIO：时间线的可交换数据模型

- **名称/出处/年份**：OpenTimelineIO（ASWF 官方项目，[文档](https://opentimelineio.readthedocs.io/en/latest/) 0.19 dev，2026-12 抓取；[架构文档](https://opentimelineio.readthedocs.io/en/latest/tutorials/architecture.html)；[GitHub](https://github.com/AcademySoftwareFoundation/OpenTimelineIO)）。
- **解决的问题**：长篇成片需要被外部精剪/调色/声音接手，或把「剪好的时间线」拿回本工具继续改；现在只有 mp4 成品和画布内部结构，没有任何可交换的剪辑描述。
- **核心思路**：用 `Timeline → tracks(Stack) → Track → Clip/Gap/Transition` 的层级描述剪辑；Clip 用 `media_reference` 指向素材、用 `source_range` 表示入出点；时间用 `RationalTime(value, rate)` 表示；序列化推荐 `otio_json`，其它格式经 adapter 转换且大多有损。
- **依赖**：无（`.otio` 是 JSON，可手写）。**关键成本事实**：core 包只带 `otio_json/otiod/otioz`；`cmx_3600`/`fcp_xml`/AAF 在 `OpenTimelineIO-Plugins`，`fcpx_xml` 是社区包（#214）。
- **对本仓库适配性**：**4**。`clipList`（[js/board-graph.js L432-L434](file:///workspace/explore-longvideo/js/board-graph.js#L432-L434)）已经是 `{id, start, end}` 的雏形，`build_render_plan` 已产出「每段 path/入出点/吸附后时长」（[render_planner.py L109-L178](file:///workspace/explore-longvideo/render_planner.py#L109-L178)），`RenderPlan.duration` 记录总长（L177）；缺的只是「轨道/片段层级 + 按帧的时间表示 + 序列化」。扣 1 分是因为没有官方 JS 运行时，导入侧只能自写。
- **落地成本**：低（新增一个纯函数导出器 + 前端下载；也可挂在 `/prod` 下加一个只写文件的 POST）。
- **风险局限**：只导出不导入会变成一次性功能；OTIO 没有「生成参数/节点 id」的语义位，只能塞 `metadata`；AI 片段没有源时码，外部 NLE 的重链（relink）可能失败；行号与字段名随 OTIO 版本漂移。
- **结论**：**采纳**（先做「导出 `.otio` 子集」，不做导入；与 L57 的清单一起交付）。

---

## L49 CMX 3600 EDL：老流程的最小公约数

- **名称/出处/年份**：CMX 3600 EDL（Adobe Premiere 官方帮助 [导出 EDL](https://helpx.adobe.com/premiere/desktop/render-and-export/export-files/export-a-project-as-an-edl-file.html)，2026-01 更新，2026-12 抓取；Autodesk Smoke DLEDL 结构文档；OTIO `cmx_3600` 社区 adapter）。
- **解决的问题**：调色/声音/老剪辑系统只认 EDL；它是跨系统交接的最低成本格式。
- **核心思路**：纯文本事件列表，每条 event 含卷号、源时码、记录时码与片段名；官方明说「最适合一条视频轨、两条立体声、无嵌套」的简单项目。
- **依赖**：无；但需要「卷号 + 时间码」约定。
- **对本仓库适配性**：**3**。`clipList` 的 `start/end` 是秒（board-graph L432-L434），需按 24 fps 帧化；AI 产物从 0 开始、没有卷号，只能约定 `reel = 项目缩写`、TC 从 `00:00:00:00` 起。`render_planner` 的 `FRAME_RATE=24`（L19）给了唯一时间基准。
- **落地成本**：低-中（格式化 + 帧化 + 中文名/32 字符名处理）。
- **风险局限**：不支持多轨/嵌套/转场细节；中文文件名易被截断；很多播放器/工具对「无源时码素材」的 EDL 会报错；EDL 不携带字幕与 take 信息。
- **结论**：**试验**（与 L48 同批实现，作为「老流程降级格式」；默认导出 OTIO，EDL 作为可选）。

---

## L50 FCPXML：Final Cut Pro 的交换格式

- **名称/出处/年份**：FCPXML（Apple 官方 [Describing Final Cut Pro Items in FCPXML](https://developer.apple.com/documentation/professional-video-applications/describing-final-cut-pro-items-in-fcpxml)，2026-12 抓取；[Final Cut Pro 用户指南·XML 传输](https://support.apple.com/guide/final-cut-pro/verdbd66ae/mac)）。
- **解决的问题**：FCP 用户希望把时间线拿回 Final Cut 继续剪、加字幕或做多版本。
- **核心思路**：`resources`（`format`/`asset`/`media-rep`）+ `project/sequence/spine` 里的 `asset-clip`（`ref`/`offset`/`start`/`duration`）；可挂 `marker`/`chapter-marker`/`keyword`/`rating` 与自定义 metadata。
- **依赖**：手写 XML（无 Python 依赖）；若要转格式可经 OTIO 的社区 `fcpx_xml` adapter（core 不含）。
- **对本仓库适配性**：**2**。属性语义多（`offset` 是时间线位置、`start` 是素材内位置）、版本 1.10/1.11 有差异、每条 clip 需要 `asset` 的 duration/format（要 probe 去重）；Apple 自己写明「FCPXML 不描述所有数据，不是原生工程的替代」。本环境没有 FCP，无法验证导入。
- **落地成本**：中-高。
- **风险局限**：字段错一个就整体导入失败（Apple 文档明确「不符合 DTD 会完全拒绝」）；中文/空格路径的 `file://` URL 未验证；收益只覆盖 FCP 用户。
- **结论**：**观望**（优先让用户走 OTIO → Resolve/FCP；只有出现明确 FCP 需求再做，且用 OTIO adapter 转换而不是手写）。

---

## L51 双环境（Timeline + Compositing）而不是混合画布

- **名称/出处/年份**：Foundry Nuke Studio 官方文档 [Nuke Studio Environments](https://learn.foundry.com/nuke/13.1/content/getting_started/using_interface/nuke_studio_environments.html) 与 [Create Comp](https://learn.foundry.com/nuke/13.1/content/timeline_environment/create_comp/create_comp.html)（13.1，2026-12 抓取）。
- **解决的问题**：节点画布擅长「编排与生成」，时间线擅长「修剪与顺序」；把两者硬塞进一个视图，会同时牺牲两者的操作效率。
- **核心思路**：保留两个环境：Timeline 组（时间线/表格/查看器）与 Compositing 组（节点图/属性/工具栏），用 **linked group** 联动；Curve Editor、Dope Sheet、Properties 等做成共享面板；从时间线可对某个 shot「创建 comp」并同会话打开节点图。
- **依赖**：无。
- **对本仓库适配性**：**4**。`cut` 节点已经是一个「迷你时间线」（[js/app.js L876-L889](file:///workspace/explore-longvideo/js/app.js#L876-L889)：按时长分配宽度的 timeline 条 + 入出点输入 + 移动/删除），画布上的 `video` 节点就是「comp」；侧栏 `show()`（[js/app.js L433-L440](file:///workspace/explore-longvideo/js/app.js#L433-L440)）已能承载新视图。缺的是「时间线视图 + 共享选择/播放头」。
- **落地成本**：中（纯前端；不做拖拽剪辑，先做只读+跳转）。
- **风险局限**：双视图状态不同步会让人迷失；`app.js` 已 4006 行，继续加视图要先把时间线逻辑拆成独立模块；移动端/小屏体验更差。
- **结论**：**采纳**（MVP：只读时间线视图 + 点击定位镜头 + 显示场号/take；拖拽与多轨不做）。

---

## L52 Take / 版本栈：重跑不覆盖上一版

- **名称/出处/年份**：DaVinci Resolve **Take Selector**（MixingLight 教程，访问于 2026-12；与 Resolve 17 官方手册镜像交叉，原 PDF 未逐页核对）；Autodesk Flow Production Tracking 的 **Version + Status** 与 Review 的 Hold/Ghost/Compare（[官方帮助](https://help.autodesk.com/cloudhelp/ENU/SG-Tutorials/files/SG_Tutorials_tu_tracking_statuses_html.html)、[官方博客 2026-06](https://blogs.autodesk.com/media-and-entertainment/2026/06/29/new-review-and-collaboration-tools-in-flow-production-tracking/)）。
- **解决的问题**：现在重跑一镜会**覆盖**上一版。任务完成时 `poll` 直接写 `n.url`/`n.path` 并 `store.undoStack.clear()`（[js/app.js L1694-L1704](file:///workspace/explore-longvideo/js/app.js#L1694-L1704)），旧产物只剩 Studio 历史面板；而「复原为新画布」是**新建一块画布**（[js/app.js L3085-L3114](file:///workspace/explore-longvideo/js/app.js#L3085-L3114)），不是原节点的第 N 个 take。
- **核心思路**：节点上保留 `takes: [{path, url, at, seed, verdict, time}]` 与 `take: index`；重跑只 append；剪辑台引用「节点 + take」而不是裸 path；审片 verdict 挂在 take 上。
- **依赖**：无。
- **对本仓库适配性**：**5**。纯前端字段；`renderCut` 取片段时从 `get(id).path` 改为 `takes[take].path` 即可（[js/app.js L3342-L3351](file:///workspace/explore-longvideo/js/app.js#L3342-L3351)）；`clipList`（board-graph L432-L434）已经支持 `trims[id]` 这种附加字段，可同样加 `take[id]`。
- **落地成本**：低。
- **风险局限**：画布 JSON 变大（只存 path/url，不存媒体，可接受）；磁盘旧产物需清理策略；`Object.assign(n, result)` 的写回路径要防止把 `takes` 覆盖；`completed` 语义要区分「该节点有产物」与「当前 take 有产物」。
- **结论**：**采纳**（take 栈 + 剪辑台按 take 引用；不做跨工程版本库）。

---

## L53 幕/场分组与场景浏览器

- **名称/出处/年份**：分场表/场记单规范（清华社教材 PDF 场记单表样；影视工业网场记单条目；CCEA 录音部门交互规范：场镜次 + OK 条）；Apple FCPXML 的 `keyword-collection`/`smart-collection`；Flow Production Tracking 的 Version↔Shot 关联。
- **解决的问题**：长篇 120 镜在画布上是扁平的一列，无法「只看第 3 场」「把第 2 幕整体重跑」「按场交付」。
- **核心思路**：以**场号**为主键分组（场号已在镜头文本与场景卡里），侧栏场景浏览器树形展示「幕 → 场 → 镜 → take 状态」；支持按场筛选、批量勾选、只渲染该场。
- **依赖**：无。
- **对本仓库适配性**：**4**。`storyNode.shots` 是扁平 id 数组（[js/director.js L426、L469](file:///workspace/explore-longvideo/js/director.js#L426)），但每镜已经写了 `s.sceneId`（[L458](file:///workspace/explore-longvideo/js/director.js#L458)），`parseScenes`/`detectSceneId`/`findScene` 已就绪（[js/consistency.js L126-L156、L199-L229](file:///workspace/explore-longvideo/js/consistency.js#L126-L156)）。缺的只是聚合与 UI。
- **落地成本**：低-中。
- **风险局限**：场号识别依赖文本显式写场号，漏写会落到「未分场」；中文剧本场号格式不统一（`场1`/`1-1`/`第一场`）；幕信息目前只在大纲 `parseBeats` 里有，镜头层没有 `act` 字段。
- **结论**：**采纳**（先做「场」一级分组 + 筛选；「幕」作为可选聚合，缺 `act` 时按大纲推断或留空）。

---

## L54 字幕/配音编辑台：波形打轴

- **名称/出处/年份**：Aegisub 官方文档 [Working with Audio](https://aegisub.org/docs/latest/audio/) 与 [Commands](https://aegisub.org/docs/latest/commands/)；Subtitle Edit 官方 [Audio Visualizer](https://subtitleedit.github.io/subtitleedit/features/audio-visualizer.html) 与作者站 FAQ（`Beautify time codes` 按帧取整、吸附镜头切换）。
- **解决的问题**：round-4 已能生成逐句音频与 SRT，但没有任何「听一遍、改一句、挪 0.2 秒」的界面；改字幕只能改 JSON 再重跑合成。
- **核心思路**：编辑台 = cue 表格（起止/说话人/文本）+ 逐句试听 + 只读波形（WebAudio `decodeAudioData` + canvas）+ 键盘提交语义（Aegisub 的 `audio/commit` 模型：改动未提交前不落盘）；拖动边缘打轴作为第二阶段。
- **依赖**：浏览器 WebAudio/Canvas；无新依赖。
- **对本仓库适配性**：**4**。`POST /prod/subtitle`（[server.py L580-L583](file:///workspace/explore-longvideo/server.py#L580-L583)）与 `GET /prod/audio/<name>`（[L548-L556](file:///workspace/explore-longvideo/server.py#L548-L556)）已就绪，`resolve_audio_file` 有名字白名单（[media_workspace.py L720-L725](file:///workspace/explore-longvideo/media_workspace.py#L720-L725)）；缺前端 cue 表、试听与波形。
- **落地成本**：中。
- **风险局限**：10 分钟音频解码到内存约 100+ MB（Aegisub 给的同口径公式：25 min/48k ≈ 137 MB），需降采样或分段解码；波形与 24 fps 吸附要对齐（`snap_duration`，render_planner L54-L58）；中文换行与行宽规则要重做（Netflix 规则不适用）。
- **结论**：**采纳**（MVP：表格 + 试听 + 只读波形 + SRT 导出；拖动打轴列**试验**）。

---

## L55 逐段缓存重渲：改一镜只重渲一段

- **名称/出处/年份**：Adobe Premiere 官方 [Smart Rendering](https://helpx.adobe.com/premiere-pro/using/smart-rendering.html)（源与导出编码/尺寸/帧率/码率一致才跳过重压）与 [Render sequence sections](https://helpx.adobe.com/premiere/desktop/render-and-export/render-sequences-for-playback/render-a-section-of-a-sequence.html)（按 In/Out 只渲红条段）；Frame.io 工作流指南（用预览文件导出≈拷贝）。
- **解决的问题**：改一个镜的入点就会让全部中间片失效。`_session_dir` 的 key 是对**整份 clips** 做 sha1（[render_planner.py L303-L321](file:///workspace/explore-longvideo/render_planner.py#L303-L321)），且成功后 `rmtree`（[L215](file:///workspace/explore-longvideo/render_planner.py#L215)），所以「只改第 7 镜」也要整片重渲。
- **核心思路**：把缓存键从「整份 clips」下沉到「单段 (path,start,end,编码参数)」，manifest 逐段记录；汇编仍按顺序 concat；<32 段的单批路径也能复用。
- **依赖**：无。
- **对本仓库适配性**：**4**。`_render_batches` 已有「done + 文件存在 + probe 签名」三重命中（[L418-L424](file:///workspace/explore-longvideo/render_planner.py#L418-L424)），只是键粒度太粗；`manifest.json` 已记录 `clips`/`batches`（[L405-L412](file:///workspace/explore-longvideo/render_planner.py#L405-L412)）。
- **落地成本**：中（改 key 结构 + 清理策略 + 测试覆盖续跑与失效）。
- **风险局限**：缓存目录长期占盘（需要上限/LRU）；片段被替换但路径与大小不变时会误命中（需 mtime 或内容哈希）；与 round-3 的「成功即清空会话目录」语义冲突，需要新的清理时机。
- **结论**：**试验**（先在 >32 段路径上做「按段键」小样，验证命中率与磁盘增长，再决定是否替换现有批级 manifest）。

---

## L56 工程文件（JSON 导出/导入）与 JSON Patch 差异

- **名称/出处/年份**：IETF RFC 6902 [JSON Patch](https://www.rfc-editor.org/rfc/rfc6902)（2013，六操作 + JSON Pointer）；本仓库现状（`localStorage.telaBoards`）。
- **解决的问题**：画布只存在浏览器 `localStorage`（[js/app.js L145](file:///workspace/explore-longvideo/js/app.js#L145) 读取、[L161-L165](file:///workspace/explore-longvideo/js/app.js#L161-L165) 写入），换机器/清缓存即全丢；撤销只有 40 份**全量快照**（[js/board-graph.js L649-L672](file:///workspace/explore-longvideo/js/board-graph.js#L649-L672)），无法「回到昨天」。
- **核心思路**：先把 `store.db` 导出为带版本号的 `project.json`（节点、`trims`、`takes`、场号、参考备注），导入时校验版本并全量 `esc`；差异/补丁（RFC 6902）作为后续可选优化，不引第三方库。
- **依赖**：无（导出/导入）；patch 需要自写或引库（不引）。
- **对本仓库适配性**：**4**（导出/导入）/ **2**（patch）。`BoardStore` 的 `db` 已是纯 JSON（board-graph L674-L730），`persistBoard` 已经在 `JSON.stringify`，导出成本极低。
- **落地成本**：低（导出/导入）/ 中（patch + 冲突合并）。
- **风险局限**：工程文件里是绝对路径，换机器会失效（需要「缺失素材」提示而不是静默）；`localStorage` 容量上限；导入是新的攻击面（节点文本会进 DOM，必须全量转义）；patch 对单人本地编辑收益有限。
- **结论**：**采纳**（只做「工程 JSON 导出/导入 + 版本号 + 缺失素材清单」；JSON Patch **观望**）。

---

## L57 剪辑交接（Turnover / conform 回套）

- **名称/出处/年份**：影视工业网《剪辑组与其他组的交接》（中文行业实践）；B 站 FCPX-达芬奇-XML 回批教程；《滇梦》4K 后期流程（XML 回套）；Adobe EDL 官方帮助（卷号/时码要求）。
- **解决的问题**：把片子交给调色/声音/特效时，「交接包里必须有什么」决定了交换格式里必须写哪些字段。
- **核心思路**：turnover = 时间线 + 素材清单 + 参考片 + 说明；回套（conform）依赖稳定 ID 与源时码，代理素材必须有「代理→原始」的映射。
- **依赖**：无。
- **对本仓库适配性**：**3**。我们没有源时码、没有卷号、没有多轨；能交的只有「片段路径 + 入出点 + 场号 + take + 生成参数」。`production_catalog`（[media_workspace.py L775-L794](file:///workspace/explore-longvideo/media_workspace.py#L775-L794)）只列两个目录的一层 mp4，正好可以作为「素材清单」的来源，但没有时长/场号。
- **落地成本**：低（导出 OTIO 时附一份 `manifest.csv`）。
- **风险局限**：外部部门无法理解「AI 生成的 5 秒素材」的命名与版本；没有源时码的回套可能直接失败；CSV 的字符集与 Excel 中文兼容问题。
- **结论**：**试验**（导出时附 `manifest.csv`：场号/镜号/take/路径/时长/入出点；不做 ALE 正式规范）。

---

## L58 审片触发的选择性重生成（selective regeneration）

- **名称/出处/年份**：CoAgent 论文（arXiv:2512.22536，2025-12，plan→synthesize→verify→edit 闭环，verifier 低于阈值才重生成）；火山引擎「剧创·重制工坊」官方文档（按镜切分、逐段重制，2026）。
- **解决的问题**：全片重跑太贵，但「哪一镜该重跑」现在完全靠人点单镜按钮（[js/director.js L802-L812](file:///workspace/explore-longvideo/js/director.js#L802-L812)）。
- **核心思路**：审片 verdict 不通过 → 只对该镜 append 一个新 take 并保留旧 take；设次数上限与人工确认闸门；由人决定是否把时间线切到新 take。
- **依赖**：现有多模态审片（[js/director.js L1002-L1017](file:///workspace/explore-longvideo/js/director.js#L1002-L1017)）；无新依赖（VLM 走 `/prod/ai`）。
- **对本仓库适配性**：**3**。审片已返回 `status`（通过/返工/复用/待审）与 `reason`，但没有 take 概念（依赖 L52），也没有「重跑预算」。
- **落地成本**：低-中（在 batch 的 review 分支里加「失败 → 标红 + 追加 take」）。
- **风险局限**：VLM 判断不稳定会反复重跑烧时间/额度；需要次数上限、冷却与人工闸门；「返工」原因要回写进提示词才有意义。
- **结论**：**试验**（先做「失败标红 + 一键重跑该镜并保留旧 take + 最多 N 次」，不做全自动闭环）。

---

## L59 消费级草稿格式（剪映 `draft_content.json`）

- **名称/出处/年份**：剪映草稿逆向分析（个人博客、掘金、头条，访问于 2026-12）；**无官方文档**。
- **解决的问题**：用户可能想在本工具排好后拿到剪映里加花字/音乐/贴纸。
- **核心思路**：`materials` + `tracks[].segments[]`，毫秒时间基准，`material_id` 关联素材；字幕在 `materials.texts`。
- **依赖**：无，但格式无版本承诺。
- **对本仓库适配性**：**2**。字段必填项未知、版本一变就废；三篇来源都指向「没有官方文档」（#196–#198）；与「不编造未验证契约」直接冲突。
- **落地成本**：中（逆向 + 回归 + 版本跟踪）。
- **风险局限**：随时失效；法律/ToS 灰区；用户版本不一致时静默失败。
- **结论**：**观望**（不碰私有格式；有需求就让用户走 OTIO/FCPXML）。

---

## L60 时间基准：帧整数 / 毫秒 / 有理数

- **名称/出处/年份**：OTIO `RationalTime(value, rate)` 与 `TimeRange`（[官方架构文档](https://opentimelineio.readthedocs.io/en/latest/tutorials/architecture.html)）；FCPXML 用 `1000/30000s` 这类有理数（Apple 官方示例）；剪映用毫秒（逆向 #196–#198）；本仓库现状（秒 float + 24 fps 吸附）。
- **解决的问题**：现在同一段时间有三套基准：时间线是 float 秒（`clipList` 的 `start/end`、`n.trims`），渲染侧固定 `fps=24` 并 `snap_duration`，字幕侧是毫秒（`_prod_subtitle` 的 SRT 时间码）。长片里浮点累积与三处取整会漂。
- **核心思路**：约定「时间线内部以**帧整数 @ 项目帧率**为主，秒是派生值」；只在导入导出边界换算（OTIO `RationalTime`、EDL 时码、SRT 毫秒）。
- **依赖**：无。
- **对本仓库适配性**：**5**。`snap_duration`（[render_planner.py L54-L58](file:///workspace/explore-longvideo/render_planner.py#L54-L58)）已经是同一思想；`clipList` 只是导出时换算，不必改现有字段与既有测试；`FRAME_RATE=24`（render_planner L19）是唯一基准。
- **落地成本**：低（先写约定 + 导出器统一换算，不改现有数据结构）。
- **风险局限**：与现有 float 字段并存期容易双写不一致；固定 24 fps 会限制 25/30 fps 项目（需要后续把帧率提到项目级）。
- **结论**：**采纳**（写进 ARCH 的「时间线数据模型」约定与导出器；暂不改 `clipList`/`trims` 字段）。

---

## L61 多人实时协同 / 完整多轨 NLE

- **名称/出处/年份**：本轮检索未找到与「本地单机 AI 画布」相关的一手协同编辑规范；CRDT/OT 属通用技术，与产品定位冲突。
- **解决的问题**：若要做「团队同时剪一条时间线」，需要协同数据模型与冲突合并。
- **核心思路**：CRDT/OT + presence + 服务端权威副本。
- **依赖**：服务端会话、鉴权、冲突合并、快照存储；仓库目前都没有（画布只在 `localStorage`，宿主无账号体系）。
- **对本仓库适配性**：**1**。单进程本地宿主 + 浏览器存储 + 「不引重依赖」三条同时冲突；引入后会吃掉本轮所有编辑功能的预算。
- **落地成本**：高。
- **风险局限**：范围膨胀、离线/在线双份真值、冲突导致的素材错位；与「Windows 本地运行」的隐私定位冲突。
- **结论**：**放弃**（明确不做；多人需求用「工程 JSON + 版本快照 + 交接清单」替代）。

---

## L62 码率/bpp 预算模型：在只知道 clips 时估体积

- **名称/出处/年份**：IETF 草案 [Video Codec Testing and Quality Measurement](https://datatracker.ietf.org/doc/html/draft-daede-netvc-testing-01)（Daede & Moffitt，2015，§4）；Covell 等 [Optimizing Transcoder Quality Targets Using a Neural Network with an Embedded Bitrate Model](https://www.mangolassi.org/covell/pubs/CovellALK_EI2016.pdf)（EI 2016，式 1）；FFmpeg 官方 [Encode/H.264](https://trac.ffmpeg.org/wiki/Encode/H.264)（CRF 指数律）。
- **解决的问题**：`_ensure_disk` 用「段数 × 8 s × 1 MB/s × 2.5」猜体积（[render_planner.py L233-L244](file:///workspace/explore-longvideo/render_planner.py#L233-L244)），与实测差 8–25 倍且对高细节素材会**低估**；前端也看不到任何预估。
- **核心思路**：`bitrate = bpp × w × h × fps`，`size = bitrate × duration`；bpp 由「CRF + preset + 内容分档」查表，`CRF +6 ≈ 体积减半`；更细可用 `log R = log K − a·c + b·log t + d·log h` 拟合。**只靠 clips 的时长/段数/分辨率能估到 2–3 倍以内，估准必须再加一个内容分档（源片 bpp 或 probe 码率）**。
- **依赖**：无（纯算术）；若要内容分档，用已有 `probe_video` 的码率/时长（[media_cli.py L104-L134](file:///workspace/explore-longvideo/media_cli.py#L104-L134)）。
- **对本仓库适配性**：**5**。本机实测给出可直接落表的常数：AI 风格 1080p24、x264 veryfast 的 bpp 分别约 **0.019（crf23）/ 0.042（crf18）/ 0.057（crf16 中间片）**；720p/480p 的 bpp 与 1080p 同量级（0.019/0.024），2160p 为 0.016，说明 bpp 近似与分辨率无关，公式可外推。高噪点素材 1080p crf16 实测 bpp **1.47**，这就是「必须分档」的证据。
- **落地成本**：低（一个纯函数 `estimate_budget(clips, resolution, crf, preset, content_class)` + 一处 `/prod/render` 预检；不改契约）。
- **风险局限**：bpp 是内容相关先验，不是引擎保证；实测只覆盖 `testsrc2` 两档内容，真实 AI 片段的 bpp 需 Windows 实机采样；CRF 指数律在 crf18 以下偏差变大（实测 2.27× 而非 2^(5/6)=1.78×）。
- **结论**：**采纳**（先做「表 + 预检接口」，不做 VMAF/两遍分析；实现见 `proposals/成本预算与预检估算.md`）。

---

## L63 preset 的时间/体积曲线：veryfast 是不是对的默认

- **名称/出处/年份**：FFmpeg 官方 [Encode/H.264](https://trac.ffmpeg.org/wiki/Encode/H.264)；NVIDIA Jetson 官方 [Software Encode](https://docs.nvidia.com/jetson/archives/r36.4/DeveloperGuide/SD/Multimedia/SoftwareEncodeInOrinNano.html) 的 x264 preset FPS 表；The Post Flow [Encoder Presets Explained](https://thepostflow.com/filmmaker-resources/encoder-preset-explainer/)（二手，引 FFmpeg 归一化数据）。
- **解决的问题**：`ENCODE_ARGS` 固定 `veryfast + 4 threads`（[render_planner.py L30-L41](file:///workspace/explore-longvideo/render_planner.py#L30-L41)），但没有任何依据说明它对「10 分钟长片」是时间优先还是体积优先。
- **核心思路**：preset 主要换时间，同 CRF 下体积差异中等：ultrafast 体积可翻 3–4 倍，medium/slow 相对 veryfast 只再省 3–8%，时间却涨 1.9–2.4×。
- **依赖**：无。
- **对本仓库适配性**：**5**。本机实测（1080p、10 s）：veryfast 1.96 s/1.16 MB；medium 3.70 s/1.28 MB（**更慢且更大**）；slow 4.74 s/1.23 MB；ultrafast 1.14 s/**4.57 MB**。也就是说当前 `veryfast` 在这类内容上已经接近「时间-体积」拐点，无需改默认；真正该动的是**终片档位可选**（体积优先时才上 medium/slow）。
- **落地成本**：极低（把 preset 变成预算表的一个维度 + 参数校验，不改默认值）。
- **风险局限**：不同 CPU/内容的最优拐点会漂；medium 在本机比 veryfast 更大是内容相关（低复杂度素材），不能当成普遍结论。
- **结论**：**采纳**（保留 veryfast 默认；只在「预算估算」与「终片质量档」两处暴露 preset，不新增 UI 控件）。

---

## L64 汇编重编码是「重渲成本」的硬下限

- **名称/出处/年份**：本仓库 round-3 实现（[render_planner.py L481-L513](file:///workspace/explore-longvideo/render_planner.py#L481-L513)）；FFmpeg 官方 ticket [#6076](https://trac.ffmpeg.org/ticket/6076)（`-safe 0` 与绝对路径）；AAC priming 说明（[ffmpeg-micro](https://www.ffmpeg-micro.com/blog/ffmpeg-concat-audio-gap-isn-t-your-cut-it-s-aac-priming)，引 Apple TN2258：每段约 2112 采样 ≈ 44 ms）。
- **解决的问题**：L55 设想「改一镜只重渲一段」，但 `_assemble` 每次都对**整条时间线重编码**，所以即使段级缓存命中，一次改动仍要付整片编码时间。
- **核心思路**：把「批编码」和「汇编」拆开计价：段级缓存只能消掉前者；要消掉后者必须改成 `-c copy` 直拼（Smart Rendering 思路），代价是接缝音频外溢与保持中间片体积。
- **依赖**：无。
- **对本仓库适配性**：**5**。本机实测（80 s、3 段中间片）：重编码汇编 **12.78 s**，`-c copy` **0.33 s**（38×），但 `-c copy` 成片 28.9 MB（中间片体积，是终片 10.4 MB 的 2.8×）且音频比视频长 **21 ms**；重编码成片 10.4 MB、音频长 27 ms。折算 10 分钟：汇编重编码约 **1.6 min**，`-c copy` 约 **2.5 s**。
- **落地成本**：低（先只做「预算里显式计入汇编」；直拼作为可选档，需 `-c copy` 接缝验收）。
- **风险局限**：`-c copy` 要求所有段参数严格一致（编码/尺寸/帧率/时基/音频布局），否则静默错位（#261）；AAC priming 会导致每接缝 20–80 ms 静音/咔哒；中间片体积约为终片 2.5–3×。
- **结论**：**采纳**（预算必须含汇编；「直拼档」列入 `proposals/段缓存与缓存配额.md` 的试验分支，不默认开）。

---

## L65 复杂度自适应码率（per-title / 凸包）

- **名称/出处/年份**：Netflix per-title encoding（论文侧：[Bitrate Ladder Construction using Visual Information Fidelity](https://arxiv.org/pdf/2312.07780v1)，2023；[NILO, MMSys 2026](https://dl.acm.org/doi/10.1145/3793853.3795763)）；Bitmovin 科普（二手）。
- **解决的问题**：同一 CRF 下，不同镜头的码率能差一个数量级（本机实测 3.1 Mbps vs 72.9 Mbps），固定 bpp 会同时造成「简单镜头浪费、复杂镜头不够」。
- **核心思路**：对每条片（或每批）做复杂度分析，选「码率-分辨率」凸包上的点；工程上等价于「按源片码率/纹理复杂度分 2–3 档，每档一个 bpp」。
- **依赖**：完整方案要 VMAF/CRF 扫描与多次编码；轻量版只要 `probe` 源片码率。
- **对本仓库适配性**：**3**。本仓库是**本地单机、一次性终渲**，没有 CDN 带宽收益，per-title 的收益只剩「别把简单镜头渲得过大」；而源片已经由 Studio/SeedVR2 生成，重编码自由度低（`build_render_plan` 固定 24 fps/统一画幅，[render_planner.py L149-L178](file:///workspace/explore-longvideo/render_planner.py#L149-L178)）。
- **落地成本**：轻量版低（按 `probe` 码率分档）；完整版高（多遍编码 + VMAF，现场没有 VMAF 依赖）。
- **风险局限**：多遍编码会让「10 分钟片 5 分钟渲完」变成 15 分钟以上；VMAF 需要额外二进制/模型；对 AI 素材的复杂度分布未采样。
- **结论**：**试验**（只做「源片 bpp 分 3 档 → 预算表选行」，不做凸包搜索、不引 VMAF）。

---

## L66 成本感知缓存淘汰：GreedyDual-Size 而不是纯 LRU

- **名称/出处/年份**：Cao & Irani, *Cost-Aware WWW Proxy Caching Algorithms*（USITS'97，[论文原文](https://www.usenix.org/publications/library/proceedings/usits97/full_papers/cao/cao.pdf)），GreedyDual-Size。
- **解决的问题**：段缓存的条目「大小差很多、重算成本也差很多」（一个 5 s 1080p 段约 1.8 MB，一个 4K 超分段可能 10 MB+），纯 LRU 会为了一个小而便宜的段淘汰一个大而昂贵的段。
- **核心思路**：每条目维护 `H(p) = L + c(p)/s(p)`（c=重算成本，s=体积），淘汰 H 最小者；对任意大小/成本序列在线 k-competitive。
- **依赖**：无。
- **对本仓库适配性**：**5**。`_render_batches` 已有「done + 文件存在 + probe 签名」三重命中（[render_planner.py L418-L424](file:///workspace/explore-longvideo/render_planner.py#L418-L424)），manifest 已记录每段 `duration`（L470-L476）；把 `c(p)` 取「该段渲染耗时估计（时长 × 分辨率系数）」、`s(p)` 取文件大小即可，不需要新数据结构。
- **落地成本**：低-中（一个淘汰函数 + manifest 加 `bytes`/`last_used` 两个字段）。
- **风险局限**：GDSF 的在线最优性是理论界，实际命中率还要看编辑局部性；本仓库编辑模式是「反复改同一镜」，局部性极强，LRU 可能已够用——需要先测命中率再决定是否换。
- **结论**：**采纳**（淘汰策略按 GDSF 记账，但**先以 LRU 行为验证**：v1 只加 `bytes/last_used` 与字节配额，v2 再按 c/s 排序）。

---

## L67 缓存配额与自动清理：抄 After Effects / Premiere 的默认值

- **名称/出处/年份**：Adobe After Effects 官方 [Memory and storage](https://helpx.adobe.com/at/after-effects/using/memory-storage1.html)（磁盘缓存默认 **磁盘总量 10%、上限 100 GB**，并要求至少留 10 GB）；Premiere 官方 [自动管理媒体缓存](https://helpx.adobe.com/cn/premiere/desktop/troubleshooting/media-issues/automatically-manage-your-media-cache-files.html)（按「早于 90 天」或「超过指定大小」删除**最旧**）。
- **解决的问题**：L55 提过「缓存目录长期占盘」，round-5 待决策里给了「128 GB 的 5%？」「固定 8 GB」两个候选，但没有依据；现有代码是「成功后 `rmtree`」（[render_planner.py L215](file:///workspace/explore-longvideo/render_planner.py#L215)），等于零缓存。
- **核心思路**：配额 = `min(磁盘总量 × 10%, 上限)`，并强制保留绝对余量（10 GB 或 10%）；超限时按最旧/最便宜淘汰，而不是等用户手动清。
- **依赖**：无（`shutil.disk_usage` 已在 [system_probe.py L52-L53](file:///workspace/explore-longvideo/system_probe.py#L52-L53)）。
- **对本仓库适配性**：**5**。本机实测中间片 0.356 MB/s（1080p）→ 10 分钟片约 **214 MB/会话**；128 GB 盘的 10% = 12.8 GB 可放约 **60 个会话**，比 round-5 猜的「8 GB」更合理，也不会挤爆系统盘。清理时机可复用现有 `finally`（L512-L513），只在成功时按配额裁剪而不是全删。
- **落地成本**：低（一个 `trim_cache(max_bytes)` + 配额常量）。
- **风险局限**：用户可能在「同一片反复调」时期望缓存不删；10% 对 64 GB 小盘只有 6.4 GB；上限与 Tela 实际盘符无关（可能装在 D 盘而系统盘是 C）。
- **结论**：**采纳**（默认 `min(盘 × 10%, 32 GB)` + 保底 10 GB 空闲；比 AE 的 100 GB 上限更低，因为单机宿主还要留给生成素材）。

---

## L68 磁盘水位与预检：两级阈值

- **名称/出处/年份**：Kubernetes 官方 [Node-pressure Eviction](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/)（`nodefs.available<10%` 硬阈值、`imagefs.available<15%`）；华为云 DWS [磁盘使用率告警](https://support.huaweicloud.com/trouble-dws/dws_09_0031.html)（70% 重要 / 75% 紧急）；行业博客 75–80%/90% 二级告警。
- **解决的问题**：现在只有渲染前一次性闸门（`MIN_FREE_BYTES = 1 GB`，[render_planner.py L18](file:///workspace/explore-longvideo/render_planner.py#L18)、L233-L244），没有「快满了」的软提醒，也没有把「预估需要」与「剩余」一起显示。
- **核心思路**：两级水位：软阈值（剩余 < max(10 GB, 10%) 或预估不足）在 UI 提示并可继续；硬阈值（剩余 < 预估所需）拒绝并给出 GB 数；预检用 L62 的估算而不是固定 1 GB。
- **依赖**：`probe.free_bytes` 已有（[system_probe.py L52-L53](file:///workspace/explore-longvideo/system_probe.py#L52-L53)，`RenderPlanner` 注入于 [server.py L167-L169](file:///workspace/explore-longvideo/server.py#L167-L169)）。
- **对本仓库适配性**：**5**。前端已经显示「磁盘剩余 X GB」（[js/app.js L2706](file:///workspace/explore-longvideo/js/app.js#L2706)），但只是展示；`/metrics` 与 `/prod/capabilities` 都已有位置放预检结果（[server.py L526-L529](file:///workspace/explore-longvideo/server.py#L526-L529)）。
- **落地成本**：低（一个预检函数 + 一个只读字段）。
- **风险局限**：磁盘可用量在 Windows 上受回收站/杀软/索引器影响；预检与真正渲染之间可能被其它任务吃掉空间（需要渲染前再复核）。
- **结论**：**采纳**（软阈值只提示；硬阈值才拒绝，保持现有 400 语义）。

---

## L69 预览代理 / 终渲回原片

- **名称/出处/年份**：Blackmagic 官方 [DaVinci Resolve 17 New Features Guide](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_17_New_Features_Guide.pdf)（Deliver 默认回原片，勾选 Use proxy media 才用代理）；Adobe 官方 [Create proxies](https://helpx.adobe.com/premiere/desktop/organize-media/ingest-proxy-workflow/create-proxies.html)。
- **解决的问题**：10 分钟 1080p 成片在浏览器里逐段预览很重；现在只有一个「单段预览」播放器（[js/app.js L3540-L3558](file:///workspace/explore-longvideo/js/app.js#L3540-L3558)），没有「先看低清全片，再决定终渲」的路径。
- **核心思路**：预览用低分辨率/低码率代理（480p crf28 量级），时间线/入出点/字幕全部基于代理做；终渲**强制回原片**，代理只做播放与审片。
- **依赖**：已有 `/prod/render`（同一条 `RenderPlanner`），只需一个 `preview` 档位参数或在服务端另存代理文件。
- **对本仓库适配性**：**5**。本机实测 480p crf28 veryfast：10 s → **0.91 s / 0.19 MB**（≈0.15 Mbps），10 分钟约 **11.5 MB / 55 s**；对比 1080p 终片 78 MB / 2 min。代理的体积只有终片的 15%，用来做「全片预览」成本极低；`clipList` 不需要改，代理只是另一个 `path`。
- **落地成本**：低-中（服务端加 `quality: "preview"` 分支 + 前端「预览/导出」两个按钮；不改 `/prod/render` 的默认语义）。
- **风险局限**：代理与终片可能因缩放/裁切差异导致「预览里看不到的细节」；代理文件也要占盘（10 分钟约 12 MB，可忽略）；用户可能误把代理当成交付物（需要显式标记与命名）。
- **结论**：**采纳**（先做「预览档」参数与按钮，不做自动代理生成队列）。

---

## L70 硬件编码（NVENC / QSV）

- **名称/出处/年份**：NVIDIA 官方 [NVENC Application Note](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/nvenc-application-note/index.html) 与 [FFmpeg with NVIDIA GPU](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/ffmpeg-with-nvidia-gpu/)；AWS 官方博客（g4dn 性价比）；论文 [Evaluation of GPU Video Encoder for Low-Latency Real-Time 4K UHD Encoding](https://arxiv.org/pdf/2511.18688)。
- **解决的问题**：10 分钟 1080p 在 5 vCPU 上约 4.7 分钟；若目标机有 NVENC，理论上可把编码时间压到几十秒，释放 CPU 给 AI 任务。
- **核心思路**：`-c:v h264_nvenc`/`hevc_nvenc`（或 `h264_qsv`）替代 libx264；质量用 `-preset p4 -cq N` 之类的 QP/CQ 模式，按卡代际调。
- **依赖**：NVIDIA/Intel 硬件与驱动；ffmpeg 需带对应编码器（本沙箱编译进了，但**无设备**）。
- **对本仓库适配性**：**2**。本机 `h264_nvenc` 与 `h264_qsv` 都因无设备报 `Invalid argument`（实测），**收益与画质都未验证**；Windows 目标机是否有 N 卡未知；`ENCODE_ARGS` 是全局常量（[render_planner.py L30-L41](file:///workspace/explore-longvideo/render_planner.py#L30-L41)），改成按设备探测会牵动参数一致性与 manifest 签名（L331-L340、L342-L352）。
- **落地成本**：中（设备探测 + 编码参数分支 + 签名加入 encoder 字段 + 失败回退 x264）。
- **风险局限**：同码率画质通常弱于 x264 medium；NVENC 会话数/显存与 AI 任务争用；不同代际参数不兼容；本环境无法实测。
- **结论**：**观望**（等 Windows 实机 `ffmpeg -encoders` + 一段真实素材对比后再决定；先只在预算里把「有硬件编码」作为可选加速项，不写死）。

---

## L71 SeedVR2 超分：显存与耗时的放大系数

- **名称/出处/年份**：SeedVR2 论文（ICLR 2026，[arXiv:2506.05301](https://arxiv.org/pdf/2506.05301v1)）；官方仓库 [ByteDance-Seed/SeedVR](https://github.com/ByteDance-Seed/SeedVR)（H100-80G 门槛）；官方 ComfyUI 节点 [numz/ComfyUI-SeedVR2_VideoUpscaler](https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler)（≤8 GB / 12–16 GB / 24 GB+ 三档）。
- **解决的问题**：backlog 里的「SeedVR2 超分」到底会让 10 分钟片多花多少盘、多少时间，现在完全没有模型；节点默认 `resolution 1088 / batch_size 5`（[js/board-graph.js L124-L133](file:///workspace/explore-longvideo/js/board-graph.js#L124-L133)），前端只有一条「经验估算」提示（[js/engines.js L98-L129](file:///workspace/explore-longvideo/js/engines.js#L98-L129)）。
- **核心思路**：超分成本分三段：模型推理（显存 × 秒/帧）、编解码（4× 像素）、磁盘（4× 像素但码率非线性）。磁盘/编码段可以用实测的「同内容 2160p 重编码」近似：**体积 3.5×、时间 3.7×**；推理段只有官方 H100 门槛与社区 2–3 s/帧。
- **依赖**：8192 上的 ComfyUI + SeedVR2 模型（仓库不含权重）；显存 ≥8 GB（GGUF 档）。
- **对本仓库适配性**：**3**。`SeedVR2Gateway.build_graph` 已有 `resolution/max_resolution/batch_size/temporal_overlap` 参数（[engine_adapters.py L613-L629](file:///workspace/explore-longvideo/engine_adapters.py#L613-L629)），前端有 `hd` 节点与「超分」阶段（[js/director.js L1033-L1046](file:///workspace/explore-longvideo/js/director.js#L1033-L1046)）；但推理耗时/显存完全没有本机数据，且官方明说对 720p AIGC 素材会过锐。
- **落地成本**：低（只做「预算提示」）；真要接推理队列则是中-高。
- **风险局限**：社区 2.2–3.2 s/帧是不同显卡/分辨率下的二手数据，不能当承诺；按 2.2 s/帧 × 24 fps × 600 s 外推约 **8.8 小时/10 分钟片**，这个数字**未验证**，只能用于「让用户知道超分不是分钟级」；显存不足时 ComfyUI 会换页/回落 CPU，时间再放大数倍。
- **结论**：**观望**（不写进默认预算；只在 UI 给「超分将显著增加时间/显存」的定性提示，等 Windows 实机一条 5 s 1080p 样本的实测）。

---

## L72 重试预算与断路器

- **名称/出处/年份**：AWS SDK 官方 [重试行为](https://docs.amazonaws.cn/sdkref/latest/guide/feature-retry-behavior.html)（令牌桶重试配额）；Azure 官方 [暂时性故障处理](https://learn.microsoft.com/zh-cn/azure/architecture/best-practices/transient-faults)（重试次数 + 断路器）；RetryGuard 论文（[arXiv:2511.23278](https://arxiv.org/pdf/2511.23278v2)）；ACM Queue *Metrics That Matter*（过载丢弃）。
- **解决的问题**：托管批处理里，单镜失败会让整批停下等人工（[js/director.js L1028-L1032](file:///workspace/explore-longvideo/js/director.js#L1028-L1032)），但没有「这一批最多重试几次/总共允许多少次」的预算；重试会直接放大生成时间与磁盘（每个 take 都是一份新产物）。
- **核心思路**：把重试当**预算**而不是无限策略：全局令牌桶（成功才回血）+ 每镜上限 + 连续失败熔断；用「最多 N 次」替代「失败就再试」。
- **依赖**：无（托管状态机已有 `job.audit`/`job.done`/`pause`）。
- **对本仓库适配性**：**5**。`job` 已记录逐镜 audit 与阶段（[js/director.js L1022-L1032](file:///workspace/explore-longvideo/js/director.js#L1022-L1032)）；只要在 `pause` 前加计数与预算字段即可，不碰服务端。
- **落地成本**：低（纯前端状态 + 两条提示）。
- **风险局限**：预算太紧会让「本来再试一次就能过」的镜头被放弃；不同引擎失败率不同，默认值需要实测；与 L58「审片失败自动重跑」叠加时要共享同一预算。
- **结论**：**采纳**（MVP：每镜 ≤2 次、整批 ≤镜头数×1.5、连续 3 次失败熔断并转人工；不自动改提示词）。

---

## L73 take 栈 / 逐段缓存的容量模型与配额

- **名称/出处/年份**：L52（take 栈，round-5）+ L55（逐段缓存，round-5）+ 本轮实测（A–F）与 L66/L67 的配额依据。
- **解决的问题**：round-5 只给了「4 会话/8 GB」的候选，没有「每镜 N 版、120 镜、1080p、外加超分版」到底占多少盘的算法，也没有「命中率对总耗时有多少杠杆」的量化。
- **核心思路**：容量 = `Σ(每镜时长 × 码率 × take 数) + 超分版 × 放大系数 + 段缓存`；耗时杠杆 = 「改一镜」从「整片重渲（含汇编）」降到「一段 + 汇编」或「一段 + 直拼」，前者受 L64 的汇编下限约束。
- **依赖**：无（全部是算术 + 已有 manifest）。
- **对本仓库适配性**：**5**。按本机实测：1080p crf23 终片 0.13 MB/s、AI 片段约 0.4 MB/s（crf16）、2160p 为 3.5×；120 镜 × 5 s × 2 take ≈ **480 MB**，×4 take ≈ **960 MB**；若每镜再存 2160p 超分版，2 take ≈ **1.7 GB**。段缓存 10 分钟约 **214 MB/会话**。这些数字可以直接替换 round-5 的「8 GB」猜测。
- **落地成本**：低（配额常量 + UI 显示「已用/上限」；take 清理策略在 L52 proposal 里已有字段）。
- **风险局限**：真实 Studio 产物的码率可能远高于测试素材（高细节 1080p 可达 10–20 Mbps），预算要按「源片 probe 码率」而不是常数；`回收区`（[media_workspace.py L154](file:///workspace/explore-longvideo/media_workspace.py#L154)、L744-L773）只**移动不删除**，会额外占用配额，必须一起算。
- **结论**：**采纳**（配额按字节 + 按源片码率估算；take 默认保留 2 版、超限只归档不静默删除；段缓存上限按 L67）。

---

# 第 7 轮：评估与审片

> 行号按 **HEAD `e810764`**（round-6 收口，含 take 栈）实测。评分口径同前：5 = 现有模块可直接承接、零外部依赖；1 = 需改模型/换引擎/推翻数据结构。
> **前置条目只引用、不重复立条**：L19（无依赖一致性代理指标）、L36（成片接缝自检）、L58（审片触发的选择性重生成）。本轮新增的是它们没覆盖的部分：**结构化评分卡、技术缺陷检测、音画同步、叙事/整片级评审、take 选择方法与 QC 报告**。
> 硬约束：不训练、不引入重模型；重模型指标（ArcFace/CLIP/DINO/SyncNet/VLM 权重）一律判「外置」，宿主内只做能复用 `/prod/ai` 或 ffmpeg/Pillow 的部分。

## L74 VBench 16 维评测体系（作为评分卡词表）

- **名称/出处/年份**：VBench（arXiv:2311.17982，CVPR 2024；扩展版 VBench++ arXiv:2411.13503）；官方仓库 https://github.com/Vchitect/VBench 。
- **解决的问题**：给「视频生成质量」一个可拆解、可对齐人类感知的维度表，避免用单一分数掩盖具体短板。
- **核心思路**：把质量拆成 16 个分层维度（主体一致性、背景一致性、运动平滑、时序闪烁、空间关系、美学/成像质量等），每维配专用 prompt 套件与自动评测方法，并用人工偏好标注验证对齐。
- **依赖**：官方安装需 `torch/torchvision`（cu118）+ `vbench`，部分维度另需 `detectron2`；即 GPU 推理栈 + 多套预训练权重。
- **对本仓库适配性**：**2**。词表可直接借用——`reviewInstruction`（[js/director.js L509-L531](file:///workspace/explore-longvideo/js/director.js#L509-L531)）现在只让模型自由给「通过/返工/理由」，没有固定维度；但指标本体与「单进程轻宿主」冲突：`requirements.txt` 只有 aiohttp/psutil/Pillow，`media_cli.sample_frames`（[media_cli.py L163-L191](file:///workspace/explore-longvideo/media_cli.py#L163-L191)）一次只给 3 张 512px JPEG，做不了帧级特征。
- **落地成本**：指标侧高（GPU + 权重 + 数百 MB 依赖）；词表侧极低（写进 rubric 常量）。
- **风险局限**：VBench 评的是「模型在基准 prompt 上的能力」，不是「这条片能不能交付」；16 维里有 6 维官方才支持自定义视频（抓取记录已核实），其余需要基准 prompt 套件，对审片场景不对口。
- **结论**：**观望**。只借维度**命名**做评分卡字段（见 L83），不引入 VBench 代码与权重。

---

## L75 VideoScore / MLLM 拟人打分

- **名称/出处/年份**：VideoScore（arXiv:2406.15252，2024）；后续 VideoScore-v1.1 基于 Mantis-Idefics2-8B（据 UVE 论文 arXiv:2503.09949 引述）。
- **解决的问题**：人工打分贵、传统指标与人的观感不一致，希望用多模态大模型直接给出接近人的细粒度分数。
- **核心思路**：在人工细粒度反馈数据集上微调 MLLM，让它对视觉质量、时序一致、动态程度、文本对齐、事实一致五个方面输出 1–4 分，再用该分数替代人工 MOS。
- **依赖**：约 8B 参数的多模态模型（权重 + 推理显存/内存），或对应云 API。
- **对本仓库适配性**：**2**。`/prod/ai` 已经把多模态审片外置给 Studio（[engine_adapters.py L289-L325](file:///workspace/explore-longvideo/engine_adapters.py#L289-L325)），宿主不装模型；但 VideoScore 是**本地权重方案**，装进宿主即违背边界，做成外部服务又要新增部署与许可证审核。
- **落地成本**：宿主内不可行；外部服务中高（模型部署 + 每镜一次推理）。
- **风险局限**：分数与人评的相关性只在基准集上验证过；对 AI 视频的「崩坏」（多手指、面部扭曲）敏感度未知；每镜一次 8B 推理，120 镜的成本远高于抽帧审片。
- **结论**：**观望**。若未来 Studio 侧提供「质量打分」节点再评估；宿主内改用现有 `/prod/ai` + rubric（L83）。

---

## L76 Q-Align 式「离散文本等级」评分协议

- **名称/出处/年份**：Q-Align（arXiv:2312.17090，2023/2024）；同源思路见 Q-Eval-100K（arXiv:2503.02357）。G-Eval（arXiv:2303.16634）在文本侧给出更完整的「标准 + CoT + 表单打分」结构。
- **解决的问题**：让模型直接输出连续分数会出现「分数挤在 3 分」、整数化、方差低的问题；人类评分本身也是按「差/较差/一般/好/优秀」这类离散等级打。
- **核心思路**：用**文本定义的离散等级**（如 1–5，每级写明判据）替代裸分数；模型先按判据逐条对齐，再选等级；Q-Align 进一步用等级词的概率加权得到连续分。
- **依赖**：任意可对话的多模态模型；不需要训练（Q-Align 的训练部分本仓库不复刻）。
- **对本仓库适配性**：**4**。现有审片链路已经是一次「图 + 文本 → JSON」调用（[js/director.js L995-L1034](file:///workspace/explore-longvideo/js/director.js#L995-L1034)），把 `reviewInstruction` 的「返回 status/reason」扩成「按 5 个维度各给 1–5 级 + 一句依据」即可，服务端零改动。扣 1 分：`/prod/ai` 只回文本，拿不到 token 概率，做不了 Q-Align 的概率加权，只能取等级本身。
- **落地成本**：低（提示词 + JSON 校验 + 前端展示）。
- **风险局限**：等级自评有位置偏差（同一模型偏爱 3–4 级），需固定判据文字与少样本示例；不同引擎/模型之间分数不可比，只能同片内比较。
- **结论**：**采纳**。作为评分卡的**量纲**（离散 1–5 + 文本判据），见 `proposals/审片评分卡与复核台.md`。

---

## L77 无参考技术质量分（BRISQUE / NIQE 类 NSS）

- **名称/出处/年份**：BRISQUE（Mittal et al., IEEE TIP 2012）、NIQE（2013）；中文综述见阿里云开发者《视频质量评估方法综述》与 ACM MM'22 的 NR-VQA 综述（arXiv:2204.14047）。
- **解决的问题**：没有原始参考视频时，仍想量化「模糊、块效应、噪声、压缩损伤」等低级失真。
- **核心思路**：用自然场景统计（NSS）特征（MSCN 系数分布等）拟合质量分数；NIQE 无需训练，BRISQUE 需在 MOS 数据上回归；视频侧再叠加时序池化或深度 NR-VQA。
- **依赖**：OpenCV/scikit-image 级图像统计，或预训练 NR-VQA 模型；深度方案还需 GPU。
- **对本仓库适配性**：**1**。宿主只有 Pillow，`MediaWorkspace.encode_jpeg_white`（[media_workspace.py L117-L127](file:///workspace/explore-longvideo/media_workspace.py#L117-L127)）只做缩放与 JPEG 编码，没有 NSS 特征；引入 OpenCV 即新增二进制依赖。更关键的是**失真类型不对口**：这些指标针对压缩/传输失真，对 AI 视频的「结构崩坏、身份漂移」几乎无感。
- **落地成本**：中（新依赖）到高（训练/权重）。
- **风险局限**：分数绝对值不可解释；对生成式伪影的敏感性缺乏验证；跨内容不可比。
- **结论**：**放弃**（宿主内）。需要技术质量分时走外部引擎节点，不进宿主。

---

## L78 ffmpeg 原生缺陷三件套（黑场 / 冻帧 / 黑帧）

- **名称/出处/年份**：FFmpeg Filters 官方文档 `blackdetect`、`blackframe`、`freezedetect`、`silencedetect`（ffmpeg 7.1.5 可用）；实践口径见央视技术文（HSV+光流联合判黑场、3D-ResNet 判静帧）与多篇工程博客。
- **解决的问题**：10 分钟成片里「黑场、冻帧、静音段」是最常见也最致命的交付缺陷，人工逐段看成本极高。
- **核心思路**：`blackdetect(d, pic_th)` 按黑像素比例与最短时长报黑场区间；`freezedetect(n, d)` 按帧间噪声阈值与最短时长报冻帧；`silencedetect` 报静音区间；三者都只输出 stderr 文本，零新依赖。
- **依赖**：ffmpeg（已在 PATH，`MediaCLI.exec_tool` [media_cli.py L72-L83](file:///workspace/explore-longvideo/media_cli.py#L72-L83) 统一封装）。
- **对本仓库适配性**：**5**。一条 `exec_tool` 就能跑；解析 stderr 的 `black_start/black_end/freeze_start/silence_start` 即可产出结构化缺陷。本机实测 11 s 片能精确命中设计的黑场 3.041–3.541 与冻帧 6.541–8.041。
- **落地成本**：低（一个解析函数 + 一个只读接口）。
- **风险局限**：**纯黑段会同时被判为冻帧**（实测），必须做「黑场抑制」去重；阈值随内容漂移（`blackdetect` 默认 d=2.0 对 0.5 s 黑场不会报，必须显式调小）；快速摇移/闪光会误报冻帧。
- **结论**：**采纳**。见 `proposals/成片缺陷自检与接缝对账.md`。

---

## L79 帧间感知哈希 + 灰度 MAD 的重复/冻帧自检

- **名称/出处/年份**：PySceneDetect `HashDetector`（官方文档：相邻帧感知哈希汉明距离，按哈希尺寸平方归一）；本机实测（round-7 C 组）给出可用分辨率下限。
- **解决的问题**：`freezedetect` 只按像素噪声判冻，遇到「几乎不动但每帧有轻微噪声」的 AI 输出会漏；需要第二个独立视角，同时还能发现「同一帧被重复插入」。
- **核心思路**：按固定间隔抽帧，计算 16×16 dHash 与缩略灰度图的平均绝对差（MAD）；相邻帧哈希位差 ≈0 且 MAD ≈0 判为重复/冻帧，位差突然放大判为切点或异常。
- **依赖**：Pillow（已在 `requirements.txt`）+ ffmpeg 抽帧。
- **对本仓库适配性**：**5**。`media_cli.export_frame`（[media_cli.py L193-L225](file:///workspace/explore-longvideo/media_cli.py#L193-L225)）已能落 PNG、`frames_dir` 与命名白名单也已就绪（[media_workspace.py L147](file:///workspace/explore-longvideo/media_workspace.py#L147)、L672-L686），新增纯 Pillow 函数即可。
- **落地成本**：低（抽帧 + 两个纯函数）。
- **风险局限**：**8×8 dHash 在 160px 缩略图上会全 0**（实测，非黑帧也判不出差异），必须 ≥320px 输入、16×16 网格，并用 MAD 兜底；10 分钟 2 fps 抽帧产物约 29 MB，需要临时目录与清理。
- **结论**：**采纳**。作为 L78 的交叉校验（两者结论不一致时只报「待复核」）。

---

## L80 接缝音画对账（manifest 预期边界 + 静音窗 + 帧数）

- **名称/出处/年份**：本仓库既有 manifest 机制（`render_planner.py`）+ FFmpeg `silencedetect`/`-count_frames`；边界缺陷口径参考广电「切换点质量」（画面被卡/声音被卡/彩底）。
- **解决的问题**：拼接片最容易坏在接缝：少一段、多一段、吸附错位、接缝处爆音或静音。现在 manifest 记了每批 `duration`，但成功后 `rmtree` 直接删掉（[render_planner.py L215](file:///workspace/explore-longvideo/render_planner.py#L215)），没有任何对账。
- **核心思路**：把「预期切点表」= clips 的累计吸附时长（`RenderPlan.duration`，[render_planner.py L51](file:///workspace/explore-longvideo/render_planner.py#L51)、`snap_duration` L54-L58）与实际检测（`silencedetect` 的静音窗、`ffprobe -count_frames` 的总帧数）比对：总帧数 ≠ Σround(d×24) → 少/多段；预期边界附近出现 >0.3 s 静音窗 → 疑似接缝掉音；边界两侧都静音 → 疑似空段。
- **依赖**：ffmpeg/ffprobe；无需 PySceneDetect。
- **对本仓库适配性**：**3**。数据都在，但**入口缺**：`/prod/render` 只回 `{path,url}`（[server.py L620-L621](file:///workspace/explore-longvideo/server.py#L620-L621)），调用方拿不到预期切点；且 `/prod/render` 契约不得改。可行路径是新增只读自检接口，把「预期切点」作为入参传进去。
- **落地成本**：中（新只读接口 + 对账纯函数 + 报告结构）。
- **风险局限**：`-count_frames` 在 10 分钟片上实测 **8.9 s**（640×360），1080p 更慢；静音窗在「本来就该静音」的段落会误报，需要白名单；AI 片段常有环境音，静音判据要按节目类型分档。
- **结论**：**采纳**（作为缺陷自检的一个检查项，不做全自动判定）。

---

## L81 音画同步的粗粒度客观度量（流时长差 + 首尾帧对齐）

- **名称/出处/年份**：本仓库 round-3 实测（音频比视频长 33.67 ms）；FFmpeg concat/AAC priming 文档；影视技审口径「音画不同步」为硬缺陷（媒体与政府文件口径）。
- **解决的问题**：「音画不同步」在长片里是渐进式的（每段 +20 ms 累积），肉眼在单段上看不出来，到第 40 段就明显。
- **核心思路**：读每条流的 `duration`（`probe_video` 已经一次性拿到 `-show_streams` JSON，只是当前只取 `format.duration`，[media_cli.py L104-L134](file:///workspace/explore-longvideo/media_cli.py#L104-L134)），比对视频流与音频流时长差；再在成片首/中/尾各取一帧，与「预期画面」做人工抽检。差 > 40 ms 报「疑似不同步」。
- **依赖**：ffprobe（已有）；无模型。
- **对本仓库适配性**：**4**。`VideoInfo` 加 `video_duration`/`audio_duration` 只改解析、不加进程；`render_planner._probe_signature`（L332-L341）已经在用 `probe_video`。扣 1 分：流时长差只能发现「整体偏移」，发现不了「中间某段错位」，后者仍需人眼或 SyncNet。
- **落地成本**：极低（两个字段 + 一个比较）。
- **风险局限**：AAC priming 会让音频流天然长几十毫秒，阈值必须按编码器标定；容器 `duration` 与听感有毫秒级差；VFR 素材下差值不可靠。
- **结论**：**采纳**（作为 QC 报告的一个字段，不做自动返工依据）。

---

## L82 SyncNet / LSE-C / LSE-D 口型一致性

- **名称/出处/年份**：SyncNet（Chung & Zisserman, 2016）；LSE-C/LSE-D 口径见 ACM 论文 10.1145/3536221.3556621 与 `syncnet-python` 包页。
- **解决的问题**：一旦做说话特写，口型与配音是否同步需要一个与内容无关的客观量，否则只能人耳人眼。
- **核心思路**：用 SyncNet 音视频联合编码器，在多个音画偏移上算特征距离，最小距离为 LSE-D（越小越好），对应置信度为 LSE-C（越大越好）。
- **依赖**：SyncNet 权重 + S3FD 人脸检测 + PyTorch；CPU 可跑但慢。
- **对本仓库适配性**：**2**。与 L21 同理：宿主不装模型；且本仓库默认路线是「只做旁白、不拍说话特写」（round-4 结论），没有口型就没有可测对象。真要做得放到外部 GPU 服务（SeedVR2 8192 模式）或 Studio 侧。
- **落地成本**：高（权重 + 推理栈 + 人脸检测）。
- **风险局限**：侧脸/遮挡/多人会失败；对「非说话镜头」无意义；跨数据集不可比。
- **结论**：**观望**。等口型路线（待决策第 11 项）有结论再评估。

---

## L83 VLM-as-judge 的结构化评分卡（rubric + JSON 契约）

- **名称/出处/年份**：G-Eval（arXiv:2303.16634，EMNLP 2023：标准定义 + 自动 CoT + 表单打分）；FRABench/GenEval（arXiv:2505.12795：112 个细粒度 aspect 的层级分类）；行业侧 SkyProduction 短剧质检（字幕/音画/内容底线三维 + 可下载报告）与 ComfyUI「抽帧→VL 对照分镜 prompt→打分 JSON」流水线。
- **解决的问题**：现有 AI 审片只回一句自由文本（`target.audit = "通过 · 理由"`，[js/director.js L1023-L1027](file:///workspace/explore-longvideo/js/director.js#L1023-L1027)），无法比较、无法统计、无法跨镜汇总；单节点审片甚至把整段自由文本写进 `take.verdict`（[js/app.js L3825-L3826](file:///workspace/explore-longvideo/js/app.js#L3825-L3826)），与批量路径的 `status` 词汇不一致。
- **核心思路**：把审片指令固定成「维度表 + 每维 1–5 级判据 + 必填证据 + 机器可读 JSON」，一次调用返回 `{status, scores:{...}, defects:[...], reason}`；前端只做校验、汇总与展示，不重训模型。
- **依赖**：现有 `/prod/ai`（Studio 多模态）+ 前端纯函数；零新依赖。
- **对本仓库适配性**：**5**。`reviewInstruction`（[js/director.js L509-L531](file:///workspace/explore-longvideo/js/director.js#L509-L531)）与 `DirectorEngine` 的审片分支（L995-L1034）就是接入点；`jsonAnswer` 已经在解析 JSON，`setTakeVerdict`（[js/takes.js L87-L97](file:///workspace/explore-longvideo/js/takes.js#L87-L97)）已经能把结论写到具体 take。
- **落地成本**：低（提示词 + 校验器 + 展示）。
- **风险局限**：模型可能编造分数（要求「证据必须指向三帧之一」可压制）；JSON 解析失败要退化成「待审」而不是抛错；同片跨模型不可比。
- **结论**：**采纳**。见 `proposals/审片评分卡与复核台.md`。

---

## L84 叙事连贯性 rubric（场/幕/因果/角色弧）

- **名称/出处/年份**：G-Eval 的评分标准范式；FRABench 的细粒度 aspect 分类；VBench-2.0 的「内在忠实度」七项（物体存在/属性正确/动作准确/空间关系/时序关系等，据 WCS 论文 arXiv:2508.00144 综述段引述）；本仓库 `STORY_SKILL`/`parseBeats`/`auditShots` 已有骨架。
- **解决的问题**：画面单镜都合格，连起来「不成立」——跳场、因果断裂、角色动机突变。逐镜审片永远发现不了这类问题。
- **核心思路**：对**文本层**（剧本/分镜/场号/节拍）做 rubric 评审：每场是否推进冲突、上一场结束状态是否被下一场承接、角色目标是否连续、有无「同上/如前」式省略；用 LLM 按场打分并给证据句。
- **依赖**：任意 LLM（走 `/prod/ai` 文本模式）；零新依赖。
- **对本仓库适配性**：**5**。场号已在数据里（`s.sceneId`，[js/director.js L459](file:///workspace/explore-longvideo/js/director.js#L459)），节拍有 `parseBeats`（L258-L286），规则检查有 `auditShots`（[js/consistency.js L288-L363](file:///workspace/explore-longvideo/js/consistency.js#L288-L363)）；缺的只是「跨场/整片」这一层。
- **落地成本**：低（纯文本 rubric + 汇总视图）。
- **风险局限**：文本层合格不等于画面成立；LLM 对「节奏」的判断主观且不稳；长剧本要分段喂，跨段上下文会丢。
- **结论**：**采纳**。与 L83 同一份 proposal。

---

## L85 Circle take / 场记单式的 take 选择

- **名称/出处/年份**：影视场记方法（circled take / print take；场记单逐条记录 take，circle take & editor notes 表告诉剪辑用哪条）；Adobe  shooting script 文档与行业模板（scriptease、SceneMatch）交叉一致。
- **解决的问题**：批量生成后每镜有 N 版，现在只有 `take i/N` 下拉与一句 verdict（[js/app.js L1113-L1124](file:///workspace/explore-longvideo/js/app.js#L1113-L1124)），没有「为什么选它」「备选是谁」「是否要补拍」。
- **核心思路**：把 take 元数据补成场记单字段：`verdict`（通过/待审/返工）、`score`、`defects`、`note`、`pick`（首选/备选）、`pickReason`；剪辑台按「首选优先」排序，返工项进复核队列。
- **依赖**：无（`takes.js` 已有 `pushTake`/`setTakeVerdict`）。
- **对本仓库适配性**：**5**。字段都挂在 take 上即可，`clipListWithTakes`（[js/takes.js L105-L125](file:///workspace/explore-longvideo/js/takes.js#L105-L125)）已经在按 take 解析 path；不需要改 `/prod/render`。
- **落地成本**：低（字段 + 排序 + UI）。
- **风险局限**：AI 分数不稳定时「首选」会被误导；人工标记要可覆盖；旧画布 take 没有这些字段，需兜底。
- **结论**：**采纳**。同上 proposal。

---

## L86 传统 QC 清单与交付报告（EBU QC / 平台交付规范 / 技审口径）

- **名称/出处/年份**：EBU QC 条目库（356 项，CC-BY 4.0；条目 0084B 音频真峰 -1/-3 dBTP）；Netflix Sound Mix Specifications v1.6（-27 LKFS ±2 LU dialog-gated，真峰 ≤ -2 dBTP）；院线技审口径（DCP、音轨字幕规范、大面积坏帧、音画不同步、可解码）；辽宁省广电技术质量评定表（切换点质量 + 主观综合）；SkyProduction 短剧质检三维度。
- **解决的问题**：现在「审片」只有艺术判断，没有交付级检查；成片能不能播、字幕在不在、响度对不对，全靠人记得。
- **核心思路**：把 QC 拆成可判定的检查项，每项给「通过/警告/失败 + 实测值 + 阈值来源」，输出一份可下载报告（JSON/MD），失败项直接映射到返工动作。
- **依赖**：ffprobe/ffmpeg（已有）；响度用 `ebur128`（实测 10 分钟 1.85 s）。
- **对本仓库适配性**：**4**。`production_catalog`（[media_workspace.py L775-L794](file:///workspace/explore-longvideo/media_workspace.py#L775-L794)）已能列成片，`/prod/mix` 已能带字幕轨；缺的是「检查项表 + 报告产物 + 展示位」。扣 1 分：EBU 356 项里大部分（色域、HDR、AFD、杜比）与本地 MP4 交付无关，只能取子集。
- **落地成本**：中（检查项表 + 报告生成 + UI）。
- **风险局限**：阈值必须标来源与版本，否则会变成「假标准」；响度目标有 -16/-23/-27 三种口径（待决策第 12 项），默认值不能替产品拍板；本地 MP4 与广播交付不是一回事，报告要写明「仅本地交付自检」。
- **结论**：**采纳**（子集 + 报告），见 `proposals/QC 清单与交付审片报告.md`。

---

## L87 光敏闪烁安全（ITU-R BT.1702）

- **名称/出处/年份**：ITU-R BT.1702-2（2019-10）与中文版 BT.1702-1（2018-07）：孤立 1–3 次闪烁可容许；当闪烁组合面积超过屏幕 1/4 等条件同时成立时不可许可。
- **解决的问题**：AI 生成的高对比闪烁/频闪镜头可能触发光敏性癫痫，平台与广播有合规风险。
- **核心思路**：按帧统计亮度变化与「变化区域面积」，在 1 s 窗口内计闪烁次数，超阈值即告警（Harding 类判据）。
- **依赖**：逐帧亮度 + 区域统计；ffmpeg `signalstats` 或抽帧 + Pillow。
- **对本仓库适配性**：**2**。判据需要**逐帧**亮度与面积，而逐帧 `signalstats` 落盘实测 10 分钟要 **22.5 s + 12.2 MB 文本**（D 组），2 fps 抽帧又抓不到 >3 Hz 闪烁；要做得写一个专门的低分辨率逐帧扫描器，成本与收益不匹配。
- **落地成本**：中高（专用扫描 + 判据实现 + 标定）。
- **风险局限**：判据细节（面积加权、红闪）复杂，实现不对会给出假安全感；AI 素材的闪烁多为短促高光，误报率高。
- **结论**：**观望**。MVP 只在报告里保留「未做光敏安全检测」的显式声明，不假装已覆盖。

---

## L88 集级门禁与评分波动阈值

- **名称/出处/年份**：奇热 AI 产品页自述（「整集门禁」：各段评分波动超过 ±1.5 整集拦下返工）；行业侧「逐工序 AI 评审、合格才放行」的做法（SkyProduction、ComfyUI QC 流水线）。
- **解决的问题**：单镜都过线，整集却「忽好忽坏」；需要一条整片级的一致性门禁，而不是逐镜独立判断。
- **核心思路**：对同一集内各镜的评分做分布统计（极差/标准差/低于均值 N 分的镜头数），超过阈值就整集标记「需复核」，并列出离群镜头。
- **依赖**：需要 L83 的结构化分数与 L85 的 take 元数据；无新依赖。
- **对本仓库适配性**：**4**。批量托管已有 `job.audit` 数组（[js/director.js L1025](file:///workspace/explore-longvideo/js/director.js#L1025)）与 `pause` 闸门（L1030-L1033），把「逐镜审计文本」换成结构化分数即可做集级统计。
- **落地成本**：低（统计纯函数 + 提示）。
- **风险局限**：±1.5 的原始口径未知（分制/方差/极差都不明），**不能照抄**；模型自评分本身有系统性偏差，波动可能来自模型而非画面；阈值必须用真实样片标定后才可用。
- **结论**：**试验**。先只做「离群镜头列表 + 人工确认」，不自动拦停。

---

## L89 FVD / FVMD 等分布距离指标

- **名称/出处/年份**：FVD（Fréchet Video Distance，I3D 特征）；FVMD（Fréchet Video Motion Distance）；综述见 WCS（arXiv:2508.00144）对 FVD/CLIPScore/VBench/EvalCrafter/LOVE 的对比。
- **解决的问题**：想用一个数字衡量「生成分布与真实分布的差距」。
- **核心思路**：用预训练 3D CNN（I3D）提特征，计算生成集与真实集特征分布的 Fréchet 距离。
- **依赖**：I3D 权重 + 真实参考集 + GPU；每指标需要一批视频而非单条。
- **对本仓库适配性**：**1**。WCS 综述明确指出 **FVD 是集合级指标，不能评估单条视频的内部一致性**；本仓库审的是「这一条片」，且没有真实参考集与 GPU。
- **落地成本**：不可行（宿主内）。
- **风险局限**：小样本上方差极大；对单条长片无意义；容易被「统计上合理但内部矛盾」的样本骗过。
- **结论**：**放弃**。不进入任何审片路径。

---

## L90 景别体系与覆盖拍摄（master / OTS / insert / cutaway）

- **名称/出处/年份**：经典镜头语法（远景/全景/中景/近景/特写五级）与 coverage；Oklahoma 州立开放教材《Introduction to Film & TV》Cinematography 章（景别定义）与 Editing 章（analytical / constructive editing、establishing / reestablishing shot）、Into Film《Master the camera》教学 PDF、InformIT《Shots and Shot Plans》章、MasterClass「Camera Shots」、HowToFilmSchool「Coverage」词条（2015–2024，教材与产业教育口径）。
- **解决的问题**：分镜每镜只有一段英文提示词，没有景别与覆盖结构；同一场对话戏可能全是中景，剪辑时没有可切的正反打与插入，只能硬拼。
- **核心思路**：一场戏按 coverage 组合配镜——主镜头交代空间与走位、过肩建立对话、单人近景给反应、插入给信息、切出给省略；景别承担固定职能（远/全=交代，中=对话，近/特=情绪）。
- **依赖**：无（纯文本层，不引入视觉分类模型）。
- **对本仓库适配性**：**4**。`STORY_SKILL.board` 已写「用景别变化引导注意」（[js/director.js L29](file:///workspace/TelaCanvas/js/director.js#L29)），场景卡第 4 列已是「可用机位」（[js/consistency.js L132](file:///workspace/TelaCanvas/js/consistency.js#L132)、L151），但 `STORYBOARD_FORMAT` 只要求「一段英文提示词」（L60-L61），`parseShots` 只按标题切段（L93-L110），没有任何字段承载景别；`AUDIT_CODES` 的 7 条规则也不查覆盖（L252-L260）。
- **落地成本**：低。纯函数 `coverage()`（按场统计 master / OTS / single / insert 缺项）+ 分镜提示词加一句覆盖要求 + 复用现有检查面板多一行。
- **风险局限**：文本声明 ≠ 画面事实，模型对 wide/medium/close 的遵从度未验证；`rememberStoryboard` 的 8 镜上限（L234-L247）会让「一场 5–8 个机位」刚好卡满，长片必须按场分批；覆盖清单会鼓励机械配镜。
- **与既有条目的区别**：L6 是 VideoGen-of-Thought 的「五维约束 + 逐镜自校验」（角色/背景/因果/运镜/光照的跨镜一致性），L16 是「分镜一致性清单」（角色/服装/场景/光向/禁用词），两者都不管**景别结构**；L90 只回答「这场戏有没有可剪的覆盖」。
- **结论**：**采纳**（只做「场级覆盖清单 + 缺项提示」，不阻断；见 `proposals/镜头语法与节奏检查.md`）。

---

## L91 180° 轴线 / 视线匹配 / 运动方向（screen direction）

- **名称/出处/年份**：连贯性剪辑三件套（axis of action / 180° rule、eyeline match、screen direction）；Yale《Film Analysis》Part 4 Editing（cheat cut、cut-in/cut-away、eyeline match）、Oklahoma 州立开放教材 Editing 章、CSUN《Film Art》讲义 PDF（轴线与 180° 系统）、国家高等教育智慧教育平台「轴线原则」课程（方向/运动/关系三类轴线，6 种合理越轴法）、武汉大学教学课件（跳轴定义）。
- **解决的问题**：同场相邻两镜若机位跨轴，观众会以为人物换了位置、或两人看向同一侧；现在只有提示词里一句「逐镜核对轴线」（L31），没有任何可判定规则，模型也不保证遵守。
- **核心思路**：在场景卡上显式声明轴线与机位侧（如 `A→B｜东侧`），逐镜检查三件事：视线方向词是否与上一镜互补、主体运动方向是否连续、是否带「越轴」豁免标记；违反报 `cross-axis`。
- **依赖**：无。
- **对本仓库适配性**：**4**。`parseScenes` 已保留「可用机位」列（[js/consistency.js L132](file:///workspace/TelaCanvas/js/consistency.js#L132)、L151），`shotAnchorLine` 已把场景锚点注入每镜（L236-L250），`AUDIT_CODES` 只有 7 条且**没有轴线**（L252-L260）；加一条规则即可复用现有 `auditPanelHtml` 展示（[js/app.js L1068-L1076](file:///workspace/TelaCanvas/js/app.js#L1068-L1076)）。
- **落地成本**：低（1 条规则 + 场景卡约定 + 提示词一句）。
- **风险局限**：中文方向词歧义大（「画面左侧」/「向左走」/「从右入画」）；空镜与主观镜天然无视线；规则易误报，必须留「本镜有意越轴」的豁免标记；真正的判定要看画面，文本只能抓「没写」。
- **与既有条目的区别**：L6 只在提示词里要求模型自查轴线，没有判定；L16 的规则表不含轴线；L91 把轴线变成**可计算字段 + 规则码**，并把越轴从「错误」改成「需声明」。
- **结论**：**采纳**（规则 + 场景卡约定，配 L16 的检查面板）。

---

## L92 30° 规则与跳切（30-degree rule / jump cut）

- **名称/出处/年份**：30° 规则（同主体相邻两镜机位至少变化 30°，否则成 jump cut）；San José 州立大学《Film Form, Part IV: EDITING》讲义、UAL《The Attentional Theory of Cinematic Continuity》（含 30° 规则与 jump cut 的经典表述）、Yale《Film Analysis》「jump cut」词条。
- **解决的问题**：AI 分镜很容易连续两镜写「同一机位同一景别」，剪起来就是跳切；现有规则只查文本复制（`DUPLICATE` 比对前 16 字，[js/consistency.js L309-L321](file:///workspace/TelaCanvas/js/consistency.js#L309-L321)），查不出「构图相同但文字不同」。
- **核心思路**：用「景别词 + 机位/角度词 + 主体朝向」三元组近似判断相邻镜是否只差 <30°；若景别相同且无角度变化词，报 `jump-cut` 风险，提示改机位或改景别。
- **依赖**：无（中英词表）。
- **对本仓库适配性**：**2**。仓库没有机位角度数据（video 节点只有 `aspect/mp/seconds`，[js/board-graph.js L134](file:///workspace/TelaCanvas/js/board-graph.js#L134)），运镜是自由英文；本机实验 C 组还证明**切点帧差无法区分「好 match」与「坏跳切」**，只能靠文本词表，误报率不可控。
- **落地成本**：低（词表 + 规则），但标定成本高。
- **风险局限**：词表覆盖不了「同侧 45° 摇」这类合法变化；蒙太奇式跳切会被误杀；中英混写要两套词表。
- **与既有条目的区别**：L16 的 `duplicate` 只查文字复制；L92 查的是「构图近似导致的跳切风险」；也不重复 L36（成片接缝检测，属于物理瑕疵）。
- **结论**：**试验**（先在一份真实分镜上量误报率，再决定是否进默认规则）。

---

## L93 动作匹配 / match cut（cut on action）

- **名称/出处/年份**：match on action / matched exit-entrance、graphic match；UAL《The Attentional Theory of Cinematic Continuity》（match-action 的注意机制与「切点落在动作发起处」）、Yale《Film Analysis》（cut-in / cut-away、eyeline）、Oklahoma 州立教材（overlapping / elliptical editing）。
- **解决的问题**：分镜每镜独立生成，「手伸向门把」下一镜「门已开」，中间动作缺一段，剪起来是跳的；提示词只写了一句「上一镜的落点要能接下一镜起点」（L31），没有检查。
- **核心思路**：相邻镜做「落点—起点」配对：抽上一镜末句与下一镜首句的动作/持物/朝向，要求共享至少一个动作名词或状态词；不匹配则提示补过渡镜或改写下一镜首句。
- **依赖**：无。
- **对本仓库适配性**：**3**。文本可做；但本机实验 C 组显示切点帧差对 match 与 jump 都是 0.57，**画面层无法自动判定**，只能做文本配对 + 人工看首尾帧（`export_frame` 已有，[media_cli.py L193-L225](file:///workspace/TelaCanvas/media_cli.py#L193-L225)；`/prod/frame` [server.py L594-L612](file:///workspace/TelaCanvas/server.py#L594-L612)）。
- **落地成本**：低（纯函数 + 首尾帧对照入口）。
- **风险局限**：中文动词同义（推/递/塞）需要词表；AI 单镜内部动作常不完整，配对通过也不代表生成正确；跨场不能要求配对。
- **与既有条目的区别**：L16 查「有没有写角色/服装/光向」，不查**镜间动作落点**；L36 查成片接缝的物理瑕疵；L93 查叙事动作是否连续。
- **结论**：**试验**（文本配对先上，帧对照只做人工入口）。

---

## L94 场 / 序列结构（进入—升级—退出）与场景预算

- **名称/出处/年份**：scene / sequence 结构（analytical editing 的 whole-part-whole；sequence 为同一目标下数场升级）；量化参照为北京大学文化产业研究院邱章红对《间接伤害》的统计（105 分钟 / 2263 镜 / 131 场 / 5 序列 → 平均镜长 3 秒、平均场长 48 秒、平均序列 21 分钟）；Oklahoma 州立教材 Editing 章。
- **解决的问题**：现有规划只到「三幕 + 节拍 + 总镜数」（`planLongVideo`，[js/story-plan.js L55-L83](file:///workspace/TelaCanvas/js/story-plan.js#L55-L83)），没有「场」这一层；10 分钟按 5 秒/镜是 120 镜，但没人知道该分几场、每场几镜、每场有没有转折。
- **核心思路**：场是「目标—阻力—选择—结果」的最小单位，序列是同一目标下 3–5 场的升级；按 48 秒/场估算 10 分钟约 12–13 场、每场 9–10 镜，正好逼近 8 镜/批上限，因此**分批单位应是「场」而不是「8 镜」**。
- **依赖**：无。
- **对本仓库适配性**：**4**。`parseBeats` 已产出「幕-节拍｜地点·时段｜秒数｜变化」（[js/director.js L259-L287](file:///workspace/TelaCanvas/js/director.js#L259-L287)），`parseScenes` 已有场号（[js/consistency.js L126-L156](file:///workspace/TelaCanvas/js/consistency.js#L126-L156)）；缺的只是「场级预算 + 每场转折检查」纯函数。
- **落地成本**：低。
- **风险局限**：48 秒是单部影片统计而非规范；AI 片常用 5–10 秒镜头，场长分布会不同；「转折」判定仍要靠 LLM 或人。
- **与既有条目的区别**：L1 是 logline→节拍的分层生成，L2 是三幕时长占比，L84 是跨场叙事 rubric；L94 补的是**场/序列这一级的预算与结构检查**，并给出「按场分批」的工程结论。
- **结论**：**采纳**（预算与检查进 proposal；「按场分批」作为实现建议，不改渲染器）。

---

## L95 转场语法（淡入淡出 / 叠化 / 擦除 / J-L cut）

- **名称/出处/年份**：转场语法；Oklahoma 州立教材 Editing 章（cut / dissolve / fade-in/out / wipe 的语义）、Yale《Film Analysis》（dissolve / iris / superimposition）、Adobe Premiere 与 Apple Final Cut Pro 官方文档（J-cut / L-cut 即 split edit）、Ohio State《Close-Ups》Sound and Editing 章。
- **解决的问题**：现在成片只有硬切：`build_render_plan` 把每段 `concat` 起来（[render_planner.py L424](file:///workspace/TelaCanvas/render_planner.py#L424)），剪辑台只传 `{id,start,end,path}`（[js/app.js L3633-L3638](file:///workspace/TelaCanvas/js/app.js#L3633-L3638)），没有任何转场字段；而「十年后」「同一时刻另一地」这类叙事需要淡入淡出、叠化与声音先入。
- **核心思路**：转场是语法不是特效：cut=同时同地、dissolve=时间省略或情绪连接、fade=段落结束、J/L cut=声音先于/晚于画面；要落地必须由渲染器支持 `xfade`/`afade`，或由生成端把转场烧进镜头首尾。
- **依赖**：ffmpeg `xfade`/`fade`/`afade`（自带），但要改渲染命令与剪辑台数据。
- **对本仓库适配性**：**2**。`/prod/render` 契约被冻结（round-3/6/7 反复强调不得改），`clipList` 形状固定为 `{id,start,end,path}`（[js/takes.js L105-L125](file:///workspace/TelaCanvas/js/takes.js#L105-L125)），音频与视频同段同长（render_planner L405-L422 用同一个 `duration` 做 `apad/atrim`），**J/L cut 在当前数据结构里无法表达**。
- **落地成本**：中高（渲染器 + 数据模型 + 前端）。
- **风险局限**：`xfade` 会重编码且改变总长，接缝与时长对账要重算；AI 单镜首尾帧不可控，叠化可能叠出鬼影；淡入淡出能被 4 fps 亮度曲线廉价检出（本机实验 B：淡入 24.9→121.9、无淡变稳定 120–122），但「检出」不等于「生成」。
- **与既有条目的区别**：L36 是「成片接缝检测」（找瑕疵），L95 是「转场语法根本没有表达通道」；L48–L61 讨论时间线与导出格式，没有讨论转场语义。
- **结论**：**观望**（MVP 只在分镜提示词里允许「首帧/末帧为黑」这类可烧录转场，不改渲染契约）。

---

## L96 节奏曲线（镜头长度分布，而非平均镜长）

- **名称/出处/年份**：cinemetrics 的镜头长度分布与节奏曲线；Yuri Tsivian《"What Is Cinema?" An Agnostic Answer》（Critical Inquiry，2008）明确指出 ASL 只能做影片间比较、看不到片内起伏，cinemetrics 逐镜存长度并画「涨落」；重庆邮电大学学报（2023）用 ASL 与镜头长度分析诗意纪录片；南京大学计量电影学作业（《银翼杀手》ASL 6.1 s、中位数 4.1 s、最长 65.6 s、最短 0.3 s）。
- **解决的问题**：L3 把 ASL 当规划常数（总秒数 / 平均镜长），但成片节奏是分布：高潮段应更短、段落收尾应更长；只看平均值会把「全程 5 秒」当成合理。
- **核心思路**：用每镜时长序列算 6 个量——ASL、中位数、极差、最长/最短、前/中/后三分段 ASL、连续短镜（≤2 s）计数；把它们与幕/场对齐，检查高潮段 ASL 是否显著低于建置段。
- **依赖**：无（规划值即可；实测值需 ffprobe）。
- **对本仓库适配性**：**4**。分镜时长在 `p.seconds`（[js/board-graph.js L134](file:///workspace/TelaCanvas/js/board-graph.js#L134)）与剪辑入出点 `trims`（[js/board-graph.js L432-L434](file:///workspace/TelaCanvas/js/board-graph.js#L432-L434)）里都有，`clipList` 已带 `start/end`；但前端拿不到**实测**时长，`/prod/budget` 只回聚合 `duration` 与 `clips` 计数（[render_planner.py L313-L327](file:///workspace/TelaCanvas/render_planner.py#L313-L327)）。
- **落地成本**：低（纯函数 + 一条曲线/柱状图）。
- **风险局限**：规划时长 ≠ 引擎实际产出（引擎可用时长未探测，L3 已注明）；AI 镜头多为 5 秒整，分布天然平坦，曲线会「看起来合格」；用规划值做节奏评审有自证倾向。
- **与既有条目的区别**：L3 只给平均值与镜头数；L96 评的是**分布与段落间变化**，并明确区分「规划曲线」与「实测曲线」。
- **结论**：**采纳**（先做规划曲线；实测曲线等 `/prod/budget` 增可选字段再说）。

---

## L97 色彩脚本（color script）与光影连续性

- **名称/出处/年份**：color script / color keys；Pixar 生产流程公开材料（Khan Academy「Master Lighting」：每个场景挑几个镜头画 color keys，定光向、光色、大气与明度结构；CGW 对《Toy Story 3》lighting 的报道：color script → color keys → master lighters）、Production Designers Collective 访谈、To The Cut 实用指南（为地点/关系/心境分配颜色，并刻意让某色稀缺）。
- **解决的问题**：场景卡只有「光向与主色」一列（[js/consistency.js L132](file:///workspace/TelaCanvas/js/consistency.js#L132)），没有全片色彩走向；`auditShots` 只查「有没有写光」（`NO_LIGHT`，L349-L351），不查光向/色温是否与上一镜冲突。
- **核心思路**：用一张「场号 × 时段 × 光源方向 × 色温 × 主色 × 情绪」表当 color script；逐镜检查画面描述里的时段/光向/色温词是否与表一致，跨场比较防止同一天内夜/日、冷/暖乱跳。
- **依赖**：无。
- **对本仓库适配性**：**4**。场景卡已解析 `time/light/props`（[js/consistency.js L126-L156](file:///workspace/TelaCanvas/js/consistency.js#L126-L156)），`shotAnchorLine` 会把「场景 + 光向」注入每镜（L236-L250）；缺的是「全片色彩表」这一层与色温词表。
- **落地成本**：低（新字段 + 2 条规则 + 一张表）。
- **风险局限**：中文色温词模糊（冷白/暖黄/夕照）；AI 生成对色温指令的遵从度有限；色彩脚本本质是美术判断，规则只能查「声明冲突」，查不出「不好看」。
- **与既有条目的区别**：L16 只查「本镜有没有写光向」，不看跨镜/跨场的光影走向；L97 引入**全片色彩表**与色温一致性规则。
- **结论**：**采纳**（见 `proposals/色彩脚本与光影连续性.md`）。

---

## L98 声音设计层次（环境声 / room tone / foley / 音乐 / 静音）

- **名称/出处/年份**：声音设计分层；BFI《Sound Design & Mixing Handbook》（Bournemouth 开放仓库：sound designer 统筹对白、Foley、Atmos 环境、音乐编辑与混音）、Ohio State《Close-Ups》Sound 章、Adobe「SFX for video」（ambience / room tone / footsteps 标签与淡入淡出）、CHI 2026《SoundStager》（on/off-screen、diegetic/non-diegetic 与 soundmark / archetype 分层）。
- **解决的问题**：参考素材里「音频只读备注」（[js/app.js L775](file:///workspace/TelaCanvas/js/app.js#L775)），`/prod/mix` 只接旁白 + 一条 BGM + ducking + loudnorm（[server.py L734-L738](file:///workspace/TelaCanvas/server.py#L734-L738)），没有环境声 / room tone / foley 的输入与层级；静音也不是可设计的叙事手段。
- **核心思路**：把声音拆成 5 层——对白（已有）、环境底噪（room tone，全片连续）、环境事件（按场）、foley（按镜）、音乐（按段落），静音作为「抽掉环境底噪」的显式状态；每层独立增益与 ducking 规则。
- **依赖**：ffmpeg `amix` / `volume` / `adelay`（自带）。
- **对本仓库适配性**：**3**。`/prod/mix` 已有 ducking/loudnorm 骨架（L722-L782），但加 3 层意味着改 mix 请求结构与 `_mix_command`；对白这层已被 L37–L47 占满，环境/foley 没有任何数据入口。
- **落地成本**：中（mix 扩展 + 层级 UI + 多轨对账）。
- **风险局限**：多层 `amix` 会互相掩蔽，响度目标（-16/-23/-27，待决策第 12 项）未定；AI 生成视频自带音频（`audio_mode: "generate"`，[js/board-graph.js L214](file:///workspace/TelaCanvas/js/board-graph.js#L214)），与外部环境声会打架；静音段会被 `silencedetect` 判成缺陷（L78），需要白名单。
- **与既有条目的区别**：L37–L47 是「对白驱动」的 TTS/口型/字幕/混音链路；L98 是**非对白层**（环境/拟音/音乐/静音）的设计与数据模型，并指出「静音」与现有审片规则冲突。
- **结论**：**试验**（先只做「环境声一层 + 静音标记」，不动多轨）。

---

## L99 previz / animatic（静帧 + 时长先做动态分镜）

- **名称/出处/年份**：animatic / previs；文化和旅游部行业标准 **WH/T 105-2024《三维动画镜头预演制作流程规范》**（2024-12-11 发布、2025-03-11 实施，全国标准信息公共服务平台可查）、北京电影学院「可视化动态预览」文章（Previz / Pitchviz / Techviz / Postviz 分类）、上海交大 ICCI 讲座、Autodesk「What Is Previs?」、Adobe「Animatics」、MIT《The Moviemaker's Workspace》。
- **解决的问题**：现在从分镜直接进视频生成，5 秒 × 120 镜的节奏问题要到成片才发现；单帧导出（`/prod/frame`）只用来审片，没有被用来「先看节奏」。
- **核心思路**：先用每镜一张关键帧 + 规划时长拼成 animatic（静帧按秒数停留、可加临时配音/音乐），确认节奏与转场后再烧视频；animatic 是「时间轴上的分镜」，不追求画质。
- **依赖**：ffmpeg（静帧 loop + concat）；单帧导出已有。
- **对本仓库适配性**：**3**。`export_frame`（[media_cli.py L193-L225](file:///workspace/TelaCanvas/media_cli.py#L193-L225)）与 `/prod/frame`（[server.py L594-L612](file:///workspace/TelaCanvas/server.py#L594-L612)）已能按比例抽帧，`sample_frames` 默认抽 3 帧（[media_cli.py L163-L191](file:///workspace/TelaCanvas/media_cli.py#L163-L191)）；但 `/prod/render` 只接受视频（`_validate_clips` + `probe_video`，[render_planner.py L376-L400](file:///workspace/TelaCanvas/render_planner.py#L376-L400)），图片拼时间轴需要新只读路由或先转成短静帧视频。
- **落地成本**：中（新只读路由，或纯前端 canvas 预览）。
- **风险局限**：静帧节奏与真实运镜节奏不同，容易「animatic 通过、成片不对」；每镜取首帧还是中帧会影响判断；WH/T 105-2024 是三维动画流程标准，只能借流程不能借指标。
- **与既有条目的区别**：L16/L36 都是「文本/成片」检查，L99 是**生成前的时序预演**；L48–L61 的时间线编辑的是已生成素材，不是预演。
- **结论**：**试验**（先做「前端静帧播放器」：不入库、不调渲染）。

---

## L100 场记 / script supervisor（场号镜号规范、连续性记录、补拍）

- **名称/出处/年份**：script supervisor / continuity log；Adobe《Shooting scripts》（场记记录连续性、哪条 take 台词最好、哪些需要 pickup）、StudioBinder《How to Use a Film Slate》（scene / take / roll 的 Head ID）、Timecode Log Sheets 说明（同场换机位用 27A / 27B / 27C 标号）、scriptease 场记模板（beats / wardrobe / hero props / screen direction / eyelines / resets）、汉典「场记」词条与影视工业网场记单模板（镜号 / 次数 / 景别 / 方法 / 长度）。
- **解决的问题**：画布里「镜头 N」是拆镜顺序（[js/director.js L455](file:///workspace/TelaCanvas/js/director.js#L455)），场号来自场景卡（`s.sceneId`，L459），但两者没有稳定的「场-镜」编号；take 上没有景别、机位、连续性备注，返工时不知道要接哪一版、哪一件道具。
- **核心思路**：用 `场号-镜号` 两级编号（同场加机位字母），take 上补场记字段——景别、机位侧、视线、持物、服装状态、连续性备注、pickup 标记；剪辑台按场号分组、按镜号排序。
- **依赖**：无。
- **对本仓库适配性**：**5**。`take` 已有 `{path,url,at,seed,verdict}`（[js/takes.js L59-L74](file:///workspace/TelaCanvas/js/takes.js#L59-L74)），`sceneId` 与 `s.shot` 都在（[js/director.js L431-L459](file:///workspace/TelaCanvas/js/director.js#L431-L459)）；只缺字段与展示，不动 `clipList` / `/prod/render`。
- **落地成本**：低（字段 + 分组 UI + 导出）。
- **风险局限**：场记字段靠人填，AI 托管时容易空；编号一旦改会与旧画布 `s.shot` / `n.shots` 顺序错位，需要兼容读取；字段过多会让节点更高。
- **与既有条目的区别**：L85 解决「哪条 take 最好」（circle take / pick），L100 解决「怎么编号、记什么、返工接哪一条」；L53 是幕/场分组浏览，L100 是场记数据规范。
- **结论**：**采纳**。

---

## L101 自动景别 / 运镜识别（SGNet / LWSRNet）

- **名称/出处/年份**：镜头类型自动分类；SGNet《A Unified Framework for Shot Type Classification Based on Subject Centric Lens》（arXiv:2008.03548，MovieShots 46K 镜）、LWSRNet《A lightweight weak semantic framework for cinematographic shot classification》（Scientific Reports 13:16089，2023；FullShots 27K 镜 / 19 部影片，景别 6 类 + 运镜 8 类，依 Arijon《Grammar of the Film Language》）。
- **解决的问题**：想知道成片每一镜到底是什么景别/运镜，用来核对分镜与成片是否一致、统计覆盖与节奏。
- **核心思路**：用 CNN / 3D-CNN 对每镜分类景别与运镜；训练数据是电影镜头的人工标注。
- **依赖**：PyTorch + 权重 + GPU；数据集不随包发布。
- **对本仓库适配性**：**1**。宿主是「单进程 Python + 无 GPU」定位（ARCH 第 1 节），仓库不装权重；本轮环境连 Pillow / aiohttp 都没有，更不可能跑 torch。
- **落地成本**：不可行（宿主内）。
- **风险局限**：模型在 AI 生成素材（畸变、非标准构图）上的泛化未知；分类正确也不等于覆盖合理。
- **与既有条目的区别**：L77/L89 是「质量/分布」指标，L101 是「镜头属性」分类；L90 用文本清单替代它，不需要视觉模型。
- **结论**：**放弃**（宿主内）；若确需，外置到 Studio/GPU 服务，只回 `{shot, scale, movement}`。

---

## L102 纵深调度与走位（deep / planar staging）

- **名称/出处/年份**：blocking / staging；影视工业网《纵深调度的几种手法》（前景↔后景移动的三种拍法：固定机位、摇摄、移动摄影）、牛片网《电影镜头入门》（deep staging 与 planar staging，角色间距强调纵深）、豆瓣剧组常用语（横向/纵深/斜向/上下调度）、InformIT《Shots and Shot Plans》（master shot 与 staging）。
- **解决的问题**：分镜只描述「主体位置 + 一个动作」（L30），没有走位与前后景关系；同一场戏全是平面构图，AI 生成容易「两人并排站」。
- **核心思路**：在分镜提示词里显式写调度类型（纵深/平面）、起止位置（前景→后景）与一个可拍的位移；场景卡补「可用表演区」。
- **依赖**：无。
- **对本仓库适配性**：**3**。`STORY_SKILL.board` 已要求「起始构图、主体位置、一个关键动作」（[js/director.js L30](file:///workspace/TelaCanvas/js/director.js#L30)），场景卡有陈设与机位（[js/consistency.js L132](file:///workspace/TelaCanvas/js/consistency.js#L132)），但没有前后景/表演区字段；文本可加，画面遵从度未知。
- **落地成本**：低（提示词一句 + 场景卡可选列）。
- **风险局限**：运镜与走位同时写会让模型顾此失彼；「从前景走到后景」这类连续位移在 5 秒单镜里常失败；会与「接镜模式」锁死运镜冲突（[js/director.js L474-L479](file:///workspace/TelaCanvas/js/director.js#L474-L479)）。
- **与既有条目的区别**：L90 管景别与覆盖，L102 管**镜内空间调度**（人物与摄影机在场景里的走位）；L16 不查走位。
- **结论**：**试验**（只加分镜提示词一句 + 场景卡可选列，先看 10 镜样片）。
