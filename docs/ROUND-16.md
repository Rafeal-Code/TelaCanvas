# Round 16 粗剪导出（2026-12-22）

对应工作清单 **16 粗剪导出**：先生成可检查的选版清单，再做成片副本；检查画幅、帧率、音轨、时长和缺镜；单镜可直接导出，多镜可拼接；漏镜、混横竖屏先提醒，原文件不变。

> 验证：`dev/real-round15-17.mjs` 在真实 `dist/server.mjs` + 真实 FFmpeg/ffprobe + 假 Studio + Edge 下验证清单检查、提醒确认、真实多镜拼接（320×180 输出、无声片段补静音、时长约 2.2 秒）、取用文件哈希与 `takes.json`/`project.json` 不变；单测 `src/server/roughcut.test.ts` 4 项覆盖单镜直接复制字节、多镜参数、拒绝未确认、空选拒绝。

## 做了什么

- **核心类型与纯检查** `src/core/roughcut.ts`、`src/server/roughcut.ts`：
  - `buildRoughcutPlan(project, episodeId, projectDir, takes)`：按剧本顺序取已选候选，用 FFprobe（只读）读取每个候选的宽高、方向、帧率、是否有音轨、真实时长、编解码器；缺镜、原片丢失单独列出。
  - 提醒项（`issues`）：
    - `missing_shots`（提醒）：缺 N 镜及约多少秒，导出不包含它们；
    - `mixed_orientation`（提醒）：混横竖屏，并说明多镜拼接会按第一镜画幅缩放加黑边；
    - `mixed_size`（提醒）：画面尺寸不一致；
    - `mixed_fps`（提醒）：帧率不一致，拼接统一按第一镜帧率；
    - `mixed_audio`（提醒）：有的镜头有声、有的无声，无声片段补静音；
    - `no_audio`（说明）：全部无声；
    - `duration_diff`（说明）：实片与计划时长不同的镜数及合计；
    - `probe_failed`（提醒）：读不到参数的镜头；`empty`（提醒）：没有可导出镜头。
  - `hasWarnings` 表示是否有「提醒」；`canExport` 表示至少有一镜可用。
- **导出** `exportRoughcut(...)`（RPC `roughcut.plan` / `roughcut.export`）：
  - 先有提醒时要求 `acknowledgeWarnings: true`（未确认直接拒绝且不创建任何文件/目录）。
  - 先把可检查的选版清单写成 `exports/<stamp>_<title>-epN_roughcut-list.md`（含项目/集/计划总长/实片总长/缺镜/方式、提醒、逐镜表格），再做成片副本 `<stamp>_<title>-epN_roughcut.mp4`。
  - **单镜**：直接复制原片字节（不调用 FFmpeg、不重新编码）。
  - **多镜**：本地 FFmpeg `concat` 滤镜拼接：统一缩放到第一镜宽高（等比缩放+黑边，偶数尺寸）、统一第一镜帧率、每个片段按真实时长裁剪对齐、缺少音轨的片段用 `anullsrc` 补 48k 立体声静音（全部无声时输出纯视频），编码 H.264/AAC + faststart。重复/失败信息不泄露本机路径；缺 FFmpeg 或失败时明确报错。
  - 输出只写 `exports/`；`takes/` 原片、`takes.json`、`project.json` 均不修改。
- **界面** `src/ui/views/RoughcutDialog.tsx`：
  - 审片页右上与分镜表页头的「粗剪导出」按钮打开弹窗；加载时先显示选版清单：集/方式/计划/实片/缺镜、逐条提醒与说明、按剧本顺序的清单表（镜号、画面、选用版本、计划/实片秒数、画幅+比例、帧率/音轨、缺镜原因）。
  - 有提醒时导出按钮禁用，必须勾选「我已看过上面的 N 条提醒，仍然按当前选版清单导出」；无提醒可直接导出。
  - 成功后展示成片副本与清单的完整路径与复制路径按钮，并标明「单镜直接复制 / 多镜拼接，原片未改动」。
- **Mock 预览** `?mock=1` 也支持 `roughcut.plan` / `roughcut.export`（内存返回假路径，不写盘）。

## 边界

- 拼接后统一到第一镜画幅/帧率是明确提醒后的行为；不自动旋转或裁掉人物、不改选版。
- 缺镜镜头不会被合成占位到成片里（只在清单和提醒里说明），需要完整成片先补齐选版。
- 原片路径不进入清单/返回给界面的内容（清单只含项目相对候选文件名与元数据）。
