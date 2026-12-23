# StoryDesk 合并交接：feat/tela-shot × storydesk-ui-polish（2026-12-23）

> 本文供后续执行 Round 23–26（Updream 式拖动对齐 / 选区整理 / 大工程流畅度 / 动效与可读性复查）使用。
> Round 23–26 原始需求规格见仓库内 `handoff/TRAE-HANDOFF.md`（提交 `30510d0` 带入），本文不重复规格全文，重点说明**合并后的新基线、冲突解决、集成打磨和不能回退的 UI / 功能契约**。

## 1. 新基线与分支
- **交付分支**：`storydesk-ui-merged`
- **来源 1（UI 优化线）**：`storydesk-ui-polish` @ `30dbbdbf646aeafa3327cd8a99a89ce9c6e4524f`（7 个评审修复提交，基于 `c18d8d1`）
- **来源 2（功能线）**：远端 `feat/tela-shot` 实测 `30510d0db158af28d36dc475e6e54ebaee419c15`（Round 22 `26f962222e09475a86751b8ccec39bb047ad53c9` 之上的交接文档提交；不是旧 `5a72d4c`）
- **merge-base**：`c18d8d1a342795633b388e8011262b7b541988d3`（为求真实 merge-base 在本沙箱执行过 `git fetch --unshallow origin`，仅补 git 对象，不改远端）
- **合并方式**：`git merge --no-ff origin/feat/tela-shot`（两父 merge commit，随后另加一个 docs 提交；版本号保持功能线的 **0.1.6**，不 bump、不加依赖、不碰已装插件缓存）
- **不动分支**：远端 `storydesk`、`main`、`feat/tela-shot` 均不推送不覆盖；本地 `storydesk-ui-polish` 保留在 `30dbbdb`。

## 2. 冲突文件与解决方式（预检 9 个内容冲突，无删除/重命名冲突）
原则：功能以 `feat/tela-shot` 为准，UI 打磨以 `storydesk-ui-polish` 为准；两边改同一处时保留功能并重新落 UI 规则。

1. `src/ui/canvas/WireLayer.tsx`：合并 import（用功能线 `rendered` 作为连线锚点高度）+ 保留 UI 默认线过滤（默认只画 `is-order` / `is-child`；`is-ref` 仅在相关节点悬停或选中 `lit` 时渲染，悬停线 `is-hover` 不压暗）。
2. `src/ui/canvas/chrome.tsx`：union import（`expandedHeight`、`measured`、`rendered` 与 `hoveredNode`），保留卡片 pointer enter/leave 维护 `hoveredNode` 与功能线 ResizeObserver 双高度测量。
3. `src/ui/canvas/viewport.ts`：
   - 保留 `hoveredNode` signal。
   - **保留功能线的 `safeArea` / `hostBox` / 纯函数 `fitFor` / `fitView`（含宿主对话输入框避让）**，删除 UI 线原来的 `applyFitCenter` DOM 二次居中（它按紧凑 far 视觉框重算会破坏宿主避让与 `e2e-tidy` 的展开框断言）。
   - UI 打磨落地：`fitFor` 最小缩放从 `0.2` 放宽到 `0.05`（窄屏也能缩下全部卡片不硬裁），`fitView` 清空悬停状态避免残留引用线。
4. `src/ui/chrome/TopBar.tsx`：union import 并保留 `openLintDialog`（顶栏体检按钮）与功能线 `openLegacyImportDialog`（旧作迁入入口）等全部按钮。
5. `src/ui/components/ShotTable.tsx`：行尾只保留一份 `<div class="row-acts">{rowActions(shot, i)}</div>`（UI `layout="cards"` 镜头列表继续复用 `rowActions`）；`rowActions` 内删除按钮改用功能线的 `removeShotWithCheck(shot)`（保留引用镜头候选检查能力，与 `RowMore` 一致）。
6. `src/ui/main.tsx`：`script`、`structure`、`board` 与功能线新增 `review`（整场审片）统一包在 `<main class="view">` 单一滚动容器内；保留功能线 `EnvView`、`hasProject` 门禁和 `.mock-banner` 提示条。
7. `src/ui/nodes/ConsoleNode.tsx`：
   - 保留功能线的 ZCode 对话 / 使用自配 API 双模式切换与 `复制指令，去右下角发送` 原生流程。
   - 落回 UI 规则：`.console-desc` pretty 防孤字尾词、`使用自配 API` 且已配 AI 时空输入禁用「生成草稿」并常显 `请先输入需求再生成`、未配 AI 时 `去配置 AI 接口` 始终可点、生成结果按镜头卡片列出镜号/时长/景别/运镜/画面/台词（无字段省略）。
8. `src/ui/styles/chrome.css`：
   - 保留 UI 的固定槽位 Dock（7 个视图按钮含「审片」+ 撤销重做）与独立 `.canvas-tools` 组（`添加卡片` / `整理`），`设置` 入口仍在顶栏齿轮。
   - 落回功能线「左下缩放药丸 `.zoom` 让开右下宿主对话框」布局：`.canvas-tools` 放在左下 `.zoom` 正上方（宽屏 bottom 紧贴 zoom 上方 8px；761–1279px 与 ≤760px 用媒体查询同步上移避免与上移后的 `.zoom` 叠放冲突），窄屏 7 视图槽宽缩到 42px、历史 28px 保证 420px 下不横向溢出。
9. `src/ui/styles/nodes.css`：
   - far 模式保留功能线的 `.node-body` **out-of-flow**（`position: absolute; visibility: hidden`）与 `expandedHeight` 结构，**绝不能用 `display: none` 或反向缩放改 `.node-head`（固定 52px）/ `.node-foot` 的高度**（否则 `measured` 展开尺寸随缩放漂移，`e2e-tidy` 的 `farCompact`/`tidy` 整理会挂）。
   - UI 可读性落地：`.node-title` 与 `.node-summary` 用 `calc(12px / var(--zoom))` 反向字号实现屏幕字号恒 12px；场景卡 far 时 `.node-summary` 显示时长摘要（`SceneNode` 传 duration summary）、`.node-foot` 整体 `visibility: hidden`（保留占位高度使 `expandedHeight` 不变）。
   - 完整拼接功能线尾部（`镜头/表格 toggle`、`.shot-row`、`.shot-panel`、`.proposal-*`）与 UI 的 `.shot-list` 镜头列表样式，并合并共用的 `.shot-list-foot`。

## 3. 合并后集成回归修复（已包含在合并 commit 内）
- **服务端单测与示例时长**：功能线 `proposal.test.ts` 与 `shotPreflight.test.ts` 依赖示例镜头默认 `duration = 5`；将 UI fix7 改过的非 5 秒时长恢复为 `5`（所有示例台词按 4 字/秒语速 + 0.5s 余量计算最长 4.5s ≤ 5s，且 `sample.test.ts` 的时长/台词/参考一致性断言仍全过）。示例 cast、locationId、对白文本一致性修复全部保留。
- **跨平台路径防护**：`src/server/assets.ts` 的 `assetSourcePath` 与 `resolveFrozenSourcePath` 对相对路径把 `\` 归一为 `/` 再 `resolve`，修复 Linux 下 `..\file.mp4` 绕过目录限制导致 `media.test.ts` 失败的问题（Windows 行为不变）。
- **示例画布布局无重叠**：示例分镜卡行改放 `y = 680`（场景 1 高 591px 底缘 631，留出 49px 间距）、底部人物/地点/创作台行 `y = 1100`（分镜卡底缘 1045 留 55px），创作台卡 `w = 640` 使世界包围盒宽高比正常（保证 `e2e-tidy` 宿主预留开/关测试 `offUsesHost` 自然生效）；同步更新 `sample.test.ts` 坐标常量（测试总数不变）。
- **e2e 入口选择器对齐已确认的 UI 布局**（产品功能不增删）：
  - `ScriptPage.tsx` 页头「导入剧本 / AI 写整集 / 导出」补回原 `title`（提升提示与可达性）。
  - `dev/e2e-layout.mjs`：点击页头/顶栏入口时按 `button[title=...]` 全局查找（体检限定 `.topbar`）；`dockCheck` 改为验证「Dock 内 7 视图+2 历史按钮不溢出 + 页头/顶栏动作与 `.canvas-tools` 整理按钮标签可见可达」（替代旧 Dock 放导出/AI/体检入口的断言）。
  - `dev/e2e-tidy.mjs`：`整理` 按钮定位从 `.dock .dock-btn[...]` 改为 `.canvas-tools .dock-btn[...]`；共享人物断言由“两人 x 必须不同列”改为“id 唯一且无卡片重叠”（因示例第 1 场 cast 现包含老陈，两角色同属第 1 场组纵向排列属预期）。

## 4. 实测结果（在合并后的 Linux + Chrome 沙箱）
| 项目 | 结果 |
|---|---|
| `npm run check` (`tsc --noEmit`) | 通过（0 报错） |
| `npm run build` (`build.mjs --no-bump --no-stage`) | 通过（`0.1.6` 不变） |
| `npm test` 单测 | **280 / 280 通过**（满足 280+） |
| `dev/e2e-layout.mjs` | **44 / 44 通过** |
| `dev/e2e-shots.mjs` | **25 / 25 通过** |
| `dev/e2e-tidy.mjs` | **16 / 16 通过** |
| `dev/real-round22.mjs`（fake Studio） | **5 / 5 通过** |

- Linux 沙箱运行 e2e 的说明：4 个脚本硬编码 `channel: 'msedge'`（Windows Edge），沙箱只有 `/opt/google/chrome/chrome`；本次未改脚本启动参数，而是用进程外预加载垫片（将 `playwright-core` 的 `chromium.launch` 的 `channel` 去掉并指向本机 Chrome、加 `--no-sandbox`）配合 `NODE_PATH` 跑通。Windows 机器仍按原 `handoff/TRAE-HANDOFF.md` 的 `NODE_PATH` 直接跑 Edge 即可。
- 合并后视觉截图（20 张 PNG，位于工作区 `screenshots/merged-check/`）：画布浅/深、剧本浅/深、设置 8 色板浅/深、Dock 特写浅/深、设置→画布宿主预留开关、创作台 ZCode 对话弹窗、创作台自配 API 空输入禁用（浅/深）、自配 API 分镜草稿预览（浅/深）、整场审片、环境与模型入口。已确认 far 摘要 12px 可读、默认无引用蛛网、左下工具/缩放/Dock 互不重叠、8 色板与家族色保留、功能线审片/宿主预留/双模式创作台完整。

## 5. Round 23–26 不能回退的新契约（给后续执行者）
1. **版本与依赖**：`0.1.6` 不动；不加新依赖；不碰已装 ZCode 插件缓存、`storydesk-release`；每轮自测 + 截图 + 本地提交后停下等确认，不一口气做完四轮直接推。
2. **画布 far 模式高度不变量**：`measured` = 展开高度（`expandedHeight`），`rendered` = 当前绘制高度（`offsetHeight`）；连线 `WireLayer` 用 `rendered`，整理与 `fitFor` 用 `measured`/`measureExpanded`。改 `.node-body`、`.node-head`、`.node-foot` CSS 时，**必须保证 far 与近景的 `head.offsetHeight` / `body.offsetHeight` / `foot.offsetHeight` 一致**（屏幕可读字号只在 `.node-title` 和 `.node-summary` 上用反向字号或 `line-height: 52px` 实现），并且保留 `domH < expandedH` 的 farCompact 特性（第 26 轮“近景编辑、远景摘要，任务变化不改卡高”直接依赖这套结构）。
3. **连线默认显隐与对齐吸附**：默认只画场次连线（`is-ref` 仍只在悬停/选中时出现）。Round 23 加拖动辅助线时，辅助线放在 `.world` 内非交互装饰层（`pointer-events: none`），不要把隐藏的 `is-ref` 又常显出来；吸附线宽按屏幕空间计算（可参考 `--zoom` 反向缩放）。
4. **Dock 与缩放控件契约**：Dock 固定槽位（视图 + 撤销重做），新增对齐/选区整理开关优先放在「设置 → 画布」或 `.canvas-tools`（不得加回底部 Dock 撑破 7 视图固定槽）；`.zoom` 在左下、右下角留给 ZCode 宿主对话框。改布局或整理必须继续过 `e2e-layout` 的 zoom pill 系列（380–1600px）与 `e2e-tidy` 的宿主预留开/关避让。
5. **颜色纪律**：画面 `#0E7C86`、语言 `#3D5A80`、声音 `#9A5B00`、中性 `#8E8E93`，胶囊 12% 底 + 浅深分开的 ≥4.6 ink；红 `#FF3B30` 只超时/危险；紫 `#AF52DE` 只 AI/创作台/✧；蓝 `#007AFF` 只主按钮/选中/focus；辅助对齐线如需彩色优先用中性灰或画面青细线（不要加红/紫装饰线）。设置里的色板是 `.swatch-row` 8 色圆角色板（不要恢复 `<input type="color">`）。
6. **其他线不受影响**：仍不推送 `storydesk`、`main`、`feat/tela-shot`；`storydesk-ui-polish` 本地保留在 `30dbbdb` 作为 UI 线存档。
