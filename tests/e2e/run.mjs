// One-command browser regression run against the mock host.
//   npm install --no-save playwright-core
//   node tests/e2e/run.mjs
// Optional: CHROME_PATH=/path/to/chrome TELA_E2E_PORT=18777

import { createMockHost } from "./mock-host.mjs";
import { runRecoverySuite } from "./recovery.spec.mjs";
import { runCanvasUiSuite } from "./canvas-ui.spec.mjs";

const host = createMockHost();
const server = await host.listen();
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`mock host ${base}`);

let counts;
let uiCounts;
try {
  counts = await runRecoverySuite({
    base,
    chromePath: process.env.CHROME_PATH || "",
  });
  uiCounts = await runCanvasUiSuite({
    base,
    chromePath: process.env.CHROME_PATH || "",
  });
} finally {
  await host.close();
}

console.log(
  `cases ${counts.cases + uiCounts.cases} · assertions ${counts.assertions + uiCounts.assertions}`,
);
