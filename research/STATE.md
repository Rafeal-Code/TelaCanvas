# STATE · 长篇 AI 视频方法调研

- **调研目标**：系统性调研如何构建长篇（**≥10 分钟，暂定，可调整**）、叙事连贯、角色/场景一致的 AI 视频，评估已知方法，并把有价值的方法落到 Tela Canvas 现有架构。
- **status**：round-8 完成「传统影视方法论」调研（L90–L102，采纳 6 / 试验 5 / 观望 1 / 放弃 1，2 份 proposal），并落地 **L78+L79+L80+L81 成片缺陷自检服务端 MVP**（`POST /prod/check`、`scan_defects`/`count_frames`/`stream_durations`/`hash_probe`、黑场抑制与接缝对账）。JS 76/76；Python **109 例 / 107 通过 / 2 项基线失败**。
- **updated_at**：2026-12-15T07:13+08:00
- **基线**：main `276168b`；分支 `explore/long-video`，本轮起点 `7ed97e2`（round-7 收口）
- **共享盘**：`/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/`
- **本轮提交**：`ce764ac`（调研）、`14b47a1`（成片缺陷自检）、`a674358` + `ed1e1d5`（合并）；收口 commit 以 `git log` 为准

## 0. 恢复与去重

### 0.1 round-4 及以前（留档）

- 共享盘可用：`repo.bundle`（round-3 收口 `69ec8db`）与 `research/` 快照，均为 round-4 起点。
- 按 bundle 克隆后核对：`origin/explore/long-video` = `69ec8db`（round-3 收口），`origin/main` = `276168b`；工作区干净；`research/` 与提交内容一致。
- 恢复方式：`git clone <bundle> /workspace/TelaCanvas` → 主仓库切回 `main` → `git worktree add /workspace/explore-longvideo explore/long-video` → 把共享盘 `research/` 覆盖进 worktree。
- STATE 第 2 轮曾记录起点 `cfb8f71`，但 bundle 实际已含 round-3 的 `746e0fb`/`52b0825`/`778a54b`/`69ec8db`；本轮按**实际 HEAD `69ec8db`** 记录，不 reset、不重写历史。
- 上一轮 STATE 标记 round-3 已完成（status 为完成态），本轮未 skip，从方向池 #4「音频/对白/口型」开始；未重复 L27–L36。
### 0.2 round-5

- **恢复**：`git clone <bundle> /workspace/TelaCanvas` 后直接位于 `explore/long-video`（HEAD `66eb815`），`origin/main` 仍为 `276168b`；把共享盘 `research/` 覆盖进仓库后 `git status` 干净，说明快照与提交一致。本轮**未建 worktree**（只改 `research/`，单分支即可），`main` 未动、未 push。
- **合并**：调研与前端实现两任务并行，均以 `66eb815` 为父；`f1ec445`（只改 `research/`）与 `2f919a7`（只改 `js/`、`style.css`、`tests/js/`）无文件交集，`git merge --no-ff` 合并为 `6a4df76`，无冲突；协调侧合并后复跑 JS 62/62。

### 0.3 round-6

- **恢复**：`git clone /trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/repo.bundle /workspace/TelaCanvas` 后即位于 `explore/long-video`，HEAD `2391afe`，`origin/main`=`276168b`；覆盖共享盘 `research/` 后 `git status` 干净，快照与提交一致。本轮**未建 worktree**；`main` 未动、未 push。
- **并行**：架构师调研 #8（`bac01ad`，只改 `research/`）与前端 take 栈（`fc0523f`，改 `js/`、`tests/js/`、一份 proposal），两者无文件交集。
- **合并**：`git merge --no-ff` 两个分支为 `4b20c9f`（三父 `2391afe`/`bac01ad`/`fc0523f`），无冲突；协调侧合并后复跑 JS **76/76**。
- 上一轮 status 为完成态（round-5 04:20 收口），本轮未 skip；未重复 #1–#5、#7 的既有 ledger 条目。

### 0.4 round-7 与 round-8

- **round-7 恢复**：`git clone <bundle>` 后位于 `explore/long-video`，HEAD `e810764`；覆盖共享盘 `research/` 后干净；调研 `cf589d8` 与实现 `148a3d4` 并行，`bfa18b6`/`a302680` 合并，`7ed97e2` 收口。
- **round-8 恢复**：克隆后 HEAD `7ed97e2`；主仓库切 `main` 后 `git worktree add /workspace/explore-longvideo explore/long-video`，覆盖共享盘 `research/` 后 `git status` 干净。调研 `round8/research-filmcraft` 与实现 `round8/impl-check` 两分支均由 `7ed97e2` 起。
- **round-8 合并**：`a674358`（调研）+ `ed1e1d5`（实现）；仅 `STATE.md` 末尾追加冲突，按「第 14 节在前、第 15 节在后」保留。

## 1. 方向池与覆盖情况

| # | 方向 | 状态 | 说明 |
| --- | --- | --- | --- |
| 1 | 叙事规划（长片结构/分镜/拆解） | **已覆盖（第 1 轮）** | 11 次检索；2 个方法已落地 |
| 2 | **角色与场景一致性** | **已覆盖（第 2 轮调研）+ L12–L16 全部落地** | 13 次检索；5 个方法采纳、4 试验、4 观望、2 放弃；3 份 proposal；已落地 L15 单帧导出接口、L12/L13 角色卡与场景卡、L16 规则检查清单、L14 按镜选图与 L15 接镜模式 |
| 3 | 时长扩展与分段渲染 | **已覆盖（第 3 轮调研 + MVP 落地）** | 16 次检索 + 9 组本机实测；L27–L36（采纳 5 / 试验 4 / 观望 1）；`render_planner.py` 已支持 >32 段分批、清单续跑与参数闸门；Python 46/44、JS 54/54、Linux ffmpeg 冒烟通过。核心结论：32 段是内存闸门不是语法上限 |
| 4 | 音频/对白/口型 | **已覆盖（第 4 轮调研 + 第 5 轮前端落地）** | 19 次检索（英 9/中 10）+ 7 组本机实测；L37–L47（采纳 4 / 试验 3 / 观望 3 / 放弃 1）；2 份 proposal；服务端 round-4、前端 round-5 已落地（配音表、逐句测时长、字幕表、SRT/混音入口）。核心结论：先逐句 TTS 测时长再定分镜，字幕/混音用现有 ffmpeg 零依赖即可，口型默认不做 |
| 5 | **评估与审片** | **已覆盖（第 7 轮调研 + 第 8 轮服务端落地）** | 17 次检索（英 12/中 5）+ 6 组本机实测；L74–L89（采纳 9 / 试验 1 / 观望 4 / 放弃 2）；3 份 proposal；`POST /prod/check` 服务端已落地（round-8，`14b47a1`），前端评分卡/报告未做。核心结论：先便宜后昂贵、ffmpeg 零依赖覆盖技术缺陷、重模型指标只能外置、`verdict` 语义需统一 |
| 6 | 引擎能力适配 | 未覆盖 | `shots` 多镜头参数存在但 schema 未知；`video.p.seconds` 未探测 |
| 7 | 交互与可编辑性 | **已覆盖（第 5 轮调研）** | 18 次检索（英 9 / 中 9）；L48–L61（采纳 7 / 试验 4 / 观望 2 / 放弃 1）；4 份 proposal；未写业务代码。核心结论：先做 take 栈、场分组、字幕台与 OTIO 导出，都不需要新依赖；逐段缓存与 EDL 先试验；FCPXML 与剪映草稿观望 |
| 8 | **成本与资源预算** | **已覆盖（第 6 轮调研）** | 19 次检索（英 10/中 9）+ 6 组本机实测；L62–L73（采纳 9 / 试验 1 / 观望 2）；4 份 proposal；未写业务代码。核心结论：内容复杂度是码率第一变量、段缓存省不掉汇编、预览代理很便宜、NVENC/SeedVR2 待实机 |
| 9 | **传统影视方法论** | **已覆盖（第 8 轮调研）** | 19 次检索（英 11/中 8）、62 条来源；L90–L102（采纳 6 / 试验 5 / 观望 1 / 放弃 1）；2 份 proposal（镜头语法与节奏检查、色彩脚本与光影连续性）；未写业务代码。核心结论：先落地结构（覆盖/场序列/节奏/场记）而非运镜；ASL 不能当节奏指标；帧差不能判连贯性；转场缺数据结构 |

## 2. 完成事项（历史留档 + 第 3–7 轮）

1. `MediaCLI.export_frame(path, at, dst)`：`ffprobe` 取 `duration`，把 `at` 夹紧到 `[0, duration-0.05]`，用 `ffmpeg -frames:v 1 -f image2` 写 PNG，父目录自动创建；非有限 `at` 与「ffmpeg 退出但没写文件」都给出明确错误（`media_cli.py` L138-L170）。
2. `MediaWorkspace.frames_dir = outputs_dir / "frames"`，落盘时按需创建；新增 `frame_dest()`（内容哈希命名 + 显式名校验）与 `resolve_frame_file()`（GET 白名单 + 落地目录校验），`_media_allowed_roots()`/`stage_media()` 无需改动即覆盖 `frames/`（`media_workspace.py` L141-L143、L562-L603、L659-L680）。
3. `/prod` 两个路由（沿用 `handle_prod` seam 与既有错误风格，`server.py` L474-L506）：
   - `POST /prod/frame {path, at?, name?} -> {path, url}`：`path` 走 `resolve_generated_source(raw, exists=True)`；`at` 默认 `0.98`；输出名 `frame_<sha1[:12]>.png`，同源同 `at` 幂等复用。
   - `GET /prod/frame/<name>`：名字仅允许 `[A-Za-z0-9_.-]+\.png` 且 `Path(name).name == name`，解析后父目录必须是 `frames_dir`；非法名 400，文件不存在 404。
4. `tests/py` 新增 3 个测试（不新增依赖，复用 `FakeMediaCLI`）：`export_frame` 的夹紧与 ffmpeg 参数、`frames_dir` 位置与 `stage_media` 兼容、路由的越界与合法读取。
5. `research/proposals/随镜参考与首帧链接镜.md` 第 6 节标注「服务端已实现」，并按 HEAD 实测校正受影响行号；该任务未改前端、未实现 `chainMode`/L14 筛选（本轮已补齐，见 2.4）。

### 2.1 API 契约（已实现）

| 方法与路径 | 请求 | 响应 | 错误 |
| --- | --- | --- | --- |
| `POST /prod/frame` | `{ "path": "<生成目录内成品>", "at": 0.98, "name": "可选.png" }` | `200 { "path": "<Tela>/outputs/frames/frame_<sha1[:12]>.png", "url": "/prod/frame/frame_<sha1[:12]>.png" }` | 400：非生成目录 / 文件不存在 / `at` 非数字或非有限 / `name` 非法 |
| `GET /prod/frame/<name>` | 路径参数 | `200 image/png` | 400：非法名；404：不存在 |

- 命名哈希输入为 `str(src) + "|" + f"{at:.6f}"`：**`at` 参与哈希**，不同时间点不会互相顶替，同参数重复请求命中同一文件。
- `frames/` 不在 `generated_roots` 内，故帧文件不能被当作 `/prod/frame` 的来源；需要给 Studio 用时仍走 `/tools/stage`（自动复制到 `outputs/uploads/canvas_*` 的 ASCII 路径）。

### 2.2 round-2 调研轮（留档）

1. 从共享盘恢复仓库与 worktree，核对分支与既有 commit。
2. 覆盖 `research/search-log.md`：新增 **13 次检索**（英文 6、中文 7）、**51 条来源记录** + 3 次一手页面抓取；逐条记录 URL、来源类型、摘要、可信度。
3. 更新 `research/ledger.md`：新增 **L12–L26 共 15 个方法**，每项含出处、问题、思路、依赖、适配性（引用真实文件/行号）、成本、风险、结论。
4. 重写 `research/ARCH.md`：按 `2bdd31d` 逐行复核，修正第 1 轮已过期行号，新增「一致性专章」（3 个可复用锚点、5 个缺口、6 个扩展点）。
5. 为 5 个「采纳」方法写 3 份 proposal（改动点、接口/数据结构、验证方式、实现角色）。
6. 未改任何业务源码；未删除既有文件；未提交密钥或大体积素材。

### 2.3 前端实现（round-2，L12/L13 + L16）

1. 新增 `js/consistency.js`（零依赖纯函数，不抛异常）：`parseCast` / `parseScenes`（全角竖线、容错空行/缺列/重复名）、`castBrief` / `sceneBrief` / `shotAnchorLine`（单行 ≤120 字，只注入本镜出场角色与命中场景，空结果返回 `""`）、`AUDIT_CODES` / `auditShots` / `auditLine`（固定 7 条规则）。
2. `js/director.js`：`prepBrief` 注入「角色卡」「场景卡」；`STORY_SKILL.board` 追加一句「按卡复述、不得改写卡面事实」；`prepExport`/`parseMarkdownImport` 认 `# 角色卡`、`# 场景卡`（`CARD_SECTIONS`，不进 `PREP_TABS`）；`createShotNodes` 逐镜前置锚点并写 `s.anchor`；`rememberStoryboard` 保存后写 `n.audit`（不阻断）；`reviewInstruction` 把本镜锚点与规则检查交给 AI 审片。
3. `js/app.js`：左栏「创作方向」下新增「角色卡 / 场景卡」折叠区（两个 textarea 复用 `data-input="node-prop"`）；「生成分镜 / 拆为镜头」旁新增「一致性检查 · N」，结果以折叠列表展示、逐条可「定位」到 text 节点；拆镜前对 error 级问题弹 `confirm`，取消则不建节点。
4. `style.css`：`.castPanel` / `.auditPanel` / `.auditRow`，只用 `--key`/`--mut`/`--edge`，三套皮肤与明暗模式自动继承；未重排页签结构。
5. `tests/js/consistency.test.mjs`：18 例（解析容错、锚点作用域、空结果、截断、导出/导入往返、去重、7 条规则、`rememberStoryboard` 归档、review 指令、`createShotNodes` 幂等）。
6. 未改 Python、未新增依赖、未删除既有文件，`carry`/`pickShotRefs`/`refBudget`/`chainMode`/`/prod/frame` 前端调用均未触碰。

### 2.4 前端实现（round-2，L14 + L15）

1. `js/consistency.js` 新增 `normalizeCarry`（旧布尔 `true → {role:"通用",view:""}`，对象只留合法角色/视角）、`pickShotRefs`（按角色/道具显式名字与场景场号/地点匹配，`通用` 总入选，空镜不命中角色/场景图）、`refBudget`（角色 > 场景 > 道具 > 通用，默认 3 张）。
2. `js/director.js`：`carriedRefs` 把 carry 与角色卡/场景卡/参考备注/文件名对齐；`createShotNodes` 每镜走 `refBudget(pickShotRefs(...))`，连线 `[文本, ...选中图]`，写 `s.refs`/`s.sceneId` 并返回 `summary`；拆镜提示「本镜参考：角色 x、场景 y，按 3 张预算截断 z 张」（首镜计数）。
3. `chainMode`：拆镜时首镜 `multiref`/`standard`、其余 `fl2va`；托管循环在 `runStageNode` 前取上一镜尾帧（`POST /prod/frame {path, at:0.98}`），新建/复用 `file` 节点（`msg:"上一镜尾帧"`），`video.links = [帧节点, 文本节点]` 并置 `fl2va`。取帧失败/上一镜未完成/换场首镜都退回 `multiref`（无参考则 `standard`）并 `setNote`，不中断整批。
4. `js/app.js`：参考面板「随镜头」旁新增参考类型（角色/场景/道具/通用）与视角（正/四分之三/侧/背/特写/空）下拉，`data-change="carry-ref"` 写对象；`ref-note` 仍自由文本。创作节点「托管与审核」新增「接镜模式」开关（默认关），旁注「会锁死镜头运动，且与角色表多参考互斥」。`DirectorEngine` 新增 `extractFrame` 端口，`splitShotsOnCanvas` 返回 summary。
5. `style.css`：`.prepRef .carryMeta`、`.chainMode`，只用 `--edge`/`--input`/`--ink`/`--mut`，三套皮肤与明暗模式自动继承。
6. `tests/js/carry.test.mjs` 9 例：旧布尔归一、按角色/场号筛选、空镜、通用兜底、预算排序截断、`createShotNodes` 预算与 `s.refs`、拆镜通知、接镜成功、取帧失败回退、换场首镜。
7. 未改 Python、未新增依赖、未删除既有文件；12 帧/12 份多参考预算逻辑未改。

### 2.5 第 3 轮实现（分段渲染 MVP，`746e0fb`）

1. `render_planner.py` 新增常量与纯函数：`FRAME_RATE=24`、`AUDIO_RATE=48000`、`MAX_SEGMENTS_PER_PASS=32`、`MAX_TOTAL_CLIPS=10_000`、`BATCH_SEGMENTS=16`、`MIN_BATCH_SEGMENTS=4`、`INTERMEDIATE_CRF="16"`、`SEGMENT_DIR=".segments"`；`snap_duration(seconds)` 吸附整帧（至少 1 帧），`plan_render_batches(clips, batch_size)` 先定批数再均分，避免 1 段尾巴。
2. `RenderPlan` 新增 `duration`（吸附后总时长）；`build_render_plan` 对每段吸附、拒绝「吸附后超出片长」，并支持可选 `size=` 统一多批画幅；≤32 段 filter 除秒数外与旧实现一致。
3. `RenderPlanner.render` 拆分为 `_validate_clips`（1..10000、dict/path 校验）、`_ensure_disk`（`段数×8 s×1 MB/s×2.5`，下限 1 GB）、`_target_size`、`_batch_size`（可用内存 < 批大小×200 MB+1 GB 则减半，下限 4）、`_render_single`（≤32 段原路径，命令/命名/画质不变）、`_render_batches`、`_assemble`、`_probe_signature`、`_session_dir`。
4. 多批路径：中间片写 `outputs/edits/.segments/<key12>/seg_XX.mp4`，`manifest.json` 记录 `done/signature/duration`；复用条件为「done + 文件存在 + `probe` 签名一致」，失败保留已完成批以便续跑，成功后 `rmtree` 会话目录。
5. 汇编：写 `list.txt`（`ffconcat version 1.0` + 绝对路径，单引号转义），`-f concat -safe 0` 顺序读，沿用相同编码参数但不加 `-crf`，输出到 `.<dest>` → `probe` → `rename`。
6. `media_cli.py`：`VideoInfo` 末尾追加 `fps` / `pix_fmt` / `sample_rate` / `channels`（带默认值，位置参数兼容）；`probe_video` 从同一份 JSON 读取，`fps` 取 `r_frame_rate` 优先、`avg_frame_rate` 兜底，不新增进程调用。
7. 错误语义保持中文：段数越界、缺路径、入出点无效/太短、磁盘不足（给出约需 GB）、第 N 批参数不一致（列出差异字段）。
8. 明确未做：转场/xfade、响度归一化、接缝自检报告、EDL、进度接口、前端改动、`ai_gate` 拆分、旧会话自动清理。
9. 契约：`server.py` 未改，`POST /prod/render {clips} -> {path,url}` 不变；前端无需改动即可吃 >32 段。
10. 与 proposal 的 4 处最小偏差：批数用 `round_half_up`（同时满足 40→14/13/13、33→17/16）、吸附越界容差收紧为 `+0.04`、`fps` 用 `r_frame_rate` 优先、多批统一按首段分辨率。

### 2.6 第 4 轮调研（音频/对白/口型/字幕，`1c2fd34`）

1. 从共享盘恢复 `69ec8db`，主仓库 `main` 未动；worktree 干净。
2. `research/search-log.md` 新增 **19 次检索**（英 9 / 中 10）、**42 条来源记录**、8 个一手页面抓取、7 组本机 ffmpeg 实测。
3. `research/ledger.md` 新增 **L37–L47 共 11 个方法**：
   - 采纳 4：L37 音频先行、L38 逐句 TTS + ffprobe 时长、L45 字幕 SRT/软字幕、L46 混音与 ducking；
   - 试验 3：L39 Piper/piper1-gpl、L40 Edge-TTS、L42 引擎原生 `audio_file`（L45 的硬字幕分支单列试验，条目结论仍采纳）；
   - 观望 3：L41 IndexTTS2、L44 LatentSync/MuseTalk、L47 强制对齐；
   - 放弃 1：L43 Wav2Lip。
4. 新增 2 份 proposal：`音频先行与逐句配音.md`（L37+L38）、`字幕与混音链路.md`（L45+L46）；均写明 MVP 边界、接口、验证方式与实现角色。
5. `research/ARCH.md` 按 `69ec8db` 复核第 2/3 节过期行号，新增第 8 节「音频/字幕链路」。
6. **未改任何业务源码**、未新增依赖、未删除既有文件、未提交素材/密钥/大体积文件。

### 2.7 第 4 轮实现（音频/字幕/混音服务端 MVP，父 `a73bd38`）

1. `media_cli.py`：新增 `AudioInfo(duration, sample_rate, channels, codec)` 与 `probe_audio(path)`；复用 `probe_video` 的 ffprobe JSON 调用，纯音频可读、无音频流报「未检测到音频流」；`probe_video`/`VideoInfo` 位置参数兼容未破坏。
2. `media_workspace.py`：新增 `audio_dir = outputs/audio`、`subtitles_dir = outputs/subtitles`（按需创建）；新增 `audio_dest(digest, ext, name=None)`、`resolve_audio_file`、`resolve_audio_source`、`subtitle_dest(digest, ext, name=None)`、`resolve_subtitle_file`；沿用 `frames/` 的名字白名单 `[A-Za-z0-9_.-]+` 与父目录校验；`_media_allowed_roots`/`generated_roots` 未改。
3. `server.py` 在 `handle_prod` 新增 5 个端点：
   - `POST /prod/tts`：`engine` 缺省/external；逐句必须有 `path`（wav/mp3/m4a/flac/ogg，允许目录内）；按内容 `sha1[:12]` 复制到 `outputs/audio/line_<hash>.<ext>` 并 `probe_audio`；返回 `{items, total, online:false}`；同内容幂等。`edge`/`piper` 400「TTS 引擎待人类决策，本轮仅支持 external」。
   - `GET /prod/audio/<name>`：按扩展名返回 `audio/wav|mpeg|mp4|flac|ogg`；非法名 400、不存在 404。
   - `POST /prod/subtitle`：`{cues, format:"srt"|"ass", name?}`；校验 `0<=start<end`、text 非空、格式仅 srt/ass；SRT `HH:MM:SS,mmm` 四舍五入进位，ASS 最小合法头（1920×1080）；UTF-8、LF；`sub_<sha1[:12]>.<ext>` 同内容幂等。
   - `GET /prod/subtitle/<name>`：`text/plain; charset=utf-8`（ass 为 `text/x-ssa`）；非法名 400、不存在 404。
   - `POST /prod/mix`：`video` 必须生成目录内 mp4；`narration` 支持整段或 `cues`（`adelay=<ms>|<ms>` + `amix normalize=0`）；`bgm` 支持 `loop`（`-stream_loop -1`）；统一 `aformat 48k stereo + apad + atrim`；ducking 用 `sidechaincompress`（默认关）；`loudnorm` 仅显式提供时挂载并补 `aresample=48000`；默认 `-c:s mov_text` + `-c:v copy`；`burn:true` 400；输出 `outputs/edits/mix_<sha1[:12]>.mp4`（临时文件 → probe → rename），url 走 `/prod/movie/剪辑成片/`。
4. 新增独立 `CanvasHost.mix_gate = asyncio.Lock()`；`/prod/tts`、`/prod/subtitle`、`/prod/mix` 都不占用 `ai_gate`；`/prod/render`、`/prod/frame` 契约与行为未变。
5. `tests/py/test_audio_pipeline.py` 新增 21 例：`probe_audio`（纯音频/无音轨/`VideoInfo` 兼容）、目录与名字白名单、`resolve_audio_source`、SRT/ASS 时间码进位、TTS external 复制与幂等/缺 path/edge 拒绝、subtitle 写入读取与校验、mix 的 filter 构造（软字幕、逐句 adelay、ducking、loudnorm、缺 video、burn 拒绝）与独立锁。
6. 与 proposal 的最小偏差：TTS 哈希输入是**文件内容**（external 无 text/voice/rate）；新增 `resolve_audio_source` 避免二次 `stage_media` 复制；未加 `tts_gate`；mix 未加 `alimiter`，有旁白/BGM 时原片段音轨不保留。
7. 未改前端、未新增 Python 依赖、未删除既有文件、未提交素材/密钥/大文件。

### 2.8 第 5 轮调研（交互与可编辑性）

1. 从共享盘 `repo.bundle` 克隆，`explore/long-video` 已在 `66eb815`；把共享盘 `research/` 覆盖进仓库，`git status` 干净（快照与提交一致）。未建 worktree（本轮单分支、只改 `research/`）。
2. `research/search-log.md` 新增 **18 次检索**（英 9 / 中 9）、**42 条来源记录**、9 个一手页面抓取；覆盖 OTIO/EDL/FCPXML/JSON Patch 官方规范、Nuke Studio 双环境、Aegisub/Subtitle Edit 打轴、Premiere Smart Rendering、Resolve Take Selector、Flow Production Tracking、分场表/场记单与中文回套流程。
3. `research/ledger.md` 新增 **L48–L61 共 14 个方法**：
   - 采纳 7：L48 OTIO 导出、L51 双环境、L52 take 栈、L53 场分组、L54 字幕配音台、L56 工程文件、L60 帧整数时间基准；
   - 试验 4：L49 EDL、L55 逐段缓存、L57 交接清单、L58 审片触发的选择性重生成；
   - 观望 2：L50 FCPXML、L59 剪映草稿；
   - 放弃 1：L61 多人实时协同/完整多轨 NLE。
4. 新增 4 份 proposal：`镜头版本与逐段重渲.md`（L52+L55）、`时间线视图与场景浏览器.md`（L51+L53）、`字幕配音编辑台.md`（L54）、`工程文件与时间线导出.md`（L48+L56+L60）。
5. `research/ARCH.md` 按 `66eb815` 复核第 1/2/3/4/7/8 节受 round-4 改动影响的行号（`server.py` 的 `/prod` seam、`media_workspace` 目录/目录清单、`media_cli` 的 probe、`render_planner` 的汇编），新增第 9 节「交互与可编辑性专章」。
6. **未改任何业务源码**、未新增依赖、未删除既有文件、未提交素材/密钥/大文件；`main` 未动。

### 2.9 第 5 轮实现（音频前端 MVP，`2f919a7`）

1. 新增 `js/voice.js`（219 行，零依赖纯函数）：`parseVoiceLines`（全角/半角竖线、空行、`#` 注释、缺列、重复镜号、非法语速、可选第 6 列音频路径）、`voiceTimeline`（句间 gap 0.5 s，返回 cues/total/perShot）、`cuesFromTimeline`、`applyVoiceDurations`（clamp 到 `SHOT_SECONDS`，超限抛错不半写）。
2. `js/app.js`（+324）：创作节点左栏「配音表」折叠区与「测时长」按钮；`POST /prod/tts {engine:"external"}`，缺路径句子跳过并提示，目录类错误先经 `/tools/stage` 复制到 `outputs/uploads` 再重试一次；拆镜后写 `v.p.seconds` 与 `s.voice`；剪辑节点新增字幕表（cue 由配音时间线生成、可编辑/删除）、「导出 SRT」（`/prod/subtitle`）、「混音导出」（`/prod/mix`），结果写 `subPath/mixPath/mixUrl`，不覆盖 `n.path`。
3. `js/director.js`（+1/−1）：拆镜成功提示追加配音写镜摘要，不改批量状态机。
4. `style.css`（+136）：`.voicePanel/.voiceRows/.subPanel/.subRow/.mixRow`，只用主题变量。
5. `tests/js/voice.test.mjs`（+209，8 例）：解析容错、时间线、cues、回写与超限。
6. 未改 `server.py`/`media_cli.py`/`media_workspace.py`/`render_planner.py`、未改 `/prod/render` 契约、未新增依赖、未接 edge/piper/硬字幕/loudnorm。
7. 与 proposal 的偏差：`/prod/mix` 的 `subtitle` 按服务端实际契约传字符串（非 `{path,burn}`）；超限时镜头保持默认 5 秒、不回滚已建节点；字幕表只能由配音表生成，不能新增空行；面板内滚动替代外层 254px 限高。

### 2.10 第 6 轮调研（成本与资源预算，`bac01ad`）

1. `research/search-log.md` 新增 **19 次检索（英 10 / 中 9）**、30 条来源、4 条抓取记录（3 成功 1 失败：Netflix per-title 连接被关闭）、**6 组本机实测 A–F**。覆盖 FFmpeg CRF/preset 官方文档、IETF bpp 草案、Covell 码率模型、per-title/NILO、GreedyDual-Size 原文、AE/Premiere 缓存配额、K8s 磁盘驱逐阈值、代理工作流、NVENC、SeedVR2 论文+仓库、重试预算/断路器、AAC priming 与 `-c copy` 接缝。
2. `research/ledger.md` 新增 **L62–L73 共 12 条**：采纳 9（L62 bpp 预算、L63 preset 曲线、L64 汇编下限、L66 GDSF、L67 缓存配额、L68 磁盘水位、L69 预览代理、L72 重试预算、L73 take/缓存容量模型）、试验 1（L65 per-title）、观望 2（L70 NVENC/QSV、L71 SeedVR2 超分）；全部按 `2391afe` 引用真实文件/行号。
3. `research/ARCH.md` 新增第 10 节「成本与资源预算专章」：现有闸门盘点、实测成本常数、10 分钟对照、10 项缺口与 10 项扩展点。
4. 新增 4 份 proposal：`成本预算与预检估算.md`（L62+L63+L64+L65）、`段缓存与缓存配额.md`（L66+L67+L73）、`预览代理与终渲档位.md`（L69+L70）、`磁盘水位与重试预算.md`（L68+L72）。
5. 关键实测（5 vCPU / 9 GB / 无 GPU，ffmpeg 7.1.5）：1080p24 veryfast AI 风格 crf16/18/23/28 = **0.057/0.042/0.019/0.010 bpp**；高噪点 crf16 = **1.47 bpp（72.9 Mbps，23×）**；1080p 编码 **0.196 s/s**；40 段 80 s 真实渲染 **37.49 s / 10.42 MB / 峰值 1.89 GB**；汇编重编码 **0.16 s/s**（10 分钟 ≈1.6 min）vs `-c copy` 0.33 s（音频 +21 ms、体积 2.8×）；480p 代理 ≈55 s / 11.5 MB 每 10 分钟。
6. **未改任何业务源码/测试/依赖**；`main` 未动、未 push；素材与脚本在 `/tmp/cost-r6/`，不入库。

### 2.11 第 6 轮实现（take 栈前端，`fc0523f`）

1. 新增 `js/takes.js`（125 行，零依赖纯函数，不抛异常）：`takeList`/`takeCount`/`currentTakeIndex`/`resolveTake`/`takeVerdict`/`pushTake`/`setTake`/`setTakeVerdict`/`takeRefOf`/`clipListWithTakes`；旧画布只有 `path` 时按单 take 兜底，越界索引退回当前 take。
2. `js/app.js`：`pollNode` 完成分支改 `pushTake` 追加一版并镜像 `n.path/n.url`，`undoStack.clear()` 保留；剪辑台每行 `take i/N` 下拉写 `cut.takeRefs[id]` 并显示该 take 的 verdict；`renderCut`/`previewClip` 改用 `clipListWithTakes`。
3. `js/director.js`：批量审片与单节点审片的 verdict 归属当前 take；`style.css`：`.takePick/.takeMark/.takeVerdict`，只用主题变量，三套皮肤自动继承。
4. `tests/js/takes.test.mjs` 新增 14 例；JS **76/76**；headless Chrome mock `/t/api`、`/prod/render`：同一镜连跑两次 → `takes.length=2`、`take=1`、剪辑台 `2/2`，切回 `1/2` 导出请求 `path` 为第 1 版、字段仍 `{id,start,path}`，`pageerror` 为空。
5. 未改 Python、未改 `/prod/render` 契约、未新增依赖；服务端 L55 段级缓存仍未实现。

## 3. 验证结果

### 3.1 第 2 轮（留档）

| 项 | 结果 |
| --- | --- |
| Python 单测 `python -m unittest discover -s tests/py` | 本轮未改 Python、未重跑（本沙箱未安装 aiohttp）；沿用上轮 **36 例，34 通过，2 失败**，失败与基线一致（Windows junction 语义、mie-template `Workbench(config)` 签名漂移） |
| JS 单测 `node --test tests/js/*.test.mjs` | **54/54 通过**（基线 45 + 本 proposal 新增 9） |
| 新增 JS 测试 | `tests/js/carry.test.mjs` 9 例：`normalizeCarry(true)`、`pickShotRefs` 角色/场号、空镜与通用、`refBudget` 排序截断、`createShotNodes` 每镜 3 张与 `s.refs`、拆镜通知、接镜成功（第 2/3 镜首帧为 file + `fl2va`）、取帧失败回退 `multiref`、换场首镜不继承 |
| headless Chrome 端到端（mock `/prod/ai` 3 镜 + mock `/prod/frame`，Linux） | **通过**：①「随镜头」旁 4 个下拉可写对象，视角「侧」生效；②接镜开关勾选且提示含「会锁死镜头运动，且与角色表多参考互斥」；③拆镜后 3 镜为 `multiref/fl2va/fl2va`，提示「本镜参考：角色 1、场景 1，按 3 张预算截断 0 张」；④托管后第 2/3 镜各有一个 `msg:"上一镜尾帧"` 的 `file` 首帧节点并 `fl2va`，第 1 镜无；`/prod/frame` 调用 2 次、`at=0.98`；⑤`/prod/frame` 返回 500 时该镜回退 `multiref` 并提示「取尾帧失败…退回多参考」，整批继续完成；⑥`pageerror` 为空 |
| 真实 ffmpeg 冒烟（上轮，Linux，非提交内容） | 2 秒 320×180 测试片：`at=0.98` 与 `at=2.0` 均夹紧到 1.95s（同一帧），`at=-1.0` 与 `at=0.0` 取首帧，输出均为合法 PNG（`89 50 4e 47`） |
| 行号复核 | 本轮再次改动 `createShotNodes`、`DirectorEngine.execute`、`referencePanelHtml`、`workCardHtml`，`随镜参考与首帧链接镜.md` 的实现记录按当前 HEAD 写成，未保留过期行号 |
| Windows 专属链路 | **仍未验证**（见下） |

### 3.2 第 3 轮（分段渲染）

| 项 | 结果 |
| --- | --- |
| Python 全量 `python -m unittest discover -s tests/py` | **46 例，44 通过，2 失败**（`test_media_workspace` 的 Windows junction 语义、`test_canvas_host` 的 mie-template `Workbench(config)` 签名漂移），与基线一致，无新增失败 |
| `tests/py/test_setup_and_render.py` | **17/17**；新增 `SegmentRenderTests` 10 例全通过（吸附、40/33 均分切批、≤32 零回归、40 段 3 批+1 汇编、批失败保留、续跑、参数不一致、磁盘闸门、非法输入） |
| JS `node --test tests/js/*.test.mjs` | **54/54**（本轮未改前端） |
| 真实 ffmpeg 7.1.5（Linux，40 段混合素材：24/30 fps、有无音轨、44.1k 单声道、4 种画幅） | 3 批 **14/13/13** + 1 次汇编；成片 **752 帧 = Σround(d×24)**，`avg_frame_rate=24/1`；视频 31.333333 s / 音频 31.367 s（差 **33.67 ms = 0.81 帧**）；PTS 间隔唯一值 1/24；失败注入后重跑只重渲第 2/3 批，成功后会话目录清空 |
| 契约与隔离 | `/prod/render` 请求/响应未变；`server.py`、前端未改；`main` 未改；未新增依赖；未提交素材/密钥 |
| 复跑（协调侧） | 同一 commit 在本沙箱复跑，Python 46 例结果一致，JS 54/54 |

### 3.3 第 4 轮（音频调研，无代码改动）

| 项 | 结果 |
| --- | --- |
| 检索与来源 | 19 次（英 9 / 中 10）、42 条来源、8 个一手页面；论文 6 篇（IndexTTS2、LatentSync、MuseTalk、WhisperX、CosyVoice 2、VibeVoice） |
| JS 测试 `node --test tests/js/*.test.mjs` | **54/54 通过**（本轮未改前端） |
| Python 测试 | **未跑**：本轮未改 Python，沙箱无 aiohttp；沿用 round-3 的 46 例/44 通过（2 项基线失败） |
| 本机实测 A（ducking） | BGM 原始两段均 -36.13 dB；旁白段 duck 后 -46.38 dB、空隙 -36.13 dB，约 **10.26 dB** 衰减；参数 `threshold=0.02:ratio=10:attack=20:release=400` |
| 本机实测 B（混音） | `amix normalize=0 → loudnorm → aresample=48000` 输出 6.000 s / 48 kHz / 双声道；再次确认 loudnorm 后必须补 `aresample` |
| 本机实测 C（硬字幕） | 中文 SRT + `subtitles` + `force_style` 在 180p/24 fps 烧录成功，成片 6.000 s，抽帧可见「第一句旁白：列车进站。」 |
| 本机实测 D（软字幕） | `-c:s mov_text` 成功，流 2 为 subtitle，时长 6.000 s；不需要 libass |
| 本机实测 E（逐句时间线） | 两条 1.0 s WAV 用 `adelay=500|500`/`adelay=3000|3000` + `amix` + `atrim`，输出精确 6.000 s |
| 本机实测 F（纯音频 probe） | WAV 只有 audio 流，`duration=6.000000/sample_rate=48000/channels=2`；当前 `probe_video` 会因无视频流报错 |
| 本机实测 G（滤镜） | ffmpeg 7.1.5 构建含 `--enable-libass`，`subtitles/ass/sidechaincompress/amix/adelay/loudnorm` 均可用 |
| Windows 实机 | **仍未验证**：piper wheel、libass、CJK 字体、SAPI Word 事件、Studio `audio_file` 语义 |



### 3.4 第 4 轮实现（服务端音频链路，父 `a73bd38`）

| 项 | 结果 |
| --- | --- |
| Python 全量 `python -m unittest discover -s tests/py` | **67 例，65 通过，2 失败**（`test_media_workspace` Windows junction 语义、`test_canvas_host` mie-template `Workbench(config)` 签名漂移），与 round-3 基线一致，无新增失败 |
| `tests/py/test_audio_pipeline.py` | **21/21 通过**：`probe_audio` 纯音频/无音轨、`VideoInfo` 位置参数、音频/字幕目录与白名单、`resolve_audio_source` 越界、SRT 进位（59.9999→`00:01:00,000`）、ASS 头、TTS external 复制与幂等/缺 path/edge 拒绝、字幕写入读取与非法输入、mix 的软字幕/逐句 adelay/ducking/loudnorm/缺 video/burn 拒绝/独立锁 |
| JS `node --test tests/js/*.test.mjs` | **54/54**（本轮未改前端） |
| 真实 ffmpeg 7.1.5（Linux，脚本与素材在 `/tmp/audio-smoke`，不入库） | 6 秒 320×180/24fps 测试片；两条 1.0 s WAV（44.1k 单声道）+ 3 s BGM + 中文 SRT 走 `/prod/tts` external → `/prod/subtitle` → `/prod/mix`：TTS 200（`total=2.0`，`44100/1`，`online:false`）；`GET /prod/audio` 200 `audio/wav`（88278 B）；Mix 200；成片 **6.000000 s**，流为 `h264 320×180` + `aac 48000/2 6.000 s` + `mov_text 5.5 s`，文件 124700 B；`SMOKE OK` |
| 契约与隔离 | `/prod/render`、`/prod/frame` 未改；前端未改；`main` 未改；未新增依赖；未提交素材/密钥 |
| Windows 实机 | **仍未验证**（TTS 适配器、libass/字体、`-c:v copy` + `mov_text` 的目标播放器行为） |

### 3.5 第 5 轮（交互调研，无代码改动）

| 项 | 结果 |
| --- | --- |
| 检索与来源 | 18 次（英 9 / 中 9）、42 条来源、9 个一手页面抓取；论文 1 篇（CoAgent）、官方规范/文档 12 个、行业实践与教程 6 个 |
| JS 测试 `node --test tests/js/*.test.mjs` | **54/54 通过**（Node v22.23.4；本轮未改前端） |
| Python 全量 `python -m unittest discover -s tests/py` | **67 例，65 通过，2 失败**；失败与基线完全一致（`test_media_workspace` 的 Windows junction 语义、`test_canvas_host` 的 mie-template `Workbench(config)` 签名漂移）；本轮未改 Python |
| 行号复核 | 已按 `66eb815` 修正 ARCH 第 1/2/3/4/7/8 节：`/prod` seam L523-L636、`/prod/render` L620-L621、`ai_gate` L612-L628、`media_cli.probe_video` L104-L134、`probe_audio` L136-L161、`production_catalog` L775-L794、`prepare_story_material` L798-L848、`_assemble` L481-L513 等 |
| 外部 NLE 验证 | **未做**：本环境无 Resolve / Final Cut Pro / Premiere，`.otio`/`.edl`/`.fcpxml` 均未生成样本，也未曾导入；所有「可导入」判断都只是规范符合性推理 |
| 本机实测 | 本轮无 ffmpeg 实验；未新增 `outputs/` 产物 |

### 3.6 第 5 轮实现（音频前端，`2f919a7`）

| 项 | 结果 |
| --- | --- |
| JS 全量 `node --test tests/js/*.test.mjs` | **62/62 通过**（协调侧合并后复跑；基线 54 + 新增 8） |
| headless Chrome mock E2E | **通过**：mock `/prod/tts` 三句 2.4/0.9/5.6 s → 提示「已测 3 句 · 合计 8.9 秒」；拆镜后 `p.seconds=[3,2,6]`、`s.voice` 三项；字幕 3 条、导出 SRT 回显；混音请求体含 narration cues/gain 0.8/bgm/subtitle，`n.path` 不变、`mixPath` 独立；400 时旧时长清空；`pageerror` 为空 |
| 语法检查 | `node --check js/app.js js/voice.js js/director.js` 通过 |
| Python | 本轮未改 Python；调研任务侧全量 **67 例 / 65 通过 / 2 失败**（与基线一致）；协调侧沙箱无 aiohttp，未复跑 |
| 契约与隔离 | `/prod/render` 与 `renderCut` 未变；Python 三文件未改；未新增依赖；未提交素材/密钥 |
| 未验证 | Windows 实机 `/prod/tts`、`/tools/stage` 中文路径、真实 `/prod/mix` 混音与软字幕、100+ 句配音表性能、三套皮肤目视 |

### 3.7 未验证项（累计）

- **Windows 实机（round-3 新增）**：`-f concat -safe 0` 对盘符、中文/空格路径与 UTF-8 清单的行为；杀软/索引器占用时 `rename`；`psutil.virtual_memory().available` 口径；真实 Studio VFR 素材与 `snap_duration` 的配合；两代编码（中间片 crf 16 + 终片）的主观画质未对比。
- **长渲染占锁（round-3 新增）**：`/prod/render` 与 `/prod/ai` 共用 `ai_gate`，10 分钟片渲染期间创作接口不可用；本轮未改，见待决策第 7 项。
- **Windows 实机（round-2 遗留）**：`ffmpeg`/`ffprobe` 的路径与 `-ss` 参数转义、`CREATE_NO_WINDOW` 下的抽帧行为均未在 Windows 上跑过（本环境为 Linux）。端到端里的 `/prod/frame` 是 mock，真实的「尾帧 PNG 经 stage 进 Studio」链路未验证。
- **Studio/Mie 侧**：`fl2va` 双帧的真实接受度、首帧图经 `/tools/stage` 进入 `ref_items` 后的顺序语义、接镜串行的实际耗时，需实机确认（外部服务 17860/17870/8191/8192 不可用）。
- **帧文件清理**：proposal 第 10 节提到「清理未被引用的 `frames/*.png`」，本轮未实现；被替换的旧尾帧节点也会留在画布上。
- **名称/场号匹配**：只做显式名字与场号，角色图必须在备注或文件名里写角色名（单角色卡兜底）；无法验证真实剧本里漏写名字时的体验。
- **一致性效果本身**：锚点、按镜选图与接镜是否真的提升「同一个人」的观感，需要 Windows + Studio 真实生成后人工打分（Linux 无法调用 17860）。
- **AI 审片带锚点**：只在单测里核对了指令内容（`本镜锚点`/`规则检查` 已拼入），未跑真实多模态审片；外部模型不可用。
- **L14/L15 前端剩余项**：无；接镜 UI、`chainMode`、`pickShotRefs`/`refBudget`、`/prod/frame` 调用均已落地。
- **外部 NLE 导入（round-5 新增）**：`.otio`/`.edl`/`.fcpxml` 均未生成样本、未在任何 NLE 里打开；本环境无 Resolve/FCP/Premiere，「导出即可回套」不能当结论。
- **Windows 路径编码（round-5 新增）**：`file:///C:/…` 的盘符、空格、中文百分号编码未实测（影响 OTIO `target_url` 与 FCPXML `media-rep src`）。
- **无源时码素材的 EDL 行为（round-5 新增）**：AI 片段从 0 开始、无卷号；Premiere 文档只说明 EDL 适合简单项目，没说这种素材会被接受。
- **FCPXML 版本差异（round-5 新增）**：只拿到 1.10 DTD 说明，1.11 的字段变化未核对，故判观望。

### 3.8 第 6 轮（成本调研，无代码改动）

| 项 | 结果 |
| --- | --- |
| 检索与来源 | 19 次（英 10 / 中 9）、30 条来源、4 条抓取记录；6 组本机实测 |
| JS `node --test tests/js/*.test.mjs` | **62/62 通过**（该任务 HEAD 未含 take 栈） |
| Python 全量 | **67 例 / 65 通过 / 2 失败**，与基线一致（Windows junction、mie-template 签名漂移） |
| 实测 | bpp/preset/汇编/代理/真实 40 段渲染数字见 2.10 与 ARCH 10.2 |
| 未验证 | Windows NVENC/QSV、SeedVR2 显存与秒/帧、真实 Studio 码率分布、AV1（SVT-AV1 初始化后退出） |

### 3.9 第 6 轮（take 栈实现 + 合并）

| 项 | 结果 |
| --- | --- |
| JS 全量 `node --test tests/js/*.test.mjs` | **76/76 通过**（基线 62 + 新增 14）；协调侧合并后复跑一致 |
| 语法 | `node --check js/takes.js js/app.js js/director.js` 通过 |
| headless Chrome E2E | mock `/t/api` 与 `/prod/render`：同一镜两版 → `takes.length=2`、`take=1`、`2/2`；切回 `1/2` 导出 `take_1.mp4`；`pageerror` 空（脚本 `/tmp/e2e-takes.mjs`，不入库） |
| 契约与隔离 | `clipList` 形状与 `/prod/render` 请求/响应未变；Python 未改；`main` 未动、未 push；无新增依赖 |
| Python | 本轮未改，未重跑；沿用 67/65（2 项基线失败） |

### 3.10 第 7 轮（评估与审片调研 + 成本预检实现 + 合并）

| 项 | 结果 |
| --- | --- |
| 调研检索 | 17 次（英 12 / 中 5）、39 条来源、3 次抓取（2 成功 1 不完整）、6 组本机实测 |
| JS `node --test tests/js/*.test.mjs` | **76/76 通过**（未改前端） |
| Python 全量 | **84 例 / 82 通过 / 2 失败**（Windows junction、mie-template 签名漂移，与基线一致）；新增 `test_budget.py` 17/17 |
| 预算冒烟（真实 ffprobe） | workspace 内 2 s 片段：`content_bpp=0.131`、`source_bytes=180981`、`final_bytes=33620`、`degraded=false`；空 clips 报「一次合成 1–10000 段」 |
| 契约 | `POST /prod/budget` 只读、锁外；`/prod/render` 与 `/prod/capabilities` 逐字段不变 |
| 未验证 | Windows 滤镜可用性与常数、集级阈值标定、云端 VLM rubric、`disk_free_bytes` 在新装目录为 null |

## 4. 关键结论（沿用第 2 轮调研）

- **在「编排层、不改模型、不训练」约束下，真正能提升跨镜一致性的是三件事**：①把身份/场景写成固定资产并每镜复述；②把正确的图按镜连进去（而不是全量连）；③把上一镜尾帧接成下一镜首帧。三者都不需要新依赖。
- **论文侧的强方法（ID embedding、Role-Attention Loss、LoRA、content anchors）全部越过了本仓库边界**：它们改模型或要训练，本轮判为放弃；`CoTriSyGen`/`Soap2Soap`/`VideoMemory`/`DramaFlow` 的「实体记忆 + 按镜最小记忆包 + 验证代理」思想可以在编排层用显式字段近似，但自动检索需编码器，只能降级为人工点选（试验）。
- **一致性度量是硬缺口**：ArcFace/CLIP/DINO 都需重模型，与「单进程轻宿主」冲突；可离线做的只有「场景漂移代理」（色板/亮度/哈希），语义窄，不能叫一致性分。
- **已有基础设施比预想完整**：`carry`、`fl2va`、`prepRequest` 的 12 帧预算、`prepare_story_material` 的 12 份校验、`sample_frames` 的按比例抽帧、`stage_media` 的 ASCII 暂存都已就绪；缺的是「按镜筛选」「单帧落盘」「锚点字段」「检查」四块拼图。
- **Studio `shots`（多镜头 JSON）参数确实存在**（`video_submode` 枚举 + 参数标签），但适配层只把参考图塞进 `ref_items`，字段语义未知，必须实机确认后才能动。

## 4.1 关键结论（第 3 轮，分段渲染）

- **32 段不是 ffmpeg 的限制，是内存闸门**：40 段单次合成成功；1080p 每段约 110 MB，32 段 3576 MB、120 段在 9 GB 可用内存下 OOM。因此正确做法是「按批 + 中间片 + 顺序汇编」，而不是把常量改大。
- **汇编方式决定接缝质量**：中间片 `-c copy` 会留 0 间隔音频包与 ≈21 ms 音频外溢；concat demuxer 顺序读 + 一次重编码后 `avg_frame_rate` 归一 `24/1`，120 段成片峰值内存仅 394 MB（与段数无关）。
- **段时长必须吸附整帧**：`atrim=duration=D` 与 `fps=24` 的取整差单段最多 1 帧，120 段最坏累积数秒；吸附只需改 `build_render_plan` 一行。
- **所有「一键长片」的第三方方案都绕不开三件事**：分段、参数一致、接缝处理；DCC 的 checkpoint/append 只能借「产物即进度」的模式，不能直接复用其机制。
- **`ai_gate` 是长渲染的架构债**：`/prod/render` 与 `/prod/ai` 共用串行锁，10 分钟片在 1080p 下约需 3–4 分钟 CPU，期间创作功能不可用（`server.py` L510-L519）。

## 4.2 关键结论（第 4 轮，音频/对白/口型/字幕）

- **长篇对白的第一步不是选 TTS，而是把「逐句时长」变成规划输入**：按镜切句、逐句合成、`ffprobe` 测真实时长，再把「句长 + 停顿」写回 `v.p.seconds`；这样不依赖任何引擎的 token 时间戳，也不要求 IndexTTS2 级精确控时。
- **没有一种 TTS 同时满足「本地、轻依赖、中文自然、精确时长、词级时间戳」**：Piper 轻但原仓库已归档、后继 GPL；Edge-TTS 轻且直出 SRT 但在线；IndexTTS2 时长最准但要 torch/数 GB 权重；CosyVoice2/VibeVoice 的时间戳/长音频能力绑定云或重模型。MVP 应把 TTS 当可替换适配器，默认走「外部音频 + ffprobe」。
- **口型三条路线的边界**：引擎原生（Studio `audio_mode/audio_file`）成本最低但 schema 未验证，适配层目前也没把音频引用接进 `audio_file`；后期 LatentSync/MuseTalk 效果最好但要 8–18 GB 显存和外部 GPU 服务，Wav2Lip 画质不够；「只做旁白、不拍说话特写」是长篇最稳的默认路线。
- **字幕与混音可以零新依赖落地**：SRT 是纯文本；软字幕 `mov_text` 不重编码；硬字幕要 libass；BGM ducking 用 `sidechaincompress`（本机实测约 10.26 dB），混音后 `loudnorm` 必须补 `aresample=48000`。这些都应挂在最终汇编，而不是逐段 filter。
- **真正的硬缺口是三个「入口」**：`probe_video` 拒绝纯音频、`generated_roots`/`GENERATED_SUFFIXES` 不含音频、没有逐句时间线数据结构；补齐这三处，L37/L38/L45/L46 才能串起来。
- **`ai_gate` 仍是长任务架构债**：逐句 TTS、10 分钟混音/硬字幕都不该与 `/prod/ai` 共用串行锁；拆锁属架构改动，见第 6 节。



## 4.3 关键结论（第 5 轮，交互与可编辑性）

- **「可编辑性」的第一个断点不是界面，是产物写回**：任务完成时 `n.url/n.path` 被覆盖、`undoStack` 被清空（`app.js` L1694-L1718），所以「上一版」在数据层就不存在；先补 take 栈（L52），后面的版本对比、选择性重跑、时间线按 take 引用才有地基。
- **场号已经在数据里，缺的是视图**：`s.sceneId` 在拆镜时就写了（`director.js` L458），`parseScenes`/`detectSceneId` 也早就有（`consistency.js` L126-L229），所以「场景浏览器」几乎零数据结构成本，属于本文档里性价比最高的一项。
- **画布与时间线应当是并列双视图，而不是混合**：Nuke Studio 的官方做法就是 Compositing 与 Timeline 两个环境 + linked panel groups（官方文档），而本仓库的剪辑台已经是「节点内嵌迷你时间线」（`app.js` L876-L889）；沿双视图扩展比推倒画布风险低得多。
- **交换格式要分层**：OTIO 是唯一「现代 EDL + API」且被 Blender/Resolve/Premiere 生态接受的一手格式，但 core 包不含 `cmx_3600`/`fcp_xml` adapter（官方 adapters 页），所以最省的做法是**手写 `.otio` JSON 子集**而不是引包；EDL 是降级格式（单轨、无嵌套），FCPXML 属性多、无实机不可验证，判观望。
- **时间基准必须收敛到帧整数**：现在秒（`clipList`）、毫秒（字幕）、24 fps 吸附（`snap_duration`）三套并存；长片里取整差会累积，OTIO 的 `RationalTime`/FCPXML 的有理数都在提醒这一点。约定「内部帧整数、边界换算」即可，不需要改现有字段。
- **逐段缓存是「逐镜重跑」的真正成本项**：`_session_dir` 的键是整份 clips 的 sha1（`render_planner` L303-L321），改一镜即全片失效；但现有 manifest 的三重命中已经证明机制可行，下沉到段级属于中等风险改造（L55 判试验）。
- **「外部精剪交接」在本仓库先天受限**：没有源时码、没有卷号、没有多轨；能交的只有剪辑描述与清单，不搬素材。任何「导出即可回套」的说法都必须等实机验证（本轮未做）。
- **多人协同与完整多轨 NLE 明确不做**：与「单进程本地宿主 + localStorage + 轻依赖」三条定位直接冲突，且会吃掉本轮所有编辑功能的预算（L61 放弃）。



## 4.4 关键结论（第 6 轮，成本与资源预算）

- **成本的第一变量是内容复杂度，不是分辨率**：AI 风格 1080p crf16 ≈0.057 bpp（3.1 Mbps），高噪点 1.47 bpp（72.9 Mbps，23×）；bpp 在 480p–2160p 近似与分辨率无关。现有 `_ensure_disk` 的「1 MB/s」对 AI 风格高估 8–25×、对高细节低估约 4×。
- **段级缓存省不掉汇编**：80 s 汇编重编码 12.78 s（0.16 s/s），`-c copy` 只要 0.33 s 但音频 +21 ms、体积停在中片 2.8×；10 分钟「改一镜」的下限仍是约 1.6 分钟（1080p），除非接受 `-c copy` 接缝。
- **preset 主要买时间不买体积**：1080p crf23 从 ultrafast 到 slow，体积 4.57→1.23 MB、时间 1.14→4.74 s；veryfast 是合理默认，想省体积应调 CRF 而非 preset。
- **预览代理很便宜**：480p crf28 ≈55 s / 11.5 MB 每 10 分钟（1080p 终片约 2.0 min / 78 MB）；适合「先看全片再终渲」，但不能当交付物。
- **缓存与 take 要按配额管理**：AE/Premiere 的默认配额与 GDSF（成本感知）比纯 LRU 更适合「段越大越贵」；「成功即删」等于永不命中，10 分钟片每次改镜都全片重渲。
- **硬件编码与超分仍是未验证项**：NVENC/QSV 无设备（`Invalid argument`）；SeedVR2 只有二手 2.2–3.2 s/帧，官方还提示对 720p AIGC 素材会过锐；拿到目标机 GPU 前不应写进默认路径。

## 5. 下轮方向

1. **审片闭环前端（首选）**：`js/review.js` 评分卡/复核队列/报告（L76+L83+L84+L85+L86），消费 `/prod/check` 的 `defects`，由 `trims` + `snap` 算预期切点；只展示、不写回节点。
2. **传统影视结构落地（L90+L91+L100，再 L96+L97）**：`js/consistency.js` 增加景别/覆盖与轴线规则、`coverage()` 覆盖模式、`takes.js` 场记字段透传；随后做 `shotRhythm()` 与色彩脚本卡。
3. **成本预检前端卡片**：`/prod/budget` 展示、空间不足文案、`disk_free_bytes` 目录缺失兜底。
4. **段缓存与配额（L66+L67+L73，依赖 L55）**：段键缓存 + GDSF/配额清理 + v2 manifest；服务端先行，前端只显示配额。
5. **预览代理（L69）**：480p 预览 + 终渲回原片，验证浏览器播放与「预览不交付」约束。
6. **引擎能力探测（方向池 #6，需实机）**：仍缺 Windows 机器与 Studio `/t/api/schema`；拿到样本再回填 L42/L24。
7. **round-5 剩余**：场分组/场景浏览器（L53）、工程文件与 OTIO/CSV 导出（L48/L56/L60）、字幕台试听；均已有 proposal，可按排期插入。

## 6. 待人类决策（已暂停，未自行决定）

1. **Studio `shots` 多镜头 JSON 是否可用**：需要 Windows 实机抓 schema 与样本；若可用，价值高于逐镜拼接，但属引擎契约变更。
2. **是否引入人脸 embedding 指标**（ArcFace/DeepFace/CLIP）：会新增数百 MB 权重与推理栈，与「轻宿主」冲突；也可放到外部 Mie/Studio 节点。
3. **是否允许接镜模式默认开启**：首帧链效果强但锁死镜头运动、且与角色表 multiref 互斥，需产品取舍。
4. **画布是否扩展「幕/场」分组**（第 1 轮遗留）：角色卡/场景卡按场索引会放大这个需求。
5. **付费/云模型范围**：Kling 4.0 Omni Reference、Seedance 2.5 等原生一致性能力涉及素材外发与费用。
6. **实现排期**：round-1/2/3 的采纳项均已完成（时长预算、分层节拍、角色卡/场景卡、按镜选图、尾帧接镜、一致性检查、分段渲染）；剩余为实机验证与后续轮次（音频/对白、引擎能力、评估、转场）。
7. **长渲染是否拆独立 `render_gate`**：当前 `/prod/render` 与 `/prod/ai` 共用 `ai_gate`，10 分钟片在 1080p 下约需 3–4 分钟 CPU，期间创作接口不可用；拆锁属架构改动，需人类决策。
8. **中间片编码策略**：`crf 16` 是经验值，若实测有可见画质损失可切近无损；磁盘占用与耗时的取舍需产品确认。
9. **是否允许在线 TTS（Edge-TTS）**：零模型、中文自然、直出 SRT，但文本会离开本机，且依赖 Microsoft 服务；需产品确认隐私/ToS 与默认开关（本轮判为「试验，默认关闭」）。
10. **是否引入本地 Piper**：本地/CPU/轻，但原仓库已归档、后继 `piper1-gpl` 为 GPL-3.0，`onnxruntime` + 音色文件会增大安装包；音色模型还涉及 HuggingFace 下载（用户明确避免）。
11. **口型路线**：默认「只做旁白、不拍说话特写」；若产品必须做说话特写，是在 Studio 侧探 `audio_file`，还是新增外部 GPU 口型服务（LatentSync 8–18 GB 显存）？属架构改动 + 可能付费/授权。
12. **目标响度口径**：网络 -16 LUFS 还是广播 -23 LUFS；现有前端没有响度配置，L46 默认 `null`（不做 loudnorm）。
13. **`/prod/mix` 契约与 `render_gate`**：新路由是否与 `/prod/render` 同级独立锁；若继续共用 `ai_gate`，10 分钟硬字幕/混音会挡住创作接口。属架构改动。
14. **音频引用是否参与 12 份预算**：当前音频不进 `frameCount` 但占 `mediaRefs.length`；长篇配音表 + 角色卡 + 场景卡很容易触顶，需产品确认是否放宽或把音频单列。
15. **take 保留策略**（round-5 新增）：每个生成节点默认保留几版？超过上限自动删还是只标「已归档」？磁盘与 `localStorage` 谁先到顶？
16. **时间线视图的产品定位**（round-5 新增）：只读预览（本轮建议）还是最终要能拖拽 trim/重排？若要做可编辑，`app.js` 需先拆模块，属架构改动。
17. **导出范围与「回套」期望**（round-5 新增）：`.otio` 只导出剪辑描述（不搬素材）是否能满足外部精剪？是否需要 EDL（老流程）/FCPXML（FCP 用户）？后两者都要实机验证。
18. **工程文件是否允许绝对路径**（round-5 新增）：换机器必然失效；是否要求「相对 Tela 根目录」并在导入时重链？
19. **段级渲染缓存上限**（round-5 新增）：缓存跨次保留会长期占盘（128 GB 盘的 5%？固定 8 GB？）；与「成功即清理」的既有行为需要产品拍一次。
20. **字幕/旁白是否跟随剪辑顺序**（round-5 前端新增）：当前时间线按配音表句序从 0 累计，不读取剪辑入出点与拖拽顺序；若用户重排剪辑，字幕/旁白会错位。联动属数据模型改动，需产品确认。
21. **码率预算口径**（round-6）：`BPP_TABLE` 用 AI 风格 0.057 / 实拍 0.15 / 高噪点 1.47 三档是否接受？预检卡片显示区间还是单一估值？
22. **缓存配额与清理时机**（round-6）：继续「成功即删」还是保留 4 会话/8 GB（或磁盘 5%）+ GDSF？清理在启动时还是导出后？
23. **预览代理默认值**（round-6）：是否默认「先出 480p 预览」？预览文件是否进 `outputs/edits` 并在 UI 明确标注「不可交付」？
24. **take 保留上限**（round-6，承 L52）：每节点默认 5 版？超限是拒绝新 take 还是自动归档最旧？与磁盘配额联动还是各自独立？
25. **重试预算阈值**（round-6）：托管批量失败默认重试 3 次 + 断路器，还是只标红等人点？预算按任务还是按天？
26. **硬件编码/超分**（round-6）：需要目标机 GPU 型号与 NVENC/QSV 实测；SeedVR2 的 2.2–3.2 s/帧为二手，是否值得在消费级显卡上做一次基准？
27. **响度目标口径**（round-7，承 #12）：QC 报告在未定口径时输出 `undecided`；产品需在 -16（网络）/ -23（广播）/ -27 LUFS 间选默认。
28. **集级门禁是否自动拦停**（round-7，L88 试验）：评分离群时只提示，还是阻止导出？±1.5 阈值来自二手页面，需真实评分分布标定。
29. **是否允许成片抽帧送云端 VLM 做 rubric**（round-7）：涉及素材外发、费用与隐私；宿主内只做 ffmpeg/代理量，rubric 依赖 `/prod/ai` 的本地或已配置模型。
30. **评分卡维度与 `verdict` 迁移**（round-7）：`take.verdict` 现为自由文本，统一为「三档 + 5–6 维离散等级 + 缺陷码」是否需要迁移旧数据？维度与权重需产品确认。
31. **接缝静音检测阈值**（round-8，承 L78/L80）：`silencedetect d=1.0` 会漏掉 0.5 s 级接缝静音；是否降到 0.5 s，或接缝用 0.3 s、全片用 1.0 s 分档？
32. **分镜是否允许显式元数据行**（round-8，L90/L100）：若要给每镜加景别/机位/场记字段，`createShotNodes` 会把元数据原样写进视频提示词；MVP 用英文关键词推断，显式行需 `@@` 前缀剥离，是否接受格式变更？
33. **色彩脚本的存放位置**（round-8，L97）：放 `CARD_SECTIONS`（与角色卡/场景卡同区）还是独立字段？前者复用解析，后者语义更清楚。
34. **`/prod/budget` 是否加 `spans`**（round-8，L96）：逐段实测时长是节奏曲线的前提，但会扩展当前只回聚合 `duration` 的契约。
35. **`SCENE_SECONDS=48` 能否作默认场长**（round-8，L94）：来自单部影片统计，AI 片镜头更短；是否改为按体裁/项目配置？
36. **场记编号是否替换「镜头 N」**（round-8，L100）：建议只增不改（保留现有镜号，新增 slate），避免旧画布与导出错位。
37. **转场表达通道**（round-8，L95）：当前 `/prod/render` 只有 `concat` 硬切；J/L cut、淡入淡出是否需要扩展 `{id,start,end,path}` 数据结构？属渲染契约变更。

## 7. 本轮 proposal 与实现状态

| proposal | 覆盖 | 建议实现角色 | 状态 |
| --- | --- | --- | --- |
| `proposals/角色卡与场景卡.md` | L12 + L13 | 前端画布工程师 | **已实现**（`5a02cf3`）：字段、提示词注入、逐镜锚点、UI 折叠区、MD 导出/导入 |
| `proposals/随镜参考与首帧链接镜.md` | L14 + L15 | 前端画布工程师 + 服务端与媒体工程师 | **前端已实现**（`cfb8f71`）：`normalizeCarry`/`pickShotRefs`/`refBudget`、角色/视角下拉、`chainMode` 取帧连线与回退；第 6 节服务端 `cef290e` |
| `proposals/分镜一致性检查清单.md` | L16 | 前端画布工程师 | **已实现**（`e08bd22`）：7 条规则、按钮与折叠列表、定位、拆镜确认、审片指令 |
| `proposals/分段渲染与长片合成.md` | L27 + L28 + L29 + L30 + L31 | 服务端与媒体工程师 | **已实现**（`746e0fb`）：分批清单与续跑、批大小自适应、整帧吸附、参数闸门、终混一次重编码；Linux 冒烟通过，Windows 待复验 |
| `proposals/音频先行与逐句配音.md` | L37 + L38 | 前端画布工程师 + 服务端与媒体工程师 | **前后端均已实现**（服务端父 `a73bd38`，前端 `2f919a7`）：`probe_audio`、`outputs/audio`、`/prod/tts` external、`/prod/audio/<name>`；配音表、逐句测时长、拆镜回写 `v.p.seconds` 与 `s.voice`；edge/piper 延期 |
| `proposals/字幕与混音链路.md` | L45 + L46 | 服务端与媒体工程师 + 前端画布工程师 | **服务端 + 前端入口已实现**（服务端父 `a73bd38`，前端 `2f919a7`）：SRT/ASS、`/prod/subtitle`、`/prod/mix`（软字幕/ducking/可选 loudnorm、独立 `mix_gate`）；字幕表、导出 SRT、混音按钮；**硬字幕 burn 待做** |
| `proposals/镜头版本与逐段重渲.md` | L52 + L55 | 前端画布工程师 + 服务端与媒体工程师 | **调研完成，未实现**（round-5）：节点 take 栈 + 剪辑台按 take 引用（低风险）；段级渲染缓存列为试验 |
| `proposals/时间线视图与场景浏览器.md` | L51 + L53 | 前端画布工程师 | **调研完成，未实现**（round-5）：只读时间线 + 按场分组；纯前端，无服务端改动 |
| `proposals/字幕配音编辑台.md` | L54 | 前端画布工程师 | **部分实现**（round-5，`2f919a7`）：cue 表、编辑、SRT/混音入口；试听/只读波形/拖动打轴未做 |
| `proposals/工程文件与时间线导出.md` | L48 + L56 + L60 | 前端画布工程师 | **调研完成，未实现**（round-5）：`project.json`、`.otio` 子集、`manifest.csv`、帧整数约定；不引 OTIO 依赖 |
| `proposals/成本预算与预检估算.md` | L62 + L63 + L64 + L65 | 服务端与媒体工程师 + 前端画布工程师 | **服务端已实现**（round-7，`148a3d4`）：`estimate_cost`/`estimate_budget`、字节化 `_ensure_disk`、`POST /prod/budget`、17 例；**前端卡片待做** |
| `proposals/段缓存与缓存配额.md` | L66 + L67 + L73 | 服务端与媒体工程师 + 前端画布工程师 | **调研完成，未实现**（round-6）：段键 + GDSF 配额；依赖 L52（已实现）与 L55 |
| `proposals/预览代理与终渲档位.md` | L69 + L70 | 服务端与媒体工程师 + 前端画布工程师 | **调研完成，未实现**（round-6）：480p 预览→终渲；NVENC 观望 |
| `proposals/磁盘水位与重试预算.md` | L68 + L72 | 服务端与媒体工程师 + 前端画布工程师 | **调研完成，未实现**（round-6）：两级水位、重试预算/断路器 |
| `proposals/审片评分卡与复核台.md` | L76 + L83 + L84 + L85 | 前端画布工程师 | **调研完成，未实现**（round-7）：评分卡、复核队列、take 选择 |
| `proposals/成片缺陷自检与接缝对账.md` | L78 + L79 + L80 + L81 | 服务端与媒体工程师 + 前端画布工程师 | **服务端已实现**（round-8，`14b47a1`）：`POST /prod/check`、`scan_defects`/`count_frames`/`stream_durations`/`hash_probe`、25 例；前端审片面板与预期切点待做 |
| `proposals/QC 清单与交付审片报告.md` | L86 | 前端画布工程师 | **调研完成，未实现**（round-7）：QC 清单与报告导出 |
| `proposals/镜头语法与节奏检查.md` | L90 + L91 + L94 + L96 + L100 | 前端画布工程师 | **调研完成，未实现**（round-8）：景别/覆盖、轴线、场序列预算、节奏曲线、场记字段 |
| `proposals/色彩脚本与光影连续性.md` | L97 | 前端画布工程师 | **调研完成，未实现**（round-8）：色彩脚本卡与光影连续性检查 |

## 8. 复现命令

```bash
cd /workspace/TelaCanvas            # 克隆目录；协调侧用 /workspace/explore-longvideo worktree
node --test tests/js/*.test.mjs     # 本轮：76/76
python3 -m venv .venv-test && .venv-test/bin/pip install -r requirements.txt
.venv-test/bin/python -m unittest discover -s tests/py   # 本轮：109 例 / 107 通过 / 2 基线失败
.venv-test/bin/python server.py   # 浏览器打开 http://127.0.0.1:17888
# 单帧导出契约（需 ffmpeg/ffprobe 在 PATH）
curl -X POST http://127.0.0.1:17888/prod/frame -H 'Content-Type: application/json' \
  -d '{"path":"<Tela>/outputs/videos/<clip>.mp4","at":0.98}'
# 前端端到端（本环境用 Node 内置 WebSocket + Chrome CDP；脚本不入库）
# /tmp/e2e-chain.mjs 会自起静态服务与 headless Chrome，mock /prod/ai 与 /prod/frame
node /tmp/e2e-chain.mjs
# 长片分段渲染（>32 段）：请求不变，内部自动分批；中间片在 outputs/edits/.segments/
curl -X POST http://127.0.0.1:17888/prod/render -H 'Content-Type: application/json' -d @clips.json
# 成片缺陷自检（只读、锁外）
curl -X POST http://127.0.0.1:17888/prod/check -H 'Content-Type: application/json' \
  -d '{"path":"<Tela>/outputs/edits/cut_x.mp4","expect":{"cuts":[3.042,6.5],"fps":24,"duration":11.0}}'
# 音频冒烟（本机 ffmpeg 7.1.5，素材在 /tmp/audio-smoke，不入库）
# 1) 纯音频时长：ffprobe -v error -show_entries format=duration -of csv=p=0 line.wav
# 2) BGM ducking：ffmpeg -i bgm.wav -i narr.wav -filter_complex "[0:a][1:a]sidechaincompress=threshold=0.02:ratio=10:attack=20:release=400[a]" -map "[a]" duck.wav
# 3) 中文硬字幕：ffmpeg -i cut.mp4 -vf "subtitles=zh.srt:force_style='FontName=Noto Sans CJK SC,FontSize=20'" burned.mp4
# 4) 软字幕：ffmpeg -i cut.mp4 -i zh.srt -c:v copy -c:a copy -c:s mov_text soft.mov
# 5) 逐句时间线：两条 WAV 分别 adelay=500|500 / adelay=3000|3000，再 amix + atrim
```

## 9. 实现记录

- 第 2 轮起点 HEAD：`a3832d3`（`[round-2] research: 记录前端实现状态`）。
- round-2 前端 commit：
  - `5a02cf3`（`[round-2] 角色卡与场景卡: 创作节点资产与逐镜锚点提示`）
  - `e08bd22`（`[round-2] 分镜一致性检查清单: 零依赖规则检查与定位`）
  - `[round-2] 随镜参考与首帧链接镜(前端): 按镜选图与接镜模式`（本提交）：L14 + L15 前端
- 服务端 commit（留档）：`cef290e6cc6202eed3147b1677ced373739e71f5`（`[round-2] 随镜参考与首帧链接镜(服务端): 新增尾帧导出与 /prod/frame 路由`）。
- 本提交改动文件：`js/consistency.js`、`js/director.js`、`js/app.js`、`style.css`、`tests/js/carry.test.mjs`（新增）、`research/STATE.md`、`research/proposals/随镜参考与首帧链接镜.md`。
- 未改 Python；未删除任何既有文件；未提交模型权重、素材或生成记录；无新增依赖（端到端用 Node 内置 WebSocket + 系统 `/opt/google/chrome/chrome`，脚本在 `/tmp` 不入库）。

### 9.1 第 3 轮调研（round-3）

- 起点 HEAD：`cfb8f71`；调研阶段提交 `ef4e835`，只改 research 文件，**未改任何源码**。
- 检索：16 次（英 8/中 8），50 条来源记录，另加 9 组本机 ffmpeg 7.1.5 实测（`research/search-log.md` 第 3 轮小节）。
- ledger：新增 L27–L36（采纳 5 / 试验 4 / 观望 1），每条都引用 `cfb8f71` 的真实文件与行号。
- proposal：`proposals/分段渲染与长片合成.md`（MVP 边界：不改前端、不改 `/prod/render` 契约、不新增依赖）。
- ARCH：新增第 7 节「渲染与媒体链路专章」，修正 `/prod` seam 与 `board-graph.js` 的行号引用。
- 本机实测脚本在 `/tmp/smoke/`（`concat_probe.py`、`scale_probe.py`），**不入库**；venv 在 worktree 的 `.venv-test/`，同样不入库。

### 9.2 第 3 轮实现（round-3，分段渲染 MVP）

- commit：`746e0fb`（`[round-3] 分段渲染: 分批渲染、清单续跑与长片汇编`），起点 `ef4e835`；只改代码与测试，未动 `server.py`。
- 改动文件与函数：
  - `render_planner.py`：新增常量 `FRAME_RATE` / `AUDIO_RATE` / `MAX_SEGMENTS_PER_PASS` / `MAX_TOTAL_CLIPS=10_000` / `BATCH_SEGMENTS=16` / `MIN_BATCH_SEGMENTS=4` / `INTERMEDIATE_CRF="16"` / `SEGMENT_DIR=".segments"`；新增纯函数 `snap_duration`、`plan_render_batches`；`RenderPlan.duration` 记录吸附后总时长；`build_render_plan` 对每段 `snap_duration` 并新增「吸附后超出片长」拒绝、可选 `size=` 统一多批画幅；`RenderPlanner.render` 拆为 `_validate_clips` / `_ensure_disk`（`len(clips)×8 s×1 MB/s×2.5`，下限 1 GB）/ `_target_size` / `_batch_size`（可用内存 < `批大小×200 MB+1 GB` 则减半）/ `_render_single`（≤32 段旧路径，命令/命名/画质不变）/ `_render_batches`（`seg_XX.mp4` + `manifest.json` + done/文件/签名三重命中复用）/ `_assemble`（`list.txt` = `ffconcat version 1.0` + 绝对路径，`-f concat -safe 0`，`.<dest>`→probe→rename，终混无 `-crf`）/ `_probe_signature` / `_session_dir`（sha1(clips+编码参数+batch_size)[:12]）。
  - `media_cli.py`：`VideoInfo` 末尾追加 `fps` / `pix_fmt` / `sample_rate` / `channels`（默认值，位置参数兼容）；`probe_video` 从同一份 JSON 读取，`fps` 取 `r_frame_rate` 优先、`avg_frame_rate` 兜底，不新增进程调用。
  - `tests/py/test_setup_and_render.py`：新增 `SegmentRenderTests` 10 例（吸附、40/33 均分切批、≤32 单次零回归、40 段 3 批+1 汇编、失败保留、续跑、参数不一致、磁盘闸门、非法输入），沿用 FakeCLI 风格。
- 与 proposal 的 4 处最小偏差：切批数 `round_half_up(N/batch_size)`（同时满足 40→14/13/13、33→17/16）；吸附越界容差收紧为 `+0.04` 使闸门可达；`fps` 用 `r_frame_rate` 优先（实测中间片 avg≈24.093，会误报参数不一致）；多批按首段分辨率统一 `size`（否则混合画幅第 2 批起必然闸门报错）。
- 测试数字：全量 46 例 / 44 通过 / 2 基线失败（同前）；`test_setup_and_render` 17 例全通过。真实 ffmpeg 小样：40 段混合素材 → 3 批（14/13/13）+ 汇编，成片 752 帧（=Σround(d×24)）、`avg_frame_rate=24/1`、音画差 33.67 ms（0.81 帧）、失败注入后续跑只重渲第 2/3 批、会话目录成功后清空。
- 未验证（Windows 实机）：`-f concat -safe 0` 对盘符与中文路径、杀软/索引器占用时 `rename`、`psutil.virtual_memory().available` 口径、真实 Studio VFR 素材与 `snap_duration` 的配合。
- 回退：把 `render` 恢复为 `_render_single` 的实现、忽略 `outputs/edits/.segments/` 即可；无数据迁移、无接口与前端改动。

### 9.3 第 3 轮收口（留档）

- 收口提交：`[round-3] research: 收口第 3 轮状态`：修正头部 status/updated_at/基线，重写第 0 节恢复记录，补 2.5 实现摘要与 3.2 验证表，更新第 5/6/7 节与复现命令。
- 第 3 轮最终 HEAD 以 `git log` 为准（父 `52b0825`）；`main` 仍为 `276168b`，未改动。
- 第 3 轮改动：`render_planner.py` +379 行、`media_cli.py` +22/−3、`tests/py/test_setup_and_render.py` +220；`server.py`、前端、依赖均未改。
- 共享盘：`repo.bundle` 与 `research/` 已回写并校验一致；未提交模型权重、素材、密钥或大体积文件。

### 9.4 第 4 轮调研（round-4，本提交）

- 起点 HEAD：`69ec8db`（round-3 收口）；调研提交 `1c2fd34`（`[round-4] research: 音频/对白/口型方向调研`），只改 `research/`。
- 改动文件：`research/search-log.md`（+19 次检索/42 条来源/8 个抓取/7 组实测）、`research/ledger.md`（新增 L37–L47）、`research/ARCH.md`（复核第 2/3 节行号 + 新增第 8 节）、`research/proposals/音频先行与逐句配音.md`（新增）、`research/proposals/字幕与混音链路.md`（新增）、`research/STATE.md`。
- 检索：19 次（英 9 / 中 10）；论文 6 篇、官方仓库/文档 9 个、社区/教程 4 个。
- ledger 结论：采纳 4（L37/L38/L45/L46）、试验 3（L39/L40/L42，另 L45 硬字幕分支）、观望 3（L41/L44/L47）、放弃 1（L43）。
- proposal：2 份，均含 MVP 边界、数据结构、接口、验证方式、实现角色；**未写任何业务代码**。
- 本机实测脚本与素材在 `/tmp/audio-smoke/`（`narr.wav`、`bgm.wav`、`zh.srt`、`burned.mp4`、`soft.mov` 等），**不入库**。
- 未改 `main`；未删除既有文件；未提交密钥/模型/大体积素材；无新增依赖。
- 共享盘：`repo.bundle`（`--all`）与 `research/` 已回写；校验文件存在与大小。

### 9.5 第 4 轮实现（round-4，服务端音频链路，父 `a73bd38`）

- 起点 HEAD：`a73bd38`（round-4 调研收口）；本提交只改代码/测试/research 状态。
- 改动文件：`media_cli.py`（+`AudioInfo`/`probe_audio`）、`media_workspace.py`（+`audio_dir`/`subtitles_dir`/`audio_dest`/`resolve_audio_file`/`resolve_audio_source`/`subtitle_dest`/`resolve_subtitle_file`）、`server.py`（+`mix_gate`、时间码/SRT/ASS 生成、`_prod_tts`/`_prod_subtitle`/`_prod_mix`、5 个路由）、`tests/py/test_audio_pipeline.py`（新增 21 例）、两份 proposal 第 10 节、本文件。
- 测试：Python 67 例 / 65 通过 / 2 基线失败；新增 21 例全通过；JS 54/54（未改前端）。
- 真实冒烟：`/tmp/audio-smoke/smoke.py` 以 aiohttp TestServer 起真实 `CanvasHost` + `MediaCLI`，6 秒成片经 TTS external → SRT → mix，输出 6.000000 s / aac 48k 双声道 / `mov_text` 字幕流；脚本与素材**不入库**。
- 未做：前端配音表与字幕台、edge/piper、硬字幕、`tts_gate`、`alimiter`、Windows 实机验证。
- 回退：删除 5 个路由分支与对应 workspace/CLI 方法即可；旧 `/prod/render`、`/prod/frame` 与前端不受影响，`outputs/audio|subtitles` 为纯新增目录。

### 9.6 第 5 轮调研（round-5，本提交）

- 起点 HEAD：`66eb815`（round-4 服务端音频链路）；本提交只改 `research/`，**未改 `main`、未 push**。
- 改动文件：`research/search-log.md`（+18 次检索/42 条来源/9 个抓取）、`research/ledger.md`（新增 L48–L61，头部轮次说明）、`research/ARCH.md`（复核第 1/2/3/4/7/8 节行号 + 新增第 9 节）、`research/proposals/镜头版本与逐段重渲.md`（新增）、`research/proposals/时间线视图与场景浏览器.md`（新增）、`research/proposals/字幕配音编辑台.md`（新增）、`research/proposals/工程文件与时间线导出.md`（新增）、`research/STATE.md`。
- 检索：18 次（英 9 / 中 9）；一手规范/文档 12 个、论文 1 篇（CoAgent arXiv:2512.22536）、行业实践与教程 6 个、产品文档 2 个。
- ledger 结论：采纳 7（L48/L51/L52/L53/L54/L56/L60）、试验 4（L49/L55/L57/L58）、观望 2（L50/L59）、放弃 1（L61）。
- proposal：4 份，均含 MVP 边界、改动点（真实文件/函数）、数据结构、验证方式、实现角色、风险与回退；**未写任何业务代码**。
- 测试：JS 54/54；Python 67 例 / 65 通过 / 2 基线失败（与 round-3/4 完全一致）。`.venv-test/` 为临时环境，**不入库**。
- 未验证：外部 NLE 导入（无 Resolve/FCP/Premiere）、Windows `file:///C:/` 路径编码、AI 片段无源时码的 EDL 行为、FCPXML 1.10/1.11 字段差异。
- 并行任务：本轮另有一个「音频前端实现」任务在进行，其代码与本文件的调研结论互不影响；实现状态由协调方合并后补写，本文件不代记。

### 9.7 第 5 轮实现（round-5，音频前端，`2f919a7`）

- 起点 HEAD：`66eb815`；只改前端与测试，未改 Python、未改 `/prod/render` 契约。
- 改动文件：`js/voice.js`（新增 219 行）、`js/app.js`（+324/−1）、`js/director.js`（+1/−1）、`style.css`（+136）、`tests/js/voice.test.mjs`（新增 209 行）。
- 测试：JS 62/62（协调侧复跑一致）；headless Chrome mock E2E 通过；Python 未改，未在协调侧复跑。
- 未做：edge/piper、硬字幕、`loudnorm` 暴露、真实 ffmpeg 混音、Windows 实机。

### 9.8 第 5 轮收口（本提交）

- 收口提交：`[round-5] research: 收口第 5 轮状态`（父 `6a4df76` 合并提交）。
- 合并：`f1ec445`（调研）与 `2f919a7`（前端）均以 `66eb815` 为父，`--no-ff` 合并为 `6a4df76`；无冲突。
- 更新：STATE 头部/恢复/方向池/实现与验证/下轮/待决策/proposal 状态；两份音频 proposal 补前端实现记录；ARCH 第 9 节加行号漂移提示。
- 共享盘：`repo.bundle`（`--all`）与 `research/` 回写并校验；未提交素材/密钥/大文件。

### 9.9 第 6 轮调研（`bac01ad`）

- 起点 HEAD `2391afe`；只改 `research/`：search-log（+19 次/30 来源/4 抓取）、ledger（+L62–L73）、ARCH（头部 + 第 10 节）、4 份 proposal、STATE 第 10 节。
- 检索 19 次（英 10 / 中 9）；6 组实测脚本与素材在 `/tmp/cost-r6/`，**不入库**。
- 未改业务源码/测试/依赖；`main` 未动；未提交素材/密钥/大文件。

### 9.10 第 6 轮实现（take 栈前端，`fc0523f`）

- 起点 HEAD `2391afe`；改动 `js/takes.js`（新增 125 行）、`js/app.js`（+62/−7）、`js/director.js`（+2）、`style.css`（+23）、`tests/js/takes.test.mjs`（新增 212 行）、一份 proposal 实现记录；合计 +436/−7。
- JS **76/76**；headless Chrome E2E 通过；未改 Python；`/prod/render` 与 `clipList` 契约不变。
- 回退：删除 `js/takes.js` 与测试，`pollNode` 恢复直接写 `path/url`，`renderCut`/`previewClip` 回 `clipList`；画布残留字段等价旧画布兜底。

### 9.11 第 6 轮收口（本提交）

- 合并提交 `4b20c9f`（三父 `2391afe`/`bac01ad`/`fc0523f`），无冲突；协调侧合并后复跑 JS 76/76。
- 本提交只改 `research/`：STATE 头部/0.3/方向池/2.10–2.11/3.8–3.9/4.4/5/6/7/9.9–9.11；修正第 10.8 节调研提交号（`97a136f`→`bac01ad`）；ARCH 头部补行号漂移提示。
- 共享盘：`repo.bundle`（`--all`）与 `research/` 回写并校验；`main` 仍 `276168b`，未 push。

## 10. 第 6 轮调研（round-6，本提交）

> 本节只记录本轮调研事实；头部全局状态由协调方收口，本文不改写。

### 10.1 恢复

- `git clone /trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/repo.bundle /workspace/TelaCanvas`：克隆后直接位于 `explore/long-video`，HEAD `2391afe`（`[round-5] research: 收口第 5 轮状态`），`origin/main` 仍为 `276168b`。
- 把共享盘 `research/` 覆盖进仓库后 `git status` 干净，快照与提交一致；本轮**未建 worktree**（只改 `research/`），`main` 未动、未 push。

### 10.2 调研范围与检索

- 方向池 #8「成本与资源预算」首次覆盖；只做调研与 proposal，**未改任何业务源码/测试/依赖**。
- `research/search-log.md` 新增 **19 次检索（英 10 / 中 9）**、30 条来源、4 条抓取记录（3 成功 1 失败：Netflix per-title Medium 连接被关闭）、**6 组本机实测 A–F**。
- 覆盖：FFmpeg H.264 官方 CRF/preset 文档、IETF bpp 草案、Covell 码率对数模型、per-title/NILO 论文、GreedyDual-Size 原文、AE/Premiere 缓存配额官方文档、K8s 磁盘驱逐阈值、Premiere/DaVinci 代理工作流、NVENC 官方文档与 GPU 编码论文、SeedVR2 论文 + 官方仓库 + 官方 ComfyUI 节点、AWS/Azure 重试预算与断路器、AAC priming 与 `-c copy` 接缝、火山引擎/媒体价格与本地推理门槛。

### 10.3 ledger 与 ARCH

- `research/ledger.md` 新增 **L62–L73 共 12 条**：采纳 9（L62 bpp 预算模型、L63 preset 曲线、L64 汇编下限、L66 GDSF、L67 缓存配额、L68 磁盘水位、L69 预览代理、L72 重试预算、L73 take/缓存容量模型）、试验 1（L65 per-title 分档）、观望 2（L70 NVENC/QSV、L71 SeedVR2 超分）；全部按 HEAD `2391afe` 引用真实文件与行号。
- `research/ARCH.md` 新增第 10 节「成本与资源预算专章」：现有闸门盘点表（`ai_gate`/`mix_gate`/`_ensure_disk`/`_batch_size`/manifest/签名/`client_max_size`/回收区/超分经验估算/take/重试）、实测成本常数、10 分钟对照表、10 项缺口、10 项扩展点与建议契约；头部基线改为 `2391afe`。

### 10.4 proposal

- 新增 4 份：`proposals/成本预算与预检估算.md`（L62+L63+L64+L65）、`proposals/段缓存与缓存配额.md`（L66+L67+L73）、`proposals/预览代理与终渲档位.md`（L69+L70 试验分支）、`proposals/磁盘水位与重试预算.md`（L68+L72）。
- 每份含 MVP 边界、文件/函数级改动点、接口/数据结构、验证方式、实现角色、风险与回退；均**不新增依赖、不改 `/prod/render` 响应**。

### 10.5 关键实测（本机 5 vCPU / 9 GB / 无 GPU，ffmpeg 7.1.5）

- 码率：1080p24 veryfast 的 AI 风格素材 crf16/18/23/28 = **0.057/0.042/0.019/0.010 bpp**；720p/480p 与 1080p 同量级（bpp 近似与分辨率无关）；高噪点素材 crf16 = **1.47 bpp（72.9 Mbps）**，是 AI 风格的 **23×**。
- 耗时：1080p veryfast **0.196 s/s**（ultrafast 0.58×、medium 1.89×、slow 2.42×）；720p 0.13、480p 0.09、2160p 0.72。
- 真实渲染：12 段 24 s → **7.17 s / 3.21 MB**；40 段 80 s（3 批 + 汇编）→ **37.49 s / 10.42 MB / 峰值 1.89 GB**；中间片 80 s = **28.5 MB**。
- 汇编：重编码 **12.78 s**（0.16 s/s）vs `-c copy` **0.33 s**（音频 +21 ms、体积停在中片 2.8×）——**段缓存省不掉汇编，10 分钟片的下限约 1.6 min**。
- 代理：480p crf28 = **0.91 s/0.19 MB 每 10 s**（10 分钟 ≈ 11.5 MB / 55 s）。
- 硬件编码：`h264_nvenc`/`h264_qsv` 均因无设备报 `Invalid argument`，**收益不可测**。

### 10.6 测试与隔离

- `node --test tests/js/*.test.mjs`：**62/62 通过**（Node v22.23.4，本轮未改前端）。
- `/tmp/venv-r6` 安装 requirements 后 `python -m unittest discover -s tests/py`：**67 例 / 65 通过 / 2 失败**（`test_media_workspace` 的 Windows junction 语义、`test_canvas_host` 的 mie-template 签名漂移），与基线完全一致，无新增失败。
- 素材与脚本全部在 `/tmp/cost-r6/`（母版、40 个 2 s 片段、`expA.sh`、`expB.py`、`measure.py`），**不入库**；未新增依赖到 requirements。

### 10.7 局限（本轮未验证）

- Windows 实机的 NVENC/QSV 可用性与画质；目标机显卡型号未知。
- SeedVR2 在消费级显卡上的秒/帧与显存（社区 2.2–3.2 s/帧为二手，且官方明说对 720p AIGC 素材会过锐）；按 2.2 s/帧 × 24 fps × 600 s 外推的「约 8.8 小时」**不是承诺**。
- 真实 Studio 片段的码率分布（本机用 `testsrc2` 两档内容近似）；`BPP_TABLE` 需实机采样校准。
- take 栈/段缓存的真实磁盘增长与命中率（本轮只按实测码率外推）。
- AV1（SVT-AV1 2.3.0）在本沙箱初始化后退出，未取到数据。

### 10.8 并行任务

- 本轮另有一个「镜头版本（take）栈前端 MVP（L52）」实现任务，起点同为 `2391afe`，提交 `fc0523f`（`[round-6] 镜头版本: 节点 take 栈与剪辑台版本切换`），bundle 在共享盘 `round6-impl.bundle`。
- 本调研任务的提交 `bac01ad` **不含**该实现；两者文件无交集（本任务只改 `research/`），由协调方合并。`proposals/段缓存与缓存配额.md` 的 take 配额可直接接该实现的 `js/takes.js`。

## 11. 第 7 轮调研（评估与审片，round-7）

> 本节只记录本轮调研事实；头部全局状态与既有章节由协调方收口，本文不改写。

### 11.1 恢复

- `git clone /trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/repo.bundle /workspace/TelaCanvas`：克隆后直接位于 `explore/long-video`，HEAD `e810764`（`[round-6] research: 收口第 6 轮状态`），`origin/main` = `276168b`；`git status` 干净。
- 新建分支 `round7/research-eval` 工作；**未建 worktree**，`main` 未动、未 push。
- 基线复核：`node --test tests/js/*.test.mjs` **76/76 通过**；`python -m unittest discover -s tests/py` **67 例 / 65 通过 / 2 失败**（`test_media_workspace` 的 junction 语义、`test_canvas_host` 的 mie-template 签名漂移），与 round-6 基线一致。

### 11.2 检索与来源

- **17 次检索（英 12 / 中 5）**，来源记录 **39 条**（编号 #268–#306），一手页面抓取 3 次（2 成功、1 不完整），本机实测 **6 组（A–F）**。
- 来源分布：论文 11 篇（VBench、VBench++、VideoScore、UVE、Q-Align、Q-Eval-100K、G-Eval、FRABench、WCS、NR-VQA 综述、SyncNet 相关）；官方文档/规范 8 个（FFmpeg filters、Netflix 交付规范 ×2、EBU QC 条目库 ×2、ITU-R BT.1702 ×2、PySceneDetect ×2）；官方仓库 1 个（VBench）；行业实践/社区 15 条（中文为主：院线技审、省级广电评分表、央视赛事质控、短剧质检、ComfyUI 质检流水线等）。
- 中文来源 5 次检索覆盖：VBench 中文解读、影视技审流程、无参考质量评价综述、AI 短剧智能审片、冻帧/黑场检测；英文覆盖：基准体系、MLLM 打分、MLLM 评分协议、ffmpeg 官方滤镜、平台交付规范、口型指标、LLM-as-judge、场景检测、光敏安全、场记/circle take、EBU 响度。

### 11.3 ledger 与 ARCH

- `research/ledger.md` 新增 **L74–L89 共 16 条**，结论分布：**采纳 9**（L76 离散等级评分协议、L78 ffmpeg 缺陷三件套、L79 dHash+MAD 重复检测、L80 接缝音画对账、L81 音画同步时长差、L83 VLM 评分卡、L84 叙事 rubric、L85 circle take 选择、L86 QC 清单与报告）、**试验 1**（L88 集级门禁）、**观望 4**（L74 VBench、L75 VideoScore、L82 SyncNet、L87 光敏安全）、**放弃 2**（L77 BRISQUE/NIQE、L89 FVD/FVMD）。
- L19（代理指标）、L36（接缝自检）、L58（审片触发重生成）只作前置引用，未重复立条；本轮新增的是它们没覆盖的**结构化评分、技术缺陷、音画同步、叙事/整片评审、take 选择与 QC 报告**。
- `research/ARCH.md` 新增第 11 节「评估与审片专章」：13 行现有能力盘点（全部按 `e810764` 核对行号）、10 项 10 分钟缺口、8 个扩展点、`POST /prod/check` 建议契约、4 条复核流程建议。
- 关键盘点修正：`reviewInstruction` 目前只回 `{status, reason}`（`js/director.js` L509-L531）；单节点 `reviewOne` 把**自由文本**写进 `take.verdict`（`js/app.js` L3825-L3826），与批量路径的 `status` 词汇不一致；`manifest` 在渲染成功后即被 `rmtree` 删除（`render_planner.py` L215），接缝对账缺少「预期切点表」。

### 11.4 proposal

- 新增 3 份：`proposals/审片评分卡与复核台.md`（L76+L83+L84+L85）、`proposals/成片缺陷自检与接缝对账.md`（L78+L79+L80+L81）、`proposals/QC 清单与交付审片报告.md`（L86）。
- 每份含 MVP 边界、文件/函数级改动点、接口与数据结构、验证方式（含本机实测数字）、实现角色、风险与回退；均**不新增依赖、不改 `/prod/render` 契约、不改 `clipList` 形状**。
- 「零依赖审片闭环」由第 2 份承载：`/prod/check`（只读、锁外）+ ffmpeg 原生滤镜 + dHash/MAD 代理指标 + 复用 take/verdict 与 manifest 的帧数对账；第 1 份负责「评分卡 + 复核队列 + 报告」的前端闭环。

### 11.5 关键结论

1. **长篇审片的正确顺序是「先便宜后昂贵」**：技术缺陷（黑/冻/静音/帧数/响度）在 10 分钟 640×360 上合计约 **15 s**，而逐镜 VLM 审片是 120 次模型调用，两者差两个数量级；先用前者筛掉坏 take，再对幸存者跑 rubric，才可能把人工面从 120 镜压到个位数。**（本机实测 + 推断）**
2. **ffmpeg 原生滤镜已经能覆盖一半的「审片」**：`blackdetect`/`freezedetect`/`silencedetect`/`ebur128`/`-count_frames` 零新依赖、结果可复核；实测能精确命中 0.5 s 黑场与 1.5 s 冻帧。**（本机实测）**
3. **但「纯黑」会同时被判成「冻帧」**：11 s 合成片里黑场段 3.041–3.541 同时出现在 `freezedetect` 结果中，规则必须做黑场抑制；`blackdetect` 默认 `d=2.0` 会直接漏掉短视频里的短黑场，必须显式调小。**（本机实测）**
4. **scene 分数与感知哈希都不能「拿默认参数就用」**：scene 阈值 0.25/0.1 在合成片上只报 2 个切点、0.05 才多报一个 0.05 分的弱切点，正常→冻帧的切点完全检不到；8×8 dHash 在 160px 上对非黑帧**全 0**，必须 16×16 且输入 ≥320px，并用灰度 MAD 兜底。**（本机实测）**
5. **指标侧的重方法在宿主内没有位置**：VBench 官方安装要 torch+detectron2，VideoScore/Q-Align/SyncNet 要 8B 级或专用权重，BRISQUE/NIQE 要 NSS 特征栈，FVD 更是**集合级**指标（WCS 综述明确指出不能评单条视频）——它们只能外置到 Studio/ComfyUI/GPU 服务，宿主内应停在「rubric 词表 + ffmpeg/Pillow 代理量」。**（文献 + 本机依赖核对）**
6. **评分卡的关键不是「加一个分」，而是把结论变成可计算的数据**：现在 `verdict` 一处是 `status`、一处是整段自由文本，既不能排序也不能汇总；统一成「三档结论 + 5–6 维离散等级 + 缺陷码 + 必填证据」后，take 选择、集级离群检测、报告导出与返工映射才成立。**（代码核对 + 推断）**

### 11.6 局限与未验证

- **全部实测都在合成素材上**（`testsrc2` + 正弦音），没有 AI 生成的人脸、快速运镜、溶解转场；误报率未知，`testsrc2` 的纹理与真实 AIGC 差异很大。
- **耗时只代表 640×360**：10 分钟 1080p 的滤镜耗时、抽帧体积（29 MB → 更大）与 `-count_frames`（8.9 s → 更慢）未测。
- **未跑任何重模型指标**：VBench/VideoScore/Q-Align/SyncNet/ArcFace 均未安装、未下载权重，结论只基于论文与官方安装说明，属「依赖门槛」判断而非效果比较。
- **未找到**面向「≥10 分钟单条 AI 长片」的端到端评估论文或行业标准；现有基准都是模型级/集合级，院线技审只有定性口径。
- **集级门禁阈值（±1.5）**来自产品页自述，分制/统计量未知，**不能照抄**；本机也没有真实评分分布可标定。
- **光敏安全（BT.1702）未实现**：逐帧 `signalstats` 落盘实测 22.5 s + 12.2 MB，2 fps 抽帧又抓不到 >3 Hz 闪烁，MVP 只在报告里显式声明「未做」。
- **Windows 实机未验证**：`blackdetect`/`freezedetect`/`ebur128` 只在 Linux ffmpeg 7.1.5 跑过；中文路径与 Windows 构建的滤镜可用性未知。
- **未改任何业务源码/测试/依赖**；素材与脚本在 `/tmp/r7/`，**不入库**；`main` 未动、未 push。
## 12. 第 7 轮实现（成本预算预检，round-7）

> 本节只记录本轮实现事实；头部全局状态由协调方收口，本文不改写。

### 12.1 恢复与分支

- `git clone /trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/repo.bundle /workspace/TelaCanvas`：HEAD `e810764`（`[round-6] research: 收口第 6 轮状态`），克隆后位于 `explore/long-video`，`git status` 干净。
- 新建分支 `round7/impl-budget` 工作；`main`/`explore/long-video` 未改，未 push。

### 12.2 改动文件

- `render_planner.py`（+406/−17）：新增预算常数 `BUDGET_MODEL_VERSION` / `BPP_TABLE` / `BPP_RESOLUTION_FACTOR` / `TIME_PER_SECOND` / `PRESET_FACTOR` / `PRESET_SIZE_FACTOR` / `PROBE_SECONDS_PER_CLIP` / `PLAN_SECONDS_BASE` / `INTERMEDIATE_CRF_TIME_FACTOR` / `ASSEMBLE_REENCODE_PER_SECOND` / `ASSEMBLE_COPY_PER_SECOND` / `CONTENT_CLASS_FACTOR` / `CONTENT_BPP_SPLIT` / `DISK_HEADROOM`；纯函数 `estimate_cost` / `measure_content_bpp` / `source_bytes_of`；方法 `estimate_budget` / `_measure_clips` / `_probe_cache` / `_required_disk_bytes`；`_ensure_disk` 改字节化；`render`/`_render_single`/`_render_batches`/`_target_size` 接收 per-render probe 缓存。
- `server.py`（+4）：`/prod` 内新增只读 `POST /prod/budget`（在 `ai_gate` 之前，不占创作锁）。`/prod/render` 与 `/prod/capabilities` 未改。
- `tests/py/test_budget.py`（新增 388 行，17 例）；`tests/py/test_setup_and_render.py`（磁盘闸门用例按字节语义重写，+10/−3）。
- `research/proposals/成本预算与预检估算.md`（状态行 + 第 8 节实现记录）、本文件。
- 删除失效常量 `BYTES_PER_SECOND_ESTIMATE`（旧「段数 × 8 s × 1 MB/s × 2.5」公式专用）。未改前端、未新增依赖、未动 `media_cli.py`/`media_workspace.py`。

### 12.3 接口契约

- `POST /prod/budget`，请求 `{"clips": [{"path","start?","end?"}], "crf"?: 23, "preset"?: "veryfast", "size"?: [w,h]}`。
- 200 响应：`{model_version, clips, duration, batches, batched, content_class, content_bpp, source_bytes, final_bytes, intermediate_bytes, seconds, disk_free_bytes, degraded}`；`seconds` 含编码 + 汇编 + 预检（ffprobe）三段。
- 空 clips / 非法 size / 未知 preset / CRF 越界 → 400 `{"detail": "..."}`；文件缺失或 probe 失败 → 200 且 `degraded: true`（1080p 兜底）。
- `/prod/capabilities` 仍为 `{"story_refs": true, "busy": <bool>}`；`/prod/render` 请求/响应逐字段不变。

### 12.4 测试

- `python -m unittest discover -s tests/py`：**84 例 / 82 通过 / 2 基线失败**（`test_media_workspace` 的 Windows junction、`test_canvas_host` 的 mie-template `Workbench(config)` 签名漂移，与 round-6 完全一致）。新增 `test_budget.py` 17 例全通过；`test_setup_and_render.py` 17 例全通过。
- 覆盖点：分辨率体积比（720p/480p/2160p 对 1080p = 0.45/0.25/3.5，±20%）、CRF 每 +6 减半（±25%，5 组）、preset 只换时间、`batched` 批数=3 且时间 ≥ 汇编下限、内容三档、源字节按文件去重、11 类非法输入、纯函数不触盘（不存在的路径也能出数）、字节化闸门（2 GB 稀疏源片必需 2.2 GB + 1 GB 保底）、闸门与 build_render_plan 共用 probe（6 段同源只 probe 1 次）、路由 200/400/降级、capabilities 既有契约。

### 12.5 真实 ffmpeg 冒烟（`/tmp/cost-r7`，不入库）

- 素材：1080p24 testsrc2 + gblur（两档内容，源 bpp 0.0201 / 0.0168），40×2 s 与 12×2 s；脚本 `smoke_budget.py` 用真实 `MediaCLI` + `RenderPlanner.render` 计时。
- 12×2 s 单批（AI 档）：预测 2.84 MB / 7.04 s，实测 2.64 MB / 6.79 s → 字节 **+7.6%**、耗时 **+3.7%**。
- 12×2 s 单批（更平内容）：预测 2.84 MB / 7.04 s，实测 2.27 MB / 6.77 s → 字节 +25.1%、耗时 +4.0%。
- 40×2 s 三批+汇编：预测 9.46 MB（中间 21.2 MB）/ 37.15 s，实测 7.51 MB（中间 14.8 MB）/ 36.26 s → 终片 +25.9%、中间片 +43.4%、耗时 **+2.5%**。
- 分相实测：filter_complex 渲染本身 0.194 s/s（与单文件编码 0.196 一致），额外开销主要来自 **ffprobe 171 ms/段**；`-c copy` 汇编 0.004 s/s 与重编码 0.16 s/s 常量沿用 round-6。
- 结论：耗时误差 ≤4%；字节误差在 AI 档内容（源 bpp≈0.019）≤8%，内容更平时高估约 25%（先验偏保守，不会低估磁盘）。

### 12.6 未做与回退

- 未做：前端预检卡片与「空间不足」按钮文案、VMAF/两遍编码、`-c copy` 直拼档、Windows 实机常数校准（`model_version` 仍为 1）。
- 风险：高噪点素材（bpp 1.47）受 6× 上限保护仍低估约 13×；`PROBE_SECONDS_PER_CLIP=0.17` 是本机 ffprobe 数字，Windows 上会高估预检耗时；10000 段上限下 preflight 未优化。
- 回退：删除 `estimate_*` / `measure_content_bpp` / `source_bytes_of` / `estimate_budget` 与 `/prod/budget` 分支，`_ensure_disk` 恢复「段数 × 8 s × 1 MB/s × 2.5」，删除 `tests/py/test_budget.py` 并把磁盘闸门用例还原；无数据迁移、无契约破坏（`/prod/render` 未动）。

## 13. 第 7 轮收口

- 合并：调研 `cf589d8` 与实现 `148a3d4` 同父 `e810764`；`bfa18b6` 合并调研，`a302680` 合并实现（STATE 冲突因双方末尾追加，按「第 11 节在前、第 12 节在后」保留两节），无其他冲突。
- 协调侧验证：JS **76/76**；Python **84 例 / 82 通过 / 2 基线失败**；`test_budget` 17/17。真实冒烟：workspace 内 2 s 片段估算 `degraded=false`、`source_bytes=180981`、`final_bytes=33620`；空 clips 明确报错。
- 契约：`POST /prod/budget` 只读且在 `ai_gate` 之前；`/prod/render`、`/prod/capabilities` 未改；未新增依赖、未改前端。
- 已知限制：`disk_free_bytes` 在 `outputs/edits` 不存在（新装）时为 `null`，下轮前端与 `_get_free_bytes` 一起兜底；高噪点素材受 6× 上限仍低估约 13×；`model_version=1` 未按 Windows 校准。
- 共享盘：`repo.bundle`（`--all`）与 `research/` 已回写；`main` 仍 `276168b`，未 push。

## 14. 第 8 轮调研（传统影视方法论，round-8）

> 本节只记录本轮调研事实；头部全局状态、方向池表、下轮与待决策由协调方收口，本文不改写。

### 14.1 恢复与分支

- `git clone /trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/repo.bundle /workspace/TelaCanvas`：克隆后直接位于 `explore/long-video`，HEAD `7ed97e2`（`[round-7] research: 收口第 7 轮状态`），`origin/main` = `276168b`。
- 把共享盘 `research/` 覆盖进仓库后 `git status` 干净（快照与提交一致）。新建分支 `round8/research-filmcraft` 工作；**未建 worktree**，`main` 未动、未 push。
- 基线复核：`node --test tests/js/*.test.mjs` **76/76 通过**。Python 侧**未能复跑**：本轮沙箱缺 `aiohttp`/`psutil`/`Pillow`，`pip install` 被 PEP 668 拒绝；沿用 round-7 基线（84 例 / 82 通过 / 2 项已知失败）。

### 14.2 检索统计

- **19 次检索（英 11 / 中 8）**，来源记录 **62 条（#307–#368）**，一手页面抓取 3 次（全部成功：OSU 教材、Yale 课程页、WH/T 105-2024 官方平台与央广网交叉验证），本机实测 **3 组（A–C）**。
- 来源分布：教材/开放课程 9 条（Oklahoma 州立 OER ×2、Yale Film Analysis、CSUN 讲义、SJSU 讲义、Into Film ×2、Pearson BTEC 考纲、InformIT 教材样章）；语言/剪辑论文 4 条（Attentional Theory ×2 镜像、SGNet、LWSRNet）；官方文档/标准 5 条（Adobe Premiere J/L cut、Apple FCP、Adobe Animatics、Autodesk Previs、WH/T 105-2024）；产业手册/机构 6 条（BFI 声音设计手册、CGW、Production Designers Collective、北电 Previs、上交 ICCI、北大邱章红）；GitHub/格式 2 条（Fountain 官方站、Go 解析器包文档）；中文高校教学 7 条（川师大、石油大学、马鞍山师专、国家智慧教育平台、武大、影视工业网、汉典）。
- 英文检索覆盖：轴线/视线、景别与覆盖、30° 规则与跳切、色彩脚本、animatic/previs、场记与场记板、声音分层与 J/L cut、Fountain 格式、自动镜头分类。中文覆盖：景别、轴线与越轴、场面调度、色彩脚本、动态分镜与 WH/T 标准、场记、ASL 与节奏曲线。

### 14.3 ledger 新增与结论分布

- `research/ledger.md` 新增 **L90–L102 共 13 条**，每条都附「与既有条目的区别」。
- 结论分布：**采纳 6**（L90 景别与覆盖、L91 轴线/视线、L94 场/序列预算、L96 节奏曲线、L97 色彩脚本、L100 场记字段）；**试验 5**（L92 30°/跳切、L93 动作匹配、L98 声音层次、L99 animatic、L102 纵深调度）；**观望 1**（L95 转场语法，因 `/prod/render` 只有 `concat` 硬切且契约冻结）；**放弃 1**（L101 自动景别/运镜识别，需 GPU+权重）。
- 与既有条目的边界：L6 是提示词层的「五维约束 + 自校验」，L16 是 7 条文本规则，L36 是成片接缝检测，L85 是 circle take，L37–L47 是对白链路——本轮新增的是**景别/覆盖、可判定的轴线、场/序列预算、镜头长度分布、全片色彩表、场记字段、非对白声音层、预演**，均不与上述同题。

### 14.4 ARCH 与 proposal

- `research/ARCH.md` 新增**第 12 节「传统影视方法论专章」**：15 行现有能力盘点（全部按 `7ed97e2` 核对行号）、10 项 10 分钟缺口、按五类归口的扩展点（导演提示词 / 分镜格式 / 一致性规则 / 审片 rubric / 前端字段）、4 组建议数据结构、与既有专章的关系。
- 关键盘点结论：**提示词里懂电影，数据结构里不懂电影**——`STORY_SKILL.board` 已写「轴线、视线、运动方向、落点」（`js/director.js` L29-L31），但 `AUDIT_CODES` 的 7 条规则没有一条能判它（`js/consistency.js` L252-L260）；`STORYBOARD_FORMAT` 只有一段英文提示词（L60-L61）；场景卡的「可用机位」列被解析（L132/L151）但无规则消费。
- 新增 2 份 proposal：`proposals/镜头语法与节奏检查.md`（L90/L91/L94/L96/L100）、`proposals/色彩脚本与光影连续性.md`（L97）。两份都**不新增依赖、不改 `/prod/render` 契约、不改 `clipList` 形状**，并给出文件/函数级改动点、数据结构、单测清单、实现角色与回退方案。
- 关键取舍：**不改分镜 Markdown 格式**。若要给每镜加景别元数据，`createShotNodes` 会把它原样写进视频提示词（L442-L455），污染生成；MVP 改用英文关键词推断景别，元数据行留到第二阶段并加 `@@` 前缀剥离。

### 14.5 关键结论

1. **传统方法论在 AI 长片里最先能落地的不是「运镜」，而是「结构」**：覆盖、场/序列、节奏、场记都是文本层可算、零依赖、可单测的；轴线次之（需要场景卡配合）；转场与自动景别识别受渲染契约与算力限制，短期做不了。**（代码核对 + 本机实测）**
2. **ASL 不能当节奏指标，只能当规划常数**：Tsivian 明确指出 ASL 只适合影片间比较、看不到片内起伏（#364）；本轮 8 段实验里 ASL 4.69 s、中位 4.5 s、极差 7.5 s，平均值完全掩盖了 1.5 s 到 9 s 的分布。**（文献 + 本机实测）**
3. **「按 8 镜分批」在 10 分钟片上会与「按场组织」打架**：按 48 秒/场（北大样本，#366）估算，10 分钟约 12.5 场、每场 9–10 镜，刚好超过 `STORYBOARD_SHOT_LIMIT=8`；分批单位应改为「场」，而不是机械数 8 镜。**（文献 + 代码常量）**
4. **帧差不能判连贯性**：match cut 与 jump cut 的切点 MAD 都是 0.57，换景别的才是 22.44；只有质心位移（30 px vs 0 px）能区分。任何「用帧差自动抓跳切」的方案都应放弃，改走文本配对 + 人工首尾帧。**（本机实测）**
5. **转场不是特效问题，是数据结构问题**：`build_render_plan` 只有 `concat=n=N:v=1:a=1`（`render_planner.py` L424），音视频同段同长，J/L cut 在当前 `{id,start,end,path}` 里无从表达；淡入淡出虽能被 4 fps 亮度曲线廉价检出（实验 B），但宿主生成不了。**（代码核对 + 本机实测）**
6. **场记字段是「低成本高复用」的典型**：`take` 已有 `{path,url,at,seed,verdict}`（`js/takes.js` L59-L74），加 `slate/size/side/eyeline/props/note/pickup` 即可支撑按场检索、返工与交付清单，不需要新存储、不动渲染契约。**（代码核对）**

### 14.6 局限与未验证

- **没有 AI 生成样片**：所有「适配性」判断都基于代码结构与教材定义，不是效果对比；模型对「wide/medium/close」「5600K」这类指令的遵从度完全未测。
- **未读到 WH/T 105-2024 正文**：只确认标准号、名称、发布/实施日期与归口单位（#358–#360），「预演分几阶段、每阶段交付什么」的细则未验证。
- **未找到 AI 长片的方法论适配研究**：现有来源全是真人电影/动画的教材与产业实践；「单镜 5 秒、不可重拍」条件下的覆盖/轴线/转场没有现成答案。
- **中文色彩脚本来源薄弱**：只找到转载与商业博客（#352），结论依赖 Pixar 官方课程（#322）与产业报道（#323/#324）。
- **节奏曲线只有规划值**：前端拿不到逐段实测时长（`/prod/budget` 只回聚合 `duration`），`spans` 字段只是建议，未实现。
- **48 秒/场是单部影片统计**（#366），不是规范；AI 片镜头更短，场长分布必然不同。
- **Python 基线未复跑**：本轮沙箱缺 `aiohttp`/`psutil`/`Pillow`，`pip` 被 PEP 668 拒绝；JS 76/76 已复跑。
- **未改任何业务源码/测试/依赖**；实验脚本与素材在 `/tmp/r8/`，**不入库**；`main` 未动、未 push。
## 15. 第 8 轮实现（成片缺陷自检，round-8）

> 本节只记录本轮实现事实；头部全局状态、方向池、下轮与待决策由协调方收口，本文不改写。设计见 `research/proposals/成片缺陷自检与接缝对账.md`（状态已改「已实现」，偏差与实测数字在该文第 9 节）。

### 15.1 改动文件

- `media_cli.py`（+701/−1）：新增 `exec_capture`（与 `exec_tool` 并存，非零返回码不抛）；`scan_defects` / `count_frames` / `stream_durations` / `hash_probe` 与 `_scan_filter` / `_expect_frames`；私有解析器 `_parse_blackdetect` / `_parse_freezedetect` / `_parse_silencedetect` / `_parse_ebur128`；常量 `CHECK_VERSION=check-v1`、`CHECK_NAMES`、四个滤镜串、`BLACK_SUPPRESS_RATIO=0.8`、`SEAM_WINDOW=0.3`、`SYNC_LIMIT_MS=40`、`CHECK_TIMEOUTS`；`VideoInfo` 末尾加 `video_duration`/`audio_duration`（默认 `0.0`），`probe_video` 从同一份 `-show_streams` JSON 填值（不多起进程）。
- `server.py`（+56/−1）：`from media_cli import CHECK_NAMES`；`handle_prod` 内 `/check` 分支位于 `/prod/frame` 之后、`/cpu` 与 `ai_gate` 之前（锁外）；新增 `_prod_check`（path 复用 `resolve_generated_source(exists=True)`、checks 白名单去重、`expect.cuts` 递增与 `expect.fps` 校验）。
- `tests/py/test_check.py`（新增 25 例）；`research/proposals/成片缺陷自检与接缝对账.md`（状态行 + 第 9 节）、本文件。
- 未改前端、`media_workspace.py`、`render_planner.py`、`requirements.txt`；零新依赖。

### 15.2 接口契约

- `POST /prod/check`（只读、锁外、不占 `ai_gate`）：`{"path": "<outputs/... .mp4>", "checks"?: ["black","freeze","silence","loudness","sync","frames","hash"], "expect"?: {"cuts":[递增秒], "fps":24, "duration":11.0}}`。`checks` 缺省 = 七项全开。
- 200 响应：`{path, version:"check-v1", elapsed, probe:{duration,video_duration,audio_duration,width,height,fps,has_audio}, frames, defects:[{code,start,end,severity,detail}], checks:{black:{ok,count,elapsed}, freeze:{ok,count,suppressed,elapsed}, silence:{ok,count,elapsed}, loudness:{ok:null,i,lra,true_peak,target:null,detail,elapsed}, sync:{ok,delta_ms,limit_ms}, frames:{ok,got,want}, hash:{ok:null,sampled,min_mad,min_hash,duplicate_pairs,detail}}, expect:{cuts_checked,cuts_missing,cuts_extra}}`。
- 400：path 不在生成目录 / 非 mp4 / 不存在（沿用 `只支持生成目录内的成品`、`文件不存在或已经移入回收区`）；`expect.cuts` 非递增含 NaN → `预期切点必须递增`；未知 check → `未知检查项：<name>`；`checks` 空/非数组 → `检查项必须为非空数组`；`expect` 非对象 → `expect 必须为 JSON 对象`；`fps` 越界 → `帧率无效`。
- 单项超时/解析失败**不整体 400**：该项 `{"ok": null, "detail": "超时"}`；整体不可解码时 `probe: null` 且 `checks.probe = {"ok": false, "detail": "<stderr 末 300 字>"}`，仍 200。
- 判定口径：黑场 `d=0.1:pic_th=0.98:pix_th=0.10`；冻帧 `n=0.001:d=0.5` 且被黑场覆盖 ≥80% 丢弃并计 `suppressed`；静音 `n=-50dB:d=1.0`（`info`，不 gate）；响度 `ebur128=peak=true`（`ok:null`，仅报告）；同步 40 ms；帧数 `|got-Σround(d×24)| ≥ fps` 才报「少/多 N 段」；`hash` 恒 `ok:null`，与 freeze 结论不一致时 detail 改「待复核」。
- `/prod/render`、`/prod/capabilities`、`/prod/frame` 逐字段未变。

### 15.3 测试

- `python -m unittest discover -s tests/py`：**109 例 / 107 通过 / 2 基线失败**（`test_media_workspace` Windows junction、`test_canvas_host` mie-template `Workbench` 签名漂移，与 round-7 完全一致）。新增 `test_check.py` **25/25**。
- `node --test tests/js/*.test.mjs`：**76/76**（JS 未改，确认无回归）。
- 覆盖点：四个解析器（多段/跨行/`silence_start: 0`/未闭合尾段/`freeze_end` 由 duration 推/ebur128 只取 Summary 段与 `-inf`→null）；黑场抑制（`suppressed:1`、只留 6.542–8.042）；帧数差 24 帧 → `少 1 段`；无 `cuts` 时帧数只报不判；接缝 `cuts_extra`/`cuts_missing` 双向与 `empty_segment`；响度 `ok:null` 不 gate；同步 34 ms 通过 / 120 ms 报缺陷；无音频片三项 `ok:null`；单项超时只坏一项；probe 失败结构化返回；hash 与 freeze 不一致 → 「待复核」；`hash_probe` 临时目录在异常路径也删除（`mock` 断言目录已消失）；路由 200/400 全表、`ai_gate` 被占用时仍 200、`/prod/capabilities` 与 `/prod/render` 契约未变。

### 15.4 真实 ffmpeg 冒烟（`/tmp/r8/`，素材与脚本不入库）

- 片 A（11 s / 640×360 / 24 fps，黑场 3.041–3.541、冻帧 6.541–8.041、静音 3.013–3.521）：`/prod/check` 200，`elapsed 1.86 s`；黑场命中 **3.042–3.542**（0.500 s），冻帧命中 **6.542–8.042**（1.500 s）且 `suppressed:1`；`frames 264/264`；`hash sampled 22 / duplicate_pairs 2`（落在冻帧段，与 freeze 一致）。
- 静音 **未命中**：0.508 s < `silencedetect d=1.0`，`silence count 0`。把静音延长到 3.013–4.521 的片 B 则命中 `3.029–4.523 / 1.493 s`，标 `info`「接缝处静音」，`cuts_extra=[6.5, 8.041]`、`cuts_missing=[]`。这说明 proposal 4.1 示例的 0.5 s 级静音窗与 4.5 的 `d=1.0` 自相矛盾，本轮按 4.5 执行。
- 10 分钟 / 640×360（14400 帧）：全项 **34.3 s**（black 4.75 / freeze 4.37 / silence 4.24 / loudness 4.76 / `-count_frames` 9.2 / 2 fps 抽帧 6.69 s·1200 帧 / probe 0.15），`frames 14400/14400`，无假缺陷，全部 `ok` 或 `null`。

### 15.5 未做 / 风险 / 回退

- 未做：前端审片面板与预期切点纯函数（proposal 3.2 仍待前端）、响应里的阈值回显（4.1 schema 无该字段）、逐帧 `signalstats`、自动返工、manifest 长期存档、`/prod/mix` 后按 mtime 复用 `black`/`freeze`/`frames`。
- 风险：`d=1.0` 漏 0.5 s 级接缝静音（需人类决定是否降到 0.5 或分档）；1080p 10 分钟未采样（640×360 已 34 s，按像素线性估计到分钟级，单项超时已留 30–60× 余量）；Windows 上 `-count_frames`、中文路径、滤镜可用性未验证；`hash` 与 `freeze` 同源失效（纯静帧素材两者一起沉默）；`expect.frames` 被忽略，只认 `cuts`+`duration`。
- 回退：删 `handle_prod` 的 `/check` 分支与 `_prod_check`、删 `media_cli` 的五个方法与四个解析器与相关常量、删 `tests/py/test_check.py`；`VideoInfo` 两个默认字段保留亦无副作用。前端从未调用 `prod("check")`，无数据迁移、无契约破坏。

## 16. 第 8 轮收口

- 合并：调研 `ce764ac` 与实现 `14b47a1` 同父 `7ed97e2`；`a674358` 合并调研，`ed1e1d5` 合并实现（STATE 冲突因双方末尾追加，按「第 14 节在前、第 15 节在后」保留两节），无其他冲突。
- 协调侧验证：JS **76/76**；Python **109 例 / 107 通过 / 2 基线失败**（Windows junction、mie-template `Workbench` 签名漂移，与 round-7 一致）；`test_check` **25/25**。
- 契约：`POST /prod/check` 只读、锁外（`ai_gate` 之前）；`/prod/render`、`/prod/capabilities`、`/prod/frame` 未改；未新增依赖、未改前端。
- 已知限制：`silencedetect d=1.0` 漏 0.5 s 级接缝静音（待决策 #31）；`/prod/check` 的 1080p 10 分钟耗时未采样；Windows 的 `-count_frames`/中文路径未验证。
- 共享盘：`repo.bundle`（`--all`）与 `research/` 已回写；`main` 仍 `276168b`，未 push。
