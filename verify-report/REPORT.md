# Tela Canvas 创作台 P0 节点化 · 独立验收报告

- 验收人：测试工程师（独立复测，只测不改产品代码；经用户授权更新过期 e2e 用例）
- 日期：2026-12-17（第一轮）、2026-12-18（fix1 / P1 / 视觉修复复验）
- 最终结论（修订口径 `d1432b8`）：**P1 可出口。** 多卡验收 28 项 + 900×500 10 项 + P0/主链路 7 项全部通过；canvas-ui 90 / 840、preferences 5 / 170、tests/js 343、tests/py 254 全通过；仅记录 900×500 压力视口的非阻塞限制（最右出端口被裁切、toast 短暂盖住内端口）。
- 历史结论：`ffe368e` 最终候选与 `31601a0` 视觉修复均验收通过；P1 `e07adb3` 验收 1–8 通过；第一轮 `89b3ce4` 有 D1/D2 回归，fix1 `3d4faf1` 修复后通过。记录保留在 §1–§14。
- 未验证：Windows 实机 CanvasHost（17888）、真实 Studio/Mie/SeedVR2、模型生成与 FFmpeg/Blender 链路 —— Linux 云端仅验证前端 UI、DOM、连线与请求体。

---

## 1. 被测版本与补丁交接核对

| 项 | 值 | 结果 |
|---|---|---|
| 基线 | `5aaac19eac65ef96d1a3c5f6d7cc1e84a9841b27`（`handoff/telacanvas-20261217-5aaac19`） | 已 fetch，干净 worktree `/tmp/verify/base` |
| 实现分支 | `feat/studio-desk-canvas-overnight` HEAD `89b3ce4beec8720c61194d67208b9b3771adfe97` | 已 fetch，独立 worktree `/tmp/verify/impl-branch` |
| 补丁 | `phase0-canvas-89b3ce4.patch`，128,136 字节 | sha256 `f550b32625dea4ce4856edb798833f86d896cd86ab3e41f09b755f371d61f4a3`，与给定值一致 |
| `git apply --check` | 通过 | — |
| 应用结果 | 8 文件 +982/−52 | 与实现侧声明一致 |
| 本地等价提交 | `fce35760d21894c482e195ec3d0e8e35973108c2` | 其树与 `89b3ce4` 树逐文件一致（`git diff` 为空） |

补丁涉及文件：`js/app.js`、`js/board-graph.js`、`js/creation-desk.js`、`js/wires.js`、`styles/studio-desk.css`、`tests/js/board-graph.test.mjs`、`tests/js/creation-desk.test.mjs`，以及一个**误入产品树的二进制附件**（见缺陷 D3）。

---

## 2. 环境

- Linux（云端沙箱），Node v22.23.4，Python 3.13.5，aiohttp 3.14.3（venv），Chrome 157.0.8103.38（`/opt/google/chrome/chrome`），Playwright-core 1.66.0。
- 前端用仓库自带静态文件；后端用自写 mock 宿主（非仓库 mock）记录全部 `POST /t/api/generate/*`、`/t/api/preview-cmd` 请求体，返回模拟成功回包。未连接本地真实 API。
- 浏览器为每次新建的隔离 context（独立 profile、独立 localStorage），未触碰任何用户数据。
- **Windows 未验**；真实 17888 CanvasHost 未验。

---

## 3. 基线记录（先基线，后实现）

| 套件 | 基线 `5aaac19` | 实现 `89b3ce4`（补丁应用后） | 差异 |
|---|---|---|---|
| `tests/js`（node:test） | **333 pass / 0 fail** | **338 pass / 0 fail** | +5，正好为补丁新增的 5 个用例（分镜卡→分镜集合连线、卡片默认位置、移出/收回只改位置、端口类名、旧台迁移） |
| `tests/py`（unittest） | **254 pass / 0 fail** | **254 pass / 0 fail** | 无变化 |
| `tests/e2e`（独立收集器，逐套件不中途退出） | 见 §5 | 见 §5 | 新增 2 处回归 |

命令（同一 venv / Node）：

```bash
node --test --test-reporter=spec tests/js/*.test.mjs
python -m unittest discover -s tests/py -p "test_*.py"
CHROME_PATH=/opt/google/chrome/chrome node tests/e2e/run.mjs
```

> 说明：实现侧自述「338 JS / 254 Python」与实测一致；自述未附截图，本报告不引用实现侧任何截图或自测结论。

---

## 4. P0 逐项结果（全部为本人录制/测量）

所有录屏、截图、原始结果在 `verify-report/evidence/` 与 `verify-report/results/`。

### 4.0 最小用例：新建创作台 → 手动加剧本卡 → 保存 → 刷新

| 检查 | 结果 | 证据 |
|---|---|---|
| 新建创作台出现画布节点 | 通过 | `t0_minimal_desk.webm` |
| 手动创建剧本卡，台内、`owner=创作台`、`links=[创作台]` | 通过 | `t0_result.json` |
| 写入本地存档 | 通过（`已保存 00:02`） | `t0_minimal_desk.png` |
| 刷新后同 ID、同归属恢复 | 通过 | `t0_result.json` |
| 页面引用的 8 个 CSS 全部 200 | 通过 | `t0_result.json`（`styles/style.css`…`styles/studio-desk.css`） |

### 4.1 创作台本体是普通画布节点

| 检查 | 结果 | 实测 |
|---|---|---|
| 通过「新建创作台」创建 | 通过 | 节点在 `#cards` 内，`position:absolute` |
| 可拖动 | 通过 | `left/top` 由 `40/96` → `173.9/158.5`，写回存档 |
| 可调整大小 | 通过 | `1080×425` → `1187×505` |
| 随画布平移 | 通过 | 平移 −150/−75，节点屏幕位移 −150/−75 |
| 随画布缩放 | 通过 | 比例 1.559，屏幕宽 1851 = 1187 × 1.559 |
| 拖到角落、缩小、平移出视口 | 通过 | 节点完全出视口；`.`deskCard/.deskPanel` 在视口内的残留数 0；顶部命中为 `HEADER/MAIN`，无浮层 |
| DOM 无 `#deskLayer/#deskHost` | 通过 | 两者计数 0（仅保留创作台节点内部属性 `data-desk-host`，非宿主叠层） |
| 刷新后位置/大小不变 | 通过 | 刷新前后 `569.301/612.241`、`1187×505` 完全一致 |

证据：`t1_desk_node.webm`、`t1_desk_node_after_reload.png`、`results/t1_result.json`。

### 4.2 卡片移出 / 收回

对剧本卡、分镜卡、素材卡分别用按钮移出→收回，并对剧本卡额外做「拖标题栏出台 / 拖回台内」：

| 检查 | 结果 |
|---|---|
| 移出后为画布 `article`，ID 不变、`links`/`owner`/剧本/分镜/素材数据逐字段不变 | 通过（脚本卡 `links:[创作台]`、分镜卡 `links:[剧本卡]`、素材卡 `links:[]`） |
| 收回后为台内 `section`，同一 ID、同数据 | 通过 |
| 拖动出/回同样只改位置 | 通过（`deskPlace` 在 `desk/canvas` 间切换） |
| 刷新后仍在台内，内容/连线保留 | 通过 |
| DOM 中同 ID 元素始终唯一（无复制） | 通过（`ids=1`） |

证据：`t2_card_move.webm`、`t2_cards_back_in_desk.png`、`results/t2_result.json`。

### 4.3 端口与重叠

| 检查 | 结果 | 实测 |
|---|---|---|
| 剧本卡/分镜卡在画布上各 2 个圆端口（in/out） | 通过 | 18×18，`z-index:4`，命中自身 |
| 小圆端口可抓 | 通过 | 拖动后 `body.deskLinking=true`，`#lines path` 4→6 |
| 两张卡重叠：后方卡顶部拖动条不透到前卡正文、不抢点击 | 通过 | 重叠点命中前卡 `SUMMARY/正文`；点击后选中前卡、后方卡坐标未变 |
| 端口不得被隐藏 | 通过 | 前卡端口即使被另一张卡正文覆盖，`elementFromPoint` 仍命中该 `.deskPort.out` |

证据：`t3_ports_overlap.webm`、`t3_ports_overlap.png`、`results/t3_result.json`。

> 观察（非 P0 判定）：台内卡片 DOM 里没有 `.deskPort`（端口只在卡片移到画布后出现）。本次重叠/端口用例均在画布上成立；若设计意图是台内卡也能直接拖端口，需要产品确认。

### 4.4 视频节点职责

以「分镜卡 → 更多 → 批量生成分镜集合 → 生成视频节点」的真实 UI 生成第 2 镜视频节点，另手动插入一个视频节点：

| 检查 | 结果 | 实测 |
|---|---|---|
| 无提示词 textarea | 通过 | 0 |
| 无文件选择/上传/素材库入口 | 通过 | 0 |
| 无扩写/六段结构按钮 | 通过 | 0 |
| 只读显示「来自镜头 N」 | 通过 | `来自镜头 2 · 5 秒 · 16:9` |
| 只读显示「参考 N · 缺 N」 | 通过 | `参考 0 缺 2：林默、雨伞（可选）` |
| 只接端口 | 通过 | `.port.in=1`、`.port.out=1` |

证据：`t4_video_role.webm`、`t4_video_node.png`、`results/t4_result.json`。

### 4.5 主链路

流程：第 2 镜「拆出本镜」→ 生成视频节点 → 手动把独立提示词节点、素材节点分别拖端口连到视频节点 → 刷新 → 点击运行并拦截请求。

为验证不是「节点内残留输入」，刷新前把视频节点内部字段改成 `prompt="节点内残留提示词"`、`ref_image="C:/stale-residual.png"`。

| 检查 | 结果 | 实测 |
|---|---|---|
| 第 2 镜拆出独立提示词节点 | 通过 | `sbKey=S2`，文本可编辑 |
| 两条连线建立 | 通过 | `links=[提示词节点, mat-file]` |
| 刷新后连线仍在 | 通过 | 同上，`#lines path=6` |
| 命中 `POST /t/api/generate/video` | 通过 | 见下 |
| prompt 来自所连上游 | 通过 | `"第2镜独立改写：林默回头看一眼"`（≠ 残留值，≠ 分镜原文前值） |
| ref_image 来自所连素材节点 | 通过 | `"C:/assets/manual-lin.png"`（≠ `C:/stale-residual.png`） |
| `/t/api/preview-cmd` 与 generate 同源一致 | 通过 | 两个字段完全一致 |

请求体（实测）：

```json
// /t/api/preview-cmd  params
{"aspect":"16:9","mp":"0.5","seconds":5,"video_submode":"standard",
 "prompt":"第2镜独立改写：林默回头看一眼","ref_image":"C:/assets/manual-lin.png"}
// /t/api/generate/video
{"aspect":"16:9","mp":"0.5","seconds":5,"video_submode":"standard",
 "prompt":"第2镜独立改写：林默回头看一眼","ref_image":"C:/assets/manual-lin.png"}
```

证据：`t5_main_chain.webm`、`t5_main_chain.png`、`results/t5_result.json`。

### 4.6 旧台

| 检查 | 结果 |
|---|---|
| 新建入口不再提供旧大页签创作台（菜单仅：空白/创作台/视频/二阶段/图片 + 模板） | 通过 |
| 新建创作台一律 `deskSkeleton=true`，无旧版迁移条 | 通过 |
| 旧画布（无 `deskSkeleton`、有 `script/md/assets/links`）正常渲染，标注「旧版大页签创作台 · 数据原样保留」 | 通过 |
| 旧内容与连线保留 | 通过（`links:["lg-file"]`） |
| 复制工作空间后原画布逐字段未变 | 通过 |
| 仅在副本上迁移：生成剧本/分镜/素材三卡、`deskPlace=desk` | 通过 |
| 迁移不改 `script/md/assets/links`；剧本卡显示原内容 | 通过 |
| 原画布仍是旧版、卡片数 0 | 通过 |

证据：`t6_legacy.webm`、`t6_legacy_migrated.png`、`results/t6_result.json`。

---

## 5. e2e 回归（逐套件，不中途退出）

同一收集脚本分别跑基线与实现（`results/e2e_base.log`、`results/e2e_impl.log`）：

| 套件 | 基线 | 实现 | 判定 |
|---|---|---|---|
| glass | FAIL（10 节点手势 WebGL） | FAIL（同文案） | 已知基线波动 |
| shell-ui | FAIL（最窄视口未保存警告/入口） | FAIL（同文案） | 已知基线波动（320px overviewBtn） |
| dock | FAIL（bottom-1536 全部节点可用） | FAIL（同文案） | 已知基线波动（菜单 13 对 11） |
| import-retry | FAIL（文案 strict mode 双命中） | FAIL（同文案） | 已知基线波动 |
| preferences | FAIL（切页几何不变） | **FAIL（更早：桌面默认字号外观需滚动）** | **新回归 D2** |
| canvas-ui | **PASS 81 cases/773 assertions** | **FAIL（模板提示词与素材留白 <24px）** | **新回归 D1** |
| inspector / service / creation / history / take-compare / workspace / job-feedback / rendering / writer / submission / snapshots / recovery / day3 / review | PASS | PASS（用例与断言数完全一致） | 通过 |
| storage-recovery（专项） | PASS 12/146 | PASS 12/146 | 通过 |
| visual | FAIL（S01 基线加载即写盘 0 次） | FAIL（同文案） | 基线同样失败，非本次回归 |

> 收集器里 `storage-recovery.spec.mjs` 在主列表中的 FAIL 是重复调用的采集脚本现象；专项单独运行两版均 12/146 通过。

---

## 6. 缺陷 / 回归清单

### D1（P1，确定性回归）全局拖动条改为流内 12px，压缩画布模板间距

> 复测状态：**已修复**。fix1 中提示词节点高度恢复 222px，模板间距 34px（≥24），拖动条与标题不重叠、拖标题不移动；详见 §11.2。

- 位置：`styles/studio-desk.css` 第 1861–1875 行（`#cards article > .dragBand { position:relative; height:12px; ... }`，按 `89b3ce4` 树）
- 现象：默认「Tela 视频」模板中提示词节点高度 222→234px，与素材节点间距 34→22px，低于仓库 e2e 断言 `gap >= 24`。
- 复现：`node tests/e2e/run.mjs`（或单独 canvas-ui 套件），实现版 3/3 失败，基线 2/2 通过。
- 影响：默认模板视觉拥挤；仓库自带 canvas-ui 套件从 81 用例通过变为首个用例即失败。
- 建议：保留「拖动条不压标题」的目标，但不要给所有卡片增加 12px 流内高度（或在模板/节点间距上补偿）。

### D2（P1，确定性回归）设置-外观三段式布局在 1366×768 默认字号下溢出，需滚动

> 复测状态：**已修复**。fix1 后 `#appearance` 在 1366×768 与 1024×768 均 `scrollHeight=clientHeight=578`，溢出 0；preferences 5 用例 / 170 断言全通过；详见 §11.3。

- 位置：`js/app.js` 第 5986–6040 行（外观页拆成三个 `prefGroup`）、`styles/studio-desk.css` 第 1877–1893 行（`#appearance .prefGroup { grid-column:1/-1 }`），按 `89b3ce4` 树
- 实测：`#appearance` `scrollHeight=1020`、`clientHeight=578`，溢出 **442px**；基线为 578/578（无溢出）。
- 复现：1366×768 打开设置 → 外观；实现版 preferences 套件在「桌面默认字号无需滚动即可使用外观快捷操作」失败，基线该断言通过（基线失败点在更后面的几何用例）。
- 影响：常用外观快捷操作不再首屏可见；e2e 新失败点。
- 说明：与已知基线「preferences 几何 54 vs 44」不是同一断言，属新增。

### D3（P3，仓库卫生）补丁/分支误提交二进制附件

> 复测状态：**已修复**。fix1 树中 `.attachments` 路径与 `*.zip` 计数均为 0，`.gitignore` 新增 `.attachments/**/*.zip`；详见 §11.4。

- 路径：`.attachments/file__1s0f5.eq55j92-509bc57b/file__1s0f5.eq55j92_Tela Canvas · 创作台重构线框图.zip`（49,667 字节）
- 内容：`design/TelaCanvas-创作台重构设计.md`（66KB）+ `design/wireframe.html`（99KB）；未被前端引用、未被脚本执行。
- 影响：产品树混入设计附件；补丁交接体积增大、存在素材/文档外泄风险。建议从分支移除（本报告不做代码改动）。

### 观察项（不计缺陷）

- O1：台内卡片 DOM 无 `.deskPort`，端口仅在卡片移到画布后渲染；与 P0-3 的画布重叠场景不冲突，需产品确认是否期望台内可连线。
- O2：创作台节点内部保留 `data-desk-host` 属性（不是 `#deskHost` 宿主叠层），P0-1 的 DOM 要求满足。
- O3：mock 宿主缺少 `/tools/config` 时前端会打 404 控制台日志；真实宿主有该端点，不计产品缺陷。

---

## 7. 实现者自述 vs 实际观测

| 项 | 实现者自述 | 实际观测 |
|---|---|---|
| JS 用例 | 338 | 338 通过（基线 333，+5 新用例） |
| Python 用例 | 254 | 254 通过（与基线相同） |
| 补丁 | 8 文件 +982/−52 | 一致，且树与 `89b3ce4` 完全一致 |
| P0 六项 | 未附截图/自测记录 | 六项均通过（本人录屏、DOM 测量、请求体） |
| e2e | 未声明 | canvas-ui、preferences 出现 2 处新回归（D1/D2） |

---

## 8. 未验证 / 环境差异

- Windows 10/11 真实 CanvasHost（17888、17891）未验（Linux 环境无法成立）。
- 真实 Studio 17860、Mie 17870/8191、SeedVR2 8192、模型、FFmpeg/Blender、PowerShell 启动链路未验。
- 云端只测 UI、DOM、端口、连线、`generate`/`preview-cmd` 请求体与模拟回包；未接本地 API、未下载/运行模型。
- 未验证多标签页并发写盘、真实素材导入上传。

---

## 9. 证据索引

| 文件 | 说明 |
|---|---|
| `evidence/t0_minimal_desk.webm` / `.png` | 最小用例录屏与截图 |
| `evidence/t1_desk_node.webm` / `_after_reload.png` | 创作台拖动/缩放/平移/出视口/刷新 |
| `evidence/t2_card_move.webm` / `t2_cards_back_in_desk.png` | 三卡移出/收回/拖回 |
| `evidence/t3_ports_overlap.webm` / `.png` | 端口抓取、两卡重叠、端口不被隐藏 |
| `evidence/t4_video_role.webm` / `t4_video_node.png` | 视频节点职责与只读来源 |
| `evidence/t5_main_chain.webm` / `.png` | 主链路、连线、请求体 |
| `evidence/t6_legacy.webm` / `t6_legacy_migrated.png` | 旧台兼容与副本迁移 |
| `evidence/e2e_prefs_impl_overflow.png` / `e2e_prefs_baseline.png` | D2 外观页溢出对比 |
| `results/t0..t6_result.json` | 每项检查的机器可读结果与 DOM 测量 |
| `results/e2e_impl.log` / `e2e_base.log` | e2e 逐套件收集输出 |
| `results/measure_gap.mjs` | D1 间距测量脚本 |

---

## 10. 交付判定

- 第一轮（`89b3ce4`）：**P0 六项通过，整体不通过**（D1、D2 两处确定性 e2e 回归）。
- 第二轮（`3d4faf1` / fix1）：**D1、D2、D3 全部修复；P0 六项与请求体回归通过；canvas-ui 81 用例 / 789 断言、preferences 5 用例 / 170 断言全通过。按功能与回归结果，本轮判定可交付。**
- 交付附带：更新后的过期 e2e 用例补丁 `verify-report/patches/canvas-ui-desk-card-test.patch`（仅测试代码）。
- 基线已知波动（glass、320px overviewBtn、菜单 13 对 11、import-retry 双命中、visual S01）与基线 preferences 几何问题单列，不计入 P0 缺陷；Windows 实机未验单列于 §8、§11.7。

---

## 11. 第二轮复测（fix1，2026-12-18）

### 11.1 版本与补丁核对

| 项 | 值 | 结果 |
|---|---|---|
| 分支 / HEAD | `feat/studio-desk-canvas-overnight` / `3d4faf1d4e8189ffe3ebcdfc3d69da473845ae2a` | 已 fetch |
| 补丁 | `phase0-canvas-fix1.patch`，66,174 字节 | sha256 `491016eee260d803e53423a37d7c9cb8f766ce0483641e02fe935677664fa497`，与给定一致 |
| `git apply --check` | 通过 | — |
| 应用结果 | 9 文件 +1026/−54 | 与实现侧声明一致 |
| 本地等价提交 | `c823dccc31621564c31f79e99cbbb70cc1c78ae8` | 树 `31a4956573c77ab5520342e68a5739506e032414`，与分支 HEAD 树完全相同 |

改动面：`js/app.js`、`js/board-graph.js`、`js/creation-desk.js`、`js/wires.js`、`styles/studio-desk.css`、`styles/setup-ui.css`、`.gitignore`、`tests/js/*`（2 个）。本轮只改测试用例，未改任何产品代码。

### 11.2 D1 复验（间距 / 拖动条）

| 检查 | 结果 | 实测（1366×768） |
|---|---|---|
| 提示词/素材间距 ≥24 且不重叠 | 通过 | `gap=34`，提示词节点高 `222`，素材 `top=256`（与基线一致） |
| 拖动条与标题不重叠 | 通过 | 拖动条 `13.44px`（12×fit1.12），底部 179.04 < 标题顶部 181.28 |
| 不穿透/不抢点击 | 通过 | 标题中心 `elementFromPoint` 命中 `.title`，不是 `.dragBand` |
| 拖标题不移动、拖拖动条移动 | 通过 | 拖标题后坐标 `(0,0)` 不变；拖拖动条后 `(44.64,26.79)` |
| 两张卡重叠时后方拖动条不抢点击 | 通过 | 重叠点命中前卡正文，`hitBand=false`，点击后选中前卡且后卡坐标不变 |

证据：`evidence/r2/r2_d1_dash.webm`、`r2_d1_storyboard.png`、`results/r2_measure.json`、`results/r2_core.json`。

### 11.3 D2 复验（外观页溢出）

| 分辨率 | 结果 | `#appearance` scrollHeight / clientHeight / 溢出 | 页签行数 |
|---|---|---|---|
| 1366×768 | 通过 | 578 / 578 / **0** | 1 |
| 1024×768 | 通过 | 578 / 578 / **0** | 1 |

`preferences` 套件：**5 用例 / 170 断言全通过**（基线在同一套件存在已知几何失败，fix1 已不受影响）。

证据：`evidence/r2/r2_prefs_1366.png`、`r2_prefs_1024_appearance.png`、`results/r2_measure.json`。

### 11.4 D3 复验（附件 ZIP）

- `git ls-tree -r HEAD` 中 `attachments` 计数 **0**，`*.zip` 计数 **0**；工作树无残留 ZIP。
- `.gitignore` 新增 `.attachments/**/*.zip`，后续误提交会被忽略。
- 本轮 9 个文件全部为代码/样式/测试/忽略规则，无二进制附件。

### 11.5 canvas-ui「剧本与素材是独立节点…」断言判定与更新

**判定：原断言已过期。** 依据用户给出的新架构：

1. 创作台本体是普通画布节点；
2. 台内卡片渲染在创作台节点内部，只有移到画布后才成为 `#cards` 下的节点；
3. 移出/收回必须保留原 ID、数据、归属与连线。

原用例要求台内卡直接是 `#cards article.script`，把「独立节点」误解为「必须直接挂在 #cards」，与第 1、2 条冲突。第一轮 T2 已实测移出/收回保留全部字段，因此不改实现、改为按新架构断言。

更新内容（未删除覆盖，仅改写并扩充同一用例）：

- 台内：卡在 `article.story` 内、保留节点 ID、`data-docked="node"`、卡头为「剧本」、节点菜单存在、`owner=创作台`、`links=[创作台]`；
- 素材：素材卡仍在台内，标题/来源/两个动作/五类添加菜单照旧；
- 移出：同一 ID 变为 `#cards > article.script`，台内不再有该卡，`owner/links/script` 不变，外层标题不重复；
- 收回：回到台内、同 ID、`#cards article.script` 计数 0，`owner/links/script` 再次核对不变。

| 指标 | 改前（fix1 原用例） | 改后 |
|---|---|---|
| canvas-ui 用例数 | 81（跑到第 67 个失败） | **81（全通过）** |
| canvas-ui 断言数 | 中断，未统计完 | **789** |
| 与基线（81/773）对比 | 第 67 个失败 | 全通过，断言 +16 |

- 用例补丁：`patches/canvas-ui-desk-card-test.patch`（78 行，仅 `tests/e2e/canvas-ui.spec.mjs`）。
- 改前失败记录：`results/canvasui_before_edit.log`（66 个 PASS 后在该用例等待 `#cards article.script` 超时）。

### 11.6 三处旁改复验

| 旁改 | 结果 | 实测 |
|---|---|---|
| 台内卡恢复 `data-docked="node"` | 通过 | 台内剧本/分镜/素材卡均为 `node`；移出后内部卡为 `canvas`，外层为 `#cards` 的 `article` |
| 分镜卡 660 不溢出 | 通过 | 卡宽 800，`scrollWidth=clientWidth=800`；主表宽 789（`min-width:660`），无横向溢出 |
| 940 详情表可横向滚动 | 通过 | 详情 `.shotTableWrap` 可视 800、`scrollWidth=940`，`overflow-x:auto`；表宽 940、`min-width:940px` |
| 1024 宽创作台默认 720 | 通过 | 新建节点 `width=720`，`offsetWidth=720` |

证据：`evidence/r2/r2_storyboard_660_940.png`、`r2_d1_storyboard.png`、`r2_prefs_1024.png`、`results/r2_measure.json`。

### 11.7 P0 回归与套件

P0 六项 + 最小用例在 fix1 上重跑，13 项检查全部通过：

| 回归项 | 结果 | 关键实测 |
|---|---|---|
| 最小用例（新建→手动剧本卡→保存→刷新） | 通过 | 同 ID、`deskPlace=desk`、`data-docked=node`；8 个 CSS 全 200 |
| 三卡移出/收回 | 通过 | ID/owner/links/script/md/assets 逐字段不变；移出 `article`、收回 `section` |
| 拖标题出台/拖回 | 通过 | `deskPlace: canvas → desk`，回到台内 |
| 端口/重叠 | 通过 | 各 2 端口、可抓（paths 4→6）、重叠不抢点击 |
| 视频节点职责 | 通过 | 0 textarea/上传/素材库/扩写；`来自镜头 2`、`参考 0 缺 2`；2 端口 |
| 主链路 | 通过 | 刷新后两连线仍在；`prompt=第2镜独立改写…`、`ref_image=C:/assets/manual-lin.png`，未被节点内残留值污染；preview 与 generate 一致 |
| 旧台副本迁移 | 通过 | 副本 3 卡、内容/连线保留；原画布仍为旧版且 0 卡 |

套件：

| 套件 | 基线 `5aaac19` | fix1 `3d4faf1` | 差异 |
|---|---|---|---|
| tests/js | 333 / 0 | **338 / 0** | +5（补丁新增用例） |
| tests/py | 254 / 0 | **254 / 0** | 无 |
| canvas-ui | 81 / 773 | **81 / 789** | 全通过；断言 +16（更新用例） |
| preferences | 失败（基线几何） | **5 / 170 通过** | 修复 |

全量 e2e（逐套件收集，两版同环境）：

| 套件 | 基线 | fix1 | 判定 |
|---|---|---|---|
| glass | FAIL | FAIL（同文案） | 已知基线波动 |
| shell-ui | FAIL | FAIL（同文案） | 已知基线波动 |
| dock | FAIL | FAIL（同文案） | 已知基线波动 |
| import-retry | FAIL | FAIL（同文案） | 已知基线波动 |
| visual S01 | FAIL 10/31 | FAIL 10/31（同文案） | 基线同样失败 |
| preferences | FAIL | **OK 5/170** | 修复 |
| canvas-ui | OK 81/773 | **OK 81/789** | 通过（用例已更新） |
| 其余 13 套件 + storage-recovery | OK | OK，用例/断言数完全一致 | 无回归 |

证据：`results/r2_core.json`、`results/e2e2_impl.log`、`results/e2e2_base.log`。

### 11.8 实现者自述 vs 实际观测

| 项 | 实现者自述 | 实际观测 |
|---|---|---|
| 补丁 | 9 文件 +1026/−54，树 `31a4956` | 完全一致，本地提交 `c823dcc` |
| D1 修复 | 已修 | 间距 34、拖动条不重叠不穿透、拖标题不移动 |
| D2 修复 | 已修 | 1366/1024 溢出均为 0；preferences 5/170 通过 |
| D3 修复 | 已修 | 树内 `.attachments` 与 `*.zip` 均为 0，`.gitignore` 已加规则 |
| data-docked | 恢复 `node` | 台内 `node`、画布 `canvas` |
| 分镜卡 660 / 940 | 已改 | 卡 800 无溢出，表 660；详情表 940 可横向滚动 |
| 1024 默认 720 | 已改 | `width=720`、`offsetWidth=720` |
| canvas-ui 失败用例 | 交由验收判定 | 判定为过期，已改写用例（未删覆盖），81/789 通过 |

### 11.9 新增证据索引

| 文件 | 说明 |
|---|---|
| `evidence/r2/r2_d1_dash.webm` | D1 间距、拖动条、拖标题/拖条行为 |
| `evidence/r2/r2_d1_storyboard.png` | 台内卡与移出后的画布卡、连线 |
| `evidence/r2/r2_storyboard_660_940.png` | 分镜卡主表（660）与 940 详情表横向滚动 |
| `evidence/r2/r2_prefs_1366.png` / `r2_prefs_1024_appearance.png` | D2 两种分辨率外观页（无滚动） |
| `evidence/r2/r2_prefs_1024.png` | 1024 宽下新建创作台默认 720 |
| `evidence/r2/r2_t0_minimal.webm` | 最小用例回归 |
| `evidence/r2/r2_t2_cards.webm` | 三卡移出/收回/拖回 |
| `evidence/r2/r2_t3_ports.webm` | 端口、重叠、拖动条不抢点击 |
| `evidence/r2/r2_t5_chain.webm` | 主链路与请求体 |
| `evidence/r2/r2_t6_legacy.webm` | 旧台副本迁移 |
| `results/r2_measure.json` / `r2_core.json` | 本轮全部机器可读测量/检查 |
| `results/e2e2_impl.log` / `e2e2_base.log` | 两版全量 e2e 对照 |
| `patches/canvas-ui-desk-card-test.patch` | 过期用例更新补丁（仅测试代码） |

### 11.10 本轮未验证

- **Windows 未验**：真实 CanvasHost（17888/17891）、PowerShell 启动、FFmpeg/Blender、nvidia-smi 均未运行。
- 真实 Studio/Mie/SeedVR2 与模型生成未验；仍为模拟回包。
- 未验证真实鼠标拖拽在 Windows 高 DPI 下的像素差异（Linux/Chrome 157 下已验）。

---

## 12. P1 独立验收（`e07adb3`，2026-12-18）

### 12.1 版本、补丁与测试补丁

| 项 | 值 | 结果 |
|---|---|---|
| 分支 / HEAD | `feat/studio-desk-canvas-overnight` / `e07adb3f8d3d6980eb4230ef0b6a6cd5838d1380` | 已 fetch |
| P1 补丁 | `phase1-canvas-e07adb3.patch`，83,438 字节 | sha256 `e7efdccca7f106a2ba8edd216432c7494ce368f67e8bcb111f8636bcbc53a8ce`，一致 |
| 应用结果 | 13 文件 +1286/−80 | 与声明一致 |
| 本地等价提交 | `aa7ba01`（P1）→ 其上再叠测试提交 | 树 `34a441520acc526b4526dba56ab0177ce6d00328`，与分支 HEAD 树相同 |
| 最终测试补丁 | `canvas-ui-p1-test.patch`，**8,784 字节** | sha256 `05431fba46c6966c861a5202376714070c94e85b163792e7c3d9e62d6bc7e380`；在干净 `e07adb3` `git apply --check` 通过 |
| 共享路径 | `/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/handoff/canvas-ui-p1-test.patch` | 已写入 |

### 12.2 验收 1：空台入口少

实测（新建创作台后）：

- `.deskCard = 0`、`[data-work="auto"] = 0`、`.shotTable = 0`；
- 唯一主输入 `[data-input="desk-chat"] = 1`；
- 素材入口只剩 **1 个** `.deskMatChip`，文案「选择类型」；点击弹出「图像/视频/音频/文本/3D」五类菜单；
- `.deskManualCreate = 1`、`.deskManualBar = 1`（折叠手册可展开为静态说明）；
- 先手动建分镜卡时只有分镜卡（剧本 0），再建剧本卡后两卡并存 → **不强制顺序**。

结论：通过。证据 `evidence/p1/p1_empty_desk.webm`。

### 12.3 验收 2：长文可读（1024 宽 / 85% / 22px / 深浅）

| 指标（1024×768，z=0.85） | 浅色 | 深色 |
|---|---|---|
| `--size` / 主界面工具栏字号 | `22px` / 14→**20px** | 同 |
| 正文计算字号 / 屏幕实际字号 | 22px / **18.7px** | 同 |
| 行高 / 行高比 | 39.6px / **1.8** | 同 |
| 正文宽度 / 每行字数 | 686px / **约 31 字** | 同 |
| 正文 / 台面 / 页面横向溢出 | 0 / 0 / 0 | 0 / 0 / 0 |

结论：22px 真实放大了主界面与正文（html 根字号本身仍为 16px，放大通过 `--size` 作用于 UI 与正文）；深浅两种模式下字号、行高、每行字数、无横向溢出均成立。证据 `p1_long_light.png`、`p1_long_dark.png`、`p1_longtext.webm`。

### 12.4 验收 3：分镜一行一镜

4 镜、每镜长提示词：

- 行数 **4**，四行行高完全一致（屏幕 37.4px，逻辑 44px）；
- 提示词预览单行（屏幕 28.9px / 逻辑 34px），`scrollHeight ≤ clientHeight`，不撑高；
- 表格宽 675 < 台面 720，`deskTableWrap` 横向溢出 0。

结论：通过。

### 12.5 验收 4：素材只在明确确认后更新目标镜

- 弹窗 4 个镜头可选；选第 3 镜确认后四镜状态 `[false,true,false,false]` —— **只改第 3 镜**；
- 取消后 MD 与确认前完全一致；
- 第 3 镜再次打开被标记「已含此素材」且 radio disabled；
- 四镜都已含该素材时不再弹窗，提示「都已写上」，旧绑定不变；
- 参考/连线快照前后一致。

结论：通过。证据 `p1_asset_confirm.webm`。

### 12.6 验收 5：设置分组与主题卡网格

| 分辨率 | 分组 | 主题卡 | 网格 | `#appearance` 溢出 |
|---|---|---|---|---|
| 1366×768 | theme / canvas / advanced | 7 | 3 列 + 4 列 | 0 |
| 1024×768 | theme / canvas / advanced | 7 | 3 列 + 4 列 | 0 |

- 主题列表与基线逐项一致（7 个 palette，未删改）；
- 字号 20、暗色、工具栏左、标题拖动、纯色背景设置后刷新仍保留（`--size=20px`、`scheme=dark`、`dock=left`、`grab=title`、`background=plain`）。

结论：通过。证据 `p1_settings_1366.png`、`p1_settings_1024.png`。

### 12.7 验收 6：P0 回归

实测通过：台内卡移出/收回 ID/数据/归属/连线逐字段不变；端口各 2 个可抓（临时连线）；重叠点命中前卡正文、拖动条不抢点击；视频节点无 textarea/上传、只读「来自镜头 2」、2 端口；旧台正常渲染迁移入口且旧剧本/MD 保留。叠加 canvas-ui 81 用例全通过。

### 12.8 验收 7：主链路 + 请求拦截

空台新建 → 剧本/四镜（MD 种子）→ 素材确认到第 2 镜 `[false,true,false,false]` → 拆第 2 镜 → 生成视频节点 → 手动连提示词节点与素材节点 → 刷新：

- 刷新后连线仍在（`links` 含提示词与素材，`#lines path=6`）；
- 写入节点内残留 `prompt/ref_image` 后再运行；
- 拦截结果：`generate` 与 `preview-cmd` 的 `prompt` 均为「第2镜独立改写：林默回头看一眼」，`ref_image` 均为 `C:/assets/lin.png`，**未使用残留值**，两者同源一致。

结论：通过。证据 `p1_chain.webm`。

### 12.9 验收 8：套件对比

| 套件 | 基线 `5aaac19` | fix1 `3d4faf1` | P1 `e07adb3` |
|---|---|---|---|
| tests/js | 333 / 0 | 338 / 0 | **341 / 0**（+8 相对基线，含 P1 新用例） |
| tests/py | 254 / 0 | 254 / 0 | **254 / 0** |
| canvas-ui | 81 / 773 | 81 / 789 | **81 / 793 全通过** |
| preferences | 失败（基线几何） | 5 / 170 | **5 / 170 全通过** |

### 12.10 用例增删说明

- **改写**「空创作台只显示手册条、输入框和一排素材接口」→「…选择类型与手动创建」：按 P1「空台入口少」，断言 1 个「选择类型」菜单可展开五类素材、保留手动创建、无平铺 chip；覆盖未减少。
- **新增**在「分镜表控件等高可点」用例开头先点「适应画布」：P1 台面变高后分镜表在 1440×900 初始视口外，原断言会把「视口外」误判为遮挡；适配后仍逐控件做命中检测（实测全部命中），属用例环境适配，非产品缺陷。
- 上一轮更新的台内卡用例保留（台内 ID/归属/连线 → 移出 `#cards` → 收回数据不变）。
- 用例数不变（canvas-ui 81），断言 773 → **793**。最终补丁仅改 `tests/e2e/canvas-ui.spec.mjs`。

### 12.11 缺陷与观察

- **无阻塞缺陷**。
- 观察 O4：P1 默认台面更高，1440×900 下分镜表可能落在初始视口外，需要平移/适应画布才能看到；不影响功能，已通过用例适配覆盖。
- 观察 O5：字号设置通过 `--size` 放大 UI（工具栏 14→20px），`html` 根字号仍为 16px；「22px 真的放大主界面」成立。

### 12.12 实现者自述 vs 实际观测

| 项 | 实现者自述 | 实际观测 |
|---|---|---|
| 补丁 | 83,438 字节 / 13 文件 +1286−80 / 树 34a4415 | 完全一致 |
| 空台入口 | 五类 chip 收成「选择类型」 | 1 个菜单 chip，五类菜单完整 |
| 长文 22px | 可读 | 主界面 20px、正文 22px、行高 1.8、每行约 31 字、0 溢出 |
| 分镜一行一镜 | 已改 | 4 行等高、预览单行、无横向溢出 |
| 素材确认 | 只更目标镜 | 只改第 3 镜；取消/重复/无目标均保留旧绑定 |
| 设置分组/网格 | 已改 | 两组 7 卡网格，1366/1024 溢出 0，主题与设置未删改 |
| 测试补丁 | 由验收提供 | 8,784 字节，`05431f…e380`，干净 e07adb3 可应用 |

### 12.13 P1 证据索引

| 文件 | 说明 |
|---|---|
| `evidence/p1/p1_empty_desk.webm` | 空台入口与按需创建 |
| `evidence/p1/p1_long_light.png` / `p1_long_dark.png` / `p1_longtext.webm` | 22px / 0.85 / 深浅长文 |
| `evidence/p1/p1_asset_confirm.webm` | 素材确认、取消、重复、无目标 |
| `evidence/p1/p1_settings_1366.png` / `p1_settings_1024.png` | 设置分组与主题网格 |
| `evidence/p1/p1_chain.webm` | 主链路与请求拦截 |
| `evidence/p1/p1_p0_regression.webm` | P0 回归 |
| `results/p1/p1_checks.json` / `p1_chain.json` | 全部机器可读测量与请求体 |
| `patches/canvas-ui-p1-test.patch` | 最终测试补丁（8,784 字节） |

### 12.14 P1 未验证

- **Windows 未验**：17888/17891 实机、PowerShell、FFmpeg/Blender、nvidia-smi 未运行。
- 真实 Studio/Mie/SeedVR2、模型生成未验；仍为模拟回包。
- 剧本→四镜的 AI 生成步骤未真实调用（云端 mock），四镜由 MD 种子提供；拆镜、素材确认、连线、刷新、请求体均为真实 UI。

## 13. P1 视觉修复独立复验（`31601a0`，2026-12-18）

### 13.1 版本、补丁与交接核对

| 项 | 值 | 结果 |
|---|---|---|
| 分支 / HEAD | `feat/studio-desk-canvas-overnight` / `31601a0a0b9d7633a4655f75d375175f795207db` | 已 fetch，独立 worktree `/tmp/verify/branch-head` |
| 补丁 | `p1-visual-fix1.patch`，**110,855 字节** | sha256 `b0ef5b92c1679b178ec18ff29ca78b33059f59c77331758b63e36fca1ed2f8b3`，与声明一致 |
| `git apply --check` | 通过 | — |
| 应用结果 | **15 文件 +1658/−126** | 与声明一致 |
| 应用后树 | `ee6993532a90b28e547d466c88f4318762f148de` | 与声明一致 |
| 与分支 HEAD 对比 | tree 完全相同（`git diff 31601a0` 为空） | 补丁＝`5aaac19`→`31601a0` 的完整差异 |
| 分支内测试提交 | `8429bee`「应用 P1 最终画布用例补丁」 | 与我上一轮的 `canvas-ui-p1-test.patch` 逐行一致（69 插入 / 11 删除） |

环境：Linux 云端，Node v22.23.4，Python 3.13.5（venv aiohttp 3.14.3），Chrome 157.0.8103.38（`/opt/google/chrome/chrome`），playwright-core 1.66.0；每次新建隔离 context，未触碰用户浏览器数据。**Windows 实机未验**。

### 13.2 套件对比（同一环境，先基线后实现）

| 套件 | 基线 `5aaac19` | P1 `e07adb3` | 视觉修复 `31601a0`（分支自带用例） | 视觉修复 + 本轮新增用例 |
|---|---|---|---|---|
| `tests/js`（node:test） | 333 / 0 | 341 / 0 | **343 / 0**（+2 原文级素材写入） | 343 / 0 |
| `tests/py`（unittest） | 254 / 0 | 254 / 0 | **254 / 0** | 254 / 0 |
| `canvas-ui` | 81 / 773 | 81 / 793 | **81 / 793 全通过** | **90 / 840 全通过** |
| `preferences` | 基线几何失败 | 5 / 170 | **5 / 170 全通过** | 5 / 170 |

命令：

```bash
node --test --test-reporter=spec tests/js/*.test.mjs
python -m unittest discover -s tests/py -p "test_*.py"
CHROME_PATH=/opt/google/chrome/chrome node tests/e2e/run.mjs   # 或逐套件运行器
```

### 13.3 P1-01…P1-11 独立测量结果

全部数字为本人用 DOM `getComputedStyle` / `getBoundingClientRect` 实测；`z` 取自 `#world` 的实际 scale。

| 项 | 要求 | 实测 | 结论 |
|---|---|---|---|
| P1-01 字号 | 22px：分镜正文 ≥16、表头 ≥14、卡标题 ≥18、次级动作 ≥13 | 正文 **19**、表头 **16**、卡标题 **19**、卡脚动作 **14**；16px 时 13/12/15/12 | 通过 |
| P1-01 缩放 | 85% 后不得出现 9–11px 表格文字 | 表内最小 **13px × 0.85 = 11.05px**（素材 pill），无 9–11px | 通过（临界但达标） |
| P1-01 密度 | 16px 不退化 | 4 行行高一致、屏幕 37.4px；表格 `min-width: 660px` 与 P1 记录一致 | 通过 |
| P1-02 溢出 | 所有 th/td `scrollWidth ≤ clientWidth` | 1600/1440/1024 各 35 个单元格，**0 溢出** | 通过 |
| P1-02 素材列 | 第一颗 pill 完整，第二项有 +N/可点提示 | `场景·站台` 完整落在 79px 单元格内；`+1`，title/aria「场景·站台、道具·雨伞」 | 通过 |
| P1-03 断行 | <760px 素材卡整宽单列 | 宽容器 516/1046（半列）；节点 700px 时素材卡 666 = 容器 666，左缘相同 | 通过 |
| P1-03 卡头/删除 | 卡头单行、删除 × 不断行 | 卡头高 36、`nowrap`、7 个子项同一行心；素材行高 65.8，删除按钮与行心同 Y、右缘在行内 | 通过 |
| P1-04 次级控件 | 22px ≥13，85% 后 ≥约 11 | 35 个样本最小 **13px**（有效 11.05）；可读性达标 | 通过 |
| P1-05 移出 | 整卡在视口、至少一个端口完整 | 1280×800 下卡片 `804..1264 × 126..337` 全在视口；两个 18×18 端口均在视口内且 `elementFromPoint` 命中 | 通过 |
| P1-05 已接入 | 与真实 links 一致 | links `["story"]` → `.port.in.is-linked`、title 含「已接入」；清空 links → 无已接入；恢复后重新点亮 | 通过 |
| P1-06 对比度 | 素材 pill ≥4.5 | pill 前景/背景 **5.52**；`+N` **6.90** | 通过 |
| P1-07 对比度 | 空台占位符 ≥4.5 | 输入框 placeholder **6.28**；「选择类型」入口 **4.87** | 通过 |
| P1-08 失败弹窗 | 内联错误、确认禁用、不保留旧列表 | 重复写入：弹窗内显示「镜头 1 已有这个素材，原素材绑定保持不变。」；`.assetTargetList` 被移除；确认按钮 disabled 且文案「无法写入」；MD 未变。未选目标分支同样内联报错并禁用 | 通过 |
| P1-09 设置三段 | 有可见分隔，1024/22px 快捷入口首屏可见 | 第 2/3 段标题上边线均 1px；两个快捷入口在 768 高视口内 `672..715`，`position: sticky`；无横向溢出 | 通过 |
| P1-11 拖动条 | 工具栏上/下都能拖 | 两种位置下拖动条中心命中 `story .dragBand`；实际拖动 96→186（逻辑 90，屏幕 90） | 通过 |

补充观察（非缺陷）：

- `#appearance` 在 1024/22px 下内容高 652 > 视口 578，但快捷入口吸底仍在首屏可点，符合本次目标。
- 台内最小字号为 `.deskAssetThumb`（角色小标签）11px、剧本块行内编辑下拉 12px；这些不在 P1-04 的「次级动作」集合内，列为观察项。

### 13.4 越界修正：确认素材只改目标镜

4 镜 MD（第 1 镜两条素材、第 2/3/4 镜带键），新增素材「车票」确认到第 3 镜：

- 变化镜头 `[3]`，第 1/2/4 镜 **整段字节完全一致**（含原有「场景·站台｜必需｜参考；道具·雨伞｜可选｜参考」原文）；
- 第 3 镜新增「- 素材：道具·车票｜必需｜参考｜1」；
- 全文无 `#2` 变体、无给其他镜头补 `｜1/｜2`；
- 所有节点 `links` 前后逐项一致。

结论：通过。证据 `evidence/p1v3/p1_10_confirm_shot3.png`、`results/p1v3/visual.json`。

### 13.5 P0 六项 + 主链路回归（`results/p1v3/regress.json`，26/26 通过）

| 项 | 实测 |
|---|---|
| P0-1 创作台节点化 | `#cards article.story`、`position:absolute`；`#deskLayer/#deskHost` 均为 0；拖动 40/96→160/156；z=0.8 时屏幕宽 576 = 720×0.8；刷新位置保留；无未捕获错误 |
| P0-2 卡片移出/收回 | 移出为 `#cards` article，ID/owner/links/script/md 不变；收回回台内同 ID、同数据；同 ID DOM 唯一 |
| P0-3 端口与重叠 | 剧本卡 2 个 18×18 端口可直接命中；拖端口进入连线态并出现「添加并连接下游」菜单；重叠点命中前卡内容（不落到后方拖动条）；端口不被遮挡 |
| P0-4 视频节点 | 无 textarea/文件选择/上传·扩写按钮；只读摘要「来自镜头 2 · 4 秒 · 16:9」；仅 1 in + 1 out |
| P0-6 旧台 | 旧画布渲染并标注「旧版大页签创作台 · 数据原样保留」；不自动建卡；迁移后三卡 `deskPlace=desk`，script/md/assets/links 逐字段不变 |
| 主链路 | 素材确认第 2 镜 → 拆第 2 镜 → 从提示词端口拖到空白画布选「视频」建节点并自动连上游 → 素材节点拖端口连入 → 刷新后 `links=[提示词节点, f1]`、`#lines path=6` |

拦截请求（`results/p1v3/requests.json`，运行时先写入节点内残留 `prompt=节点内残留提示词`、`ref_image=C:/stale-residual.png`）：

```json
// POST /t/api/preview-cmd
{"prompt":"第2镜：林默回头看一眼，雨落在旧车票上。","ref_image":"C:/assets/manual-lin.png"}
// POST /t/api/generate/video
{"prompt":"第2镜：林默回头看一眼，雨落在旧车票上。","ref_image":"C:/assets/manual-lin.png"}
```

`generate` 与 `preview-cmd` 均读取所连上游，未使用节点内残留值，两者同源一致。结论：通过。

### 13.6 用例增删说明与最终测试补丁

- 分支 `8429bee` 已原样包含我上一轮的 canvas-ui 最终 spec，本轮未改写既有用例。
- **新增 9 个 canvas-ui 回归用例**（7 段新增 + 工具栏循环 2 个）：
  1. 22px 字号放大正文/表头/标题/副动作，85% 缩放无 9–11px；
  2. 16px 保持原密度（13/12/15、行高一致、660px 表格）；
  3. 素材列首 pill 完整 + `+N` 完整提示，单元格不溢出；
  4. 素材确认失败内联报错、禁用确认、不保留旧列表；
  5. 素材确认只改目标镜、其他镜头字节一致；
  6. 卡片移出夹取视口、端口完整、已接入与 links 一致；
  7. 外观三段分隔 + 1024/22px 快捷入口吸底可见；
  8–9. 工具栏在上/下方时拖动条中心可拖。
- canvas-ui：81 → **90 用例**，793 → **840 断言**；新增断言 47 条。
- 测试补丁：`canvas-ui-p1-visual-test.patch`，**14,919 字节**，sha256 `f0e42fa45741b5729e12e387a3e5f0fbfbd2990e6ebf9c0d606eaf2d47b61da7`；已在干净 `31601a0` 上 `git apply --check` 通过，应用后 canvas-ui 90/840 全通过。
- 共享路径：`/trae/shared/agv2_0b57eda826c08071a3366f1b0f91ed20816ecd2b/handoff/canvas-ui-p1-visual-test.patch`。

### 13.7 实现者自述 vs 实际观测

| 项 | 实现者自述 | 实际观测 |
|---|---|---|
| 补丁 | 110,855 字节 / 15 文件 +1658−126 / 树 ee69935 | 完全一致，与分支 HEAD 树一致 |
| 字号 | 22px 下 19/16/19/14，16px 保持原密度 | 完全一致（19/16/19/14；16px 13/12/15/12） |
| 素材列 | 至少一颗完整 pill + `+N` 提示 | 一致；三档宽度 0 单元格溢出 |
| 素材卡 | <760px 单列、卡头单行、× 不换行 | 一致（700px 节点：卡 666=容器 666，卡头 36px 单行） |
| 对比度 | pill 与占位符 ≥4.5 | 5.52 / 6.90 / 6.28 / 4.87 |
| 确认失败 | 内联报错、禁用确认、不保留旧列表 | 一致（含未选目标分支） |
| 越界写入 | 只改目标镜，其他镜字节不变 | 一致（changed=[3]，其余逐字节相同） |
| 移出/端口 | 夹取视口、端口状态按 links | 一致（视口内、is-linked 随 links 双向变化） |
| 设置/工具栏 | 三段分隔、快捷入口吸底、上下都能拖 | 一致（分隔 1px；按钮 sticky 672–715；拖动 90px） |
| 测试 | 新增原文级用例（343 pass） | 一致：343 pass；另由验收新增 9 个 e2e 用例 |

### 13.8 未验证 / 环境差异

- **Windows 未验**：17888/17891 CanvasHost、PowerShell、FFmpeg/Blender、nvidia-smi 未运行。
- 真实 Studio 17860、Mie 17870/8191、SeedVR2 8192、模型生成未验；仍为模拟回包。
- AI 剧本生成步骤未真实调用（套件内 `/prod/ai` 模拟）；本轮四镜由 MD 种子提供，拆镜、素材确认、建节点、连线、刷新、请求体均为真实 UI。
- 未验证多标签页并发写盘、真实素材上传。

### 13.9 证据索引（本轮）

| 文件 | 说明 |
|---|---|
| `evidence/p1v3/p1v3_visual.webm` | 22px 分镜/素材 pill、设置吸底、确认失败、工具栏上方拖动条 |
| `evidence/p1v3/p1_01_font22.png` / `p1_01_font16.png` | 22px 与 16px 字号对照 |
| `evidence/p1v3/p1_02_table_1600/1440/1024.png` | 三档宽度素材列与表格 |
| `evidence/p1v3/p1_03_wide.png` / `p1_03_narrow.png` | 容器断行与 700px 单列 |
| `evidence/p1v3/p1_04_secondary.png` | 次级控件字号样本 |
| `evidence/p1v3/p1_05_moved.png` | 移出夹取与端口 |
| `evidence/p1v3/p1_07_empty_desk.png` | 空台占位符 |
| `evidence/p1v3/p1_08_confirm_error.png` | 确认失败内联错误 |
| `evidence/p1v3/p1_09_preferences_1024_22.png` | 1024/22px 设置三段与吸底入口 |
| `evidence/p1v3/p1_10_confirm_shot3.png` | 只写第 3 镜 |
| `evidence/p1v3/p1_11_band_top.png` / `p1_11_band_bottom.png` | 两种工具栏位置拖动条 |
| `evidence/p1v3/p0_*.png` / `chain_run.png` | P0 与主链路 |
| `results/p1v3/visual.json` | 52 项视觉测量原始值 |
| `results/p1v3/regress.json` | 26 项 P0/主链路回归 |
| `results/p1v3/requests.json` | `preview-cmd` 与 `generate/video` 请求体 |
| `patches/canvas-ui-p1-visual-test.patch` | 新增 9 用例，14,919 字节 |

## 14. 最终候选版独立验收（`ffe368e`，2026-12-18）

### 14.1 版本与补丁交接

| 项 | 值 | 结果 |
|---|---|---|
| 分支 / HEAD | `feat/studio-desk-canvas-overnight` / `ffe368e94007414733f88d7a2ade552929ee8522` | 已 fetch |
| 补丁 | `phase-final.patch`，**137,401 字节** | sha256 `e38bb1c5f2fa705484db89b20dabe43ccf807da4d975baf2aa73707dd2b62e83`，一致 |
| `git apply --check` | 通过 | — |
| 应用结果 | **15 文件 +2134/−127** | 与声明一致 |
| 应用后树 | `48065589677da3e8ba5befc0cfbd01af225fd97f` | 与声明一致；与分支 HEAD 树相同 |
| 分支内 e2e 用例 | `tests/e2e/canvas-ui.spec.mjs` | 与我上一轮导出的 `canvas-ui-p1-visual-test.patch` 应用结果**逐字节一致** |

### 14.2 套件结果

| 套件 | 上一版 `31601a0` | 最终 `ffe368e` |
|---|---|---|
| `tests/js` | 343 / 0 | **343 / 0** |
| `tests/py` | 254 / 0 | **254 / 0** |
| `canvas-ui` | 90 / 840（加验收用例） | **90 / 840 全通过**（用例已随补丁进入分支） |
| `preferences` | 5 / 170 | **5 / 170 全通过** |

### 14.3 重点 1：表格最小宽 660 / 675 与 P1-02

1024×768、85% 画布缩放、22px 字号、第 1 镜两条素材：

| 检查 | 实测 | 结论 |
|---|---|---|
| 22px 表格 `min-width` | **675px**（`clamp(660, 660+(22−16)×2.5, 675)`） | 通过 |
| 分镜表容器横向滚动 | `scrollWidth 675 = clientWidth 675`，表格屏幕宽 573.75 = 675×0.85 | **无横向滚动** |
| 所有 th/td `scrollWidth ≤ clientWidth` | 35 个单元格，**0 溢出** | 通过 |
| 素材列第一颗 pill | `场景·站台` 完整落在单元格内（未被裁切） | 通过 |
| `+N` | 已是 `<button>`（`cursor:pointer`、title「本镜全部素材：场景·站台、道具·雨伞」）；适应画布后中心命中自身，点击弹出菜单列出两条素材 | **可点** |
| 16px 表格最小宽 | **660px**，容器 675/675 无横向滚动 | 回到原密度 |

补充观察：1024/22px 初始视口下分镜表在折叠线以下（表格顶约 798 > 768），需「适应画布」或滚动后交互；与上一版观察 O4 一致，不是新回归。

### 14.4 重点 2：设置 footer 独立行

1024×768、22px：

| 检查 | 实测 | 结论 |
|---|---|---|
| 滚动区与 footer 关系 | `.prefScroll` 底 **647** < footer 顶 **664**，间距 17px | 不重叠 |
| footer 两枚按钮 | 「管理素材库」「新建 Ref 25 步 → SeedVR2」均在 `.prefScroll` 之外（`inScroll=false`），`position:sticky`，位于 664–707 首屏内 | 通过 |
| 「液态玻璃」 | `#prefGlass` 位于 619.3–662.9，中心 `elementFromPoint` 命中自身 | 不被 footer 盖住 |
| 首屏可见控件 | **14 个**（scheme、7 个主题卡、prefSize、prefDock、prefGrab、prefBackground、prefGlass），中心全部命中自身 | 通过 |
| 滚动到底 | 「自定义配色与动效」可命中；两枚 footer 按钮仍命中自身 | 通过 |

结论：footer 恢复 sticky 但已移出滚动区，不再覆盖内容；未回退上一版的问题。

### 14.5 P0 六项与主链路

| 项 | 实测 |
|---|---|
| P0-1 | `#cards article.story` 绝对定位；无 `#deskLayer/#deskHost`；拖动 40/96→140/146；z=0.8 时屏幕宽 864 = 1080×0.8；刷新位置保留；无未捕获错误 |
| P0-2 | 移出后为画布 article，ID/owner/links/md 不变；收回回台内同 ID、数据不变；同 ID DOM 唯一 |
| P0-3 | 剧本卡 2 个 18×18 端口直接命中；拖端口进入 `deskLinking` 并出现「添加并连接下游」菜单 |
| P0-4 | 视频节点无 textarea/文件输入；只读「来自镜头 2 · 4 秒 · 16:9」；1 in + 1 out |
| P0-6 | 旧台标注「旧版大页签创作台 · 数据原样保留」，不自动建卡；迁移后三卡台内，script/md/assets/links 不变 |
| 主链路 | 素材确认第 2 镜 → 拆第 2 镜 → 提示词端口拖空白建视频节点（自动连上游）→ 素材节点连入 → 刷新后 links 保留 → 运行拦截；节点内写入残留 `prompt/ref_image` 未被采用 |

请求体（`results/final/requests.json`）：

```json
// POST /t/api/preview-cmd
{"task":"video","params":{"aspect":"16:9","mp":"0.5","seconds":4,"video_submode":"standard",
 "prompt":"第2镜：林默回头看一眼，雨落在旧车票上。","ref_image":"C:/assets/manual-lin.png"}}
// POST /t/api/generate/video
{"aspect":"16:9","mp":"0.5","seconds":4,"video_submode":"standard",
 "prompt":"第2镜：林默回头看一眼，雨落在旧车票上。","ref_image":"C:/assets/manual-lin.png"}
```

`preview-cmd` 与 `generate/video` 同源一致，均读取所连上游。结论：通过。

### 14.6 用例与补丁

- 最终补丁已原样包含我上一轮的 9 个 canvas-ui 回归用例，本轮**无需再改用例**，未新增测试补丁。
- 断言：`results/final/final.json` 30 项，全部通过。

### 14.7 最终判定

- **P1 可出口（Linux 云端范围）**：本轮 30 项重点测量全部通过；上一版 52 项视觉测量与 26 项 P0/主链路结论未被推翻；四个套件全绿。
- 未发现阻塞缺陷，也未发现对 16px 密度、表格无横向滚动、素材 pill/+N、footer 不遮挡的回归。
- **Windows 未验（单列）**：17888/17891 实机 CanvasHost、PowerShell、FFmpeg/Blender、nvidia-smi、真实 Studio/Mie/SeedVR2 与模型生成链路未运行；云端仅验证 UI、DOM、连线与拦截请求，AI 剧本生成步骤为模拟回包。

### 14.8 证据索引（本轮）

| 文件 | 说明 |
|---|---|
| `evidence/final/final_table_1024_22.png` | 1024/85%/22px 分镜表、素材 pill 与 +N |
| `evidence/final/final_table_1024_16.png` | 16px 660px 表格对照 |
| `evidence/final/final_preferences_footer.png` | 滚动区与 footer 独立行、液态玻璃控件 |
| `evidence/final/final_p0.png` | 端口拖线与建链菜单 |
| `evidence/final/final_chain.png` | 主链路运行 |
| `evidence/final/final_legacy.png` | 旧台迁移 |
| `results/final/final.json` | 30 项测量原始值 |
| `results/final/requests.json` | `preview-cmd` 与 `generate/video` 请求体 |

## 15. 修订口径最终验收（`d1432b8`，2026-12-18）

### 15.1 版本与补丁

| 项 | 值 | 结果 |
|---|---|---|
| 分支 / HEAD | `feat/studio-desk-canvas-overnight` / `d1432b8394daf985917449b9c0ce68d01059c83a` | 已 fetch |
| 补丁 | `p1-visual-fix6.patch`，**142,308 字节** | sha256 `bf95bfd6516256ad7837271c389c23abb3043d7a03eb1fd6266258b8b30e6da6`，一致 |
| `git apply --check` | 通过 | — |
| 应用结果 | **15 文件 +2244/−127** | 与声明一致 |
| 应用后树 | `438174373a170c8781dfcd40d98b9cbed97cba36` | 与声明一致；与分支 HEAD 树相同 |

### 15.2 套件

| 套件 | 结果 |
|---|---|
| `tests/js` | **343 / 0** |
| `tests/py` | **254 / 0** |
| `canvas-ui` | **90 用例 / 840 断言全通过** |
| `preferences` | **5 用例 / 170 断言全通过** |

### 15.3 1024/85/22 多卡移出（两种顺序 × 深浅色）

每格为独立 context；先移第一张（保持 85%），再移第二张（触发整组适配）。四组结果一致：

| 组合 | 实际缩放 | 第二张 toast | 两张卡矩形（屏幕） |
|---|---|---|---|
| dark script→storyboard | **0.8267** | 创作台下方（已适配到 83%，可手动恢复） | `16,188.7–396.3,379.8` / `412.8,188.7–1008,691` |
| dark storyboard→script | **0.8267** | 创作台下方（已适配到 83%，可手动恢复） | `627.7,188.7–1008,379.8` / `16,188.7–611.2,691` |
| light script→storyboard | **0.8267** | 同上 | 同上 |
| light storyboard→script | **0.8267** | 同上 | 同上 |

四组均满足：

- 两张卡 `left/top/right/bottom` 全在 1024×768 视口内；
- 两卡交叠面积 **0**；卡片与创作台交叠面积 **0**（台面允许移出视口，但不被卡片压住）；
- **4 个端口**（每卡 in/out）全部在视口内且 `elementFromPoint` 命中自身；
- `#lines` 已挂载、可见，4 条连线（两张卡各连创作台）；
- 第一张 toast 为「落在创作台右侧（已平移画布，缩放保持 85%）」；第二张触发适配并明示「已适配到 83%，可手动恢复」；
- 无未捕获错误。

### 15.4 900×500 压力视口

| 检查 | 实测 |
|---|---|
| 缩放 | 两种顺序均停在 **0.78**（下限），toast「已适配到 78%，可手动恢复」 |
| 顶部 | 两卡 top 均 **126** = 工具栏 56 + padTop 70，对齐顶部区域 |
| 端口 | toast 消失后每张卡至少 1 个端口可见可命中（每卡 in 均在；其中一张卡的 out 在视口内可命中） |
| 提示 | 「当前视口放不下整组，已对齐顶部并保留端口」明确出现 |
| 重叠 | 两卡交叠 0、与台面交叠 0 |

非阻塞限制（已记录，不判缺陷）：

- 0.78 下整组宽 936px > 可用 868px，最右侧 out 端口被裁切约 44px（toast 已明示「当前视口放不下整组」）；
- 适配 toast（450×113，居中）显示期间会短暂盖住第二张卡的内端口，toast 消失后恢复可命中；
- 900×500 是修订口径中的压力尺寸，初始验收条件仍为 1024/85/22。

### 15.5 P0 与主链路

| 检查 | 实测 |
|---|---|
| P0 移出 | 剧本卡成为画布 article，ID / owner / links `["story"]` / script / md 不变 |
| P0 收回 | 回到台内同 ID、`ids=1`、数据与连线不变 |
| 主链路 | 素材确认第 2 镜 → 拆第 2 镜 → 端口拖空白建视频节点 → 素材节点连入 → 刷新后 links 保留 → 运行拦截 |
| 请求 | `preview-cmd` 与 `generate/video` 的 `prompt` 均为「第2镜：林默回头看一眼。」，`ref_image` 均为 `C:/assets/manual-lin.png`，同源一致；节点内残留值未被使用 |

### 15.6 最终判定

- **P1 可出口。** 修订口径下 1024/85/22 的两种移出顺序、深浅色均满足「两张卡完整可见、互不重叠、不压台面、四端口与连线可见、实际缩放 0.8267 且有明示 toast」。
- 900×500 达到 0.78 下限、顶部对齐、提示明确；最右端口裁切与 toast 短暂遮挡已作为已知限制记录，属压力视口的容量边界，不构成回归。
- 四套件全绿；P0 移出/收回与主链路拦截请求通过；本轮只测不改产品代码，无需调整用例。

### 15.7 证据索引（本轮）

| 文件 | 说明 |
|---|---|
| `evidence/final6/multi_dark-script-storyboard.png` | 深色、先剧本后分镜 |
| `evidence/final6/multi_dark-storyboard-script.png` | 深色、先分镜后剧本 |
| `evidence/final6/multi_light-script-storyboard.png` | 浅色、先剧本后分镜 |
| `evidence/final6/multi_light-storyboard-script.png` | 浅色、先分镜后剧本 |
| `evidence/final6/small_script-storyboard.png` / `_after_toast.png` | 900×500（含 toast 与消失后） |
| `evidence/final6/small_storyboard-script.png` / `_after_toast.png` | 900×500 反向顺序 |
| `evidence/final6/p0_roundtrip.png` | 移出/收回 |
| `evidence/final6/chain_run.png` | 主链路运行 |
| `results/final6/final6.json` | 45 项检查 + 2 条观察 |
| `results/final6/requests.json` | `preview-cmd` 与 `generate/video` 请求体 |
