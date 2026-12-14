const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1700, height: 1150 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto("http://127.0.0.1:17888");
    await p.waitForSelector(".pressure summary");
    for (const kind of await p.evaluate(() => Object.keys(window.telaCanvas.names))) {
      await p.evaluate((k) => {
        const app = window.telaCanvas,
          B = app.getBoard();
        app.setNodes([app.createNode(k, 0, 0)]);
        B.z = 0.8;
        B.x = 80;
        B.y = 100;
        app.draw();
      }, kind);
      if (await p.locator(".pressure").count())
        await p.waitForSelector(".pressure summary");
      const handle = p.locator(".resizeHandle"),
        box = p.locator("article");
      const a = await box.boundingBox(),
        g = await handle.boundingBox();
      await p.mouse.move(g.x + 8, g.y + 8);
      await p.mouse.down();
      await p.mouse.move(g.x + 112, g.y + 84, { steps: 4 });
      await p.mouse.up();
      const r = await box.boundingBox();
      assert(
        r.width >= a.width + 100 && r.height >= a.height + 70,
        JSON.stringify({ kind, a, r }),
      );
      await p.evaluate(() => window.telaCanvas.draw());
      assert(Math.abs((await box.boundingBox()).width - r.width) < 1);
      await handle.dblclick();
      assert(Math.abs((await box.boundingBox()).width - a.width) < 1);
      console.log(kind, "ok");
    }
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
