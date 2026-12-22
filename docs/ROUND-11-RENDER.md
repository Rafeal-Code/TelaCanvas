# Round 11 先用假 Studio 跑通一镜（2026-12-22）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **11 先用假 Studio 跑通一镜**，参考 `02-技术与设计依据.md` 第 4 节单镜出片接口与数据边界。

在 09 预检、10 审片播放的基础上，把「一镜提交 → 阶段进度 → 候选归档 → 待选用」整条链路先接到**假 Studio**上：提交前把实际要送出的图、最终文案、时长、画幅、声音、模型和版本数量摊开给用户核对；双击生成只产生一个任务；状态在镜内就地按 **检查中 → 排队 → 生成 → 正在保存 → 待选用** 推进，只显示阶段与耗时（不编造百分比）；顶部显示活动任务数并可点击定位；完成后只归档为待选用候选，不改工程、不自动替换已选版本。

## 1. 本轮做了什么

### 1.1 服务端：真实适配器 + 假 Studio

| 文件 | 行为 |
|---|---|
| `src/core/render.ts`（新） | 共享类型与阶段标签（检查中/排队/生成/正在保存/待选用/失败）、纯耗时格式化；字段白名单视图（首帧只带 assetId/name/bytes/宽高，不带本地路径、哈希、Studio 地址或密钥） |
| `src/server/render.ts`（新） | 每工程独立账本 `<工程>/.storydesk/render-jobs.json` 与候选清单 `<工程>/.storydesk/takes.json`；候选媒体存 `<工程>/takes/<takeId>.mp4`；按工程目录加异步锁；真实回环 HTTP 调用：`POST /api/upload`（multipart 字段 `file`，只上传工程自己的首帧图片字节）、`POST /api/preview-cmd`（带真实上传路径复核 readiness）、`POST /api/generate/video`（`video_submode: fl2va`、`first_frame`、冻结 prompt、`seconds`、`aspect`、`mp`、`audio_mode`、`batch_count: 1`、`seed: -1`）、`GET /api/history/{id}`（排队→生成→完成/失败/取消）、下载 `/outputs/...` 成片并校验 MP4 头、临时文件+原子改名归档；归档按 jobId/taskId 幂等，重复完成消息不会多出候选；错误文本脱敏（不泄露本机路径、命令、密钥） |
| `src/server/shotPreview.ts` | `preview-cmd` 输入新增可选 `firstFrame`：预检仍用占位符；提交时用上传返回的真实路径复核 |
| `src/server/api.ts` | 新增 RPC `render.prepare`（只读核对，冻结本次输入并生成一次性 `prepareId`/摘要，绑定工程+镜头+Studio 地址，10 分钟过期）、`render.submit`（同一 `prepareId` 幂等：双击/重试返回同一个任务；先落提交意图再请求 Studio；输入/工程/偏好/Studio 变化则拒绝为过期，请重新核对）、`render.jobs`（推进活动任务阶段并返回任务+候选）；切换工程清空内存中的核对记录；`media.prepare/grant/readChunk` 支持 `takeId`（候选视频复用第 10 步播放器与受控 `/media/<短时令牌>`）；候选文件路径只允许 `takes/` 内，篡改清单会被拒绝 |

### 1.2 面板：提交前核对 / 阶段 / 候选

| 文件 | 行为 |
|---|---|
| `src/ui/state/render.ts`（新） | 核对记录、任务与候选信号；提交期间并行轮询任务账本，让「检查中」也能就地出现；双击共用同一个提交 Promise；只更新信号，不改选中镜头、不弹窗；`locateActiveRender()` 供顶部任务数点击定位；每 500ms 只在有活动任务时轮询 |
| `src/ui/components/RenderPanel.tsx`（新） | 「本次将送出」卡片：实际首帧缩略图与文件名/尺寸/体积、最终文案全文（手写/模板标注）、时长、画幅、声音、模型（实际解析的 FL2VA / 精度 / 加速 LoRA）、分辨率与帧数、版本数量（固定 1 版）；「生成视频」沿用原预检门禁（未就绪仍指向环境页/预检卡片），就绪且有核对记录后只提交一次；镜内任务卡显示五步进度条（已完成/当前/待选/失败）、已用秒数、失败原因；候选卡显示「待选用」、时间、时长、种子、模型，并复用 `VideoPlayer` 先海报后点播 |
| `src/ui/components/ShotPanel.tsx` | 「出片」区接入 `RenderPanel`，保留开拍前预检 |
| `src/ui/chrome/TopBar.tsx` | 有活动任务时显示「出片 N 项」标记（`data-render-chip`），悬停列出镜头与阶段，点击定位到对应镜头画布 |
| `src/ui/state/media.ts` + `src/ui/components/VideoPlayer.tsx` | 播放目标支持 `asset` / `take`；候选通过 `takeId` 走同一套海报/代理/原片/分块降级播放 |
| `src/ui/styles/render.css`（新）+ `build.mjs` | 核对卡、步骤条、任务卡、候选卡与窄屏样式 |
| `src/ui/state/store.ts` | 启动时接入 `startRenderSync()`；切换/载入工程时重置任务与核对状态并重新读取 |
| `src/core/shotPreflight.ts` | 预检通过后的下一步说明改为：预检本身不会启动任务或显卡；核对「本次将送出」后点「生成视频」才会提交 |

### 1.3 浏览器预览（假 Studio）与开发工具

| 文件 | 行为 |
|---|---|
| `src/ui/dev/mock.ts` | `?mock=1` 实现 `render.prepare / render.submit / render.jobs`：内存态模拟检查中(1.5s)→排队(1.5s)→生成(2.2s)→正在保存(2s)→待选用；同一 `prepareId` 幂等；候选复用内嵌小视频，支持 `takeId` 播放；dev 镜像 `window.__storydeskMockRender`（提交/归档计数、阶段历史、`duplicateDone()` 重复完成演练）；载入示例时清空 |
| `dev/fake-studio.mjs`（新） | 独立假 Studio HTTP 服务：`/api/status`（含假密钥用于泄露检查）、`/api/preview-cmd`、`/api/upload`（解析 multipart）、`/api/generate/video`、`/api/history/{id}`（按 stepMs 推进 queued→running→done）、`/outputs/videos/*` 返回真实小 MP4、`/__fake/state` 计数；可用命令行启动或由测试导入 |
| `dev/e2e-render.mjs`（新） | mock 浏览器端到端 18 项 |
| `dev/real-render.mjs`（新） | 真实 `dist/server.mjs` + 真实 FFmpeg + `dev/fake-studio.mjs` + 真实 Edge 整页 HTTP 端到端 11 项 |
| `src/server/render.test.ts`（新） | 服务端单测 6 项（核对/只提交一次/阶段/篡改/重启恢复/失败与脱敏） |

## 2. 数据与边界（本轮定下的不变量）

- **两种账本，不写 `project.json`**：任务与候选只写 `<工程>/.storydesk/` 与 `<工程>/takes/`；候选完成、重复轮询、归档都**不修改** `project.json`，不新增工程素材，不改镜头状态，不自动选用。`project.json` 字节在真实测试中保持一致。
- **一次性核对**：`prepareId` 绑定工程路径/工程 ID/镜头/冻结输入摘要/Studio 地址；提交前若该镜文案、首帧文件内容、时长、画幅、本机声音/分辨率偏好或 Studio 地址变化，提交会被拒绝并提示重新核对；编辑**别的镜头/场次**不会让核对失效（按冻结输入摘要而非工程修订号判断）；已消费的 `prepareId` 重复提交只返回原任务，不重复上传、不重复下单。
- **只提交 1 个任务**：`batch_count: 1`，`seed: -1`，版本数量固定 1 版；提交响应保留 Studio 返回的 `tasks[].id` 与真实种子；界面双击、服务端幂等与账本意图三层都防重复。
- **阶段而非百分比**：状态只来自 Studio 任务状态与本地归档步骤：`queued → 排队`、`running → 生成`、`done → 正在保存`（先落一次盘，下次轮询再归档，保证界面能看到该阶段）→ 归档成功 `待选用`；失败/取消显示失败原因；耗时从创建时间起算，活动时本地跳动。
- **候选不等于已选版本**：候选标「待选用 · 不会自动替换已选版本」；第 14 步再做选版/回退/重试。

## 3. 构建与入口

- 按约定本轮**不升版本、不装插件、不重启 ZCode**；版本仍为 `0.1.6`。
- `npm run build`（`node build.mjs --no-bump --no-stage`）产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,976,168 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,873,445 字节）
- 浏览器预览 1（mock 假 Studio，17898 静态服务每次读取最新 `panel.html`）：
  - `http://127.0.0.1:17898/?mock=1&env=connected&models=video`
- 浏览器预览 2（真实服务端 + `dev/fake-studio.mjs`，独立端口，不动正在使用的 17900）：
  - `http://127.0.0.1:17901/#k=Bdt7Do32ChcTADLSAL_lTEjwUreCp6mH`
  - 假 Studio 在 `127.0.0.1:17861`（仅本机回环、轻量、不占显卡）；数据目录 `dev/shots/round11-fake-data`，样例工程 `dev/shots/round11-fake-ws/storydesk/storydesk-sample/project.json`；日志 `dev/shots/round11-server-err.log` / `round11-fake-studio-out.log`。服务重启后 `#k=` 会变。
  - **注意**：17901 连的是假 Studio，不会生成真实视频；真实 Studio 按工作清单留给第 12 步故障演练之后的第 13 步接真机。

## 4. 试法

1. **看核对**：打开 17898 或 17901 → 画布里点第 1 场「1-1 雨幕中的南港码头…」→ 右侧面板往下看到「本次将送出」：首帧图、最终文案、时长 5 秒、画幅 16:9、声音 生成音轨、模型（FL2VA 首帧视频 INT4 + LightX2V 8 步加速）、版本数量 1 版。
2. **双击生成**：在「生成视频」上快速双击 → 只出现 1 个任务卡，依次显示 检查中 → 排队 → 生成 → 正在保存 → 待选用，旁边「已用 N 秒」，没有百分比；顶部出现「出片 1 项」。
3. **生成时继续写**：趁任务在跑切到「分镜表」→ 顶部「出片 1 项」还在 → 在第 2 场某镜台词里改一句 → 点空白处按一次 Ctrl+Z，台词恢复原样 → 点一下顶部「出片 1 项」会定位回正在跑的那一镜 → 也可以中途浏览其他镜头，不会抢选中、不会弹窗。
4. **候选**：任务到「待选用」后，出片区下面出现「候选 1 · 待选用」和「不会自动替换已选版本」，点海报播放；素材库里不会多出这个候选，镜头状态仍保持原来的「待生成」。
5. **重复完成演练（mock）**：浏览器控制台执行 `__storydeskMockRender.duplicateDone()` 两次，返回的候选数仍是 1，页面候选仍只有 1 个。

## 5. 实测结果

- `npm run check`：0 错误。
- `npm test`：**225/225** 通过（原有 219 + 新增 `src/server/render.test.ts` 6 项：核对只读与脱敏、双击幂等与五阶段归档/重复完成不重复、输入绑定与过期/无关编辑不失效、Studio 拒绝/预检未通过/任务失败、候选媒体/路径防逃逸/重启恢复、重启后按同任务 ID 续查并只归档一次）。
- 新 `dev/e2e-render.mjs`（mock 浏览器）：**18/18** 通过 —— 提交前核对七项内容；核对本身 0 提交；双击只 1 次提交 1 个任务；顶部「出片 1 项」；排队/正在保存就地高亮、只显示耗时无百分比；切分镜表改第 2 场对白 + 一次 Ctrl+Z 只撤该句且任务不受影响；浏览其他镜头不抢镜不弹窗；点顶部任务数定位回原镜；五阶段齐全并到待选用；候选 1 个「待选用」且不抢已选版本/不改镜头状态；候选先海报后点播；重复完成消息不增副本；候选不进素材库；420 窄屏不横向溢出；控制台干净。
- 新 `dev/real-render.mjs`（真实 `dist/server.mjs` + 真实 FFmpeg + `dev/fake-studio.mjs` + 真实 Edge）：**11/11** 通过 —— 核对卡显示真实首帧预览（16:9，与 640×360 首帧同比例）、文案/时长/画幅/声音/模型/1 版；核对前后 `project.json` 未变、未上传未下单；双击只 1 次上传 1 次下单且假 Studio 收到的 `first_frame` 是上传返回路径（`upload_1_frame_640x360.png`）、prompt/seconds/aspect/audio/mp/batch_count 均为冻结值；生成期间在分镜表改第 2 场对白能落盘、一次 Ctrl+Z 只恢复该句；任务到待选用时五步齐全、真实 FFmpeg 生成候选海报、成片落在 `takes/tk_*.mp4`、`takes.json`/`render-jobs.json` 就位；归档后 `project.json` 字节与撤销后一致、镜头状态未变、候选不在 `project.assets`；候选海报优先、点击经受控 `/media` 播放；连续多次查询仍只 1 个任务 1 个候选；控制台干净。
- 回归（全部通过）：`e2e-env 17/17`（第 7 步更新为“就绪后点生成会提交 1 个模拟任务”）、`e2e-preflight 19/19`、`e2e-media 16/16`、`e2e-shots 25/25`、`e2e-mock 5/5`、`e2e-layout 44/44`、`e2e-web 16/16`、`e2e-surface 10/10`、`e2e-selection 22/22`、`e2e-proposal 24/24`、`e2e-tidy 16/16`、`e2e-model 31/31`、`e2e-download 21/21`、`e2e-install 19/19`、`e2e-settings`（exit 0）、`e2e-behavior 28/28`。

## 6. 未验证 / 留给后续

- **未使用真实 Tela Studio 出片**：本轮全部用假 Studio（mock 内模拟 + `dev/fake-studio.mjs`）。真实 Studio/模型按清单留到第 12 步故障演练之后、第 13 步接真机时再跑，届时沿用本轮同一适配器与界面。
- **真实 ZCode 宿主**（全屏/内嵌）未重装验证；本轮只在网站整页与 mock 里验证。
- 本轮没有做：取消任务按钮、按 ID 精确取消、提交丢响应的“结果未知”核对与恢复、跨进程锁/重启补账的完整故障演练（第 12 步）；选版/V1/V2/回退（第 14 步）；真实百分比（刻意不做，只显示阶段+耗时）。
- 归档失败目前显示为失败并写明「视频已生成，但归档失败：…」，尚未提供“只重存”按钮（第 12 步）；不是静默假装成功。
- 多任务并发（同一工程多镜同时出片）账本与顶部计数已按列表设计，但本轮测试只覆盖单镜单任务；真实多镜排队表现留待第 12 步之后观察。

## 7. 下一步

- 等用户试完 09 + 10 + 11 确认后，再按工作清单做 **12 故障演练，覆盖提交与归档之间的空档**。本轮不推送；本地提交在 `feat/tela-shot`（未推送，见 `git log`）。
