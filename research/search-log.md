# search-log · 长篇 AI 视频调研

- 轮次：1
- 方向：叙事规划（长片叙事结构、分镜/镜头规划、story-to-shot 拆解）
- 规范：一手来源优先；二手来源需交叉验证；未找到也要记录；不凭记忆断言论文/产品存在。
- 时间均为 Asia/Shanghai（2026-12-15 凌晨），分钟级近似，按执行顺序记录。

## 搜索记录

| # | 时间 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 00:45 | arxiv hierarchical story planning long-form video generation shot decomposition LLM | https://arxiv.org/html/2606.07649v1 | 论文（HTML 全文，搜索摘要） | ViMax 把「长故事」定义为 3–4 场 12–16 镜，中篇 2 场 8–10 镜，用于评估跨镜一致性 | 中（2026 预印本，仅摘要片段，未读全文） |
| 2 | 00:45 | 同上 | https://arxiv.org/html/2401.09414v1/ | 论文（Vlogger，2024） | LLM Director 先用渐进式脚本范式把故事转成含「场次 + 每场时长」的脚本，再设计角色参考图 | 中高（有编号与章节结构，未独立复现） |
| 3 | 00:45 | 同上 | https://arxiv.org/html/2605.26525 | 论文（ReCA，2026） | 多镜头长视频失败的主因是「上下文分配」而非上下文长度，提出递归分解 + 结构化状态传递，评测 3–5 分钟 | 中（预印本，摘要与设定可读） |
| 4 | 00:45 | 同上 | https://arxiv.org/pdf/2412.02259v3.pdf | 论文（VideoGen-of-Thought，2024） | 给定镜头数 N，先生成 N 条镜头描述草稿，再按五维电影约束（角色/背景/因果/运镜/光照）逐镜扩写并自校验 | 中高（公式与算法可见） |
| 5 | 00:45 | 同上 | https://arxiv.org/html/2508.18781v2 | 论文（AniME，2025） | 多智能体：Director Agent 拆任务、分派、质检并维护全局素材库 | 中（仅摘要片段） |
| 6 | 00:46 | github storyboard shot splitting LLM node canvas long video workflow | https://pypi.org/project/penshot/0.3.7/ | 开源包/产品（PyPI） | PenShot 多智能体把任意剧本拆成「适配 T2V 模型时长」的镜头单元，输出含 duration 的 JSON 提示词片段 | 中高（包元数据与 README，2026 发布；未安装验证） |
| 7 | 00:46 | 同上 | https://nodaro.ai/docs/nodes/video/story-to-video | 产品官方文档 | Story→Video 节点八阶段：剧本、角色、道具、场景、镜头表、场景图、带音频动画、终剪，逐阶段暂停审批 | 中（商业产品文档，未验证实现） |
| 8 | 00:46 | 同上 | https://nodetool.ai/ai-video-editor | 产品官方页 | 代理生成分镜、按所选模型逐镜生成、组装多轨时间线，可单镜重做 | 中（产品页） |
| 9 | 00:46 | AI 长视频 生成 分镜 叙事 连贯 方法 2026 | https://m.eeworld.com.cn/news_mp/QbitAI/a424332.jspx | 媒体转述（量子位，CVPR'26 论文解读） | OneStory 把多镜头生成表述为 next-shot generation，用帧选择做跨镜记忆 | 中（二手解读；一手应为 CVPR 论文，未定位） |
| 10 | 00:46 | 同上 | https://www.bfa.edu.cn/isa/info/1025/1183.htm | 高校研究机构文章（北京电影学院） | 电影级 AI 工具链实践：分镜按镜头类型选不同生成/增强栈，强调可迭代与质量递进 | 中高（机构文章） |
| 11 | 00:46 | 同上 | http://sh.people.com.cn/n2/2026/0713/c134768-41637589.html | 新闻（人民网上海） | 上海交大「世界叙事模型」：把剧本/分镜/参考图转成场景几何、动作动线、运镜、灯光的结构化参数序列 | 中（新闻转述，产品/论文未亲验） |
| 12 | 00:46 | 同上 | https://arxiv.org/pdf/2512.23222.pdf | 论文（UniMAGE，2025/2026 预印本） | 统一导演模型：剧本结构 = 全局描述 G + 逐镜内容 C + 关键帧 F，支持续写 | 中高（PDF 正文可读） |
| 13 | 00:47 | 大模型 剧本 自动拆分 分镜 提示词 工程 实践 | https://dramacanva.com/zh/blog/duanju-juben-chaifen-guize | 社区/厂商博客 | 60–90 秒竖屏短剧拆 10–14 镜（12 镜模板），重点镜 2.5–3.5 秒；少于 8 镜易面部/肢体漂移，多于 16 镜工程量陡增 | 中（经验规则，与 #15 #17 交叉一致） |
| 14 | 00:47 | 同上 | https://developer.aliyun.com/article/1780717 | 社区（阿里云开发者） | 本地 GGUF 剧本解析 Agent 输出含「镜头描述、提示词、时长、角色参考图路径」的结构化 JSON 分镜 | 中（代码片段可见） |
| 15 | 00:47 | 同上 | https://aws.amazon.com/cn/blogs/china/story2video-technology-practice-text-launch-video-aigc-pipeline/ | 厂商官方博客（AWS） | Story2Video Pipeline：每镜需含字幕、画面、运镜、音频类型、角色、台词、情绪、时长 | 中高（官方技术博客） |
| 16 | 00:47 | average shot length film editing shots per minute data study | https://stephenfollows.com/p/how-many-shots-are-in-the-average | 行业数据研究（Stephen Follows） | 1990–2015 平均镜长 4.3 秒，2020s 约 4.1 秒；镜头数较 1930s 约增 2.8 倍 | 中高（可复核的统计口径） |
| 17 | 00:47 | 同上 | https://cinemetrics.uchicago.edu/article/32a49136-82f9-4c57-bf6f-93bdfdd8f99f | 学术数据库（Cinemetrics，芝加哥大学） | ASL = 片长秒数 / 镜头数，是电影研究通用度量，可用于跨片比较 | 高（学术机构方法说明） |
| 18 | 00:47 | 同上 | https://www.pdfdrive.com/download.pdf?id=187242595 | 会议论文（Computational Collective Intelligence） | 不同体裁每镜头数差异极大（新闻 11.58、纪录片 5.96、动作 36.67 每分钟），说明「每镜秒数」应按体裁配置 | 中（片段，来源为转载 PDF） |
| 19 | 00:48 | ComfyUI 长视频 分镜 批量 生成 工作流 一致性 | https://docs.comfy.org/zh/tutorials/video/ltx/ltx-2-5 | 官方文档（ComfyUI） | LTX-2.5 新增原生多镜头：一次生成多个连接镜头，切点间保持角色/环境/光影/声音一致 | 高（官方文档） |
| 20 | 00:48 | 同上 | https://cloud.tencent.com/developer/article/2723034 | 社区（腾讯云开发者） | 影视级落地流程：结构化分镜 → 关键帧 → ControlNet/IP-Adapter 锁人物 → 图生视频单镜 → 插值/平滑 → 后期剪辑 | 中（经验文章） |
| 21 | 00:48 | 同上 | https://www.runcomfy.com/zh-CN/comfyui-workflows/h3md-director-comfyui-multi-shot-video-multi-person-swap | 工作流市场页 | H3MD Director 工作流：提示/参考/音频规划多镜头，快速预览，再做受控替换 | 低（商业工作流页，未验证） |
| 22 | 00:48 | 三幕结构 节拍表 分镜 时长 分配 方法 | https://www.bfa.edu.cn/cfsi/info/1035/1070.htm | 高校研究机构（中国电影编剧研究院） | 三幕时长划分示例：第一幕建置、第二幕发展-对抗、第三幕结局-解决 | 中高（机构文章） |
| 23 | 00:48 | 同上 | http://news.qq.com/rain/a/20220921A08ZVB00 | 媒体（腾讯新闻） | 引麦基：三幕时间占比约 3:7:2，第一幕须完成激励事件 | 中（二手转述，与 #24 一致） |
| 24 | 00:48 | 同上 | https://blog.sina.cn/dpool/blog/s/blog_4ce0a6f80102e730.html | 个人博客（转载麦基《故事》） | 120 分钟片中第一幕 25%、第二幕 60%、第三幕不超过 20 分钟 | 中（转述经典著作，与 #23 互相印证） |
| 25 | 00:49 | storyboard shot list script breakdown open source github pipeline（限定 github.com） | https://pypi.org/project/penshot/0.3.7/ | 开源包（重复命中 #6） | 同上；GitHub 域名限定未返回仓库主页，只有聚合页 | — |
| 26 | 00:49 | 同上 | https://www.npmjs.com/package/flow-prompt-studio | 开源包（npm） | `fps parse` 解析场次/角色/台词统计，`fps production-pack` 产出 Veo/Flow 镜头文件、提示词、参考与连续性 | 中（包页，未安装） |
| 27 | 00:49 | 同上 | https://www.bottlerocketcontent.com/open-shot-designer-free-production-planning-tool/ | 行业媒体 | Open Shot Designer：开源浏览器工具，平面调度一次生成镜头表/分镜/日程/通告 | 低（媒体转述，工具未验证） |
| 28 | 00:49 | Dramatron hierarchical story generation logline characters scenes LLM screenplay | https://arxiv.org/abs/2209.14958 | 论文（arXiv，2022） | Dramatron 用提示链分层生成：logline → 角色/地点/情节大纲 → 节拍/场景 → 对白，15 位从业者用户研究 | 高（摘要页已抓取，作者/日期/编号可核） |
| 29 | 00:49 | 同上 | https://dl.acm.org/doi/fullHtml/10.1145/3544548.3581225 | 论文（CHI 2023 正式版） | 明确三层抽象：logline、角色+情节大纲+地点、对白；层间保持语义一致 | 高（ACM 正式发表） |
| 30 | 00:49 | 同上 | https://arxiv.org/html/2604.21253 | 论文（2026 预印本） | 图结构推理做复杂叙事规划，人工评测 5 维度 | 低（仅摘要片段，未读方法） |
| 31 | 00:50 | AI 短片 分镜表 镜头时长 总时长 控制 实践 工作流 | https://dramacanva.com/zh/blog/duanju-juben-chaifen-guize | 社区/厂商博客（重复） | 12 镜模板与 2.5–3.5 秒重点镜，用于控制总时长与节奏 | 中 |
| 32 | 00:50 | 同上 | https://flux-art.net/blog/zh/video/ai-shi-pin-de-fen-jing-jiao-ben-zen-me-xie-cong-jiao-ben-dao-cheng-pian-de-gong.html | 厂商博客 | 「三幕九镜」：每幕三镜，每镜一行五列（镜号/首帧/运动/时长档/衔接） | 中（方法可操作，未验证效果） |
| 33 | 00:50 | 同上 | https://aibook.ren/archives/ai-video-generation-basics | 社区教程 | 30 秒短片拆 3–5 镜，每镜只传递一个信息，配镜头表模板 | 中低（教程站） |
| 34 | 00:50 | 同上 | https://cloud.tencent.com/developer/article/2801664 | 社区（腾讯云开发者） | 分镜每镜记录画面/主体动作/景别/运镜/时长，建立提示词模板库提升可复现性 | 中 |
| 35 | 00:50 | ffmpeg concat demuxer large number of segments documentation（限定 ffmpeg.org） | https://ffmpeg.org/ffmpeg-formats.html | 官方文档（FFmpeg） | concat demuxer 用文本清单按序解复用，要求各文件流参数一致；另有 `outpoint` 指令 | 高（官方文档搜索结果） |
| 36 | 00:50 | 同上 | https://ffmpeg.org/ffmpeg-protocols.html | 官方文档（FFmpeg） | `concat:` 协议可把 URL1\|URL2\|… 当作单一资源顺序读取 | 高（官方文档） |
| 37 | 00:50 | 同上 | https://manpages.ubuntu.com/manpages//noble/en/man1/ffmpeg-formats.1.html | 官方手册镜像 | `ffconcat version 1.0` 必须为首行原文；`duration` 可显式指定每段时长 | 高（发行版手册） |

## 抓取/交叉验证记录

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 00:51 | WebFetch 论文摘要页 | https://arxiv.org/abs/2209.14958 | 成功。确认标题、作者（Mirowski/Mathewson/Pittman/Evans）、2022-09-29、Dramatron 分层与 15 人用户研究，摘要可直接引用 |
| 00:51 | WebFetch 包页 | https://pypi.org/project/penshot/0.3.7/ | 成功。确认 0.3.7 版本页存在；JSON 样例含 `duration: 4.2`、`model`、`negative_prompt`；文档自述「精确时长规划」 |
| 00:52 | WebFetch FFmpeg wiki | https://trac.ffmpeg.org/wiki/Concatenate | 失败（站点拒绝访问，错误码 8d404b6f）。改用 ffmpeg.org 官方文档与 Ubuntu 手册镜像，结论不变 |

## 未找到 / 局限

- 未找到专门针对「≥10 分钟单条 AI 视频」且给出可复现工程方案的同行评议论文；现有工作多为 3–5 分钟多镜头（ReCA 评测 3–5 分钟，Vlogger 为 vlog 级）。
- 未定位 OneStory 的一手论文页（只有媒体解读），因此 ledger 中仅作背景，不据此立项。
- 中文「12 镜/60–90 秒」规则来自厂商博客，属于经验值；已与 ASL 数据（#16/#17）及 30 秒 3–5 镜教程（#33）交叉，量级一致（约 5–8 秒/镜），但不宜当作硬标准。
- GitHub 代码仓库搜索未返回具体 repo 主页（域名限定下多为聚合/包页），故 GitHub 来源以 PyPI/npm 包页代替，可信度相应下调。
- 所有 Windows 专属链路（Studio 原生设置、Mie/SeedVR2 本地服务）未在 Linux 环境验证。

---

# 第 2 轮（round-2）· 角色与场景一致性

- 轮次：2
- 方向：跨镜身份/场景锚点（角色卡、场景卡、参考图 carry、首尾帧接镜、ID 注入、seed 锁定、一致性指标、多镜头原生模型）
- 规范：同第 1 轮；「编排层、不改模型、不训练」是适配性评分的硬约束。
- 时间：2026-12-15 01:02–01:05（Asia/Shanghai，分钟级近似）。

## 搜索记录

| # | 时间 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- |
| 38 | 01:02 | character consistency multi-shot AI video generation 2026 identity preserving reference images arxiv | https://arxiv.org/abs/2604.17195v1 | 论文（DreamShot，2026） | 支持 Reference-to-Shot 与「以上一镜帧续写」，用多参考角色条件 + Role-Attention Consistency Loss 约束参考与生成角色的注意力对齐 | 中高（摘要可读，方法与权重未复现） |
| 39 | 01:02 | 同上 | https://arxiv.org/html/2603.21299 | 论文（Mv²ID，2026） | 大角度人脸下的身份一致：多视角条件 + 区域掩码 + 解耦 RoPE，并自建身份一致/运动自然度指标 | 中（HTML 摘要片段） |
| 40 | 01:02 | 同上 | https://arxiv.org/abs/2611.32383 | 论文（2026） | 模块化管线：LoRA 角色 + ControlNet 姿态 + IP-Adapter 身份迁移，再用 Best-of-K 重排与「身份记忆」自动挑最一致帧 | 中（摘要，仅图像级） |
| 41 | 01:02 | 同上 | https://arxiv.org/pdf/2607.21027v1.pdf | 论文（GroupVideo，2026） | 多身份定制 T2V：视觉通道扩展 + 语义 perceiver 融合 ID embedding + ID 定位模块，解决多角色身份混淆 | 中（PDF 摘要与方法段） |
| 42 | 01:02 | 同上 | https://arxiv.org/abs/2606.16184 | 论文（CoTriSyGen / EvoState，2026） | 把多镜长视频表述为闭环「视觉-文本-记忆」协同：实体中心的可变视觉状态记忆，镜内重生成 + 镜间改写后续提示词 | 高（摘要页已抓取，作者/编号/日期可核） |
| 43 | 01:02 | video generation identity consistency evaluation metric face embedding CLIP similarity benchmark | https://arxiv.org/pdf/2505.11425 | 论文（Face Consistency Benchmark，2025） | 用 ArcFace/Facenet/SFace 等 embedding 的余弦距离衡量跨帧人脸一致，分「对比代表帧」与「随机帧对」两种模式 | 高（正文含方法与实验设置） |
| 44 | 01:02 | 同上 | https://arxiv.org/html/2611.36824v1 | 论文（HumanCtrl-Bench，2026） | 人物可控性基准，覆盖单/多人参考条件生成与源视频编辑，拆成属性迁移、表演者绑定、源保持三维 | 中（片段） |
| 45 | 01:02 | 同上 | https://dl.acm.org/doi/10.1145/3821725.3821735 | 会议论文（BioVideo-Next，2026） | 传记视频框架用 ID/CLIP/FVD/Temp 四指标打分（ID 0.836），说明 ID 相似度已是通用汇报口径 | 中（表格片段，未读方法） |
| 46 | 01:02 | 同上 | https://arxiv.org/html/2505.23742v2 | 论文（MAGREF，2025） | 任意参考图生成视频：ID-Sim/Subj-Sim/Bg-Sim 分列评估主体与背景，遮挡引导做主体解耦 | 中（表格片段） |
| 47 | 01:02 | first frame last frame keyframe conditioning multi-shot video consistency FLF2V workflow 2026 | https://comfy.org/zh-CN/hub/workflows/wan-2-2-14b-first-last-frame-to-video-7016f027bcf1/ | 官方文档/工作流（Comfy） | Wan2.2 FLF2V 在扩散 t=0 与 t=1 施加边界条件，首尾帧作为真实基准，中间帧由其过渡 | 高（官方工作流页） |
| 48 | 01:02 | 同上 | https://arxiv.org/abs/2603.03646 | 论文（InfinityStory，2026） | 分镜指令含「关键帧 I2V 提示词 + 复用该场背景」，VBench Background Consistency 88.94、Subject Consistency 82.11 | 高（摘要页已抓取） |
| 49 | 01:02 | 同上 | https://ltx.io/blog/first-last-frame-ai-video | 厂商博客（LTX） | LTX-2.5 在 ComfyUI 内置 FLF2V 模板，首图作首帧引导、末图作尾帧引导 | 中高（厂商文档，与 #47 一致） |
| 50 | 01:02 | 同上 | https://arxiv.org/pdf/2611.38003 | 论文（Taomate-F1，2026） | 流式音视频生成从首帧到指定尾帧，指出 FL2VA 的「终点一致性 + 误差累积」难题 | 中（PDF 方法段） |
| 51 | 01:02 | AI 视频 角色一致性 参考图 角色卡 场景卡 工作流 2026 | https://fal.ai/learn/tools/ai-character-consistency | 厂商教程（fal） | 结论直白：把身份从提示词搬到「资产」——生成一张多角度 turnaround sheet，把裁切图喂给每个下游模型，复用足够多再上 LoRA | 中高（工程实践，与 #56 #57 交叉一致） |
| 52 | 01:02 | 同上 | https://arxiv.org/pdf/2612.00084v1.pdf | 论文（DramaFlow，2026） | 参考集分三层：常驻角色肖像/场景全景、幕级妆造与重打光背景、剧情驱动的临时变化；另有站位图自回归更新，消除越轴与位置跳变 | 中高（PDF 方法与公式可见） |
| 53 | 01:02 | 同上 | https://arxiv.org/pdf/2512.16954 | 论文（Lights, Camera, Consistency，2025） | 多阶段：剧本 → 每角色一致图 → 作为 I2V 锚点逐场生成；去掉视觉锚点后一致性分从 7.99 掉到 0.55 | 高（摘要页已抓取，数字明确） |
| 54 | 01:02 | 同上 | https://www.capcut.com/resource/how-to-keep-the-same-character-with-nano-banana-3 | 厂商教程（CapCut） | 每次新姿势/新场景都附加同一张角色原图作参考，是消费级工具的默认做法 | 中（产品教程） |
| 55 | 01:02 | 可灵 即梦 参考生视频 人物一致性 多图参考 官方文档 | https://kling.ai/quickstart/kling-4-model-user-guide | 官方文档（Kling 4.0） | 两条入口：Omni Reference 控制外观/风格/动作/运镜；Keyframes 用图钉住关键时刻在时间轴上的分布 | 高（官方用户指南） |
| 56 | 01:02 | 同上 | https://jimeng.jianying.com/tools/seedance-2-5 | 产品页（即梦 Seedance 2.5） | 宣称长镜头内保持人物身份、服装、光线、动作与场景细节，30 秒故事连贯；另支持参考视频控动作与局部编辑 | 中（厂商宣传页，无第三方复现） |
| 57 | 01:02 | 同上 | https://ir.kuaishou.com/zh-hans/node/11101/pdf | 上市公司公告（快手 可灵 O1） | 官方口径：O1 记忆主角/道具/场景，使主体特征在镜头变化中稳定，并支持多主体融合 | 中高（投资者关系 PDF，但属宣传口径） |
| 58 | 01:02 | 同上 | https://app.klingai.com/cn/dev/document-api/apiReference/model/motionControl | 官方 API 文档（可灵） | `element_list` 绑定主体库中的 `element_id`；同一请求仅支持 1 个主体，且只参考人物朝向 | 高（API 文档约束明确） |
| 59 | 01:02 | VBench subject consistency background consistency metric definition github | https://arxiv.org/pdf/2311.17982.pdf | 论文（VBench，2023） | 一致性维度用 CLIP/ViCLIP 特征相似度衡量外观与时间风格稳定 | 高（方法定义可见） |
| 60 | 01:02 | 同上 | https://arxiv.org/pdf/2411.13503 | 论文（VBench++，2024） | 16 个维度含主体身份不一致、运动平滑、时间闪烁等，并有人类偏好对齐数据 | 高（摘要） |
| 61 | 01:02 | 同上 | https://openaccess.thecvf.com/content/CVPR2026/supplemental/Zhou_PAI-Bench_A_Comprehensive_CVPR_2026_supplemental.pdf | 会议论文（PAI-Bench，CVPR2026） | 背景一致性公式：CLIP 帧特征与首帧/前帧的余弦均值，独立于前景运动 | 中高（补充材料公式） |
| 62 | 01:02 | 同上 | https://arxiv.org/html/2407.19205 | 论文（2024） | 参考图-视频主体一致性用 DINO 特征余弦；背景一致性用 CLIP 帧特征 | 中（二手引用 VBench 口径） |
| 63 | 01:02 | 分镜 一致性 检查 表 角色 服装 道具 场景 锚点 方法 | https://story2board.com/blog/storyboard-consistency-checklist-ai | 行业博客 | 检查表四轴：脸、服装、体型/剪影、地点陈设；每轴列常见失败（脸型/年龄/发变、外套颜色漂移、家具移动） | 中（经验清单，与 #64 #65 交叉一致） |
| 64 | 01:02 | 同上 | https://ciaro.pro/blog/ai-continuity-checklist-multi-shot-scene-planning | 行业博客 | 场景圣经固定角色名/身份描述/发型/妆造/体型与姿态线索，逐项勾选 | 中（经验清单） |
| 65 | 01:02 | 同上 | https://www.aifilmacademy.com/resources/workflows/ai-character-consistency | 行业机构（AI Film Academy） | 一致性不是魔法提示词而是生产系统：参考包随身、一次只改一个变量、不合格就拒收 | 中（机构方法页） |
| 66 | 01:02 | 同上 | https://act3ai.com/articles/keeping_continuity_ai | 产品博客 | 把「选角」结构化：角色目录存姓名/年龄/外形/声音/出场集数 + 参考图；服装作为独立结构挂到角色记录 | 中（产品方法，可操作） |
| 67 | 01:02 | seed locking reproducibility diffusion video generation same seed consistency effect | https://ltx.io/blog/how-to-use-seeds-in-ai-video | 厂商博客（LTX） | 种子控制初始噪声；视频里还影响运动模式与整段时间连贯，因此比图像更敏感 | 中高（厂商说明） |
| 68 | 01:02 | 同上 | https://runware.ai/docs/learn/seed | 官方文档（Runware） | 同种子+同提示+同参数可复现；固定种子后才能做单变量实验 | 高（API 文档） |
| 69 | 01:02 | 同上 | https://help.aliyun.com/en/model-studio/image-to-video-general-api-reference | 官方 API 文档（阿里云 Wan2.7-I2V） | `seed` 取 [0, 2147483647]，不传则随机；官方建议固定 seed 以提高可复现性 | 高（API 参考） |
| 70 | 01:02 | 同上 | https://longformstudio.app/articles/consistent-character-ai | 行业博客 | 反例：同种子+同提示只得到「相似的脸」而非同一张脸，改姿势/服装/光线后相似度会崩 | 中（与 #67 交叉，用于限制 seed 期望） |
| 71 | 01:02 | AI 视频 后期 换脸 修复 角色一致性 工作流 2026 | https://arxiv.org/html/2512.07951 | 论文（LivingSwap，2025） | 视频参考引导的换脸：关键帧注入目标身份 + 时间缝合，长序列保持身份 | 中（摘要） |
| 72 | 01:02 | 同上 | https://help.aliyun.com/en/model-studio/wan-animate-mix-api | 官方 API 文档（阿里云） | wan2.2-animate-mix 用一张图替换视频主角，保留原场景/光照/色调，用于后期角色替换 | 高（API 文档） |
| 73 | 01:02 | 同上 | https://arxiv.org/pdf/2605.17423 | 论文（Soap2Soap，2026） | Dual-Bridge：语言桥（结构化分镜 JSON）+ 视觉桥（场景/角色/关键帧锚点），按镜分配最小记忆包，验证代理闭环重生成 | 高（PDF 方法与架构段完整） |
| 74 | 01:02 | 同上 | https://www.magicboat.net/mobile/en/blog/repair-character-drift-face-swap | 行业博客 | 漂移修复流程：定位漂移镜 → 换脸 → 匹配纹理/噪声，按播放尺寸而非放大帧验收 | 中低（经验文章） |
| 75 | 01:02 | 可灵 主体绑定 custom elements 官方 API 文档 多主体 参考 | https://intl.cloud.tencent.com/zh/document/product/1300/83714 | 官方 API 文档（腾讯云 Kling 接入） | `reference_type` 取 `image_refer`（多图主体）或 `video_refer`（视频主体）；`element_id` 可在图生视频与 Omni 中复用 | 高（API 参数表） |
| 76 | 01:02 | 同上 | https://www.tencentcloud.com/ind/document/product/1300/83714 | 官方 API 指南（Kling） | 提示词用 `@ElementName` 引用主体以跨任务保持角色一致；主体名不可互为子串 | 高（API 指南） |
| 77 | 01:02 | 同上 | https://apicatbridge-api-instruction.apifox.cn/api-421207468 | 第三方 API 说明 | 主体创建需 1 张正面图 + 1–3 张不同角度参考图 | 中（第三方转述，与 #76 一致） |
| 78 | 01:02 | character turnaround sheet reference pack AI film production workflow best practice 2026 | https://www.screenweaver.ai/blog/ai-character-sheet-for-film | 行业博客 | 角色表要「随角色进入每一镜」：四视图 + 面部特写 + 纯色背景，且每个分镜都引用同一张 | 中（经验，与 #51 #79 一致） |
| 79 | 01:02 | 同上 | https://par2labs.com/resources/character-sheets-hold-an-ai-ensemble-together | 行业博客 | 四视图（正/四分之三/侧/背）而非三视图；群像用一张 lineup 图；检验方式是「同人换环境换光」 | 中（经验） |
| 80 | 01:02 | 同上 | https://domer.io/blog/ai-short-film-character-consistency-guide | 行业博客 | 区分「永远为真」与「有时为真」的外形特征，避免把可变特征当固定条件造成自相矛盾 | 中（经验，可转成数据结构） |
| 81 | 01:02 | AI 长视频 角色一致性 综述 2026 多镜头 身份漂移 | https://arxiv.org/pdf/2507.07202 | 综述（Long-Video Storytelling Generation，2025） | 现状：主流模型仅 5–16 秒；超过 16 秒就难保角色外观与场景布局；多主体长视频更差 | 高（综述摘要） |
| 82 | 01:02 | 同上 | https://openaccess.thecvf.com/content/CVPR2026/papers/Yang_Gloria_Consistent_Character_Video_Generation_via_Content_Anchors_CVPR_2026_paper.pdf | 会议论文（Gloria，CVPR2026） | 提出「内容锚点」：一组紧凑结构化的帧作为长期多视角外观参考，并用超集锚定与弱条件消除复制粘贴感 | 中高（论文正文片段） |
| 83 | 01:02 | 同上 | https://www.163.com/dy/article/LDTIPOT505118UGF.html | 媒体（网易） | 从业者现状：靠参考图册 + 人工修正，即便有图册，完美一致性成本仍高到只能挑「脸最稳的镜头」剪 | 中（二手报道，与 #81 互相印证） |
| 84 | 01:02 | 同上 | https://www.cinemadrop.com/blog/why-are-ai-videos-so-inconsistent | 行业博客 | 根因：模型不记忆，每段都是新采样；解法不是一句提示词，而是锁定条件 | 中（解释性文章） |
| 85 | 01:02 | AI 电影 场景一致性 场景卡 美术设定 工作流 参考图 背景 | https://arxiv.org/pdf/2601.03655v1 | 论文（VideoMemory，2026） | 动态记忆库分角色/道具/背景三库，逐镜检索或新建实体参考图 → 关键帧 → I2V，实体属性作键 | 高（PDF 方法完整） |
| 86 | 01:02 | 同上 | https://arxiv.org/pdf/2504.19894 | 论文（CineVerse，2025） | 两阶段：上下文场景规划（设定/角色/镜头描述）→ 微调 T2I 生成一致关键帧 | 中（PDF 片段） |
| 87 | 01:02 | 同上 | https://www.bfa.edu.cn/isa/info/1025/1183.htm | 高校机构（北京电影学院） | 工具链实践：图像端用 Midjourney/Nano Banana，视频端按镜头类型选不同模型，后期按镜头类型分栈增强 | 中高（机构文章，与第 1 轮 #10 同一来源） |
| 88 | 01:02 | 同上 | https://36kr.com/p/3932848679828873 | 媒体（36 氪） | 全 AI 长片的提示词工程公开：先画空间地图（门窗桌椅光源道具位置、人物与地标距离、摄影机在轴线哪侧）再写提示词 | 中（二手报道，方法具体可操作） |

## 抓取/交叉验证记录（round-2）

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 01:04 | WebFetch 论文摘要页 | https://arxiv.org/abs/2606.16184 | 成功。确认标题 CoTriSyGen、2026-06-15、作者 Yin/Peng/Li/Xiong/Lu；摘要含「实体中心可变视觉状态记忆」「镜内重生成 + 镜间改写」 |
| 01:04 | WebFetch 论文摘要页 | https://arxiv.org/abs/2512.16954 | 成功。确认 2025-12-17、Under Review；「去掉视觉锚点后一致性 7.99 → 0.55」为原文数字 |
| 01:04 | WebFetch 论文摘要页 | https://arxiv.org/abs/2603.03646 | 成功。确认 2026-03-04；VBench Background 88.94 / Subject 82.11；分镜指令含关键帧 I2V 提示词与背景复用 |

## 未找到 / 局限（round-2）

- **未找到**任何「不改模型、纯编排层」方案能给出可复核的跨镜身份一致性提升数字；现有量化结果（7.99、88.94 等）都绑定特定生成模型与自有数据。
- **未找到** Tela Studio 17860 的公开文档，`shots`（多镜头 JSON）参数的字段结构无法离线确认；本仓库 `video_submode` 枚举与 `shots: "多镜头 JSON"` 标签只能证明「参数存在」，不能证明「可用/语义」。
- **未找到** 中文一手来源说明「角色卡/场景卡」在工业化 AI 长片里的标准字段；中文语料多为教程与厂商页，只能作为实践佐证，字段设计需自定。
- 一致性评估的一手指标（ArcFace embedding、CLIP/DINO）全部依赖重模型；本仓库 `requirements.txt` 只有 aiohttp/psutil/Pillow，离线无法复现，故相关方法只能「观望」。
- 所有厂商宣称（Kling O1「记住主角」、Seedance 2.5「长镜头一致」）均为宣传口径，无第三方复现；不可当作已验证能力写入方案。
