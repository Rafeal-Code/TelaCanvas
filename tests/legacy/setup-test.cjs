const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({
      viewport: { width: 1480, height: 1030 },
      deviceScaleFactor: 0.75,
    });
    p.setDefaultTimeout(12000);
    const errors = [];
    p.on("pageerror", (e) => {
      console.log(e.stack);
      errors.push(e.message);
    });
    p.on("dialog", (d) => d.accept());
    // Serve this checkout in memory and never submit an actual install or download.
    await p.route("**/*", (r) => {
      const url = new URL(r.request().url()),
        path = url.pathname;
      const file = path === "/" ? "index.html" : path.slice(1);
      if (/^(?:(?:js|styles|vendor)\/)?[a-z0-9-]+\.(js|css|html)$/.test(file))
        return r.fulfill({ path: require("node:path").join(__dirname, "../..", file) });
      if (path === "/t/api/status")
        return r.fulfill({
          json: {
            version: "test",
            models: {
              models_dir: "test",
              incompatible_dit: [],
              catalog: ["relayvsr_x2_vae", "relayvsr_x2_dit"].map((id) => ({
                id,
                name: id,
                filename: id,
                size_gb: 2,
                installed: false,
              })),
            },
            modelFree: 40,
          },
        });
      if (path === "/t/api/preview-cmd")
        return r.fulfill({ json: { vram_plan: { level: "ok" } } });
      if (path === "/setup/check")
        return r.fulfill({
          json: {
            os: "Windows",
            arch: "AMD64",
            gpu: [],
            ports: {},
            tools: {},
            packages: { studio: "present", mie: "new" },
            install: {},
          },
        });
      return r.fulfill({ json: {} });
    });
    await p.goto("http://127.0.0.1:17888");
    await p.waitForSelector(".pressure summary");
    assert.equal(
      await p.evaluate(() => Object.keys(window.telaCanvas.palettes).length >= 7),
      true,
    );
    await p.evaluate(() => {
      const app = window.telaCanvas;
      app.applyPalette("frontier");
      app.setNodes([app.createNode("seedvr", 0, 0)]);
      app.draw();
      app.fit();
    });
    assert.match(await p.innerText(".pixelNote"), /1934 × 1088/);
    await p.evaluate(() => {
      const app = window.telaCanvas,
        B = app.getBoard(),
        m = app.createNode("video", -470, 0);
      m.p.aspect = "9:16";
      B.nodes[0].links = [m.id];
      B.nodes.push(m);
      app.draw();
      app.fit();
    });
    assert.match(await p.innerText(".pixelNote[data-mp=resolution]"), /1088 ×/);
    await p.evaluate(() => {
      const app = window.telaCanvas,
        v = app.getElement(app.getBoard().nodes[1]).querySelector(".drop"),
        video = document.createElement("video");
      v.replaceWith(video);
      Object.defineProperties(video, {
        videoWidth: { value: 720 },
        videoHeight: { value: 1280 },
      });
      video.dispatchEvent(new Event("loadedmetadata"));
    });
    assert.match(
      await p.innerText(".pixelNote[data-mp=resolution]"),
      /720 × 1280 → 预计 1088 × 1934/,
    );
    await p.evaluate(() => {
      const app = window.telaCanvas;
      app.setVal(app.getBoard().nodes[0].id, "max_resolution", 1280);
    });
    assert.match(
      await p.innerText(".pixelNote[data-mp=resolution]"),
      /预计 720 × 1280/,
    );
    await p.click('[title="全局设置"]');
    await p.click('.prefTabs button:has-text("环境安装")');
    await p.waitForSelector(".pkg");
    await p.click(".prefTabs button:has-text('Tela Studio')");
    await p.waitForSelector("#modelSource");
    await p.click('.bundles button:has-text("原生超分")');
    console.log(await p.innerText("#downloadSize"));
    let posted = null,
      polls = 0;
    await p.route("**/setup/models", (r) => {
      posted = r.request().postDataJSON();
      return r.fulfill({ json: { ok: true } });
    });
    await p.route("**/t/api/task", (r) =>
      r.fulfill({
        json: {
          task_type: "download",
          running: ++polls === 1,
          download_items: [{ name: "RelayVSR", state: "downloading" }],
        },
      }),
    );
    await p.selectOption("#modelSource", "hf_mirror");
    await p.click("#startModels");
    await p.waitForSelector("#downloadProgress progress");
    assert.equal(posted.source, "hf_mirror");
    assert.deepEqual(posted.ids.sort(), ["relayvsr_x2_dit", "relayvsr_x2_vae"]);
    await p.waitForFunction(() =>
      document
        .querySelector("#downloadProgress")
        ?.textContent.includes("未就绪"),
    );
    await p.route("**/t/api/status", (r) =>
      r.fulfill({ status: 502, json: { detail: "offline" } }),
    );
    await p.route("**/m/api/health", (r) =>
      r.fulfill({ status: 502, json: { detail: "offline" } }),
    );
    await p.route("**/setup/check", (r) =>
      r.fulfill({
        json: {
          os: "Windows 11",
          arch: "AMD64",
          root: "D:/Canvas",
          python: "3.13",
          freeRam: 8,
          ram: 16,
          writable: true,
          free: 40,
          gpu: [],
          ports: {},
          tools: {},
          packages: { studio: "new", mie: "new" },
          install: {},
        },
      }),
    );
    await p.click('.prefTabs button:has-text("环境安装")');
    await p.waitForSelector(".pkg button");
    assert(await p.locator(".pkg button").first().isEnabled());
    assert(await p.locator(".pkg button").last().isDisabled());
    assert.deepEqual(errors, []);
    console.log("OK");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
