# Tela Canvas 创作台 P0 节点化 · 独立验收报告

- 验收人：测试工程师（独立复测，只测不改产品代码；经用户授权更新过期 e2e 用例）
- 日期：2026-12-17（第一轮）、2026-12-18（fix1 / P1 复测）
- 结论（P1 `e07adb3`）：**验收 1–8 全部通过，未发现产品缺陷；新增测试补丁 8,784 字节；canvas-ui 81 用例 / 793 断言、preferences 5 / 170、tests/js 341、tests/py 254 全通过。**
- 历史结论：第一轮 `89b3ce4` P0 六项通过但有 D1/D2 回归；fix1 `3d4faf1` 修复后通过。记录保留在 §1–§11。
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
