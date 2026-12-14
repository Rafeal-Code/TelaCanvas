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
