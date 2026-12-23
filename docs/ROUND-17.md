# Round 17 首帧生成（2026-12-22）

对应工作清单 **17 首帧生成**：生图候选单独选用，确定后才绑定首帧；已有图仍可直接挂；换首帧不覆盖旧视频，旧候选可查输入。

> 验证范围：真实 `dist/server.mjs` + 真实 FFmpeg/ffprobe + **假 Studio（新增 image 接口）** + 真实 Edge 整页，`dev/real-round15-17.mjs` 中 Round 17 全链路通过（含 Studio 请求参数冻结、候选归档、显式绑定、换第二版、刷新后持久、旧视频与输入快照不变），整脚本 **20/20**；单测 `src/server/frameGen.test.ts` 3 项覆盖成功链路、Studio 拒绝、任务失败、引用保护与泄漏检查。**本轮没有启动真机 Tela Studio 生图**（留给用户手动测试首帧生成）；真实 Studio 0.5.0 的 `/api/generate/image`、`/api/preview-cmd task=image`、`/api/history/{id}` 形状已按本机 `E:\small model\Tela` 源码核对，且模型目录已有 `minimax-h3-image-int4.safetensors` + `ostris_h3_image_vae_fp16.safetensors`。

## 做了什么

### 服务端（`src/server/frameGen.ts`、`src/server/api.ts`）

- 新 RPC：`frame.generate`、`frame.jobs`、`frame.materialize`、`frame.read`。
- `frame.generate`：
  - 校验镜头、提示词（必填，≤4000 字）、负向（≤2000 字）、画幅（16:9 / 9:16 / 1:1 / 4:3 / 3:4）；固定 4MP。
  - 先 `probeStudioIdentity` 核对 Studio 身份/0.5.x 版本，再用同一份冻结参数 `buildFrameStudioParams` 调 `POST /api/preview-cmd {task:'image'}`，检查 readiness；未就绪不建任务。
  - 参数：`image_submode:'standard', checkpoint:'auto', lora:'none', image_vae:'auto', prompt, prompt_neg, aspect, megapixels:'4mp', size:'', ref_images:[], batch_count:1, seed:-1`。随后把同一份参数发给 `POST /api/generate/image`，只发一次。
  - 任务/回执独立保存在 `.storydesk/frame-gen.json`（不写 `project.json`）：`queued → generating → saving → ready`，另有 `failed`、`unknown`（提交结果未知，不自动重发）。
- `frame.jobs`：对进行中的任务只读查询 Studio 历史；`done` 后下载 `/outputs/images/...` 图片，校验 PNG/JPEG/WebP 签名，原子写入 `frames/fc_<id>.<ext>`，追加候选账本（按 job/task 幂等，不重复归档）；失败/取消写 `failed` 与错误摘要，不产生候选。
- 候选视图只含：镜头/场次、提示词/负向、画幅/4MP/尺寸、模型标签、checkpoint/lora、Studio 版本、任务号、种子、宽高、字节、工程相对文件路径；不返回 Studio 地址、本机路径、密钥或原始命令。
- `frame.materialize`：用户确认绑定时把 `frames/fc_*` 复制到 `assets/fc_*`（稳定素材 id `a_fc_*`，幂等），返回标准 `Asset`；**不直接改工程**。
- `frame.read`：受控读取候选图片 base64 供面板预览（24MB 上限）。
- 新增工程操作 `add_asset`（`src/core/ops/assets.ts` / ops 联合类型）：客户端绑定走正常可撤销提交 `[add_asset, update_shot firstFrame]`；服务端校验素材 id、`assets/` 相对路径、文件存在、不越界、类型合法，拒绝覆盖已有素材。

### 界面（`src/ui/components/FrameGen.tsx`、`ShotPanel.tsx`、`src/ui/state/frameGen.ts`）

- 镜头面板「首帧」区：
  - 原有「选择/更换首帧」素材选择器保留（已有图仍可直接挂）。
  - 新增「生成首帧候选」按钮 → 弹窗填写开场画面描述（默认带入镜头画面）、可选负向描述、画幅选择（默认项目画幅），固定 4MP；提交后弹窗关闭，面板里出现进行中任务卡（阶段+已用时间，不编造百分比）。
  - 归档后的首帧候选以**独立卡片列表**显示在首帧区下方：缩略图、候选 V1/V2、状态「当前首帧 / 新候选」、模型、种子、尺寸；按钮「用这版作首帧」「查看输入」；「查看输入」展开完整提示词、负向、画幅/尺寸、模型、种子/任务号。
  - 点「用这版作首帧」才执行 materialize + 可撤销工程提交，把 `shot.firstFrame` 指向新素材；生成/归档阶段绝不自动替换首帧。
  - 失败/提交待核对任务卡保留并解释；不会自动重发。
- 状态与轮询（`frameGen.ts`）：按工程切换加载候选账本；有活动图片任务时每 700ms 查询一次 `frame.jobs`（服务端负责核对历史与归档）；`useFrameImage` 缓存候选图片；绑定按钮走 `commit`，可用 Ctrl+Z 撤销。
- `?mock=1` 也支持首帧生成全流程（模拟阶段推进、候选、绑定与查看输入）。

## 验收对照

| 清单要求 | 实现与验证 |
|---|---|
| 生图候选单独选用，确定后才绑定首帧 | 生成后候选为「新候选」，`project.json` 的 `firstFrame` 不变；点「用这版作首帧」才增加 `a_fc_*` 素材并更新 `firstFrame`；e2e 断言绑定前后磁盘值 |
| 已有图仍可直接挂 | 原「选择/更换首帧」选择器与 `update_shot firstFrame` 链路保留；单测直接提交旧素材 id 通过 |
| 换首帧不覆盖旧视频，旧候选可查输入 | 绑定 V1 再绑定 V2 后：`takes.json` 字节不变、旧视频文件哈希不变、旧选版仍列出且冻结输入仍是旧首帧（界面显示「按旧输入生成：首帧」差异）；V1 候选仍在列表，「查看输入」仍显示其原提示词/负向/画幅/模型/种子/任务号；刷新页面后全部保持 |
| 旧候选可查输入 | 每张候选卡都有「查看输入」展开区；单测/e2e 均核对提示词、负向、画幅/尺寸、模型、种子、任务号 |

## 边界

- 生成候选只有用户显式绑定才进入 `assets/` 与 `firstFrame`；归档只写 `frames/` 和 `.storydesk/frame-gen.json`。
- 绑定后 `shot.firstFrame` 指向新素材；旧首帧素材不删除（旧视频候选的冻结输入仍引用它；删除仍受第 14 步引用保护）。
- 首帧候选暂不支持参考图/多参考、局部重绘、批量多张；本轮只做标准文生图单张 4MP。
- 真机生图速度/显存消耗未在本轮实测；由用户在启动 Tela Studio 后手动测试。
