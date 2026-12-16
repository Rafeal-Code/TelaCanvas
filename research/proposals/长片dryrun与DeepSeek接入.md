# 提案 · 长片 dry-run 与 DeepSeek 接入

- 基线：`explore/long-video` = `f99020e`（`docs(nodes): document desktop preview controls and verified Windows build`）
- 分支：`feature/longvideo-dryrun-deepseek`（独立 worktree，未 push、未合并、未改其他分支）
- 状态：**实现并本地验证**（mock 全链路真跑 ffmpeg 一次 3 分钟成片；未调用任何付费 API）
- 影响面：新增 `llm_deepseek.py`、`longvideo_dryrun.py`、`.env.example`、两个测试文件；修改 `media_production.py`（1 处滤镜修复）、`.gitignore`（1 行）
- **不改** `/prod/*` 请求/响应契约，**不改** 前端，**不新增依赖**（仍为 aiohttp / psutil / Pillow，DeepSeek 走标准库 `urllib`）

---

## 1. 现状核对（按 `f99020e` 实际代码）

### 1.1 任务书提到的文件

| 文件 | 实际状态 |
| --- | --- |
| `research/FINAL.md` | **不存在**（`f99020e`、`main`、远端 `explore/long-video` 均无此文件）；以 `research/STATE.md`（800 行）+ `research/ledger.md` 为准 |
| `research/STATE.md` | 存在；第 9.2 节记录分段渲染落地情况 |
| `docs/ROADMAP.md` | 存在；11.1 节把基线写成 `5d43e7f`，与本轮 `f99020e` 不同，属文档滞后 |
| `server.py` | 743 行；`/prod/*` 分发在 `handle_prod`（[server.py L490-L592](file:///workspace/TelaCanvas-vgngqvbe/.worktree/longvideo-dryrun-deepseek/server.py#L490-L592)） |
| `render_planner.py` | 951 行；`RenderPlanner.render` / `estimate_budget` / `build_render_plan` |
| `media_production.py` | 521 行；`frame` / `check` / `import_voice` / `subtitle` / `mix` |
| `js/director.js` | 768 行；`parseShots` 只认「镜头 N」行首写法，单次最多 32 镜 |
| `tests/e2e/mock-host.mjs` | 180 行；只桩了 `/prod/book`、`/tools/stage`、`/seed/*`，**没有** `/prod/render`、`/prod/subtitle`、`/prod/mix` 的桩 |

`research/FINAL.md` 缺失是本轮唯一无法按任务书执行的输入项；不影响实现，已在第 8 节列为未验证项。

### 1.2 现有 `/prod/*` 契约（复用点）

| 接口 | 入参 | 出参 | 本轮复用方式 |
| --- | --- | --- | --- |
| `POST /prod/render` | `{clips:[{path,start?,end?}]}` | `{path,url}` | `RenderPlanner.render(clips)`，8 段走单次 32 段以内的单趟合成 |
| `POST /prod/tts` | `{engine:"external",lines:[{id,path}]}` | `{items:[{id,path,url,duration,…}],total,online:false}` | `MediaProduction.import_voice`，占位人声同样落 `outputs/audio` |
| `POST /prod/subtitle` | `{format:"srt"|"ass",cues:[{start,end,text}]}` | `{path,url}` | `MediaProduction.subtitle`，按 shot 切点生成 SRT |
| `POST /prod/mix` | `{video,narration,bgm,subtitle,ducking,loudnorm}` | `{path,url}` | `MediaProduction.mix`，视频流 copy + 旁白 + 字幕封装 |
| `POST /prod/budget` | `{clips,size?,crf?,preset?}` | 预算 | 本轮未调用（dry-run 自带磁盘闸门） |

结论：dry-run 不需要新接口，直接走与 `/prod/*` 同一批宿主模块；将来若要暴露成 `POST /prod/dryrun`，只需在 `handle_prod` 里加一个分支并在 `ai_gate` 内到线程池执行（见第 9 节）。

---

## 2. 目标与非目标

### 2.1 目标

1. 一条**能真的跑完**的 3 分钟长片链路：剧本 → 8 镜 shot list → mock 生成任务 → 音频/字幕 → 渲染/导出。
2. 生成阶段**不调真实模型**，但产物必须是 ffmpeg 可解码的真实 mp4，便于验证渲染/混音契约。
3. DeepSeek 接入是 OpenAI 兼容的聊天补全适配器；**默认 mock**，只有 `--live` 且环境变量里有 key 才发真实请求。
4. key 不落仓库、不落日志、不进异常文案。
5. 产物体积可控：3 分钟示例总占用 4.5 MB，全部落在临时目录，`*.mp4` 本来就在 `.gitignore` 里。

### 2.2 非目标

- 不接真实 Tela/Mie/SeedVR2 后端，不做真实生成质量评估。
- 不新增/修改 `/prod/*` 接口，不改前端与 `js/director.js`。
- 不引入 `.env` 自动加载、不引入 `openai` SDK、不引入重试队列。
- 不做付费 API 验证（本任务明确禁止）。

---

## 3. 接口设计

### 3.1 `llm_deepseek.py`（适配器）

```
DeepSeekConfig(api_key, base_url="https://api.deepseek.com",
               model="deepseek-chat", timeout=60.0, temperature=0.7)
  ├─ from_env(environ=None)   # DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL / DEEPSEEK_TIMEOUT
  ├─ endpoint                 # base.rstrip("/") + "/chat/completions"
  ├─ describe()               # {base_url, model, key_present, timeout}，无 key 本体
  └─ validate()               # 只允许 http(s)，拒绝 file:// 等
DeepSeekClient(config, *, live=False, opener=None, mock_reply=None)
  ├─ mode                     # "mock" | "live"
  ├─ chat(messages, *, model, temperature, max_tokens, response_format)
  └─ _request(payload)
```

- 请求形状（与 OpenAI 一致，见 [llm_deepseek.py L131-L192](file:///workspace/TelaCanvas-vgngqvbe/.worktree/longvideo-dryrun-deepseek/llm_deepseek.py#L131-L192)）：

```http
POST {base_url}/chat/completions
Authorization: Bearer $DEEPSEEK_API_KEY
Content-Type: application/json

{"model":"deepseek-chat","messages":[{"role":"system","content":"…"},{"role":"user","content":"…"}],
 "stream":false,"temperature":0.7}
```

- 响应只取 `choices[0].message.content`，`usage` 原样带回；缺 `choices` / 空 `content` 直接抛 `DeepSeekError`。
- mock 模式返回 `mock_reply(messages)` 或固定占位串，**不创建 socket**（测试用「一调用就抛 AssertionError」的 opener 证明）。
- `live=True` 且无 key：构造期立刻抛错（`--live 需要环境变量 DEEPSEEK_API_KEY`），不会悄悄回落到 mock。
- 错误脱敏：HTTP 非 2xx、传输异常都会经过 `redact(text, key)`，把 key 替换成 `***` 后再抛出。

### 3.2 `longvideo_dryrun.py`（编排）

```
plan_shots(script, shots=8, seconds=180)      -> list[Shot]      # 整帧吸附，8×22.5s=180.0s
draft_script(client, idea)                    -> {script, mode, model}
_generate_shot(workspace, cli, shot, size)    -> clip + task     # lavfi 纯色占位，mock:true
_generate_narration(workspace, cli, shots)    -> lines          # 正弦音占位，走 import_voice
run_dry_run(*, out_dir, workspace, cli, …, llm, production, planner) -> report
main(argv, *, cli=None)                        -> 0 | 1 | 2
```

一次 dry-run 的五个阶段与对应任务记录：

| 阶段 | 实现 | 任务记录 |
| --- | --- | --- |
| 剧本 | `draft_script` 走 `DeepSeekClient.chat`（默认 mock） | 无（写进 `story`） |
| 分镜 | `plan_shots` 按 beat 模板切 8 镜，行首「镜头 N」前缀在进提示词/字幕前去掉 | 无（写进 `shots`） |
| mock 生成 | `ffmpeg -f lavfi -i color=… -t 22.5 -an` → `outputs/videos/dryrun/shot-0N.mp4` | `task-gen-01..08`，`model:"mock-shot-v1"`、`mock:true`、`seed`、`sha256` |
| 渲染 | `RenderPlanner.render` 单趟 `concat=n=8` | `task-render` |
| 音频/字幕 | `import_voice` + `subtitle` + `mix` | `task-subtitle`、`task-mix` |

`run_dry_run` 返回并落盘：`dryrun.json`（完整报告）、`shots.json`、`tasks.json`。报告字段固定为
`version / dry_run / modes{llm,generation} / llm{…describe()} / request / story / shots / tasks / artifacts / duration{expected,rendered,ok} / elapsed_ms`。

CLI 参数：`--out`（默认系统临时目录）、`--seconds`、`--shots`、`--size 宽x高`、`--idea`、`--script-file`、`--live`。

### 3.3 为什么让 `main` 接受 `cli` 注入

`main(argv, *, cli=None)` 让测试可以塞 `FakeCLI`，从而 `tests/py` 里除一个显式小样外**没有任何用例真正调用 ffmpeg**，
与仓库既有「Python 单测全部用 FakeCLI」的约定一致。

---

## 4. 失败回退

| 场景 | 行为 | 退出码/状态 |
| --- | --- | --- |
| 默认（无 `--live`） | 强制 mock，即使环境里存在 key | 0 |
| `--live` 但无 key | 构造期报错，不发起任何请求 | 2 |
| `--live` 有 key，DeepSeek 401/超时/脏 JSON | `DeepSeekError`，文案脱敏（key → `***`） | 1 |
| 缺 ffmpeg/ffprobe | `MediaCLI` 抛「未找到 FFmpeg/FFprobe」，CLI 捕获后退出 | 1 |
| 生成单镜失败 | 任务不记录成功；原子写 `.tmp` 后 `rename`，不留半截文件 | 1 |
| 渲染失败 | `render_planner` 本身 `.tmp` + `rename` + `finally` 清理，`cut_*` 不会出现坏文件 | 1 |
| 渲染成功但混音失败 | `cut_*`、`sub_*`、`shot-0N.mp4` 仍在，重跑会命中 `reused`，只重做混音 | 1 |
| 磁盘不足 | `render_planner._ensure_disk`（≥1 GB 且按估算片长放大）拦在编码前 | 1 |
| 重跑同一参数 | 生成片按文件名复用（`reused:true`），渲染/字幕/混音按内容哈希复用 | 0 |

「11 个任务里失败一个就整条失败」是有意选择：dry-run 是验证链路，不是生产队列，不做部分成功。

---

## 5. 本轮发现的既有缺陷（已修）

**`/prod/mix` 的旁白滤镜在 ffmpeg 7.1.5 上会偶发空转。**

- 现象：`amix=…,apad,atrim=0:180.000,asetpts=…` + `loudnorm` 的音频链，约有一半概率 100% CPU 空转，
  输出停在 48 字节（ftyp）。`timeout` 发 SIGTERM 也杀不掉，只能 `kill -9`，因此会留下孤儿进程。
- 对照实验：同一组输入文件、同一条命令，只把 `apad` 换成 `apad=whole_dur=180.000`，一次通过（444 KB）；
  无界 `apad` 版本在 30 s 限时内仍未结束。
- 影响面：只要 `/prod/mix` 带旁白/BGM 且素材比成片短（最常见的情形）就可能踩到。
- 修复：[media_production.py L302-L308](file:///workspace/TelaCanvas-vgngqvbe/.worktree/longvideo-dryrun-deepseek/media_production.py#L302-L308) 新增 `_pad_to(length)`，
  三处 `apad` 改为 `apad=whole_dur={长度}`，后面仍保留 `atrim=0:{长度}`。
  输出长度不变，现有断言 `atrim=0:6.000` 仍然成立；`tests/py/test_audio_pipeline.py` 22 例全绿。
- 修复后连续 3 次 3 分钟 dry-run 全部 17/15/17 秒完成，无残留进程。

---

## 6. 测试

```bash
# Python（179 例，基线 155 例）
.venv/bin/python -m unittest discover -s tests/py -v

# JS（177 例，与本轮无关，未改动任何 js）
node --test tests/js/*.test.mjs
```

新增 24 例：

| 文件 | 例数 | 覆盖点 |
| --- | --- | --- |
| `tests/py/test_llm_deepseek.py` | 15 | 默认 mock、mock 不触网、`--live` 无 key 报错、请求方法/路径/鉴权头/JSON 形状、`/v1` 前缀拼接、env 覆盖、非法 base URL、401/超时脱敏、缺 `choices`、空 messages |
| `tests/py/test_longvideo_dryrun.py` | 9 | `plan_shots` 8×22.5s=180.0s、参数校验、完整链路（8 任务 + render + subtitle + mix + 落盘报告）、mock 不读 key 且 key 不出现在任何落盘文件、重跑复用、`--live` 无 key 退出 2、mock 模式退出 0、真实 ffmpeg 小样（2 秒，无 ffmpeg 时 skip） |

DeepSeek 请求形状用 `127.0.0.1` 上的 `ThreadingHTTPServer` 收包断言（[test_llm_deepseek.py](file:///workspace/TelaCanvas-vgngqvbe/.worktree/longvideo-dryrun-deepseek/tests/py/test_llm_deepseek.py)），
**没有任何外部网络请求**。

---

## 7. 最小示例：3 分钟 dry-run 实跑记录

```bash
cd /workspace/TelaCanvas-vgngqvbe/.worktree/longvideo-dryrun-deepseek
.venv/bin/python longvideo_dryrun.py --out /tmp/tela-dryrun-3min \
  --seconds 180 --shots 8 --size 640x360
```

| 项 | 值 |
| --- | --- |
| 退出码 | `0` |
| 耗时 | 16 s（连续三次 17 / 15 / 17 s） |
| 成片时长 | 180.000 s（预期 180.0，`duration.ok=true`） |
| 流 | `h264 179.99999s` + `aac 180.000s` + `mov_text 180.000s` |
| 总体积 | 4.5 MB |

```text
dry-run 完成：8 镜 / 180.00s
LLM 模式：mock；生成模式：mock
输出目录：/tmp/tela-dryrun-3min
  成片：…/edits/mix_972a81687ca7.mp4
  剪辑：…/edits/cut_e4282909b263.mp4
  字幕：…/subtitles/sub_21fcd8a8d629.srt
  报告：…/dryrun.json
时长核对：180.0s → 180.0s（ok=True）
```

输出文件清单（相对 `/tmp/tela-dryrun-3min`）：

| 文件 | 大小 | 说明 |
| --- | --- | --- |
| `dryrun.json` | 10.7 KB | 完整报告（含 llm/request/shots/tasks/artifacts/duration） |
| `shots.json` | 2.7 KB | 8 镜 shot list |
| `tasks.json` | 4.2 KB | 11 条任务记录（8 生成 + 渲染 + 字幕 + 混音） |
| `run.log` | 424 B | 命令输出 |
| `Tela/outputs/videos/dryrun/shot-01..08.mp4` | 各 11.7 KB | mock 生成镜头（纯色 22.5 s） |
| `Tela/outputs/audio/raw/shot-01..08.wav` | 各 225 KB | 本地合成占位人声 |
| `Tela/outputs/audio/line_*.wav` | 各 225 KB | `import_voice` 去重后的 8 条人声 |
| `Tela/outputs/subtitles/sub_21fcd8a8d629.srt` | 971 B | 8 条字幕，切点 0/22.5/45/…/157.5 |
| `Tela/outputs/edits/cut_e4282909b263.mp4` | 281 KB | 渲染中间片 |
| `Tela/outputs/edits/mix_972a81687ca7.mp4` | 434 KB | 最终成片 |

---

## 8. 未验证项与风险

1. **`research/FINAL.md` 不存在**：任务书指定的输入缺失，`STATE.md`/`ledger.md` 已替代阅读；若该文件在其他分支，需要重新对齐。
2. **DeepSeek 真实 API 未验证**：本任务禁止付费调用，`live` 分支只由本地假 HTTP 验证了请求形状与错误脱敏，真实模型的输出质量、限流、长上下文行为均未验证。
3. **Windows 实机未验证**：本轮全部在 Linux + ffmpeg 7.1.5 完成；`MediaCLI` 的 `HIDDEN_FLAGS`、路径语义、`apad=whole_dur` 在 Windows 版 ffmpeg 上的表现未验证。
4. **apad 修复是缓解而非根因定位**：`apad` 空转是 ffmpeg 内部行为，改为 `whole_dur` 后三次全通过，但没有做 50 次以上的压力复现。
5. **mock 镜头是纯色片**：不校验色彩脚本、接缝、运动一致性；这些属于 `render_planner` 之外的 QC 范围。
6. **drawtext/硬字幕未启用**：沿用现有「硬字幕待 Windows 实机验证」的结论，本轮只做 `mov_text` 软字幕。
7. **未接前端**：`/prod/dryrun`、导演台按钮、进度反馈都未做，需要先与架构师和前端对齐。
8. **`docs/ROADMAP.md` 11.1 的基线 SHA 已滞后**（写 `5d43e7f`，实际 `f99020e`），本轮未改动该文档。

---

## 9. 后续建议（不在本轮范围）

1. `POST /prod/dryrun`：在 `handle_prod` 里按 `ai_gate` 语义加一个分支，把 `run_dry_run` 丢进 `asyncio.to_thread`，返回 `dryrun.json` 摘要给导演台。
2. `DeepSeekClient` 接入 `/tools/write`：`StudioGateway.run_llm_writer` 已有 `write`/`test` 两个动作，可把 DeepSeek 作为「远程 LLM」选项暴露给用户，仍需默认 mock + 显式开启。
3. 预算串联：dry-run 先调 `planner.estimate_budget` 再决定批大小，把 `/prod/budget` 的模型真正用起来。
4. Windows 实机跑一遍同样的命令并记录 ffmpeg 版本，补 `docs/RELEASE_CHECKLIST.md` 的验证项。
