# Tela Canvas

在 Windows 本地用节点连接提示词、参考素材、Tela 生成任务和后续视频超分。前端使用浏览器，Python 服务只监听本机。项目不包含模型权重、Tela 引擎、ComfyUI 工作台、私人素材或生成记录。

## 运行

使用 Windows 10/11、Python 3.13（含 Tkinter）和近期版本的 Chrome 或 Edge。终端进入本仓库，运行

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe launch.py
```

以后可直接双击 `启动画布.cmd`。入口为 http://127.0.0.1:17888 。没有生成后端也可以编辑画布和浏览素材。显示服务未连接时，检查相应端口和仓库目录中的日志。

## 生成环境

推荐把各个已配置的项目放在同一个父目录下。使用以下目录名以便启动器定位服务。

```text
workspace/
  TelaCanvas/
  Tela/            # 含 studio/、outputs/ 和已配置的模型
  MieTela/         # 可选，含 app/server.py 和 Start-MieTela.ps1
  SeedVR2/         # 可选，含 Start-SeedVR2.ps1、input/、output/
```

- **Tela Studio** 使用 17860 端口。启动器会尝试调用相邻的 `Tela/studio/.venv/Scripts/python.exe`。如使用独立启动器，请先打开 Studio。外部素材使用 FFprobe 检查，请将 FFmpeg 和 FFprobe 加入 PATH。建议使用纯英文的工作目录。测试过的 Studio 版本为 0.4.9。
- **Mie 两阶段** 依赖兼容的 MieTela 工作台（17870）和专用 ComfyUI（8191），需要支持会话、预览和高清重建 API。仅安装 ComfyUI 节点不会提供工作台 API。可用环境变量 `MIE_PYTHON` 指定工作台 Python。
- **SeedVR2** 使用 8192 端口。节点、模型名称和分块参数见 `seed.json`。请先配置模型和原生节点。默认等待人工审核，自动衔接时保持一个画布窗口打开。
- **硬件读数** 需要 NVIDIA 驱动提供的 nvidia-smi。CPU 温度脚本只适用于支持 Lenovo GameZone WMI 的机型，需单独授权。图表仅用于观察，不会自动停机。
- **提示词** 可使用本地六段模板。AI 扩写需在 Studio 配置可用模型。云端扩写会把草稿及选中的参考图发给所选服务商。

## 画布操作

左键双击或右键单击空白处添加节点，拖动空白处平移，滚轮缩放。拖出节点端口可以选择上游或下游。提示词节点右下角可调整宽高，双击手柄重置。多图引用可在缩略图下重新排序。新式下拉菜单依赖浏览器的可自定义 select 支持，旧浏览器使用系统菜单。

画布保存在当前浏览器的本地存储。清理网站数据会清除画布。目录树中移动文件会改变磁盘上的真实位置，请留意外部项目的路径引用。运行时仅接入可信素材目录，不要将本地服务端口 17888–17892 暴露到公网。关闭浏览器不会结束后台推理。

## 开发

页面使用原生 HTML、CSS 和 JavaScript。已包含 Lucide 图标及其授权声明，见 [LUCIDE-LICENSE.txt](LUCIDE-LICENSE.txt)。运行画布后，可使用 Node.js 和已安装的 Chrome 做交互测试。

```powershell
npm install --no-save playwright-core
node controls-test.cjs
```

测试使用独立的浏览器上下文，不提交渲染任务。

## 创作与画布

- Ctrl 加左键拖框多选，拖动节点顶部可整组移动。外观设置提供四套配色、单项调色和动效设置。
- 导演台支持图片、视频抽帧和文本参考，音频只读取备注。需要支持视觉的模型。云端调用会先确认。托管时请保持页面打开，参阅[托管手册](托管工作手册.md)。
- 导演和剪辑服务使用本机 17892 端口。视频处理需要 PATH 中的 FFmpeg 和 FFprobe，导出场景需要 Blender。历史删除会移动真实文件到项目回收区。
- 原生放大预设依赖兼容的 Tela Studio、引擎和模型。部分 Studio 版本会拒绝 Turbo 3+1 的步数配置。本仓库不包含外部后端补丁。
