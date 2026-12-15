import { chromium } from "playwright-core";
import { createMockHost } from "../tests/e2e/mock-host.mjs";
import assert from "node:assert/strict";
const host = createMockHost({ root: process.argv[2] || process.cwd() });
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
);
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
  });
  const cdp = await page.context().newCDPSession(page);
  await page.goto("http://127.0.0.1:" + (await host.listen(0)).address().port);
  await page.waitForFunction(() => window.telaCanvas);
  const samples = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => {
      const app = window.telaCanvas;
      for (let n = 0; n < 40; n++) {
        const nodes = Array.from({ length: 24 }, (_, i) => {
          const node = app.createNode("text", (i % 4) * 440, Math.floor(i / 4) * 340);
          node.text = "夜幕 " + n + " " + i;
          return node;
        });
        app.setNodes(nodes);
        app.draw();
      }
    });
    await page.waitForTimeout(300);
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    const counters = await cdp.send("Memory.getDOMCounters");
    const heap = await cdp.send("Runtime.getHeapUsage");
    const result = { cycles: (i + 1) * 40, ...counters, bytes: heap.usedSize };
    console.log(JSON.stringify(result));
    samples.push(result);
  }
  assert.deepEqual(errors, []);
  for (const sample of samples.slice(1)) {
    assert.equal(sample.jsEventListeners, samples[0].jsEventListeners);
    assert.equal(sample.nodes, samples[0].nodes);
  }
} finally {
  await browser.close();
  await host.close();
}
