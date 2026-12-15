// One-command browser regression run against the mock host.
//   npm ci
//   CHROME_PATH=/path/to/chrome node tests/e2e/run.mjs
// Optional:
//   TELA_E2E_PORT=18777              mock host port (default random)
//   TELA_E2E_BASELINE_ROOT=<dir>     optional 5d43e7f tree for shallow clones
//   TELA_E2E_BASELINE_PORT=18778     baseline mock host port

import { createMockHost } from "./mock-host.mjs";
import { runShellUiSuite } from "./shell-ui.spec.mjs";
import { runRenderingSuite } from "./rendering.spec.mjs";
import { runSnapshotSuite } from "./snapshots.spec.mjs";
import { runSubmissionSuite } from "./submission.spec.mjs";
import { runWriterSuite } from "./writer.spec.mjs";
import { runRecoverySuite } from "./recovery.spec.mjs";
import { runCanvasUiSuite } from "./canvas-ui.spec.mjs";
import { runStorageRecoverySuite } from "./storage-recovery.spec.mjs";
import { runVisualSuite } from "./visual.spec.mjs";
import { resetArtifacts, writeIndex } from "./artifacts.mjs";

const chromePath = process.env.CHROME_PATH || "";
const startedAt = new Date().toISOString();

const host = createMockHost();
const server = await host.listen();
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`mock host ${base}`);

await resetArtifacts();

const baselineHost = createMockHost({ root: process.env.TELA_E2E_BASELINE_ROOT, baseline: true });
const baselineServer = await baselineHost.listen(Number(process.env.TELA_E2E_BASELINE_PORT || 0));
const baselineBase = `http://127.0.0.1:${baselineServer.address().port}`;
console.log(`baseline host ${baselineBase}`);

let existing;
let storage;
let visual;
try {
  const shell = await runShellUiSuite({ base, chromePath });
  const rendering = await runRenderingSuite({ base, chromePath });
  const writer = await runWriterSuite({ base, chromePath });
  const submission = await runSubmissionSuite({ base, chromePath });
  const snapshots = await runSnapshotSuite({ base, chromePath });
  const counts = await runRecoverySuite({ base, chromePath });
  const uiCounts = await runCanvasUiSuite({ base, chromePath });
  existing = {
    cases: counts.cases + shell.cases + rendering.cases + uiCounts.cases + writer.cases + submission.cases + snapshots.cases,
    assertions: counts.assertions + shell.assertions + rendering.assertions + uiCounts.assertions + writer.assertions + submission.assertions + snapshots.assertions,
  };
  storage = await runStorageRecoverySuite({ base, chromePath });
  visual = await runVisualSuite({ base, baselineBase, chromePath });
} finally {
  await host.close();
  await baselineHost.close();
}

const failures = [...storage.failures, ...visual.failures];
await writeIndex({ base, baselineBase, existing, storage, visual, startedAt, chromePath });

console.log(`functional ${existing.cases} cases · ${existing.assertions} assertions`);
console.log(`new E01–E12 ${storage.counts.cases} cases · ${storage.counts.assertions} assertions`);
console.log(`visual S01–S10 ${visual.counts.cases} screenshots · ${visual.counts.assertions} assertions`);
console.log(
  `cases ${existing.cases + storage.counts.cases + visual.counts.cases} · assertions ${
    existing.assertions + storage.counts.assertions + visual.counts.assertions
  }`,
);
if (failures.length) {
  console.log(`failed ${failures.length}`);
  process.exitCode = 1;
}
