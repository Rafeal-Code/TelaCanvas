const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  let host;
  try {
    const p = await b.newPage({ viewport: { width: 1700, height: 1150 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (response) => {
      if (["stylesheet", "script"].includes(response.request().resourceType()) && !response.ok()) {
        errors.push(response.status() + " " + response.url());
      }
    });
    let base = "http://127.0.0.1:17888";
    if (process.argv.includes("--mock")) {
      const { createMockHost } = await import("./tests/e2e/mock-host.mjs");
      host = createMockHost();
      const server = await host.listen(0);
      base = "http://127.0.0.1:" + server.address().port;
    }
    await p.goto(base);
    await p.waitForFunction(() => Boolean(window.telaCanvas));
    assert.deepEqual(errors, [], "画布静态资源未能正确加载");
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
      if (kind === "story") {
        const columns = await box.locator(".prepGrid").evaluate(
          (grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length,
        );
        assert.equal(columns, 2, "AI 创作节点默认应并排显示参考区和剧本区");
        if (host) {
          const { artifactPath } = await import("./tests/e2e/artifacts.mjs");
          const path = artifactPath("screenshots/story.png");
          await box.screenshot({ path });
          console.log(path);
        }
      }
      assert(g.y + g.height < p.viewportSize().height, kind + " 调整手柄超出视口");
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
      const redraw = await box.boundingBox();
      assert(Math.abs(redraw.width - r.width) < 1, kind + " 重绘改变了用户设置的宽度");
      assert(Math.abs(redraw.height - r.height) < 1, kind + " 重绘改变了用户设置的高度");
      await handle.dblclick();
      const reset = await box.boundingBox();
      assert(Math.abs(reset.width - a.width) < 1, kind + " 双击未恢复默认宽度");
      assert(Math.abs(reset.height - a.height) < 1, kind + " 双击未恢复默认高度");
      console.log(kind, "ok");
    }
    assert.deepEqual(errors, []);
  } finally {
    if (host) await host.close();
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
