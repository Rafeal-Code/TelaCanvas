# StoryDesk 交接给 Trae — 23–26 体验优化

> 交接时间：2026-12-23
> 源码目录：`E:\small model\plugins\storydesk`
> 基线分支：`feat/tela-shot` · 基线提交 `26f9622`（Round 22 旧作迁入完成）
> 远端旧位置：`origin/feat/tela-shot` 之前停在 `5a72d4c`（Round 08）；本机 Round 09–22 共 14 个提交需要推送/合入后才能从远端拉到最新版。**推送前不要从远端 `feat/tela-shot` 拉基线，当前完整代码在本机这个目录的 `feat/tela-shot` 分支。**

## 已经做完的部分（不要重做/回退）

- Round 00–22 全部完成，覆盖「画布与 ZCode 接对」、首次配置/模型/下载/预检、真机出片、选版/回退/重试、审片、粗剪导出、首帧生成、首尾帧连续性、多参考、整场批量、声音与增强、旧作迁入。
- 每轮说明在 `docs/ROUND-00-BASELINE.md` … `docs/ROUND-22.md`；最新一轮见 `docs/ROUND-22.md`。
- 当前单测基线 **280/280**；关键整页测试：`dev/real-round21.mjs` 6/6、`dev/real-round22.mjs` 5/5；回归 `e2e-layout` 44/44、`e2e-shots` 25/25、`e2e-mock` 5/5、`e2e-linked-assets` 7/7。
- 版本仍是 **0.1.6**，这轮系列一直只把改动放进 `dist/`（`npm run build`），不升版本、不刷新 `storydesk-release`、不重装 ZCode 插件。

## 接下来只做四轮：23–26

完整验收口径以 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 E 段（约 144–149 行）为准：

### 23 Updream 式拖动对齐
- 仅拖动时显示最近的横纵辅助线，先边缘与中心，再加等距提示。
- 进线 6 个屏幕像素、脱离 10 像素，按缩放换算；Alt 临时关闭；设置可常关；多选以外框为准。
- 验收：50%、100%、200% 各拖一次，远近吸力相近，松手无跳动，一次撤销；对齐不自动连线、不改故事顺序。

### 24 选区整理
- 增加左对齐、顶对齐、等距分布、按场次整理。
- 先显示落点再应用，锁定项和选区外卡不动。
- 验收：只选第二场，第一场位置完全不变。

### 25 大工程流畅度
- 用 100 镜和 300 镜样例测缩放、平移、切集、首次开片、常驻内存。
- 对比同机基线，先处理视口外海报、重复解码、连线重算和缓存释放。
- 正式性能数值以实测为准。

### 26 动效与可读性复查
- 近景编辑、远景摘要，任务变化不改卡高。
- 键盘走完全流程，检查中文输入法、长标题、深色、系统减少动态效果和 125%/150% 缩放。
- 只修能复现的问题。

## 工作约定（重要，前 22 轮一直遵守）

- 只改当前工程 `E:\small model\plugins\storydesk` 的源码和 `docs/`、`dev/`；**不要改**已装插件缓存、`storydesk-release`、`E:\small model\Tela` 或旧画布工程。
- 不推送、不合并 `main`，除非用户明确要求；不碰其他分支（`storydesk`、`storydesk-ui-polish`、`feat/studio-desk-canvas-overnight` 是别的线）。
- 根目录下的 `storydesk/` 是本地预览自动生成的工程目录（未跟踪），**不要提交进 git**。
- 交付文件/新增脚本用英文+数字命名；UI 文案用简体中文；给用户汇报只讲人话，不贴技术细节。
- 每轮做完先自测、截图全分辨率逐块复查文字排版、本地提交并停下等用户确认；不要一口气连做四轮后直接推送。
- 测试不依赖真实 GPU/真 Studio：整页 e2e 用 `dev/fake-studio.mjs` + 真实 `dist/server.mjs` + headless Edge；如需真机测试先确认。
- 预览环境（当前 `17901`）：用 `STORYDESK_DATA` 指向 `dev/shots/round13-real-data` 启动 `node dist/server.mjs --web=17901`；数据目录在 `.gitignore` 里。启动命令示例（Git Bash）：
  ```bash
  cd "E:/small model/plugins/storydesk"
  npm run build
  STORYDESK_DATA="E:/small model/plugins/storydesk/dev/shots/round13-real-data" node dist/server.mjs --web=17901
  ```
  启动日志会给出带 `#k=` 的预览地址；重启后旧链接会失效。

## 常用命令（Git Bash）

```bash
cd "E:/small model/plugins/storydesk"
npm run check        # tsc --noEmit，必须零输出
npm test             # 单测（当前 280）
npm run build        # 只构建 dist/，不升版本、不暂存
# 整页 e2e（需 NODE_PATH）
NODE_PATH="E:/small model/TelaCanvas/node_modules" node dev/e2e-layout.mjs
NODE_PATH="E:/small model/TelaCanvas/node_modules" node dev/e2e-shots.mjs
NODE_PATH="E:/small model/TelaCanvas/node_modules" node dev/e2e-tidy.mjs
NODE_PATH="E:/small model/TelaCanvas/node_modules" node dev/real-round22.mjs
```

## 关键代码位置

- 架构总览：`docs/ARCHITECTURE.md`
- 画布：`src/ui/canvas/CanvasView.tsx`、`src/ui/canvas/geometry.ts`（纯函数，优先在这里加对齐/选区计算并配单测）、`src/ui/canvas/viewport.ts`
- 卡片与样式：`src/ui/canvas/chrome.tsx`（NodeFrame）、`src/ui/styles/canvas.css`、`src/ui/styles/nodes.css`、`src/ui/styles/tokens.css`
- 状态与撤销：`src/ui/state/state.ts`、`src/ui/state/queue.ts`、`src/ui/state/history.ts`、`src/ui/state/live.ts`
- 设置：`src/ui/views/settings/canvas.tsx`（画布设置已有开关/宽高，可加对齐开关/吸附设置）
- 现有画布 e2e：`dev/e2e-layout.mjs`、`dev/e2e-shots.mjs`、`dev/e2e-tidy.mjs`、`dev/real-round20.mjs`（可参考临时工程/假 Studio 起服务方式）
- 当前演示工程/备份（预览用）：`dev/shots/round13-real-ws/legacy-demo/old-backup.json`；《基石 · 夜港栈桥》工程在 `dev/shots/round13-real-ws/storydesk/keystone-pier`

## 交付记录

- 最新一轮文档：`docs/ROUND-22.md`
- 最新整页测试：`dev/real-round22.mjs`，报告 `dev/shots/round22-report.json`
- 本轮截图：`dev/shots/round22-*.png`
- 各轮汇总文档：`docs/ROUND-*.md`
