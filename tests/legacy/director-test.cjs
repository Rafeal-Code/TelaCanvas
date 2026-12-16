const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({
      viewport: { width: 1620, height: 960 },
      deviceScaleFactor: 0.6,
    });
    p.setDefaultTimeout(7500);
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    p.on("dialog", (d) => d.accept());
    await p.goto("http://127.0.0.1:17888");
    await p.waitForSelector(".dragBand");
    await p.click(".gen .title", { button: "right" });
    assert(await p.isVisible('#choices button:has-text("删除节点")'));
    await p.keyboard.press("Escape");
    await p.click('header button:has-text("历史")');
    await p.waitForSelector(".histBar");
    await p.selectOption(".histBar select:first-child", "grid");
    console.log(
      "history",
      await p.locator(".take").count(),
      await p.innerText(".pixelNote"),
    );
    await p.screenshot({ path: process.env.TEMP + "/history-ui.png" });
    await p.click('header button:has-text("导演")');
    await p.click('aside button:has-text("新建创作")');
    await p.fill(".prepGrid > div:first-child textarea", "train");
    await p.click('[data-tab="md"]');
    await p.fill(
      '[data-prep="md"] textarea',
      "## 镜头 1\ntrain\n## 镜头 2\nsun",
    );
    await p.click('.story button:has-text("拆为镜头")');
    await p.screenshot({ path: process.env.TEMP + "/story-ui.png" });
    assert.equal(await p.locator(".shotRow").count(), 2);
    const result = await p.evaluate(async () => {
      const app = window.telaCanvas,
        B = app.getBoard(),
        story = B.nodes.find((n) => n.k === "story");
      app.setDirectorPorts({
        runNode: async (id) => {
          const n = app.getNode(id);
          n.completed = true;
          n.path = "mock";
          n.url = "mock.mp4";
        },
        renderCut: async (n) => {
          n.path = "mock-cut";
        },
      });
      story.hd = true;
      await app.work(story.id, "auto");
      const states = [story.batch.phase];
      for (let i = 0; i < 5; i++) {
        await app.work(story.id, "continue");
        states.push(story.batch?.phase || "done");
      }
      const cut = B.nodes.at(-1);
      return [states, cut.k, cut.links.map((id) => app.getNode(id).k), story.note];
    });
    console.log(result);
    assert.deepEqual(result[0], ["hd", "next", "hd", "next", "export", "done"]);
    assert.deepEqual(result[2], ["seedvr", "seedvr"]);
    assert.deepEqual(errors, []);
    const audit = await p.evaluate(async () => {
      const app = window.telaCanvas;
      app.existingVideos();
      const host = app.getBoard().nodes.at(-1);
      host.reviewAI = true;
      host.shotGate = false;
      host.cutGate = false;
      app.setDirectorPorts({
        askDirector: async () =>
          JSON.stringify({ status: "返工", reason: "测试退回" }),
      });
      await app.work(host.id, "auto");
      return [host.batch.phase, host.batch.index, host.note];
    });
    assert.equal(audit[0], "next");
    assert.equal(audit[1], 0);
    assert.match(audit[2], /返工/);
    await p.evaluate(() => {
      const app = window.telaCanvas;
      return app.work(app.getBoard().nodes.at(-1).id, "end");
    });
    await p.evaluate(() => {
      localStorage.grabMode = "title";
      window.telaCanvas.draw();
    });
    assert.equal(await p.locator(".dragBand").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
