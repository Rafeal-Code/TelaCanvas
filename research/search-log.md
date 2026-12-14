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

---

# 第 3 轮（round-3）· 时长扩展与分段渲染

- 轮次：3
- 方向：让成片 ≥10 分钟——单次 32 段上限的突破、分段/中间片拼接、音画与时间戳不漂移、转场与长镜头、渲染可续跑
- 规范：同前两轮；本轮额外要求「结论必须能在 `render_planner.py` / `media_cli.py` / `server.py` 现有结构内落地」，Windows 专属链路单独标注
- 时间：2026-12-15 02:02–02:09（Asia/Shanghai，分钟级近似）
- 检索次数：**16 次**（英文 8、中文 8），来源记录 50 条；另附本机 ffmpeg 实测 9 组（见本轮末「本机实测」）

## 搜索记录

| # | 时间 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- |
| 89 | 02:02 | ffmpeg concat demuxer vs filter_complex concat long video many segments timestamp audio sync pitfalls | https://ffmpeg.org/ffmpeg-formats.html | 官方文档（FFmpeg formats） | concat demuxer 会调整时间戳使每个文件紧接上一个结束处；**用文件 duration 推算下一段起点，duration 不准（码率估算/截断）就会产生瑕疵**；另有 `outpoint`（排他）指令 | 高 |
| 90 | 02:02 | 同上 | https://manpages.ubuntu.com/manpages//noble/en/man1/ffmpeg-formats.1.html | 官方手册镜像 | 同上条文可复核：「timestamps in the files are adjusted so that the first file starts at 0 and each next file starts where the previous one finishes」 | 高 |
| 91 | 02:02 | 同上 | https://trac.ffmpeg.org/wiki/Concatenate | 官方 Wiki（搜索结果摘要） | **concat filter 要求每段流数量相同、帧尺寸相同、帧率一致、stream aspect ratio 一致**，不一致需先 `scale`/`scale2ref`；demuxer 要求 same codecs/time base | 高（Wiki 直连被拒，见抓取记录） |
| 92 | 02:02 | 同上 | https://ffmpeg-cookbook.com/en/articles/concat-video/ | 社区文档站 | 两者对比表：demuxer 快、不重编码、要求同 codec/format；filter 必重编码、可跨 codec，但 **resolution 与 SAR 必须匹配** | 中高（与 #91 一致） |
| 93 | 02:02 | 同上 | https://dev.to/getalphadrama/keeping-av-sync-tight-when-concatenating-multi-episode-vertical-mp4-clips-with-ffmpeg-55lo | 工程博客（DEV） | `-c copy` 只是把包线性追加，**不会把偏短的音轨对齐到前半段视频结尾**，跨集时音画偏移立刻叠加；修复要在 filter_complex 内重新对齐两路 | 中（现象描述具体，未给测量） |
| 94 | 02:03 | ffmpeg concat -c copy 音画 问题 AAC priming | https://www.ffmpeg-micro.com/blog/ffmpeg-concat-audio-gap-isn-t-your-cut-it-s-aac-priming | 工程博客 | 每段 AAC 编码自带约 2112 个 priming 静音采样（48 kHz 约 44 ms，引 Apple TN2258），`-c copy` 拼接会把每个 priming 原样留下，接缝处出现 20–80 ms 静音或爆音 | 中（数字与 Apple 文档口径一致） |
| 95 | 02:03 | 同上 | https://dev.to/aivideogt/ffmpeg-concat-c-copy-joined-my-clips-with-no-warning-a-2-second-hole-and-a-slow-motion-second-half-28l | 工程博客（DEV） | 反例：`-c copy` 无警告成功，但出现 2 秒空洞与后半段变慢；规则是「只有同机位同参数录制才安全」 | 中（症状与 #93/#96 一致） |
| 96 | 02:03 | 同上 | https://programmer.ie/post/ffmpeg/ | 技术博客 | 症状表：concat 报 `Non-monotonic DTS` → 片段 codec/参数不一致 → 改用 concat filter 重编码 | 中 |
| 97 | 02:03 | 同上 | https://blog.csdn.net/chaijunkun/article/details/116491526 | 中文技术博客（CSDN） | 精准拼接的先决条件是**每个片段内音频流时长等于视频流时长**；用 ffprobe 逐流看 `duration/start_time` | 中高（可操作） |
| 98 | 02:03 | ffmpeg xfade 转场 acrossfade 多段 offset 交叉溶解 | http://raw.githubusercontent.com/FFmpeg/FFmpeg/master/doc/filters.texi | 官方源码文档（filters.texi） | `xfade` 的 `duration` 为转场时长（0–60，默认 1 秒），`offset` 为转场相对第一路输入的起始秒数，默认 0 | 高（官方 texi） |
| 99 | 02:03 | 同上 | https://blog.csdn.net/chaijunkun/article/details/111579466 | 中文技术博客 | xfade 参数语义图解：offset 是「转场在 A 场何处开始起作用」，duration 是转场持续时长；多段串联时 offset 用累计时长推算 | 中高（与 #98 一致） |
| 100 | 02:03 | 同上 | https://openwebsite.github.io/ffmpeg/ffmpeg-filters.html | 官方 filters 文档镜像 | `acrossfade=d=10:c1=exp:c2=exp`；`o=0` 表示不做重叠（先淡出再淡入），可与视频 xfade 对齐 | 高 |
| 101 | 02:03 | 同上 | https://ffmpeg.org/doxygen/5.1/af__afade_8c_source.html | 官方源码（af_afade.c） | acrossfade 的 `nb_samples` 默认 44100、`duration` 上限 60 000 000 µs，说明交叉淡化按采样数实现，精度到采样 | 高 |
| 102 | 02:04 | AI 视频 长片 分段生成 逐段拼接 工程实践 | https://dev.to/member_ecae9f8e/how-to-keep-audio-sync-098-correlation-when-auto-chunking-stitching-long-ai-videos-with-ffmpeg-2obf | 工程博客 | 自动切块经验：单块 ≤14 秒（模型 15 秒上限留余量），**余数 <4 秒要重新均分最后两块**，否则尾块缺运动上下文；目标音画相关 >0.98 | 中（参数是经验值，问题真实） |
| 103 | 02:04 | 同上 | https://www.sitepoint.com/from-script-to-screen-a-developer-s-workflow-for-long-form-ai-video/ | 技术媒体（SitePoint） | 长片工作流：脚本 → 场景 → 静帧 → 动画 → 旁白 → 时间线；**拼之前必须把每段统一到同一分辨率/帧率/像素格式/codec**，否则卡顿、绿帧或直接报错 | 中高 |
| 104 | 02:04 | 同上 | https://pixo.video/blog/ai-long-video-guide | 产品博客 | 10 分钟片的建议路径是先做 3 分钟验证风格与角色，再规模化；逐面板迭代而非一次成片 | 中（经验建议） |
| 105 | 02:04 | 同上 | https://framesail.com/blog/long-form-video-with-claude-code | 厂商博客 | 一条可复现的长片流水线：剧本分场 → 每场静帧 → 图生视频 → 旁白与时长 → 上时间线（Remotion）→ 渲染器合成 | 中（工具链描述，未验证） |
| 106 | 02:04 | 同上 | https://dev.to/aivideogt/merging-clips-with-ffmpeg-3-ways-it-breaks-with-mixed-sizes-frame-rates-and-missing-audio-and-37kf | 工程博客（DEV） | concat filter **不会替你缩放**，尺寸/SAR 不一致直接 `Failed to configure output pad on Parsed_concat_0`；缺音轨的段要补 `anullsrc`，采样率要统一 | 中高（与本仓库现有 filter 链一致） |
| 107 | 02:05 | loudnorm single pass dynamic mode limitation two pass measured values linear mode true peak | https://loudnorm.xyz/ | 工具站文档 | 两遍法的理由：先测量再施加**恒定线性增益**，动态不被压缩；只有源已顶到峰值或 LRA 远宽于目标时才退回 dynamic（压缩式） | 中（工程解释，与 #108/#110 一致） |
| 108 | 02:05 | 同上 | https://ffmpeg.org/doxygen/5.1/af__loudnorm_8c_source.html | 官方源码（af_loudnorm.c） | 默认 `I=-24`、`LRA=7`、`TP=-2`；提供 `measured_I/measured_LRA/measured_TP/measured_thresh` 供第二遍线性化 | 高 |
| 109 | 02:05 | 同上 | https://pypi.org/project/ffmpeg-normalize/1.31.2/ | 开源工具文档 | 流程＝测量（第一遍）→ 施加增益（第二遍）；线性模式是常量增益，通常优先 | 中高 |
| 110 | 02:05 | 同上 | https://dev.to/aivideogt/ffmpeg-loudnorm-to-14-lufs-the-96-khz-surprise-and-why-lineartrue-gets-ignored-49hc | 工程博客（DEV） | 两个具体坑：源峰值 -13.04 dBTP 时线性增益会顶破 -1 上限，`linear=true` 被忽略并退回动态；**loudnorm 内部升采样到 96 kHz，输出必须再接 aresample** | 中（与本机实测一致，见实测 E） |
| 111 | 02:05 | 响度归一化 EBU R128 -14 LUFS 短视频 loudnorm 两遍 实践 | https://www.csmpte.com/photoworkspace/hisdata/file_new/file/5/13704/1370450328408.pdf | 行业技术文档（CSMPTE） | 中国电视节目响度按积分响度 **-23±2 LKFS** 控制，单声道/立体声/5.1 同一目标值 | 高（行业口径） |
| 112 | 02:05 | 同上 | http://www.nrta.gov.cn/module/download/downfile.jsp?classid=0&filename=a07125ca738e45798714fc13ed640ecc.pdf | 广电行业标准报批稿（GY/T 262） | 定义 K 加权（头相关预滤波 + RLB）与 LKFS 单位，是 loudnorm 的算法来源 | 高 |
| 113 | 02:05 | 同上 | https://www.audiokinetic.com/zh/public-library/2023.1.13_8732/?source=Help&id=monitoring_signal_level | 厂商技术文档（Wwise） | LUFS/LKFS 按 ITU-R BS.1770-4 定义，0 LUFS = 0 dBFS @1 kHz；-23 LUFS 为广播参考 | 高 |
| 114 | 02:05 | 同上 | https://blog.csdn.net/BytePulse/article/details/161589737 | 中文技术博客 | Sora 2 多轨 BGM 场景用 Python 调 EBU R128 逐文件测量+归一化，再叠加；说明「逐段归一化」是常见做法 | 低（二手，方法通用） |
| 115 | 02:06 | resumable chunked rendering render farm checkpoint manifest design long form animation | https://rmanwiki-26.pixar.com/space/REN26/19661833/Checkpointing+and+Recovery | 官方文档（RenderMan 26） | checkpoint 是内嵌恢复状态的图像快照，可按增量数或墙钟周期生成；中断后从最近 checkpoint 继续，完成时剥离状态 | 高 |
| 116 | 02:06 | 同上 | https://documentation.chaos.com/space/APPSDK/132743908/Production+rendering | 官方文档（Chaos/V-Ray SDK） | 「resumable rendering」：进程态不能暂停，但下次运行会读取 `.vrimg`/`.vrprog` 里已有结果继续，连 Light Cache 一起存 | 高 |
| 117 | 02:06 | 同上 | https://help.autodesk.com/cloudhelp/ENU/AR-Katana/files/tutorials/arnold_for_katana_tutorials_ka_Checkpoint+or+append+renders_html.html | 官方文档（Autodesk/Arnold） | 必须显式打开 `append`，否则无论磁盘上有多少 tile 都会从头渲；空文件/不完整文件则自动从头开始 | 高 |
| 118 | 02:06 | 同上 | https://documentation.chaos.com/space/VC4D/116852322 | 官方文档（V-Ray for C4D） | 判定逻辑：找到 `.vrprog` 或部分完成的 `.vrimg` 就续渲，找不到就新建并开始记录 | 高 |
| 119 | 02:06 | 同上 | https://helpx.adobe.com/after-effects/desktop/render-and-export/automate-rendering/automated-rendering-network-rendering.html | 官方文档（Adobe AE） | 成片可按「文件大小」或「静帧数量」切段输出，用于绕开存储/单文件上限——与「按段渲染再拼」同构 | 高 |
| 120 | 02:06 | 同上 | https://lobehub.com/mcp/beeswaxpat-ffmpeg-render-pro | 开源工具页（MCP） | 长任务按固定帧间隔写 checkpoint，worker 从「≤ startFrame 的最近快照」跳入；即 manifest + 就近恢复 | 低（工具页，仅作模式佐证） |
| 121 | 02:06 | 同上 | https://www.nonnofilm.jp/self/qa/preview-render/image-sequence-rendering.html | 厂商 FAQ（日文） | 序列帧渲染中断后已写出的图像仍在，可从下一张续渲；说明「产物即进度」是最简单的续跑机制 | 中 |
| 122 | 02:07 | OpenTimelineIO EDL AAF editorial interchange timeline pipeline documentation | https://opentimelineio.readthedocs.io/en/latest/use-cases/shots-added-removed-from-cut.html | 官方文档（OTIO） | 用 OTIO 读剪辑部门的 EDL/AAF，比对两次剪辑版本的片段名，判断哪些镜头新增/删除，据此停掉不再需要的动画 | 高 |
| 123 | 02:07 | 同上 | http://opentimeline.io | 官方仓库（ASWF） | OTIO 是剪辑时间线的开源交换 API/格式，官方 Python binding + adapter 插件（FCP XML、AAF、CMX 3600 EDL） | 高 |
| 124 | 02:07 | 同上 | https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_18.5_New_Features_Guide.pdf | 厂商文档（DaVinci） | Resolve 支持 `.otio` 与打包媒体+元数据的 `.otioz` 两种 OTIO 形态 | 中高 |
| 125 | 02:07 | 同上 | https://animallogic.com/wp-content/uploads/2023/06/Editorial-Pipeline-Conversion.pdf | 工作室技术报告（Animal Logic） | 整条剪辑管线迁到 OTIO，并为 AAF adapter 增加 editorial marker 支持，用于标记关注轨与媒体元数据 | 中高 |
| 126 | 02:07 | PySceneDetect scene detection CLI validate rendered video shot boundaries | https://www.scenedetect.com/docs/cli.html | 官方文档（PySceneDetect 0.6.2） | `detect-adaptive`/`detect-content` 找硬切，`detect-threshold` 找淡入淡出；输出可对接 ffmpeg/mkvmerge 切分 | 高 |
| 127 | 02:07 | 同上 | https://www.scenedetect.com/docs/head/cli.html | 官方文档（0.7.5-dev） | `list-scenes` 导出 CSV + `save-images` 抽首/中/尾帧；`time --start 10s` 可跳过片头再检测 | 高 |
| 128 | 02:07 | 同上 | https://www.scenedetect.com/docs/latest/api/detectors.html | 官方文档（detectors） | 另有 `HashDetector`（帧哈希距离超阈值判定切点），适合做「接缝是否被观众看见」的粗筛 | 高 |
| 129 | 02:07 | 同上 | https://pypi.org/project/scenedetect/0.6rc0/ | 开源包页 | CLI + Python library；可输出逐帧 stats 文件用于标定阈值 | 中高 |
| 130 | 02:08 | 长镜头 隐藏剪辑 无缝转场 覆盖拍摄 电影 方法 | https://nofilmschool.com/oner-with-cuts | 行业媒体（No Film School） | 八个长镜头案例的障眼法：body-crossing（人体挡切）、Texas switch（替身交换）、利用布景遮挡镜头 | 中高（从业者总结） |
| 131 | 02:08 | 同上 | https://www.indepthcine.com/videos/long-takes | 影评/教学（In Depth Cine） | 「invisible cut」定义：把长镜头拆成多个更易拍的短片，在剪辑里用不可见切点缝合 | 中高（与 #130 一致） |
| 132 | 02:08 | 同上 | https://m.thepaper.cn/newsDetail_forward_5881678 | 中文媒体（澎湃） | 《1917》伪一镜到底：用黑场（主角昏迷转夜）与遮挡物合法藏切点 | 中（二手影评，方法具体） |
| 133 | 02:08 | 同上 | http://m.toutiao.com/group/6851840271408169483 | 中文自媒体（仿拍解析） | 隐藏剪辑四件套：运动模糊、黑场、遮罩转场、Texas Switch | 低（自媒体，与 #130 交叉一致） |
| 134 | 02:08 | 分段渲染 断点续渲 manifest 中间片 合成 视频 | https://www.nxrte.com/jishu/17839.html | 中文技术站 | FFmpeg 拼接后「文件时长不对」，常见解法是先把各段转成 TS 再拼（TS 无全局头、时间戳更宽容） | 中 |
| 135 | 02:08 | 视频拼接 接缝 黑帧 静音 音画不同步 排查 | https://clipmerge.com/blog/keep-audio-in-sync-when-merging | 工具博客 | 症状归因表：某一段没有音轨 → 从该接缝起出现**恒定偏移**并保持到片尾；解法是给每段补静音 | 中（与本机实测 A/B 一致） |
| 136 | 02:09 | variable frame rate AI generated video convert to constant frame rate | https://ffmpeg.org/ffmpeg.html | 官方文档（ffmpeg） | 输出侧 `-r` 会在编码前复制/丢帧以达成 CFR；`-fps_mode` 控制时间戳处理；streamcopy 下 `-r` 只改声明不改数据（可能产生非法文件） | 高 |
| 137 | 02:09 | 同上 | https://ffmpeg.org/doxygen/trunk/vf__fps_8c.html | 官方源码（vf_fps.c） | `fps` 滤镜的职责就是「enforce given constant framerate」，把 VFR 重采样到固定帧率 | 高 |
| 138 | 02:09 | 同上 | https://ffmpeg.org/ticket/6006 | 官方 issue（FFmpeg #6006） | 60→30 fps 转换出现「每三帧一帧错」的重复帧模式，说明 fps 重采样不是无损，会引入节奏抖动 | 高（官方 ticket，未修复状态） |

## 抓取/交叉验证记录（round-3）

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 02:02 | WebFetch 官方 Wiki | https://trac.ffmpeg.org/wiki/Concatenate | **失败**（拒绝访问，错误代码 8d404b6f750adefd，与 round-1 相同）。改用搜索结果里的原文摘录 + ffmpeg.org 官方 formats 文档交叉，结论不变 |
| 02:07 | WebFetch 官方文档 | https://ffmpeg.org/ffmpeg-formats.html | 部分成功：返回 750 行被截断，只拿到目录与 `concat` 章节标题，未取到正文；`concat` demuxer 语义以搜索结果摘录（#89/#90）为准 |
| 02:03–02:09 | 本机 ffmpeg 7.1.5 实测 | 见下节 | 9 组实验全部完成，用于替代/补强二手博客的结论 |

## 本机实测（round-3，Linux + ffmpeg 7.1.5，非提交内容）

> 目的：把「32 段上限到底是不是 ffmpeg 的硬限制」「二次拼接会不会漂移」从传闻变成可复现数字。脚本在 `/tmp/smoke/`，未入库。

| # | 实验 | 命令要点 | 结果 |
| --- | --- | --- | --- |
| A | 32 段单次合成（现有上限，180p） | `build_render_plan` 原样调用 | 成功；输出 32.0 s，视频流 31.9583 s（=768 帧），音频 32.0 s |
| B | 40 段单次合成（去掉 1–32 校验的等价副本） | 同 A，`n=40` | **成功**，40.0 s / 960 帧；耗时 1.26 s，RSS 638 MB。→ 32 不是 ffmpeg 的硬限制 |
| C | 40 段 = 32+8 两批中间片 → concat demuxer `-c copy` | 两段均 x264/aac | 成功；960 帧、视频 PTS 间隔恒为 1/24；**音频包 1877 个（比单次多 1）且接缝处出现 1 个 0 间隔包**；总时长 40.021 s |
| D | 同上清单 → 一次性重编码 | `-f concat` + x264/aac | 成功；960 帧，`avg_frame_rate` 归一为 24/1；总时长 40.041 s，音频 40.021 s |
| E | 对 C 的成片做 `loudnorm` | `-af loudnorm=I=-16:TP=-1.5:LRA=11` | **输出采样率变成 96000 Hz**（loudnorm 内部升采样未回落），音频时长 40.079 s；必须补 `aresample=48000` |
| F | 1080p 单次合成内存曲线 | 32 / 48 / 64 / 120 段，各 2 s | 32 段 11.5 s **3576 MB**；48 段 5191 MB；64 段 6988 MB；**120 段被 OOM kill（SIGKILL，本机可用约 9 GB）**。≈110 MB/段，线性 |
| G | 120 段 = 4×30 批 → concat `-c copy` | 每批 ~11 s | 总耗时 44 s，峰值 RSS 3412 MB（= 单批 30 段），**5760 帧完全一致**；视频 PTS 间隔全为 1/24；音频比视频长 21.3 ms，接缝处 3 个 0 间隔包（正好等于接缝数），全局 A/V 起点偏移 21 ms |
| H | 非整帧入出点累计 32 段 | 每段 `start=0.05,end=0.88`（0.83 s，24 fps 下 19.92 帧） | 输出 640 帧（每段被 `fps` 向上取整为 20 帧）；视频 26.667 s vs 音频 26.663 s，**累计差 4 ms**，无系统性漂移，但单段偏差可达 1 帧 |
| I | 三段链式 `xfade` | 3×1 s，`duration=0.5`，`offset=0.5/1.0` | 输出 2.000 s / 48 帧，与 `Σd − (n−1)·d` 完全吻合；转场必须重编码，不能 `-c copy` |

## 未找到 / 局限（round-3）

- **未找到**「单次 filter_complex concat 的段数上限」的任何官方数字：ffmpeg 文档没有声明上限，实测 40 段可跑、120 段在 9 GB 内存下 OOM。因此本仓库的 `1–32` 是**产品策略值**，真正约束是内存与单文件风险，而不是语法限制——本轮 ledger 与 proposal 均按此口径写。
- **未找到** Tela Studio / Mie 侧「一次能出多少秒、单镜最短多少秒」的公开参数，分段规划只能按本仓库 `p.seconds` 默认 5 秒推导，不能当引擎保证。
- **未找到**任何同行评议论文给出「≥10 分钟单条 AI 成片」的可复现拼接方案；工程侧证据全部来自博客/工具文档，故本轮结论以本机实测为主、博客为辅。
- **未找到**中文一手来源说明「分段渲染 manifest」的标准字段；DCC 侧（RenderMan/V-Ray/Arnold/AE）只提供「checkpoint/append/按大小切段」的机制类比，字段需自定。
- AAC priming 的具体样本数（2112）只有二手博客与 Apple TN2258 转述，本机实测只能观测到「接缝多 1 个音频包、总长 +21 ms」，**无法直接验证 2112 这个数字**，已在 ledger 标注。
- 所有 Windows 专属链路（`CREATE_NO_WINDOW`、Windows 路径、Studio 实际渲染）仍未验证；本轮所有实测都在 Linux + ffmpeg 7.1.5 上完成，Windows 上的 ffmpeg 版本差异（如 6.x 无 `-fps_mode`）需实机确认。

---

# 第 4 轮：音频 / 对白 / 口型 / 字幕

> 本轮检索 19 次（英文 9 / 中文 10，含 1 次 Windows SAPI 官方文档补充），另抓取 8 个一手页面。原则：论文、GitHub 仓库、官方文档优先；厂商博客与工具页只作工程旁证。所有「支持时间戳 / 精确时长」的结论都区分「引擎原生能力」与「分段合成 + ffprobe 的工程近似」，后者是本仓库 MVP 的主路径。
> 起点 HEAD `69ec8db`（round-3 收口）；本轮只做调研与 proposal，不改业务代码。

## 搜索记录（round-4）

| # | 时间 | 轮次 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 139 | 02:35 | round-4 | open source TTS word-level timestamps local Piper Kokoro comparison 2026 | https://picovoice.ai/blog/on-device-tts/ | 厂商基准博客 | Piper 在 CPU 上约 0.35x core-hour，峰值内存 2.6 GB、首字延迟 1720 ms；GPLv3 分支与 Rhasspy 原 MIT 版并存 | 中（厂商自测，指标口径有限） |
| 140 | 02:35 | round-4 | 同上 | https://www.sevenlabs.site/blogs/best-self-hosted-tts-models-2026 | 第三方对比博客 | Kokoro Apache-2.0、纯 CPU、无克隆、8 语言；适合高吞吐旁白，但未列时间戳能力 | 低-中（二手，仅作横向参考） |
| 141 | 02:37 | round-4 | IndexTTS2 duration control zero-shot TTS arXiv 2025 | https://arxiv.org/abs/2506.21619 | 论文（arXiv） | 首个自回归零样本 TTS 支持「指定 token 数精确控时长」与自由生成双模式；情感与音色解耦 | 高（一手论文） |
| 142 | 02:37 | round-4 | 同上 | https://index-tts.github.io/index-tts2.github.io/ | 官方项目页 | 给出 0.75x / 1.0x / 1.25x 目标时长对比样例，明确用于配音时长控制 | 高（官方 demo） |
| 143 | 02:38 | round-4 | LatentSync vs Wav2Lip vs MuseTalk lip sync comparison 2025 | https://arxiv.org/pdf/2412.09262 | 论文（LatentSync） | 音频条件 latent diffusion + SyncNet 监督；256/512 两代，主打唇部区域而非整帧 | 高 |
| 144 | 02:38 | round-4 | 同上 | https://arxiv.org/pdf/2410.10122v3.pdf | 论文（MuseTalk） | MuseTalk 实时配音，HDTF FID 6.52、CSIM 0.86；对比 Wav2Lip FID 11.55，画质差距明显 | 高 |
| 145 | 02:39 | round-4 | 同上 | https://sync.so/blog/what-is-latentsync | 厂商博客（二手） | LatentSync 1.6 512px 推理约 18 GB 显存，1.5 约 8 GB；只处理裁剪人脸；2025-06 后无新 release | 中（与官方仓库交叉一致） |
| 146 | 02:39 | round-4 | 同上 | https://studio.aifilms.ai/blog/latentsync-1-6-musetalk-1-5-open-source-lip-sync-dubbing | 厂商博客（二手） | LatentSync 1.5 需 8–10 GB、256×256、4090 约 12 fps、OpenRAIL++ 许可 | 中（参数与官方 README 一致） |
| 147 | 02:41 | round-4 | 长篇 AI 视频 配音 对白 时长 对齐 分镜 工作流 | https://cloud.tencent.com/developer/article/2657577 | 中文技术社区 | 影视解说五环节：脚本→配音合成→字幕时间轴/镜头匹配→字幕烧录→分发；配音先于剪辑 | 中（工程总结，非论文） |
| 148 | 02:41 | round-4 | 同上 | https://www.sitepoint.com/from-script-to-screen-a-developer-s-workflow-for-long-form-ai-video/ | 英文技术博客 | 长片工作流强调先把片段统一到同一分辨率/帧率/像素格式再拼接，与本仓库 round-3 结论一致 | 中 |
| 149 | 02:41 | round-4 | 同上 | https://dev.to/voxclonestudio/building-a-multilingual-voiceover-pipeline-for-long-videos-with-voxclone-and-ffmpeg-11bb | 英文技术博客 | 长视频旁白：切句→逐段 TTS→FFmpeg 归一/拼接→校验总时长并对齐视频时间线；每段一个音频文件 | 中（方法可复现） |
| 150 | 02:43 | round-4 | edge-tts word boundary SubMaker subtitle timestamps GitHub | https://github.com/rany2/edge-tts | 官方仓库 | 在线 Edge TTS，无需 Edge 或 API key；`--write-subtitles` 直接输出 SRT；支持 `--rate/--volume/--pitch`；不支持自定义 SSML | 高（README 实测口径） |
| 151 | 02:43 | round-4 | 同上 | https://pkg.go.dev/github.com/bytectlgo/edge-tts/pkg/edge_tts | 第三方库文档 | `SubMaker.Feed(chunk)` / `GetSRT()` / `MergeCues(words)`，WordBoundary 事件转字幕 | 中（第三方实现，语义与官方一致） |
| 152 | 02:43 | round-4 | 同上 | https://www.cnblogs.com/v3ucn/archive/2023/03/07/17186731.html | 中文博客 | Python 侧 `chunk["type"]=="WordBoundary"` 取 offset/duration，再 `create_sub` 写 WebVTT | 中（代码片段具体） |
| 153 | 02:45 | round-4 | Piper TTS phoneme timing lip sync subtitle | https://github.com/rhasspy/piper | 官方仓库（已归档） | 原 Rhasspy Piper 为 MIT、本地 ONNX VITS；仓库于 2025-10-06 归档，README 仍可读 | 高（归档事实明确） |
| 154 | 02:45 | round-4 | 同上 | https://pypi.org/project/piper-plus/ | 第三方包页 | 从 VITS duration predictor 抽音素级 timing，声称用于 lip-sync、字幕同步、卡拉 OK；非官方分支 | 低-中（未核源码与许可） |
| 155 | 02:45 | round-4 | 同上 | https://loudness.ai/assets/research/tts-text-preparation-v1/LA-RB-2026-002-en.pdf | 技术报告 | Piper 按句切段合成、精确静音拼接，再用模型 duration 输出反推逐词时间；一句话一条字幕 | 中高（方法与数字具体，非同行评议） |
| 156 | 02:47 | round-4 | 本地 TTS 中文 时间戳 字幕 对齐 开源 | https://lobehub.com/mcp/gollum-code-tts-mcp-server | 工具目录页 | 中文 TTS 聚合：Edge-TTS 在线 + Piper 离线，按引擎输出词级/音素级字幕 | 低（工具页，仅作生态佐证） |
| 157 | 02:47 | round-4 | 同上 | https://segmentfault.com/a/1190000048451270 | 中文技术社区 | Python 批量 TTS 并生成 SRT，含分段合并与 FFmpeg 压制源码 | 中（工程实践） |
| 158 | 02:48 | round-4 | ffmpeg 硬字幕 ASS SRT 烧录 libass 教程 | https://ffmpeg-cookbook.com/en/articles/subtitles/ | 教程 | `-vf subtitles=sub.srt` 由 libass 渲染；Windows 盘符路径要前向斜杠、冒号转义并整体单引号 | 中高（与官方滤镜语义一致） |
| 159 | 02:48 | round-4 | 同上 | https://www.baeldung.com/linux/subtitles-ffmpeg | 教程 | 必须先启用 libass；`subtitles=subtitle.srt` 是最小命令 | 中 |
| 160 | 02:50 | round-4 | ffmpeg sidechaincompress ducking voiceover background music | https://ffmpeg.org/doxygen/4.2/af__sidechaincompress_8c_source.html | 官方源码 | `af_sidechaincompress.c` 实现两输入（main + sidechain）压缩器 | 高 |
| 161 | 02:50 | round-4 | 同上 | https://superclonica.com/en/guides/ffmpeg-text-to-speech | 教程 | `asplit` 复制旁白作 key，`sidechaincompress=threshold=0.02:ratio=10:attack=20:release=400` 压低 BGM，再 `amix normalize=0` | 中（命令可复现） |
| 162 | 02:51 | round-4 | WhisperX forced alignment word-level timestamps subtitle | https://arxiv.org/html/2303.00747 | 论文（WhisperX） | VAD 预切 + 30 s 分块批处理 Whisper + wav2vec2 强制对齐，得到词级时间戳 | 高 |
| 163 | 02:51 | round-4 | 同上 | https://github.com/m-bain/whisperX | 官方仓库 | large-v2 约 70x 实时、<8 GB 显存；wav2vec2 对齐；pyannote 说话人分离 | 高 |
| 164 | 02:53 | round-4 | 口型同步 开源 Wav2Lip LatentSync 显存对比 | https://github.com/bytedance/LatentSync | 官方仓库 | 推理最低显存：1.5 为 8 GB、1.6 为 18 GB；数据管线把视频切 5–10 s、人脸对齐到 256×256 | 高 |
| 165 | 02:53 | round-4 | 同上 | https://arxiv.org/html/2606.11180 | 论文（对比表） | HighSync 表中 LatentSync FID 25.39、SSIM 0.7928、Sync-C 8.78；静音测试暴露唇动泄漏 | 中高（第三方论文对比） |
| 166 | 02:53 | round-4 | 同上 | https://xiaohu.ai/en/article/ampixa-talkinghead/ | 中文 AI 媒体 | talkinghead 169 MB、Apache-2.0、M4 Pro 实时 25 fps，说明小模型口型路线在进步 | 中（二手，作趋势参考） |
| 167 | 02:54 | round-4 | AI 视频 先配音 后生成画面 旁白 工作流 | https://hypeart.ai/glossary/free-ai-video-generator-with-voiceover/ | 厂商术语页 | 典型流水线：脚本→神经 TTS→自动对齐器把语音节拍对齐到场景切点 | 低-中（术语页） |
| 168 | 02:54 | round-4 | 同上 | https://www.viibeo.com/blog/how-an-ai-video-maker-turns-prompts-into-videos | 厂商博客 | 每个场景一句台词→每场景一个音频文件；渲染器最后合并 | 低（产品博客） |
| 169 | 02:56 | round-4 | IndexTTS2 时长控制 中文 配音 字幕 对齐 | https://indextts2.org/ | 第三方项目页 | `pip install indextts`、`IndexTTS(model_dir, cfg_path)`；非官方站点，API 可能与官方仓库不同 | 低（仅作部署参考） |
| 170 | 02:56 | round-4 | 同上 | https://arxiv.org/abs/2506.21619 | 论文（交叉） | 与 #141 同一论文，确认「token 数→时长」是模型内能力而非后处理 | 高 |
| 171 | 02:57 | round-4 | 剪映 自动字幕 导出 SRT 配音 对齐 教程 | https://www.capcut.com/resource/how-to-import-and-export-srt-subtitles-in-capcut | 官方帮助 | 桌面/网页均可导入/导出 SRT；自动字幕生成后可导出保留时间码的字幕文件 | 中高（官方帮助） |
| 172 | 02:57 | round-4 | 同上 | https://www.capcut.com/resource/how-to-transcribe-instagram-reels-to-text | 官方帮助 | Export→Caption export；SRT 含编号、起止时间与文本 | 中 |
| 173 | 02:58 | round-4 | CosyVoice2 时间戳 字幕 开源 配音 | https://help.aliyun.com/zh/isi/user-guide/siso-text-to-speech-synthesis-for-cosyvoice/ | 官方云文档 | 流式 TTS 返回字幕 `begin_time/end_time/end_index`（毫秒），可直接做逐句字幕 | 高（云服务能力，非本地） |
| 174 | 02:58 | round-4 | 同上 | https://arxiv.org/html/2412.10117v2 | 论文（CosyVoice 2） | 流式/非流式统一框架、FSQ tokenizer；流式无损于离线模式 | 高 |
| 175 | 02:59 | round-4 | Microsoft VibeVoice long-form multi-speaker TTS GitHub 2025 | https://arxiv.org/html/2508.19205 | 论文（VibeVoice） | 7.5 Hz 连续 tokenizer，单次可合成最长 90 分钟、最多 4 说话人 | 高 |
| 176 | 02:59 | round-4 | 同上 | https://microsoft.github.io/VibeVoice/ | 官方项目页 | 面向播客式长音频与多说话人；另有 Realtime 0.5B 流式模型 | 高 |
| 177 | 03:00 | round-4 | 中文 播音 语速 每分钟 字数 标准 | https://news.cctv.com/science/20070419/103796.shtml | 中文媒体（央视） | 日常语速 160–170 字/分，演讲约 240，播音约 300，体育解说可达 360 | 中（媒体转述） |
| 178 | 03:00 | round-4 | 同上 | http://www.moe.gov.cn/jyb_sjzl/ziliao/A19/202111/W020211118507389477190.pdf | 官方标准（GF 0025—2021） | 正常语速 200–220 字/分，稍快 220–240 字/分；可作为字幕/旁白时长估算下界 | 高（官方标准） |
| 179 | 03:01 | round-4 | Windows SAPI 5 SpVoice word boundary event python comtypes | https://learn.microsoft.com/en-us/previous-versions/Windows/desktop/ee125631(v=vs.85) | 官方文档（SAPI 5.4） | `SpVoice.Word(StreamNumber, StreamPosition, CharacterPosition, Length)`，词边界事件带字符位置与长度，不直接给音频秒数 | 高 |
| 180 | 03:01 | round-4 | 同上 | https://documentation.help/SAPI-5/Enum_SPEVENTENUM.htm | SDK 文档（镜像） | `SPEI_WORD_BOUNDARY` / `SPEI_SENTENCE_BOUNDARY` 事件存在；时间仍要结合流位置或分段合成得到 | 中高（与 MS Learn 交叉） |

## 抓取/交叉验证记录（round-4）

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 02:43 | WebFetch 官方 README | https://github.com/rany2/edge-tts | 成功：确认「在线」「无需 API key」「`--write-subtitles` 输出 SRT」「rate/volume/pitch」「不支持自定义 SSML」 |
| 02:45 | WebFetch 官方 README | https://github.com/rhasspy/piper | 成功：页面明确标注「archived by the owner on Oct 6, 2025」，MIT 许可；原仓库不再维护 |
| 02:46 | WebFetch 官方 README | https://github.com/OHF-Voice/piper1-gpl | 成功：GPL-3.0、活跃维护（2026-12 仍有提交）、包名迁移到 `piper_tts`；确认它是原 Piper 的 GPL 后继而非同一许可 |
| 02:47 | WebFetch 官方 README | https://github.com/hexgrad/kokoro | 成功：82M 参数、Apache-2.0 权重、需要 torch 与 espeak-ng；API 只有 `speed`，未见词级时间戳 |
| 02:53 | WebFetch 官方 README | https://github.com/bytedance/LatentSync | 成功：推理最低显存 1.5=8 GB、1.6=18 GB；数据管线 5–10 s 切段、人脸 256×256；权重在 HuggingFace |
| 02:51 | WebFetch 官方仓库 | https://github.com/m-bain/whisperX | 成功：wav2vec2 词级对齐、pyannote 说话人分离、large-v2 <8 GB 显存、70x 实时 |
| 02:52 | WebFetch 官方仓库 | https://github.com/readbeyond/aeneas | 成功：AGPLv3、1.7.3（2017-03-15）、纯强制对齐（文本+音频→同步映射），不做 ASR |
| 02:48 | WebFetch 官方文档 | https://aegisub.org/docs/latest/ass_tags/ | 成功：ASS override tags 官方说明；可用于字幕样式（`\an`、`\pos`、`\fad` 等） |
| 02:50 | WebFetch 官方滤镜文档 | https://ffmpeg.org/ffmpeg-filters.html#sidechaincompress | **部分失败**：返回 64 KB 但被截断为目录 + 前置章节，未取到 `sidechaincompress` 正文；改用 `ffmpeg -h filter=sidechaincompress` 本机读取参数（threshold/ratio/attack/release/level_sc/makeup），并与官方源码文件名交叉 |
| 03:01 | WebFetch 官方文档 | https://learn.microsoft.com/en-us/previous-versions/Windows/desktop/ee125631(v=vs.85) | 成功：Word 事件参数为 StreamNumber/StreamPosition/CharacterPosition/Length，确认不是音频时间戳 |

## 本机实测（round-4，Linux + ffmpeg 7.1.5，非提交内容）

> 目的：把「字幕烧录、软字幕、ducking、逐句时间线」从教程结论变成可复现数字。脚本与素材在 `/tmp/audio-smoke/`，**不入库**。

| # | 实验 | 命令要点 | 结果 |
| --- | --- | --- | --- |
| A | 旁白触发 BGM ducking | `[1:a][0:a]sidechaincompress=threshold=0.02:ratio=10:attack=20:release=400`，分别测旁白段 1.2–1.8 s 与空隙 2.6–3.2 s 的 BGM RMS | BGM 原始两段均 **-36.13 dB**；duck 后旁白段 **-46.38 dB**、空隙 **-36.13 dB**，即约 **10.26 dB** 衰减，释放后完全恢复 |
| B | 混音 + 响度 + 采样率 | `amix=inputs=2:duration=first:normalize=0` → `loudnorm=I=-16:TP=-1.5:LRA=11` → `aresample=48000` | 输出 6.000 s、48 kHz 双声道；再次印证 round-3 L32：loudnorm 后必须补 `aresample=48000` |
| C | SRT 硬字幕烧录（中文） | `-vf "subtitles=zh.srt:force_style='FontName=Noto Sans CJK SC,FontSize=20,...'"`，180p/24 fps | 成功；成片 6.000 s，抽帧与无字幕版不同，底部可见「第一句旁白：列车进站。」；180p 下 FontSize 20 偏小，1080p 需按比例放大 |
| D | 软字幕（mov_text） | `-i base.mp4 -i zh.srt -c:v copy -c:a copy -c:s mov_text` | 成功；输出流 0=h264、1=aac、2=mov_text，时长 6.000 s；不需要 libass |
| E | 逐句音频时间线 | 两条 1.0 s 的 WAV，分别 `adelay=500|500`、`adelay=3000|3000`，`amix=inputs=3:duration=longest:normalize=0,atrim=0:6` | 输出 6.000 s；证明「逐句合成 + 延迟放置」可以不用 concat 也能得到精确时间线 |
| F | 纯音频 ffprobe | `ffprobe -show_format -show_streams narr.wav` | 只有 audio 流，`sample_rate=48000`、`channels=2`、`duration=6.000000`；而当前 [probe_video](file:///workspace/explore-longvideo/media_cli.py#L96-L126) 在无视频流时抛「未检测到视频流」，所以 TTS 时长必须新增 `probe_audio` 或放宽 `VideoInfo` |
| G | 滤镜可用性 | `ffmpeg -filters` | 本机构建 `--enable-libass`，`subtitles`/`ass`/`sidechaincompress`/`amix`/`adelay`/`loudnorm` 均存在；Windows 发行版是否带 libass 未验证 |

## 未找到 / 局限（round-4）

- **未找到** Tela Studio `audio_mode` / `audio_file` 的一手 schema 或成功任务样本；只能确认前端参数表与暂存键存在（[js/app.js](file:///workspace/explore-longvideo/js/app.js#L1579-L1594)、L2850），**不能断言 Studio 已支持音频驱动口型**。
- **未找到**「中文、CPU-only、本地离线、可精确控时长、带词级时间戳、零重依赖」同时满足的开源 TTS；IndexTTS2 最接近「精确时长」，但需要 torch 与数 GB 权重；Piper 轻但原仓库已归档、后继为 GPL。
- **未找到** piper-plus 的源码级时间戳契约与许可证说明，只能按第三方包页记录，不据此下「可用」结论。
- **未找到**云口型服务（Kling / Runway / Hedra 等）本轮的一手价格与授权页；为避免凭记忆断言，ledger 只评估「后期开源模型」与「引擎原生参数」两条路线，云服务列为待人类决策。
- **未验证** Windows 专属链路：`piper-phonemize` 的 Windows wheel、发行版 ffmpeg 是否带 libass、系统 CJK 字体（微软雅黑）在 `force_style` 下的匹配、SAPI `Word` 事件在写文件模式下的时间可得性。
- **未验证** 中文语速的单一权威值：央视口径 160–300 字/分、GF 0025—2021 给 200–240 字/分；本轮按 **4.0–4.5 字/秒（240–270 字/分）** 做规划启发式，并明确它不是引擎保证。
- **未验证** 逐句合成在长对白中的韵律连续性；报告只证明「时间可控」，听感仍需人工试听。

---

# 第 5 轮：交互与可编辑性

> 本轮检索 18 次（英文 9 / 中文 9），另抓取 9 个一手页面。原则：官方规范/官方文档/官方仓库优先；行业实践与教程只作工程旁证，并标注可信度。所有「能被外部 NLE 导入」的判断都区分「格式规范存在」与「本仓库产物真能导入」，后者本轮**无法验证**（本环境没有 Resolve/FCP/Premiere）。
> 起点 HEAD `66eb815`（round-4 服务端音频链路之后）；本轮只做调研与 proposal，不改业务代码。

## 搜索记录（round-5）

| # | 时间 | 轮次 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 181 | 03:20 | round-5 | OpenTimelineIO timeline interchange format OTIO documentation GitHub 2026 | https://opentimelineio.readthedocs.io/en/latest/ | 官方文档 | OTIO 自述为「现代 EDL + 读写 API」，带 adapter/medialinker 插件体系；`.otio` 是原生 JSON | 高 |
| 182 | 03:20 | round-5 | 同上 | https://github.com/AcademySoftwareFoundation/OpenTimelineIO | 官方仓库（ASWF） | 核心 C++ + Python 绑定；v0.16 之后 PyPI 包只含核心与原生格式，完整 adapter 需 `OpenTimelineIO-Plugins` | 高（决定成本的关键事实） |
| 183 | 03:21 | round-5 | 同上 | https://docs.blender.org/manual/en/latest/video_editing/interchange/opentimelineio.html | 官方文档（Blender 5.3 手册） | VSE 支持 `.otio` 导入/导出；OTIO 只存剪辑结构，不内嵌媒体文件 | 高 |
| 184 | 03:23 | round-5 | CMX3600 EDL format specification official SMPTE edit decision list | https://helpx.adobe.com/premiere/desktop/render-and-export/export-files/export-a-project-as-an-edl-file.html | 官方帮助（Adobe） | EDL 导出为 CMX 3600；最适合「一条视频轨、两条立体声、无嵌套」的简单项目；可选 32 字符名 | 高 |
| 185 | 03:23 | round-5 | 同上 | https://download.autodesk.com/us/systemdocs/help/2009/smoke/files/WS1a9193826455f5ff1dbc2985116285e2cb47541.htm | 厂商文档（Autodesk Smoke） | DLEDL 基于 CMX 3600，flag 顺序固定：clip name / start TC / file path / video / audio1 | 中高（老版本文档，仅作格式佐证） |
| 186 | 03:25 | round-5 | FCPXML Apple developer documentation final cut pro xml format reference | https://developer.apple.com/documentation/professional-video-applications/describing-final-cut-pro-items-in-fcpxml | 官方文档（Apple） | 示例含 `resources`(format/asset/media-rep) → `project/sequence/spine` → `asset-clip`(ref/offset/start/duration) + `marker`/`chapter-marker` + `keyword`/`rating`；官方明确 FCPXML **不替代**原生工程数据 | 高 |
| 187 | 03:26 | round-5 | 同上 | https://support.apple.com/guide/final-cut-pro/verdbd66ae/mac | 官方用户指南 | Final Cut Pro 用 XML 在 App 之间传递资料库/事件/项目/片段，细节见开发者文档 | 高 |
| 188 | 03:28 | round-5 | DaVinci Resolve take selector clip versions official manual | https://mixinglight.com/color-grading-tutorials/using-take-selector-davinci-resolve/ | 教程（二手） | 剪辑页的 Take Selector 管理同一镜的多个版本（VFX comp），换 take 不必复制调色；可 slip 带 handles 的 take | 中（与 Blackmagic 手册 Take Selector 章节交叉，未核对原 PDF 页码） |
| 189 | 03:28 | round-5 | 同上 | https://device.report/m/3d17711fc52e85328bec060973bc5eb95e196ff76242c5434edf49ab7a5d957e | 官方手册镜像（Resolve 17） | 引用官方手册：剪辑页可用 Clip > Take Selector 试看多个 take 而不替换当前 take | 中（镜像站点，未取到原 PDF） |
| 190 | 03:30 | round-5 | node graph versus timeline hybrid editing compositing Nuke timeline environment official docs | https://learn.foundry.com/nuke/13.1/content/getting_started/using_interface/nuke_studio_environments.html | 官方文档（Foundry） | Nuke Studio 分 Compositing 与 Timeline 两个环境；面板分 linked group 自动联动；Curve Editor/Dope Sheet/Properties 为共享面板 | 高 |
| 191 | 03:31 | round-5 | 同上 | https://learn.foundry.com/nuke/13.1/content/timeline_environment/create_comp/create_comp.html | 官方文档（Foundry） | 可在时间线为某个 shot 创建 Nuke Comp，并在同一会话打开节点图继续做合成 | 高 |
| 192 | 03:33 | round-5 | Aegisub subtitle editor audio waveform timing official documentation karaoke typesetting | https://aegisub.org/docs/latest/audio/ | 官方文档 | 波形/频谱两种显示；FFMS2 解码；**只支持单声道**并自动降混；压缩音频需解码缓存（25 分钟 48k 约 137 MB，给出公式） | 高 |
| 193 | 03:33 | round-5 | 同上 | https://aegisub.org/docs/latest/commands/ | 官方文档 | `audio/commit/*` 命令：提交打轴改动并跳到下一行；交互模型是「改动未提交前不落盘」 | 高 |
| 194 | 03:35 | round-5 | OpenTimelineIO OTIO 时间线 交换格式 剪辑 交接 中文 | https://docs.blender.org/manual/pt/5.4/video_editing/interchange/opentimelineio.html | 官方文档（多语言） | 中文检索未命中中文一手资料，只返回 Blender 手册的多语言版本 —— OTIO 的中文一手材料稀缺 | 中（同时记入「未找到」） |
| 195 | 03:35 | round-5 | 同上 | https://sequence.film/docs/exporting/opentimelineio | 产品文档（二手） | 商业工具把 OTIO 作为时间线包默认导出格式，可直接在 Resolve 打开 | 中 |
| 196 | 03:37 | round-5 | 剪映 draft_content.json 草稿 数据结构 时间线 解析 | https://timaxthu.github.io/2022/02/09/jianyingpro.html | 个人博客（逆向） | 字幕在 `materials->texts`，`content` 存文本，时间通过 `id` 与轨道条目关联 | 低-中 |
| 197 | 03:37 | round-5 | 同上 | https://aicoding.juejin.cn/post/7341288829684318260 | 中文技术社区 | 给出 `materials.videos[].id` 等字段，并用 FFmpeg 无损导出轨道片段 | 低（无官方文档） |
| 198 | 03:38 | round-5 | 同上 | http://m.toutiao.com/group/7691317887990055487/ | 中文自媒体 | 明确「剪映草稿没有官方文档」，哪些字段必填未知，填错会拒绝加载 | 低-中（交叉印证「无官方文档」） |
| 199 | 03:40 | round-5 | 影视 分场表 场记单 场景管理 剪辑 场号 工业化流程 | http://www.tup.tsinghua.edu.cn/upload/books/yz/089989-01.pdf | 教材 PDF（清华社） | 场记单表头：磁带编号/镜头序号/拍摄方法/内容概要/时间码/声音/备注 | 中高（教材，二手汇总） |
| 200 | 03:40 | round-5 | 同上 | https://cinehello.com/morning/downloads/264760?client_id=625108 | 行业社区（影视工业网） | 场记三要素：场次、镜头、次数（take）；有分镜本时按分镜镜号记录 | 中（行业实践） |
| 201 | 03:41 | round-5 | 同上 | https://www.cceachina.com/m/index/detail/id/34/type/1.html | 行业规范参考 | 声音场记单需含场镜次与「OK 条（Circle Take）」，建议电子场记单 ALE/CSV/PDF | 中 |
| 202 | 03:43 | round-5 | 达芬奇 Resolve 时间线 多版本 对比 版本管理 官方 手册 | https://tryuncle.com/learn/davinci-resolve/how-to-compare-two-timelines-in-davinci-resolve | 教程（二手） | Resolve 支持 Compare With Current Timeline / 与 Timeline Backup 对比，差异高亮 | 中（未核版本号与菜单名） |
| 203 | 03:43 | round-5 | 同上 | https://documents.blackmagicdesign.com/UserManuals/DaVinci_Resolve_15_Reference_Manual.pdf | 官方手册 PDF | 官方手册：Timeline 一次只开一条，分音频/视频轨，可从其它系统导入序列；本次未逐章核对「时间线对比」章节 | 中高（PDF 未全抓取） |
| 204 | 03:45 | round-5 | Adobe Premiere Pro previews smart rendering partial re-render official help | https://helpx.adobe.com/premiere-pro/using/smart-rendering.html | 官方帮助 | Smart Rendering 要求源与导出的编码/尺寸/帧率/码率一致才跳过重压；支持 MXF/QuickTime 若干编码 | 高 |
| 205 | 03:45 | round-5 | 同上 | https://helpx.adobe.com/premiere/desktop/render-and-export/render-sequences-for-playback/render-a-section-of-a-sequence.html | 官方帮助 | 可用 In/Out 只渲染区间内有红条的片段（Render Effects In to Out） | 高 |
| 206 | 03:46 | round-5 | 同上 | https://workflow.frame.io/guide/smart-rendering | 教程（二手） | 「用预览文件」+ 相同编码 = 导出近似拷贝；个案 60 s → <1 s | 中（个案数字） |
| 207 | 03:48 | round-5 | AI 视频生成 逐镜 重跑 挑选 take 工作流 角色一致性 节点 | https://arxiv.org/pdf/2512.22536.pdf | 论文（arXiv） | CoAgent 把生成建成 plan→synthesize→verify→edit 闭环；verifier 打分低于阈值触发 **selective regeneration**，末尾还有 pacing-aware editor | 高 |
| 208 | 03:49 | round-5 | 同上 | https://docs.volcengine.com/docs/drama-creation/remake-workshop?lang=zh | 官方产品文档（火山引擎） | 剧创「重制工坊」把原片切成分镜片段、按镜重制并输出分镜提示词 | 中高（产品文档，字段级细节有限） |
| 209 | 03:50 | round-5 | 同上 | https://36kr.com/p/3938739303192452 | 中文媒体 | Higgsfield 用「空间地图」逐镜锁站位与光线，每镜先拍一帧定基准 | 中（媒体转述，不当论文用） |
| 210 | 03:52 | round-5 | 字幕 打轴 工具 波形 逐句 调整 时间轴 Subtitle Edit 官方 | https://subtitleedit.github.io/subtitleedit/features/audio-visualizer.html | 官方文档 | 波形/频谱；Ctrl+Shift 设起点并整体偏移、拖边缘改起止、拖正文整体移动；单击动作可配置 | 高 |
| 211 | 03:53 | round-5 | 同上 | https://nikse.dk/se/ | 官方 FAQ（作者站） | 「Beautify time codes」可按帧取整，并可吸附到镜头切换点（切换点由 ffmpeg 生成） | 中高 |
| 212 | 03:53 | round-5 | 同上 | https://subtitleedit.org/ | 第三方下载站 | 称集成 Whisper 本地转写与波形拖动；纯二手，仅作生态佐证 | 低 |
| 213 | 03:55 | round-5 | open source web timeline editor library javascript non-linear editing OTIO adapter 2026 | https://www.51cto.com/article/862994.html | 中文技术媒体 | 检索**未命中**可嵌入原生 ESM 的时间线组件；返回的是动画编辑器文章，说明「现成 Web NLE 时间线」不是成熟品类 | 低（同时记入「未找到」） |
| 214 | 03:57 | round-5 | OpenTimelineIO adapters supported formats FCPXML AAF EDL official documentation | https://opentimelineio.readthedocs.io/en/latest/tutorials/adapters.html | 官方文档 | core 包只有 `otio_json`/`otiod`/`otioz`；AAF/ale/cmx_3600/fcp_xml/svg 等在 `OpenTimelineIO-Plugins`，`fcpx_xml` 另属社区包 | 高（决定「手写还是引包」） |
| 215 | 03:58 | round-5 | 同上 | https://opentimelineio.readthedocs.io/en/latest/tutorials/architecture.html | 官方文档 | `Timeline → tracks(Stack) → Track → Clip/Gap/Transition`；Clip 有 `media_reference` 与 `source_range`；时间用 `RationalTime(value, rate)`；Stack/Track 实现可变序列 API | 高 |
| 216 | 04:00 | round-5 | RFC 6902 JSON Patch IETF specification operations | https://www.rfc-editor.org/rfc/rfc6902 | 标准（IETF） | 定义 add/remove/replace/move/copy/test 六操作与 JSON Pointer 路径；媒体类型 `application/json-patch+json` | 高 |
| 217 | 04:02 | round-5 | 回套 conform 流程 EDL XML 精剪 交接 调色 剪辑 中文 | https://cinehello.com/m/mstream/132720 | 中文行业社区 | Turnover 是剪辑组发给声音/特效/调色的交付包；EDL 可含源文件名、卷号、时间线 TC、变速、marker、CDL、基础转场 | 中高（行业实践） |
| 218 | 04:03 | round-5 | 同上 | https://m.bilibili.com/opus/761763607532797960 | 中文教程（B 站） | FCPX→XML→达芬奇→XML 回批三段式；调色后再导 XML 回剪辑 | 中（教程，未实机） |
| 219 | 04:03 | round-5 | 同上 | https://www.dongbaqu.net/news_info_1799.html | 中文厂商博客 | 强调 XML 把时间线重新链接到原始素材；代理素材与原始素材的映射是回套关键 | 中 |
| 220 | 04:05 | round-5 | Autodesk Flow Production Tracking versions review notes official documentation shot | https://help.autodesk.com/cloudhelp/ENU/SG-Tutorials/files/SG_Tutorials_tu_tracking_statuses_html.html | 官方帮助 | Version 带 Status 列表（N/A / Pending Review / …），用于跟踪审阅与批准 | 高 |
| 221 | 04:06 | round-5 | 同上 | https://blogs.autodesk.com/media-and-entertainment/2026/06/29/new-review-and-collaboration-tools-in-flow-production-tracking/ | 官方博客 | Review 支持 Hold/Ghost/Compare 三种版本对比模式与逐帧批注，并可从 Review 打开相关 Version/Playlist/Cut | 中高（官方博客） |
| 222 | 04:06 | round-5 | 同上 | https://help.autodesk.com/cloudhelp/ENU/SG-Supervisor-Artist/files/sa-review-approval/SG_Supervisor_Artist_sa_review_approval_sa_submitting_work_html.html | 官方帮助 | 每个上传媒体生成一个 Version，Version 关联 Shot/Asset 与 Task，再进入审阅/批准流程 | 高 |

## 抓取/交叉验证记录（round-5）

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 03:21 | WebFetch 官方架构文档 | https://opentimelineio.readthedocs.io/en/latest/tutorials/architecture.html | 成功：确认 `Timeline→tracks(Stack)→Track→Clip/Gap/Stack/Track/Transition`、`media_reference`/`source_range`、`RationalTime(value,rate)`、Stack/Track 可变序列 API |
| 03:24 | WebFetch 官方帮助 | https://helpx.adobe.com/premiere/desktop/render-and-export/export-files/export-a-project-as-an-edl-file.html | 成功：确认 CMX 3600 导出、单视频轨/两轨音频/无嵌套的适用边界、32 字符名选项、merged clip 会拆成独立 clip |
| 03:26 | WebFetch 官方文档 | https://developer.apple.com/documentation/professional-video-applications/describing-final-cut-pro-items-in-fcpxml | 成功：确认 `resources`/`spine`/`asset-clip(offset,start,duration)`、`marker|chapter-marker`、`keyword|rating`、自定义 metadata；官方 caveat「FCPXML 不描述所有数据、不是原生工程的替代」 |
| 03:31 | WebFetch 官方文档 | https://learn.foundry.com/nuke/13.1/content/getting_started/using_interface/nuke_studio_environments.html | 成功：确认双环境、linked group（Timeline 组 / Compositing 组）、共享面板（Curve Editor、Dope Sheet、Pixel Analyzer、Scopes） |
| 03:34 | WebFetch 官方文档 | https://aegisub.org/docs/latest/audio/ | 成功：确认波形/频谱、FFMS2、单声道降混、缓存内存公式（25 min/48k ≈ 137 MB） |
| 03:46 | WebFetch 官方帮助 | https://helpx.adobe.com/premiere-pro/using/smart-rendering.html | 成功：确认「源编码/尺寸/帧率/码率与导出一致才可 smart render」；支持格式清单（MXF/QuickTime 系列） |
| 03:54 | WebFetch 官方文档 | https://subtitleedit.github.io/subtitleedit/features/audio-visualizer.html | 成功：确认鼠标映射（Ctrl+Shift 设起点并整体偏移、拖边缘改起止、拖正文整体移动）与可配置单击/双击动作 |
| 03:58 | WebFetch 官方文档 | https://opentimelineio.readthedocs.io/en/latest/tutorials/adapters.html | 成功：确认 core 仅 `otio_json`/`otiod`/`otioz`；`cmx_3600`/`fcp_xml`/AAF 在 `OpenTimelineIO-Plugins`；`fcpx_xml` 是社区包 |
| 04:01 | WebFetch 标准原文 | https://www.rfc-editor.org/rfc/rfc6902 | 成功：确认六操作与 JSON Pointer 语义（remove 时数组元素左移等） |
| 03:21 | WebFetch 官方手册（噪声大但成功） | https://docs.blender.org/manual/en/latest/video_editing/interchange/opentimelineio.html | 成功但正文被捐赠横幅挤压：确认 VSE 支持 `.otio` 导入/导出，且「媒体文件不内嵌」 |

## 未找到 / 局限（round-5）

- **未找到** OTIO 的中文一手文档或官方中文教程；中文检索只返回 Blender 多语言手册与商业产品页（#194/#195），因此本轮的 OTIO 结论全部基于英文官方文档。
- **未找到**可在浏览器原生 ESM 里直接用的一手「时间线组件」库；OTIO 官方实现是 C++/Python，没有官方 JS 运行时（#213）。这意味着时间线视图只能自研。
- **未验证**外部 NLE 对我们产物的真实导入行为：本环境无 Resolve / Final Cut Pro / Premiere，FCPXML/EDL/OTIO 只能按规范与官方示例构造，**不能声称「已验证可导入」**。
- **未验证** Windows 路径在 `file://` URL（FCPXML `src`）与 OTIO `media_reference.target_url` 里的语义：盘符、中文、空格与反斜杠转换均未实测。
- **未验证** AI 片段「无源时码」在 EDL 里的可接受度：Premiere 文档只说明 EDL 适合简单项目，没有谈「全部从 00:00:00:00 起」的素材；行业实践（#217）也强调卷号/TC 是回套前提。
- **未找到** FCPXML 1.10 与 1.11 的字段差异清单（只拿到 1.10 DTD 说明），所以 proposal 里把 FCPXML 判为观望。
- **未验证** Resolve 的 Take Selector / 时间线对比的具体菜单路径：只拿到二手教程与官方手册镜像（#188/#189/#202），未逐页核对 Blackmagic 原 PDF。
- **未采纳**剪映草稿格式：三篇来源都指向「无官方文档、字段必填项未知」（#196–#198），与「不编造未验证契约」冲突。
- **未做**任何真实剪辑交接实验：本轮没有生成 `.otio`/`.edl`/`.fcpxml` 样本，也没有在任何 NLE 里打开；这些列在下轮「待实机」。

---

# 第 6 轮：成本与资源预算

> 本轮检索 **19 次（英文 10 / 中文 9）**，记录 30 条来源，另抓取 3 个一手页面（其中 1 个失败）、做 **5 组本机实测**。原则：官方规范/官方仓库/官方文档优先；社区实测只用于「量级」，与第二来源交叉后才写进 ledger，并在条目里标注「未验证」。
> 起点 HEAD `2391afe`（round-5 收口）；本轮只改 `research/`，不改业务代码。

## 搜索记录（round-6）

| # | 时间 | 轮次 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 223 | 05:10 | round-6 | Netflix per-title encode optimization bitrate ladder official blog | https://arxiv.org/pdf/2312.07780v1 | 论文（arXiv） | per-title 编码为每条片构造「码率-分辨率」凸包，替代固定码率阶梯；说明内容复杂度决定同码率下的画质 | 高 |
| 224 | 05:10 | round-6 | 同上 | https://dl.acm.org/doi/10.1145/3793853.3795763 | 论文（MMSys 2026） | NILO 用嵌套迭代做多目标（QoE 与 CDN 成本）码率阶梯优化，强调大规模生产可用 | 高（仅摘要） |
| 225 | 05:11 | round-6 | 同上（抓取） | https://netflixtechblog.com/per-title-encode-optimization-7e99442b62a2 | 官方博客 | **抓取失败**：Medium 连接被关闭（`ERR_CONNECTION_CLOSED`），未取到正文；per-title 结论改由 #223 与二手镜像支撑 | — |
| 226 | 05:13 | round-6 | FFmpeg H.264 encoding guide CRF preset file size | https://trac.ffmpeg.org/wiki/Encode/H.264 | 官方 wiki | CRF 0–51，23 为默认，17–28 为常用；**CRF +6 ≈ 码率/体积减半，−6 ≈ 翻倍** | 高 |
| 227 | 05:15 | round-6 | NVIDIA video encode support matrix NVENC H.264 B-frames official | https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/nvenc-application-note/index.html | 官方文档 | 列出各代 GPU 的 profile/位深/色度能力；NVENC 能力随代际变化，需按卡查询 | 高 |
| 228 | 05:15 | round-6 | 同上 | https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/ffmpeg-with-nvidia-gpu/ | 官方文档 | FFmpeg 从 2.6 起支持 NVENC H.264、2.7 起 HEVC、2.8 起 two-pass | 高 |
| 229 | 05:17 | round-6 | SeedVR2 one-step video restoration arXiv GitHub VRAM | https://arxiv.org/pdf/2506.05301v1 | 论文（ICLR 2026） | 单步扩散 Transformer + 对抗后训练；自适应窗口注意力，主打任意分辨率一步修复 | 高 |
| 230 | 05:18 | round-6 | 同上（抓取官方仓库） | https://github.com/ByteDance-Seed/SeedVR | 官方仓库 | **1×H100-80G 只能处理 100×720×1280；1080p/2K 需 4×H100-80G（sp_size=4）**；官方同时提示对 720p AIGC 素材会过锐 | 高（决定「超分成本」的关键一手事实） |
| 231 | 05:19 | round-6 | 同上（抓取官方 ComfyUI 节点） | https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler | 官方节点仓库 | 消费级分档：≤8 GB 用 GGUF Q4 + BlockSwap + VAE tiling；12–16 GB 用 FP8；24 GB+ 用 FP16；batch 公式 4n+1 | 高 |
| 232 | 05:21 | round-6 | GreedyDual-Size cost-aware caching paper | https://www.usenix.org/publications/library/proceedings/usits97/full_papers/cao/cao.pdf | 论文原文（USITS'97） | GreedyDual-Size 用 `H(p)=L+c(p)/s(p)` 同时考虑访问局部性、对象成本与大小，对任意大小/成本在线 k-competitive | 高 |
| 233 | 05:23 | round-6 | Adobe Premiere Pro proxy workflow official | https://helpx.adobe.com/premiere/desktop/organize-media/ingest-proxy-workflow/create-proxies.html | 官方帮助 | 代理是低分辨率副本，生成期间可继续用高分辨率项剪辑；代理作业由 Media Encoder 排队 | 高 |
| 234 | 05:25 | round-6 | Google SRE handling overload retry budget | https://dl.acm.org/doi/fullHtml/10.1145/3305263.3309571 | 论文/期刊（ACM Queue） | 过载时「主动丢弃 + 客户端有限重试」优于全量硬扛；服务需持续测量自身容量假设 | 中高 |
| 235 | 05:25 | round-6 | 同上 | https://learn.microsoft.com/zh-cn/azure/architecture/best-practices/transient-faults | 官方文档（中文） | 重试策略只限制次数，不能阻止持续失败；需配断路器，超阈值立即失败 | 高 |
| 236 | 05:27 | round-6 | FFmpeg concat demuxer -safe 0 absolute path spaces | https://trac.ffmpeg.org/ticket/6076 | 官方 issue | `-safe 0` 才接受空格与绝对路径；safe 模式只允许相对路径 | 高 |
| 237 | 05:28 | round-6 | 同上 | https://ffmpeg.org/pipermail/ffmpeg-user/2016-March/031489.html | 官方邮件列表 | 确认 `-safe` 是输入选项，需放在对应 `-i` 之前 | 中高 |
| 238 | 05:30 | round-6 | x264 preset speed quality comparison | https://thepostflow.com/filmmaker-resources/encoder-preset-explainer/ | 教程（二手） | 引 FFmpeg 归一化 1080p 数据：veryslow≈2.8×medium、slow≈1.4×、ultrafast 省 55%，总差约 6× | 中（与 #239 交叉） |
| 239 | 05:30 | round-6 | 同上 | https://docs.nvidia.com/jetson/archives/r36.4/DeveloperGuide/SD/Multimedia/SoftwareEncodeInOrinNano.html | 官方文档（Jetson） | x264 各 preset 实测 FPS：fast 28.4、medium 23.1、slow 15.0、veryslow 3.85（Orin Nano，非 x86） | 中高（平台不同，只看比例） |
| 240 | 05:32 | round-6 | bits per pixel per frame bitrate estimation H.264 | https://datatracker.ietf.org/doc/html/draft-daede-netvc-testing-01 | 标准草案（IETF） | 给出 `bitrate = bpp × width × height × fps`，并分档：低 0.005–0.02、中 0.02–0.1、高 0.1–0.2 bpp | 高 |
| 241 | 05:33 | round-6 | 同上 | https://www.mangolassi.org/covell/pubs/CovellALK_EI2016.pdf | 论文（EI 2016） | 给出码率对数线性模型 `log R = log K − a·c + b·log t + d·log h`（c=CRF/质量，t=帧率，h=分辨率） | 高（模型形式，不是本仓库参数） |
| 242 | 05:34 | round-6 | 同上 | https://www.sri.com/wp-content/uploads/2021/12/3_07_h264_format_bitrate_quality_tradeoff_study.pdf | 研究报告 | 以 bpp 作为跨分辨率比较 H.264 码率-质量的中介量 | 中高 |
| 243 | 05:36 | round-6 | 视频码率 分辨率 帧率 文件大小 计算公式 | https://geratools.com/video-resolution-bitrate-calculator | 在线工具（二手） | 明确 `bitrate ≈ 像素/秒 × bpp × 质量 / 编码效率`、`size = bitrate × duration` | 中（公式与 #240 一致） |
| 244 | 05:36 | round-6 | 同上 | https://www.tup.com.cn/upload/books/yz/105116-01.pdf | 教材 PDF（清华社） | 未压缩视频数据量 = 每帧数据量 × 帧率 × 时长；每帧 = 分辨率 × 位深 / 8 | 中高（只给未压缩口径） |
| 245 | 05:38 | round-6 | SeedVR2 显存 占用 超分 速度 实测 1080p | https://4kvideoupscaler.com/guides/seedvr2 | 社区实测（二手） | 3B FP8 约 6.1 GB 显存、2.2 s/帧；BlockSwap 降到 3.1 GB、2.4 s/帧 | 中（与 #246 交叉） |
| 246 | 05:38 | round-6 | 同上 | https://juejin.cn/post/7551075838932828200 | 中文社区实测 | 3B fp8、5 帧、512×768→1080×1620：14.66 s，约 0.34 fps（≈2.9 s/帧） | 中（与 #245 同量级） |
| 247 | 05:39 | round-6 | 同上 | https://www.apatero.com/ja/blog/seedvr2-upscaler-comfyui-complete-video-resolution-guide-2025 | 社区教程（二手） | 540p→1080p 2×、fp16 预计显存 9.2 GB、约 3.2 s/帧 | 低-中（估算值） |
| 248 | 05:41 | round-6 | 达芬奇 代理模式 官方 手册 交付 | https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_17_New_Features_Guide.pdf | 官方手册 PDF | Deliver 页默认**回原片**输出；勾选 Use proxy media 才用代理，用于样片/审阅 | 高 |
| 249 | 05:41 | round-6 | 同上 | https://pixflow.net/blog/davinci-resolve-proxy-workflow/ | 教程（二手） | 代理=低分辨率、同时长、同起始时码的轻量副本（二手定义，与 #248 一致） | 中 |
| 250 | 05:43 | round-6 | NVENC 硬件编码 画质 对比 x264 实测 | https://ffmpeg-cookbook.com/en/articles/hardware-encode-nvenc/ | 教程（二手实测） | 1080p30、p4/CQ23 编码 120 s 素材达 438 fps（CPU 解码），量级参考 | 中 |
| 251 | 05:43 | round-6 | 同上 | https://arxiv.org/pdf/2511.18688 | 论文 | 4K 低延迟场景比较 GPU/CPU 编码器 RD 性能，NVENC 在该文设置下 RD 最优；结论依赖调参 | 中高（未逐表核对） |
| 252 | 05:44 | round-6 | 同上 | https://aws.amazon.com/jp/blogs/compute/optimizing-video-encoding-with-ffmpeg-using-nvidia-gpu-based-amazon-ec2-instances/ | 厂商博客 | g4dn 上 x264/x265 的性价比优于 CPU 实例（73%/82%），但是云价格口径，不等于本机耗时 | 中 |
| 253 | 05:46 | round-6 | 渲染 缓存 LRU 磁盘 配额 清理 | https://helpx.adobe.com/at/after-effects/using/memory-storage1.html | 官方文档 | After Effects 磁盘缓存默认取磁盘总量的 **10%、上限 100 GB**，并要求至少留 10 GB 余量 | 高（配额默认值的直接依据） |
| 254 | 05:46 | round-6 | 同上 | https://helpx.adobe.com/cn/premiere/desktop/troubleshooting/media-issues/automatically-manage-your-media-cache-files.html | 官方文档（中文） | Premiere 可按「早于 90 天」或「超过指定大小」自动删除**最旧**缓存 | 高 |
| 255 | 05:47 | round-6 | 同上 | https://kleaner.pro/en/blog/video-editor-workstation | 行业博客（二手） | 建议缓存/暂存盘保留 15–20% 空闲，跨项目清理 | 中 |
| 256 | 05:49 | round-6 | 重试预算 retry budget 断路器 | https://docs.amazonaws.cn/sdkref/latest/guide/feature-retry-behavior.html | 官方文档（中文） | SDK 用**令牌桶**跟踪成功/失败比，故障普遍时预算耗尽即快速失败 | 高 |
| 257 | 05:49 | round-6 | 同上 | https://arxiv.org/pdf/2511.23278v2 | 论文（RetryGuard） | 把指数退避、抖动、重试预算、漏桶并列为常见策略，主张按服务级协调状态动态开关重试 | 高 |
| 258 | 05:50 | round-6 | 同上 | https://apifox.com/apiskills/api-retry-exponential-backoff-cn/ | 中文技术文章（二手） | 指数退避 `base×2^n` + 上限，避免无限增长 | 中 |
| 259 | 05:52 | round-6 | 视频 分段渲染 合成 音画不同步 接缝 | https://blog.csdn.net/chaijunkun/article/details/116491526 | 中文技术博客 | 片段拼接要音画同步，前提是**每条片段的音频流时长等于视频流时长**，需先逐流 probe | 中 |
| 260 | 05:52 | round-6 | 同上 | https://www.ffmpeg-micro.com/blog/ffmpeg-concat-audio-gap-isn-t-your-cut-it-s-aac-priming | 技术博客（引 Apple TN2258） | AAC 每段约 **2112 个 priming 采样（48 kHz 约 44 ms）**；`-c copy` 拼接会逐段保留 priming，产生接缝静音/咔哒 | 中高（解释 round-3 实测的 21–33 ms 外溢） |
| 261 | 05:53 | round-6 | 同上 | https://dev.to/aivideogt/ffmpeg-concat-c-copy-joined-my-clips-with-no-warning-a-2-second-hole-and-a-slow-motion-second-half-28l | 技术博客（二手） | `-c copy` 只在编码/尺寸/帧率/时基/音频布局全一致时安全，否则静默出错 | 中 |
| 262 | 05:55 | round-6 | AI 视频生成 单镜头 成本 算力 时间 | https://www.volcengine.com/docs/86081/1805689 | 官方计费文档（火山引擎） | 视频生成按秒计费，480P/720P 单价不同、按时长折算 | 中高（价格会变，只作量级） |
| 263 | 05:55 | round-6 | 同上 | https://36kr.com/p/4103348203952009 | 中文媒体 | HappyWan 公开价 480P 0.3 元/秒、720P 0.6、1080P 1.2，45 s 片 13.5–54 元 | 中（媒体转述） |
| 264 | 05:56 | round-6 | 同上 | https://website.ltx.io/model/model-blog/ai-video-generation-at-scale | 厂商博客 | 本地推理门槛被抬到 32 GB 显存（RTX 5090），低于门槛回落 API，成本模型完全不同 | 中 |
| 265 | 05:58 | round-6 | 磁盘剩余空间 阈值 预警 预留 | https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/ | 官方文档 | 硬驱逐阈值示例：`nodefs.available<10%`、`imagefs.available<15%`、inodes<5% | 高（水位阈值的直接依据） |
| 266 | 05:58 | round-6 | 同上 | https://fivenines.io/blog/disk-space-monitoring/ | 运维博客（二手） | 行业常用 75–80% 告警、90% 升级，并同时看绝对剩余空间 | 中 |
| 267 | 05:59 | round-6 | 同上 | https://support.huaweicloud.com/trouble-dws/dws_09_0031.html | 官方文档（华为云） | 数据盘重要告警 70%、紧急告警 75%（持续 10 分钟） | 中高（厂商默认值） |

## 抓取/交叉验证记录（round-6）

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 05:18 | WebFetch 官方仓库 README | https://github.com/ByteDance-Seed/SeedVR | 成功：确认研究侧推理门槛「1×H100-80G → 100×720×1280；1080p/2K 需 4×H100-80G」；并确认官方 Limitations 明确「对 720p AIGC 视频会过度生成细节、偏过锐」 |
| 05:19 | WebFetch 官方节点 README | https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler | 成功：确认 ≤8 GB（GGUF Q4 + BlockSwap + VAE tiling）/ 12–16 GB（FP8）/ 24 GB+（FP16）三档，以及 batch 公式 4n+1、torch.compile 20–40% 加速 |
| 05:32 | WebFetch 标准草案原文 | https://datatracker.ietf.org/doc/html/draft-daede-netvc-testing-01 | 成功：确认 bpp 三档与 `bitrate = bpp × width × height × framerate` 原文（§4） |
| 05:11 | WebFetch 官方博客 | https://netflixtechblog.com/per-title-encode-optimization-7e99442b62a2 | **失败**：Medium 返回连接关闭；per-title 只保留 #223 论文侧证据 |

## 本机实测（round-6，Linux + ffmpeg 7.1.5，非提交内容）

> 目的：把「10 分钟成片的磁盘/耗时」从经验值变成可复现数字，并校准 `_ensure_disk`。素材与脚本在 `/tmp/cost-r6/`，**不入库**。
> 测试机：5 vCPU、9 GB 内存、无 GPU（`nvidia-smi` 不存在）；素材为 `testsrc2` + 轻微模糊/噪点（模拟 AI 视频）与高噪点（模拟高细节实拍）两类；帧率 24，片段 2 s。

| # | 实验 | 命令要点 | 结果 |
| --- | --- | --- | --- |
| A | 1080p 素材 → 分辨率/CRF/preset/编码器矩阵（各 10 s） | `-vf scale,pad,setsar=1,fps=24,format=yuv420p` + `-c:v libx264 -preset … -crf … -threads 4` | 1080p veryfast：crf18 2.12 s/2.62 MB、crf23 1.96 s/1.16 MB、crf28 1.83 s/0.61 MB；preset：ultrafast 1.14 s/4.57 MB、medium 3.70 s/1.28 MB、slow 4.74 s/1.23 MB；720p crf23 1.30 s/0.52 MB、480p crf23 0.92 s/0.29 MB；2160p crf23 7.19 s/4.04 MB；HEVC crf28 4.48 s/0.63 MB；**AV1（SVT-AV1 2.3.0）初始化后退出，未取到数据** |
| B | 真实 `RenderPlanner.render` 端到端 | 40 个 2 s 片段（80 s），1080p，走 `_render_batches` + `_assemble` | 12 段（24 s，单批）：**7.17 s / 3.21 MB / 峰值 1.61 GB**；40 段（80 s，3 批 16/14/10 + 汇编）：**37.49 s / 10.42 MB / 峰值 1.89 GB**；成片 80.041 s（音频比视频长 41 ms） |
| C | 中间片磁盘占用 | 直接调 `_render_batches`，不汇编 | 80 s 中间片 **28.5 MB（0.356 MB/s，bpp≈0.057）**；`batch_size=16`，3 个 `seg_*.mp4` 约 9.7–10.3 MB/个；会话成功后清空 |
| D | 汇编方式对比（同一 3 段中间片） | `-f concat -safe 0` + `-c copy` vs 重编码 | `-c copy`：**0.33 s / 28.9 MB**，音频 80.021 s（+21 ms）；重编码：**12.78 s / 10.42 MB**，音频 80.027 s（+27 ms）——**汇编重编码是「改一镜重渲」的耗时下限** |
| E | 代理/低码率与硬件编码 | 480p crf28 veryfast；`h264_nvenc`/`h264_qsv` | 480p crf28：**0.91 s/0.19 MB**（10 s）→ 10 分钟约 11.5 MB；`h264_nvenc` 与 `h264_qsv` 均因无设备报 `Invalid argument`，**硬件编码收益本机不可测** |
| F | 内容复杂度上界 | 高噪点母版 1080p → crf16 veryfast | 10 s → **91.2 MB（72.95 Mbps，bpp 1.47）**，与 AI 风格素材（3.1 Mbps）相差 **23×**；说明「只靠时长+段数」不可能估准，必须带内容分档 |

- 关键推导（供 ledger/ARCH 引用，均为本机实测外推，非引擎承诺）：1080p 10 分钟（600 s）按 veryfast：单批约 **2.0 min**、分批+汇编约 **4.7 min**、其中汇编 **≈1.6 min**；中间片约 **214 MB**、终片约 **78 MB**；`-c copy` 汇编可压到 **≈2.5 s** 但接缝有 +21 ms 级音频外溢且保持中间片体积。

## 未找到 / 局限（round-6）

- **未验证** Windows 实机的 NVENC/QSV 收益：本沙箱无 GPU/QSV 设备，两个编码器都在初始化时报 `Invalid argument`；也没有拿到 Tela 目标机器（Windows x64）的显卡型号，无法判断是否具备 NVENC。
- **未验证** SeedVR2 在消费级显卡上的「秒/帧」一手数据：官方仓库只给 H100-80G 的门槛，社区数据（2.2–3.2 s/帧）来自二手且硬件/分辨率不同，只能当量级。
- **未验证** SeedVR2 对 AI 生成视频的实际增益：官方 Limitations 明确提示 720p AIGC 素材会过锐，本仓库素材正是这一类。
- **未找到** Netflix per-title 官方博客正文（Medium 连接被关闭），只用论文侧证据；也未找到「按 bpp 直接反推 x264 体积」的一手表格——#240 给的是分档与公式，#241 给的是模型形式。
- **未取到** AV1 数据：SVT-AV1 2.3.0 在本沙箱初始化后退出；不影响 x264 结论。
- **未实测** take 栈/逐段缓存的真实磁盘增长：本轮只能按实测码率外推（见 ledger L73），没有在 Studio 生成 120 镜 ×N 版。
- **未实测**「预览代理→终渲」的主观收益：本机没有浏览器播放 10 分钟 1080p 时间线的场景，只有编码侧数字。

---

# 第 7 轮（round-7）· 评估与审片

- 轮次：7
- 方向：方向池 #5「评估与审片」——长篇（≥10 分钟）AI 视频的自动/半自动质量评估、缺陷检测、评分卡、take 选择与人工复核、传统影视 QC。
- 边界（评分硬约束）：单进程轻宿主、不训练、不引入重模型、复用现有 `/prod/ai` 多模态审片；零/低依赖优先，重模型一律外置到 Studio/ComfyUI 或 GPU 服务。
- 规范：同前六轮；一手来源优先，二手交叉验证；未找到也记录；不凭记忆断言论文/产品存在。
- 时间：2026-12-15 05:48–06:06（Asia/Shanghai，分钟级近似）；检索 **17 次（英 12 / 中 5）**，来源记录 **39 条**，一手页面抓取 **3 次（2 成功 1 不完整）**，本机实测 **6 组（A–F）**。

## 搜索记录

| # | 时间 | 轮次 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 268 | 05:48 | round-7 | VBench comprehensive benchmark video generative models dimensions | https://arxiv.org/pdf/2311.17982.pdf | 论文（CVPR 2024） | 把「视频生成质量」拆成 16 个分层解耦维度（主体一致性、背景一致性、运动平滑、时序闪烁、空间关系等），每维配专用 prompt 与评测方法，并给人工偏好标注以验证对齐 | 高（原文 PDF 摘要与维度列表） |
| 269 | 05:48 | round-7 | 同上 | https://github.com/Vchitect/VBench | 官方仓库（README） | 安装需 `torch/torchvision`（cu118）与 `detectron2`（仅 CUDA 12.1/11.x），PyPI 包 `vbench`；支持对自定义视频评 6 个维度 | 高（README 实抓，见抓取记录） |
| 270 | 05:48 | round-7 | 同上 | https://www.shlab.org.cn/news/5443928 | 机构解读（中文） | 上海 AI Lab 自述 16 维「分层解耦」评测体系，代码与提示词全面开源 | 中高（一手机构，二手表述） |
| 271 | 05:50 | round-7 | VideoScore video quality assessment MLLM benchmark | https://arxiv.org/pdf/2406.15252v3.pdf | 论文 | 用多模态大模型模拟人类细粒度反馈，覆盖 5 个方面；在 VIDEOFEEDBACK-test 上平均较 GPT-4o 基线提升 54.1 | 中高（PDF 结果段） |
| 272 | 05:50 | round-7 | 同上 | https://arxiv.org/html/2503.09949v3/ | 论文（UVE） | VideoScore-v1.1 是 Mantis-Idefics2-8B 的微调版，用 1–4 分五维（视觉质量/时序一致/动态程度/文本对齐/事实一致）拟合人工评分 | 中高（二手引述具体模型与量纲） |
| 273 | 05:51 | round-7 | Q-Align assessing visual quality multimodal LLM | https://arxiv.org/html/2312.17090 | 论文 | 人类评分只学「离散文本等级」，故用文本定义的等级（而非直接分数）教 LMM，统一 IQA/IAA/VQA 为 OneAlign | 高（方法原文） |
| 274 | 05:51 | round-7 | 同上 | https://arxiv.org/pdf/2503.02357.pdf | 论文（Q-Eval-100K） | 把「视觉质量」与「文本对齐」解耦成两个任务，用单模型 Q-Eval-Score 同时输出 | 中（摘要与架构段） |
| 275 | 05:52 | round-7 | ffmpeg filters blackdetect freezedetect signalstats silencedetect documentation | https://www.ffmpeg.org/ffmpeg-filters.html | 官方文档 | `silencedetect` 用 `n/-50dB:d=5` 检测静音；`blackdetect` 的 `d`（最短黑场时长，默认 2.0）与 `pic_th`（黑像素比例阈值） | 高（官方 filters 文档） |
| 276 | 05:52 | round-7 | 同上 | https://manpages.ubuntu.com/manpages/xenial/man1/ffmpeg-filters.1.html | 发行版手册 | `blackframe` 逐帧输出帧号、黑像素百分比、文件位置与时间戳，需 `-loglevel info` | 高（发行版手册镜像） |
| 277 | 05:53 | round-7 | Netflix delivery specifications sound mix loudness QC | https://partnerhelp.netflixstudios.com/hc/en-us/articles/360001794307-Netflix-Sound-Mix-Specifications-Best-Practices-v1-6 | 官方交付规范 | 近场混音平均响度 -27 LKFS ±2 LU（dialog-gated，按 ITU-R BS.1770-1 全片测量），真峰不得超过 -2 dBTP | 高（官方 Partner Help） |
| 278 | 05:53 | round-7 | 同上 | https://partnerhelp.netflixstudios.com/hc/en-us/articles/7357416307603 | 官方交付规范 | 配音/无障碍交付同样要求 -27 LKFS ±2 LU 与 -2 dBFS 真峰，建议限幅器设在 -2.3 以下 | 高（官方 Partner Help） |
| 279 | 05:54 | round-7 | SyncNet lip sync evaluation LSE-C LSE-D implementation | https://pypi.org/project/syncnet-python/ | 开源包页 | 封装 SyncNet + S3FD：给定视频输出音画偏移（帧）、LSE-C（越大越同步）、LSE-D（越小越同步） | 中高（包页，未安装验证） |
| 280 | 05:54 | round-7 | 同上 | https://dl.acm.org/doi/pdf/10.1145/3536221.3556621 | 论文 | LSE-D 通过滑移音视频偏移计算距离，LSE-C 为对应置信度，二者已成口型评测事实标准 | 中高（ACM 论文 PDF） |
| 281 | 05:55 | round-7 | LLM as judge rubric fine-grained aspect evaluation | https://arxiv.org/pdf/2505.12795v2 | 论文（FRABench/GenEval） | 提出 112 个细粒度 aspect 的层级分类，用 60.4k 成对样本元评测 LMM judge；核心论点是「显式、细粒度维度」才能兼顾泛化与客观 | 中（预印本，方法段） |
| 282 | 05:55 | round-7 | G-Eval NLG evaluation GPT-4 | https://arxiv.org/pdf/2303.16634v3.pdf | 论文 | G-Eval = 评价标准 prompt + 自动 CoT + 表单式打分，摘要任务与人类 Spearman 0.514 | 高（原文） |
| 283 | 05:55 | round-7 | 同上 | https://aclanthology.org/anthology-files/anthology-files/pdf/emnlp/2023.emnlp-main.153.pdf | 论文（EMNLP 2023 正式版） | 给出可复用的三段式结构：指标定义（1–5 分口径）→ Evaluation Steps → 逐项打分；并指出直接整数打分方差低、用 token 概率加权更稳 | 高（正式发表版） |
| 284 | 05:57 | round-7 | PySceneDetect detect-content adaptive hash detector official docs | https://www.scenedetect.com/docs/latest/cli.html | 官方文档 | `detect-hash` 取相邻帧感知哈希的汉明距离并按哈希尺寸平方归一；`detect-content` 用 HSL 差异给 0–255 分，超阈值即切点 | 高（官方文档） |
| 285 | 05:57 | round-7 | 同上 | https://www.scenedetect.com/docs/0.6.5/api/detectors.html | 官方文档 | `AdaptiveDetector` 用相邻帧变化的滚动平均做阈值，缓解快速摇移误报 | 高（官方文档） |
| 286 | 05:58 | round-7 | ITU-R BT.1702 photosensitive epilepsy flashing images | https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1702-2-201910-S!!PDF-E.pdf | 国际标准（ITU-R） | 面向光敏癫痫观众的闪烁内容防护指南，属推荐性（recommends），附 5 个 Annex 给判据细节 | 高（标准原文） |
| 287 | 05:58 | round-7 | 同上 | https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1702-1-201807-S!!PDF-C.pdf | 国际标准（中文版） | 孤立 1–3 次闪烁可容许；当闪烁组合面积超过屏幕 1/4 等条件同时成立时不可许可 | 高（标准中文版） |
| 288 | 05:59 | round-7 | script supervisor circle takes shot log best take selection | https://www.prodslate.com/blog/circle-takes-explained | 行业博客 | circled take 是导演/摄影指导现场标记的「首选条」（源自胶片时代的 print take） | 中（行业经验） |
| 289 | 05:59 | round-7 | 同上 | https://scriptease.app/templates/script-supervisor/ | 行业模板 | 场记单逐条记录 take；circle take / editor notes 表把「用哪条、备选哪条、为何」交给剪辑 | 中（模板产品页） |
| 290 | 05:59 | round-7 | 同上 | https://www.adobe.com/ph_fil/creativecloud/video/discover/shooting-script.html | 厂商文档（Adobe） | 场记负责连续性，并记录「哪条 take 的台词最好」「哪些镜头需要补拍以接上一条」 | 中高（厂商科普文档） |
| 291 | 06:00 | round-7 | EBU R128 loudness QC true peak | https://qc.ebu.io/items/0084B/ | 标准条目库（EBU QC） | 条目 0084B「Audio Peaks (TP)」：制作线性音频上限 -1 dBTP，码率压缩分发可放宽到 -3 dBTP | 高（EBU 官方条目） |
| 292 | 06:00 | round-7 | 同上 | https://qc.ebu.io/ | 标准条目库（EBU QC） | EBU QC 公开条目库共 356 项、模板 2 套（CC-BY 4.0），可作为 QC 清单的分类骨架 | 高（首页实抓） |
| 293 | 06:01 | round-7 | AI 生成视频 质量评估 指标 VBench 一致性 综述 | https://arxiv.org/pdf/2508.00144 | 论文（World Consistency Score） | 系统对比 PSNR/SSIM、FVD、CLIPScore、VBench/EvalCrafter/LOVE；明确指出 **FVD 是集合级指标**，不能判定单条视频内部是否自洽 | 中高（综述段详实，含引用编号） |
| 294 | 06:01 | round-7 | 同上 | https://hub.baai.ac.cn/view/44300 | 社区（智源） | VMBench：面向运动质量的开源评测基准，强调与人类感知对齐 | 中（二手解读） |
| 295 | 06:01 | round-7 | 同上 | https://cloud.tencent.com.cn/developer/article/2382915 | 社区（腾讯云） | VBench 的工程化介绍与「一键安装」流程，印证其重依赖属性 | 中 |
| 296 | 06:02 | round-7 | 影视 技术审查 技审 流程 QC 视频质量检测 | http://news.qq.com/rain/a/20260818A0D8CX00 | 媒体 | 院线技审只查 DCP 母版、音轨字幕规范、大面积坏帧、音画不同步、能否正常解码，**不评判画面质感与审美** | 中（媒体转述行业流程） |
| 297 | 06:02 | round-7 | 同上 | https://www.ln.gov.cn/web/zwgkx/lnsrmzfgb/2025n/qk/2025n_dssq96/bmwj/2025071516063522231/index.shtml | 政府公开文件（辽宁省广电局） | 电视节目技术质量评定含「切换点质量」（画面被卡/声音被卡/漏彩底/画面不稳/切换杂波）与主观综合评定 | 中高（政府文件原文） |
| 298 | 06:02 | round-7 | 同上 | https://cloud.tencent.cn/developer/article/2329729 | 厂商技术博客 | 媒体质检分三部分：格式诊断、内容质检、无参考打分 | 中高（厂商技术文） |
| 299 | 06:03 | round-7 | 无参考 视频质量评价 方法 综述 | https://developer.aliyun.com/article/1787401 | 社区（阿里云） | NR-VQA 是 UGC/流媒体主流范式；BRISQUE 基于自然场景统计，深度 NR 模型跨域泛化更好 | 中 |
| 300 | 06:03 | round-7 | 同上 | https://arxiv.org/pdf/2204.14047 | 论文（ACM MM'22） | 手工 NR-IQA 逐帧打分再时序池化 vs 端到端 NR-VQA（VSFA/TLVQM/RAPIQUE 等），需大规模 MOS 数据训练 | 中高（方法综述段） |
| 301 | 06:04 | round-7 | AI 短剧 智能审片 自动打分 返工 流程 | https://www.qbitai.com/2026/09/494043.html | 媒体（量子位，厂商稿） | SkyProduction 上线「短剧质检」：上传成片与字幕，按字幕、音画、内容底线三个维度逐集跑，输出可下载、可回填的质检报告 | 中（厂商稿，功能未亲验） |
| 302 | 06:04 | round-7 | 同上 | https://qireai.com/ | 产品页 | 「逐步 AI 评审」每道工序产出先审后放行；「整集门禁」看整集各段评分波动，超过 ±1.5 整集拦下返工 | 低-中（产品自述，无技术细节） |
| 303 | 06:04 | round-7 | 同上 | https://developer.aliyun.com/article/1785390 | 社区（阿里云） | ComfyUI 自动质检流水线：FFmpeg 抽帧 → 人脸/肢体关键点 → Qwen-VL 对照分镜 prompt → 打分 JSON → 按风险类型移动文件 | 中（含管线描述与截图） |
| 304 | 06:05 | round-7 | 视频 冻帧 黑场 静帧 检测 ffmpeg 自动化质检 | https://www.eet-china.com/info/72061.html | 行业媒体 | `blackdetect=d=8:pic_th=1.00` 的参数含义：d 为最短黑场秒数，pic_th 为黑像素占比阈值 | 中 |
| 305 | 06:05 | round-7 | 同上 | https://tvtech.cctv.cn/tuijian20250603/index.html | 行业技术（央视） | 赛事转播信号质控：黑场用 HSV+光流联合判定（黑场概率高且运动量小），静帧用 3D-ResNet 融合时序特征，指出单帧特征易误判 | 中高（行业技术文，有方法细节） |
| 306 | 06:05 | round-7 | 同上 | https://blog.csdn.net/ternence_hsu/article/details/89885439 | 社区博客 | blackdetect 输出黑场起止与时长；`d` 默认 2.0，`pic_th` 为黑像素/总像素比例 | 中 |

## 抓取/交叉验证记录（round-7）

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 05:49 | WebFetch 官方仓库 README | https://github.com/Vchitect/VBench | 成功：确认安装需 `torch torchvision --index-url .../cu118` + `pip install vbench`，部分维度另需 `detectron2`（CUDA 12.1/11.x）；自定义视频仅支持 6 个维度（subject/background consistency、motion smoothness、dynamic degree、aesthetic quality、imaging quality） |
| 06:00 | WebFetch 条目库首页 | https://qc.ebu.io/ | 成功：确认「QC Items 356」「QC Templates 2」、Release v4.77.0、条目以 CC-BY 4.0 发布 |
| 06:01 | WebFetch 条目列表页 | https://qc.ebu.io/items/ | **不完整**：页面为前端模板渲染（`{{ item.qc_id }}` 等占位），未取到 356 条明细；仅用于确认条目库存在，清单细节只引用 #291 单条 |

## 本机实测（round-7，Linux + ffmpeg 7.1.5 + Pillow 13.0.0，非提交内容）

> 目的：验证「零依赖审片闭环」到底是几分钟、几个 MB、能不能真的抓到缺陷。素材为合成片（`testsrc2` + 正弦音），脚本与产物在 `/tmp/r7/`，**不入库**。
> 测试机：5 vCPU / 9 GB / 无 GPU。合成 11 s 短片 = 3 s 正常 + 0.5 s 纯黑 + 3 s 正常 + 1.5 s 冻帧（单帧循环）+ 3 s 正常；另合成 600 s 长片用于量耗时。

| # | 实验 | 命令要点 | 结果 |
| --- | --- | --- | --- |
| A | 缺陷滤镜能否准确定位（11 s 片） | `blackdetect=d=0.1:pic_th=0.98`、`freezedetect=n=0.001:d=0.5`、`silencedetect=n=-45dB:d=0.3` | 黑场 **3.041–3.541**（0.5 s）；冻帧 **3.041–3.541** 与 **6.541–8.041**（1.5 s，与设计 6.5–8.0 一致）；静音 **3.013–3.521**。**注意：纯黑段同时被判为冻帧**，需要「黑场抑制」规则去重 |
| B | scene 分数能否替代接缝检测 | `select='gt(scene,T)',metadata=print`，T=0.25/0.1/0.05 | T=0.25 与 0.1 都只报 3.041/3.541 两个切点；T=0.05 才多报 **8.041（score 0.0516）**；6.5 的切点（正常→冻帧）**完全检不到**。结论：scene 分数幅值强依赖内容，**不能单独当接缝判据** |
| C | Pillow 代理指标的分辨率下限 | 2 fps 抽帧，8×8 dHash@160px vs 16×16 dHash@320px + 灰度 MAD | 160px/8×8：非黑帧 **全部 0 位差**（完全失效）；320px/16×16：正常帧 9–19 位、黑场切点 **42–43 位**、冻帧 **0 位**；灰度 MAD 正常 **4.5–5.6**、黑场 **126**、冻帧 **0.000–0.005**。**8×8 哈希在低纹理/小尺寸下不可用** |
| D | 10 分钟片的检测耗时（640×360） | 分别跑 blackdetect / freezedetect / blackframe / `signalstats,metadata=print` | blackdetect **4.1 s**、freezedetect **3.8 s**、blackframe **4.5 s**；`signalstats` 逐帧落盘 **22.5 s 且输出 12.2 MB 文本**——**不适合长片默认开启** |
| E | 10 分钟片抽帧 + 分析成本 | `fps=2,scale=320:-2` → 1200 张 PNG；Pillow 缩到 32×18 算 MAD | 抽帧 **5.4 s**、产物 **29 MB**、逐帧分析 **1.02 s**（1200 帧）；可作为「代理指标」默认档，但需临时目录与清理 |
| F | 音频/结构类零依赖检查 | `ebur128=peak=true`、`silencedetect=n=-50dB:d=1.0`、`ffprobe -count_frames` | ebur128 **1.85 s（359×实时）**，输出 I/TPK；silencedetect **0.62 s**；`-count_frames` **8.9 s → 14400 帧 = 600 s×24**；音/视频流时长同为 **600.000 s**（合成片无外溢，真实汇编片 round-3 实测 +33.67 ms） |

- 关键结论（供 ledger/ARCH 引用，均为本机实测，不外推到 Studio 素材）：①黑帧/冻帧/静音/响度/帧数都能在**零新依赖**下 10 分钟内跑完，总耗时量级 **≈15 s**；②scene 分数与 dHash 都必须**校准分辨率和阈值**，否则会全 0 或漏检；③纯黑段天然触发冻帧，规则要去重；④逐帧 `signalstats` 文本是唯一的「太重」项。

## 未找到 / 局限（round-7）

- **未验证** VBench/VideoScore/Q-Align 的实际跑分：本环境无 GPU、无权重下载，全部结论只基于论文与官方安装说明，属「依赖门槛」判断而非效果比较。
- **未找到** 面向「≥10 分钟单条 AI 长片」的端到端评估论文：现有基准都是**模型级/集合级**（VBench 每条视频单独评但仍是短片段，FVD 明确是集合级）；「长片审片」没有现成学术口径。
- **未找到** 中文院线/平台技审的公开量化阈值：只有「坏帧/音画不同步/可解码」这类定性口径（#296）与省级广电的评分表（#297），没有逐项数值门限。
- **未验证** 奇热 AI「整集评分波动 ±1.5 返工」的统计口径（是分制、方差还是极差），产品页无技术细节，只能作为「集级门禁」这一**思想**的二手证据。
- **未实测** AI 生成素材（含人脸、快速运镜、溶解转场）上的误报率：本轮全部用合成片，`testsrc2` 的纹理与真实 AIGC 差异很大；D 组的耗时只代表 640×360，1080p 会显著变慢。
- **未实测** SyncNet/ArcFace/CLIP 类模型的显存与秒/帧：未安装、未下载权重，只引用官方/论文口径。
- **未验证** Windows 实机的滤镜可用性与中文路径：`blackdetect`/`freezedetect`/`ebur128`/`subtitles` 均只在 Linux ffmpeg 7.1.5 上跑过；Windows 构建是否带 `libass`/`freetype` 未知（round-4 已列为遗留）。

## 搜索记录（round-8，传统影视方法论）

- 轮次：8
- 方向：传统影视方法论（场面调度/镜头语法、连贯性剪辑、场与序列、色彩脚本、声音层次、previz、场记）
- 规范：一手来源优先（教材/标准/官方文档）；二手（社区/厂商博客）需交叉验证；找不到也记录。
- 时间均为 Asia/Shanghai（2026-12-15 上午），分钟级近似，按执行顺序记录。

| # | 时间 | 查询词 | URL | 来源类型 | 一句话摘要 | 可信度 |
| --- | --- | --- | --- | --- | --- | --- |
| 307 | 07:00 | 180 degree rule eyeline match screen direction film continuity editing | http://www.csun.edu/~med61203/Film%20Art%20Editing.pdf | 大学讲义 PDF（CSUN，Film Art 配套） | 场景空间沿「动作轴线/中心线/180 线」建构；相机只能放在该线一侧的半圆内，否则屏幕方向反转 | 中高（讲义原文，教学口径） |
| 308 | 07:00 | 同上 | https://open.library.okstate.edu/introfilmtv/part/editing/ | 开放教材（Oklahoma 州立，OER） | 系统给出 cut/dissolve/fade-in/out/wipe 的语义、overlapping 与 elliptical editing、analytical（whole-part-whole）与 constructive（part-part-part）两种场构建逻辑 | 高（教材原文，已抓取） |
| 309 | 07:01 | 同上 | https://pdfs.semanticscholar.org/299b/6d482d919e6860d384ad705281a4a1a72285.pdf | 论文（"Showing Seeing in Film"） | 180° 规则是制作标准，限制相机待在动作线一侧的半圆内，防止动作方向反转 | 中高（论文 PDF） |
| 310 | 07:01 | 同上 | https://qualifications.pearson.com/content/dam/pdf/BTEC-Nationals/Creative-Media-Production/2010/Specification/Unit_16_Film_and_Video_Editing_Techniques.pdf | 职业教育规范（Pearson BTEC） | 把剪辑惯例列为考纲条目：continuity、jump-cutting、parallel editing、180° rule、cut/dissolve/fade/wipe、cutaway、shot-reverse-shot、editing rhythm | 中高（考纲原文，说明这些是「应掌握」的行业基本项） |
| 311 | 07:02 | shot size taxonomy extreme wide long medium close-up coverage master shot insert cutaway | https://nlpr.ia.ac.cn/2011papers/gjhy/gh121.pdf | 论文（中科院自动化所，电影镜头分类） | 把镜头分为 Wide（含 EWS/VWS/WS）、Mid、Close-Up、Extreme-Close-Up、Cut-In、Cut-Away、Two-Shot、OTS，用于自动分类 | 中高（论文分类表，说明该分类可计算） |
| 312 | 07:02 | 同上 | https://www.intofilm.org/intofilm-production/1863/production-master-the-camera1.pdf | 产业教育 PDF（Into Film） | 景别定义：long/full 全身与环境、mid 腰部以上、close-up 面部或局部、extreme close-up 眼/嘴；并说明 shot-reverse-shot 依赖 180° 规则 | 中高（教育机构材料） |
| 313 | 07:03 | 同上 | https://open.library.okstate.edu/introfilmtv/part/cinematography/ | 开放教材（OER） | 中景=腰部以上、常用于对话；特写=头部/面部、用于表情与反应镜 | 高（教材原文） |
| 314 | 07:03 | 同上 | https://www.masterclass.com/articles/the-essentials-of-camera-shots-getting-the-right-shot-and-understanding-film-terminology | 商业教育文章 | 明确 coverage 的定义：两人对话场通常 = master + 两个 OTS + 两个 close-up 共 5 个机位 | 中（二手，但与 #322 交叉一致） |
| 315 | 07:04 | 同上 | https://www.informit.com/content/images/0321238338/samplechapter/0321238338.pdf | 教材章节 PDF（Shots and Shot Plans） | master shot 的定义：一场戏从开头到结尾的中景或远景，可作为开场建立人物与环境 | 中高（出版教材样章） |
| 316 | 07:05 | 30 degree rule jump cut match on action graphic match editing | https://www.sjsu.edu/people/drew.todd/courses/c1/s0/editing.pdf | 大学讲义 PDF（SJSU） | 连贯性剪辑清单：180° 系统、shot/reverse-shot、eyeline match、establishing/breakdown/reestablishing、match on action、crosscutting、30° 规则 | 中高（讲义原文） |
| 317 | 07:05 | 同上 | https://ualresearchonline.arts.ac.uk/id/eprint/21187/2/6679.pdf | 论文（Attentional Theory of Cinematic Continuity，UAL 仓库） | 30° 规则：同主体新镜与旧镜夹角至少 30° 或景别显著不同，否则成为 jump cut；match-action 切点应与动作发起同刻、同屏幕位置 | 高（论文全文） |
| 318 | 07:05 | 同上 | https://core.ac.uk/download/pdf/11305713.pdf | 论文（CORE 镜像） | 同上，另给出经典镜头序列：establishing → 逐渐靠近 → OTS/single → 正反打 → re-establishing | 中高（同一论文镜像，交叉验证） |
| 319 | 07:06 | 同上 | https://filmanalysis.yale.edu/editing/ | 大学课程网站（Yale Film Analysis） | 逐条定义 cheat cut、crosscutting、cut-in/cut-away、dissolve、iris、jump cut、establishing/reestablishing、shot/reverse-shot、superimposition | 高（课程原文，已抓取） |
| 320 | 07:07 | master shot coverage shot list over-the-shoulder insert cutaway | https://howtofilmschool.com/dictionary/coverage-film/ | 教学词条 | master=从开场到结束的广角、建立地理与 blocking；OTS=在一人身后朝另一人取景，维持连接与屏幕方向 | 中（教学站点） |
| 321 | 07:07 | 同上 | https://storyflow.so/blog/how-to-make-a-shot-list-2026 | 商业博客（2026） | 两人对话场的典型覆盖是 5–8 个机位：master、双向 OTS、双向 single、insert | 低-中（产品博客，与 #314 一致） |
| 322 | 07:08 | Pixar color script production process color keys light temperature | https://www.khanacademy.org/computing/pixar/art-of-lighting/introduction-to-virtual-lighting/v/master-light | Pixar 官方教学（Khan Academy 合作） | 每个场景挑几个镜头先画 color keys，确定光向、光色、大气与明度结构，再交给灯光组 | 高（Pixar 官方课程） |
| 323 | 07:08 | 同上 | https://www.cgw.com/Publications/CGW/2010/Volume-33-Issue-7-July-2010-/More-Toys-Than-Ever-Before.aspx | 行业媒体（Computer Graphics World） | 《Toy Story 3》流程：color script → 每场 2–3 张 color keys（颜色/明度/情绪）→ master lighters 铺全序列 | 中高（产业报道，与 #322 互证） |
| 324 | 07:09 | 同上 | https://www.productiondesignerscollective.org/how-do-you-define-production-design-for-animation/ | 行业访谈 | 先做全片 color script 映射每段的色彩与光，再逐镜设计光位与光质，产出 color keys 给 VFX | 中高（从业者一手叙述） |
| 325 | 07:09 | 同上 | https://tothecut.com/guides/color-and-look/creating-a-colour-script-for-a-feature-film/ | 实操指南 | 为地点/关系/心境分配颜色；刻意让某色稀缺以增强冲击；每个节拍先定明暗三区再上色 | 中（二手指南，与 #323 一致） |
| 326 | 07:10 | animatic previz storyboard timing workflow previsualization | https://www.adobe.com/uk/creativecloud/animation/discover/animatics.html | 厂商文档（Adobe） | animatic=会动的分镜，用于测试时长、节奏与叙事是否传达清楚；早期是拍下画稿再剪 | 中高（厂商定义，行业通用） |
| 327 | 07:10 | 同上 | https://app.learn-one.autodesk.com/solutions/previsualization-software | 厂商文档（Autodesk） | previs 包括 storyboard、animatic、shot list、照片与 3D 预演，用于在正式制作前排除代价高昂的错误 | 中（厂商科普） |
| 328 | 07:11 | 同上 | https://ic.media.mit.edu/Publications/Thesis/scottMS/HTMLscott/ | 学位论文（MIT） | storyboard 传达镜头流、布景与剪辑意图；是「电影人工作台」的核心数据结构 | 中高（论文） |
| 329 | 07:11 | 同上 | https://www.merriam-webster.com/dictionary/animatic | 词典 | animatic 定义：带声轨的初步镜头/画面序列，用于在定稿前判断效果 | 中（词典，定义层面） |
| 330 | 07:12 | script supervisor continuity log shot numbering take slating | https://www.adobe.com/uk/creativecloud/video/discover/shooting-script.html | 厂商文档（Adobe） | 场记负责连续性（服装/道具/视线），记录哪条 take 台词最好、哪些镜头需要 pickup 来衔接 | 中高（厂商文档，与 round-7 #290 同源但不同页） |
| 331 | 07:12 | 同上 | https://www.studiobinder.com/blog/how-to-use-a-film-slate/ | 行业博客 | 场记板必备 Head ID：Scene / Take / Roll；这是剪辑识别素材的最小信息集 | 中（行业博客） |
| 332 | 07:13 | 同上 | http://staylor-made.com/wp-content/uploads/2011/12/Video-Logging-Instructions.pdf | 表格说明 PDF | 场记表按「场/镜」编号，同场换机位用 27A/27B/27C 递增字母；记录时码与备注 | 中（工具说明，可与 #331 互证） |
| 333 | 07:13 | 同上 | https://scriptease.app/templates/script-supervisor/ | 行业模板 | 连续性表覆盖 beats、wardrobe、hero props、screen direction、eyelines 与 resets | 中（模板产品页，字段名可参考） |
| 334 | 07:14 | sound design layers dialogue ambience room tone foley music silence | http://eprints.bournemouth.ac.uk/36627/1/BFI%20Sound%20Design%20%26%20Mixing%20Handbook.pdf | 行业手册（BFI，开放仓库） | sound designer 统筹对白、Foley、Atmos 环境、音乐编辑与混音，是「声音的摄影指导」 | 高（行业手册原文） |
| 335 | 07:14 | 同上 | https://ohiostate.pressbooks.pub/introfilm/chapter/sound-editing/ | 开放教材（OER） | split edit：前场声音延续到后场画面=L cut；后场声音先于画面=J cut，并给《Matrix》闹钟为例 | 高（教材原文） |
| 336 | 07:15 | 同上 | https://dl.acm.org/doi/full/10.1145/3772318.3790870 | 论文（CHI 2026，SoundStager） | 声音分层：on/off-screen、diegetic/non-diegetic、soundmark/archetype；分层要同时考虑透视与叙事位置 | 中（会议论文页，未读全文） |
| 337 | 07:15 | 同上 | https://www.adobe.com/creativecloud/video/discover/sfx-for-video.html | 厂商文档 | 建议给音效打 ambience/room tone/footsteps/dialogue 标签，并给所有音效加入淡入淡出 | 中（厂商实践建议） |
| 338 | 07:16 | J-cut L-cut sound bridge split edit | https://helpx.adobe.com/in/premiere/desktop/edit-projects/trim-clips/perform-j-cuts-and-l-cuts.html | 官方文档（Adobe Premiere） | J cut=后场声音先于画面进入，制造预期；L cut=前场声音延续到后场画面 | 高（官方文档） |
| 339 | 07:16 | 同上 | https://support.apple.com/zh-hk/guide/final-cut-pro/ver1632d82c/10.5/mac/10.15.6 | 官方文档（Apple FCP） | split edit 在时间线上呈 L/J 形，音频起止与画面错开 | 高（官方文档） |
| 340 | 07:17 | github screenplay fountain format scene numbering shot list parser | https://fountainformat.com/ | 格式官方站 | Fountain 是纯文本剧本标记语言（John August & Stu Maschwitz），人可读、软件无关 | 高（格式官方站） |
| 341 | 07:17 | 同上 | https://pkg.go.dev/github.com/rsdoiel/fountain | GitHub 包文档（Go） | Fountain 解析器把文档拆成元素，场景标题上带 `SceneNumber` 字段——说明「场号」在格式层是可寻址的 | 中高（包文档，含结构体字段） |
| 342 | 07:18 | automatic shot scale classification film shot type detection dataset | https://arxiv.org/pdf/2008.03548 | 论文（SGNet，MovieShots） | 用「主体引导」双流网络分别分类景别与运镜；发布 MovieShots（46K 镜、7K 预告片） | 高（论文原文） |
| 343 | 07:18 | 同上 | https://www.nature.com/articles/s41598-023-43281-w.pdf | 论文（Scientific Reports 2023，LWSRNet/FullShots） | 轻量弱语义网络做景别（6 类）与运镜（8 类）分类；FullShots 27K 镜 / 19 部影片，类别依 Arijon《Grammar of the Film Language》 | 高（期刊论文） |
| 344 | 07:19 | 影视 景别 远景 全景 中景 近景 特写 定义 镜头语言 | https://aetc.sicnu.edu.cn/p/0/?StId=st_app_news_i_x505 | 高校教学讲义（四川师大） | 特写=肩部以上或局部，几乎无环境，用于强调与刻画内心 | 中高（高校讲义） |
| 345 | 07:19 | 同上 | https://nic.upc.edu.cn/2012/0217/c183a4372/pagem.htm | 高校教学页面（中国石油大学华东） | 全景=事物全貌不含周围环境，交代环境与大幅度动作；中景=膝部以上，兼顾环境与交流 | 中（高校教学页面） |
| 346 | 07:20 | 同上 | https://ysxy.masu.edu.cn/2026/0615/c2536a79849/page.htm | 高校教案（2025-2026） | 景别按呈现范围分为特写/近景/中景/全景/远景五级，各承担不同叙事与情感职能 | 中（教案） |
| 347 | 07:20 | 轴线 180度 越轴 30度法则 视线匹配 | https://higher.smartedu.cn/course/6621a2efbb5c5a80256b330f | 国家高等教育智慧教育平台课程 | 轴线分方向/运动/关系三类；给出 6 种合理越轴法（运动镜头、远景、特写、主观镜头、齐轴镜头、改变主体运动方向） | 高（国家级平台课程大纲） |
| 348 | 07:21 | 同上 | http://jclab.whu.edu.cn/whdxwzcs/syjh/jhkj/2425.shtml | 高校教学课件（武汉大学） | 机位保持在运动轴/方向轴同侧，则多镜头的方向与位置关系一致；否则称「跳轴」 | 中高（高校课件） |
| 349 | 07:21 | 场面调度 走位 纵深 前景 后景 | https://cinehello.com/m/mstream/13889 | 行业社区（影视工业网） | 纵深调度=演员在前景与后景间移动，可用固定机位、摇摄、移动摄影三种拍法；摇摄可连接两个表演区 | 中（行业译文/经验） |
| 350 | 07:22 | 同上 | https://www.6pian.cn/news/9655.html | 商业教学文章 | deep staging 让角色间距拉大以强调纵深；planar staging 把人物压在平面 | 低-中（二手，与 #349 一致） |
| 351 | 07:22 | 同上 | https://satimas.com/film-blocking/ | 商业文章 | 场面调度=人物调度（位置/动作/路线）+ 镜头调度（位置/角度/距离/运动），人物调度是核心 | 低-中（商业站，但与教材口径一致） |
| 352 | 07:23 | 色彩脚本 color script 动画电影 制作流程 | https://www.docin.com/touch_new/preview_new.do?id=4690153731 | 文档分享（转载教材） | 色彩剧本是一连串彩色场景画稿，由美术指导在故事板中择取关键草图，按情绪设定场景色彩组合 | 低（转载来源不明；仅作「中文术语存在」证据，结论不依赖它） |
| 353 | 07:23 | 同上 | https://www.renderbus.com/share/post-id-1032/ | 行业媒体（渲染农场） | Pixar 流程四阶段：创意/预制作/制作/后制作；预制作阶段解决技术与美术方向 | 中（二手流程介绍） |
| 354 | 07:23 | 同上 | https://storyboardworld.com/【分镜教程】色彩与光影的情感表达/ | 教学博客 | 逆光=剪影/神秘，顶光=眼窝阴影/压迫，光位与情绪有稳定对应 | 低-中（教学博客，作为词表参考） |
| 355 | 07:24 | 动态分镜 animatic 预演 previz 流程 | https://fve.bfa.edu.cn/info/1098/3238.htm | 高校机构文章（北京电影学院） | Previz 分 Pitchviz/Techviz/on-set/Postviz；用低模与简单动画展示走位、取景、机位与运动 | 中高（院校机构文章） |
| 356 | 07:24 | 同上 | https://icci.sjtu.edu.cn/news/view/552 | 高校讲座报道（上海交大 ICCI） | 同一套 previs 定义与工具链（iClone/Maya），强调在拍摄前预览 | 中（讲座报道） |
| 357 | 07:25 | 同上 | https://www.163.com/dy/article/G9Q3VM2I05268BP2.html | 行业媒体（网易） | 动态分镜（Animatic）=加入时间因素的故事板，包含整段镜头序列的关键节奏；早期就是按时间排的故事板 | 中（二手，与 #326 互证） |
| 358 | 07:25 | WH/T 105-2024 三维动画镜头预演制作流程规范 | https://hbba.sacinfo.org.cn/stdDetail/c3abc7045089cb7582f370cada63bcf2d9d6cd3813b2ff3e908390bce0d6b634 | 国家标准信息平台（全国标准信息公共服务平台） | WH/T 105-2024《三维动画镜头预演制作流程规范》：2024-12-11 发布、2025-03-11 实施，文化和旅游部批准，归口全国动漫游戏产业标准化技术委员会 | 高（官方标准平台） |
| 359 | 07:26 | 同上 | https://travel.cnr.cn/dsyjdt/20241216/t20241216_527010621.shtml | 新闻（央广网） | 文旅部一次发布六项行业标准，含 WH/T 104-2024 与 WH/T 105-2024 | 中高（官方媒体，交叉验证 #358） |
| 360 | 07:26 | 同上 | https://www.cnis.ac.cn/wap/dh/bydt/kydt_1/202412/t20241225_59278.html | 标准化机构（中国标准化研究院） | 摘编确认该标准「规定了三维动画制作中镜头预演工作的制作流程」 | 中高（机构舆情摘编） |
| 361 | 07:27 | 场记 场号 镜号 场记单 连续性 | https://www.zdic.net/hans/%E5%A0%B4%E8%A8%98 | 词典（汉典） | 场记逐镜记录镜头号码、拍摄方法、长度、动作对白、音响、布景道具服装化妆等，供衔接、补拍、剪辑、配音使用 | 中高（词典词条，定义完整） |
| 362 | 07:27 | 同上 | https://cinehello.com/morning/downloads/264760?client_id=625108 | 行业模板（影视工业网） | 场记单字段：场次/镜头/次数；无分镜本时按 1,2,3 排镜号，有分镜本时按分镜本记 | 中（模板说明） |
| 363 | 07:27 | 同上 | https://www.1905.com/m/news/touch/1581590.shtml | 行业媒体（电影网） | 场记负责给素材「起名字」：几场几镜、何时拍、注意事项；多机位时一人对多机位 | 中（行业科普） |
| 364 | 07:28 | 平均镜头长度 ASL 剪辑节奏 节奏曲线 | https://d3qi0qp55mx5f5.cloudfront.net/teaching/i/basic_pages_sidebar_downloads/Tsivian.pdf | 论文（Critical Inquiry，2008，Tsivian） | ASL 只能做影片间比较、看不到片内起伏；cinemetrics 逐镜存长度并画「涨落」，可看复杂剪辑模式 | 高（期刊论文 PDF） |
| 365 | 07:28 | 同上 | http://journal2.cqupt.edu.cn/jcuptssecn/html/2023/6/20230617.html | 学术期刊（重庆邮电大学学报，2023） | 用 ASL 与镜头长度分析《桥》《雨》：镜头越短，诗意氛围越浓；节奏与情绪互补 | 中高（期刊论文） |
| 366 | 07:29 | 同上 | https://www.ici.pku.edu.cn/info/1035/1281.htm | 高校研究机构（北京大学文化产业研究院，邱章红） | 《间接伤害》105 分钟 / 2263 镜 / 131 场 / 5 序列 → ASL≈3 s、平均场长≈48 s、平均序列≈21 min | 中高（学者文章，给出可复算的比值） |
| 367 | 07:29 | 同上 | https://digitalhumanities.nju.edu.cn/en/student-homework/69ae7fa426fbb1f905/ | 高校课程作业（南京大学） | 《银翼杀手》ASL 6.1 s、中位 4.1 s、最长 65.6 s、最短 0.3 s；并给出好莱坞 ASL 历史曲线 | 中（学生作业，方法透明、数值可核） |
| 368 | 07:30 | 影视剪辑 主镜头 过肩 插入镜头 空镜 覆盖 | https://www.intofilm.org/intofilm-production/1863/production-master-the-camera1.pdf | 产业教育 PDF | shot-reverse-shot 必须遵守 180° 规则，否则观众无法理解空间；用于两人对话的近景交替 | 中高（与 #312 同源，补充覆盖语义） |

## 抓取/交叉验证记录（round-8）

| 时间 | 动作 | URL | 结果 |
| --- | --- | --- | --- |
| 07:00 | WebFetch 教材正文 | https://open.library.okstate.edu/introfilmtv/part/editing/ | 成功：拿到 transitions（cut/dissolve/fade-in/out/wipe）、overlapping/elliptical editing、analytical（whole-part-whole，含 establishing/reestablishing）与 constructive（part-part-part）完整定义 |
| 07:06 | WebFetch 课程页 | https://filmanalysis.yale.edu/editing/ | 成功：拿到 cheat cut、crosscutting、cut-in/cut-away、dissolve、iris、jump cut、establishing/reestablishing、shot/reverse-shot、superimposition 的定义与片例 |
| 07:25 | 交叉验证标准 | https://hbba.sacinfo.org.cn/... + https://travel.cnr.cn/... | 成功：标准号、名称、发布日期（2024-12-11）、实施日期（2025-03-11）、批准部门（文化和旅游部）在官方平台与官方媒体两侧一致 |

## 本机实测（round-8，Linux + ffmpeg 7.1.5，非提交内容）

> 目的：验证「节奏曲线能不能只靠 clips 算」「转场能不能被零依赖检出」「帧差能不能判 match/跳切」。素材全部合成，脚本与产物在 `/tmp/r8/`，**不入库**。
> 测试机：5 vCPU / 9 GB / 无 GPU；本轮环境**没有 Pillow / numpy / aiohttp**，帧分析用 ffmpeg `rawvideo gray` + 纯 Python 灰度统计。

| # | 实验 | 命令要点 | 结果 |
| --- | --- | --- | --- |
| A | 节奏曲线只靠片段时长 | 8 段 6/2/9/3/7/1.5/5/4 s → concat 成 37.5 s；`ffprobe format=duration` 逐段 | ASL **4.69 s**、中位数 **4.5 s**、极差 **7.5 s**、最长 9 s、最短 1.5 s；成片 37.5 s = 900 帧 @24 fps。若按 `SHOT_SECONDS.default=5` 规划 8 镜为 40 s，**实际少 2.5 s（-6.3%）**——规划曲线与实测曲线必须分开标注 |
| B | 淡入淡出能否零依赖检出 | `fps=4,signalstats,metadata=print:key=lavfi.signalstats.YAVG` 逐帧输出亮度 | 淡入淡出版：**24.9→50.9→78.1→104.3→121.9**（1 s 单调上升），片尾 **122.0→113.4→86.0→59.4→33.5**；无淡变版全程 **119.8–122.0**。4 fps 就够区分，无需逐帧 `signalstats` |
| C | 切点帧差能否判 match cut / jump cut | 控制场景：白色方块在灰底上运动；A 段末与 B 段首比较灰度 MAD，并跟踪亮块质心 | match（动作延续）边界 MAD **0.57**、0.5 s 质心位移 **+30 px**；jump（同构图静止）边界 MAD **0.57**、位移 **0 px**；换景别/机位（crop+scale）边界 MAD **22.44**。**结论：帧差无法区分「好 match」与「坏跳切」，只有质心方向/速度连续性有区分力**，且要求有可追踪主体 |

- 关键结论（供 ledger/ARCH 引用）：①节奏指标用 clips 的时长即可算，零依赖、毫秒级；但前端只有规划时长，实测要服务端补字段；②淡入淡出是**可检出**的（4 fps 亮度曲线），但宿主当前**不能生成**（`concat` 硬切）；③任何「用帧差判连贯性」的方案都不成立，L92/L93 只能停在文本层 + 人工首尾帧。

## 未找到 / 局限（round-8）

- **未找到** 面向「AI 生成长片」的传统影视方法论适配论文：现有来源都是真人电影/动画的教材、标准与产业实践，没有一篇讨论「单镜 5 秒、无真实拍摄、不可重拍」条件下的覆盖/轴线/转场。
- **未找到** 中文公开的「色彩脚本」一手教材页面：中文结果多为转载与商业博客（#352 来源不明），最终结论只依赖 Pixar 官方课程（#322）与产业报道（#323/#324）。
- **未验证** WH/T 105-2024 的**正文条款**：只确认了标准号、名称、发布/实施日期与归口单位；标准全文需付费/授权，未读到「预演分几个阶段、每阶段交付什么」的细则。
- **未验证** 模型对景别/轴线/色温提示词的遵从度：本轮没有任何 AI 生成样片，所有「适配性」判断都基于代码结构与教材定义，不是效果对比。
- **未实测** `shotSizeOf` 词表在真实英文分镜上的召回：没有语料，只有构造用例。
- **未实测** 48 秒/场的普适性：来自一部 105 分钟电影（#366），不是规范；AI 片镜头更短，场长分布会不同。
- **未验证** Windows 实机：本轮全部实验在 Linux ffmpeg 7.1.5 上完成；本轮环境缺 Pillow/aiohttp，Python 基线未能复跑（JS 76/76 已复跑）。

