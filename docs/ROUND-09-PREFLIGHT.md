# Round 09 把“模型齐了”和“这镜能跑”分开（2026-12-21）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **09 把“模型齐了”和“这镜能跑”分开**，参考 `02-技术与设计依据.md`。顺手修了用户截图的创作台「使用自配 API」提示排版。

在 `08 确认变化再下载，断开可恢复` 的基础上，给每一镜加上「上桌前体检」：返回镜头 / 点生成入口时逐项检查 **文件 / 角色 / 时长 / 画幅 / 模型 / 显存**，不可行时只给可点的修复动作；**绝不静默改分辨率、模型、时长，绝不触发生成**。

- **本机偏好 vs 工程选择分开存**：
  - 本机偏好 `LocalPrefs { videoMp, audioMode, gpuIndex, precision }` 存 `<dataDir>/prefs.json`（mock 存 localStorage `storydesk:mock-prefs:v1`），不写进 `project.json`；工程里只有能带走的创作选择（时长、画幅、首帧、提示词等）。
  - 环境页的模型方案精度 / 显卡选择会同步进本机偏好；启动时恢复并应用到模型方案。
- **六项体检**（每项状态 `ok / warn / fix`，最多带一个修复动作）：
  1. **文件**：首帧是否已选、首帧文件是否还在磁盘；缺首帧 →「选择图片」（直接滚动到首帧区并打开图片选择器）。
  2. **角色**：本场角色已登记 / 有未登记说话人（去设定库）/ 引用失效 / 参考图文件缺失 / 无出场角色。
  3. **时长**：超过单镜上限（10 秒）或非法 →「改为 10 秒」，弹窗明确显示 `旧时长 → 新时长` 差异后才提交 `update_shot`。
  4. **画幅**：当前画幅不在支持列表 → 只提示，不自动改。
  5. **模型**：按首帧视频用途核对模型文件（已装 / 缺 N 个、净新增体积）→「去模型方案」。
  6. **显存**：连上真实 Studio 时调用只读 `POST /api/preview-cmd`（首帧视频 `fl2va`，不触发生成），解析 `readiness / effective / vram_plan / conflicts`；显存紧张时逐级往下试档位，给出**实际能跑的建议档位** →「查看建议分辨率」。Studio 未连接 / 环境未就绪时仅提示去环境页。
- **唯一推荐下一步**：按 `文件 → 时长 → 画幅 → 模型 → 显存 → 角色` 优先级取第一个未通过项，卡片顶部显示标题 + 说明 + 可点按钮；同一项在列表行里不再重复显示按钮/详情，避免重复入口。
- **改参数先看差异**：
  - 「本机偏好（只存这台电脑）」弹窗列出分辨率档位（MP + 分辨率尺寸）、音轨（生成音轨 / 静音）、显卡（真实环境有显卡列表时）；显存紧张时把建议档位预选并标「Studio 建议」；底部「将修改」实时显示 `旧 → 新` 差异（分辨率、音轨各自一行）；点应用才 `prefs.save`，应用后卡片显示变更条 +「改回」按钮。
  - Esc 关闭弹窗不会顺带关闭镜头面板（`EscCloser` 消费 Esc 事件）。
- **生成入口行为**：点「生成视频」先跑同一套体检：缺首帧走原来的提示 + 刷新；环境/模型不可行时打开环境页；其他不可行时 toast 写明「环境已就绪；这一镜还不能跑：…」并滚动到预检卡；全部通过时仍只提示「真正的出片流程会在后续步骤接入，现在不会启动任务」——**本轮不调用任何生成接口**。
- **Mock 验证手段**：`?mock=1&env=connected&models=video` 预置首帧视频模型已装；镜头面板底部有「模拟显存紧张（预览：假装 6 GB 显卡）」，勾选后模拟 6 GB 显卡，0.98 MP 报紧张并建议 0.7 MP（1120×640），取消勾选恢复 12 GB 通过。
- **顺手修 UI**：创作台 `.console-self-api` 提示从「徽章 + 被挤成窄列的说明文字」改为整行浅底提示块，徽章 `inline-flex` 内嵌在句首，窄屏自动换行（`nodes.css`）。

## 1. 本轮改动

| 文件 | 改动 |
|---|---|
| `E:\small model\plugins\storydesk\src\core\shotPreflight.ts`（新） | 共享类型与纯逻辑：视频档位 `VIDEO_MP_TIERS / VIDEO_SIZE_MAP / SUPPORTED_ASPECTS` 与 `normalizeAspectKey / normalizeVideoMp / isSupportedAspect / videoSizeFor / formatSizeDims / formatMpChoice / lowerMpTiers / h3Frames`；本机偏好 `DEFAULT_LOCAL_PREFS / normalizeLocalPrefs / mergeLocalPrefs / sameLocalPrefs / diffLocalPrefs`（返回 `resolution / audio` 差异行）；Studio 预览白名单类型 `StudioShotPreview / ShotVramInfo / StudioShotConflict / ShotPreviewEffective`；`StudioShotPreview` 结果构建 `buildShotPreflight`（六项体检、`nextCheckId`、`params` 实际模型/尺寸/帧数、`vramTight`、`preflightSimVram` 模拟器 `simulateShotPreview / simulateSuggestedMp`）。 |
| `E:\small model\plugins\storydesk\src\server\prefs.ts`（新） | `<dataDir>/prefs.json` 读写（`writeJsonAtomic`、带 `updatedAt`），`localPrefsPath / loadLocalPrefs / saveLocalPrefs`。 |
| `E:\small model\plugins\storydesk\src\server\shotPreview.ts`（新） | `sanitizeStudioPreview`（只保留白名单字段：readiness / effective / vram_plan / conflicts / model_conflicts，过滤密钥和绝对路径）；`requestStudioShotPreview`（POST `/api/preview-cmd`，超时与错误归一化）；`vramNeedsLowerTier`；`previewShotOnStudio`（显存紧张时从当前档位逐级往下试，直到 `ok` 且不 tight，返回建议档位与尺寸）。 |
| `E:\small model\plugins\storydesk\src\server\api.ts` | 构造时载入 `localPrefs`；`saveLocalPrefsFrom`（校验后合并保存）；`computeShotPreflight`（草稿态优先应用提案预览、`probeStudioEnv`（可注入 `studioFetch / studioStatfs` 便于测试）、`buildModelPlan`（视频用途 + 本机精度/显卡）、文件存在性、`composeShotPrompt`、真实 Studio 连接且兼容就绪时 `previewShotOnStudio`，最后 `buildShotPreflight`）；RPC `prefs.get`、`prefs.save`（返回合并后的偏好）、`shot.preflight`（只读，不写工程）。 |
| `E:\small model\plugins\storydesk\src\ui\state\preflight.ts`（新） | signals：`localPrefs / localPrefsLoaded / preflight / preflightLoading / preflightError / preflightSimVram / lastPrefChange`；`loadLocalPrefs`、`applyLocalPrefs`（保存 + 记录本次差异 + 提示条）、`revertLastPrefChange`、`persistPrefsFields`（环境页精度/显卡变更同步保存）、`refreshPreflight`、`startPreflightSync`（监听工程/镜头/视图/草稿/偏好变化，260ms 防抖；mock 附加 `simulateVram`）。 |
| `E:\small model\plugins\storydesk\src\ui\state\env.ts` | 模型方案选择从 `localPrefs` 恢复；`applyPrefsToModelState`；`setModelPrecision / setModelGpuIndex` 调用 `persistPrefsFields`。 |
| `E:\small model\plugins\storydesk\src\ui\state\store.ts` | 启动时 `startPreflightSync()`；`loadLocalPrefs()` 后 `applyPrefsToModelState()`。 |
| `E:\small model\plugins\storydesk\src\ui\state\settingsNav.ts`（新） + `src\ui\views\SettingsView.tsx` | `pendingSettingsSection`：从预检卡跳设置页时能定位到指定分区（AI 服务等），进入后清空。 |
| `E:\small model\plugins\storydesk\src\ui\components\PreflightCard.tsx`（新） | 预检卡（结论徽章、刷新、加载/错误重试、唯一推荐下一步、六项列表、本机偏好值、Studio 实际解析、上次变更条+改回、mock 专用「模拟显存紧张」开关）；「本机偏好」弹窗（档位/音轨/显卡、Studio 建议预选标记、实时 old→new 差异、应用/取消）；「改时长」弹窗（old→new 秒数差异、应用/取消）；`scrollToPreflight` 供顶栏/环境页返回用。 |
| `E:\small model\plugins\storydesk\src\ui\components\ShotPanel.tsx` | 镜头面板顺序调整：出片区（预检卡 + 生成视频按钮）移到首帧上方；点生成走预检流程（缺首帧旧提示 + 滚动打开选择器；需环境/模型时进环境页；其他不可行 toast 写明原因；通过时保持「不会启动任务」提示）；首帧选择器带 `data-shot-frame-picker`。 |
| `E:\small model\plugins\storydesk\src\ui\chrome\Modal.tsx` | `EscCloser` 关闭弹窗时 `preventDefault + stopImmediatePropagation`，避免 Esc 同时关闭镜头面板/清空选中。 |
| `E:\small model\plugins\storydesk\src\ui\dev\mock.ts` | Mock 补齐本机偏好（localStorage 持久化、`__storydeskMockPrefs` 镜像）与 `prefs.get / prefs.save`、`shot.preflight`（草稿态、mock 环境报告、模型方案、`simulateShotPreview / simulateSuggestedMp`，支持 `simulateVram` 模拟 6 GB 显卡）；`models=video` 初始预设。 |
| `E:\small model\plugins\storydesk\src\ui\lib\transport.ts` | mock transport 传入 URL 的 `models` 参数。 |
| `E:\small model\plugins\storydesk\src\ui\styles\env.css` | 预检卡（结论色、下一步强调、六项状态、修复按钮、Studio 实际信息、变更条）、本机偏好弹窗（档位选项、建议标记、差异框、固定底栏）、改时长弹窗、窄屏换行。 |
| `E:\small model\plugins\storydesk\src\ui\styles\nodes.css` | 修复 `.console-self-api` 与 `.console-badge`：整行浅底提示块 + 内嵌徽章，替换原来的窄列挤压排版。 |
| `E:\small model\plugins\storydesk\src\core\shotPreflight.test.ts`（新） | 15 项单测：偏好标准化/合并/差异；视频档位与 H3 帧数；缺首帧；全部通过且不改工程；超时长给出 10 秒修复；不支持的画幅；模型缺失；显存紧张建议降档；预览失败；Studio 未连接；角色警告；参考文件缺失；mock 模拟 12 GB 通过 / 6 GB 建议 0.7 MP；实际模型标签。 |
| `E:\small model\plugins\storydesk\src\server\shotPreflight.test.ts`（新） | 8 项假 Studio 集成测试（随机端口假 Studio 带 `llm_api_key / mcp_lan_token` 诱饵）：`prefs.get` 默认值与 `prefs.save` 校验/持久化/重载/不改 `project.json`；缺首帧时只发 `GET /api/status` + `POST /api/preview-cmd`，无密钥/无本地路径泄漏；加首帧后预检通过；2.0 MP 紧张时依次尝试 `2.0 → 1.5 → 0.98`，建议 0.98，偏好与工程不变；模型缺失；Studio 断开；草稿态应用不写工程；`sanitizeStudioPreview` 白名单。 |
| `E:\small model\plugins\storydesk\dev\e2e-preflight.mjs`（新） | 19 项浏览器联调（`?mock=1&env=connected&models=video`）：无首帧→六项状态与唯一下一步；只读调用计数；补首帧→通过；模拟显存紧张→建议 0.7 MP 且无静默修改；建议弹窗差异与固定底栏；Esc 不应用；改 0.7 MP + 静音看双差异；应用后本地保存、变更条、工程时长不变；改回；刷新后偏好保留；模型未装→去模型方案只读；console 提示排版回归（整行块、宽度、无溢出）；暗色；420 窄屏无横向溢出；控制台干净。 |
| `E:\small model\plugins\storydesk\dev\real-preflight.mjs`（新） | 12 项真实只读验证（临时 StoryDesk 服务 17901 + 本机真实 Studio 17860）：默认偏好；真实 Studio 缺首帧→缺首帧+选择图片且真实模型/显存检查填充；无密钥/路径泄漏；补首帧后真实 FL2VA INT4 / 124 帧 / 1312×736 / 显存 ok；2.0 MP 真实建议 1.5 MP（1632×928）且偏好/工程不变；真实 UI 截图与弹窗预选/差异；Esc 取消无副作用；Studio 任务队列空闲；临时目录只写 `prefs.json`。 |
| `E:\small model\plugins\storydesk\dev\e2e-env.mjs` | 第 7 步先点「首帧视频」mock 预设再等模型全部就绪（适配模型方案初始为空的场景）。 |
| `E:\small model\plugins\storydesk\dev\e2e-tidy.mjs` | 创作台 console 卡片变高后 fit 框有 0.15px 偏移，把 off 模式断言从严格像素相等放宽为「到达 host 2px 内且相对 on 模式扩展超过 10px」，保持意图。 |
| `E:\small model\plugins\storydesk\docs\ROUND-09-PREFLIGHT.md`（新） | 本记录。 |

### 上游依据（本机 `E:\small model\Tela\studio` 0.5.0 只读核对）

- `POST /api/preview-cmd`：`{ task:'video', params:{ video_submode:'fl2va', first_frame, prompt, prompt_neg, seconds, aspect, mp, audio_mode, batch_count:1 } }`，只读预演，不启动任务；返回 `readiness{ready,reasons}`、`effective{checkpoint,lora,size,frames,gpu_device,…}`、`vram_plan{level,summary,vram_total_gb,safe_budget_gb,est_active_gb,est_stream_floor_gb,stream_floor_tight,commit_tight,commit_avail_gb,need_commit_gb,vram_budget}`、`conflicts`、`model_conflicts`。
- `VIDEO_SIZE_MAP`：mp 档位 `0.38 / 0.4 / 0.5 / 0.57 / 0.7 / 0.98 / 1.5 / 2.0` × 画幅 `16:9 / 21:9 / 9:16 / 4:3 / 3:4 / 1:1`；H3 帧数按 17k+5 @24fps（5 秒 = 124 帧，10 秒 = 243 帧）。
- 显存计算：常驻 int4 12.8 / int8 24.2 / nvfp4 13.8 GB；激活 `0.75 + 0.42 * mp * 秒数`；流式下限 = keepRing（2.2 / 3.1）+ 激活；safe VRAM = 总量 − 预留 − pad；`stream_floor_tight` / `commit_tight` 触发降档建议。
- 真实本机（Studio 17860）：RTX 4060 Laptop 8 GB，视频用途目录缺 `qwen3vl_int4`（14.7 GB）；0.98 MP / 5 秒通过；2.0 MP 报紧张，实际往下试到 1.5 MP（1632×928）通过。

## 2. 构建与入口

- 按 2026-12-21 约定：本轮**不升版本、不装插件、不重启 ZCode**；插件版本仍为 `0.1.6`。
- 只执行 `npm run build`（`node build.mjs --no-bump --no-stage`），产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`（3,878,557 字节）
  - `E:\small model\plugins\storydesk\dist\server.mjs`（1,815,903 字节）
- 浏览器预览（17898 仍在运行、每次请求读最新 `panel.html`）：
  - mock：`http://127.0.0.1:17898/?mock=1&env=connected&models=video` → 选一个有/无首帧的镜头，看镜头面板顶部预检卡。
  - 真实本地连接（已用新 `dist/server.mjs` 重启）：`http://127.0.0.1:17900/#k=TOMQDhW7pIeGvJVimpWoTqA-cctfWxlx`（数据目录 `dev/shots/real-data`，连接本机 Studio 17860，日志 `dev/shots/real-server-err.log`；每次重启 `#k=` 会变）。
- 本轮真实验证结果（2026-12-21 晚，假 Studio 单测 + 临时服务连真实 Studio 只读）：真实 Studio 下无首帧镜头显示「还不能跑：缺首帧 / 缺首帧，选择图片」，模型/显存检查来自真实 `/api/preview-cmd`；补首帧后显示真实 `FL2VA 首帧视频 INT4 · 1312×736 · 124 帧`、0.98 MP 显存通过；把本机偏好临时设为 2.0 MP 显示「显存紧张：建议把分辨率从 2.0 MP · 1888×1056 降到 1.5 MP · 1632×928」，弹窗预选 1.5 MP 并显示 old→new 差异；Esc 取消后偏好/工程不变、Studio 队列保持空闲。真实界面只在临时数据目录里操作，真实 `storydesk` 工程未动。截图 `dev/shots/round-09-real-preflight-1600.png`、`round-09-real-prefs-1600.png`。

## 3. 试法（浏览器预览 ?mock=1）

1. 打开 `http://127.0.0.1:17898/?mock=1&env=connected&models=video`，选镜头 `1-2`（无首帧）：预检卡显示「还不能跑：缺首帧」，六项列表里文件为待处理，下一步是「缺首帧，选择图片」。点它 → 直接打开首帧图片选择器，选一张图。
2. 加完首帧，预检自动刷新为「可以跑：预检通过」。勾选预检卡底部「模拟显存紧张（预览：假装 6 GB 显卡）」→ 变成「还不能跑：显存紧张」，下一步「显存紧张，查看建议分辨率」。点开：0.7 MP 已被预选并标「Studio 建议」，下方「将修改」显示 `0.98 MP · 1312×736 → 0.7 MP · 1120×640`。按 Esc 取消：什么都不变。
3. 再点「查看建议分辨率」，顺手把音轨改成「静音」，看到两条差异；点「应用到这台电脑」→ 卡片显示本次变更和「改回」，预检通过。刷新页面：0.7 MP · 静音 仍在（只存本机）。点「改回」恢复 0.98 MP，显存又报紧张。全程工程里的镜头时长没变，也没有生成任务。
4. 可选：把地址里的 `models=video` 去掉再打开，看模型检查变「模型未齐」→「去模型方案」只跳到环境页，不下载。

## 4. 实测结果

- `npm run check`：0 错误。
- `npm test`：**212/212** 通过（原有 189 + 本轮 core 15 + server 8）。
- 新 `dev/e2e-preflight.mjs`：**19/19** 通过；新 `dev/real-preflight.mjs`：**12/12** 通过。
- 回归（全部通过）：`e2e-env` 17/17（更新预设步骤）、`e2e-model` 31/31、`e2e-download` 21/21、`e2e-proposal` 24/24、`e2e-shots` 25/25、`e2e-layout` 44/44、`e2e-tidy` 16/16（放宽 console 卡片高度导致的 0.15px 断言）、`e2e-install` 19/19、`e2e-settings` exit 0、`e2e-mock` 5/5、`e2e-web` 16/16、`e2e-selection` 22/22、`e2e-surface` 10/10、`e2e-behavior` 28/28（fake-ai 17896 临时启动后停止）。
- 截图（全分辨率复查过）：`round-09-ready-no-frame-1600.png`、`round-09-ready-after-frame-1600.png`、`round-09-vram-tight-1600.png`、`round-09-prefs-suggest-1600.png`、`round-09-prefs-diff-1600.png`、`round-09-after-prefs-1600.png`、`round-09-model-missing-1600.png`、`round-09-console-fixed-1600.png`、`round-09-console-custom-1600.png`、`round-09-dark-1600.png`、`round-09-narrow-420.png`、`round-09-real-preflight-1600.png`、`round-09-real-prefs-1600.png`。

## 5. 未验证 / 留给后续

- 真实 Studio 的 2.0 MP 降档建议链路覆盖了模拟失败与真实 2.0 MP 场景；真实 1.5 MP 点应用后的实际生成可行性本轮不触发生成，由后续出片步骤验证。
- 真实 10 秒超时长镜头的「改时长」提交只做了 mock/单测，真实工程没造超时长镜头试。
- 真实 ZCode 宿主面板（装的仍是 round 01 的 0.1.6 构建，未装/未重启）。
- 真实 GPU 选择列表（多显卡）本机只有单卡，未覆盖。
- 下游 `10` 留待用户确认后按工作清单继续。

## 6. 下一步

- 等用户试完确认本轮（mock 预览 `http://127.0.0.1:17898/?mock=1&env=connected&models=video` 与真实只读预览 `http://127.0.0.1:17900/#k=TOMQDhW7pIeGvJVimpWoTqA-cctfWxlx`），确认后再做工作清单的 **10**。
