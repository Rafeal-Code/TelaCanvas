# Tela Canvas 创作台 P0 节点化 · 独立验收报告

- 验收人：测试工程师（独立复测，只测不改）
- 日期：2026-12-17
- 结论：**P0 六项功能全部通过；但同一补丁引入 2 处确定性 e2e 回归（画布模板间距、设置-外观页溢出），按团队规则不判定为可交付。**
- 未验证：Windows 实机 CanvasHost（17888）、真实 Studio/Mie/SeedVR2、模型生成与 FFmpeg/Blender 链路 —— 本环境为 Linux 云端，仅验证前端 UI、DOM、连线与请求体。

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

- 位置：`styles/studio-desk.css` 第 1861–1875 行（`#cards article > .dragBand { position:relative; height:12px; ... }`，按 `89b3ce4` 树）
- 现象：默认「Tela 视频」模板中提示词节点高度 222→234px，与素材节点间距 34→22px，低于仓库 e2e 断言 `gap >= 24`。
- 复现：`node tests/e2e/run.mjs`（或单独 canvas-ui 套件），实现版 3/3 失败，基线 2/2 通过。
- 影响：默认模板视觉拥挤；仓库自带 canvas-ui 套件从 81 用例通过变为首个用例即失败。
- 建议：保留「拖动条不压标题」的目标，但不要给所有卡片增加 12px 流内高度（或在模板/节点间距上补偿）。

### D2（P1，确定性回归）设置-外观三段式布局在 1366×768 默认字号下溢出，需滚动

- 位置：`js/app.js` 第 5986–6040 行（外观页拆成三个 `prefGroup`）、`styles/studio-desk.css` 第 1877–1893 行（`#appearance .prefGroup { grid-column:1/-1 }`），按 `89b3ce4` 树
- 实测：`#appearance` `scrollHeight=1020`、`clientHeight=578`，溢出 **442px**；基线为 578/578（无溢出）。
- 复现：1366×768 打开设置 → 外观；实现版 preferences 套件在「桌面默认字号无需滚动即可使用外观快捷操作」失败，基线该断言通过（基线失败点在更后面的几何用例）。
- 影响：常用外观快捷操作不再首屏可见；e2e 新失败点。
- 说明：与已知基线「preferences 几何 54 vs 44」不是同一断言，属新增。

### D3（P3，仓库卫生）补丁/分支误提交二进制附件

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

- **P0 功能验收：六项全部通过**（证据齐全、可复现）。
- **整体交付：不通过**。原因：同一补丁引入 D1、D2 两处确定性 e2e 回归（仓库自带套件由通过转失败），需修复并补回用例后重新验收。
- 基线已知波动（glass、320px overviewBtn、菜单 13 对 11、import-retry 双命中、visual S01）与 preferences 基线几何问题已单列，不计入本次 P0 缺陷。
