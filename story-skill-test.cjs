const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({
      viewport: { width: 1600, height: 980 },
      deviceScaleFactor: 0.75,
    });
    const errors = [],
      calls = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    await p.route("**/tools/config", (r) =>
      r.fulfill({
        json: { base: "http://localhost:11434", model: "test" },
      }),
    );
    await p.route("**/prod/ai", (r) => {
      const { instruction } = r.request().postDataJSON();
      calls.push(instruction);
      const text = instruction.includes("分镜 ·")
        ? "## 镜头 1\nA train arrives.\n## 镜头 2\nThe doors open."
        : instruction.includes("追问 ·")
          ? "时长？"
          : JSON.stringify({
              script: "站台",
              inventory: "车站",
              missing: "列车",
            });
      return r.fulfill({ json: { text } });
    });
    await p.goto("http://127.0.0.1:17888");
    await p.waitForSelector(".resizeHandle");
    await p.evaluate(() => {
      const app = window.telaCanvas;
      app.applyPalette("frontier");
      app.setTheme("light");
      app.setNodes([app.createNode("story", 0, 0)]);
      app.getBoard().nodes[0].idea = "一列火车进站";
      app.draw();
      app.fit();
    });
    await p.screenshot({ path: "story-skin.png" });
    const r = await p.evaluate(async () => {
      const app = window.telaCanvas,
        n = app.getBoard().nodes[0];
      for (const a of [
        "ask",
        "draft",
        "inventory",
        "revise",
        "board",
        "revise",
      ])
        await app.work(n.id, a);
      const old = n.md;
      try {
        app.remember(n, "## 镜头 2\nOops");
      } catch {}
      const safe = !!old && n.md === old && !!n.rawReply;
      n.script = n.md = "";
      await app.work(n.id, "auto");
      await app.work(n.id, "continue");
      return [safe, n.batch?.selecting, n.shots?.length, n.note];
    });
    console.log(r, calls.length, errors);
    assert.deepEqual(r.slice(0, 3), [true, true, 2]);
    assert.equal(calls.length, 8);
    assert(calls.every((c) => c.includes("导演技能")));
    assert.deepEqual(
      calls.map((c) => c.includes("分镜 ·")),
      [false, false, false, false, true, true, false, true],
    );
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
