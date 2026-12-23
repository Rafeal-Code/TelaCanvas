# StoryDesk（c18d8d1，StoryDesk UI pass 5/5）实机截图索引

- 预览方式：仓库自带静态预览服务 `node dev/serve.mjs 17898`（服务 `dist/ui/panel.html`，由 `npm run build` 生成），打开内置内存 mock 模式 `?mock=1`（无 AI Key 态用 `?mock=1&noai=1`）。
- 实际访问地址：`http://127.0.0.1:17898/?mock=1` 与 `http://127.0.0.1:17898/?mock=1&noai=1`（本机端口 17898）。
- 截图环境：Chromium（`/opt/google/chrome/chrome`）headless，每个视图使用独立隔离浏览器上下文（全新 localStorage/内存态），视口 `1440×900` CSS 像素，`deviceScaleFactor=2`，浅/深色由 `prefers-color-scheme` 驱动。
- 尺寸说明：整屏图为 2880×1800 像素；标注「卡片/区域特写」的图仍是 1440×900 视口下以 2x 缩放截取的局部像素尺寸。
- 数据与接口：示例工程《雨夜灯塔》来自仓库内置 mock（`src/ui/dev/mock.ts`），草稿预览走 mock 内存响应；全程拦截非 `127.0.0.1:17898` 请求，未调用任何真实模型/API，未修改源码、未提交、未推送。

| 文件名 | 像素尺寸 | 视图与内容说明 | 主题 | 实际访问 URL |
| --- | --- | --- | --- | --- |
| storydesk-console-card-empty-light.png | 842×574 | 创作台画布卡（100% 缩放）：初始空输入态（未填要求、未出草稿），完整卡片含标题、技能选择、说明与输入框 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-console-skill-menu-light.png | 912×1194 | 创作台技能下拉弹层（画布卡内）：整集/单场/全片分组技能、说明与当前勾选 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-console-modal-empty-light.png | 2880×1800 | 创作台弹窗：初始空态（未填要求、未出草稿），背后为剧本页与完整壳层 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-console-filled-light.png | 2880×1800 | 创作台弹窗：有内容态（选「拆分镜」+ 已填要求 + 内置内存 mock 生成的草稿预览与变更列表，未访问真实模型） | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-console-filled-dark.png | 2880×1800 | 创作台弹窗：有内容草稿预览态（深色主题） | 深色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-console-noai-light.png | 2880×1800 | 创作台未配置 AI 接口态（?mock=1&noai=1）：主按钮变为「去配置 AI 接口」 | 浅色 | http://127.0.0.1:17898/?mock=1&noai=1 |
| storydesk-console-empty-dark.png | 842×574 | 创作台画布卡初始空态（深色主题 100% 特写） | 深色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-blocks-capsules-light.png | 554×594 | 画布场景卡积木与类型胶囊（浅色，非远景缩放整卡特写：动作/音乐/对白/字卡/转场等胶囊） | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-blocks-type-menu-light.png | 730×1184 | 积木类型胶囊下拉菜单：非远景缩放下点击胶囊弹出类型菜单（避开顶栏与 Dock） | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-blocks-capsules-dark.png | 554×594 | 画布场景卡积木与类型胶囊（深色，非远景缩放整卡特写：动作/音乐/对白/字卡/转场等胶囊） | 深色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-script-light.png | 2880×1800 | 剧本页：左侧剧本积木与右侧该场分镜表混排（含顶栏与底栏） | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-script-long-zh-light.png | 2800×1020 | 剧本页长中文排版：长动作段落、场标题、类型/人物胶囊与右侧分镜表同框 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-script-dark.png | 2880×1800 | 剧本页（深色主题整屏） | 深色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-canvas-semantic-fit-light.png | 2880×1800 | 画布适配视图（55% 语义缩放紧凑档）：卡片折叠为摘要、细连线，含顶栏、Dock 与提示条 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-canvas-nodes-wires-light.png | 2880×1800 | 画布 100%：展开节点卡、连线与端口，点击第 2 场卡头后相关连线点亮/其余变淡 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-canvas-ports-light.png | 1040×720 | 画布 100% 端口特写：场次卡右侧输出端口悬停放大与高亮光环、相邻连线 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-canvas-far-zoom-light.png | 2880×1800 | 画布远景语义缩放（32%）：远景下节点摘要与连线对比 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-canvas-nodes-wires-dark.png | 2880×1800 | 画布 100% 节点、连线与端口（深色主题，选中连线高亮） | 深色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-settings-ai-light.png | 2880×1800 | 设置与自定义：AI 服务分组列表（三组分区的左侧导航 + inset 分组列表），展开首个供应商配置行 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-settings-duration-light.png | 2880×1800 | 设置与自定义：本项目的时长分组列表 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-settings-blocks-light.png | 2880×1800 | 设置与自定义：积木类型分组列表（类型胶囊与颜色） | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-settings-ai-dark.png | 2880×1800 | 设置与自定义：AI 服务分组列表（深色主题） | 深色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-chrome-bars-tip-light.png | 2880×1800 | 壳层全景：顶部栏、底部 Dock 与画布提示条（.canvas-hint）同框 | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-chrome-project-menu-light.png | 2872×510 | 顶部工具栏与项目下拉菜单弹层（新建/打开项目、导入导出等） | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-chrome-bars-tip-dark.png | 2880×1800 | 壳层全景（深色主题）：顶部栏、底部 Dock 与提示条暗色表现 | 深色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-board-table-light.png | 2880×1800 | 补充视图：分镜表（一行一镜表格、时长与超时标记、首帧列） | 浅色 | http://127.0.0.1:17898/?mock=1 |
| storydesk-structure-light.png | 2880×1800 | 补充视图：结构板（节拍列与场次卡排布） | 浅色 | http://127.0.0.1:17898/?mock=1 |

## 宿主限制说明

StoryDesk 正式运行时是 ZCode 右侧栏的 MCP Apps 面板（`surface` transport）。本次截图使用仓库自带的 `?mock=1` 浏览器预览（`dev/serve.mjs` + `src/ui/dev/mock.ts`）：UI 组件、样式与交互均为仓库真实构建产物，因此未包含 ZCode 宿主外框/宿主主题桥、真实文件系统目录选择器与落盘工程目录（数据仅存于内存 mock）。
