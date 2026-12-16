# Tela Canvas 创作台 · e106598 复核报告

- 日期：2026-12-17
- 分支：desk-e106598（本地）（基线 ff47853 → 782cb35 → e106598）
- 运行：`TELA_PREVIEW_PORT=4311 node scripts/preview.mjs`（mock）· Chrome 157 / Node 22.23.4 / Linux / 字体 Noto Sans CJK

## 结论

**P0 已清零（3/3 修复）；P1 未清零。** 6 项 P1 中 3 项完全修复（M-03 / M-05 / M-06）、3 项部分修复（M-01 / M-02 / M-04）；另有 7 项 P1 残留（含 2 项本轮新引入）、9 项 P2。

## 一、P0 复核

### H-01 「手动创建」菜单三项被台面裁切、点不到 —— 已修复

- 菜单改挂到视口层 #deskMenu：168×114 @(1099, 352.8)，三项 156×34 全部 insideViewport=true
- elementFromPoint 在每项中心命中 BUTTON，三项可点；依次点击确实生成剧本/分镜/素材三卡（361×278、721×298.5、721×208）
- 点击后菜单 hidden、children=0；900 宽时右移钳制到 x=724（右 892 < 900），底部 468 < 700
- Esc 关闭菜单并把 aria-expanded 置回 false
- 代码：`index.html#L76`、`js/app.js#L2986-L3015`、`js/app.js#L3166`、`styles/studio-desk.css#L246-L272`

![v2-02-create-menu-dark](screenshots/v2-02-create-menu-dark.png)
![v2-03-created-剧本卡](screenshots/v2-03-created-剧本卡.png)
![v2-40-menu-900-dark](screenshots/v2-40-menu-900-dark.png)

### H-02 拖放落点、阈值、投放区、Esc、边界 —— 基本修复（拖回投放区仍缺，见 P1-05）

- 阈值：3px 拖动不脱离（实现 8px；设计稿写 4px，偏大一档，见 P2 备注）
- 落点：拖到画布后卡片 1004–1424 × 249–884，四边都在视口内并留 16px；拖到 (1438,898) 松手后 right=1424、bottom=884
- 投放区：从台内卡片拖出时 734×64 出现并带 .over；松手回台并提示「卡片已收回创作台」
- Esc：拖拽中按 Esc 立即回台，toast「已取消，卡片留在台内」
- 代码：`js/app.js#L4248-L4348`、`js/app.js#L2935-L2973`、`js/app.js#L2975-L2983`

![v2-06-dropzone-active-dark](screenshots/v2-06-dropzone-active-dark.png)
![v2-07-recall-toast-dark](screenshots/v2-07-recall-toast-dark.png)
![v2-08-detached-dark](screenshots/v2-08-detached-dark.png)
![v2-09-clamp-corner-dark](screenshots/v2-09-clamp-corner-dark.png)

### H-03 分镜表状态列与提示词列宽 —— 部分修复（列宽达标，状态列仍被横向裁切）

- 提示词列 336px（设计 ≥320 ✓），文本域 322×48，2 行
- 状态列 74px，下拉 4 项：待生成 / 生成中 / 已生成 / 需返工
- 表格 min-width 698 > 容器 670 → 横向溢出 28px；状态下拉 62px 里 client 60 / scroll 66，文字与箭头挤在一起
- 1024 宽：溢出 133px，状态列整列在视口外；有卡片在画布（台面 760）时溢出 268px，整列不可见
- 代码：`styles/studio-desk.css#L555-L590`、`styles/studio-desk.css#L583-L585`、`js/app.js#L2850`

![v2-28-storyboard-card](screenshots/v2-28-storyboard-card.png)
![v2-25-status-select](screenshots/v2-25-status-select.png)
![v2-17-1024-dark](screenshots/v2-17-1024-dark.png)
![v2-37-has-canvas-dark](screenshots/v2-37-has-canvas-dark.png)

## 二、P1 复核

### M-01 剧本编辑卡高度与控件密度 —— 部分修复

- 卡高从 4684 收到 560（max-height），内部滚动 1772/435，不再撑破台面
- 但块高 96：对白块 head 需要 361px、实际 304.7px，上移/下移/删除三个 24px 按钮有 56.3px 落在 overflow:hidden 之外，悬停也点不到
- 「更多」折叠时 details 仍占 58px（summary 仅 22），每块多 36px 空白；14 块因此 1772px
- 代码：`js/app.js#L2674-L2712`、`styles/studio-desk.css#L465-L520`

![v2-34-script-edit-dense-dark](screenshots/v2-34-script-edit-dense-dark.png)
![v2-35-script-more-open-dark](screenshots/v2-35-script-more-open-dark.png)
![v2-36-script-edit-1024-dark](screenshots/v2-36-script-edit-1024-dark.png)

### M-02 素材缺口四态与回流 —— 部分修复

- 五态均能渲染：待补 / 生成中 / 已产出 / 上次失败 / 建模负责人处理，另有「已跳过」
- 跳过后徽标 4→3、恢复后回到 4；素材库无同名时给出 toast；上传走 pendingGap 回填
- 面板被卡片裁切：panel 到 686.5，滚动可视区到 595.5；列表 100/178，需内层再滚
- 「生成/重建」不启动任务：点「重建」后行仍「上次失败」，节点无 job，toast「素材搭台 · 复用已有节点 · 待运行」
- 代码：`js/app.js#L2779-L2815`、`js/app.js#L6614-L6664`、`styles/studio-desk.css#L655-L700`

![v2-31-gap-four-states-dark](screenshots/v2-31-gap-four-states-dark.png)
![v2-32-gap-list-scrolled-dark](screenshots/v2-32-gap-list-scrolled-dark.png)
![v2-33-gap-after-rebuild-dark](screenshots/v2-33-gap-after-rebuild-dark.png)
![v2-10-gap-panel-dark](screenshots/v2-10-gap-panel-dark.png)

### M-03 工作空间网格与重命名/删除 —— 已修复

- 面板 640×716，2 列 305×56；⋯ 菜单 142×130 完全在面板内，四项可点
- 重命名弹窗 420×188.5，焦点在输入框，Esc 关闭；长标题省略号（「2026 年度合集 · 客户确认版（长标…」）
- 删除确认列出「1 个节点、3 张卡片」；有运行中任务时按钮 disabled 并说明原因；「运行中」徽标同步
- 代码：`js/app.js#L1101-L1245`、`styles/style.css#L504-L700`

![v2-12-workspaces-dark](screenshots/v2-12-workspaces-dark.png)
![v2-13-ws-menu-dark](screenshots/v2-13-ws-menu-dark.png)
![v2-14-rename-dialog-dark](screenshots/v2-14-rename-dialog-dark.png)
![v2-15-delete-dialog-dark](screenshots/v2-15-delete-dialog-dark.png)
![v2-38-delete-guard-dark](screenshots/v2-38-delete-guard-dark.png)

### M-04 三卡比例与素材卡首屏 —— 部分修复

- 台面 1120，剧本 360.7 / 分镜 721.3 = 1:2，与线框 370 / 1fr 一致
- 素材卡 721×208，首屏只 2 行（共 5 行），第 3 行起被卡底裁掉
- 行内「补进分镜」被压成 28px、文字溢出压到移除按钮上（新问题，见 P1-01）
- 代码：`styles/studio-desk.css#L281-L320`、`styles/studio-desk.css#L737-L746`、`js/app.js#L2891-L2895`

![v2-29-materials-card](screenshots/v2-29-materials-card.png)
![v2-19-started-light](screenshots/v2-19-started-light.png)

### M-05 画布卡单层标题 —— 已修复（但卡头折行，见 P1-04）

- #cards article.script > .title / article.deskcard > .title 已 display:none，画布卡只剩卡头一层「剧本」
- 420px 卡宽下卡头 strong 被压到 28.2px → 「剧本」竖排两行，卡头高 44；「AI 生成」34px 两行；「收回创作台」37px
- 代码：`styles/studio-desk.css#L751-L758`、`styles/studio-desk.css#L332-L383`、`js/app.js#L2750`

![v2-08-detached-dark](screenshots/v2-08-detached-dark.png)
![v2-24-canvas-card-head](screenshots/v2-24-canvas-card-head.png)

### M-06 素材品类与文案重复 —— 已修复

- 素材接口五个品类齐全：图像 / 视频 / 音频 / 文本 / 3D
- 素材卡来源标签由「素材」改为「本地」，不再与标题重复；手动创建仍是剧本 / 分镜 / 素材三项
- 遗留：素材行状态只有「已就绪 / 待补」两态（见 P2-07）
- 代码：`js/app.js#L2731-L2735`、`js/app.js#L3163-L3167`

![v2-04-started-dark](screenshots/v2-04-started-dark.png)
![v2-29-materials-card](screenshots/v2-29-materials-card.png)

## 三、残留问题

**P0：0 项。** 未发现阻断主流程、不可恢复或数据丢失级问题。

### P1（7 项）

#### P1-01 素材行「补进分镜」被压成 28px，文字叠到移除按钮上（实测）

- 现象：每行右侧「待补」徽标、补进分镜、✕ 相互挤压；「补进分镜」只占 28px，文字溢出 23px，直接压在 ✕ 下面（浅色/深色均可见）。
- 量化：行 687.3×48；deskAssetAction clientW 26 / scrollW 49；下一按钮 x=897.7，文字实际延伸到约 916。
- 复现：生成后三卡 → 素材卡任意行（1440×900）。
- 文件：`styles/studio-desk.css#L825-L831`、`styles/studio-desk.css#L737-L746`、`js/app.js#L2879`
- 建议：把 `.deskAssetRow > button` 限定为图标按钮（`:not(.deskAssetAction)`），并给 `.deskAssetAction` 加 `width:auto; flex:none; white-space:nowrap`；窄卡时改为图标 + title。

#### P1-02 分镜卡内容被硬裁：表格 1.8 行，状态列横向不可见（实测）

- 现象：分镜卡固定 max-height:372，表格只露出 1.8 行（第 2 行在单元格中间切断），缺口面板只露 1 行；表格宽 698 大于容器 670，状态列右缘被裁；1024 与「有卡片在画布」时整列不可见。
- 量化：card 721×372，scroll 219/372；table 698 / wrap 670（+28）；1024 wrap 565 / 698（+133）；has-canvas wrap 430 / 698（+268）；状态下拉 client 60 / scroll 66。
- 复现：三卡态 1440；缩到 1024；把任一张卡拖到画布（台面让位到 760）。
- 文件：`styles/studio-desk.css#L310`、`styles/studio-desk.css#L555-L590`、`styles/studio-desk.css#L583-L585`、`js/app.js#L2850`
- 建议：分镜卡改为内容自适应（或至少容纳 3 行表格 + 可折叠缺口面板）；列宽用 `minmax()`/百分比随容器收缩；去掉 `scrollbar-gutter: stable` 或把 17px 计入 min-width，避免恒定的 28px 溢出。

#### P1-03 剧本编辑块：排序/删除按钮被裁，「更多」折叠仍占 58px（实测）

- 现象：对白块 head 内容 361px、可用 304.7px，三个 24px 按钮整体越界 56.3px 被 overflow:hidden 裁掉；「更多」关着也占 58px，块高 96px，14 块 1772px。
- 量化：head client 304.7 / scroll 361；tools right 566 vs head right 509.7（+56.3）；closed details h=58（summary 22）；block h=96。
- 复现：剧本卡 → 编辑 → 任意对白块（1440 与 1024 都复现，1024 更严重：252 vs 361）。
- 文件：`styles/studio-desk.css#L465-L515`、`js/app.js#L2674-L2712`
- 建议：`.deskCard .scriptBlockMore:not([open]) > div{display:none}`；head 允许换行或把 ↑↓× 收进「更多」菜单；窄卡下说话人/情绪输入改为 1/2 宽。

#### P1-04 画布卡卡头在 420px 时标题竖排折行（实测）

- 现象：拖到画布的剧本卡，「剧本」被压成两行（卡头 44px），「AI 生成」两行，「收回创作台」按钮 37px；同一张卡在台内是单行，拖出瞬间高度跳动。
- 量化：head 352；strong 28.2×44；source 46.3×34；编辑 65.9×37；收回 99.7×37；合并后仅比容器多 2px，导致 strong 收缩换行。
- 复现：三卡态 → 把剧本卡拖到画布。
- 文件：`styles/studio-desk.css#L332-L383`、`styles/studio-desk.css#L751-L758`、`js/app.js#L2750`
- 建议：`strong/.deskSource/buttons` 加 `flex:none; white-space:nowrap`；宽度不够时「收回创作台」收成图标 + tooltip，或并入 ⋯ 菜单。

#### P1-05 画布卡拖不回投放区（只有按钮一条路）（实测）

- 现象：投放区文案是「把画布上的卡片拖回这里」，但只有台内卡片绑定拖拽（`#studioDesk .deskCardHead[data-desk-card]`）；画布卡卡头没有 data 属性，拖回台面时投放区不出现、松手不回收。
- 量化：把画布卡拖到 (500,420)（台面内）：drop.hidden=true，画布卡数量不变；点「收回创作台」才回收。
- 复现：拖一张卡到画布 → 再从画布卡头拖回台面松手。
- 文件：`js/app.js#L4252-L4256`、`js/app.js#L2750`、`js/app.js#L3172`
- 建议：画布卡卡头复用同一套拖拽判定（由 deskcard/script 的 owner 推导 type），或把文案改为「点『收回创作台』」，避免承诺做不到的操作。

#### P1-06 素材卡首屏 2/5 行；缺口面板无展开收起且被裁（实测）

- 现象：素材卡 208px，5 行只露 2 行；缺口面板常驻分镜卡底部，进入视口时已被卡片裁切，只能靠不可见的 overlay 滚动条继续滚。
- 量化：素材卡 scroll 101/318（2/5 行）；缺口面板 687×170，可视截止 595.5，面板底 686.5；缺口列表 100/178。
- 复现：三卡态 1440；或 1024 直接看不到素材卡第 3 行。
- 文件：`js/app.js#L2810-L2814`、`js/app.js#L2853`、`styles/studio-desk.css#L315`、`styles/studio-desk.css#L655-L690`
- 建议：按设计 B.7.1 给缺口面板加 `gapBranchOpen` 折叠（默认收起、徽标点开）；素材卡首屏至少 3 行或提供「展开全部」；滚动条改常显细条。

#### P1-07 缺口「生成 / 重建」不会真的生成（实测（静态确认无运行调用））

- 现象：点「重建」只复用/搭建素材节点，不提交任务；行状态仍是「上次失败」，节点仍无 job/path，只弹「素材搭台 · 复用已有节点 · 待运行」，用户以为按钮坏了。
- 量化：点「重建」后：缺口行文本仍是「道具·旧车票 … 上次失败」；节点 n-旧车票 path 为空、无 job。
- 复现：缺口态 → 点「重建」（或任一带提示词的「生成」）。
- 文件：`js/app.js#L6614-L6664`、`js/app.js#L2795-L2801`
- 建议：接上实际运行（设计 B.7.2：创建后跳到生成节点或就地显示进度）；若坚持只搭节点，按钮文案改为「搭节点」并提供跳转。

### P2（9 项）

| 编号 | 问题 | 说明 | 位置 | 类型 |
| --- | --- | --- | --- | --- |
| P2-01 | 菜单键盘不可达 | 「手动创建」按 Enter 能开菜单，但焦点仍在按钮上，Tab 直接跳到「编辑」，不进入 menu；无 ↑↓ 键导航。 | `js/app.js#L2986-L3015` | 实测 |
| P2-02 | 收回文案三套 | 拖回「卡片已收回创作台」、点按钮「剧本卡已收回台内」、Esc「已取消，卡片留在台内」，同一动作三种说法。 | `js/app.js#L4295`、`js/app.js#L7084`、`js/app.js#L7220` | 实测 |
| P2-03 | 1024 断点卡在桌面/抽屉之间 | 媒体查询是 max-width:1023px，1024 仍用桌面布局：剧本卡仅 308px、表格溢出 133px，状态列不可见。 | `styles/studio-desk.css#L903-L927` | 实测 |
| P2-04 | 工作空间面板底部被裁 | 900×700 时面板可视 514、内容 716，「导入画布 JSON」露出半行；无滚动提示。 | `styles/style.css#L504-L512` | 实测 |
| P2-05 | 删除项悬停丢失危险色 | 默认 #b42318，悬停后变成 rgb(49,49,49) 底 + rgb(229,229,229) 字（被通用 hover 覆盖）；新增硬编码 #fff0f1 只在浅色成立。 | `styles/style.css#L630-L635` | 实测 |
| P2-06 | 触屏规则选择器失效 | `@media (pointer: coarse)` 仍指向 `.deskManualCreate summary`，而它已改成 button，触屏下「手动创建」仍只有 40px 高。 | `styles/studio-desk.css#L929-L935` | 静态 |
| P2-07 | 素材卡状态与缺口面板不一致 | 节点在生成中/失败时，素材行仍显示「待补」，而分镜卡缺口行显示「生成中 / 上次失败」。 | `js/app.js#L2872-L2881` | 实测 |
| P2-08 | 台面底部 13px 溢出 | 1440×900 下 desk scrollH 809 / clientH 796，投放区提示的最后一行需要滚一下才完整可见。 | `styles/studio-desk.css#L11-L32` | 实测 |
| P2-09 | 长提示词只显示 2 行 | 418 字提示词在 322×46 的文本域里只露 2 行（内容 182px），设计写「最多 3 行再展开」。 | `js/app.js#L2842` | 实测 |

> 另：卡头拖出时台面 1120→760，剩余卡片 721→481 立即重排，视觉有明显跳动；属预期行为，未计入缺陷。

## 四、回归检查

| 场景 | 结果 | 说明 | 证据 |
| --- | --- | --- | --- |
| 深色 1440×900 | 通过 | 初始 / 三卡 / 编辑 / 缺口 / 工作空间均无遮挡或闪烁；拖出一张卡后台面 1120→760、剩余卡片 721→481 立即重排（预期行为，但跳动明显）。 | v2-01、v2-04、v2-05 |
| 浅色主题 | 通过（同缺陷） | 边框/底色/徽标可读；素材行重叠、状态列裁切、缺口面板裁切在浅色同样存在。预览 bootstrap 强制 dark，浅色为运行时切 dataset.theme。 | v2-19、v2-21 |
| 1920×1080 | 通过（同缺陷） | 台面 1120 居中，卡片比例不变；表格仍横向溢出 28px，状态列右缘被裁。 | v2-16 |
| 1024×768 | 未通过 | 剧本卡 308px；表格溢出 133px，状态列整列不可见；素材卡在台面滚动区外。 | v2-17、v2-36 |
| 900×700 | 通过（可用） | 单列堆叠，台面 846×504、内容 2020px，需要长滚动；无重叠。 | v2-18 |
| 长文本 / 长提示词 | 部分通过 | 418 字提示词 2 行 + 内滚；剧本文本列 327px（约 20 字/行），无横向溢出。 | v2-20 |
| 卡片拖出 / 收回 | 部分通过 | 拖出、边界钳制、Esc、按钮回收均正常；画布卡拖回投放区不生效（P1-05）。 | v2-08、v2-09 |
| 滚动隔离 | 通过 | 台内滚轮：scale 保持 100%、board x/z 不变；画布滚轮 100%→110%；拖卡头不改变 board x/y。 | v2-23 |
| 控制台 | 通过 | 所有场景 errors=[]，无未捕获异常。 | — |

## 五、样式与 Token 统计

| 项目 | 数值 |
| --- | --- |
| CSS 文件 / 行数 | 8 个 / 8957 行（style 5588、nodes 1067、studio-desk 942、shell-ui 387、skins 375、setup-ui 361、inspector 235、liquid 2） |
| CSS 变量 | 195 个自定义属性（`--space-*`、`--radius-*`、`--ink/--sheet/--line/--key` 等） |
| 硬编码颜色 | styles 下 299 个不同 hex、共 374 次；本次增量新增 #b42318×4、#fff0f1×1、#16734a×1、#11182726×2（其余 light-dark 组合合法） |
| !important | 16 处（style.css 14、studio-desk.css 1、liquid.css 1），本次增量 0 |
| 内联样式 | index.html + js/app.js 共 3 处 `style="` |
| 圆角分布 | var(--radius-ctrl) 50、var(--radius-md) 39、var(--radius-xs) 12、8px 10、var(--radius-full) 9、5–10px 硬编码 21 处 |
| 间距分布 | var(--space-2) 220、var(--space-1) 170、var(--space-3) 78；硬编码 6px 62、8px 58、10px 41、4px 40 |
| 本轮台面实测 | 初始 960×307；三卡 1120×796（内容 809）；has-canvas 760×796；1024 962.6；900 846 |
| 卡片实测 | 剧本 360.7×560、分镜 721.3×372、素材 721.3×208；画布卡 420 宽 / 卡头 44 高 |

> 仅统计 styles/*.css 静态文本，排除 vendor/ 与 Tailwind 产物；hex 去重按字面值，不解析 light-dark()/color-mix() 内的主题色。

## 六、通过项

- 生成类节点卡（video / image / mie / swap）无卡内提示词框与导入按钮：textarea=0、导入/上传按钮=0，只保留结果占位与「开始生成 / 生成预览」（本轮实测）
- 工作空间隔离、至少保留一个画布、运行中禁止删除、共享素材库文件不随删除丢失
- 重命名弹窗自动聚焦并全选，Esc 关闭；删除弹窗默认焦点不在危险按钮
- 空态 / 三卡态 / 编辑态台面均无横向滚动（overflowX=0）
- 长工作空间标题正确省略号截断，不撑破卡片
- 拖拽中投放区高亮、松手/取消都有文字 + 图标反馈

## 七、限制

- 预览 bootstrap 强制 `themeChoice=dark`，浅色通过运行时 `documentElement.dataset.theme='light'` 切换，未验证真实偏好链路
- mock 后端不产生真实生成任务，「生成 / 重建」的实际运行链路为 BLOCKED，只能确认未发起提交
- 字体仅 Noto Sans CJK（无 Segoe UI / 微软雅黑），中文行宽与 Windows 目标机存在差异
- 仅 Chrome 157 / Linux；未覆盖 Firefox、Safari、Windows 高 DPI 缩放
- 截图均为原样输出，未 AI 重绘、未美化；比较对象为 /trae/shared/.../design/wireframe.html 与设计文档

## 八、截图索引

- `v2-01-initial-dark.png` — 初始台面（960×307）深色 1440×900
- `v2-02-create-menu-dark.png` — 「手动创建」菜单：168×114，三项完整可点
- `v2-03-created-剧本卡.png` — 菜单点「剧本卡」后的台面
- `v2-03-created-分镜卡.png` — 菜单点「分镜卡」后的台面
- `v2-03-created-素材卡.png` — 菜单点「素材卡」后的台面
- `v2-04-started-dark.png` — 生成后三卡（360.7 / 721.3）深色
- `v2-05-script-edit-dark.png` — 剧本卡编辑态（卡高 560）
- `v2-06-dropzone-active-dark.png` — 拖拽中投放区出现（734×64，.over）
- `v2-07-recall-toast-dark.png` — 松手收回台内 + toast
- `v2-08-detached-dark.png` — 剧本卡拖到画布；卡头「剧本」竖排折行
- `v2-09-clamp-corner-dark.png` — 拖到右下角松手：right=1424 / bottom=884，留 16px
- `v2-10-gap-panel-dark.png` — 素材缺口面板被分镜卡裁切（只露 1 行）
- `v2-11-gap-skipped-dark.png` — 跳过一项后徽标 4→3
- `v2-12-workspaces-dark.png` — 工作空间面板：640 宽、2 列 305×56
- `v2-13-ws-menu-dark.png` — 工作空间 ⋯ 菜单 142×130，四项可点
- `v2-14-rename-dialog-dark.png` — 重命名弹窗（焦点在输入框）
- `v2-15-delete-dialog-dark.png` — 删除确认（列出节点/卡片数）
- `v2-16-1920-dark.png` — 1920×1080 深色
- `v2-17-1024-dark.png` — 1024×768：状态列完全不可见
- `v2-18-900-dark.png` — 900×700：单列堆叠，内容 2020px 需滚动
- `v2-19-started-light.png` — 浅色主题三卡
- `v2-20-longtext-dark.png` — 长提示词（418 字）与长剧本
- `v2-21-ws-menu-light.png` — 浅色工作空间菜单
- `v2-22-asset-into-shot-dark.png` — 「补进分镜」反馈（每颗镜头已有该素材）
- `v2-23-desk-scrolled-dark.png` — 卡内滚轮滚动后的分镜卡
- `v2-24-canvas-card-head.png` — 画布剧本卡卡头：strong 28.2×44（两行）
- `v2-25-status-select.png` — 状态下拉 62px（内宽 60 / 内容 66）
- `v2-26-dropzone-active-dark.png` — 投放区在台面内可见（559–623）
- `v2-27-table-wrap.png` — 分镜表格容器（698 内容 / 670 可视）
- `v2-28-storyboard-card.png` — 分镜卡：表格 1.8 行 + 缺口面板裁切
- `v2-29-materials-card.png` — 素材卡：仅 2/5 行，行内按钮文字溢出
- `v2-30-script-card.png` — 剧本卡阅读态
- `v2-31-gap-four-states-dark.png` — 缺口五态：生成中 / 待补 / 已产出 / 建模 / 上次失败
- `v2-32-gap-list-scrolled-dark.png` — 缺口列表内滚动；素材行按钮重叠仍在
- `v2-33-gap-after-rebuild-dark.png` — 点「重建」后仍为「上次失败」
- `v2-34-script-edit-dense-dark.png` — 编辑态：对白块 ↑↓× 被裁
- `v2-35-script-more-open-dark.png` — 「更多」展开（语言 + 备注）
- `v2-36-script-edit-1024-dark.png` — 1024 编辑态：head 361 vs 252
- `v2-37-has-canvas-dark.png` — 有卡片在画布：台面 760，分镜卡 481，状态列不可见
- `v2-38-delete-guard-dark.png` — 运行中任务 → 删除禁用并说明原因
- `v2-39-ws-900-dark.png` — 900 宽工作空间面板（内容 716 / 可视 514）
- `v2-40-menu-900-dark.png` — 900 宽菜单钳制到 724–892
- `v2-41-ws-menu-danger-hover-dark.png` — 删除项悬停变灰底（危险色丢失）
- `v2-42-ws-menu-danger-hover.png` — 删除项悬停元素截图
- `v2-43-generator-cards.png` — 生成类节点卡：无提示词框、无导入按钮，仅结果占位 + 运行按钮
