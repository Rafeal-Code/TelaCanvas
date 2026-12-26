# TelaCanvas 桌面版（`desktop/`）

Updream 式的节点画布软件版：图片、视频、生成节点自己连线，工作流藏在节点背后；后台接本机 Tela Studio 引擎。

## 运行

```bash
npm install
npm run build        # 界面（dist/）+ 本地服务（dist-server/）
npm start            # 启动后打印 TELACANVAS_URL=http://127.0.0.1:17880/#k=<钥匙>
```

- `npm start -- --no-open`：不自动打开浏览器；`--port=`、`--data=`、`--project=` 可选。
- 开发：`npm run dev`（界面热更新 + 服务自动重启，什么都不自动打开）。
- 检查与测试：`npm run check`、`npm test`、`npm run e2e`（先 `npm run build`）。

## 结构

| 目录 | 内容 |
| --- | --- |
| `core/` | 纯 TypeScript 领域层：画布文档、13 种节点、连线规则、生成配方、和本地服务的契约 |
| `server/` | Node 本地服务：单端口回环 + 访问钥匙；工程存盘、素材探测、Tela 对接、串行任务队列、FFmpeg（抽帧 / 拼接 / 预览图） |
| `src/` | React 渲染层（`@xyflow/react` 画布、zustand 状态、Tailwind 4） |
| `e2e/` | 假 Tela Studio 和无头浏览器端到端测试 |

## 这个软件守住的规矩

- 素材默认直接读原文件，不复制、不移动、不删除；只有「下载」才会复制一份到用户选的位置。
- 只连本机的回环地址；Studio 的密钥和本机路径不会进入页面。
- 上传给引擎的文件名一律是英文数字（引擎对中文路径有问题）。
- 提交顺序固定：检查 → 上传 → 向引擎核对参数 → 先把回执写进磁盘 → 提交。结果不明时标记「未知」等人核对，绝不自动重发。
- 从不取消、删除或暂停引擎里的任务，也从不结束不是自己启动的进程。
- 引擎的完整状态接口每读一次都会让 Studio 拉起一次自检，所以只在首次连接、手动刷新和空闲时偶尔读；生成期间只读轻量的进度接口。
