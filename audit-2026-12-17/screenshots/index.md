# 截图索引 · TelaCanvas 782cb35

- 采集：Playwright + 本机 Chrome 157（Linux），`http://127.0.0.1:4310`（`node scripts/preview.mjs` mock）
- 主画面：1440×900，deviceScaleFactor=2（PNG 像素 2880×1800）
- 响应式：1x；宽 1920/1440/1280/1024/900/420
- 主题：深色为预览默认；浅色在页面加载后切 `data-theme=light`（预览 bootstrap 会强制写回 dark）
- 数据：用 `localStorage.telaBoards` 注入固定 board（初始 / 生成后 / 编辑 / 缺口 / 工作空间 / 生成节点 / 长文本），不使用随机数据
- 未做任何裁剪美化、AI 重绘或颜色调整；仅对局部证据图做了区域裁切

## 六画面主证据

| 编号 | 文件 | 画面 / 状态 | 视口·主题 | 用途 |
| --- | --- | --- | --- | --- |
| S01 | `S01-initial-1440.png` | 初始态（手册条 + 输入 + 五个素材接口 + 手动创建） | 1440×900·深·2x | 画面 1 总览 |
| S01b | `S01b-initial-manual-open.png` | 操作手册展开 | 1440×900·深·2x | 手册排版、箭头方向 |
| S01c | `S01c-initial-manual-create.png` | 手动创建展开（裁切） | 1440×900·深·2x | H-01 全屏证据 |
| S01d | `S01d-manual-clip.png` | 手动创建裁切特写 | 裁切 | H-01 特写 |
| S02 | `S02-generated-1440.png` | 生成后三卡（台面顶部） | 1440×900·深·2x | 画面 2 总览 |
| S02b | `S02b-generated-materials.png` | 台面滚到底：素材卡与剧本脚部 | 1440×900·深·2x | 素材行动作、底部按钮 |
| S02c | `S02c-generated-scrollbars.png` | 不隐藏滚动条的重拍 | 1440×900·深·2x | 滚动条观察（overlay，宽 0） |
| S02d | `S02d-storyboard-card.png` | 分镜卡特写 | 裁切 | H-03 列宽、L-03/L-04/L-06 |
| S03 | `S03-canvas-1440.png` | 预置画布卡片（被台面遮挡/出屏） | 1440×900·深·2x | 画布遮挡 |
| S03b | `S03b-detach-auto.png` | 点「放到画布」后卡片消失 | 1440×900·深·2x | H-02 主证据 |
| S03c | `S03c-canvas-cards.png` | 画布上的剧本卡 + 分镜卡（无台面） | 1440×900·深·2x | M-05 双层标题 |
| S04 | `S04-script-edit-1440.png` | 剧本编辑态整屏 | 1440×900·深·2x | M-01 总览 |
| S04b | `S04b-edit-card-top.png` | 编辑卡顶部特写 | 裁切 | M-01 控件密度 |
| S05 | `S05-gaps-1440.png` | 素材缺口 details 展开 | 1440×900·深·2x | M-02 总览 |
| S05b | `S05b-gap-card.png` | 分镜卡 + 缺口列表特写 | 裁切 | M-02 动作缺失 |
| S06 | `S06-workspaces-1440.png` | 工作空间侧栏（旧“项目画布”） | 1440×900·深·2x | M-03 / I-02 |
| S06b | `S06b-new-studio.png` | 新建创作台后的初始态 | 1440×900·深·2x | 新台可用性、I-01 |
| S07 | `S07-gen-nodes-1600.png` | video/image/mie/swap/text 生成卡 | 1600×1000·深·1x | 需求 5 专项核验 |
| S08 | `S08-drag-mid.png` | 拖动分镜卡中（无投放区） | 1440×900·深·2x | H-02 / L-02 |
| S08b | `S08b-drag-dropped.png` | 拖回台面松手 | 1440×900·深·2x | 收回反馈 |
| S09 | `S09-longtext-1440.png` | 超长工作空间标题 + 超长提示词 | 1440×900·深·2x | 截断/换行 |
| S09b | `S09b-long-material.png` | 超长素材名/简介 | 裁切 | L-05 截断且无 title |
| S10 | `S10-focus-ring.png` | Tab 到顶栏工作空间按钮 | 1440×900·深·2x | 焦点可见性 |

## 深 / 浅主题对照（T）

| 文件 | 画面 | 主题 |
| --- | --- | --- |
| `S01-initial-1440-light.png` | 初始态 | 浅色 |
| `S02-generated-1440-light.png` | 生成后三卡 | 浅色 |
| `S03-canvas-1440-light.png` | 画布卡片 | 浅色 |
| `S03c-canvas-cards-light.png` | 画布双卡 | 浅色 |
| `S04-script-edit-1440-light.png` | 剧本编辑 | 浅色 |
| `S05-gaps-1440-light.png` | 素材缺口 | 浅色 |
| `S06-workspaces-1440-light.png` | 工作空间 | 浅色 |
| `S07-gen-nodes-1600-light.png` | 生成节点卡 | 浅色 |

## 响应式（R）

| 文件 | 视口 | 观察 |
| --- | --- | --- |
| `R01-1920-generated.png` | 1920×1080 | 台面 1120 居中，两侧留白；素材卡仍在首屏外 |
| `R02-1440-generated.png` | 1440×900 | 两列 541/541；表格裁切 55px |
| `R03-1280-generated.png` | 1280×800 | 左右各 80px；表格裁切 55px |
| `R04-1024-generated.png` | 1024×768 | 仍双列；表格裁切 134px |
| `R05-900-generated.png` | 900×800 | 底部抽屉、单列 |
| `R06-420-generated.png` | 420×860 | 底部抽屉；素材胶囊换行；表格 560/333 |

## 设计线框参考（未修改原文件）

| 文件 | 对应画面 |
| --- | --- |
| `reference/s1.png` | 初始态 |
| `reference/s2.png` | 生成后三卡 |
| `reference/s3.png` | 卡片拖到画布 |
| `reference/s4.png` | 剧本阅读与编辑 |
| `reference/s5.png` | 素材缺口 |
| `reference/s6.png` | 新建创作台 / 工作空间 |

## 联系表

- `contact-sheet.png`：18 张关键截图 3 列拼版（HTML 渲染后整页截图，非图像合成美化）

## 备注

- 预览左下角的「Mock 服务 / 播放队列」面板是 mock 预览自身 UI，不属于产品页面；报告中未据此判定问题。
- 本机无 Segoe UI / Microsoft YaHei，回退到 Noto Sans CJK；Windows 上的字形宽度可能略有差异（见报告“范围与限制”）。
