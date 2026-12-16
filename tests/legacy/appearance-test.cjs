const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({
      viewport: { width: 1620, height: 980 },
      deviceScaleFactor: 0.8,
    });
    p.setDefaultTimeout(8000);
    const errors = [];
    p.on("pageerror", (e) => {
      console.log(e.message);
      errors.push(e.message);
    });
    await p.goto("http://127.0.0.1:17888");
    await p.waitForSelector(".dragBand");
    const coords = () => p.evaluate(() => window.telaCanvas.getBoard().nodes.map((n) => [n.x, n.y]));
    const orig = await coords();
    const a = await p.locator("article").nth(0).boundingBox(),
      b2 = await p.locator("article").nth(1).boundingBox();
    await p.keyboard.down("Control");
    await p.mouse.move(a.x - 22, a.y - 13);
    await p.mouse.down();
    await p.mouse.move(a.x + 128, b2.y + 110, { steps: 7 });
    await p.mouse.up();
    await p.keyboard.up("Control");
    assert.equal(await p.locator("article.focus").count(), 2);
    const grab = await p.locator("article .dragBand").first().boundingBox();
    await p.mouse.move(grab.x + 30, grab.y + 5);
    await p.mouse.down();
    await p.mouse.move(grab.x + 90, grab.y + 45, { steps: 6 });
    await p.mouse.up();
    const moved = await coords();
    assert(
      Math.abs(moved[0][0] - orig[0][0] - (moved[1][0] - orig[1][0])) < 0.001,
    );
    assert(moved[0][0] > orig[0][0] + 20);
    assert.deepEqual(moved[2], orig[2]);
    await p.keyboard.press("Control+z");
    assert.deepEqual(await coords(), orig);
    await p.keyboard.press("Escape");
    assert.equal(await p.locator("article.focus").count(), 0);
    await p.click('[title="全局设置"]');
    await p.selectOption("#scheme", "dark");
    await p.click("[data-swatch=signal]");
    await p.click("#paintEditor summary");
    await p.waitForSelector("#tone-node");
    await p.waitForTimeout(380);
    await p.screenshot({ path: process.env.TEMP + "/custom-appearance.png" });
    await p.fill("#hex-node", "#202A39");
    await p.keyboard.press("Enter");
    await p.selectOption("[aria-label=连线动效]", "always");
    await p.selectOption("[aria-label=进度动效]", "stripe");
    console.log(
      await p.evaluate(() => [
        window.telaCanvas.sampleColors(),
        getComputedStyle(document.querySelector("article")).backgroundColor,
        getComputedStyle(document.querySelector(".wireFlow")).animationName,
        getComputedStyle(document.querySelector(".previewStage progress"), "::after").animationName,
      ]),
    );
    assert.equal(
      await p.evaluate(() => getComputedStyle(document.querySelector("article")).backgroundColor),
      "rgb(32, 42, 57)",
    );
    await p.reload();
    await p.waitForSelector("article");
    assert.equal(
      await p.evaluate(() => getComputedStyle(document.querySelector("article")).backgroundColor),
      "rgb(32, 42, 57)",
    );
    await p.click('header button:has-text("历史")');
    await p.waitForSelector(".histBar");
    await p.evaluate(() => {
      const app = window.telaCanvas;
      for (const theme of ["dark", "light"])
        for (const k of Object.keys(app.palettes)) {
          app.setTheme(theme);
          app.applyPalette(k);
          const colors = ["aside", "aside .title", ".histBar"].map(
            (s) => getComputedStyle(document.querySelector(s)).backgroundColor,
          );
          if (new Set(colors).size !== 1)
            throw Error(JSON.stringify([theme, k, colors]));
        }
    });
    assert.deepEqual(errors, []);
    console.log("selection, undo, palette and theme passed");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
