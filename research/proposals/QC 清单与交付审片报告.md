# QC 清单与交付审片报告（L86）

> 状态：**方案，未实现**。本文只写设计，不含业务代码。
> 覆盖：`research/ledger.md` 第 7 轮 L86（传统 QC 清单与交付报告）；数据源来自 L78–L81（见 `成片缺陷自检与接缝对账.md`），声明项来自 L87。
> 行号在 HEAD `e810764` 上核对；引用写相对路径。

## 1. 背景与目标

现在「审片」只有艺术判断，没有交付级检查。`production_catalog` 只列文件名与 mtime（`media_workspace.py` L775-L794），`/prod/mix` 能把字幕软挂成 `mov_text`（`server.py` L1011），但**没有任何环节验证字幕真的在、响度是多少、帧数对不对**。交付时能不能播、该不该返工，全靠人记得。

目标：把 QC 拆成**可判定**的检查项，每项给「结论 + 实测值 + 阈值 + 阈值出处」，产出一份可下载的报告（JSON / Markdown / CSV）。失败项直接映射到返工动作，而不是一句「看起来还行」。

范围必须说清楚：EBU QC 条目库有 356 项（CC-BY 4.0），其中色域、HDR、AFD、杜比、隐藏字幕、多语言音轨等与「本地单机导出的一个 MP4」无关。本方案**只取子集**，且**不声称合规认证**——报告里必须印这句话。

## 2. MVP 边界

**本轮做：**

1. 11 条检查项的子集（见 4.1），每条带判据、实测值来源、默认阈值与出处。
2. 报告三件套：`review_<hex>.json`（机读）、`review_<hex>.md`（人读）、`review_<hex>.csv`（逐镜）。
3. 报告由前端生成并以 `Blob` + `a.download` 导出，**不新增路由**。
4. 报告显式列出「未判定 / 未覆盖」项，避免假安全感。

**明确不做（硬约束）：**

- 不新增任何 Python/JS 依赖（Pillow、ffmpeg、ffprobe 已有）。
- 不改 `/prod/render` 的请求/响应契约；不改 `clipList`/`trims` 形状。
- 不训练、不引入模型权重；重模型指标（VBench/CLIP/ArcFace/SyncNet）一律**外置，另行决策**。
- 不写业务代码，只写方案。
- **不做 loudnorm 归一**：只报告实测响度，不做自动调平——目标口径 -16 / -23 / -27 LUFS 三选一未决（待决策第 12 项），替产品拍板是错的。
- **不做光敏安全检测**（L87 仍观望）：报告里以显式条目声明「未检测」，不假装覆盖。
- **不声称 EBU/Netflix/院线合规**：报告标题固定为「本地 MP4 交付自检」，不含认证字样。
- 不做服务端落盘（白名单风险见 4.4）。

## 3. 改动点

### 3.1 前端（建议实现角色：前端画布工程师）

| 文件 | 位置 | 改动 |
| --- | --- | --- |
| `js/review.js` | 新增 `qcReport(input)` | 把 `/prod/check` 响应 + 评分卡 `aggregate` 结果组装成报告对象；纯函数、不抛异常 |
| `js/review.js` | 新增 `qcMarkdown(report)` / `qcCsv(rows)` | 两种文本产物；换行固定 `\n`，CSV 按 RFC 4180 转义（`"` 双写、含逗号/换行必加引号） |
| `js/review.js` | 新增 `downloadReport(report)` | `Blob` + `URL.createObjectURL` + `a.download`，导出后 `revokeObjectURL` |
| `js/app.js` | 审片面板（新增分支） | 「生成 QC 报告」按钮 + 逐项表格（结论徽标 / 实测值 / 阈值 / 出处）；只在面板内渲染，**不** `Object.assign` 回节点 |
| `js/app.js` | L3632-L3638 `renderCut` 之后 | 导出成片后可选自动弹一次报告（默认关，避免每次导出都跑 19 s） |
| `tests/js/review.test.mjs` | 追加 | 见第 5 节 |

`hex` 的取法：`crypto.subtle.digest("SHA-1", path|mtime|qc-v1)` 前 12 位。页面跑在 `127.0.0.1`（安全上下文），`crypto.subtle` 可用；若环境不支持则退化为 `Date.now().toString(16)` 并标 `hash:"fallback"`（**未验证**：不同浏览器对 `subtle` 的可用性一致）。

### 3.2 服务端与媒体工程师

**本 proposal 本身零改动。** 所有实测值来自 `POST /prod/check`（`成片缺陷自检与接缝对账.md`），服务端只需按该方案落地一次。唯一可选改动是 4.4 的报告落盘，本轮不做。

## 4. 接口与数据结构

### 4.1 检查项子集（判据 / 来源 / 阈值 / 出处）

| # | 检查项 | 判据 | 实测值来源 | 默认阈值 | 阈值出处 |
| --- | --- | --- | --- | --- | --- |
| 1 | 可解码 / 流结构 | ffprobe 成功且至少 1 条 video 流 | `probe_video`（`media_cli.py` L104-L134） | 不满足即 `fail` | 院线技审口径「可解码」 |
| 2 | 时长一致 | `format.duration` vs `expect.duration` | 同上 | 偏差绝对值 ≤ 1 帧（1/24 ≈ 0.042 s） | `snap_duration`（`render_planner.py` L54-L58） |
| 3 | 帧数一致 | `nb_read_frames` vs `Σ round(d×24)` | `ffprobe -count_frames` | 相等为 `pass`，差 1 帧即 `warn` | L80 |
| 4 | 黑场 | `blackdetect` 区间 | `blackdetect=d=0.1` | 任何 ≥0.1 s 记 `fail`（片头/片尾 3 s 可配白名单） | L78：ffmpeg 默认 `d=2.0` 会漏 0.5 s 黑场 |
| 5 | 冻帧 | `freezedetect` 区间 | `freezedetect=n=0.001:d=0.5` | ≥0.5 s 记 `warn`；与黑场重叠 ≥80% 则抑制 | L78、L79 |
| 6 | 静音 | `silencedetect` 区间 | `silencedetect=n=-50dB:d=1.0` | 接缝处 ≥0.3 s 记 `warn` | L80 |
| 7 | 响度（整段） | `ebur128` 的 `I` | `ffmpeg -filter_complex ebur128=peak=true` | **只报告，`status:"undecided"`** | 口径 -16/-23/-27 未决（待决策第 12 项）；参考 Netflix v1.6：-27 LKFS ±2 LU |
| 8 | 真峰 | `ebur128` 的 `True peak` | 同上 | > -1 dBTP 记 `warn`（不判 `fail`） | EBU QC 0084B（-1/-3 dBTP）、Netflix v1.6（≤-2 dBTP） |
| 9 | 字幕存在性 | `-select_streams s` 的流数 | `ffprobe` | 声明有字幕但为 0 记 `warn`；未声明则为 `skip` | `/prod/mix` 以 `mov_text` 软挂（`server.py` L1011） |
| 10 | 音画流时长差 | 视频流与音频流 `duration` 之差 | `stream_durations` | >40 ms 记 `warn` | L81；round-3 实测 33.67 ms 未触发 |
| 11 | 缺失 take 引用 | `clipListWithTakes` 中 `path` 为空或索引越界 | `js/takes.js` L45-L51 / L105-L125 | 任一即 `fail` | L52/L85 的兜底语义 |

**未覆盖项**（报告里必须逐条声明）：光敏闪烁安全（L87）、色彩/色域/HDR、AFD、杜比、隐藏字幕、多语言轨、EBU 356 项中与本地 MP4 无关的其余条目。

### 4.2 报告 JSON 结构

```json
{
  "version": "qc-v1",
  "report_id": "review_4f2a91c0b7de",
  "generated_at": "2026-12-15T21:40:00+08:00",
  "scope": "本地 MP4 交付自检（EBU QC 子集，不构成合规认证）",
  "target": { "path": "…/cut_abc123.mp4", "name": "cut_abc123.mp4",
              "size": 12345678, "mtime": "2026-12-15T21:31:02+08:00" },
  "tool": { "ffmpeg": "7.1.5", "ffprobe": "7.1.5", "check": "check-v1", "qc": "qc-v1" },
  "summary": { "pass": 7, "warn": 2, "fail": 2, "skip": 0, "undecided": 1 },
  "items": [
    { "id": "decode", "title": "可解码 / 流结构", "status": "pass",
      "value": "1 video / 1 audio", "threshold": null, "source": "ffprobe" },
    { "id": "black", "title": "黑场", "status": "fail",
      "value": "3.041–3.541 s（0.500 s）", "threshold": "≥0.1 s", "source": "blackdetect d=0.1" },
    { "id": "loudness", "title": "响度（整段）", "status": "undecided",
      "value": "-21.8 LUFS / LRA 0.0 LU / TP -16.1 dBTP（合成片实测）", "threshold": null,
      "source": "ebur128", "note": "目标口径未决策，仅报告" }
  ],
  "defects": [
    { "code": "black", "start": 3.041, "end": 3.541, "severity": "error", "detail": "黑场 0.500 s" }
  ],
  "shots": [
    { "scene": "场 12", "shot": "镜头 3", "take": "2/3", "status": "返工",
      "mean": 2.8, "defects": "face_blur", "pick": "备选" }
  ],
  "undecided": ["响度目标 -16/-23/-27 LUFS", "光敏闪烁安全未检测"]
}
```

`status` 五值：`pass` / `warn` / `fail` / `skip` / `undecided`。**`undecided` 是刻意保留的**——把没有决策依据的项强行判成 `pass` 就是在制造假标准。

### 4.3 Markdown 与 CSV

- `qcMarkdown`：标题（含 `scope` 声明）→ 摘要一行（`pass/warn/fail/skip/undecided`）→ 检查项表（同上 5 列）→ 缺陷区间表 → 逐镜表 → 「未判定 / 未覆盖」段 → 工具版本与生成时间。**每条阈值必须带出处**，没有出处的阈值不进表。
- `qcCsv`：逐镜一行，列固定 `report_id,scene,shot,take,status,mean,defects,pick`。转义规则：含 `,` `"` `\n` 的字段整体加引号、内部 `"` 双写（RFC 4180）。中文按 UTF-8 写，不加 BOM（与仓库既有 md 产物一致）。

### 4.4 若将来要服务端落盘（本轮不做）

需要三件事，且都有风险：

1. `media_workspace.py` L198-L203 的 `generated_roots` 增加 `outputs/reports`；
2. 新增文件名正则（仿 `FRAME_NAME_PATTERN`，`media_workspace.py` L41）与 `/prod/report/<name>` 下载分支；
3. 报告与成片的一致性校验（`report_id` 由 `path + mtime` 派生）。

风险：白名单每扩一个目录，「只允许读生成目录」的安全面就大一分；且 `production_catalog`（L775-L794）只扫 SeedVR2 与 `edits` 两个目录，reports 不会被误列，但要注意别把 reports 放进 `edits`。**结论：MVP 走前端 Blob，不落盘。**

## 5. 验证方式

1. **单测** `tests/js/review.test.mjs`：`qcReport` 空输入不抛；`summary` 计数与 `items` 一致；`undecided` 项不进 `pass`；`qcCsv` 含逗号/引号/换行字段的转义；`qcMarkdown` 包含 `scope` 声明与工具版本；`hex` 退化路径返回 `hash:"fallback"`。
2. **回归基线**：`node --test tests/js/*.test.mjs` 本机实测 **76 pass / 0 fail**；新增用例后不得低于此数。
3. **round-7 合成片实跑**（11 s，含设计缺陷；`/prod/check` 落地后逐项填表）：

| 检查项 | 该片的实测值 / 结论 |
| --- | --- |
| 可解码 | `pass`（1 video / 1 audio，640×360，24 fps）— 待实跑确认 |
| 时长一致 | 11.0 s；与 `expect.duration` 差 0 —— 待实跑确认 |
| 帧数一致 | 预期 264（= 11.0 × 24），`-count_frames` 实测值**未记录**，需补测 |
| 黑场 | `fail`，**3.041–3.541**（0.500 s，实测命中） |
| 冻帧 | `fail`，**6.541–8.041**（1.500 s，实测命中） |
| 静音 | 该片接缝处有设计静音段，具体区间**未记录**，需补测 |
| 响度 / 真峰 | **未测**（该批实验未跑 `ebur128`，只有 10 分钟片的耗时数据 1.85 s） |
| 字幕存在性 | 该片无字幕轨 → `skip` |
| 音画流时长差 | round-3 同链路实测 33.67 ms < 40 ms → `pass`（本片未单独测） |
| 缺失 take 引用 | 合成分支无 take，`skip` |
| 总耗时 | 约 19 s（4.1 + 3.8 + 0.62 + 1.85 + 8.9，640×360 / 10 分钟口径） |

4. **报告可读性**：把 `qcMarkdown` 贴进仓库任意 md 预览，表格不塌、中文不乱码；`qcCsv` 用表格软件打开逐镜行数 = take 数。
5. **无法验证**：EBU 广播交付相关项（色域/HDR/AFD/杜比）；Windows 实机（长路径、杀软占用 ffmpeg）；响度口径三选一未决；真峰在 AI 生成片上的典型分布（无样本）；光敏安全（未实现）；`crypto.subtle` 在非安全上下文下的行为。

## 6. 实现角色

- **前端画布工程师**（主）：`js/review.js` 的报告组装与三种导出、审片面板展示、CSV 转义、单测。
- **服务端与媒体工程师**：只需按 `成片缺陷自检与接缝对账.md` 提供 `/prod/check`；本 proposal 不新增服务端代码。若将来落盘，由该角色评估白名单风险。

## 7. 风险与回退

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 假标准 | 阈值没出处就变成「我们觉得」 | 每条阈值必带出处与版本（EBU 0084B / Netflix v1.6 / 本仓库实测）；无出处不进表 |
| 报告与片不一致 | 换片后旧报告仍能下载 | `report_id` 由 `path + mtime` 派生；面板显示 `target.name` 与 mtime |
| 误判为合规 | 用户拿报告当认证 | 标题与 `scope` 字段固定声明「不构成合规认证」 |
| 响度口径被拍板 | 前端默认值被当成产品决定 | 固定 `status:"undecided"`，不下结论、不做 loudnorm |
| 导出失败 | `Blob`/`a.download` 在受限环境失效 | 失败时回退为「复制 Markdown 到剪贴板」；**未验证** |
| CSV 注入 | 镜头文本以 `=`/`+` 开头 | 以这些字符开头的字段前置 `'`（防表格软件公式注入） |

**一键回退**：删掉 `qcReport`/`qcMarkdown`/`qcCsv`/`downloadReport` 与面板按钮；因为本轮**不新增路由、不落盘**，服务端无需回退，画布数据零变更。

## 8. 与既有能力的关系

- **`/prod/check`**（`成片缺陷自检与接缝对账.md`）：本 proposal 的唯一实测值来源；接口未落地时，报告只能填第 2、3、11 项（时长、帧数、缺失 take 引用），其余标 `skip`。
- **`/prod/mix`**（`server.py` L718-L784）：混音产物 `mix_<hex>.mp4` 与成片同目录，报告对二者都适用；字幕项依赖 `mov_text` 软挂（L1011）。
- **take 栈与评分卡**：报告 `shots` 段来自 `aggregate`（`审片评分卡与复核台.md` 4.4），不改 `takes` 结构。
- **`production_catalog`**（`media_workspace.py` L775-L794）：「从目录里选一条成片出报告」复用它，不新增扫描。
- **`/prod/frame`**（`server.py` L590-L608）：报告里的缺陷区间可一键取证据帧，审计链路闭环。
- **`/prod/render`**：契约不变；报告不参与渲染决策，只做交付前自检。
