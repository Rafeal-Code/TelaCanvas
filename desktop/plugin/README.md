# TelaCanvas：独立可用、也能接进各家 AI 工具的节点画布

把 `desktop/` 这个画布变成一个标准发布包，支持三种打开方式（用的是同一个后台服务、同一份工程数据）：

1. **独立于任何 harness（AI 工具）打开**：双击 `start-canvas.bat`（macOS/Linux 用 `start-canvas.command` / `start-canvas.sh`），或运行 `node standalone.mjs`，后台服务没开就拉起来并自动打开默认浏览器，已经在跑就直接把浏览器切过去。关闭启动窗口不影响画布继续运行；`node standalone.mjs --stop` 可安全停止（有任务在生成时会拒绝，`--force` 才强停）。用 `node setup-harness.mjs` 查看多 harness 配置助手说明。
2. **作为 MCP 插件接进各家 harness，在右侧/内嵌面板打开**：
   - **ZCode**：走 `.zcode-plugin/plugin.json` 原生右侧栏「TelaCanvas 画布」标签 + `canvas_*` 工具。
   - **支持 MCP Apps 的客户端**（Claude 系列、VS Code、Cursor 等逐步支持该标准的客户端）：`open_canvas` 工具已声明 `_meta.ui.resourceUri = ui://telacanvas/panel.html`（以及 `openai/outputTemplate`），资源为 `text/html;profile=mcp-app` 并带 `csp.frameDomains`，客户端可直接内嵌渲染画布面板。
   - **不支持内嵌面板的 harness**：AI 调用 `open_canvas`（可传 `openInBrowser: true`）拿到带 token 的画布地址，或直接在默认浏览器打开；所有 `canvas_*` 操作工具照常可用。
3. **Claude Code 插件形式**：发布包同时带 `.claude-plugin/plugin.json`（MCP 用 `${CLAUDE_PLUGIN_ROOT}/dist/server.mjs`）和 `skills/telacanvas/SKILL.md`，可作为 Claude Code 插件目录加载。

## 多 harness 一键配置助手（`setup-harness.mjs`）

在发布包目录（或仓库构建后的 `plugin/dist/setup-harness.mjs`）运行：

```bash
# 默认只预览、不写任何文件，打印每个工具的配置路径和手工片段
node setup-harness.mjs

# 只写入某几个 harness（会保留原有其它 MCP/设置、自动备份原文件为 .bak-telacanvas）
node setup-harness.mjs --harness=cursor,workbuddy,codex --write

# Claude Code：推荐用官方 CLI（预览里会给出完整命令）；也可指定项目写 .mcp.json
node setup-harness.mjs --harness=claude-code --project="E:/path/to/project" --write
```

支持的目标与要点：

| harness | 写入位置 / 方式 | 备注 |
| --- | --- | --- |
| ZCode | 插件市场 `telacanvas@storydesk-dev` | 原生右侧面板标签，不用改配置文件 |
| Claude Code | `claude mcp add telacanvas -- <node> <server.mjs>` 或项目 `.mcp.json` | 也可作为插件加载 |
| Claude Desktop | `claude_desktop_config.json` 的 `mcpServers` | 改完重启桌面版 |
| Codex | `~/.codex/config.toml` 的 `[mcp_servers.telacanvas]` | 已有不同路径段时不强行覆盖，提示替换 |
| Cursor | `~/.cursor/mcp.json` | 合并保留其它服务 |
| WorkBuddy | `~/.workbuddy-ai/mcp.json` | **写后需在「连接器管理 → 自定义连接器 → 信任（Trust）」启用** |
| Gemini CLI | `~/.gemini/settings.json` | 合并保留其它设置 |
| VS Code (Copilot) | 用户级 `mcp.json`（顶层键 `servers`） | 重启 Copilot Chat 会话 |

所有 JSON 写入都兼容带注释/尾逗号的 JSONC 原文件读取；若原文件损坏到无法解析，**绝不覆盖**，只打印手工片段。命令里写入的是当前 `node.exe` 的绝对路径，避免 harness 找不到 `node`。

## 它做了什么

- **面板**（`ui://telacanvas/panel.html`）：一页很小的 HTML，只有一个撑满面板的内嵌页面，地址是画布服务的 `http://127.0.0.1:<端口>/#k=<钥匙>`。ZCode 之所以肯放这一页进来，是因为资源元数据里把画布服务的那个地址写进了 `frameDomains`（ZCode 只认 `https:` 和 `http://127.0.0.1`，写别的会被丢掉）。
- **打开面板时**：先按数据文件夹里的 `host.json` 找正在运行的画布服务（用 `/healthz` 核对实例号，不凭记录）；没有就启动一个（`node dist-server/server.mjs --no-open`，没有窗口、不随 ZCode 退出），等它答应再把地址给面板。启动日志在 `%APPDATA%\TelaCanvas\logs\host.log`。
- **`open_canvas` 工具**：给对话里的代理用。用户说「打开画布」时调用，做的事同上，返回画布地址。
- **`canvas_*` 工具（0.1.2 起）**：让对话里的代理直接操作画布——看节点、改提示词和参数、连线断线、预检、提交生成、看进度、列工程/切工程。全部走画布服务自己的 `/rpc`；代理每保存一次，宿主就广播一次，用户开着的画布页面当场跟上（保留他选中的节点和撤销记录）。详见下文「代理怎么操作画布」。
- 这条路上**从不结束任何进程**：已经在运行的画布服务原样接上；双击 `start-telacanvas.bat` 打开的也是同一个。
- 画布里勾了「打开画布时自动启动引擎」的话，插件拉起画布服务的那一刻，画布服务自己会顺手把 Tela Studio 也拉起来（这是画布本体的功能，插件不另外起 Studio）。引擎的检测、启动和「一键安装」都在画布页面里（右上角引擎按钮 →「检测 / 安装引擎…」），插件没有给代理装这几种工具：装不装、跑不跑引擎，由用户在页面上点。

## 代理怎么操作画布

工具一共十个，都只动当前打开的工程；节点可以用 **id 或标题** 指代（标题不分大小写，重名用 id）。

| 工具 | 干什么 |
| --- | --- |
| `canvas_list_nodes` | 列出全部节点：id、类型、标题、输入口接的是谁、输出去哪、最近一次结果文件 |
| `canvas_get_node` | 看一个节点的完整提示词、负面词、参数和连线 |
| `canvas_update_node` | 改字段：`prompt` / `negative` / `title` / `seconds` / `aspect` / `count` / `seed` / `mode` / `recipe` 等。**不许碰** `versions`、`runId` 这类运行时状态 |
| `canvas_connect` | 连线：`from`（上游）→ `to`（下游）。`slot` 选口：`prompt`（文本节点用这个）、`first` / `last`、`ref`（第一个空参考槽）/ `ref:N`、`clip`、`canvas` / `mask` 等，按下游节点真实的口来；不给就按上游类型自动挑第一个合适的空口。同一对节点重复连是空操作；单输入口（提示词/首帧/尾帧…）已有线时替换；点名一个被别的节点占着的参考槽会拒绝并列出空槽；点名当前工作流模式用不到的口（比如多参考模式下的「首帧」）也会拒绝并说明是哪个模式 |
| `canvas_disconnect` | 断线；给 `slot` 只断那个口，不给全断 |
| `canvas_preflight` | 编译出要发的内容，核对提示词、参考图、引擎状态，列阻塞项和提醒。**不生成** |
| `canvas_generate` | 提交生成。默认等它跑完返回结果路径；`wait: false` 立刻返回任务 id |
| `canvas_run_status` | 不给 `runId` 列进行中和最近的任务；给了就等那个任务结束 |
| `canvas_list_projects` | 列工程并标出当前打开的 |
| `canvas_open_project` | 切工程（有任务在跑会被拒） |

几条设计上的规矩：

- **只认正在跑的服务，绝不自己拉起**：`open_canvas` 之外的工具发现服务没开就直接报错，不去猜端口、不去起进程。
- **当前工程问宿主自己**（`project.current`，直接读它内存里打开的那一份）：不重读磁盘、不重启文件监视、不触发任务恢复、不看启动参数——`canvas_open_project` 切过工程之后，后面的工具自然就落在新工程上。宿主还没打开任何工程时才会报错，让用户先在画布里打开一个；**不按更新时间猜**，不乱切用户的工程。
- **切工程会通知页面**：`canvas_open_project` 让宿主广播 `project.opened`，用户开着的画布页面跟着切过去；他那边要是还有没保存的改动，页面会先问一句，不会悄悄丢掉。
- **改动画布必带版本号和工程目录**：每次保存都带着读到时的 `revision` 和工程 `dir`，磁盘上版本不一致宿主会拒绝（`revision_conflict`），这时重读一次再试；还冲突就报错。宿主已经切到别的工程时保存也会被拒（`project_mismatch`），**不重试**——绝不会有东西被写进错误的工程。页面上没保存的改动永远不会被代理顶掉。
- **生成只在用户明确要求时调**：工具本身不知道用户说没说「生成」，这条由插件的 `instructions` 交代给模型——用户说「优化提示词」只改不跑，说「直接跑」先 `canvas_preflight` 再 `canvas_generate`。
- 改节点字段有白名单（`tools.ts` 的 `EDITABLE`），防止把运行时状态改坏。
- **采样用现成方案，不手填参数**：`recipe` 选的是 Studio「配置中心」里的同款方案（`core/studio-recipes.ts`），id 有 `native25`（原生 25 步全质量）、`czx15`（CZX 15 步电影渐进流）、`pika6` / `pika8`、`lightx2v8` / `lightx2v4`、`anyflow4` / `anyflow6` / `anyflow8`、`pih3_dwd`（视频），`image_poster`（4K 超分海报，生图）；`""` 回到自动。编译时按 Studio 自己发的字段原样展开，不带 `expert_override`，缺 LoRA 之类的问题由 Studio 的防呆引擎在预检时报出来。方案设了就覆盖 `steps` / `sampler` / `cfg` / `loraMode`。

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

- `npm run check` 已包含插件的类型检查；`npm test` 已包含 `plugin/src/*.test.ts`（找服务 / 起服务 / 面板元数据 / 工具返回；`tools.test.ts` 用一个假的画布服务把改节点、连线、版本冲突重试、幂等等行为全部钉死）。
- `node plugin/dev/check-panel.mjs`：用无头浏览器搭一个和 ZCode 面板同样规矩的环境（同一条内容安全策略、同样的 sandbox 标志、顶层换成别的站点），把真实面板页放进去，确认画布能在里面显示和操作，并留一张截图到 `e2e/shots/plugin-panel.png`。需要画布服务已经在运行。

## 面板里的已知限制

来自 ZCode 给插件面板定的规矩（`sandbox="allow-scripts allow-same-origin allow-forms`），画布在这个面板里会少几样东西：

- **没有系统对话框**：`window.confirm` 会直接返回「取消」。画布里因此不用系统对话框——需要「再想一下」的按钮（画布文件冲突时选「读取磁盘版本 / 保留当前版本」、画布服务切到别的工程时选「切过去」、删节点等）都是点一次变成「再点一次确认」，在面板里照常可用。
- **没有弹窗和下载**：`window.open`、`target="_blank"` 和浏览器下载会被拦下。画布的「下载」是服务端复制到你选的位置，不走这条路，不受影响。
- 右侧面板比浏览器窗口窄。嫌挤就把 ZCode 面板拉宽，或者用浏览器打开同一个画布（两边是同一个服务、同一份数据）。

## 结构

| 文件 | 内容 |
| --- | --- |
| `src/host.ts` | 找正在运行的画布服务，或启动一个并等它答应；复用 `server/instance.ts` 的记录与核对 |
| `src/panel.ts` | 面板页（撑满的内嵌画布） |
| `src/server.ts` | MCP 服务：面板资源 + `open_canvas` + 十个 `canvas_*` 工具的注册 |
| `src/canvas.ts` | 画布服务的 RPC 客户端：找正在跑的宿主、读当前工程、带版本号的保存、等任务结束 |
| `src/tools.ts` | `canvas_*` 工具的实现（纯函数 + 依赖注入，可直接单测） |
| `.zcode-plugin/plugin.json` | 插件清单（面板标签、图标、MCP 服务） |
| `build.mjs` | 打包插件服务，并把要装的东西复制到发布目录 |
| `dev/check-panel.mjs` | 模拟 ZCode 面板环境的无头浏览器检查 |
