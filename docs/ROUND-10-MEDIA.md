# Round 10 先解决大视频播放（2026-12-22）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **10 先解决大视频播放**，参考 `02-技术与设计依据.md` 第 4 节媒体边界。

在 `09 把“模型齐了”和“这镜能跑”分开` 的基础上，把「视频素材 / 将来成片」的播放链路做成可审片的正式入口：**卡片只加载海报，点选才播；同一时刻只播一个；切镜立即停播并释放；播放失败明确区分「原片已保存」和「预览失败」，可重建预览；整页 HTTP 用 Range 流式读原片；内嵌被宿主挡住直连时自动降级为小代理片 + 原片入口。**

## 1. 三种入口的实际验证记录

| 入口 | 怎么验 | 结果 |
|---|---|---|
| **整页 HTTP** | 真实 `dist/server.mjs --web=0` + 真实 FFmpeg + Edge 无头浏览器；临时工程导入 9.5 MiB / 114 MiB 片段 | **通过**：`/media` HEAD/Range 206/416；两个片段都能点播；暂停后拖动进度到 60% / 中段（20 秒 → 12.27 秒；240 秒 → 120.13 秒）；切镜、连续播放/切镜/返回后 `<video>` 归零、blob 进出平衡、JS 堆无持续增长；4 倍画面宽度的 420 窄屏无横向溢出 |
| **ZCode 全屏（MCP Apps bridge，假宿主 fullscreen）** | `dev/surface-media.mjs`：真实 MCP 服务 + 假 ZCode 宿主页 + 真实 2.8 MiB 片段 | **模拟宿主通过**：① 允许直连时播原片；② 探测可用但 `<video>` 被宿主拦截时自动降级代理片；③ 彻底禁止访问本机媒体时，海报与代理片经受限分块 RPC 取回并播放，`打开原片` 发送 `ui/open-link`（短时限媒体 URL，不带服务密钥）；④ 全屏画布节点内播放代理片，切镜停播并撤销代理 blob |
| **内嵌面板（假宿主 inline）** | 同上，`displayMode: inline`，禁止直连 | **模拟宿主通过**：海报与代理片分块取回、播放正常、`打开原片` 入口存在 |
| **真实 ZCode 宿主（全屏 / 内嵌）** | 未装新插件、未重启 ZCode（按约定只走网站预览） | **未验证**，不把模拟宿主结果当成真机通过；真机入口留给需要重装插件时验证 |

> 结论：本轮没有落入「只能外开」的情况——整页与模拟全屏画布内都能审片；真机 ZCode 宿主能力仍待实测。

## 2. 本轮实现

### 2.1 服务端：受控媒体与短时授权

| 能力 | 行为 |
|---|---|
| `src/server/media.ts`（新） | 真实 FFmpeg 生成并缓存 **海报** `<project>/.previews/<assetId>-poster.jpg`（≤640 宽）与 **小代理片** `<assetId>-proxy.mp4`（≤360 高、H.264 ultrafast CRF32、maxrate 800k、AAC 48k、faststart、线程限 2），只读原片、不改原片；缓存写入用临时文件 + 原子改名；`prepareAssetMedia` 失败分类 `not_video / source_missing / ffmpeg_unavailable / ffmpeg_failed`，错误不泄露本机路径；只接受活动工程内素材 ID，`resolveAssetSource` 拒绝 `..` 逃出工程目录；`parseRangeHeader` 支持开区间/闭区间/后缀；`readMediaChunk` 只允许海报/代理片，拒绝原片整段分块（上限 512 KiB/次） |
| 短时媒体凭据 | `MediaGrants`：随机 24 字节令牌，绑定 `assetId + variant + projectPath`，默认 10 分钟过期；切工程清空；服务端日志/URL 不含长期 `#k=` 服务密钥 |
| `src/server/web.ts` | 新增 `/media/<token>` GET/HEAD/OPTIONS：按令牌解析素材，不接收任意本地路径；支持 `Range` → `206 Partial Content`、`Content-Range`、`Accept-Ranges: bytes`，越界 `416`；不存在/过期/越权 403/404；带受控 CORS 头方便内嵌面板跨源取流；流式 `createReadStream`，客户端断开即销毁 |
| `src/server/api.ts` | 新增 RPC：`media.prepare {assetId, kinds:['poster'|'proxy'], rebuild?}`（只读原片、生成/复用缓存）、`media.grant {assetId, variant:'poster'|'proxy'|'original'}`（返回 `/media/<token>` 绝对地址，校验缓存/原片存在）、`media.readChunk {token, offset, length}`（仅 poster/proxy，供内嵌分块）；`assets.remove` 顺手清理该素材预览缓存；删除素材仍只移入 `.trash`，原片不动 |
| 缓存与工程隔离 | 预览只写 `.previews/`，**不写 `project.json`**；`project.json`、快照、导出格式不变；真实测试验证播放前后 `project.json` 字节一致、原片大小不变 |

### 2.2 面板：播放器与内存策略

| 文件 | 行为 |
|---|---|
| `src/ui/state/media.ts`（新） | 媒体状态与缓存：海报 Promise 缓存（LRU 上限 32，淘汰时 `revokeObjectURL`）；`probeDirect` 在 surface 模式先探测本机媒体是否可达并缓存结果；`loadVideoSource` 直连模式取原片地址，surface 不可达或强制代理时 `media.prepare(proxy)` + 分块下载为 Blob；`openOriginalMedia` 走 `transport.openLink`；`rebuildMediaPreview(asset, kinds)` 清理海报缓存并 bump `mediaRevision`；全局单活播放表 `claimMediaPlayback/registerMediaPlayer/stopAllMediaPlayers`；监听选中镜头变化，切镜时 **停播 + 卸载 + 撤销代理 blob**（`mediaEpoch`，在微任务里执行避免 signals 写循环） |
| `src/ui/components/VideoPlayer.tsx`（新） | 海报态只渲染海报按钮 + 播放图标，点击才加载媒体；播放态自定义控件：播放/暂停、时间、**可拖动进度条**、静音、代理片显示「打开原片」；仅一个播放器可持有 `<video>`（播放第二个/切换镜头/换素材会卸载旧的并释放 blob）；直连播放失败时自动尝试一次代理片（宿主挡 `media-src`、编码不兼容、地址过期都覆盖）；错误态明确显示 **「原片已保存，预览失败」**（原片缺失时显示 **「原片文件丢失」** 且不给重建按钮），提供 **「重建预览」**（海报失败只重建海报，播放失败重建海报+代理；重建失败不假装成功）与「打开原片」「重试播放」「返回海报」 |
| `src/ui/nodes/AssetNode.tsx` + `src/ui/views/AssetsView.tsx` | 视频素材卡（素材库网格、画布素材节点、详情）全部去掉自动播放的 `<video>`：网格卡只显示静态海报 + 播放图标 + 失败徽标（`预览失败 · 原片已保存` / `原片文件丢失`）；详情与画布节点内嵌 `VideoPlayer`；画布节点紧凑模式把「打开原片」收成图标按钮避免挤压 |
| `src/ui/state/store.ts` | 启动时调用 `startMediaSync()` |
| `src/ui/chrome/icons.tsx` | 新增 play / pause / volume / volume-off 图标 |
| `src/ui/styles/assets.css` | 播放器、海报、控件、错误面板、紧凑模式、暗色与窄屏样式；`.asset-preview.is-video .kind` 移到左上避让控件 |
| `src/ui/dev/mock.ts` + `src/ui/dev/mockMedia.ts`（新） | `?mock=1` 示例工程增加一段真实小 MP4「示例短片（可试播）」（160×90、1.5 秒，约 29 KB，内嵌为 base64）；mock 实现 `media.prepare / media.grant / media.readChunk`；`&media=fail` 或 `window.__storydeskMockMedia.fail` 可模拟预览/播放失败与重建恢复；dev 镜像 `__storydeskMockMedia` 记录调用 |
| `src/ui/lib/transport.ts` | mock 透传 `media=fail` 参数 |

## 3. 构建与入口

- 按约定本轮**不升版本、不装插件、不重启 ZCode**；版本仍为 `0.1.6`。
- `npm run build`（`node build.mjs --no-bump --no-stage`）产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,949,440 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,835,592 字节）
- 浏览器预览：
  - mock（17898 静态服务每次读最新 `panel.html`）：`http://127.0.0.1:17898/?mock=1&env=connected&models=video`
  - mock 失败演练：`http://127.0.0.1:17898/?mock=1&env=connected&models=video&media=fail`
  - 真实只读/播放预览（已用新 `dist/server.mjs` 重启 17900）：`http://127.0.0.1:17900/#k=QOmjUCyXT0cMy3XWBcpO2BIPHjeru3zv`（启动日志 `dev/shots/real-server-err.log` 的 `#k=` 每次重启会变；数据目录 `dev/shots/real-data`，空数据目录时先在页面里打开或新建工程）

## 4. 试法

1. **mock 基本播放**：打开 `http://127.0.0.1:17898/?mock=1&env=connected&models=video` → 底部「素材」→ 看到「示例短片（可试播）」卡片只有海报和播放图标，没有视频自动播放 → 点卡片看右侧详情（仍只有海报）→ 点海报播放 → 暂停后拖动蓝色进度条到中段 → 再点播放。
2. **画布内审片 + 切镜暂停**：详情里点「放到画布」→ 回到画布找到「示例短片」卡片，点海报在卡片内播放 → 在分镜卡里点另一镜（切镜）：视频立刻停下并回到海报；点回原镜也不会自动续播。
3. **失败 / 重建预览**：打开 `http://127.0.0.1:17898/?mock=1&env=connected&models=video&media=fail` → 素材卡显示「预览失败 · 原片已保存」→ 点卡片，详情显示「原片已保存 · 预览失败 / 重建预览」→ 点海报播放 → 错误面板写明「原片已保存，预览失败」，有「重建预览」「打开原片」「重试播放」。点「重建预览」在故障仍在时会如实继续失败；想验证恢复可在控制台执行 `window.__storydeskMockMedia.fail = false` 后再点「重建预览」，会重新生成海报/代理并恢复播放。
4. **真实大视频**：打开真实 17900 页面 → 素材 → 导入你自己的 >8 MiB / >100 MiB 测试 MP4 → 卡片先出海报，点卡片再点海报播放；暂停后拖进度到中段；切到别的素材或切镜再回来。失败区分可清理 `.previews` 或导入损坏文件看「原片已保存，预览失败 / 重建预览」。

## 5. 实测结果

- `npm run check`：0 错误。
- `npm test`：**219/219** 通过（原有 212 + 新增 `src/server/media.test.ts` 7 项：Range 解析、授权过期/随机/绑定工程、FFmpeg 缓存/重建/失败分类/拒绝越界路径、分块读取与拒绝原片、真实 HTTP `/media` 的 206/HEAD/416/403/切工程失效、删除素材清理预览）。
- 新 `dev/e2e-media.mjs`（mock 预览）：**16/16** 通过 —— 卡片仅海报、点击播放、真实指针拖动进度条、放到画布、画布节点播放、切镜停播卸载、反复播放/切屏保持最多一个 `<video>` 并回海报、420 窄屏无溢出、`media=fail` 错误区分与重建恢复、控制台干净。
- 新 `dev/real-media.mjs`（真实服务 + 真实 FFmpeg，临时工程）：**17/17** 通过 —— 9.5 MiB / 114 MiB 片段真实海报；导入记录真实宽高/时长（640×360 / 20 秒、360×640 / 3 秒）；9:16 片段详情与画布卡预览比例约 0.5625 自适应；`/media` 对 114 MiB 原片 HEAD 200、`Range: bytes=104857600-104857699` 返回 206 且长度 100；URL 无服务密钥；卡片 0 `<video>`、点击前无视频流请求；HTTP 播放 >8 MiB 并拖到 12.27/20 秒、>100 MiB 并拖到 120.13/240 秒；两个画布节点先后播放时前者立刻卸载（同时只有一个 `<video>`）；切镜卸载；3 轮播放→切镜→返回后 `<video>` 为 0、blob 创建/撤销 0/0、JS 堆增量约 1 MB；损坏文件显示「原片已保存 · 预览失败」、播放报错标题「原片已保存，预览失败」、重建请求带 `rebuild:true` 且失败保持错误；删掉原片的素材显示「原片文件丢失」且无重建按钮；`project.json`/原片字节不变、`.previews` 只有三张真实海报；控制台干净。
- 新 `dev/surface-media.mjs`（真实 MCP 服务 + 假 ZCode 宿主 + 真实 2.8 MiB 片段）：**6/6** 通过 —— 全屏直连播原片；全屏允许 fetch 但拦截 `<video>` 时自动降级代理；全屏彻底拦截本机媒体时海报/代理经分块 RPC、播放、`打开原片` 发送 `ui/open-link`（短时限 URL）、画布节点播代理并切镜撤销 blob；内嵌 inline 同样降级播放；控制台仅出现测试主动拦截产生的 `net::ERR_FAILED`，无其他错误。
- 回归（全部通过）：`e2e-preflight 19/19`、`e2e-shots 25/25`、`e2e-layout 44/44`、`e2e-mock 5/5`、`e2e-tidy 16/16`、`e2e-proposal 24/24`、`e2e-env 17/17`、`e2e-model 31/31`、`e2e-download 21/21`、`e2e-install 19/19`、`e2e-settings`（exit 0）、`e2e-selection 22/22`、`e2e-web 16/16`、`e2e-surface 10/10`、`e2e-behavior 28/28`（临时起停 fake-ai 17896）。

## 6. 未验证 / 留给后续

- **真实 ZCode 宿主**里的全屏/内嵌媒体能力（插件仍是旧 0.1.6，未重装重启）未验证；本轮只有假宿主 + MCP Apps bridge 的模拟结果。
- 真实 ZCode 宿主可能允许 fetch 但拦截 `<video>`、或完全禁止本机回环端口；两种降级路径已在假宿主演练，但真机表现待实测。
- 很长的 100 MiB+ 片段在 surface 被禁直连时走代理分块，传输量取决于代理片大小（360p、约 800 kbps）；本轮 6 秒片段 3 块取完，超长片段的等待时间与分块性能未压测。
- 本轮没有镜头候选/成片模型（在第 11 步接入）；审片入口目前通过素材库与画布素材卡验证，后续假 Studio 候选将复用同一 `VideoPlayer`。
- 多显卡、真实 GPU 相关验证不在本轮；不涉及任何本地模型或 Studio 任务。

## 7. 下一步

- 等用户试完 09 + 10 确认后，再按工作清单做 **11 先用假 Studio 跑通一镜**。本轮不推送；本地提交在 `feat/tela-shot`（未推送，见 `git log`）。

## 8. 修正记录（2026-12-22，用户反馈「为啥不自适应导入的视频比例？」）

- **问题**：画布素材节点和详情预览框写死 16:10 / 16:9，竖屏（示例素材 1280×2240、海报 640×1120）被装进横向框，两侧大片留白；导入时也没有记录视频宽高与时长。
- **现在**：
  - 导入视频时用 `ffprobe` 读取宽高/时长写入素材记录（`src/server/assets.ts`，读不到就留空，不影响导入）。
  - 海报生成结果返回真实尺寸（640×1120 等）；`VideoPlayer` 依次用素材宽高 → 海报尺寸 → `<video>` 元数据得到真实比例，容器按该比例自适应：画布素材卡高度跟随比例（竖屏变高、横屏变矮），详情播放器同样自适应；素材库网格缩略图改为完整显示（不再裁切），卡片宽度保持统一。
  - 顺手修了 WebView 里有声自动播放被拦截时会停在第一帧的问题：失败后自动静音重试一次并提示点扬声器开声音，仍被拦才停在播放键。
- **验证**：`npm test` 219/219；`dev/real-media.mjs` **17/17**（新增 9:16 片段导入记录 360×640 / 3 秒、详情与画布卡比例均约 0.5625、横屏片段记录 640×360 / 20 秒）；`dev/e2e-media.mjs` 16/16；`dev/surface-media.mjs` 6/6；回归 `e2e-shots 25/25`、`e2e-layout 44/44`、`e2e-mock 5/5`、`e2e-web 16/16`、`e2e-surface 10/10`。截图 `dev/shots/round-10-ratio-inspect.png`（真实竖屏素材）与 `round-10-real-portrait-detail-1600.png`。
- **当前预览服务说明**：17900 进程是比例修正前启动的服务端（媒体接口齐全，面板每次请求读最新 `panel.html`，刷新当前页面即可看到比例自适应；旧素材用海报尺寸自适应）。新导入视频自动记录宽高/时长的服务端改动需下次重启 17900 后生效；重启会更换 `#k=` 地址。
