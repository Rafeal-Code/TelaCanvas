const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1560, height: 980 } });
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const prompts = [];
    p.on("dialog", (d) => {
      prompts.push(d.message());
      return d.accept();
    });
    let cfg = {
        base: "http://127.0.0.1:11435/v1",
        model: "local",
        hasKey: false,
      },
      saved,
      tested,
      ai;
    // Intercept every model/config call. Never touch the user's active credentials.
    await p.route("http://127.0.0.1:17888/tools/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/tools/save") {
        saved = route.request().postDataJSON();
        cfg = { base: saved.base, model: saved.model, hasKey: !!saved.key };
      }
      if (path === "/tools/test") tested = route.request().postDataJSON();
      await route.fulfill({ json: cfg });
    });
    await p.route("http://127.0.0.1:17888/prod/ai", async (route) => {
      ai = route.request().postDataJSON();
      await route.fulfill({ json: { text: "**镜头一：** A\n【分镜 02】 B" } });
    });
    await p.goto("http://127.0.0.1:17888");
    await p.waitForSelector(".dragBand");
    await p.evaluate(() => {
      const app = window.telaCanvas;
      app.setNodes([app.createNode("story", 0, 0)]);
      app.draw();
      app.fit();
    });
    await p.click('[data-tab="md"]');
    await p.fill(
      '[data-prep="md"] textarea',
      "镜头 1：A train arrives.\n镜头 2：Doors open.",
    );
    await p.click('.story button:has-text("拆为镜头")');
    const result = await p.evaluate(() => {
      const B = window.telaCanvas.getBoard();
      return [
        B.nodes[0].note,
        B.nodes.filter((n) => n.shot).map((n) => n.text),
      ];
    });
    console.log(result);
    assert.deepEqual(result[1], ["A train arrives.", "Doors open."]);
    const graph = () =>
      p.evaluate(() => {
        const app = window.telaCanvas,
          host = app.getBoard().nodes[0];
        return [
          document.querySelectorAll(".wireBase").length,
          host.shots.every((id) => {
            const s = app.getNode(id),
              v = app.getNode(s.video);
            return (
              s.links.includes(host.id) &&
              v.links.includes(s.id) &&
              s.x > host.x &&
              v.x > s.x
            );
          }),
        ];
      });
    assert.deepEqual(await graph(), [4, true]);
    await p.reload();
    await p.waitForSelector(".story");
    await p.evaluate(() => window.telaCanvas.layout());
    assert.deepEqual(await graph(), [4, true]);
    await p.evaluate(() => {
      const app = window.telaCanvas;
      app.getBoard().nodes[1].links = [];
      app.save();
    });
    await p.reload();
    await p.waitForSelector(".story");
    assert.deepEqual(await graph(), [4, true]);
    const check = await p.evaluate(async () => {
      const app = window.telaCanvas,
        host = app.getBoard().nodes[0];
      host.md = "";
      host.script = "第1镜：进站\r\nShot 02: Open";
      await app.work(host.id, "split");
      const out = host.shots.map((id) => app.getNode(id).text);
      app.undo();
      const n = app.getBoard().nodes[0];
      n.md = "镜头 1：\n镜头 2：OK";
      await app.work(n.id, "split");
      return [
        out,
        app.getBoard().nodes.length,
        n.note,
        app.parseShots("1. One\n2. Two").map((s) => s.text),
      ];
    });
    assert.deepEqual(check.slice(0, 2), [["进站", "Open"], 5]);
    assert.match(check[2], /镜头 1 缺少内容/);
    assert.deepEqual(check[3], ["One", "Two"]);
    assert.equal(prompts.length, 0);
    await p.evaluate(() => {
      window.telaCanvas.preferences();
      window.telaCanvas.prefTab(1);
    });
    await p.selectOption("#sourceType", "deepseek");
    assert.equal(await p.inputValue("#dsModel"), "deepseek-flash");
    await p.click('#provider button:has-text("保存并测试")');
    assert.equal(saved, undefined);
    await p.fill("#secret", "mock-secret");
    await p.click('#provider button:has-text("保存并测试")');
    await p.waitForSelector('#providerMsg:has-text("连接成功")');
    assert.deepEqual(saved, {
      base: "https://api.deepseek.com",
      model: "deepseek-flash",
      key: "mock-secret",
      clear: false,
    });
    assert.equal(tested.consent, true);
    assert.equal(await p.inputValue("#secret"), "");
    await p.evaluate(async () => {
      document.querySelector("dialog[open]").close();
      const app = window.telaCanvas,
        n = app.getBoard().nodes[0];
      n.script = "清晨的列车驶入车站";
      n.md = "";
      await app.work(n.id, "split");
    });
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /api\.deepseek\.com/);
    assert.equal(ai.model, "deepseek-flash");
    assert.match(ai.instruction, /导演技能/);
    assert.equal(ai.consent, true);
    assert.match(ai.text, /清晨的列车/);
    assert.equal(JSON.stringify(ai).includes("mock-secret"), false);
    assert.deepEqual(await graph(), [8, true]);
    assert.deepEqual(
      await p.evaluate(() => {
        const app = window.telaCanvas;
        return app.getBoard().nodes[0].shots.map((id) => app.getNode(id).text);
      }),
      ["A", "B"],
    );
    assert.deepEqual(errors, []);
    console.log("shot graph, reload, undo, format errors, DeepSeek OK");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
