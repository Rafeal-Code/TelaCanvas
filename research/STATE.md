# STATE · 长篇 AI 视频方法调研

- **调研目标**：系统性调研如何构建长篇（**≥10 分钟，暂定，可调整**）、叙事连贯、角色/场景一致的 AI 视频，评估已知方法，并把有价值的方法落到 Tela Canvas 现有架构。
- **status**：round-1 完成（叙事规划方向；2 个方法已落地并通过测试）
- **updated_at**：2026-12-15T00:53+08:00
- **基线**：main `276168b`；调研分支 `explore/long-video`，worktree `/workspace/explore-longvideo`
- **共享盘**：`/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/longvideo/`
- **本轮方法提交**：`c99f5b1`（时长预算规划）、`145b655`（分层节拍大纲）

## 1. 方向池与覆盖情况

| # | 方向 | 状态 | 说明 |
| --- | --- | --- | --- |
| 1 | **叙事规划**（长片结构/分镜/拆解） | **已覆盖（本轮）** | 11 次检索；2 个方法落地；硬边界已量化 |
| 2 | 角色与场景一致性 | 未覆盖 | 现有 `prepRequest` 12 帧上限、`carry` 随镜图、SeedVR2 超分；缺跨镜身份锚点与一致性评估 |
| 3 | 时长扩展与分段渲染 | 部分覆盖 | 已算出「10 分钟 ≈ 4 段合成」，但 `render_planner.py` 仍是单次 ≤32 段 |
| 4 | 音频/对白/口型 | 未覆盖 | 仓库当前只读音频备注，无 TTS/对白对齐 |
| 5 | 评估与审片 | 部分覆盖 | 已有 AI 抽帧审片（`DirectorEngine` review 阶段），缺客观一致性指标 |
| 6 | 引擎能力适配 | 未覆盖 | `video.p.seconds` 可填，但未探测 Studio/Mie 实际可用秒数/分辨率 |
| 7 | 交互与可编辑性 | 未覆盖 | 剪辑台仅顺序+入出点；缺幕/场分组、局部重跑、版本对比 |
| 8 | 成本与资源预算 | 未覆盖 | 批量重跑、超分与分段合成的磁盘/显存/耗时模型 |

## 2. 本轮完成事项

1. 克隆公开仓库并建立独立 worktree（未触碰 main）。
2. 建立共享盘 `longvideo/research` 目录，结束导出 `repo.bundle` 与 research 快照。
3. 初始化并维护 `research/STATE.md`、`ledger.md`、`search-log.md`、`ARCH.md`。
4. `ARCH.md` 按真实文件/行号梳理模块、数据流、可扩展点与长篇硬边界。
5. 叙事规划方向完成 11 次中英文检索（论文 7、开源包/产品 4、官方文档 3、社区/机构 9，含重复命中），逐条记录可信度与交叉验证。
6. ledger 收录 11 个方法，结论：采纳 3（L1/L2/L3）、试验 4（L4/L5/L6/L10）、观望 2（L7/L8）、放弃 2（L9/L11）。
7. 落地 2 个方法（均先写 proposal，再实现最小可运行版本）：
   - 时长预算规划：`js/story-plan.js` + 分镜提示词约束 + 创作节点「长篇目标」与摘要。
   - 分层节拍大纲：`outline` 阶段 + `parseBeats`/`decodeOutline` + 「大纲」页签与「分幕大纲」按钮。
8. 每项单独 commit；未删除既有文件、未提交密钥或大体积素材。

## 3. 验证结果

| 项 | 结果 |
| --- | --- |
| JS 单测 `node --test tests/js/*.test.mjs` | **27/27 通过**（基线 21 + 新增 6） |
| Python 单测（venv + aiohttp/psutil/Pillow） | **31/33 通过**，与基线一致的 2 个既有失败：`test_path_containment_blocks_traversal_unc_ads_and_junctions`（Windows 路径语义）、`test_mie_graph_legacy_404_upgrade_hint_and_allowlist_and_template_guard`（mie-template `Workbench.__init__` 签名漂移）。**无回归** |
| `js/app.js` 语法 | `node --check` 通过 |
| 端到端 UI（headless Chrome + 本地 server 17888，mock `/prod/ai`） | 通过：10 分钟目标显示「600 秒 / 120 镜 / 15 批 / 4 段」；`board` 指令含「长篇规划」；点「分幕大纲」后 `outlineSeconds=180`、页签切到「大纲」；无 pageerror |
| Windows 专属链路 | **未验证**（Linux 无法复现 Studio 17860 / Mie 17870·8191 / SeedVR2 8192） |

## 4. 关键结论（供下轮直接使用）

- 5 秒/镜时，10 分钟 ≈ **120 镜**；现有 AI 分镜上限 8 镜 ≈ 40 秒，需要 **15 批**；单次合成 32 段 → 需 **4 段中间片**再拼接。
- 长篇瓶颈不在「写不出剧本」，而在**分层结构 + 批次调度 + 分段合成**三处；本轮只补了第一处的骨架与预算。
- 角色一致性、引擎真实时长能力、分段合成是下轮绕不开的三件事。

## 5. 下轮方向

1. **角色与场景一致性**（首选）：跨镜身份锚点（角色卡/场景卡）如何进入 `prepRequest` 与分镜提示词；复用 `carry` 参考图；设计一致性检查清单（不引入本地文本编码器）。
2. **分段合成试验**（紧随）：在 `render_planner.py` 增加 ≤32 段分批 + 二次 concat，先用现有测试夹具验证参数一致性，不动 Windows 专属链路。
3. 引擎能力探测（需实机）：确认 Studio/Mie 可用秒数与分辨率，回填 `SHOT_SECONDS`。

## 6. 待人类决策（已暂停，未自行决定）

1. **是否扩展画布数据结构为「幕/场」分组**：会改 `js/board-graph.js` 的节点/存储 schema、`DirectorEngine` 队列与 UI，属于架构大改；当前用扁平 `story.shots` 只能顺序托管。
2. **是否放宽 AI 单次 8 镜上限**：涉及云端 token 成本、失败重试粒度与引擎时长；需产品与成本口径。
3. **分段合成的磁盘/耗时预算**：10 分钟成片按目标分辨率/码率需要多少中间空间与总耗时，需要实机基准。
4. **是否允许探测外部服务能力**（Studio/Mie/SeedVR2 版本与参数）：需 Windows 实机与外部服务在线。
5. **付费 API 范围**：云端模型（DeepSeek 等）的调用预算与是否允许自动批量重跑。
6. **外部工具升级**：ComfyUI LTX-2.5 原生多镜头等能力是否纳入支持矩阵（取决于外部 Mie/Studio 升级）。

## 7. 复现命令

```bash
git -C /workspace/TelaCanvas worktree list
cd /workspace/explore-longvideo
node --test tests/js/*.test.mjs
python3 -m venv .venv-test && .venv-test/bin/pip install aiohttp psutil pillow
.venv-test/bin/python -m unittest discover -s tests/py
.venv-test/bin/python server.py   # 浏览器打开 http://127.0.0.1:17888
```
