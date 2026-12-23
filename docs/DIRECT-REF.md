# 素材默认直读原文件 + 基石《夜港栈桥》测试工程（2026-12-23）

按用户要求：素材默认**直接读取本机原文件，不复制进工程**；需要打包/交付时再显式「复制进工程」。同时清理预览工程里刚导入的一批副本，并新建《基石 · 夜港栈桥》测试工程，让用户手动验证「画布生成场景 → 存为素材 → 多参生视频」。

> 验证：`npm run check` 通过；单测 **267/267**（新增 `src/server/linkedAssets.test.ts` 3 项，`src/server/refs.test.ts` 追加 1 项多参考链接素材）；新浏览器 e2e `dev/e2e-linked-assets.mjs` **7/7**；回归：`real-round15-17` **21/21**（追加候选「存为素材」步骤）、`real-round19` **10/10**、`real-round14` **19/19**、`real-media` **17/17**、`real-render` **14/14**、`e2e-layout` **44/44**、`e2e-preflight` **19/19**、`e2e-shots` **25/25**。预览工程 17901 只读浏览器实测 **8/8**，截图 `dev/shots/round20-keystone-*.png`。**没有启动真机出片**；Tela Studio 0.5.0（17860）保持运行。

## 做了什么

### 素材模型与后端

- `Asset` 新增 `linked?: boolean`：`true` 表示直接引用原文件；`Asset.file` 对复制素材仍是工程相对路径 `assets/...`，对链接素材改为**绝对原路径**。`normalizeProject` 只认「绝对路径 + 文件类型与 `kind` 一致」的 linked 记录，其余按复制素材处理。
- 新 `src/server/assets.ts` 工具：
  - `linkFile`：校验存在/是文件/类型受支持，记录名称、类型、大小、图片宽高、文本内容（≤1MB 头读取）等，不复制文件；
  - `assetSourcePath` / `assetFileAvailable` / `resolveFrozenSourcePath`：统一解析两种素材的真实读取路径；`file` 缺失时报「原文件已不在：…（可能被移动或删除）」；
  - `pickNativePaths('files' | 'folder')`：Windows 原生打开文件/文件夹对话框（PowerShell `-NoProfile -STA`，UTF-8 JSON 输出）；
  - `copyAssetIntoProject`：按需把 linked 素材复制到工程 `assets/`，去掉 `linked` 并更新字节数；原文件保留。
- `assets.referencePaths`（新 RPC）：接收路径列表，目录递归扫描（按路径排序，跳过隐藏文件/`Thumbs.db`/`desktop.ini` 与不支持类型，单文件类型不支持时明确报错），按解析后的真实路径去重，上限 5000，只登记引用不复制。
- `assets.pickPaths`（新 RPC）：调系统选择框，返回选中的路径（取消返回空数组）。
- `assets.copyToProject`（新 RPC）：按需复制。
- `assets.remove` / `trashAssetFile`：linked 素材只解除引用，**绝不移动/删除原文件**，也不产生 `.trash` 副本。
- MCP `import_assets` 改为默认走 `assets.referencePaths`（直接引用，不复制），返回已引用/已在工程/跳过/失败摘要。
- 预检、出片冻结输入、复用候选、归档与媒体读取全部改用 `assetSourcePath`/`resolveFrozenSourcePath`；linked 原文件丢失时预检在「文件」项标为待处理（如「首帧图片文件找不到了」），提交/冻结输入校验也会拒绝。
- 媒体：`/media/<短时令牌>` 支持图片素材（仅 `original` 变体，12h TTL）与视频；linked 视频缓存（`.previews`）按原文件 mtime 自动重建；`assets.read` 单次读取上限从 8MB 提高到 64MB 并只读需要的字节。

### 界面

- 素材库头部：主按钮改为 **「引用文件或文件夹」**，次按钮 **「复制进工程…」**（保留原文件选择上传）；页面说明明确「默认直接引用原文件（不复制），原文件移动或删除会提示」。
- 「引用本机素材（直接读取，不复制）」弹窗：`选择文件…` / `选择文件夹…` 走系统选择框；也可粘贴完整路径（每行一个）；出错保留弹窗并在内联红框显示具体路径与原因；全部被跳过/失败时才不关闭，部分成功则关闭并 toast 汇总。
- 素材卡：linked 素材带「引用」徽标、`data-asset-card-linked="1"`、悬停显示原路径；搜索支持匹配原路径。
- 素材详情：显示「直接引用原文件（未复制）」与完整原路径，提供 **「复制进工程」** 按钮；删除按钮显示「解除引用」，确认文案说明不删原文件；复制素材仍显示「删除」与 `.trash` 说明。
- 画布素材节点菜单同步：linked 显示「解除引用 / 只解除引用不删原文件」。
- 图片预览统一走 `/media` 授权 URL（不再把大图塞进 base64），surface 模式下 HEAD 探测失败回退 base64；首个缩略图仍走缩略图缩放，避免把几十 MB 原图直接挂 DOM。
- 首帧候选新增 **「存为素材（可作参考）」** 按钮：调 `frame.materialize` 拿素材记录，再用可撤销 `add_asset` 写入工程；**不绑定首帧、不动旧视频**，toast 提示可到镜头「参考图」里选它作场景/人物参考。

### 测试

- 新 `dev/e2e-linked-assets.mjs`（真实 `dist/server.mjs` + 临时工程 + Edge 无头）：
  1. 不支持的显式路径：内联报错、弹窗不关、零导入；
  2. 粘贴单文件 + 文件夹：3 个 linked 素材（目录内不支持类型跳过）、绝对原路径、工程 `assets/` 为空；
  3. 卡片「引用」徽标与图片缩略图、详情原路径与 `/media` 预览（URL 不含服务密钥）；
  4. 「复制进工程」：工程得到 `assets/` 副本、该素材 badge 消失、其余保持 linked、原文件仍在；
  5. 解除引用：记录移除、原文件仍在、无 `.trash`。
- 单测覆盖：引用登记/目录扫描/去重/重载保持 linked；图片 `/media` 授权、按需复制、解除引用不删原文件；原文件缺失时预检与 `assets.read` 报错；多参考链路使用 linked 原图上传且工程不产生副本。
- `real-round15-17` 追加：新生成第三个候选 → 只点「存为素材（可作参考）」→ 素材入工程、首帧仍为 V2、toast 含「存为素材」「参考」。

## 预览工程清理

- 目标：`dev/shots/round13-real-ws/storydesk/storydesk-sample`
- 备份：`dev/shots/round13-real-ws/backup/project-before-linked-cleanup.json`；删除清单与统计在 `dev/shots/round13-real-ws/backup/cleanup-report.json`。
- 删除用户之前导入时被复制的 **1355 个素材记录 + 1355 个物理文件，共 4,636,776,367 字节（约 4.64GB）**。
- 保留 14 个工程原有/预览样例素材（4 个原始首尾帧/输入帧 + 10 个 `preview_ref_*` 样例），4 个候选视频（`takes/`）与 3 个首帧候选（`frames/`）未动。
- 用户原素材库 `F:\updream视频素材构建\...` 未触碰；清理后工程 `assets/` 只剩这 14 个文件，无 `.trash`。

## 基石《夜港栈桥》测试工程

- 路径：`dev/shots/round13-real-ws/storydesk/keystone-pier`（`project.json` + `script.md`，无复制素材目录）。
- 角色素材：直接引用 `F:\updream视频素材构建\角色\终末地\基石\基石白毛三视图-2 版.png`（linked，1448×1086，1.5MB，未复制进工程）；素材标签「基石 · 白毛三视图」。
- 人物「基石」：外形银白偏淡紫短发、蓝色眼睛；服饰蓝色短外套（胸口 21）、白色连衣裙、白色长袜、黑色皮鞋、彩色飘带；参考图指向该 linked 素材。
- 地点「夜港旧栈桥」；第 1 集第 1 场「夜港栈桥」含 3 个积木块（环境/动作/声音），2 个 2.5 秒镜头（画幅 16:9，Studio 实际 928×544 / 56 帧 / 0.5MP）：
  - **1-1 空镜（fl2va）**：雨后的旧港栈桥空镜描述（无人物），无首帧、无参考图；预检提示「缺首帧」。用于画布生成场景图。
  - **1-2 基石（multiref）**：中景缓慢推近，已预置人物槽参考「基石 · 白毛三视图」，服饰/场景槽空；预检通过，Studio preview-cmd 解析 `minimax-h3-ref2va-int4.safetensors` + `pika_h3_flex_ref2va_v1_bf16.safetensors`（Ref2VA 多参考 INT4 + Pika 6 步加速）。
- 只读验证（`dev/shots/round13-real-ws/verify-keystone-live.mjs`，8/8）：页面默认打开该工程，画布 5 张卡布局正常；人物/地点卡与素材库能显示 linked 基石三视图；1-1 的「生成首帧候选」弹窗已预填空镜描述与负向词（点取消不产生任何任务/候选）；1-2 参考槽显示人物参考 1 张、预检可跑、核对卡模式 multiref 且送出 1 张；素材库只有 1 个 linked 素材且无 `assets/` 目录；验证期间未产生任何任务/候选/账本。

### 请用户手动实测

1. 打开 `http://127.0.0.1:17901/#k=zSl1Pgff8r9UMypBtgeHduNF9q-s1fiB`（若 Studio 未启动，先启动本机 Tela Studio）。
2. 画布点 **1-1 空镜** → 右侧面板「首帧」区点 **「生成首帧候选」** → 弹窗已填好场景描述，点 **「开始生成首帧候选」**，等候选出现（会存到工程 `frames/`，不自动绑定）。
3. 候选卡片上点 **「存为素材（可作参考）」**（不要点「用这版作首帧」，除非也想把它当 1-1 的首帧）→ 素材库多出一个「首帧 1-1 · …」素材。
4. 画布点 **1-2 基石** → 右侧面板「参考图」区，在 **场景** 槽点「添加场景」→ 选刚存的场景素材；确认预检/核对卡显示 2 张参考按顺序送出。
5. 在 1-2 面板点 **「生成视频」**，核对后提交真实 Studio 多参生视频。

> 说明：上述第 2、5 步会真正调用本机 Tela Studio 生图/生视频；本次交付未代跑，留给用户手动点击验证。
