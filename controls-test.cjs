const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" }),
    p = await b.newPage({
      viewport: { width: 1640, height: 990 },
      deviceScaleFactor: 0.75,
    });
  p.on("pageerror", (err) => console.log(err.message));
  await p.emulateMedia({ colorScheme: "dark" });
  await p.goto("http://127.0.0.1:17888");
  await p.fill(
    "article textarea",
    "清晨的山谷里，一列白色火车从薄雾中驶出。镜头从远景缓缓推进，跟随车窗上流动的阳光。",
  );
  const grip = p.locator(".grip"),
    a = p.locator(".promptNode");
  const r = await grip.boundingBox(),
    size = await a.boundingBox();
  await p.mouse.move(r.x + 12, r.y + 12);
  await p.mouse.down();
  await p.mouse.move(r.x + 108, r.y + 182, { steps: 9 });
  await p.mouse.up();
  const v = await a.boundingBox();
  assert(v.width > size.width + 85 && v.height > size.height + 150);
  await p.reload();
  assert.equal((await a.boundingBox()).height, v.height);
  await grip.dblclick();
  const area = p.locator("article textarea");
  const t = await area.boundingBox();
  await p.mouse.move(t.x + 4, t.y + 14);
  await p.mouse.down();
  await p.mouse.move(t.x + 110, t.y + 14, { steps: 8 });
  await p.mouse.up();
  assert(await area.evaluate((el) => el.selectionEnd > el.selectionStart));
  await p.mouse.move(180, 180);
  await p.mouse.down();
  await p.mouse.move(490, 320, { steps: 8 });
  assert(
    await p.evaluate(() => document.body.classList.contains("canvasGesture")),
  );
  await p.mouse.up();
  assert(
    await p.evaluate(
      () =>
        !getSelection().toString() &&
        !document.body.classList.contains("canvasGesture"),
    ),
  );
  await p.evaluate(() => window.telaCanvas.fit());
  await p.evaluate(() => {
    const app = window.telaCanvas,
      B = app.getBoard(),
      n = B.nodes[1];
    n.path = "example.png";
    n.url =
      "data:image/svg+xml," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect fill="#888" width="200" height="100"/></svg>',
      );
    B.nodes.push({ ...n, id: app.uid(), x: -700 });
    B.nodes[2].links.push(B.nodes[3].id);
    app.draw();
  });
  await p.locator(".pictures select").first().click();
  await p.waitForTimeout(220);
  await p.screenshot({ path: "controls-preview.png" });
  assert.equal(await p.locator(".pictures select:open").count(), 1);
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("Enter");
  assert(await p.evaluate(() => window.telaCanvas.getBoard().nodes[2].links[1] === window.telaCanvas.getBoard().nodes[3].id));
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
