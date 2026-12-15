// One-command browser regression run against the mock host.
//   npm install --no-save --no-package-lock playwright-core
//   CHROME_PATH=/path/to/chrome node tests/e2e/run.mjs
// Optional:
//   TELA_E2E_PORT=18777              mock host port
//   TELA_E2E_BASELINE_ROOT=<dir>     unpatched 5d43e7f worktree, enables S01
//   TELA_E2E_BASELINE_PORT=18778     baseline mock host port

import { createMockHost } from "./mock-host.mjs";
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

let baselineHost = null;
let baselineBase = "";
if (process.env.TELA_E2E_BASELINE_ROOT) {
  baselineHost = createMockHost({ root: process.env.TELA_E2E_BASELINE_ROOT });
  const baselineServer = await baselineHost.listen(
    Number(process.env.TELA_E2E_BASELINE_PORT || 18778),
  );
  baselineBase = `http://127.0.0.1:${baselineServer.address().port}`;
  console.log(`baseline host ${baselineBase}`);
}

let existing;
let storage;
let visual;
try {
  await runWriterSuite({ base, chromePath });
  await runSubmissionSuite({ base, chromePath });
  const counts = await runRecoverySuite({ base, chromePath });
  const uiCounts = await runCanvasUiSuite({ base, chromePath });
  existing = {
    cases: counts.cases + uiCounts.cases,
    assertions: counts.assertions + uiCounts.assertions,
  };
  storage = await runStorageRecoverySuite({ base, chromePath });
  visual = await runVisualSuite({ base, baselineBase, chromePath });
} finally {
  await host.close();
  if (baselineHost) await baselineHost.close();
}

const failures = [...storage.failures, ...visual.failures];
await writeIndex({ base, baselineBase, existing, storage, visual, startedAt, chromePath });

console.log(`existing ${existing.cases} cases · ${existing.assertions} assertions`);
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
