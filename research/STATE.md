# STATE · 长篇 AI 视频方法调研

- **调研目标**：系统性调研如何构建长篇（**≥10 分钟，暂定，可调整**）、叙事连贯、角色/场景一致的 AI 视频，评估已知方法，并把有价值的方法落到 Tela Canvas 现有架构。
- **status**：round-2 前端 P1（角色卡与场景卡）与 P3（分镜一致性检查清单）已实现并通过单测与 headless 端到端；`随镜参考与首帧链接镜` 的第 6 节服务端已实现，L14 前端筛选、L15 接镜 UI/`chainMode` 仍未实现
- **updated_at**：2026-12-15T02:40+08:00
- **基线**：main `276168b`；调研分支 `explore/long-video`，本轮起点 HEAD `86d59fd`（round-2 服务端实现 + 留档）
- **共享盘**：`/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/`
- **本轮方法提交**：`[round-2] 角色卡与场景卡: 创作节点资产与逐镜锚点提示`（`5a02cf3`）、`[round-2] 分镜一致性检查清单: 零依赖规则检查与定位`（`e08bd22`）

## 0. 恢复与去重

- 共享盘可用：`repo.bundle`（`86d59fd`）与 `research/` 快照，均为 02:0x。
- 按 bundle 克隆后核对：`origin/explore/long-video` = `86d59fd`（round-2 服务端实现 + 留档），与快照一致；工作区干净。
- 恢复方式：`git clone <bundle> /workspace/TelaCanvas` → 主仓库切回 `main` → `git worktree add /workspace/explore-longvideo explore/long-video` → 把共享盘 `research/` 复制进 worktree（与已提交内容一致，无差异）。
- 上一轮状态为「round-2 服务端已实现」，本轮只做两份前端 proposal（`角色卡与场景卡`、`分镜一致性检查清单`），未 skip 任何步骤。

## 1. 方向池与覆盖情况

| # | 方向 | 状态 | 说明 |
| --- | --- | --- | --- |
| 1 | 叙事规划（长片结构/分镜/拆解） | **已覆盖（第 1 轮）** | 11 次检索；2 个方法已落地 |
| 2 | **角色与场景一致性** | **已覆盖（第 2 轮调研）+ 服务端已实现 + 前端 P1/P3 已实现** | 13 次检索；5 个方法采纳、4 试验、4 观望、2 放弃；3 份 proposal；已落地 L15 单帧导出接口、L12/L13 角色卡与场景卡、L16 规则检查清单；剩 L14 筛选与接镜 UI |
| 3 | 时长扩展与分段渲染 | 未覆盖 | `render_planner.py` 仍单次 ≤32 段（`build_render_plan` L64-L66、`render` L142-L144） |
| 4 | 音频/对白/口型 | 未覆盖 | 仓库只读音频备注，无 TTS/对白对齐 |
| 5 | 评估与审片 | 部分覆盖 | 有 AI 抽帧审片（`DirectorEngine` L763-L782）；客观指标本轮判为观望 |
| 6 | 引擎能力适配 | 未覆盖 | `shots` 多镜头参数存在但 schema 未知；`video.p.seconds` 未探测 |
| 7 | 交互与可编辑性 | 未覆盖 | 剪辑台仅顺序+入出点；缺幕/场分组、局部重跑、版本对比 |
| 8 | 成本与资源预算 | 未覆盖 | 批量重跑、超分与分段合成的磁盘/显存/耗时模型 |

## 2. 本轮完成事项（服务端留档 + 前端实现）

1. `MediaCLI.export_frame(path, at, dst)`：`ffprobe` 取 `duration`，把 `at` 夹紧到 `[0, duration-0.05]`，用 `ffmpeg -frames:v 1 -f image2` 写 PNG，父目录自动创建；非有限 `at` 与「ffmpeg 退出但没写文件」都给出明确错误（`media_cli.py` L138-L170）。
2. `MediaWorkspace.frames_dir = outputs_dir / "frames"`，落盘时按需创建；新增 `frame_dest()`（内容哈希命名 + 显式名校验）与 `resolve_frame_file()`（GET 白名单 + 落地目录校验），`_media_allowed_roots()`/`stage_media()` 无需改动即覆盖 `frames/`（`media_workspace.py` L141-L143、L562-L603、L659-L680）。
3. `/prod` 两个路由（沿用 `handle_prod` seam 与既有错误风格，`server.py` L474-L506）：
   - `POST /prod/frame {path, at?, name?} -> {path, url}`：`path` 走 `resolve_generated_source(raw, exists=True)`；`at` 默认 `0.98`；输出名 `frame_<sha1[:12]>.png`，同源同 `at` 幂等复用。
   - `GET /prod/frame/<name>`：名字仅允许 `[A-Za-z0-9_.-]+\.png` 且 `Path(name).name == name`，解析后父目录必须是 `frames_dir`；非法名 400，文件不存在 404。
4. `tests/py` 新增 3 个测试（不新增依赖，复用 `FakeMediaCLI`）：`export_frame` 的夹紧与 ffmpeg 参数、`frames_dir` 位置与 `stage_media` 兼容、路由的越界与合法读取。
5. `research/proposals/随镜参考与首帧链接镜.md` 第 6 节标注「服务端已实现」，并按 HEAD 实测校正受影响行号；未改前端、未实现 `chainMode`/L14 筛选。

### 2.1 API 契约（已实现）

| 方法与路径 | 请求 | 响应 | 错误 |
| --- | --- | --- | --- |
| `POST /prod/frame` | `{ "path": "<生成目录内成品>", "at": 0.98, "name": "可选.png" }` | `200 { "path": "<Tela>/outputs/frames/frame_<sha1[:12]>.png", "url": "/prod/frame/frame_<sha1[:12]>.png" }` | 400：非生成目录 / 文件不存在 / `at` 非数字或非有限 / `name` 非法 |
| `GET /prod/frame/<name>` | 路径参数 | `200 image/png` | 400：非法名；404：不存在 |

- 命名哈希输入为 `str(src) + "|" + f"{at:.6f}"`：**`at` 参与哈希**，不同时间点不会互相顶替，同参数重复请求命中同一文件。
- `frames/` 不在 `generated_roots` 内，故帧文件不能被当作 `/prod/frame` 的来源；需要给 Studio 用时仍走 `/tools/stage`（自动复制到 `outputs/uploads/canvas_*` 的 ASCII 路径）。

### 2.2 上一轮（round-2 调研轮，留档）

1. 从共享盘恢复仓库与 worktree，核对分支与既有 commit。
2. 覆盖 `research/search-log.md`：新增 **13 次检索**（英文 6、中文 7）、**51 条来源记录** + 3 次一手页面抓取；逐条记录 URL、来源类型、摘要、可信度。
3. 更新 `research/ledger.md`：新增 **L12–L26 共 15 个方法**，每项含出处、问题、思路、依赖、适配性（引用真实文件/行号）、成本、风险、结论。
4. 重写 `research/ARCH.md`：按 `2bdd31d` 逐行复核，修正第 1 轮已过期行号，新增「一致性专章」（3 个可复用锚点、5 个缺口、6 个扩展点）。
5. 为 5 个「采纳」方法写 3 份 proposal（改动点、接口/数据结构、验证方式、实现角色）。
6. 未改任何业务源码；未删除既有文件；未提交密钥或大体积素材。

### 2.3 前端实现（本轮，L12/L13 + L16）

1. 新增 `js/consistency.js`（零依赖纯函数，不抛异常）：`parseCast` / `parseScenes`（全角竖线、容错空行/缺列/重复名）、`castBrief` / `sceneBrief` / `shotAnchorLine`（单行 ≤120 字，只注入本镜出场角色与命中场景，空结果返回 `""`）、`AUDIT_CODES` / `auditShots` / `auditLine`（固定 7 条规则）。
2. `js/director.js`：`prepBrief` 注入「角色卡」「场景卡」；`STORY_SKILL.board` 追加一句「按卡复述、不得改写卡面事实」；`prepExport`/`parseMarkdownImport` 认 `# 角色卡`、`# 场景卡`（`CARD_SECTIONS`，不进 `PREP_TABS`）；`createShotNodes` 逐镜前置锚点并写 `s.anchor`；`rememberStoryboard` 保存后写 `n.audit`（不阻断）；`reviewInstruction` 把本镜锚点与规则检查交给 AI 审片。
3. `js/app.js`：左栏「创作方向」下新增「角色卡 / 场景卡」折叠区（两个 textarea 复用 `data-input="node-prop"`）；「生成分镜 / 拆为镜头」旁新增「一致性检查 · N」，结果以折叠列表展示、逐条可「定位」到 text 节点；拆镜前对 error 级问题弹 `confirm`，取消则不建节点。
4. `style.css`：`.castPanel` / `.auditPanel` / `.auditRow`，只用 `--key`/`--mut`/`--edge`，三套皮肤与明暗模式自动继承；未重排页签结构。
5. `tests/js/consistency.test.mjs`：18 例（解析容错、锚点作用域、空结果、截断、导出/导入往返、去重、7 条规则、`rememberStoryboard` 归档、review 指令、`createShotNodes` 幂等）。
6. 未改 Python、未新增依赖、未删除既有文件，`carry`/`pickShotRefs`/`refBudget`/`chainMode`/`/prod/frame` 前端调用均未触碰。

## 3. 验证结果

| 项 | 结果 |
| --- | --- |
| Python 单测 `python -m unittest discover -s tests/py` | **36 例，34 通过，2 失败**；失败与基线完全一致（`test_path_containment_blocks_traversal_unc_ads_and_junctions` 的 Windows junction 语义、`test_mie_graph_..._template_guard` 的 `Workbench(config)` 签名漂移），**本轮未改 Python、未新增失败** |
| JS 单测 `node --test tests/js/*.test.mjs` | **45/45 通过**（基线 27 + 本轮新增 18；分两个 commit 落地时分别为 38/38 与 45/45） |
| 新增 JS 测试 | `tests/js/consistency.test.mjs` 18 例：解析容错/去重、锚点作用域、空结果、≤120 字截断、导出导入往返、7 条规则（含 `BANNED_REF` 为 error）、`rememberStoryboard` 归档、review 指令、`createShotNodes` 幂等与不污染原节点 |
| headless Chrome 端到端（mock `/prod/ai`，Linux） | **通过**：①角色卡/场景卡折叠区可填；②「生成分镜」请求 `text` 含「角色卡」「林默」「场景卡」，`instruction` 含「不得改写卡面事实」；③按钮显示「一致性检查 · 2」，详情含「同上」与「周岚出场但未写服装」；④拆镜弹「本稿有 1 处硬性问题」，取消不建节点，确认后两镜首行均为「【锚点】」且只含本镜角色；⑤「定位」跳到对应文本节点；⑥导出 MD 含 `# 角色卡`/`# 场景卡`，导入新创作节点后两字段原样还原；⑦`pageerror` 为空 |
| 真实 ffmpeg 冒烟（上轮，Linux，非提交内容） | 2 秒 320×180 测试片：`at=0.98` 与 `at=2.0` 均夹紧到 1.95s（同一帧），`at=-1.0` 与 `at=0.0` 取首帧，输出均为合法 PNG（`89 50 4e 47`） |
| 行号复核 | 本轮改动使 `prepBrief`、`createShotNodes`、`rememberStoryboard`、`prepWorkspaceHtml`、`workCardHtml` 等行号位移，两份 proposal 的引用已按 `e08bd22` 实测更新 |
| Windows 专属链路 | **仍未验证**（见下） |

### 3.1 未验证项

- **Windows 实机**：`ffmpeg`/`ffprobe` 的路径与 `-ss` 参数转义、`CREATE_NO_WINDOW` 下的抽帧行为均未在 Windows 上跑过（本环境为 Linux）。`\` 分隔路径只通过 `Path` 语义与正则拦截做了单测，未做真实调用。
- **Studio/Mie 侧**：`fl2va` 双帧的真实接受度、首帧图经 `/tools/stage` 进入 `ref_items` 后的顺序语义，需实机确认（外部服务 17860/17870/8191/8192 不可用）。
- **帧文件清理**：proposal 第 10 节提到「清理未被引用的 `frames/*.png`」，本轮未实现；不同 `at` 会各留一帧。
- **一致性效果本身**：锚点是否真的提升「同一个人」的观感，规则检查是否误报过多，都需要 Windows + Studio 真实生成后人工打分（Linux 无法调用 17860）。
- **AI 审片带锚点**：只在单测里核对了指令内容（`本镜锚点`/`规则检查` 已拼入），未跑真实多模态审片；外部模型不可用。
- **前端剩余项**：接镜 UI、`chainMode`、L14 的 `pickShotRefs`/`refBudget`、`/prod/frame` 前端调用完全未动（下个任务）。

## 4. 关键结论（沿用第 2 轮调研）

- **在「编排层、不改模型、不训练」约束下，真正能提升跨镜一致性的是三件事**：①把身份/场景写成固定资产并每镜复述；②把正确的图按镜连进去（而不是全量连）；③把上一镜尾帧接成下一镜首帧。三者都不需要新依赖。
- **论文侧的强方法（ID embedding、Role-Attention Loss、LoRA、content anchors）全部越过了本仓库边界**：它们改模型或要训练，本轮判为放弃；`CoTriSyGen`/`Soap2Soap`/`VideoMemory`/`DramaFlow` 的「实体记忆 + 按镜最小记忆包 + 验证代理」思想可以在编排层用显式字段近似，但自动检索需编码器，只能降级为人工点选（试验）。
- **一致性度量是硬缺口**：ArcFace/CLIP/DINO 都需重模型，与「单进程轻宿主」冲突；可离线做的只有「场景漂移代理」（色板/亮度/哈希），语义窄，不能叫一致性分。
- **已有基础设施比预想完整**：`carry`、`fl2va`、`prepRequest` 的 12 帧预算、`prepare_story_material` 的 12 份校验、`sample_frames` 的按比例抽帧、`stage_media` 的 ASCII 暂存都已就绪；缺的是「按镜筛选」「单帧落盘」「锚点字段」「检查」四块拼图。
- **Studio `shots`（多镜头 JSON）参数确实存在**（`video_submode` 枚举 + 参数标签），但适配层只把参考图塞进 `ref_items`，字段语义未知，必须实机确认后才能动。

## 5. 下轮方向

1. **时长扩展与分段渲染**（首选）：`render_planner.py` 的 ≤32 段分批 + 二次 concat（第 1 轮 L10 已定「试验」），先用现有测试夹具验证参数一致性，不碰 Windows 专属链路；同时把本轮「接镜」引入的串行耗时纳入预算模型。
2. **引擎能力探测（需实机）**：抓 Studio `/t/api/schema` 与一条含 `shots` 的成功任务，确认多镜头 JSON 字段；确认 `fl2va` 双帧与参考图上限。若人类允许，可把结果回填 `ARCH.md` 与 ledger L24。
3. **评估与审片**：在「不改依赖」前提下，把本轮 L19 的代理指标做成可选报告；人脸指标仍观望。

## 6. 待人类决策（已暂停，未自行决定）

1. **Studio `shots` 多镜头 JSON 是否可用**：需要 Windows 实机抓 schema 与样本；若可用，价值高于逐镜拼接，但属引擎契约变更。
2. **是否引入人脸 embedding 指标**（ArcFace/DeepFace/CLIP）：会新增数百 MB 权重与推理栈，与「轻宿主」冲突；也可放到外部 Mie/Studio 节点。
3. **是否允许接镜模式默认开启**：首帧链效果强但锁死镜头运动、且与角色表 multiref 互斥，需产品取舍。
4. **画布是否扩展「幕/场」分组**（第 1 轮遗留）：角色卡/场景卡按场索引会放大这个需求。
5. **付费/云模型范围**：Kling 4.0 Omni Reference、Seedance 2.5 等原生一致性能力涉及素材外发与费用。
6. **实现排期**：服务端单帧导出（P2 第 6 节）、P1（角色卡与场景卡）、P3（分镜一致性检查清单）已完成；剩余 P2 第 7 节接镜 UI、L14 前端筛选与 `chainMode` 待指派前端画布工程师。

## 7. 本轮 proposal 与实现状态

| proposal | 覆盖 | 建议实现角色 | 状态 |
| --- | --- | --- | --- |
| `proposals/角色卡与场景卡.md` | L12 + L13 | 前端画布工程师 | **已实现**（`5a02cf3`）：字段、提示词注入、逐镜锚点、UI 折叠区、MD 导出/导入 |
| `proposals/随镜参考与首帧链接镜.md` | L14 + L15 | 前端画布工程师 + 服务端与媒体工程师 | **第 6 节服务端已实现**（`cef290e`）；L14 筛选、第 7 节接镜 UI 未实现 |
| `proposals/分镜一致性检查清单.md` | L16 | 前端画布工程师 | **已实现**（`e08bd22`）：7 条规则、按钮与折叠列表、定位、拆镜确认、审片指令 |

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
# 前端端到端（需全局 playwright-core 与 Chrome；脚本不入库）
NODE_PATH=$(npm root -g) node /tmp/e2e-consistency.cjs
```

## 9. 实现记录

- 起点 HEAD：`86d59fd`（`[round-2] research: 记录服务端实现状态与 /prod/frame 契约`）。
- 本轮前端 commit：
  - `5a02cf3`（`[round-2] 角色卡与场景卡: 创作节点资产与逐镜锚点提示`）
  - `e08bd22`（`[round-2] 分镜一致性检查清单: 零依赖规则检查与定位`）
  - research 状态 commit：本提交（`[round-2] research: 记录前端实现状态`，父提交为 `e08bd22`）
- 上一轮服务端 commit（留档）：`cef290e6cc6202eed3147b1677ced373739e71f5`（`[round-2] 随镜参考与首帧链接镜(服务端): 新增尾帧导出与 /prod/frame 路由`）。
- 本轮改动文件：`js/consistency.js`（新增）、`js/director.js`、`js/app.js`、`style.css`、`tests/js/consistency.test.mjs`（新增）、`research/STATE.md`、两份 proposal。
- 未改 Python；未删除任何既有文件；未提交模型权重、素材或生成记录；无新增依赖（端到端用临时目录里的 `playwright-core` + 系统 Chrome，不入库）。
