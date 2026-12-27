# TelaCanvas 的 ZCode 插件（`plugin/`）

把 `desktop/` 这个画布装进 ZCode：右侧栏多一个 **「TelaCanvas 画布」** 标签，点开就是画布本身。画布程序不用改，也不占 ZCode 的空间——面板里放的是画布服务在自己的本机端口上给出的那一页。

## 它做了什么

- **面板**（`ui://telacanvas/panel.html`）：一页很小的 HTML，只有一个撑满面板的内嵌页面，地址是画布服务的 `http://127.0.0.1:<端口>/#k=<钥匙>`。ZCode 之所以肯放这一页进来，是因为资源元数据里把画布服务的那个地址写进了 `frameDomains`（ZCode 只认 `https:` 和 `http://127.0.0.1`，写别的会被丢掉）。
- **打开面板时**：先按数据文件夹里的 `host.json` 找正在运行的画布服务（用 `/healthz` 核对实例号，不凭记录）；没有就启动一个（`node dist-server/server.mjs --no-open`，没有窗口、不随 ZCode 退出），等它答应再把地址给面板。启动日志在 `%APPDATA%\TelaCanvas\logs\host.log`。
- **`open_canvas` 工具**：给对话里的代理用。用户说「打开画布」时调用，做的事同上，返回画布地址，并提示用户去点右侧栏的标签。
- 这条路上**从不结束任何进程**：已经在运行的画布服务原样接上；双击 `start-telacanvas.bat` 打开的也是同一个。

## 装进 ZCode

```bash
cd desktop
npm run build          # 画布本体（dist/ + dist-server/）
npm run build:plugin   # 插件服务 + 把清单、服务、画布构建产物复制到发布目录
```

发布目录默认是 `E:\small model\plugins\telacanvas-release`（和剧本分镜台同一个本地插件市场 `storydesk-dev`）；`--release=<文件夹>` 可以指到别处，`--no-stage` 只打包不复制。

然后在 ZCode 里：插件市场 → `storydesk-dev` → 安装 / 更新 **TelaCanvas 画布（telacanvas）** → **新开一个任务**（插件在新任务里才加载）→ 右侧栏标签里点「TelaCanvas 画布」。

命令行装法（在 Git Bash 里）：

```bash
ELECTRON_RUN_AS_NODE=1 "D:/zcode_data/Zcode/ZCode.exe" "D:/zcode_data/Zcode/resources/glm/zcode.cjs" plugins validate "E:/small model/plugins/telacanvas-release"
ELECTRON_RUN_AS_NODE=1 "D:/zcode_data/Zcode/ZCode.exe" "D:/zcode_data/Zcode/resources/glm/zcode.cjs" plugins install telacanvas@storydesk-dev
```

**改了版本要升版本号**：`plugins update` 只认 `.zcode-plugin/plugin.json` 里的 `version` 变化。

## 检查与测试

- `npm run check` 已包含插件的类型检查；`npm test` 已包含 `plugin/src/*.test.ts`（找服务 / 起服务 / 面板元数据 / 工具返回）。
- `node plugin/dev/check-panel.mjs`：用无头浏览器搭一个和 ZCode 面板同样规矩的环境（同一条内容安全策略、同样的 sandbox 标志、顶层换成别的站点），把真实面板页放进去，确认画布能在里面显示和操作，并留一张截图到 `e2e/shots/plugin-panel.png`。需要画布服务已经在运行。

## 面板里的已知限制

来自 ZCode 给插件面板定的规矩（`sandbox="allow-scripts allow-same-origin allow-forms`），画布在这个面板里会少几样东西：

- **没有系统对话框**：`window.confirm` 会直接返回「取消」。目前只有一处用到——画布在磁盘上被别处改过、你这边还有未保存改动时的「覆盖 / 重新读取」二选一；在面板里这两个按钮会没反应，改用浏览器打开画布处理。
- **没有弹窗和下载**：`window.open`、`target="_blank"` 和浏览器下载会被拦下。画布的「下载」是服务端复制到你选的位置，不走这条路，不受影响。
- 右侧面板比浏览器窗口窄。嫌挤就把 ZCode 面板拉宽，或者用浏览器打开同一个画布（两边是同一个服务、同一份数据）。

## 结构

| 文件 | 内容 |
| --- | --- |
| `src/host.ts` | 找正在运行的画布服务，或启动一个并等它答应；复用 `server/instance.ts` 的记录与核对 |
| `src/panel.ts` | 面板页（撑满的内嵌画布） |
| `src/server.ts` | MCP 服务：面板资源 + `open_canvas` 工具 |
| `.zcode-plugin/plugin.json` | 插件清单（面板标签、图标、MCP 服务） |
| `build.mjs` | 打包插件服务，并把要装的东西复制到发布目录 |
| `dev/check-panel.mjs` | 模拟 ZCode 面板环境的无头浏览器检查 |
