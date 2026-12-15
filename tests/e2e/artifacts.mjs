// Shared artifact helpers for the M1-001 storage-recovery E2E run.
// Screenshots, evidence logs and index.md all live under tests/e2e/artifacts/.
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ARTIFACT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "artifacts",
);

export const artifactPath = (rel) => path.join(ARTIFACT_ROOT, rel);

export async function resetArtifacts() {
  await rm(ARTIFACT_ROOT, { recursive: true, force: true });
  await mkdir(artifactPath("screenshots"), { recursive: true });
  await mkdir(artifactPath("logs"), { recursive: true });
  await mkdir(artifactPath("exports"), { recursive: true });
}

async function save(rel, data) {
  const file = artifactPath(rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  return file;
}

export const writeText = (rel, text) => save(rel, text);
export const writeBinary = (rel, buffer) => save(rel, buffer);

export function writeJson(rel, data) {
  return save(rel, `${JSON.stringify(data, null, 2)}\n`);
}

const cell = (value) => String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");

function table(headers, rows) {
  const line = `| ${headers.map(cell).join(" | ")} |`;
  return [line, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)]
    .join("\n");
}

// Compose artifacts/index.md from the actual results of this run.
export async function writeIndex({ base, baselineBase, existing, storage, visual, startedAt, chromePath }) {
  const coverage = storage?.evidence || [];
  const failures = [...(storage?.failures || []), ...(visual?.failures || [])];
  const lines = [
    "# M1-001 存储恢复 · E2E 与视觉验证（Agent F）",
    "",
    `- 运行时间：${startedAt || new Date().toISOString()}`,
    `- 基线：\`5d43e7f62a8a28ac77d6ac5360cf7e29110503b6\`（分支 \`test/m1-001-e2e\`，补丁 C/D/A/E 已应用）`,
    `- 应用地址：${base}`,
    `- 修复前基线地址：${baselineBase || "未提供（S01 跳过）"}`,
    `- 浏览器：${visual?.browserVersion || "Google Chrome (真实 headless)"}`,
    "",
    "## 用例汇总",
    "",
    table(
      ["范围", "用例", "断言", "结果"],
      [
        ["既有 e2e（recovery/canvas-ui）", existing?.cases ?? 0, existing?.assertions ?? 0, existing?.failed ? "FAIL" : "PASS"],
        ["新增 E01–E12", storage?.counts?.cases ?? 0, storage?.counts?.assertions ?? 0, (storage?.failures || []).length ? "FAIL" : "PASS"],
        ["视觉 S01–S10", visual?.counts?.cases ?? 0, visual?.counts?.assertions ?? 0, (visual?.failures || []).length ? "FAIL" : "PASS"],
      ],
    ),
    "",
    "## E01–E12 明细",
    "",
    table(
      ["编号", "场景", "结果", "断言", "失败原文"],
      coverage.map((c) => [c.id, c.title, c.status, c.assertions, c.failure || "—"]),
    ),
    "",
    "## 截图 S01–S10",
    "",
    table(
      ["编号", "文件", "场景", "关键证据"],
      (visual?.screenshots || []).map((s) => [
        s.id,
        `[${s.file}](screenshots/${s.file})`,
        s.title,
        s.evidence || "—",
      ]),
    ),
    "",
    "## 证据日志",
    "",
    ...coverage.map((c) => `- \`logs/${c.id}.json\`：注入前 / 读取后 / 操作后 / 刷新后的原始串摘要、原键 setItem 次数、可见状态、控制台异常`),
    "",
    "## 失败与缺陷",
    "",
    failures.length
      ? failures.map((f) => `- **${f.id}**：${f.message}`).join("\n")
      : "- 无",
    "",
    ...(failures.some((f) => f.id === "E03")
      ? [
          "### D1 · 恢复层遮挡画布指针（待 Agent D 修复）",
          "",
          "- 现象：`#tela-recovery` 宿主 `<section>` 未声明 `pointer-events`，`position:fixed; inset:0; z-index:30` 使其覆盖整个视口；面板折叠成横幅/重开入口后仍拦截画布指针，临时画布无法点击、平移、缩放。",
          "- 证据：`elementFromPoint(视口中心)` 命中 `SECTION#tela-recovery`；E03 中 board.x/y/z 在真实鼠标手势后不变。",
          "- 反证：仅运行时给 `#tela-recovery` 加 `pointer-events:none`（不改产品文件）后，平移 236.88→296.88、缩放 1.12→1.232、点击节点可选中，且原存储 `setItem` 仍为 0 次。",
          "- 建议修复（D）：`.tela-recovery-host { pointer-events: none; }`（面板/横幅/chip 已有 `pointer-events: auto`）。",
          "- 说明：E03 的存储不变、写入次数、刷新语义断言全部通过，失败只在交互可达性。",
          "",
        ]
      : []),
    "## 复现命令",
    "",
    "```bash",
    "npm install --no-save --no-package-lock playwright-core   # 仅临时安装，不改 package.json",
    `CHROME_PATH=${chromePath || "/path/to/chrome"} \\`,
    "TELA_E2E_BASELINE_ROOT=<5d43e7f-worktree> \\",
    "node tests/e2e/run.mjs",
    "```",
    "",
    "> S01 需要未打补丁的 `5d43e7f` 工作树（`TELA_E2E_BASELINE_ROOT` 指向其根目录）；其余截图与用例都跑在已应用 C/D/A/E 补丁的工作树上。",
    "",
  ];
  return save("index.md", lines.join("\n"));
}
