# STATE · 长篇 AI 视频方法调研

- **调研目标**：系统性调研如何构建长篇（**≥10 分钟，暂定，可调整**）、叙事连贯、角色/场景一致的 AI 视频，评估已知方法，并把有价值的方法落到 Tela Canvas 现有架构。
- **status**：round-2 调研完成（待实现）
- **updated_at**：2026-12-15T01:08+08:00
- **基线**：main `276168b`；调研分支 `explore/long-video`，HEAD `2bdd31d`（第 1 轮留档）→ 本轮新增 1 个 research commit
- **共享盘**：`/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/`
- **本轮方法提交**：无业务代码提交（本轮为调研轮，只改 `research/`）

## 0. 恢复与去重

- 共享盘可用：`repo.bundle`（461 KB）与 `research/` 快照时间为 00:53–00:54。
- 按 bundle 克隆后核对分支为 `explore/long-video`，历史含 `c99f5b1`（时长预算）、`145b655`（分层节拍大纲）、`22056b8`/`2bdd31d`（第 1 轮留档），一致，接续。
- 读取 `research/STATE.md`：status 为 `round-1 完成`，**不是**未完成的 round-2，故正常执行本轮，未 skip。
- 为在 `/workspace/explore-longvideo` 建 worktree，先把 `/workspace/TelaCanvas` 切到本地 `main`（跟踪 `origin/main`），未改动 `explore/long-video` 内容。

## 1. 方向池与覆盖情况

| # | 方向 | 状态 | 说明 |
| --- | --- | --- | --- |
| 1 | 叙事规划（长片结构/分镜/拆解） | **已覆盖（第 1 轮）** | 11 次检索；2 个方法已落地 |
| 2 | **角色与场景一致性** | **已覆盖（本轮）** | 13 次检索；5 个方法采纳、4 试验、4 观望、2 放弃；3 份 proposal |
| 3 | 时长扩展与分段渲染 | 未覆盖 | `render_planner.py` 仍单次 ≤32 段（`build_render_plan` L64-L66、`render` L142-L144） |
| 4 | 音频/对白/口型 | 未覆盖 | 仓库只读音频备注，无 TTS/对白对齐 |
| 5 | 评估与审片 | 部分覆盖 | 有 AI 抽帧审片（`DirectorEngine` L763-L782）；客观指标本轮判为观望 |
| 6 | 引擎能力适配 | 未覆盖 | `shots` 多镜头参数存在但 schema 未知；`video.p.seconds` 未探测 |
| 7 | 交互与可编辑性 | 未覆盖 | 剪辑台仅顺序+入出点；缺幕/场分组、局部重跑、版本对比 |
| 8 | 成本与资源预算 | 未覆盖 | 批量重跑、超分与分段合成的磁盘/显存/耗时模型 |

## 2. 本轮完成事项

1. 从共享盘恢复仓库与 worktree，核对分支与既有 commit。
2. 覆盖 `research/search-log.md`：新增 **13 次检索**（英文 6、中文 7）、**51 条来源记录** + 3 次一手页面抓取；逐条记录 URL、来源类型、摘要、可信度。
3. 更新 `research/ledger.md`：新增 **L12–L26 共 15 个方法**，每项含出处、问题、思路、依赖、适配性（引用真实文件/行号）、成本、风险、结论。
4. 重写 `research/ARCH.md`：按当前 HEAD 逐行复核，**修正第 1 轮已过期的行号**（`director.js` 因新增 outline 阶段整体下移），新增「一致性专章」（3 个可复用锚点、5 个缺口、6 个扩展点）。
5. 为 5 个「采纳」方法写 3 份 proposal（改动点、接口/数据结构、验证方式、实现角色）。
6. 未改任何业务源码；未删除既有文件；未提交密钥或大体积素材。

## 3. 验证结果

| 项 | 结果 |
| --- | --- |
| JS 单测 `node --test tests/js/*.test.mjs` | **27/27 通过**（本轮无代码改动，基线不变） |
| Python 单测 | 未重跑（本轮无 Python 改动；第 1 轮记录为 31/33，2 个既有失败：Windows 路径语义、mie-template 签名漂移） |
| 行号复核 | `ARCH.md` 全部行号按 HEAD `2bdd31d` 实测重写 |
| 一手来源 | 3 篇 arXiv 摘要页抓取成功（CoTriSyGen 2606.16184、Lights Camera Consistency 2512.16954、InfinityStory 2603.03646） |
| Windows 专属链路 | **仍未验证**（Studio 17860 / Mie 17870·8191 / SeedVR2 8192 不可用） |

## 4. 关键结论（本轮）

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
6. **实现排期**：本轮 3 份 proposal 均未实现，需指派前端画布工程师（P1/P3）与服务端媒体工程师（P2 第二部分）。

## 7. 本轮 proposal 与建议实现角色

| proposal | 覆盖 | 建议实现角色 |
| --- | --- | --- |
| `proposals/角色卡与场景卡.md` | L12 + L13 | 前端画布工程师 |
| `proposals/随镜参考与首帧链接镜.md` | L14 + L15 | 前端画布工程师 + 服务端与媒体工程师 |
| `proposals/分镜一致性检查清单.md` | L16 | 前端画布工程师 |

## 8. 复现命令

```bash
git -C /workspace/TelaCanvas worktree list
cd /workspace/explore-longvideo
node --test tests/js/*.test.mjs
python3 -m venv .venv-test && .venv-test/bin/pip install aiohttp psutil pillow
.venv-test/bin/python -m unittest discover -s tests/py
.venv-test/bin/python server.py   # 浏览器打开 http://127.0.0.1:17888
```
