# Round 13 接真机，只跑已有首帧的一镜（2026-12-22）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **13 接真机，只跑已有首帧的一镜**，参考 `02-技术与设计依据.md` 第 4 节单镜出片接口与数据边界。

在第 11/12 步「假 Studio 跑通一镜 + 故障演练」的基础上，把下单链路按**已验证版本的本机 Tela Studio** 收口：下单前核对 Studio 身份与 0.5.x 版本并随本次核对冻结；提交时最后再核对一次版本；**预检与实际下单共用同一份冻结参数**（含实际解析的 FL2VA 模型、LoRA、分辨率）；任务与候选账本保存**真实任务 ID、实际种子、模型、Studio 版本、首帧来源与 Studio 输出文件名**；界面把任务编号、种子、模型、首帧和**绝对保存位置**摊开；候选只在原片归档完成后才显示「待选用」；Studio 关闭后已归档候选仍按工程文件播放。

> **真机状态：已真机验证通过（2026-12-22 20:22–20:24）。** 本机 Tela Studio 0.5.0（引擎 0.5.21）实际跑通了一镜：0.5 MP / 928×544 / 2.5 秒（Studio 吸附 56 帧 ≈ 2.333 秒）/ 1 版，任务编号 `20261222_202209_428097`，实际种子 `1738912154`，排队→生成→正在保存→待选用约 1 分 37 秒；归档文件 1,382,843 字节，开场构图与首帧一致（左红/中黄/右蓝），关闭 Studio 并重开页面仍可播放/拖动。真机测试后 Studio 已关闭，预览 17901 仍指向真实 Studio 17860（未启动时页面会如实显示「Studio 未启动」）。

## 1. 本轮做了什么

### 1.1 已验证 Studio 与冻结参数

| 文件 | 行为 |
|---|---|
| `src/server/studioEnv.ts` | 新增 `probeStudioIdentity(baseUrl)`：只做 `GET /api/status`，确认回环地址上的服务确实是 Tela Studio（version/env/config 结构）且版本在已核对范围 `0.5.x`，返回版本/是否兼容/原因；只连回环地址 |
| `src/server/api.ts` | `render.prepare` 预检通过后再做 Studio 身份/版本核对，把 `studioVersion` 冻结进本次核对记录（`prepare` 视图也带版本）；`render.submit` 在上传/下单**之前**重新核对：连不上、版本不兼容或版本与核对时不同都直接拒绝（`not_ready` / `stale`），不会创建任务、不会上传、不会调用生成；任务账本写入 `studioVersion` |
| `src/core/render.ts` | 新增 `RenderStudioParams` 与 `buildRenderStudioParams(input, firstFrame)`：`video_submode: 'fl2va'`、`first_frame`、冻结的 prompt/prompt_neg/seconds/aspect/mp/audio_mode、**实际解析出的 checkpoint/lora/size**、`batch_count: 1`、`seed: -1`。视图新增 `studioVersion` 与任务 `seed` |
| `src/core/shotPreflight.ts` | 真机发现并修掉一个旧的误拦：本机实际装的是 INT8 文本编码器（27.1 GB），模型目录推荐但未下载的是 INT4（14.7 GB），而 Studio 自己的 `preview-cmd` 已能就绪；现在 **Studio 预检 ready 且给出实际 effective 模型时，以 Studio 实际编译的计划为准**，不再因为目录推荐的另一个精度没下载而拦住这镜；`modelMissing/modelMissingIds` 同步清零；新增单测 `shotPreflight.test.ts` |
| `src/server/shotPreview.ts` | 新增 `requestStudioPreviewParams(baseUrl, params)`；提交时的最终 `preview-cmd` 与 `generate/video` 传**同一个参数对象**，不再各自拼装，避免预检看到的模型/分辨率与实际下单不一致 |
| `src/server/render.ts` | 账本版本保持 2，兼容旧数据：任务记录新增 `studioVersion`（已核对 Studio 版本），候选记录新增 `studioVersion` 与 `outputRel`（Studio 输出文件名）；归档时把真实任务 ID、实际种子、模型、首帧来源（`input.firstFrame` 的 assetId/name/file/sha256）与 Studio 输出来源一起落盘 |
| `src/ui/dev/mock.ts` | mock 的核对/任务/候选视图补齐 `studioVersion` 与任务 `seed`（模拟 `0.5.0`） |

### 1.2 界面：任务编号、种子、模型、首帧来源、保存位置

| 文件 | 行为 |
|---|---|
| `src/ui/components/RenderPanel.tsx` | 「本次将送出」底部注明已核对的本机 Tela Studio 版本（如 v0.5.0）；任务卡显示 `Studio 任务 <真实任务编号>`、`Studio v版本`、`种子 N`（排队起即可与 Studio 对照）；候选卡显示「Studio 任务 / Studio 版本 / 首帧来源（首帧图文件名）」并在单独一行显示**绝对保存位置** `…/工程目录/takes/tk_xxx.mp4`；待选用说明写明原片已归档、保存位置见候选卡 |
| `src/ui/styles/render.css` | 任务来源行、候选来源行与保存路径换行/溢出样式（长路径不会撑破窄面板） |

### 1.3 测试与工具

| 文件 | 行为 |
|---|---|
| `src/server/render.test.ts` | 既有 6 项更新：核对带版本、提交与预览参数完全一致（含 checkpoint/lora/size）、账本落盘真实任务 ID/种子/Studio 版本/模型/输出文件名。新增 2 项：① 不兼容版本（0.4.9）在核对阶段被拒且零上传/零下单；核对后版本变化（0.5.0→0.5.1）提交被拒为 `stale` 且不建任务；重新核对后正常提交；② 归档前（正在保存）没有候选、归档后才有「待选用」；**关闭 Studio 后**任务/候选仍可列出、海报可生成、原片授权指向 `takes/` 文件 |
| `dev/fake-studio.mjs` | 记录每次 `preview-cmd` 与 `generate/video` 的参数历史（`previewBodies` / `generateBodies`），供端到端断言「预检与下单同一份冻结参数」 |
| `dev/real-render.mjs` | 升级为 14 项：核对显示 Studio v0.5.0；提交预览与下单参数 JSON 完全一致（含 FL2VA INT4 / LightX2V 8 步 / 1312x736）；任务卡显示真实任务编号与版本；候选卡显示任务编号/实际种子/模型/首帧/绝对保存路径且文件存在；**先关闭假 Studio** 再验证候选仍列出并可播放；其余 11/12 回归项保留 |

## 2. 清单 13 的验收对照

| 清单要求 | 实现与验证 |
|---|---|
| 把模拟适配器切换到已验证版本的本机 Studio | 同一真实回环适配器（`/api/upload → /api/preview-cmd → /api/generate/video → /api/history/{id} → 下载归档`）；新增身份/版本核对（仅 0.5.x）在核对与提交前各查一次，不兼容/变化就拒绝。单测 + 假 Studio 端到端 + **真机 Tela Studio 0.5.0 实测通过**（任务号 `20261222_202209_428097`，详见 4.1 节）；真机顺带修掉「已装 INT8 编码器但目录推荐 INT4 未装」的预检误拦 |
| 首帧走 FL2VA 的 first_frame | 冻结参数 `video_submode: 'fl2va'`、`first_frame: <上传返回路径>`；假 Studio 断言上传了工程首帧字节并用返回路径下单 |
| 默认 1 个版本 | `RENDER_VERSION_COUNT = 1`；核对卡显示 1 版；参数 `batch_count: 1`；单测/端到端断言只产生 1 个任务 |
| 预检与实际提交用同一份冻结参数 | `buildRenderStudioParams` 生成唯一参数对象（含实际解析模型 checkpoint/lora/size、duration/aspect/mp/audio）；提交时 `preview-cmd` 与 `generate/video` 传同一对象；单测 `deepEqual(previewBodies[1], generateBodies[0])`、真实服务端 e2e 断言参数历史完全一致 |
| 保存真实任务 ID、实际种子、用到的模型和媒体来源 | 任务账本：`taskId/taskIds/seed/studioVersion/input.model/input.firstFrame`（含文件相对路径与哈希）/`resultUrl/outputRel`；候选账本：`taskId/seed/modelLabel/studioVersion/outputRel/input.firstFrame/file`；界面任务卡/候选卡逐项展示；端到端比对 `takes.json`/`render-jobs.json` 磁盘内容 |
| 原片归档后才显示「待选用」 | 既有状态机：`done → 正在保存`（无候选）→ 原子写盘并登记候选后才 `ready`；新增单测断言 `saving` 时 `takes.length === 0` |
| 用户看得到保存位置 | 候选卡显示绝对路径（由当前工程文件位置 + `takes/tk_xxx.mp4` 得出）；端到端断言界面文本包含真实归档绝对路径且文件存在 |
| 退出 Studio 后已归档视频仍能看 | 归档与播放都走工程目录（`takes/` + StoryDesk 受控 `/media`），不依赖 Studio；单测关闭假 Studio 后验证 list/海报/原片授权；浏览器端到端**先关假 Studio 再点海报播放**通过 |

## 3. 数据与边界（本轮补充的不变量）

- **版本随核对冻结**：一次核对绑定一个 Studio 版本；版本变化必须重新核对，避免用旧预览去操作新版本 Studio。
- **参数只有一份**：提交时最终 `preview-cmd` 与 `/api/generate/video` 共用同一个参数对象；模型/分辨率使用核对时 Studio 解析出的实际值，不在下单时重新 auto 解析。
- **真机来源完整**：候选不只知道「有个 mp4」，还记录哪个 Studio 任务、实际种子、模型、Studio 版本、首帧资产与哈希、Studio 输出文件名；任务/候选账本仍不写 `project.json`、不自动选用。
- **归档前无候选**：与第 12 步一致，`ready/待选用` 只能在文件落盘并登记候选后出现。

## 4. 真机试法（已跑通，可照此复验）

> 先关掉占显存的游戏/程序（本机 8 GB 卡，Studio 出片前尽量留 6 GB 以上空闲显存），再启动平时用的 `E:\small model\Tela\启动TelaStudio.bat`（监听 17860）。预览服务 17901 已经指向 `http://127.0.0.1:17860`，不会用假 Studio。真机跑完后我把 Studio 关掉了，所以你打开时页面显示「Studio 未启动」是正常的，启动 Studio 后点「重新检测」即可。

1. 打开预览 `http://127.0.0.1:17901/#k=QgCy5pJiJKWZYG2WhsovWTTS2Jwm1sze`（服务重启后 `#k=` 会变；**该预览连真实 Studio，点击生成会真的占用显卡出片**）。
2. 在画布里点第 1 场「1-1 雨幕中的南港码头…」→ 右侧预检应显示通过；首帧是红/黄/蓝测试图 `round13-frame.png`，时长 2.5 秒，分辨率档位 0.5 MP（928×544），画幅 16:9，模型为「FL2VA 首帧视频 INT4 + LightX2V 8 步加速」。
3. 看「本次将送出」底部应写着「已核对本机 Tela Studio v0.5.0（版本在已核对范围）」，版本数量 1 版；参数已冻结。
4. 点一次「生成视频」→ 任务卡会出现 `Studio 任务 <编号>`；到 Tela Studio 的任务队列/历史里对照同一个编号，确认**只有 1 个任务**。
5. 等任务走到「待选用」→ 候选卡应显示任务编号、实际种子、模型、首帧来源和**绝对保存位置**（`…/工程目录/takes/tk_xxx.mp4`）；点海报播放、拖动进度条。
6. 关掉 Tela Studio 再打开预览 → 候选仍在「待选用」；点海报仍可播放、可拖动（原片在工程目录，不依赖 Studio）。
7. 看开场画面：开头构图应与输入首帧一致（左红块、中间黄块、右蓝块、上方 ROUND 13 字样区域）。2.5 秒会被 Studio 吸附到 17k+5 帧网格：本次实际为 56 帧、2.333 秒、928×544、H.264，文件 1,382,843 字节。

### 4.1 本次真机实测记录

- 任务：`20261222_202209_428097`（Studio 队列在排队/生成期间只出现这一条；Studio 历史总数 62 → 63，仅新增 1 条）。
- 实际种子：`1738912154`；模型：`FL2VA 首帧视频 INT4 + LightX2V 8 步加速`；Studio 版本：`0.5.0`（引擎 0.5.21）。
- 阶段：检查中 → 排队 → 生成 → 正在保存 → 待选用，耗时约 1 分 37 秒；候选只在归档后出现。
- 候选：`tk_d074b00c798e7c92`，保存位置 `E:\small model\plugins\storydesk\dev\shots\round13-real-ws\storydesk\storydesk-sample\takes\tk_d074b00c798e7c92.mp4`（1,382,843 字节）。
- 开场构图（抽首帧缩放 64×36 分区均值）：输入左 (253,85,34) / 中 (135,139,67) / 右 (32,148,240)，输出左 (245,79,29) / 中 (135,140,61) / 右 (28,143,233)，均为左红/中黄/右蓝；抽帧图 `dev/shots/round13-real-output-first.png` 已目视确认文字与色块构图与输入一致。
- 关闭 Studio 后：`render.jobs` 仍返回该候选且为待选用；刷新整页后预检为「Studio 未启动」，但候选卡/海报/原片播放与拖动（seek 到 1.166 秒）全部正常。
- 证据：`dev/shots/round13-real-report.json`（14/14 通过）、`dev/shots/round13-real-offline-report.json`（4/4 通过）、截图 `round13-real-review-1600.png`、`round13-real-stage-queued/generating/saving-1600.png`、`round13-real-candidate-1600.png`、`round13-real-offline-play-1600.png`、抽帧 `round13-real-output-first.png`。
- 真机跑出的成片与上传首帧留在用户 Studio 历史/输出里：`E:\small model\Tela\outputs\videos\vid_1222_202209_2.5s_928x544.mp4`（及 `.meta.json`）；无需保留可在 Studio 里手动清掉。预览工程副本保留在 `dev/shots/round13-real-ws/`。

## 5. 实测结果

- `npm run check`：0 错误。
- `npm test`：**236/236** 通过（原 233 + `render.test.ts` 2 项 Round 13 用例 + 真机修复的 `shotPreflight.test.ts` 1 项「Studio 预检就绪时不因目录推荐的另一个精度未下载而误拦」）。
- `dev/real-render.mjs`（真实 `dist/server.mjs` + 真实 FFmpeg + `dev/fake-studio.mjs` + 真实 Edge）：**14/14** 通过，覆盖核对版本、冻结参数完全一致、任务卡/候选卡来源与绝对保存位置、关闭 Studio 后候选仍可播放。
- **真机实测**（真实 Tela Studio 0.5.0 + 真实 `dist/server.mjs` + 真实 Edge + 真实 FFmpeg/ffprobe，17901 预览）：`dev/shots/round13-real-report.json` **14/14** 通过；关 Studio 后离线重开页面 `dev/shots/round13-real-offline-report.json` **4/4** 通过（任务/种子/归档/开场构图/播放拖动均在 4.1 节）。
- `dev/e2e-render.mjs`（mock 浏览器）：**18/18** 通过。
- `dev/real-render-faults.mjs`（双独立进程 + 双真实工程副本故障演练）：**24/24** 通过。
- `dev/real-render-faults-ui.mjs`（真实服务端 + 假 Studio + Edge 故障界面演练）：**10/10** 通过。
- 回归：`dev/e2e-preflight.mjs` **19/19**、`dev/e2e-layout.mjs` **44/44**。
- 构建产物：`E:\small model\plugins\storydesk\dist\ui\panel.html`（3,995,268 字节）、`E:\small model\plugins\storydesk\dist\server.mjs`（1,907,866 字节）。

## 6. 未验证 / 留给后续

- **真机只验证了这一种配置**：0.5 MP / 16:9 / 2.5 秒 / 1 版 / 已有首帧。其它时长、画幅、分辨率档位、模型组合、多任务排队、真机中途取消和 Studio 重启后的真机续查，本轮没有在真机上单独跑。
- 2.5 秒被真实 Studio 吸附为 56 帧 / 2.333 秒（与预检一致），候选卡按成片实际时长显示 2.333 秒。
- 真机发现并修掉了模型清单的误拦（本机装的是 INT8 编码器、目录推荐的 INT4 未装）；下载方案页的目录推荐仍是 INT4，下载推荐逻辑未改。
- 真实磁盘满/复制中断仍由第 12 步故障演练的注入模拟覆盖，未在真机把磁盘写满。
- 真机测试后 Studio 已关闭；真机产物（`E:\small model\Tela\outputs\videos\vid_1222_202209_2.5s_928x544.mp4`、上传首帧、Studio 历史新增那一条任务）保留在用户 Studio 目录里，可在 Studio 里手动清理；预览工程副本保留在 `dev/shots/round13-real-ws/`。
- 选版/V1/V2/回退、原镜重试（第 14 步）本轮未做；待认领候选仍只展示播放；拆分「需复核」仍需人工确认。
- 预览 17901 是开发预览（真实 Studio 未启动时页面会如实显示「Studio 未启动」，不会假装就绪）。

## 7. 下一步

- 等用户按第 4 节完成真机试跑并确认后，进入 **14 选版、回退和原镜重试**（同一镜头 V1/V2、当前选用/正在预览/新候选、复用参数再出一版、选用走工程操作可撤销、试旧快照不重复提交不删文件）。
- 本轮不推送；本地提交在 `feat/tela-shot`（未推送，见 `git log`）。
