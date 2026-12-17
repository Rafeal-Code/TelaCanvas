import { createMockHost } from "/tmp/tela/impl/tests/e2e/mock-host.mjs";
import { runCanvasUiSuite } from "/tmp/tela/impl/tests/e2e/canvas-ui.spec.mjs";

const host = createMockHost();
const server = await host.listen();
const base = `http://127.0.0.1:${server.address().port}`;
try {
  const r = await runCanvasUiSuite({ base, chromePath: "/opt/google/chrome/chrome" });
  console.log(`canvas-ui cases=${r.cases} assertions=${r.assertions}`);
} finally {
  await host.close();
}
