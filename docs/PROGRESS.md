# TelaCanvas 开发进度

开发分支 `explore/long-video`。远端起点 `5d43e7f`，已核实 `origin/main` 是其后继并快进至 `3c23b4d`，复用 M1-001 与四份文档。产品仓库未提供 `docs/AUDIT.md`，问题编号以 [追溯表](AUDIT-TRACEABILITY.md) 为准。以下为 Windows 本地结果，未推送。

## M1 已通过本地验收

| 范围 | 说明 | 验证入口 |
| --- | --- | --- |
| 001、002 | 沿用异常恢复，Web Locks 单页写入和原始串校验，旧页保留导出，重载前不接管 | storage-recovery、writer |
| 003 | 本机每日备份与手动快照，版本、结构、内容校验和追加恢复，包含媒体路径，不复制媒体 | backups、snapshots、test_canvas_backups、host_smoke |
| 004、006 | 发送前持久化，宿主按提交编号登记回执，刷新只查原任务，副页不能操作任务，自动分支保护 | submission、test_job_receipts、recovery |
| 005 | 区分后端确认不存在、临时无法查询和失败。Mie 会话回查，SeedVR2 队列历史空档保留跟踪 | job-semantics、test_canvas_host、recovery |
| 007、008 | 修正 Workbench 夹具、跨平台路径校验和节点宽度。引入本地门禁、CI 配置、Git 基线与独立证据目录 | npm ci 后 npm run check |

`320f103` 集成代码在 Windows 的 `npm run check` 退出 0。JS 129/129，加载模块行覆盖率 92.12%，Python 119/119，Chrome 模拟后端 66 场景 386 断言，另验 12 类节点缩放。类型存量 78，新增 0。日志 `output/playwright/check-20261215-122008.log`，截图索引 `tests/e2e/artifacts/2026-12-15T04-20-33.509Z-19516/index.md`。门禁执行期间补强缩放断言，并在独立临时目录实测 Chrome + CanvasHost 重启恢复通过，已加入后续完整门禁。

限制：独立配置或设备之间不共用浏览器写锁。宿主无法确认的请求保留待核对，Studio 全局取消接口不支持指定任务的原子取消。真实推理、付费服务、远程 CI 和发布验证未运行。

## 当前 M2

按 [路线图](ROADMAP.md) 先建立同机 Chrome 基线，验证完整重绘、局部更新、焦点与交互，检查任务轮询和媒体缓存。M3 至 M6 待前序验收。
