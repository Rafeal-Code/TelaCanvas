# STATE · 长篇 AI 视频方法调研

- **调研目标**：系统性调研如何构建长篇（**≥10 分钟，暂定，可调整**）、叙事连贯、角色/场景一致的 AI 视频，评估已知方法，并把有价值的方法落到 Tela Canvas 现有架构。
- **status**：round-3 完成「时长扩展与分段渲染」调研与 MVP 落地。16 次检索（英 8/中 8）+ 9 组本机 ffmpeg 实测；ledger 新增 L27–L36（采纳 5 / 试验 4 / 观望 1）；`render_planner.py` 已支持 >32 段分批渲染、清单续跑与批级参数闸门，≤32 段路径保持不变。Python 46 例 44 通过（2 项基线失败）、JS 54/54，Linux 真实 ffmpeg 冒烟通过；Windows 实机待复验。
- **updated_at**：2026-12-15T02:40+08:00
- **基线**：main `276168b`；调研分支 `explore/long-video`，本轮起点 HEAD `cfb8f71`（round-2 收口），本轮代码提交 `746e0fb`（实现状态 `52b0825`）
- **共享盘**：`/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/`
- **本轮方法提交**：`ef4e835`（调研）、`746e0fb`（分段渲染 MVP）、`52b0825`（实现状态）

## 0. 恢复与去重

- 共享盘可用：`repo.bundle`（round-2 收口 `cfb8f71`）与 `research/` 快照，均为本轮起点。
- 按 bundle 克隆后核对：`origin/explore/long-video` = `cfb8f71`（round-2 前端收口），工作区干净；`research/` 与提交内容一致。
- 恢复方式：`git clone <bundle> /workspace/TelaCanvas` → 主仓库切回 `main` → `git worktree add /workspace/explore-longvideo explore/long-video` → 把共享盘 `research/` 覆盖进 worktree。
- 上一轮 STATE 标记 round-2 已完成（角色/场景一致性 5 项落地 + `/prod/frame`），本轮未 skip，按第 5 节首选方向「时长扩展与分段渲染」执行。

## 1. 方向池与覆盖情况

| # | 方向 | 状态 | 说明 |
| --- | --- | --- | --- |
| 1 | 叙事规划（长片结构/分镜/拆解） | **已覆盖（第 1 轮）** | 11 次检索；2 个方法已落地 |
| 2 | **角色与场景一致性** | **已覆盖（第 2 轮调研）+ L12–L16 全部落地** | 13 次检索；5 个方法采纳、4 试验、4 观望、2 放弃；3 份 proposal；已落地 L15 单帧导出接口、L12/L13 角色卡与场景卡、L16 规则检查清单、L14 按镜选图与 L15 接镜模式 |
| 3 | 时长扩展与分段渲染 | **已覆盖（第 3 轮调研 + MVP 落地）** | 16 次检索 + 9 组本机实测；L27–L36（采纳 5 / 试验 4 / 观望 1）；`render_planner.py` 已支持 >32 段分批、清单续跑与参数闸门；Python 46/44、JS 54/54、Linux ffmpeg 冒烟通过。核心结论：32 段是内存闸门不是语法上限 |
| 4 | 音频/对白/口型 | 未覆盖 | 仓库只读音频备注，无 TTS/对白对齐 |
| 5 | 评估与审片 | 部分覆盖 | 有 AI 抽帧审片（`DirectorEngine` L763-L782）；客观指标本轮判为观望 |
| 6 | 引擎能力适配 | 未覆盖 | `shots` 多镜头参数存在但 schema 未知；`video.p.seconds` 未探测 |
| 7 | 交互与可编辑性 | 未覆盖 | 剪辑台仅顺序+入出点；缺幕/场分组、局部重跑、版本对比 |
| 8 | 成本与资源预算 | 未覆盖 | 批量重跑、超分与分段合成的磁盘/显存/耗时模型 |

## 2. 完成事项（历史留档 + 第 3 轮实现）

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

### 3.3 未验证项（累计）

- **Windows 实机（round-3 新增）**：`-f concat -safe 0` 对盘符、中文/空格路径与 UTF-8 清单的行为；杀软/索引器占用时 `rename`；`psutil.virtual_memory().available` 口径；真实 Studio VFR 素材与 `snap_duration` 的配合；两代编码（中间片 crf 16 + 终片）的主观画质未对比。
- **长渲染占锁（round-3 新增）**：`/prod/render` 与 `/prod/ai` 共用 `ai_gate`，10 分钟片渲染期间创作接口不可用；本轮未改，见待决策第 7 项。
- **Windows 实机（round-2 遗留）**：`ffmpeg`/`ffprobe` 的路径与 `-ss` 参数转义、`CREATE_NO_WINDOW` 下的抽帧行为均未在 Windows 上跑过（本环境为 Linux）。端到端里的 `/prod/frame` 是 mock，真实的「尾帧 PNG 经 stage 进 Studio」链路未验证。
- **Studio/Mie 侧**：`fl2va` 双帧的真实接受度、首帧图经 `/tools/stage` 进入 `ref_items` 后的顺序语义、接镜串行的实际耗时，需实机确认（外部服务 17860/17870/8191/8192 不可用）。
- **帧文件清理**：proposal 第 10 节提到「清理未被引用的 `frames/*.png`」，本轮未实现；被替换的旧尾帧节点也会留在画布上。
- **名称/场号匹配**：只做显式名字与场号，角色图必须在备注或文件名里写角色名（单角色卡兜底）；无法验证真实剧本里漏写名字时的体验。
- **一致性效果本身**：锚点、按镜选图与接镜是否真的提升「同一个人」的观感，需要 Windows + Studio 真实生成后人工打分（Linux 无法调用 17860）。
- **AI 审片带锚点**：只在单测里核对了指令内容（`本镜锚点`/`规则检查` 已拼入），未跑真实多模态审片；外部模型不可用。
- **L14/L15 前端剩余项**：无；接镜 UI、`chainMode`、`pickShotRefs`/`refBudget`、`/prod/frame` 调用均已落地。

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

## 5. 下轮方向

1. **音频/对白/口型（首选，方向池 #4）**：长篇目前只有画面与静音轨，缺对白、旁白、口型与字幕对齐；调研 TTS、时长可控合成、逐句对齐与混音链路，评估哪些能在「编排层、零重依赖」内落地（对白时长与字幕同步是硬需求，需优先核实可精确控制时长/ token 级时间戳的方案）。
2. **引擎能力探测（需实机，方向池 #6）**：抓 Studio `/t/api/schema` 与一条含 `shots` 的成功任务，确认多镜头 JSON 字段；确认 `fl2va` 双帧与参考图上限。若人类允许，可把结果回填 `ARCH.md` 与 ledger L24。
3. **评估与审片（方向池 #5）**：把 L19 代理指标做成可选报告；L36 接缝自检可直接复用分段渲染的 `manifest.batches[].duration` 作为预期切点表；人脸指标仍观望。
4. **转场与长镜头（L33/L34）**：xfade 需前后端一起改，隐藏剪辑只需提示词与一条检查规则。
5. **交互与可编辑性（方向池 #7）**：幕/场分组、局部重跑、版本对比；与第 2 轮角色卡/场景卡按场索引的需求相连。

## 6. 待人类决策（已暂停，未自行决定）

1. **Studio `shots` 多镜头 JSON 是否可用**：需要 Windows 实机抓 schema 与样本；若可用，价值高于逐镜拼接，但属引擎契约变更。
2. **是否引入人脸 embedding 指标**（ArcFace/DeepFace/CLIP）：会新增数百 MB 权重与推理栈，与「轻宿主」冲突；也可放到外部 Mie/Studio 节点。
3. **是否允许接镜模式默认开启**：首帧链效果强但锁死镜头运动、且与角色表 multiref 互斥，需产品取舍。
4. **画布是否扩展「幕/场」分组**（第 1 轮遗留）：角色卡/场景卡按场索引会放大这个需求。
5. **付费/云模型范围**：Kling 4.0 Omni Reference、Seedance 2.5 等原生一致性能力涉及素材外发与费用。
6. **实现排期**：round-1/2/3 的采纳项均已完成（时长预算、分层节拍、角色卡/场景卡、按镜选图、尾帧接镜、一致性检查、分段渲染）；剩余为实机验证与后续轮次（音频/对白、引擎能力、评估、转场）。
7. **长渲染是否拆独立 `render_gate`**：当前 `/prod/render` 与 `/prod/ai` 共用 `ai_gate`，10 分钟片在 1080p 下约需 3–4 分钟 CPU，期间创作接口不可用；拆锁属架构改动，需人类决策。
8. **中间片编码策略**：`crf 16` 是经验值，若实测有可见画质损失可切近无损；磁盘占用与耗时的取舍需产品确认。

## 7. 本轮 proposal 与实现状态

| proposal | 覆盖 | 建议实现角色 | 状态 |
| --- | --- | --- | --- |
| `proposals/角色卡与场景卡.md` | L12 + L13 | 前端画布工程师 | **已实现**（`5a02cf3`）：字段、提示词注入、逐镜锚点、UI 折叠区、MD 导出/导入 |
| `proposals/随镜参考与首帧链接镜.md` | L14 + L15 | 前端画布工程师 + 服务端与媒体工程师 | **前端已实现**（`cfb8f71`）：`normalizeCarry`/`pickShotRefs`/`refBudget`、角色/视角下拉、`chainMode` 取帧连线与回退；第 6 节服务端 `cef290e` |
| `proposals/分镜一致性检查清单.md` | L16 | 前端画布工程师 | **已实现**（`e08bd22`）：7 条规则、按钮与折叠列表、定位、拆镜确认、审片指令 |
| `proposals/分段渲染与长片合成.md` | L27 + L28 + L29 + L30 + L31 | 服务端与媒体工程师 | **已实现**（`746e0fb`）：分批清单与续跑、批大小自适应、整帧吸附、参数闸门、终混一次重编码；Linux 冒烟通过，Windows 待复验 |

## 8. 复现命令

```bash
git -C /workspace/TelaCanvas worktree list
cd /workspace/explore-longvideo
node --test tests/js/*.test.mjs
python3 -m venv .venv-test && .venv-test/bin/pip install -r requirements.txt
.venv-test/bin/python -m unittest discover -s tests/py
.venv-test/bin/python server.py   # 浏览器打开 http://127.0.0.1:17888
# 单帧导出契约（需 ffmpeg/ffprobe 在 PATH）
curl -X POST http://127.0.0.1:17888/prod/frame -H 'Content-Type: application/json' \
  -d '{"path":"<Tela>/outputs/videos/<clip>.mp4","at":0.98}'
# 前端端到端（本环境用 Node 内置 WebSocket + Chrome CDP；脚本不入库）
# /tmp/e2e-chain.mjs 会自起静态服务与 headless Chrome，mock /prod/ai 与 /prod/frame
node /tmp/e2e-chain.mjs
# 长片分段渲染（>32 段）：请求不变，内部自动分批；中间片在 outputs/edits/.segments/
curl -X POST http://127.0.0.1:17888/prod/render -H 'Content-Type: application/json' -d @clips.json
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

### 9.3 第 3 轮收口（本提交）

- 收口提交：`[round-3] research: 收口第 3 轮状态`：修正头部 status/updated_at/基线，重写第 0 节恢复记录，补 2.5 实现摘要与 3.2 验证表，更新第 5/6/7 节与复现命令。
- 第 3 轮最终 HEAD 以 `git log` 为准（父 `52b0825`）；`main` 仍为 `276168b`，未改动。
- 第 3 轮改动：`render_planner.py` +379 行、`media_cli.py` +22/−3、`tests/py/test_setup_and_render.py` +220；`server.py`、前端、依赖均未改。
- 共享盘：`repo.bundle` 与 `research/` 已回写并校验一致；未提交模型权重、素材、密钥或大体积文件。
