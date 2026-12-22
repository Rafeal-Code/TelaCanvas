# Round 12 故障演练，覆盖提交与归档之间的空档（2026-12-22）

对应 `E:\small model\StoryDesk-整合评审\01-逐步工作清单.md` 的 **12 故障演练，覆盖提交与归档之间的空档**，参考 `02-技术与设计依据.md` 第 4 节（提交意图、查询、归档、取消与四类状态分开保存）。

在第 11 步「假 Studio 跑通一镜」的基础上，把提交 → 等待 → 归档之间所有会断的环节都变成**可分辨、可恢复、不重复下单**的状态：

- 任务回执和输入快照独立持久化在工程旁的账本里（`<工程>/.storydesk/render-jobs.json`），**提交前先落盘意图**；重开/重启后按原任务编号继续查证。
- 明确区分三种问题：**发送结果未知（提交待核对）**、**生成失败**、**视频已生成但归档失败**。未知只核对/人工关联，归档失败只重存，绝不自动重发或重新渲染。
- 任务取消必须精确命中；本机 Tela Studio 0.5.0 的队列取消存在切换竞态，**插件不出取消按钮、不调用取消接口**，统一指向 Studio 自己的队列管理。
- 账本与工程写入都用**跨进程锁**；工程提交带 `expectedRevision`，冲突明确提示、不静默覆盖；两个独立进程和两份真实工程副本都跑过演练。

## 1. 本轮做了什么

### 1.1 账本 / 状态机 / 跨进程锁

| 文件 | 行为 |
|---|---|
| `src/core/render.ts` | 新增问题状态 `unknown`（提交待核对）、`archive_failed`（归档失败）、`failed`（生成失败）与标签；新增输入快照对比 `diffRenderInputs`（最终文案、负向文案、首帧、时长、画幅、声音、分辨率、模型）；任务/候选视图新增 `submissionId`、`problem/problemNote`、`inputStale/inputDiff`、`orphan`、`needsReview/reviewNote`、`archiveAttempts`；新增只读 Studio 队列视图类型 |
| `src/server/fileLock.ts`（新） | 基于原子目录创建的跨进程锁（同步 + 异步）：工程写入锁 `project.json.lock`、任务账本锁 `.storydesk/render.lock`；带超时与过期锁清理 |
| `src/server/store.ts` | `commit / replace / addAssets / restoreSnapshot` 全部在工程文件锁内**重新读盘**后再校验与写入；`commit` 新增可选 `expectedRevision`，不一致时返回 `conflict` 并明确说明「没有写入，也没有覆盖对方」；文件指纹改为 `mtime:size` |
| `src/server/render.ts` | 账本版本 2：记录 `submissionId`、`submissionState`（none/dispatching/unknown/accepted/rejected/linked）、`dispatchedAt`、`lookupState/lookupNote`、`resultUrl/outputRel`、`archiveAttempts`、`needsReview/reviewNote`。`requestStudioGenerate` 区分「明确拒绝」与「结果不明」；`fetchStudioRenderTask` 区分 404 与连不上；新增 `fetchStudioQueue`（只读）、`linkRenderJobToTask`（人工关联）、`retryRenderArchive`（只重存）、`markRenderSplitReview`（拆分标需复核）。对账分两阶段：网络查询/下载在锁外，结果在跨进程锁内重读账本后应用，两个进程并发对账也只归档一次。进程在写入 `dispatching` 后崩溃/重启：超过宽限期自动转为「提交待核对」，仍绝不重发 |
| `src/server/studioEnv.ts` | `describeFetchError` 把 `other side closed / terminated / socket` 统一说成「连接被中断（没有收到完整响应）」 |

### 1.2 接口与面板

| 文件 | 行为 |
|---|---|
| `src/server/api.ts` | `render.submit` 在调用 `/api/generate/video` 前先持久化 `dispatching` 回执；明确拒绝 → `failed`；网络中断/超时/5xx/200 无任务编号 → `unknown`（不自动重发）。新增 RPC：`render.queue`（只读 Studio 队列）、`render.link`（人工关联任务编号）、`render.retryArchive`（只重试归档）。`render.jobs` 为任务/候选标注：当前镜头序号（移动后更新）、孤儿（镜头已删）、输入差异（按旧输入生成）、需复核。`project.commit` 支持 `expectedRevision`，并在拆分镜头后给前半镜的既有结果打「需复核」 |
| `src/ui/state/render.ts` | 队列只读查看、人工关联、只重试归档的状态与动作；工程修订变化后自动刷新一次标注（孤儿/差异） |
| `src/ui/components/RenderPanel.tsx` | 新增界面：**提交待核对**卡片（禁用生成按钮、明确不会重发、查看 Studio 队列、点任务或手动输入编号人工关联）；**归档失败**卡片（只重试归档，不重新生成）；**按旧输入生成**徽标与前后对比（当时/现在）；**需复核**徽标与说明；活动任务卡明确「取消请到 Tela Studio 任务队列，插件不会代你取消」；只显示待核对任务时不再同时堆着上一条已完成任务卡 |
| `src/ui/views/AssetsView.tsx` | 素材库顶部新增「待认领候选」区：原镜头被删的候选留在这里，标明「待认领」「原镜头已删除」，可播放，不会自动归到别的镜头/工程 |
| `src/ui/state/pipeline.ts` | `project.commit` 带上 `expectedRevision`；版本冲突时重新载入并提示「另一个窗口/进程也改了同一处：已重新载入最新内容，你刚才这一步没有覆盖对方」 |
| `src/ui/styles/render.css` | 待核对队列、差异对比、待认领网格与徽标换行样式 |

### 1.3 假 Studio 故障注入与开发工具

| 文件 | 行为 |
|---|---|
| `dev/fake-studio.mjs` | 新增只读 `GET /api/queue`、`GET /api/task`；`POST /__fake/admin` 支持故障注入：丢下单响应（任务已建但连接被掐断）、隐藏历史任务、下载被掐断、输出 500、按任务改状态；状态快照包含故障标记与队列 |
| `src/ui/dev/mock.ts` | 视图补齐新字段；mock 下镜像孤儿与旧输入差异；`render.queue` 返回模拟队列 |
| `src/server/renderFaults.test.ts`（新） | 单元测试 8 项，覆盖 7 个故障场景 + 1 项崩溃回执恢复 |
| `dev/real-render-faults.mjs`（新） | **两个独立 `dist/server.mjs` 进程 + 两份真实工程副本**的多进程演练 24 项 |
| `dev/real-render-faults-ui.mjs`（新） | 真实服务端 + 假 Studio + 真实 Edge 页面 + 真实 FFmpeg 的界面演练 10 项，并输出全分辨率截图 |

## 2. 七个故障场景与验证结果

| # | 故障 | 应看到的结果 | 实现与验证 |
|---|---|---|---|
| 1 | 发出后丢响应，尚未拿到任务 ID | 提交待核对，禁止后台重发，能看 Studio 队列并人工关联 | 下单前先写 `dispatching` 回执；网络中断/超时/5xx/无编号 → `stage: unknown`、`submissionState: unknown`，不自动重发也不自动关联；界面禁用生成按钮，可只读查看 Studio 队列并按任务/手输编号人工关联。单测 fault 1、fault 1b；多进程演练；界面演练（截图 `round12-ui-unknown-1600.png`、`round12-ui-queue-1600.png`）均通过 |
| 2 | 有 ID 后关面板、重启插件 | 重新查询同一任务，找不到时解释原因，不宣称已经失败 | 重启后按账本里的 `taskId` 查询同一任务；Studio 历史 404 时保持活动状态并标注「找不到…不代表失败，插件不会重发，仍按原编号继续查询」；连不上时标注「暂时连不上 Studio…稍后自动重查」；任务重新出现后继续走到待选用。单测 fault 2（含新实例重开与并发查询）通过 |
| 3 | 同镜又改了提示词或首帧 | 返回结果标「按旧输入生成」，能看差异，保留已选版本 | 候选/任务按冻结快照对比当前镜头，标「按旧输入生成」并逐项列出「当时 / 现在」（文案、首帧、负向文案、时长、画幅、声音、分辨率档位/分辨率、模型）；归档保留旧快照，不改 `project.json`，不自动替换/新增素材，镜头状态不变。单测 fault 3；界面演练（截图 `round12-ui-stale-1600.png`）通过 |
| 4 | 镜头移动、拆分、删除或切换工程 | 移动跟 ID；拆分需复核；删除留待认领；绝不写进当前另一工程 | 任务/候选按 `shotId` 关联，移动后显示序号按当前位置重算；拆分后前半镜既有结果标「需复核」并写明原因，后半镜不继承；删除后候选变「孤儿」留在本工程账本，素材库显示「待认领候选」且仍可播放；账本按工程目录隔离，打开另一份真实工程副本时看不到也不会写入 A 工程的账本。单测 fault 4；多进程演练（打开第二份真实副本验证零任务/零候选且不生成账本文件）通过；界面演练（截图 `round12-ui-split-review-1600.png`、`round12-ui-orphan-1600.png`）通过 |
| 5 | 两个任务在队列切换瞬间取消 | 不会停错任务；无可靠保障就指向 Studio 管理 | 本机 Studio 0.5.0 的路由先取快照再调用全局取消，存在切换竞态；插件**没有 `render.cancel` 接口、界面没有取消按钮**，不调用 `DELETE /api/queue/{id}`、`/api/task/cancel`、`/api/queue/clear`，活动任务卡明确指向 Studio 队列自行处理；队列查询只是只读快照。单测 fault 5 断言两个任务各自归档/失败互不串、全程无 DELETE；多进程演练再次断言假 Studio 从未收到 DELETE/cancel/clear；界面演练断言无取消按钮 |
| 6 | 视频已出，复制中断或磁盘满 | 只重试归档，恢复后仅一个文件记录，不重复渲染 | 下载被掐断/500 或写盘失败（ENOSPC）→ 独立状态「归档失败」，保存 Studio 输出地址，显示「只重试归档（不重新生成）」；重试只重新下载并原子写入，不调用上传/下单；临时文件失败即清理；候选按 jobId/taskId 幂等、固定 take 文件名，恢复后只有 1 条候选记录与 1 个 `.mp4`，重复重试也不增加。单测 fault 6（掐断下载 + 写盘 ENOSPC + 恢复重试）；多进程演练（P1 归档失败、P2 只重试归档成功且 generate 次数不变）；界面演练（截图 `round12-ui-archive-failed-1600.png`）通过 |
| 7 | 编辑到最后一个字马上点生成，另一会话也在改 | 等待保存并复核输入，冲突明确提示，无静默覆盖 | 前端点生成先 `whenSaved()` 等本地输入提交完，再重新预检并重新冻结「本次将送出」；服务端提交前再次复核冻结输入是否仍是最新，变化即拒绝为过期。工程写入用跨进程锁 + `expectedRevision`，过期写入返回明确的版本冲突且不覆盖；前端重载最新内容并弹出「没有覆盖对方」提示。单测 fault 7（两个 App 实例操作同一真实工程文件）；多进程演练（P1 写入、P2 过期写入冲突、重载后两处修改都在）；另验证遗留无版本号写入在锁内重读不丢更新 |

## 3. 数据与边界（本轮定下的不变量）

- **回执先落盘**：任务意图先写入 `<工程>/.storydesk/render-jobs.json`，调用 `/api/generate/video` 前再持久化 `dispatching` + `dispatchedAt`；若进程在拿到任务编号前死亡，宽限期后重开显示「提交待核对」，绝不重发。
- **未知只核对**：`unknown` 状态不会自动查询历史、不会自动匹配队列，也不会重发；人工关联只能绑定到 Studio 确实存在的任务编号。`render.jobs` 轮询对无任务编号的未知任务不做任何网络动作。
- **归档失败只重存**：`archive_failed` 状态保留 Studio 输出地址；`render.retryArchive` 只下载/写盘/登记候选，绝不调用上传或下单。写入采用「临时文件 + 原子改名」，失败清理临时文件；候选固定按任务 id 命名并在账本里按 jobId/taskId 去重。
- **账本独立且按工程隔离**：任务、候选、媒体只在当前工程目录（`render-jobs.json`、`takes.json`、`takes/`）；归档、重试、拆分标记、孤儿都不改 `project.json`，不新增工程素材，不改镜头状态，不自动选用。
- **绝不跨工程写**：切换工程只读写当前工程的账本；另一份同内容工程副本不会看到、也不会收到 A 工程的账本与候选。
- **取消不冒险**：不提供取消接口/按钮，不调用任何全局取消或队列清理接口；界面文案明确让用户去 Studio 队列操作。
- **跨进程安全**：工程写入在 `project.json.lock` 内重读磁盘后校验 `expectedRevision`；账本读写在 `.storydesk/render.lock` 内完成，对账的网络阶段放在锁外。
- **输入对比**：模型与分辨率实际尺寸不在轮询时重探 Studio，避免把 Studio 生效值差异误报成改动；文案、首帧内容哈希、时长、画幅、声音、分辨率档位变化都会显示差异。

## 4. 构建与入口

- 按约定本轮**不升版本、不装插件、不重启 ZCode**；版本仍为 `0.1.6`。
- `npm run build` 产物：
  - `E:\small model\plugins\storydesk\dist\ui\panel.html`
  - `E:\small model\plugins\storydesk\dist\server.mjs`
- mock 预览（17898 静态服务每次读取最新 `panel.html`）：
  - `http://127.0.0.1:17898/?mock=1&env=connected&models=video`
- 真实服务端 + 假 Studio 预览（新端口 17901，原 17900 未动）：`http://127.0.0.1:17901/#k=3WHVdCQUobkzl9FIOUGtmyAcgzDYb1QR`（已重启到 Round 12 构建；假 Studio 在 17861，数据在 `dev/shots/round11-fake-data`，样例工程 `dev/shots/round11-fake-ws/storydesk/storydesk-sample/project.json`，服务重启后 `#k=` 会变）。
- 注意：17901 仍是**假 Studio**，不会真正占显卡或出片；真实 Studio 留给第 13 步。

## 5. 实测结果

- `npm run check`：0 错误。
- `npm test`：**233/233** 通过（原 225 + 新增 `src/server/renderFaults.test.ts` 8 项）。
- `dev/real-render-faults.mjs`（两个独立进程 + 两份真实工程副本 + 假 Studio 故障注入）：**24/24** 通过；报告 `dev/shots/round12-multiprocess-report.json`，日志 `dev/shots/round12-multiprocess.log`。
- `dev/real-render-faults-ui.mjs`（真实 `dist/server.mjs` + 真实 FFmpeg + 假 Studio + 真实 Edge）：**10/10** 通过；报告 `dev/shots/round12-ui-report.json`，日志 `dev/shots/round12-ui.log`，截图：`dev/shots/round12-ui-unknown-1600.png`、`round12-ui-queue-1600.png`、`round12-ui-stale-1600.png`、`round12-ui-archive-failed-1600.png`、`round12-ui-split-review-1600.png`、`round12-ui-narrow-420.png`、`round12-ui-orphan-1600.png`。
- 回归（全部通过）：`dev/e2e-render.mjs` 18/18、`dev/real-render.mjs` 11/11、`e2e-env` 17/17、`e2e-preflight` 19/19、`e2e-media` 16/16、`e2e-shots` 25/25、`e2e-layout` 44/44、`e2e-web` 16/16、`e2e-surface` 10/10、`e2e-selection` 22/22、`e2e-proposal` 24/24、`e2e-tidy` 16/16、`e2e-model` 31/31、`e2e-download` 21/21、`e2e-install` 19/19、`e2e-settings`（exit 0）、`e2e-mock` 5/5、`e2e-behavior` 28/28（临时假 AI 服务 17896）。
  - 注：`e2e-layout` 首次和后续脚本批量连跑时遇到一次 Edge 渲染进程崩溃（`Target crashed`），单独重跑 44/44 通过；不是功能失败。

## 6. 未验证 / 留给后续

- **没有用真实 Tela Studio 跑**：所有故障场景都在假 Studio（mock / `dev/fake-studio.mjs`）上演练；真实 Studio 的本机 17860 当时未在运行，按清单在第 13 步接真机。
- **真实磁盘满没有真的把系统盘写满**：用注入写盘 ENOSPC 异常模拟；复制中断用假 Studio 掐断输出流模拟，真实网络抖动路径同代码。
- **真实 Studio 的精确取消未验证**：本机 Studio 0.5.0 的取消路由存在队列切换竞态，本轮按设计不提供取消按钮/接口，只指向 Studio 管理。
- **待认领候选目前只展示与播放**，没有「认领到某镜」的操作（留给第 14 步选版/回退一起设计）。
- **两个浏览器标签页同时改工程的冲突提示**未单独做成浏览器自动化：服务端冲突与重载逻辑已由两个真实进程测试覆盖，前端冲突提示文案在 `pipeline.ts` 中实现。
- 拆分后的「需复核」标记在撤销拆分时不会自动清除，需要人工复核确认。
- 本轮没有做：按 ID 精确取消、V1/V2 选版与回退（第 14 步）、真实 ZCode 宿主内嵌验证。

## 7. 下一步

- 等用户试完 09 + 10 + 11 + 12 并确认后，按工作清单进入 **13 接真机，只跑已有首帧的一镜**（届时使用真 Studio，默认 1 版，先确认首帧和短时长再点一次生成）。
- 本轮不推送；本地提交在 `feat/tela-shot`（未推送，见 `git log`）。
