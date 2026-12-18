// Canvas UI regression for the Apple Blue pass: tokens, node structure, accent
// discipline, dock sides, zoom/port alignment and button-vs-drag behaviour.
// Run: CHROME_PATH=/path/to/chrome node tests/e2e/run.mjs

const TINY =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='%23555'/%3E%3C/svg%3E";

const TINY2 =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='%2367e8f9'/%3E%3C/svg%3E";

const BIG_IMAGE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300'%3E%3Crect width='400' height='300' fill='%23223'/%3E%3Ccircle cx='200' cy='150' r='90' fill='%2367e8f9'/%3E%3C/svg%3E";

const PROMPT =
  "雨夜的深夜咖啡馆，窗外霓虹被雨水拉成长条。她坐在靠窗的位置，手指沿着杯口缓慢划过，抬头看向门口。手持镜头，浅景深，暖色钨丝灯与少量薄荷绿霓虹并存。镜头缓慢推近，停在眼睛的反射上。";

const baseNodes = () => [
  { id: "p1", k: "text", x: 40, y: 96, links: [], p: {}, note: "", text: PROMPT, width: 342 },
  { id: "f1", k: "file", x: 40, y: 402, links: [], p: {}, note: "", url: TINY, path: "cafe-night.png", width: 300 },
  {
    id: "v1", k: "video", x: 452, y: 82, links: ["p1", "f1"], p: { aspect: "16:9", mp: "0.5", seconds: 5 },
    note: "", url: TINY, path: "out.mp4", msg: "已完成 · 12 秒", completed: true,
  },
  { id: "s1", k: "seedvr", x: 902, y: 118, links: ["v1"], p: { resolution: 1088, batch_size: 5 }, note: "", msg: "" },
  { id: "m1", k: "mie", x: 1338, y: 96, links: ["v1"], p: { aspect: "16:9", mp: 0.5, frames: 107 }, note: "", msg: "" },
  { id: "h1", k: "hd", x: 1768, y: 96, links: ["m1"], p: { target_mp: 2, denoise: 0.3 }, note: "", msg: "" },
];

export async function runCanvasUiSuite({ base, chromePath }) {
  const { chromium } = await import("playwright-core");
  const assert = (await import("node:assert/strict")).default;
  const browser = await chromium.launch(
    chromePath
      ? { executablePath: chromePath, headless: true, args: ["--no-sandbox"] }
      : { channel: "chrome", headless: true },
  );
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions += 1;
    assert.equal(actual, expected, message);
  };
  const ok = (value, message) => {
    counts.assertions += 1;
    assert.ok(value, message);
  };
  const close = (a, b, tol, message) => ok(Math.abs(a - b) <= tol, `${message} (${a} vs ${b})`);

  async function open({
    theme = "dark",
    width = 1920,
    height = 1080,
    nodes = baseNodes(),
    zoom = 0.86,
    prefs = {},
    setup = null,
  } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: "zh-CN" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(
      ({ nodes, theme, prefs }) => {
        if (nodes && !localStorage.telaBoards) localStorage.setItem(
          "telaBoards",
          JSON.stringify({ index: 0, boards: [{ title: "咖啡馆 · 镜头 01", x: 30, y: 40, z: 0.86, nodes }] }),
        );
        localStorage.setItem("themeChoice", theme);
        localStorage.setItem("canvasPalette", "graphite");
        localStorage.setItem("telaDock", "bottom");
        for (const [key, value] of Object.entries(prefs || {})) localStorage.setItem(key, value);
      },
      { nodes, theme, prefs },
    );
    if (setup) await setup(page, base);
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    if (zoom !== 0.86) {
      await page.evaluate((z) => {
        const b = window.telaCanvas.getBoard();
        b.z = z;
        window.telaCanvas.draw();
      }, zoom);
      await page.waitForTimeout(200);
    }
    return { context, page, errors };
  }

  async function caseRun(name, fn, opts = {}) {
    counts.cases += 1;
    const { context, page, errors } = await open(opts);
    try {
      await fn(page);
      eq(errors.length, 0, `${name} · 无未捕获错误 ${errors.join(" | ")}`);
      console.log(`PASS ${name} · ${counts.assertions} assertions`);
    } catch (error) {
      console.log(`FAIL ${name} · ${error.message}`);
      throw error;
    } finally {
      await context.close();
    }
  }

  // 主表默认是 2 行提示词预览；编辑前先点开完整 textarea，提交后 Ctrl+Enter 收起。
  async function fillMainPrompt(page, index, value, { close = true } = {}) {
    const row = page.locator("#cards .deskShotTable tbody tr").nth(index);
    const preview = row.locator(".shotPromptPreview");
    if (await preview.count()) {
      await preview.click();
      const editor = row.locator(".shotPromptEditor");
      await editor.fill(value);
      if (close) await editor.press("Control+Enter");
    } else {
      await row.locator('textarea[data-prop="prompt"]').fill(value);
    }
    await page.waitForTimeout(200);
  }

  await caseRun("苹果蔚蓝深色 token 与节点底色", async (page) => {
    const v = await page.evaluate(() => {
      const resolve = (token) => {
        const probe = document.createElement("i");
        probe.style.color = `var(${token})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      const card = getComputedStyle(document.querySelector("#cards article.video"));
      return {
        canvas: resolve("--canvas"),
        sheet: resolve("--sheet"),
        wire: resolve("--wire"),
        card: card.backgroundColor,
      };
    });
    eq(v.canvas, "rgb(11, 12, 15)", "canvas token");
    eq(v.sheet, "rgb(22, 24, 29)", "sheet token");
    eq(v.wire, "rgb(90, 200, 250)", "dark wire token");
    eq(v.card, "rgb(22, 24, 29)", "node card uses sheet");
  });

  await caseRun("浅色连线与端口加深", async (page) => {
    const v = await page.evaluate(() => {
      const resolve = (token) => {
        const probe = document.createElement("i");
        probe.style.color = `var(${token})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      return { canvas: resolve("--canvas"), wire: resolve("--wire"), port: resolve("--port") };
    });
    eq(v.canvas, "rgb(243, 244, 246)", "light canvas token");
    eq(v.wire, "rgb(124, 138, 156)", "light wire deepened");
    eq(v.port, "rgb(111, 125, 144)", "light port deepened");
  }, { theme: "light" });

  await caseRun("新画布留出节点间距，旧项目不移动", async page => {
    await page.locator("#boards").click();
    await page.locator('[data-action="create-board"][data-arg="video"]').click();
    await page.locator("#cards .gen .pressure summary").first().waitFor({ timeout: 5000 });
    const measure = () => page.evaluate(() => {
      const text = document.querySelector(".promptNode");
      const file = document.querySelector(".fileNode");
      const card = document.querySelector("article.gen");
      const controls = [...card.querySelectorAll(":scope > .row > div")];
      return {
        gap: file.offsetTop - text.offsetTop - text.offsetHeight,
        y: window.telaCanvas.getNode(file.id).y,
        columns: controls.length,
        rows: new Set(controls.map(field => field.offsetTop)).size,
        filled: getComputedStyle(card.querySelector(".run")).backgroundColor,
      };
    });
    const first = await measure();
    ok(first.gap >= 24, "模板的提示词和素材有留白");
    eq(first.columns, 3, "视频生成三项快捷参数");
    eq(first.rows, 1, "快捷参数在同一行");
    eq(first.filled, "rgb(10, 132, 255)", "默认唯一生成操作高亮");
    await page.evaluate(() => {
      const api = window.telaCanvas;
      api.getNode(document.querySelector(".fileNode").id).y = 236;
      api.draw();
    });
    const old = await measure();
    eq(old.y, 236, "既有坐标保持不变");
    ok(old.gap >= 8, "旧默认布局的卡片也不重叠");
  }, {width: 1366, height: 768, nodes: null});

  await caseRun("单图缩略图可定位，连接多图后可以重新排序", async page => {
    const strip = page.locator("#v1 .pictures");
    eq(await strip.locator("select").count(), 0, "只有一个编号时不显示下拉框");
    eq(await page.locator("#f1 .fileNumber").count(), 0, "素材端也收起单一选项");
    const thumb = await strip.locator("img").boundingBox();
    ok(thumb?.width > 0, "显示单图预览");
    await page.mouse.click(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    eq(await page.locator("#cards article.current").getAttribute("id", { timeout: 2000 }), "f1", "点击缩略图定位原素材");
    await page.evaluate(() => {
      const api = window.telaCanvas;
      const ref = { ...api.getNode("f1"), id: "f2", path: "next.png", y: 760 };
      api.getNode("v1").links.push(ref.id);
      api.setNodes([...api.getBoard().nodes, ref]);
      api.draw();
    });
    eq(await strip.locator("select").count(), 2, "两张参考图各有编号");
    eq(await page.locator("#f1 .fileNumber").count(), 1, "素材端同步恢复编号");
    await strip.locator("select").first().selectOption("1");
    eq(await strip.locator("img").first().getAttribute("data-ref"), "f2", "调整编号同步到预览顺序");
  });

  await caseRun("完成节点的参数摘要、焦点切换和连线保持稳定", async page => {
    const media = page.locator("#cards article.gen > img.media");
    eq(await media.count(), 2, "图片与视频卡均显示模拟输出");
    await media.evaluateAll(images => Promise.all(images.map(img => img.decode())));
    await page.mouse.move(0, 0);
    const layout = () => page.evaluate(() => JSON.stringify({
      cards: [...document.querySelectorAll("#cards article.gen")].map(c => c.getBoundingClientRect().toJSON()),
      paths: [...document.querySelectorAll("#lines .wireBase")].map(p => p.getAttribute("d")),
    }));
    eq(await page.locator("#lines .wireBase").count(), 2, "两个生成节点均有输入连线");
    const initial = await layout();
    const title = id => page.locator("#" + id + " .title").first().click({ position: { x: 55, y: 14 } });
    const check = async (id, collapsed, count) => {
      const row = page.locator("#" + id + " > .row");
      eq(await row.locator(".quickSummary:visible").count(), collapsed ? count : 0, id + " 摘要数量");
      eq(await row.locator("[data-field-key]").evaluateAll(fields => fields.map(f =>
        getComputedStyle(f).opacity).join("")), (collapsed ? "0" : "1").repeat(count), id + " 快捷参数可见性");
      eq(await layout(), initial, id + " 切换状态不移动卡片和连线");
    };
    await check("v1", true, 3);
    await check("imageDone", true, 2);
    await check("blank", false, 2);
    const seconds = await page.locator("#v1 .quickSummary").last().boundingBox();
    await page.mouse.click(seconds.x + seconds.width / 2, seconds.y + seconds.height / 2);
    eq(await page.evaluate(() => document.activeElement.dataset.fieldKey), "seconds", "点击时长摘要中心直接编辑");
    await check("v1", false, 3);
    await title("v1");
    await check("v1", false, 3);
    await title("imageDone");
    await check("v1", true, 3);
    await check("imageDone", false, 2);
    const aspect = page.locator('#v1 > .row [data-field-key="aspect"]');
    await aspect.focus();
    await check("v1", false, 3);
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    eq(await page.evaluate(() => window.telaCanvas.getNode("v1").p.aspect), "9:16", "键盘修改画幅写回节点");
    await page.keyboard.press("Tab");
    eq(await page.evaluate(() => document.activeElement.dataset.fieldKey), "mp", "Tab 到下一项参数");
    await title("p1");
    await check("v1", true, 3);
    eq(await page.locator("#v1 .quickSummary").first().innerText(), "9:16", "编辑后摘要同步");
    await page.locator('#imageDone > .row [data-field-key="megapixels"]').selectOption("8mp");
    eq(await page.evaluate(() => window.telaCanvas.getNode("imageDone").p.megapixels), "8mp", "图片分辨率写回");
  }, { nodes: [
    baseNodes()[0],
    { ...baseNodes()[2], links: ["p1"] },
    { id: "imageDone", k: "image", x: 918, y: 82, links: ["p1"], p: { aspect: "16:9", megapixels: "4mp" },
      completed: true, path: "still.png", url: TINY },
    { id: "blank", k: "image", x: 1380, y: 82, links: [], p: { aspect: "16:9", megapixels: "4mp" } },
  ] });

  await caseRun("点击参数标签可展开下拉并修改设置", async page => {
    for (const [id, key, index, next] of [["blankV", "aspect", 0, "9:16"], ["blankI", "megapixels", 1, "8mp"]]) {
      const field = page.locator(`#${id} > .row [data-field-key="${key}"]`);
      await page.locator(`#${id} > .row label`).nth(index).click();
      eq(await field.evaluate(el => el.matches(":open")), true, `${key} 标签点击展开下拉`);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      eq(await page.evaluate(([node, prop]) => window.telaCanvas.getNode(node).p[prop], [id, key]), next, `${key} 选择写回节点`);
    }
  }, { nodes: [
    { id: "blankV", k: "video", x: 452, y: 82, links: [], p: { aspect: "16:9", mp: "0.5", seconds: 5 }, note: "", msg: "" },
    { id: "blankI", k: "image", x: 918, y: 82, links: [], p: { aspect: "16:9", megapixels: "4mp" }, note: "", msg: "" },
  ] });

  await caseRun("属性栏临时适配小画布，收起还原，手动变焦优先", async page => {
    const view = () => page.evaluate(() => {
      const { x, y, z } = window.telaCanvas.getBoard();
      return [x, y, z];
    });
    const initial = await view();
    const details = page.locator("#v1 [data-action=details]");
    await details.click();
    const bounds = await page.evaluate(() => {
      const left = document.querySelector("#p1").getBoundingClientRect().left;
      const end = document.querySelector("#v1").getBoundingClientRect().right;
      const edge = document.querySelector("aside").getBoundingClientRect().left;
      return [left, edge - end];
    });
    ok(bounds.every(n => n >= 16), "两侧都留出可见间距 " + bounds);
    ok((await view())[2] < initial[2], "只略微缩小即可容纳全部输入");
    await page.keyboard.press("Escape");
    eq(JSON.stringify(await view()), JSON.stringify(initial), "自动平移和缩放可还原");
    await details.click();
    await page.locator('[data-action="actual-size"]').click();
    await page.locator("aside [data-action=close-panel]").click();
    eq((await view())[2], 1, "手动恢复原始大小后不再自动重置");
    await page.route(base + "/lib/roots", route => route.fulfill({ json: [] }));
    await page.locator("header [data-action=open-lib]").click();
    await page.locator("#vault").waitFor();
    await page.locator("#v1 .oneRef button").click();
    ok(await page.evaluate(() => {
      const card = document.querySelector("#f1").getBoundingClientRect();
      return card.left >= document.querySelector("#vault").getBoundingClientRect().right && card.right <= innerWidth;
    }), "定位参考素材时避开素材库");
  }, { width: 1366, height: 800, zoom: 1, nodes: baseNodes().slice(0, 3).map(n =>
    n.id === "v1" ? { ...n, x: 540, width: 560 } : n) });

  await caseRun("工作流预览失败或迟到时保留当前参数", async page => {
    await page.locator("#v1 [data-action=details]").click();
    await page.locator("aside .nodeTools > summary").click();
    const inspect = page.locator('aside [data-action="inspect"]');
    const path = "**/t/api/preview-cmd";
    await page.route(path, r => r.fulfill({ status: 502, json: { detail: "offline" } }));
    await inspect.click();
    await page.locator("#toast").filter({ hasText: "暂时无法查看工作流" }).waitFor({ timeout: 4000 });
    ok(await inspect.isEnabled(), "请求失败后仍可重试");
    const pending = new Promise(resolve => page.route(path, resolve, { times: 1 }));
    await inspect.click();
    const request = await pending;
    ok(await inspect.isDisabled(), "请求期间防止重复操作");
    await page.locator('#v1 [data-field-key="aspect"]').selectOption("9:16");
    await request.fulfill({ json: { ok: true } });
    await page.locator("#toast").filter({ hasText: "参数已改变" }).waitFor({ timeout: 4000 });
    eq(await page.locator("aside.editor").getAttribute("data-node"), "v1", "迟到结果不替换侧栏");
    eq(await page.locator('#v1 [data-field-key="aspect"]').inputValue(), "9:16", "保留新画幅");
  }, { nodes: baseNodes().slice(0, 3).map(n => n.id === "v1" ? { ...n, links: [] } : n) });

  await caseRun("节点按用途命名并带类型行", async (page) => {
    const titles = await page.$$eval("#cards article .titles", (list) =>
      list.map((x) => [x.querySelector("b").textContent.trim(), x.querySelector(".nodeType").textContent.trim()]),
    );
    // 卡片标题现在带官方工作流后缀（如「Tela 视频（文生 / 单图）」），按前缀匹配。
    const byName = Object.fromEntries(titles);
    const typeOf = (prefix) =>
      Object.entries(byName).find(([name]) => name.startsWith(prefix))?.[1] || "";
    ok(typeOf("提示词")?.includes("PROMPT"), "提示词类型行");
    ok(typeOf("参考素材")?.includes("REFERENCE"), "参考素材类型行");
    ok(typeOf("Tela 视频")?.includes("GENERATE"), "Tela 视频类型行");
    eq(await page.locator("#s1 .run, #m1 .run, #h1 .run").count(), 0, "旧引擎节点只读");
    eq(await page.locator("#s1, #m1, #h1").count(), 3, "旧节点仍可定位");
  });

  await caseRun("选中节点只有一个亮蓝主操作", async (page) => {
    await page.locator("#v1 .title").click({ position: { x: 55, y: 10 } });
    const v = await page.evaluate(() => {
      const runs = [...document.querySelectorAll("#cards article .run")];
      return {
        current: document.querySelectorAll("#cards article.current").length,
        filled: runs.filter((b) => getComputedStyle(b).backgroundColor === "rgb(10, 132, 255)").length,
        others: runs.filter((b) => b.closest("article.current") === null).map((b) => getComputedStyle(b).backgroundColor),
      };
    });
    eq(v.current, 1, "单个当前节点");
    eq(v.filled, 1, "只有一个填充蓝色主按钮");
    eq(await page.locator("#cards .run svg").count(), 1, "只装载当前主按钮的图标");
    eq(await page.locator("#v1 .run svg").count(), 1, "图标跟随当前节点");
    ok(v.others.every((c) => c === "rgba(0, 0, 0, 0)"), "其余主按钮为描边");
  });

  await caseRun("无产物时不留大块空白", async (page) => {
    const h = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      delete n.url;
      delete n.path;
      window.telaCanvas.draw();
      return document.querySelector("#v1 .drop.empty")?.getBoundingClientRect().height || 0;
    });
    ok(h > 0, "显示空状态占位");
    ok(h < 90, `空状态高度受控 (${h})`);
  });

  await caseRun("禁用按钮显示原因", async (page) => {
    const v = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      n.busy = true;
      window.telaCanvas.draw();
      const b = document.querySelector("#v1 .run");
      return { disabled: b.disabled, text: b.textContent.trim(), title: b.title };
    });
    eq(v.disabled, true, "忙碌时禁用");
    ok(v.text.includes("正在检查"), "禁用文案说明状态");
    ok(v.title.includes("不能重复提交"), "禁用原因在 title");
  });

  await caseRun("长中文提示词与窄节点不撑破画布", async (page) => {
    await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      n.width = 268;
      window.telaCanvas.draw();
    });
    const v = await page.evaluate(() => {
      const card = document.querySelector("#cards article.video").getBoundingClientRect();
      const area = document.querySelector("#p1 textarea");
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        card: card.width,
        textOverflow: area.scrollWidth - area.clientWidth,
        promptHeight: area.scrollHeight,
      };
    });
    eq(v.overflow, 0, "画布无横向滚动");
    ok(v.card <= 372, `窄节点宽度保持 (${v.card})`);
    ok(v.textOverflow <= 1, "提示词不横向溢出");
    ok(v.promptHeight > 80, "长提示词换行显示");
  });

  await caseRun("85% 缩放端口与连线端点对齐", async (page) => {
    await page.evaluate(() => {
      const b = window.telaCanvas.getBoard();
      b.z = 0.85;
      window.telaCanvas.draw();
    });
    await page.waitForTimeout(250);
    const v = await page.evaluate(() => {
      const line = document.querySelector("#lines .wireBase");
      const d = line.getAttribute("d");
      const m = d.match(/^M([-\d.]+) ([-\d.]+)/);
      const src = document.querySelector("#p1").getBoundingClientRect();
      const b = window.telaCanvas.getBoard();
      const port = document.querySelector("#p1 .port.out").getBoundingClientRect();
      const view = document.querySelector("#view").getBoundingClientRect();
      return {
        startX: Number(m[1]) * b.z + b.x + view.left,
        startY: Number(m[2]) * b.z + b.y + view.top,
        portX: port.left + port.width / 2,
        portY: port.top + port.height / 2,
        portW: port.width,
        srcRight: src.right,
      };
    });
    close(v.startX, v.portX, 2.5, "连线起点 x 对齐端口");
    close(v.startY, v.portY, 2.5, "连线起点 y 对齐端口");
    ok(v.portW >= 8.5, `85% 下端口仍可辨认 (${v.portW})`);
    close(v.portX, v.srcRight, 1.5, "端口贴在卡片右缘");
  });

  await caseRun("点击按钮不会带动节点", async (page) => {
    const before = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      return [n.x, n.y];
    });
    await page.locator("#v1 .title button").click();
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => {
      const n = window.telaCanvas.getNode("v1");
      return { xy: [n.x, n.y], panel: !document.querySelector("aside").hidden };
    });
    eq(after.xy[0], before[0], "x 不变");
    eq(after.xy[1], before[1], "y 不变");
    eq(after.panel, true, "细节面板打开");
  });

  await caseRun("拖动节点后撤销回原位", async (page) => {
    const band = await page.locator("#v1 .dragBand").boundingBox();
    const before = await page.evaluate(() => window.telaCanvas.getNode("v1").x);
    await page.mouse.move(band.x + band.width / 2, band.y + band.height / 2);
    await page.mouse.down();
    await page.mouse.move(band.x + band.width / 2 + 90, band.y + band.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const moved = await page.evaluate(() => window.telaCanvas.getNode("v1").x);
    ok(moved > before + 40, `拖动改变位置 (${before} → ${moved})`);
    await page.locator('nav [data-action="undo"]').click();
    await page.waitForTimeout(250);
    const restored = await page.evaluate(() => window.telaCanvas.getNode("v1").x);
    close(restored, before, 0.6, "撤销回到原位");
  });

  await caseRun("端口拖线建立连接", async (page) => {
    const id = await page.evaluate(() => {
      const n = window.telaCanvas.createNode("text", 120, 690, []);
      window.telaCanvas.getBoard().nodes.push(n);
      window.telaCanvas.draw();
      return n.id;
    });
    await page.waitForTimeout(250);
    const port = await page.locator(`[id="${id}"] .port.out`).boundingBox();
    const target = await page.locator("#v1").boundingBox();
    await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const linked = await page.evaluate((id) => window.telaCanvas.getNode("v1").links.includes(id), id);
    eq(linked, true, "新节点连到视频节点");
  });

  await caseRun("新旧画布均可接入创作台素材", async (page) => {
    await page.evaluate(() => {
      window.telaCanvas.getBoard().storyStrict = true;
    });
    const drag = async () => {
      const port = await page.locator("#f1 .port.out").boundingBox();
      const target = await page.locator("#story").boundingBox();
      await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, target.y + 60, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(250);
    };
    await drag();
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").links.length), 1, "已接入素材");
    ok(await page.locator("#story .deskPort.in.is-linked").isVisible(), "显示端口状态");
    await drag();
    await page.evaluate(() => {
      window.telaCanvas.getBoard().storyStrict = false;
      window.telaCanvas.draw();
    });
    await drag();
    eq(
      await page.evaluate(() => window.telaCanvas.getNode("story").links.includes("f1")),
      true,
      "旧画布仍允许素材连线",
    );
  }, {
    nodes: [
      { id: "story", k: "story", x: 40, y: 96, links: [], p: {}, md: "", assets: [] },
      { id: "f1", k: "file", x: 1000, y: 96, links: [], p: {}, path: "ref.png", url: TINY },
    ],
  });

  await caseRun("切换与新建画布", async (page) => {
    await page.locator("#boards").click();
    await page.locator('[data-action="create-board"][data-arg="video"]').click();
    await page.waitForTimeout(250);
    const created = await page.locator("#boards").textContent();
    ok(created.includes("Tela 视频"), `新画布标题 (${created.trim()})`);
    await page.locator("#boards").click();
    await page.locator('[data-action="change-board"][data-arg="0"]').click();
    await page.waitForTimeout(250);
    const back = await page.locator("#boards").textContent();
    ok(back.includes("咖啡馆"), "切回原画布");
  });

  await caseRun("参数编辑写回节点", async (page) => {
    const input = page.locator('#v1 input[data-field-key="seconds"]');
    await input.fill("8");
    await input.blur();
    await page.waitForTimeout(250);
    const seconds = await page.evaluate(() => window.telaCanvas.getNode("v1").p.seconds);
    eq(Number(seconds), 8, "时长写回");
  });

  await caseRun("键盘焦点可见", async (page) => {
    await page.keyboard.press("Tab");
    const v = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      return { tag: el.tagName, outline: cs.outlineStyle, width: cs.outlineWidth };
    });
    ok(v.outline === "solid", `焦点描边可见 (${v.tag} ${v.outline})`);
    ok(parseFloat(v.width) >= 1.5, "描边宽度足够");
  });

  await caseRun("旧皮肤与明暗切换保持可用", async (page) => {
    const v = await page.evaluate(async () => {
      window.telaCanvas.applyPalette("press");
      window.telaCanvas.setTheme("light");
      await new Promise((r) => setTimeout(r, 120));
      const card = getComputedStyle(document.querySelector("#cards article.video"));
      const run = document.querySelector("#v1 .run");
      window.telaCanvas.setTheme("dark");
      return {
        palette: document.documentElement.dataset.palette,
        theme: document.documentElement.dataset.theme,
        card: card.backgroundColor,
        runText: run.textContent.trim(),
        stored: localStorage.canvasPalette,
      };
    });
    eq(v.palette, "press", "皮肤切换生效");
    eq(v.theme, "dark", "明暗切换生效");
    eq(v.stored, "press", "皮肤写入本地设置");
    ok(v.card !== "rgba(0, 0, 0, 0)", "卡片仍有底色");
    ok(v.runText.length > 0, "主按钮仍有文案");
  });

  await caseRun("工具栏换边后按钮仍在视口内", async (page) => {
    await page.locator("#dock").click();
    await page.locator('#positions [data-side="right"]').click();
    await page.waitForTimeout(250);
    const v = await page.evaluate(() => {
      const nav = document.querySelector("nav");
      const box = nav.getBoundingClientRect();
      // 多选才出现的按钮此刻是隐藏的，不计入可见按钮宽度。
      const shown = [...nav.querySelectorAll(":scope > button")].filter((b) => !b.hidden);
      const labels = shown.map((b) => b.getBoundingClientRect().width);
      return {
        side: nav.dataset.side,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        minW: Math.min(...labels),
        count: shown.length,
      };
    });
    eq(v.side, "right", "切到右侧");
    ok(v.right <= 1920, "工具栏不出视口");
    ok(v.top >= 0 && v.bottom <= 1080, "工具栏纵向在视口内");
    ok(v.minW >= 20, "每个按钮仍可点击");
    ok(v.count >= 7, `添加/导入/撤销/生成结果都在 (${v.count})`);
  });

  await caseRun("1366×768 下工具栏与缩放条不出界", async (page) => {
    const v = await page.evaluate(() => {
      const nav = document.querySelector("nav").getBoundingClientRect();
      const foot = document.querySelector("footer").getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        nav: [nav.left, nav.right, nav.top, nav.bottom],
        foot: [foot.left, foot.right, foot.top, foot.bottom],
      };
    });
    eq(v.overflow, 0, "无横向滚动");
    ok(v.nav[0] >= 0 && v.nav[1] <= 1366 && v.nav[3] <= 768, "工具栏在视口内");
    ok(v.foot[0] >= 0 && v.foot[1] <= 1366 && v.foot[3] <= 768, "缩放条在视口内");
  }, { width: 1366, height: 768 });

  await caseRun("框选多节点时不再有填充蓝主按钮", async (page) => {
    await page.keyboard.down("Control");
    await page.mouse.move(10, 90);
    await page.mouse.down();
    await page.mouse.move(420, 420, { steps: 8 });
    await page.mouse.move(1010, 660, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up("Control");
    await page.waitForTimeout(300);
    const v = await page.evaluate(() => {
      const filled = [...document.querySelectorAll("#cards .run")].filter(
        (b) => getComputedStyle(b).backgroundColor === "rgb(10, 132, 255)",
      ).length;
      return {
        focus: document.querySelectorAll("#cards article.focus").length,
        current: document.querySelectorAll("#cards article.current").length,
        filled,
        selectedText: document.querySelector("#selectionInfo").textContent,
      };
    });
    ok(v.focus >= 2, `框选到多个节点 (${v.focus})`);
    eq(v.current, 0, "多选时没有单一当前节点");
    eq(v.filled, 0, "多选时没有填充蓝主按钮");
    ok(v.selectedText.includes("已选"), "多选提示可见");
  });

  const batchNodes = () => [
    { id: "story", k: "story", x: 40, y: 100, links: [], p: {}, shots: ["shot"], shotGate: true, cutGate: true },
    { id: "shot", k: "text", x: 600, y: 100, links: ["story"], text: PROMPT, shot: "镜头 1", video: "v1", p: {} },
    { id: "v1", k: "video", x: 1020, y: 100, links: ["shot"], p: { aspect: "16:9", mp: "0.5", seconds: 5 } },
  ];
  for (const stop of ["结束托管", "切换画布"]) {
    const nodes = batchNodes();
    Object.assign(nodes[2], { completed: true, path: "previous.mp4" });
    await caseRun(`预检中${stop}，迟到的预检不触发生成`, async (page) => {
      let posts = 0;
      const hold = Promise.withResolvers();
      await page.route("**/t/api/preview-cmd", async (route) => {
        await hold.promise;
        await route.continue();
      });
      page.on("request", (request) => {
        if (request.url().endsWith("/t/api/generate/video")) posts++;
      });
      try {
        const pending = page.waitForRequest("**/t/api/preview-cmd");
        await page.evaluate(() => {
          const app = window.telaCanvas;
          app.setDirectorPorts({ confirm: () => true });
          window.batchRun = app.work("story", "auto");
        });
        await pending;
        eq(await page.evaluate(() => window.telaCanvas.getNode("v1").busy), true, "正预检托管镜头");
        if (stop === "结束托管") {
          await page.locator('#batchStatus [data-work="end"]').click();
        } else {
          await page.locator("#boards").click();
          await page.locator('[data-action="create-board"][data-arg="video"]').click();
          await page.locator("#boards").click();
          await page.locator('[data-action="change-board"][data-arg="0"]').click();
        }
      } finally {
        hold.resolve();
      }
      await page.evaluate(() => window.batchRun);
      eq(posts, 0, "预检返回后未提交");
      const [story, , video] = await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[0].nodes);
      eq(story.batch?.phase, stop === "结束托管" ? undefined : "video", "保留正确的中断状态");
      eq(video.job, undefined, "没有后台任务");
      eq(video.submissionId, undefined, "没有待核对的回执");
      eq(video.managed, undefined, "清除托管标记");
      eq(video.completed, true, "保留上次成片的完成状态");
      eq(video.path, "previous.mp4", "保留上次成片");
    }, { nodes });
  }

  await caseRun("新镜头预检失败，不能把上次成片当作新结果", async (page) => {
    await page.route("**/t/api/preview-cmd", (route) => route.fulfill({
      json: {
        vram_plan: { level: "ok", summary: "显存正常", vram_budget_gb: 0 },
        readiness: { ready: false, reasons: ["缺少模型"] },
      },
    }));
    const state = await page.evaluate(async () => {
      const app = window.telaCanvas;
      app.setDirectorPorts({ confirm: () => true });
      Object.assign(app.getNode("v1"), { completed: true, path: "previous.mp4" });
      await app.work("story", "auto");
      return { story: app.getNode("story"), video: app.getNode("v1") };
    });
    eq(state.story.batch.phase, "video", "仍停在视频生成阶段");
    eq(state.story.batch.index, 0, "没有跳过该镜头");
    ok(state.story.note.includes("缺少模型"), "提示预检失败原因");
    eq(state.video.completed, true, "保留上次成片的完成状态");
    eq(state.video.path, "previous.mp4", "上次成片可用");
  }, { nodes: batchNodes() });

  await caseRun("托管审核时刷新，批准只继续剪辑与导出", async (page) => {
    const setup = () => page.evaluate(() => {
      const app = window.telaCanvas;
      app.setDirectorPorts({
        confirm: () => true,
        runNode: async (id) => {
          sessionStorage.batchRuns = Number(sessionStorage.batchRuns || 0) + 1;
          Object.assign(app.getNode(id), { completed: true, path: "mock.mp4" });
        },
        renderCut: async (cut) => {
          sessionStorage.exports = Number(sessionStorage.exports || 0) + 1;
          cut.path = "final.mp4";
        },
      });
    });
    await setup();
    await page.evaluate(() => window.telaCanvas.work("story", "auto"));
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").batch.phase), "next", "等待审片");
    await page.reload();
    await page.waitForFunction(() => window.telaCanvas?.getNode("story")?.batch?.phase === "next");
    await setup();
    const approve = page.locator('#batchStatus [data-work="continue"]');
    await approve.click({ timeout: 5000 });
    await page.waitForFunction(() => window.telaCanvas.getNode("story").batch.phase === "export");
    eq(await page.evaluate(() => sessionStorage.exports), undefined, "等待导出批准");
    await approve.click({ timeout: 5000 });
    await page.waitForFunction(() => !window.telaCanvas.getNode("story").batch);
    eq(await page.evaluate(() => sessionStorage.batchRuns), "1", "只生成一次");
    eq(await page.evaluate(() => sessionStorage.exports), "1", "只导出一次");
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").note), "成片已导出 · final.mp4", "完成导出");
  }, { nodes: batchNodes() });

  await caseRun("视频节点可手动抽尾帧为素材，不自动改连线", async (page) => {
    const calls = [];
    const framePath = "outputs/frames/frame_manual_tail.png";
    await page.route("**/prod/frame", async (route) => {
      calls.push(route.request().postDataJSON());
      await route.fulfill({ json: { path: framePath, url: TINY } });
    });
    const button = page.locator('#cards [data-action="tail-frame"][data-node="v1"]');
    eq(await button.count(), 1, "只有带成片的视频节点显示抽帧按钮");
    eq(await page.locator('#cards .fileNode [data-action="tail-frame"]').count(), 0, "参考素材节点没有抽帧按钮");
    const first = page.waitForResponse("**/prod/frame");
    await button.click();
    await first;
    await page.waitForFunction(
      (path) => window.telaCanvas.getBoard().nodes.some((n) => n.k === "file" && n.path === path),
      framePath,
    );
    eq(calls.length, 1, "发出一次抽帧请求");
    eq(calls[0].path, "out.mp4", "用来源视频的路径");
    eq(calls[0].at, 0.98, "默认取 98% 处");
    const after = await page.evaluate((path) => {
      const board = window.telaCanvas.getBoard();
      const files = board.nodes.filter((n) => n.k === "file" && n.path === path);
      return {
        count: files.length,
        msg: files[0]?.msg,
        links: [...(files[0]?.links || [])],
        videoLinks: [...board.nodes.find((n) => n.id === "v1").links],
      };
    }, framePath);
    eq(after.count, 1, "生成一个参考素材节点");
    eq(after.msg, "尾帧素材 · 98%", "节点保留来源说明");
    eq(after.links.length, 0, "不自动连线");
    eq(JSON.stringify(after.videoLinks), JSON.stringify(["p1", "f1"]), "不改来源视频连线");
    const second = page.waitForResponse("**/prod/frame");
    await page.evaluate(() => document.querySelector('#cards [data-action="tail-frame"][data-node="v1"]').click());
    await second;
    await page.waitForTimeout(100);
    const count = await page.evaluate(
      (path) => window.telaCanvas.getBoard().nodes.filter((n) => n.k === "file" && n.path === path).length,
      framePath,
    );
    eq(count, 1, "同一帧再次点击复用素材");
    eq(calls.length, 2, "再次抽帧仍请求同一帧");
  });

  await caseRun("抽尾帧失败时保留原画布并提示", async (page) => {
    await page.route("**/prod/frame", (route) => route.fulfill({
      status: 400,
      json: { detail: "抽帧失败，未生成图片" },
    }));
    const before = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    const response = page.waitForResponse("**/prod/frame");
    await page.locator('#cards [data-action="tail-frame"][data-node="v1"]').click();
    await response;
    await page.waitForFunction(() => document.querySelector("#toast")?.textContent.includes("抽帧失败"));
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), before, "失败不新增节点");
    eq(
      await page.evaluate(() => JSON.stringify(window.telaCanvas.getNode("v1").links)),
      JSON.stringify(["p1", "f1"]),
      "失败不改原视频连线",
    );
  });

  const imageTargetNodes = [
    { id: "p1", k: "text", x: 40, y: 96, links: [], p: {}, note: "", text: "old prompt", width: 342 },
    {
      id: "img1", k: "image", x: 452, y: 82, links: ["p1"],
      p: { aspect: "16:9", megapixels: "4mp" }, note: "", url: TINY, path: "out.png",
      msg: "已完成", completed: true,
    },
  ];

  await caseRun("图片目标也可使用六段结构入口，模板仍可用", async (page) => {
    const buttons = await page.locator("#cards article.promptNode .writeButtons button").allInnerTexts();
    eq(JSON.stringify(buttons.map((text) => text.trim())), JSON.stringify(["模板", "AI 扩写", "六段结构"]), "提示词节点保留模板、AI 扩写和六段结构入口");
    const sixPart = page.locator('[data-action="write-prompt"][data-node="p1"][data-method="structure"]');
    eq(await sixPart.isEnabled(), true, "图片目标可使用六段结构");
    await sixPart.click();
    await page.locator("#writer[open]").waitFor();
    ok((await page.locator("#draft").inputValue()).startsWith("subject_definitions:"), "图片目标也能生成六段草稿");
    await page.locator('#writer [data-action="close-dialog"]').click();
    await page.waitForFunction(() => !document.querySelector("#writer")?.open);
    await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
    await page.locator("#promptTemplates[open]").waitFor();
    const values = await page.locator("#templatePick option").evaluateAll(
      (options) => options.map((option) => option.value),
    );
    ok(values.length >= 8, "显示内置图片模板");
    ok(values.includes("image.character.turnaround"), "包含角色三视图");
    ok(!values.includes("video.reference.six-sections"), "图片目标不含视频六段模板");
    await page.locator("#templatePick").selectOption("image.character.turnaround");
    await page.locator("#templateReplace").click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates").open);
    let text = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(text.includes("character turnaround sheet"), "模板已替换正文");
    await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
    await page.locator("#promptTemplates[open]").waitFor();
    await page.locator("#templatePick").selectOption("image.style.pixel");
    await page.locator("#templateAppend").click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates").open);
    const appended = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(appended.startsWith(text) && appended.includes("pixel-art scene"), "追加模板保留原文");
  }, { nodes: imageTargetNodes });

  await caseRun("视频多参考目标可生成六段结构并写回节点", async (page) => {
    const sixPart = page.locator('[data-action="write-prompt"][data-node="p1"][data-method="structure"]');
    eq(await sixPart.isEnabled(), true, "视频多参考目标启用六段结构");
    await sixPart.click();
    await page.locator("#writer[open]").waitFor();
    const draft = await page.locator("#draft").inputValue();
    ok(draft.startsWith("subject_definitions:") && draft.includes("<Subject 1>"), "生成六段草稿");
    await page.locator("#applyDraft").click();
    await page.waitForFunction(
      () => document.querySelector("#applyDraft")?.textContent === "已应用"
        && window.telaCanvas.getNode("p1").text.startsWith("subject_definitions:"),
    );
    await page.locator('#writer [data-action="close-dialog"]').click();
    await page.waitForFunction(() => !document.querySelector("#writer")?.open);
    const text = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(text.startsWith("subject_definitions:") && text.includes("<Subject 1>"), "六段草稿已写回节点");
  }, {
    nodes: baseNodes().map((node) =>
      node.id === "p1" ? { ...node, text: "雨夜，咖啡馆暖光下，她坐在窗边缓缓抬头。" } : node),
  });

  await caseRun("视频多参考目标可以使用六段结构模板", async (page) => {
    await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
    await page.locator("#promptTemplates[open]").waitFor();
    const values = await page.locator("#templatePick option").evaluateAll(
      (options) => options.map((option) => option.value),
    );
    ok(values.includes("video.reference.six-sections"), "视频多参考目标包含六段模板");
    ok(!values.includes("image.character.turnaround"), "视频目标不显示图片模板");
    await page.locator("#templatePick").selectOption("video.reference.six-sections");
    const preview = await page.locator("#templatePreview").inputValue();
    ok(preview.startsWith("subject_definitions:") && preview.includes("<Subject 1>"), "生成六段骨架");
    await page.locator("#templateReplace").click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates").open);
    const text = await page.evaluate(() => window.telaCanvas.getNode("p1").text);
    ok(text.startsWith("subject_definitions:") && text.includes("<Subject 1>"), "六段骨架已填入节点");
  });

  await caseRun("提示词模板可新增、搜索、修改、删除并重新载入", async (page) => {
    let saved = null;
    const saves = [];
    await page.route("**/prompt-templates", async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { templates: saved } });
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        saves.push(body);
        saved = body.templates;
        return route.fulfill({ json: { templates: saved } });
      }
      return route.fulfill({ status: 405, json: { detail: "method not allowed" } });
    });

    const open = async () => {
      await page.locator('[data-action="prompt-template"][data-node="p1"]').click();
      await page.locator("#promptTemplates[open]").waitFor();
      await page.waitForFunction(() => !document.querySelector("#templateNew")?.disabled);
    };
    await open();
    eq(await page.locator("#templateNew").isEnabled(), true, "模板库读取完成后可新建");

    await page.locator("#templateNew").click();
    await page.locator("#templateEdit[open]").waitFor();
    await page.locator("#templateEditName").fill("我的水彩模板");
    await page.locator("#templateEditCategory").fill("我的分类");
    await page.locator("#templateEditTarget").selectOption("image");
    await page.locator("#templateEditDescription").fill("用于测试的原创模板");
    await page.locator("#templateEditText").fill("zebra-moon-937 watercolor landscape with a quiet fox.");
    await page.locator("#templateEditSave").click();
    await page.waitForFunction(() => !document.querySelector("#templateEdit")?.open);
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value.startsWith("custom."));
    eq(saves.length, 1, "新建模板保存一次");
    const created = saves[0].templates.find((template) => template.name === "我的水彩模板");
    ok(created && created.id.startsWith("custom."), "自定义模板获得独立 ID");
    eq(created.target, "image", "新建模板保存适用范围");
    eq(created.builtin, false, "新建模板标记为自定义");
    eq(created.category, "我的分类", "新建模板保存分类");
    eq(created.description, "用于测试的原创模板", "新建模板保存说明");
    eq(created.text, "zebra-moon-937 watercolor landscape with a quiet fox.", "新建模板保存正文");

    await page.locator("#templateSearch").fill("zebra-moon-937");
    await page.waitForFunction(() => document.querySelectorAll("#templatePick option").length === 1);
    eq(await page.locator("#templatePick").inputValue(), created.id, "可按正文关键词查到新模板");
    await page.locator("#templateEditAction").click();
    await page.locator("#templateEdit[open]").waitFor();
    eq(await page.locator("#templateEditName").inputValue(), "我的水彩模板", "编辑模板时带出原内容");
    await page.locator("#templateEditName").fill("我的水彩模板（已修改）");
    await page.locator("#templateEditDescription").fill("修改后的说明");
    await page.locator("#templateEditText").fill("zebra-moon-937 updated watercolor landscape.");
    await page.locator("#templateEditSave").click();
    await page.waitForFunction(() => !document.querySelector("#templateEdit")?.open);
    await page.waitForFunction(() => document.querySelector("#templatePick option:checked")?.textContent.includes("已修改"));
    eq(saves.length, 2, "修改模板保存一次");
    const edited = saves[1].templates.find((template) => template.id === created.id);
    eq(edited.name, "我的水彩模板（已修改）", "修改后的名称已保存");
    eq(edited.description, "修改后的说明", "修改后的说明已保存");
    eq(edited.text, "zebra-moon-937 updated watercolor landscape.", "修改后的正文已保存");
    eq(saves[1].templates.length, saves[0].templates.length, "修改不会改变模板数量");

    await page.locator('#promptTemplates [data-action="close-dialog"]').click();
    await page.waitForFunction(() => !document.querySelector("#promptTemplates")?.open);
    await open();
    await page.locator("#templateSearch").fill("zebra-moon-937");
    await page.waitForFunction(() => document.querySelectorAll("#templatePick option").length === 1);
    eq(await page.locator("#templatePick option").innerText(), "我的水彩模板（已修改）", "重新打开后读取已保存模板");
    eq(await page.locator("#templatePreview").inputValue(), "zebra-moon-937 updated watercolor landscape.", "重新载入时正文一致");

    await page.locator("#templateSearch").fill("完全不可能匹配的词-xyz");
    await page.waitForFunction(() => document.querySelector("#templatePick option")?.textContent.includes("没有匹配"));
    eq(await page.locator("#templatePick").isDisabled(), true, "无匹配时模板下拉禁用");
    await page.locator("#templateScope").selectOption("all");
    await page.locator("#templateSearch").fill("六段结构");
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value === "video.reference.six-sections");
    eq(await page.locator("#templateReplace").isDisabled(), true, "全部模板范围中不适用模板只读");
    await page.locator("#templateScope").selectOption("target");
    await page.locator("#templateSearch").fill("zebra-moon-937");
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value.startsWith("custom."));

    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#templateDelete").click();
    await page.waitForFunction(() => document.querySelector("#templatePick")?.value === "");
    eq(saves.length, 3, "删除模板保存一次");
    eq(saves[2].templates.some((template) => template.id === created.id), false, "删除后模板不再进入模板库");
    ok(saves[2].templates.some((template) => template.id === "image.character.turnaround"), "删除不会影响内置模板");
  }, { nodes: imageTargetNodes });

  await caseRun("图片目标的 AI 扩写仍使用 image 模式", async (page) => {
    let call;
    await page.route("**/tools/config", (route) => route.fulfill({
      json: { base: "http://127.0.0.1:11434/v1", model: "test-model", hasKey: false },
    }));
    await page.route("**/tools/write", async (route) => {
      call = route.request().postDataJSON();
      await route.fulfill({ json: { prompt: "A single studio portrait." } });
    });
    await page.locator('[data-action="write-prompt"][data-node="p1"][data-method="write"]').click();
    await page.locator("#writer[open]").waitFor();
    await page.locator("#aiGo").click();
    await page.waitForFunction(() => document.querySelector("#draft")?.value.includes("studio portrait"));
    eq(call.args.mode, "image", "图片目标使用 image 模式");
    eq(call.method, "polish", "无参考图片时使用 polish 接口");
    eq(await page.evaluate(() => window.telaCanvas.getNode("p1").text), "old prompt", "应用前不改原文");
  }, { nodes: imageTargetNodes });

  await caseRun("素材库接入可选添加网址或本地文件夹", async (page) => {
    const root = "D:\\Tela\\_testlib";
    const asset = {
      name: "hero.png", path: root + "\\hero.png", rel: "hero.png", kind: "image", url: TINY,
    };
    let links = [];
    const posts = [];
    const picks = [];
    await page.route(/\/lib\/roots(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        const data = route.request().postDataJSON();
        if (data?.pick) picks.push(data);
      }
      await route.fulfill({ json: [root] });
    });
    await page.route(/\/lib\/links$/, async (route) => {
      if (route.request().method() === "POST") {
        const data = route.request().postDataJSON();
        posts.push(data);
        if (typeof data.remove === "string") links = links.filter((url) => url !== data.remove);
        else if (typeof data.url === "string" && !links.includes(data.url)) links.push(data.url);
      }
      await route.fulfill({ json: links });
    });
    await page.route(/\/lib\/search\?/, (route) => route.fulfill({ json: { items: [{ ...asset }], total: 1 } }));
    await page.route(/\/vault\/tree\?/, (route) => route.fulfill({ json: [] }));
    await page.route(/\/vault\/browse\?/, (route) => route.fulfill({ json: { items: [{ ...asset }], total: 1 } }));
    await page.locator('header [data-action="open-lib"]').click();
    await page.locator("#vault:not([hidden])").waitFor();
    await page.locator("#assets .asset").first().waitFor();
    eq(await page.locator("#assets .asset > a.assetPreview").count(), 1, "素材预览链接保留");
    eq(await page.locator("#assets .asset .assetSource").count(), 0, "素材卡片不再显示来源网址");
    eq((await page.locator("#assets .asset").first().innerText()).includes("添加来源"), false, "素材卡片不再有添加来源入口");

    await page.locator('#vault > .title [data-action="lib-attach"]').click();
    await page.locator("#libAttach[open]").waitFor();
    eq(await page.locator('#libAttach [data-action="lib-pick"]').count(), 1, "接入菜单提供选择本地文件夹");
    eq(await page.locator("#libAttach #libLinkUrl").count(), 1, "接入菜单提供网址输入框");
    await page.locator("#libLinkUrl").fill("javascript:alert(1)");
    await page.locator("#libLinkAdd").click();
    await page.waitForFunction(() => document.querySelector("#libLinkState")?.textContent.includes("只支持"));
    eq(posts.length, 0, "危险协议不发送来源请求");

    await page.locator("#libLinkUrl").fill("https://example.com/hero");
    await page.locator("#libLinkAdd").click();
    await page.locator("#links .linkRoot a").waitFor();
    eq(posts.length, 1, "合法网址只提交一次");
    eq(posts[0].url, "https://example.com/hero", "来源网址已规范化");
    eq(posts[0].root, undefined, "网址来源不绑定单个素材");
    const sourceLink = page.locator("#links .linkRoot a");
    eq(await sourceLink.getAttribute("href"), "https://example.com/hero", "来源列表显示可点击网址");
    eq(await sourceLink.getAttribute("rel"), "noopener noreferrer", "外部链接安全属性");
    eq(await page.locator("#assets .asset .assetSource").count(), 0, "添加来源后素材卡片仍无来源入口");

    await page.locator('#vault > .title [data-action="lib-attach"]').click();
    await page.locator("#libAttach[open]").waitFor();
    await page.locator('#libAttach [data-action="lib-pick"]').click();
    await page.waitForFunction(() => !document.querySelector("#libAttach")?.open);
    await page.waitForFunction(() => document.querySelectorAll("#tree .root").length >= 1);
    eq(picks.length, 1, "本地文件夹选项触达目录选择器");
    eq(picks[0].pick, true, "选择本地文件夹走既有系统目录选择");

    page.once("dialog", (dialog) => dialog.accept());
    await page.locator('#links .linkRoot [data-action="detach-link"]').click();
    await page.waitForFunction(() => document.querySelectorAll("#links .linkRoot").length === 0);
    eq(posts.length, 2, "移除来源会发送请求");
    eq(posts[1].remove, "https://example.com/hero", "移除对应网址来源");
    eq(await page.locator("#assets .asset .assetSource").count(), 0, "来源移除后素材卡片不变");
  });


  const STORY_MD = `## 镜头 1
- 时长：5 秒
- 画幅：16:9
- 分辨率：0.5
- 模式：文生 / 单图
- 状态：待生成
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

雨夜车站，她回头看向镜头。

## 镜头 2
- 时长：4 秒
- 画幅：9:16
- 分辨率：0.5
- 模式：文生 / 单图
- 状态：待生成
- 键：S2

清晨天台，风把衣角吹起。`;

  await caseRun("分镜表格与 MD 原文双向同步", async (page) => {
    const table = page.locator("#story .shotTable");
    await table.waitFor({ timeout: 5000 });
    eq(await table.locator("thead th").count(), 9, "分镜表九列（含素材）");
    eq(await table.locator("tbody tr").count(), 2, "两镜各一行");
    const duration = table.locator('[data-prop="seconds"]').first();
    eq(await duration.inputValue(), "5", "读入镜头时长");
    await duration.fill("8");
    await duration.blur();
    await page.waitForTimeout(200);
    ok(
      await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("时长：8 秒")),
      "表格改动写回 MD",
    );
    await table.locator('[data-prop="aspect"]').first().selectOption("9:16");
    await page.waitForTimeout(200);
    ok(
      await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("画幅：9:16")),
      "画幅写回 MD",
    );

    const materials = table.locator('[data-change="shot-material"]').first();
    eq(await materials.inputValue(), "角色·林默｜必需｜参考｜1", "读入素材声明");
    await materials.fill("场景·S1|必需|参考|1");
    await materials.blur();
    await page.waitForTimeout(200);
    eq(await materials.inputValue(), "场景·S1｜必需｜参考｜1", "半角分隔符归一成全角");
    ok(
      await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("- 素材：场景·S1｜必需｜参考｜1")),
      "素材声明写回 MD",
    );

    const cards = page.locator("#story .assetCardTable");
    eq(await cards.locator("tbody tr").count(), 2, "素材卡两行");
    eq((await cards.locator("tbody tr code").first().innerText()).trim(), "char.林默", "键由类型与名称派生");
    const nameField = cards.locator('[data-field="name"]').first();
    await nameField.fill("阿默");
    await nameField.blur();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(() => window.telaCanvas.getNode("story").assets[0].key),
      "char.阿默",
      "改名重新派生键",
    );
    await page.locator("#story .shotMd > summary").click();
    await page.locator('#story textarea[data-prop="md"]').fill("## 镜头 1\n- 时长：6 秒\n- 键：S1\n\n只留一镜。");
    await page.waitForTimeout(200);
    eq(await table.locator("tbody tr").count(), 1, "改写 MD 后表格就地同步");
    eq(await table.locator('[data-prop="seconds"]').first().inputValue(), "6", "新时长进表格");
  }, {
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      md: STORY_MD,
      assets: [
        {
          key: "char.林默",
          role: "角色",
          name: "林默",
          aliases: ["阿默"],
          brief: "黑短发、深灰长风衣",
          views: ["正", "侧"],
          requirement: "必需",
          generate: { kind: "image", prompt: "灰底三视图" },
        },
        {
          key: "loc.s1",
          role: "场景",
          name: "S1 站台",
          aliases: ["站台"],
          brief: "顶灯冷白",
          views: ["全景"],
          requirement: "必需",
          generate: null,
        },
      ],
    }],
  });

  await caseRun("分镜节点一键生成视频节点，素材自动填充与缺失可见", async (page) => {
    await page.locator("#story .shotTable").waitFor({ timeout: 5000 });
    eq(await page.locator("#story .shotMiss").count(), 1, "分镜表标出缺失镜头");
    ok((await page.locator("#story .shotMiss").innerText()).includes("黄铜钥匙"), "缺失写到镜头行");
    const set = page.locator("#set");
    ok((await set.locator(".setMissing").innerText()).includes("黄铜钥匙"), "分镜卡列出缺失清单");
    await set.locator('[data-action="set-video-batch"]').click();
    await page.waitForFunction(
      () => window.telaCanvas.getBoard().nodes.filter((n) => n.sbFrom === "batch").length === 2,
    );
    const state = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      const v1 = nodes.find((n) => n.sbKey === "S1");
      const v2 = nodes.find((n) => n.sbKey === "S2");
      return {
        texts: nodes.filter((n) => n.k === "text").length,
        v1: {
          id: v1.id,
          shot: v1.shot,
          links: v1.links.length,
          seconds: v1.p.seconds,
          aspect: v1.p.aspect,
          mp: v1.p.mp,
          sub: v1.p.video_submode,
          refs: v1.materialRefs.length,
          missing: v1.materialMissing.length,
          title: document.getElementById(v1.id)?.querySelector(".title b")?.textContent,
        },
        v2: {
          id: v2.id,
          missing: v2.materialMissing.map((item) => item.name),
          line: document.getElementById(v2.id)?.querySelector(".materialLine")?.textContent.trim() || "",
        },
        setMissing: document.querySelector("#set .setMissing")?.textContent || "",
        manual: nodes.find((n) => n.id === "manual").sbKey,
      };
    });
    eq(state.texts, 0, "默认不建提示词节点");
    eq(state.v1.shot, "镜头 1", "节点记录镜号");
    eq(state.v1.title, "镜头 1", "标题带镜号");
    eq(state.v1.seconds, 6, "按时长创建");
    eq(state.v1.aspect, "9:16", "按画幅创建");
    eq(state.v1.mp, "0.98", "按分辨率创建");
    eq(state.v1.sub, "multiref", "按生成模式创建");
    eq(state.v1.links, 1, "自动填入参考素材");
    eq(state.v1.refs, 1, "记录素材快照");
    eq(state.v1.missing, 0, "命中素材不标缺失");
    ok(state.v2.missing.includes("黄铜钥匙"), "缺失素材记在视频节点");
    ok(state.v2.line.includes("缺 1"), "视频卡展示缺失清单");
    ok(state.setMissing.includes("黄铜钥匙"), "生成后分镜卡仍显示缺失");
    eq(state.manual, undefined, "手工节点不被标记");
    eq(await page.locator("#cards article.video").count(), 3, "两个分镜视频加一个手工视频");
    await set.locator('[data-action="set-video-batch"]').click();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(
        () => window.telaCanvas.getBoard().nodes.filter((n) => n.sbFrom === "batch").length,
      ),
      2,
      "重复执行只更新不重复建",
    );
  }, {
    nodes: [
      {
        id: "story",
        k: "story",
        x: 40,
        y: 96,
        links: [],
        p: {},
        md: `## 镜头 1
- 时长：6 秒
- 画幅：9:16
- 分辨率：0.98
- 模式：多参合拍
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

雨夜站台，林默回头。

## 镜头 2
- 时长：4 秒
- 画幅：16:9
- 分辨率：0.5
- 模式：首尾帧
- 素材：道具·黄铜钥匙｜必需｜参考｜1
- 键：S2

钥匙在掌心转动。`,
        assets: [
          { key: "char.林默", role: "角色", name: "林默", aliases: [], requirement: "必需", generate: null },
          { key: "prop.黄铜钥匙", role: "道具", name: "黄铜钥匙", aliases: [], requirement: "必需", generate: null },
        ],
      },
      {
        id: "set",
        k: "shotset",
        x: 1000,
        y: 96,
        links: [],
        p: {},
        owner: "story",
        createdBy: "storyboard",
        portCount: 3,
        ports: [],
      },
      { id: "ref-img", k: "file", x: 40, y: 760, links: [], p: {}, path: "ref.png", url: TINY, assetKey: "char.林默", assetName: "林默" },
      { id: "ref-model", k: "file", x: 380, y: 760, links: [], p: {}, path: "key.blend", assetKey: "prop.黄铜钥匙" },
      { id: "manual", k: "video", x: 1450, y: 760, links: [], p: { aspect: "16:9", mp: "0.5", seconds: 5 } },
    ],
  });

  await caseRun("素材缺口扩源与生成节点复用", async (page) => {
    await page.route("**/prod/temp", (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: "tmp-lin",
              kind: "image",
              state: "temp",
              name: "林默.png",
              media: { path: "S:/MieTela/outputs/林默.png", ext: ".png", digest: "abc" },
            },
          ],
          counts: {},
        },
      }),
    );
    await page.route("**/lib/roots", (route) => route.fulfill({ json: [] }));
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(
      () => document.querySelectorAll("#story .materialGaps li").length === 1,
      null,
      { timeout: 8000 },
    );
    const gapText = await page.locator("#story .materialGaps").innerText();
    ok(gapText.includes("黄铜钥匙"), "缺口汇总保留未命中素材");
    ok(!gapText.includes("林默"), "临时素材命中后不再列为缺口");
    ok(gapText.includes("镜头 2"), "缺口记录引用镜头");

    await page.locator('#set [data-action="set-video-batch"]').click();
    await page.waitForFunction(
      () => window.telaCanvas.getBoard().nodes.filter((n) => n.sbFrom === "batch").length === 2,
    );
    const linked = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      const v1 = nodes.find((n) => n.sbKey === "S1");
      const ref = nodes.find((n) => n.assetRef === "temp:tmp-lin");
      return {
        refs: v1.materialRefs.length,
        links: v1.links.length,
        hasRef: Boolean(ref),
        readOnly: ref?.readOnly,
        source: ref?.assetSource,
        path: ref?.path,
      };
    });
    eq(linked.refs, 1, "外部临时素材接入参考");
    eq(linked.hasRef, true, "建立只读引用节点");
    eq(linked.readOnly, true, "引用节点只读");
    eq(linked.source, "temp", "引用节点记录来源");
    eq(linked.path, "S:/MieTela/outputs/林默.png", "引用节点保留宿主路径");

    await page.locator('#story [data-action="material-gap-all"]').click();
    await page.waitForFunction(
      () => window.telaCanvas.getBoard().nodes.some((n) => n.materialKey),
    );
    const made = await page.evaluate(() => {
      const nodes = window.telaCanvas.getBoard().nodes;
      const gens = nodes.filter((n) => n.materialKey);
      const prompts = nodes.filter((n) => n.materialFor);
      return {
        gens: gens.map((n) => ({
          k: n.k,
          key: n.materialKey,
          assetKey: n.assetKey,
          prompt: n.p.prompt,
          msg: n.msg,
          job: n.job,
          createdBy: n.createdBy,
          linked: n.links.includes(prompts[0]?.id),
        })),
        prompts: prompts.map((n) => ({ k: n.k, text: n.text, shot: n.shot })),
      };
    });
    eq(made.gens.length, 1, "同一 assetKey 只搭一组节点");
    eq(made.gens[0].k, "image", "按素材卡生成列建图片节点");
    eq(made.gens[0].assetKey, "prop.黄铜钥匙");
    eq(made.gens[0].msg, "待运行", "状态停在待运行");
    eq(made.gens[0].job, undefined, "不自动入队");
    eq(made.gens[0].prompt, undefined, "提示词不再写进生成节点");
    eq(made.prompts.length, 1, "同时建一个提示词节点");
    eq(made.prompts[0].k, "text");
    ok(made.prompts[0].text.includes("铜钥匙特写"), "提示词来自素材卡");
    eq(made.gens[0].linked, true, "提示词节点自动接到生成节点");
    const gapAfter = await page.locator("#story .materialGaps").innerText();
    ok(gapAfter.includes("节点待运行"), "缺口行显示待运行");
    eq(
      await page.locator('#story .materialGaps [data-action="material-gap-gen"]').count(),
      0,
      "已搭台不再出现建节点按钮",
    );
    await page.locator('#story [data-action="material-gap-all"]').click();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(
        () => window.telaCanvas.getBoard().nodes.filter((n) => n.materialKey).length,
      ),
      1,
      "重复执行复用素材节点",
    );
    eq(
      await page.evaluate(
        () => window.telaCanvas.getBoard().nodes.filter((n) => n.materialFor).length,
      ),
      1,
      "提示词节点也不重复",
    );
  }, {
    nodes: [
      {
        id: "story",
        k: "story",
        x: 40,
        y: 96,
        links: [],
        p: {},
        md: `## 镜头 1
- 时长：5 秒
- 模式：多参合拍
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

林默走进雨里。

## 镜头 2
- 时长：5 秒
- 模式：多参合拍
- 素材：道具·黄铜钥匙｜必需｜参考｜1
- 键：S2

钥匙在掌心转动。`,
        assets: [
          { key: "char.林默", role: "角色", name: "林默", aliases: [], requirement: "必需", generate: null },
          {
            key: "prop.黄铜钥匙",
            role: "道具",
            name: "黄铜钥匙",
            aliases: [],
            requirement: "必需",
            generate: { kind: "image", prompt: "铜钥匙特写" },
          },
        ],
      },
      {
        id: "set",
        k: "shotset",
        x: 1800,
        y: 96,
        links: [],
        p: {},
        owner: "story",
        createdBy: "storyboard",
        portCount: 3,
        ports: [],
      },
    ],
  });

  await caseRun("建模缺口只提示负责人，不建任何节点", async (page) => {
    await page.locator("#story .materialGaps").waitFor({ timeout: 5000 });
    const gapText = await page.locator("#story .materialGaps").innerText();
    ok(gapText.includes("建模由建模负责人处理，暂不支持自动生成"), "建模缺口给出负责人提示");
    ok(gapText.includes("厨房"), "缺口保留素材名");
    eq(
      await page.locator('#story .materialGaps [data-action="material-gap-gen"]').count(),
      0,
      "建模缺口没有生成按钮",
    );
    await page.locator('#story [data-action="material-gap-all"]').click();
    await page.waitForTimeout(300);
    eq(
      await page.evaluate(() => window.telaCanvas.getBoard().nodes.length),
      1,
      "建模缺口不生成任何节点",
    );
    ok(
      (await page.locator("#toast").innerText()).includes("建模由建模负责人处理"),
      "全部建节点也跳过建模",
    );
  }, {
    nodes: [
      {
        id: "story",
        k: "story",
        x: 40,
        y: 96,
        links: [],
        p: {},
        md: `## 镜头 1
- 时长：5 秒
- 素材：模型·厨房｜必需｜模型预览｜1
- 键：S1

厨房全景。`,
        assets: [
          {
            key: "model.厨房",
            role: "模型",
            name: "厨房",
            aliases: [],
            requirement: "必需",
            generate: { kind: "model3d", prompt: "厨房白模" },
          },
        ],
      },
    ],
  });

  await caseRun("创作操作由用户发起，设置页不再提供托管开关", async (page) => {
    await page.locator("#story").waitFor({ timeout: 5000 });
    eq(await page.locator('#story [data-work="auto"]').count(), 0, "默认不显示托管入口");
    await page.locator('header [data-action="preferences"]').click();
    const toggle = page.locator('#preferences [data-change="toggle-managed"]');
    eq(await toggle.count(), 0, "不显示旧开关");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, md: "", assets: [] }],
  });

  await caseRun("空创作台只显示手册条、输入框、选择类型与手动创建", async (page) => {
    await page.locator("#cards .deskPanel").waitFor({ timeout: 5000 });
    eq(await page.locator("#cards .deskCard").count(), 0, "初始态没有任何卡片");
    eq(await page.locator("#overviewBtn").isVisible(), false, "空台不出现项目总览入口");
    eq(await page.locator("#cards .shotTable").count(), 0, "空态不显示分镜表");
    eq(await page.locator("#cards .materialGaps").count(), 0, "空态不显示素材缺口");
    ok((await page.locator("#cards .deskManualBar").innerText()).includes("操作手册"), "顶部有操作手册");
    await page.locator("#cards .deskManualBar").click();
    ok((await page.locator("#cards .deskManualPanel").innerText()).includes("建视频节点"), "手册说明逐镜制作");
    eq(await page.locator('#cards [data-input="desk-chat"]').count(), 1, "有唯一主输入框");
    // 空台入口收成一个「选择类型」菜单，五类素材仍完整可用。
    const chips = page.locator("#cards .deskMatChip");
    eq(await chips.count(), 1, "空台只保留一个素材入口");
    ok((await chips.innerText()).includes("选择类型"), "素材入口收成选择类型菜单");
    eq(await page.locator("#cards .deskMatChip:not(.deskMatMenu)").count(), 0, "空台不再平铺五类素材 chip");
    eq(await page.locator("#cards .deskManualCreate").count(), 1, "保留手动创建入口");
    await chips.click();
    const menu = page.locator("#deskMenu");
    await menu.waitFor({ state: "visible", timeout: 3000 });
    const menuItems = (await menu.locator("button").allInnerTexts()).map((text) => text.trim()).join("/");
    eq(menuItems, "图像/视频/音频/文本/3D", "选择类型菜单覆盖五类素材");
    await page.keyboard.press("Escape");
    eq(await page.locator('#cards [data-work="auto"]').count(), 0, "空态不出现托管入口");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskInput: "" }],
  });

  await caseRun("对话生成剧本卡，失败重试保留输入", async (page) => {
    const prompt = "雨夜站台，男人在列车进站前找回丢失的车票，30 秒。";
    await page.locator('#cards [data-input="desk-chat"]').fill(prompt);
    await page.locator('#cards [data-action="desk-send"]').click();
    await page.locator("#cards .deskError").waitFor({ timeout: 10000 });
    ok((await page.locator("#cards .deskError").innerText()).includes("重试"), "失败给出重试入口");
    eq(await page.locator('#cards [data-input="desk-chat"]').inputValue(), prompt, "失败后输入不丢");
    await page.locator("#cards .scriptCard").waitFor({ timeout: 5000 });
    ok((await page.locator("#cards .scriptBody").innerText()).includes("还没有正文"), "剧本卡先占位");
    await page.locator('#cards [data-action="desk-retry"]').click();
    await page.waitForFunction(
      () => document.querySelector("#cards .scriptBody")?.textContent.includes("林默"),
      undefined,
      { timeout: 10000 },
    );
    await page.waitForTimeout(300);
    eq(await page.locator("#cards .deskError").count(), 0, "重试成功后清掉错误");
    ok((await page.locator("#cards .scriptBody").innerText()).includes("雨夜站台"), "阅读显示剧本正文");
    eq(await page.locator('#cards [data-action="script-next"]').count(), 2, "给出两个快捷入口");
    eq(await page.locator('#cards .scriptCard[data-docked="node"]').count(), 1, "剧本卡放在台内");
    eq(await page.locator("#cards .deskCard").count(), 3, "生成后出现剧本/分镜/素材三张卡");
    eq(await page.locator('#cards [data-input="desk-chat"]').inputValue(), "", "成功后清空输入");
    const saved = await page.evaluate(() => {
      const n = window.telaCanvas.getBoard().nodes.find((x) => x.id === "story");
      return { script: n.script, busy: n.deskBusy, job: n.job, links: n.links.length };
    });
    ok(saved.script.includes("雨夜站台"), "正文写回 story.script");
    eq(saved.busy, false, "生成完成后解除忙碌");
    eq(saved.job, undefined, "不自动入队");
    eq(saved.links, 0, "空态没有额外连线");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskInput: "" }],
    setup: async (page, base) => {
      let calls = 0;
      await page.route(base + "/tools/config", (route) =>
        route.fulfill({ json: { base, model: "local-test", hasKey: false } }));
      await page.route(base + "/prod/ai", (route) => {
        calls += 1;
        return route.fulfill({
          json: calls === 1
            ? { text: "这次先不按分类返回。" }
            : { text: JSON.stringify({ script: "雨夜站台，林默在列车进站前找回丢失的车票。", inventory: "暂无", missing: "暂无" }) },
        });
      });
    },
  });

  await caseRun("剧本卡阅读/编辑/保存，放到画布后收回", async (page) => {
    await page.locator("#cards .scriptCard").waitFor({ timeout: 5000 });
    ok((await page.locator("#cards .scriptBody").innerText()).includes("第一版正文"), "阅读模式展示分块正文");
    eq(await page.locator("#cards .scriptCard textarea").count(), 0, "阅读模式没有编辑框");
    await page.locator('#cards [data-action="script-next"][data-arg="self"]').click();
    await page.locator("#cards .scriptDocEdit").waitFor({ timeout: 3000 });
    eq(await page.locator("#cards .scriptBlockEdit").count(), 1, "编辑按块列出");
    const editor = page.locator('#cards [data-input="script-block"][data-prop="content"]').first();
    eq(await editor.inputValue(), "第一版正文", "编辑先带入现有正文");
    await editor.fill("第二版正文\n第二段。");
    await page.locator('#cards [data-action="script-save"]').click();
    await page.waitForTimeout(250);
    const reading = await page.locator("#cards .scriptBody").innerText();
    ok(reading.includes("第二版正文") && reading.includes("第二段"), "保存后回到阅读");
    const saved = await page.evaluate(() => window.telaCanvas.getBoard().nodes.find((n) => n.id === "story").script);
    eq(saved, "第二版正文\n第二段。", "保存写回现有 story 数据");

  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true, script: "第一版正文" }],
  });

  await caseRun("分镜卡与素材卡保持台内简洁排版，拖到画布可再收回", async (page) => {
    await page.locator("#cards .deskStoryboard").waitFor({ timeout: 5000 });
    eq((await page.locator("#cards .deskShotTable th").allInnerTexts()).join("/"),
      "镜号/时长/画幅/提示词/素材/拆出/状态", "分镜表七列：一行一镜，含拆出本镜与状态");
    eq(await page.locator("#cards .deskStoryboard .shotMd").isVisible(), true, "MD 原文高级入口直接可见");
    eq(await page.locator("#cards .deskStoryboard .shotMd textarea").isVisible(), false, "MD 正文默认折叠");
    eq(await page.locator("#cards .deskStoryboard .shotPromptPreview").count(), 1, "提示词默认显示为可点开的预览");
    eq(await page.locator("#cards .deskStoryboard .shotPromptEditor").isVisible(), false, "完整提示词编辑器默认收起");
    eq(await page.locator('#cards .deskStoryboard [data-action="open-shot-md"]').isVisible(), true, "MD 原文有高级入口按钮");
    eq(await page.locator('#cards .deskStoryboard .deskCardFoot [data-action="desk-split"]').count(), 0, "批量生成不直接摆在逐镜动作旁");
    await page.locator('#cards .deskStoryboard [data-action="desk-more-actions"]').click();
    eq(await page.locator('#deskMenu [data-action="desk-split"]').innerText(), "批量：生成分镜集合", "旧批量功能仍可从更多中找到");
    await page.keyboard.press("Escape");
    eq(await page.locator("#cards .deskAssetCard .deskAssetRow").count(), 1, "素材卡按行列出素材");
    ok((await page.locator("#cards .deskBadge.warn").first().innerText()).includes("缺"), "分镜卡显示缺口徽标");

  }, {
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      deskSkeleton: true,
      deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考\n\n空站台全景。",
      assets: [{ key: "loc.站台", role: "场景", name: "站台", aliases: [], brief: "冷白顶灯", views: [], requirement: "必需" }],
    }],
  });

  const overviewPrompts = Array.from(
    { length: 14 },
    (_, i) =>
      `第${i + 1}镜：雨夜的站台被冷白色顶灯照亮，林默拖着旧皮箱沿湿石板路向前走，远处列车进站。`,
  );
  const overviewMd = overviewPrompts
    .map((prompt, i) => {
      const number = i + 1;
      const status = ["draft", "done", "draft", "rework"][i % 4];
      const materials =
        number === 2 ? "- 素材：角色·林默｜必需｜参考；道具·旧车票｜必需｜参考\n" : "";
      return `## 镜头 ${number}\n- 时长：${[6, 8, 5, 7, 9, 4][i % 6]} 秒\n- 画幅：${number % 3 === 0 ? "9:16" : "16:9"}\n- 分辨率：0.5\n- 模式：文生 / 单图\n- 状态：${status}\n${materials}- 键：S${number}\n\n${prompt}`;
    })
    .join("\n\n");
  await caseRun("项目总览默认收起：14 镜扫读并定位现有节点/表行/素材项，不新建", async (page) => {
    await page.locator("#cards .deskStoryboard").waitFor({ timeout: 5000 });
    eq(await page.locator("#panel").isVisible(), false, "项目总览默认收起");
    eq(await page.locator("#overviewBtn").isVisible(), true, "有内容后出现总览入口");
    eq(await page.locator("#overviewBtn").getAttribute("aria-expanded"), "false", "收起时按钮未展开");
    const nodesBefore = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    await page.locator("#overviewBtn").click();
    const panel = page.locator("#panel");
    await panel.waitFor({ state: "visible", timeout: 3000 });
    ok((await panel.getAttribute("class")).includes("overview"), "复用现有侧栏并带 overview 样式");
    eq(await page.locator(".ovShotRow").count(), 14, "一行一镜显示 14 行");
    const shot2 = page.locator('.ovShotRow[data-key="S2"]');
    const shot2Text = await shot2.innerText();
    for (const want of ["2", "8 秒", "16:9", "缺 1 素材", "已拆出", "已生成"]) {
      ok(shot2Text.includes(want), `第 2 镜行显示实际状态「${want}」`);
    }
    ok((await panel.innerText()).includes("雨夜的站台"), "总览展示剧本预览");
    eq(await page.locator(".ovMatRow").count(), 1, "素材区列出素材卡项");
    ok((await page.locator(".ovMatRow").innerText()).includes("素材齐"), "可命中的林默显示素材齐");
    // 无独立节点的镜头 → 定位到分镜表的对应行
    await page.locator('.ovShotRow[data-key="S3"]').click();
    await page.waitForTimeout(240);
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), nodesBefore, "定位表行不新建节点");
    eq(await page.locator("#cards #sb1").evaluate((el) => el.classList.contains("current")), true, "定位时选中现有分镜卡");
    eq(await page.locator('#cards .deskShotTable tr.shotRowFlash[data-key="S3"]').count(), 1, "对应表行被定位高亮");
    eq(await panel.isVisible(), true, "定位后总览仍可用于继续跳转");
    // 已拆出的镜头 → 定位现有独立节点
    await shot2.click();
    await page.waitForTimeout(240);
    eq(await page.locator("#cards #row2").evaluate((el) => el.classList.contains("current")), true, "定位选中已拆出的第 2 镜节点");
    eq(await page.locator("#cards #row2").evaluate((el) => el.classList.contains("ovFlash")), true, "已有镜头节点被高亮");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), nodesBefore, "定位已有镜头不新建节点");
    // 素材项 → 定位素材卡上的对应行
    await page.locator(".ovMatRow").first().click();
    await page.waitForTimeout(260);
    eq(await page.locator("#cards #mat1").evaluate((el) => el.classList.contains("current")), true, "定位素材卡节点");
    eq(await page.locator('#cards #mat1 .deskAssetRow.ovFlash[data-asset-key="char.林默"]').count(), 1, "定位到对应素材项");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), nodesBefore, "定位素材项不新建节点");
    await page.locator("#overviewBtn").click();
    await page.waitForTimeout(160);
    eq(await page.locator("#panel").isVisible(), false, "再次点击总览收起");
    eq(await page.locator("#overviewBtn").getAttribute("aria-expanded"), "false", "收起点后按钮状态复位");
    await page.locator("#overviewBtn").click();
    await page.waitForTimeout(160);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(160);
    eq(await page.locator("#panel").isVisible(), false, "Esc 可收起总览");
    eq(await page.locator("#overviewBtn").getAttribute("aria-expanded"), "false", "Esc 后按钮状态复位");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      deskSkeleton: true,
      deskSent: true,
      deskCards: { storyboard: true, materials: true },
      script: "雨夜，林默在空站台等车，旧车票被雨水打湿。",
      scriptSource: "manual",
      md: overviewMd,
      assets: [{ key: "char.林默", role: "角色", name: "林默", aliases: [], brief: "深灰风衣、旧皮箱", views: [], requirement: "必需" }],
    }, {
      id: "sb1", k: "deskcard", x: 40, y: 520, width: 720, links: ["story"], p: {}, owner: "story", deskCard: "storyboard", createdBy: "desk",
    }, {
      id: "mat1", k: "deskcard", x: 40, y: 1080, width: 420, links: [], p: {}, owner: "story", deskCard: "materials", createdBy: "desk",
    }, {
      id: "ref-lin", k: "file", x: 800, y: 140, links: [], p: {}, path: "lin.png", url: "", assetKey: "char.林默", assetName: "林默",
    }, {
      id: "row2", k: "text", x: 840, y: 24, links: [], p: {},
      text: overviewPrompts[1], shot: "镜头 2", owner: "story", createdBy: "storyboard", sbFrom: "row", sbKey: "S2",
    }],
  });

  await caseRun("总览显示 AI 生成中/失败状态并可定位现有创作台，不新建节点", async (page) => {
    await page.locator("#cards .deskPanel").waitFor({ timeout: 5000 });
    const nodesBefore = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    await page.locator("#overviewBtn").click();
    const panel = page.locator("#panel");
    await panel.waitFor({ state: "visible", timeout: 3000 });
    ok((await panel.locator(".ovNotice.ovInfo").innerText()).includes("AI 正在写"), "生成中在侧栏显示状态");
    await panel.locator('[data-action="overview-locate-story"]').click();
    await page.waitForTimeout(200);
    eq(await page.locator("#cards #story-ai").evaluate((el) => el.classList.contains("current")), true, "生成中可定位现有创作台");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), nodesBefore, "定位状态不新建节点");
    await page.evaluate(() => {
      const story = window.telaCanvas.getNode("story-ai");
      story.deskBusy = false;
      story.deskError = "模拟失败：模型暂时不可用";
      window.telaCanvas.draw();
    });
    await page.waitForTimeout(250);
    ok((await panel.locator(".ovNotice.ovWarn").innerText()).includes("模拟失败：模型暂时不可用"), "失败在侧栏可读");
    await panel.locator('[data-action="overview-locate-story"]').click();
    await page.waitForTimeout(200);
    eq(await page.locator("#cards #story-ai").evaluate((el) => el.classList.contains("current")), true, "失败也可定位现有创作台");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), nodesBefore, "失败定位不新建节点");
    eq(await page.locator("#cards .deskError").innerText().then((text) => text.includes("模拟失败：模型暂时不可用")), true, "原有错误重试入口仍保留");
  }, {
    nodes: [{
      id: "story-ai", k: "story", x: 40, y: 96, links: [], p: {},
      deskSkeleton: true, deskSent: true, deskBusy: true,
      script: "雨夜站台，林默在等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 状态：待生成\n- 键：S1\n\n空站台全景。",
    }],
  });

  const gapPrompts = [
    ["6", "16:9"], ["8", "9:16"], ["7", "16:9"], ["9", "16:9"],
  ].map(([seconds, aspect], i) =>
    `## 镜头 ${i + 1}\n- 时长：${seconds} 秒\n- 画幅：${aspect}\n- 分辨率：0.5\n- 模式：${i === 1 ? "多参合拍" : "文生 / 单图"}\n- 状态：待生成\n${i === 1 ? "- 素材：角色·林默｜必需｜参考；道具·旧车票｜必需｜参考；道具·雨伞｜必需｜参考\n" : ""}- 键：S${i + 1}\n\n第${i + 1}镜：雨夜的站台被冷白色顶灯照亮，林默拖着旧皮箱沿湿石板路向前走，远处列车进站。`,
  ).join("\n\n");
  await caseRun("总览素材缺口闭环：先绑已有资产，新素材手动搭台、确认后才回填，失败保留旧引用", async (page) => {
    await page.locator("#cards .deskStoryboard").waitFor({ timeout: 5000 });
    await page.locator("#overviewBtn").click();
    await page.locator(".ovGapRow").first().waitFor({ state: "visible", timeout: 3000 });
    eq(await page.locator(".ovGapRow").count(), 2, "第二镜两项目录缺口逐项列出");
    const ticketRow = page.locator('.ovGapRow[data-gap-key="prop.旧车票"]');
    const ticketActions = await ticketRow.locator("button").allInnerTexts();
    ok(ticketActions.some((text) => text.includes("绑定已有") && text.includes("旧车票_正面")), `有候选时优先给出绑定已有入口 ${ticketActions.join("/")}`);
    const umbrellaRow = page.locator('.ovGapRow[data-gap-key="prop.雨伞"]');
    eq(await umbrellaRow.locator('[data-action="overview-bind-gap"]').count(), 0, "没有候选的新素材不伪造已有资产");
    eq(await umbrellaRow.locator('[data-action="material-gap-gen"]').count(), 0, "还没有生成提示词时不搭生成节点");
    ok((await umbrellaRow.innerText()).includes("补素材项"), "先补素材项");
    // 1) 绑定已有旧车票：不建任何生成节点，不跑推理
    const nodesBefore = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    await ticketRow.locator('[data-action="overview-bind-gap"]').first().click();
    await page.waitForTimeout(350);
    eq(await page.evaluate(() => window.telaCanvas.getNode("cand-ticket").assetKey), "prop.旧车票", "已有文件节点显式绑定到缺口 assetKey");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), nodesBefore, "绑定已有资产不新建节点");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.some((n) => n.materialKey || n.materialFor)), false, "绑定已有资产不建提示词或生成节点");
    eq(await page.locator(".ovGapRow").count(), 1, "旧车票缺口已消除");
    eq(await page.locator('.ovGapRow[data-gap-key="prop.雨伞"]').count(), 1, "无候选的雨伞缺口仍在");
    ok((await page.locator('.ovShotRow[data-key="S2"]').innerText()).includes("缺 1 素材"), "第二镜仍如实显示还缺一项");
    // 2) 无候选项：补素材项定位到素材卡的生成提示词输入
    await page.locator('.ovGapRow[data-gap-key="prop.雨伞"] [data-action="overview-gap-item"]').click();
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => document.activeElement?.dataset?.field), "generate", "定位对应素材项并聚焦生成提示词");
    eq(await page.locator("#mat1 details.deskMore").evaluate((el) => el.open), true, "素材详情与生成自动展开");
    eq(await page.locator("#mat1 .deskAssetRow").count(), 3, "确需新素材才补进素材卡");
    await page.keyboard.type("图片：透明长柄雨伞特写，纯色背景");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(400);
    eq((await page.evaluate(() => window.telaCanvas.getNode("story").assets.find((c) => c.name === "雨伞")?.generate))?.kind, "image", "生成提示词按图片类型保存");
    if (!(await page.locator("#panel").isVisible())) await page.locator("#overviewBtn").click();
    await page.waitForTimeout(200);
    // 3) 只为雨伞搭一组：提示词 + 图片生成节点，链路接通但不入队
    const beforeBuild = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    const umbrellaBuild = page.locator('.ovGapRow[data-gap-key="prop.雨伞"] [data-action="material-gap-gen"]');
    ok((await umbrellaBuild.innerText()).includes("搭生成节点"), "有生成提示词后才出现搭生成节点");
    await umbrellaBuild.click();
    await page.waitForTimeout(500);
    const built = await page.evaluate(() => {
      const b = window.telaCanvas.getBoard();
      const gen = b.nodes.find((n) => n.materialKey);
      const pr = b.nodes.find((n) => n.materialFor);
      return {
        added: b.nodes.length,
        gen: gen ? { id: gen.id, k: gen.k, key: gen.assetKey, links: gen.links, job: gen.job || null, busy: Boolean(gen.busy), submissionId: gen.submissionId || null, msg: gen.msg } : null,
        pr: pr ? { id: pr.id, k: pr.k, text: pr.text, shot: pr.shot } : null,
        gap: document.querySelector('.ovGapRow[data-gap-key="prop.雨伞"]')?.innerText || "",
      };
    });
    eq(built.added, beforeBuild + 2, "只新增一个提示词节点和一个匹配的生成节点");
    eq(built.gen?.k, "image", "雨伞生成提示词是图片，生成节点也是图片");
    eq(built.gen?.key, "prop.雨伞", "生成节点绑定该缺口 assetKey");
    eq(built.gen?.links.includes(built.pr.id), true, "提示词节点自动接到生成节点输入");
    ok(built.pr?.text.includes("透明长柄雨伞特写"), "提示词节点携带素材卡生成提示词");
    eq(built.gen?.job, null, "搭台后没有自动入队");
    eq(built.gen?.busy, false, "搭台后没有自动忙碌");
    eq(built.gen?.submissionId, null, "没有自动提交任务");
    ok(built.gap.includes("待运行") && built.gap.includes("去运行"), "缺口行停在待运行并给出运行入口");
    const materialId = built.gen.id;
    // 4) 模拟成功产出但未确认：不改镜头素材，必须等待用户在总览确认
    await page.evaluate((id) => {
      const n = window.telaCanvas.getNode(id);
      n.path = "outputs/materials/雨伞.png";
      n.url = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4' height='4'%3E%3Crect width='4' height='4' fill='%239bc7ff'/%3E%3C/svg%3E";
      n.materialPending = true;
      window.telaCanvas.draw();
      window.telaCanvas.save();
    }, materialId);
    await page.waitForTimeout(350);
    if (!(await page.locator("#panel").isVisible())) await page.locator("#overviewBtn").click();
    await page.waitForTimeout(200);
    const umbrellaPending = page.locator('.ovGapRow[data-gap-key="prop.雨伞"]');
    ok((await umbrellaPending.innerText()).includes("结果待确认"), "结果已产出先停在待确认");
    ok((await page.locator('.ovShotRow[data-key="S2"]').innerText()).includes("缺 1 素材"), "未确认前不静默算作已回填");
    ok((await page.locator(".ovMatRow").filter({ hasText: "雨伞" }).innerText()).includes("待补"), "未确认前素材卡不标就绪");
    // 5) 模拟失败：原素材引用保留，缺口留在总览可重建
    await page.evaluate((id) => {
      const n = window.telaCanvas.getNode(id);
      delete n.path; delete n.url; n.materialPending = false; n.failed = true; n.error = "模拟失败，未调用推理";
      window.telaCanvas.draw(); window.telaCanvas.save();
    }, materialId);
    await page.waitForTimeout(350);
    if (!(await page.locator("#panel").isVisible())) await page.locator("#overviewBtn").click();
    await page.waitForTimeout(200);
    const umbrellaFailed = page.locator('.ovGapRow[data-gap-key="prop.雨伞"]');
    ok((await umbrellaFailed.innerText()).includes("上次失败 · 保留原素材"), "失败在侧栏明示且保留原素材");
    ok((await page.locator(".ovMatRow").filter({ hasText: "旧车票" }).innerText()).includes("素材齐"), "已绑定的旧车票保持素材齐");
    ok((await page.locator('.ovShotRow[data-key="S2"]').innerText()).includes("缺 1 素材"), "失败后镜头仍保留原始素材声明");
    eq((await page.evaluate((id) => Boolean(window.telaCanvas.getNode(id).failed), materialId)), true, "失败节点可定位");
    await umbrellaFailed.locator('[data-action="material-gap-gen"]').click();
    await page.waitForTimeout(350);
    const rebuilt = await page.evaluate((id) => {
      const n = window.telaCanvas.getNode(id);
      return { failed: Boolean(n.failed), msg: n.msg, job: n.job || null, nodes: window.telaCanvas.getBoard().nodes.length };
    }, materialId);
    eq(rebuilt.failed, false, "重建清掉失败状态");
    eq(rebuilt.msg, "待运行", "重建后回到待运行");
    eq(rebuilt.job, null, "重建不自动运行");
    eq(rebuilt.nodes, built.added, "重建复用同一组节点");
    // 6) 再次成功后由用户确认 → 回填第二镜与素材卡
    await page.evaluate((id) => {
      const n = window.telaCanvas.getNode(id);
      n.path = "outputs/materials/雨伞.png";
      n.url = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4' height='4'%3E%3Crect width='4' height='4' fill='%239bc7ff'/%3E%3C/svg%3E";
      n.materialPending = true;
      window.telaCanvas.draw(); window.telaCanvas.save();
    }, materialId);
    await page.waitForTimeout(350);
    if (!(await page.locator("#panel").isVisible())) await page.locator("#overviewBtn").click();
    await page.waitForTimeout(200);
    await page.locator('.ovGapRow[data-gap-key="prop.雨伞"] [data-action="overview-apply-gap"]').click();
    await page.waitForTimeout(500);
    eq(await page.locator(".ovGapRow").count(), 0, "确认后缺口全部消除");
    ok(!(await page.locator('.ovShotRow[data-key="S2"]').innerText()).includes("缺 1 素材"), "确认后第二镜不再显示缺素材");
    ok((await page.locator(".ovMatRow").filter({ hasText: "雨伞" }).innerText()).includes("素材齐"), "确认后素材卡雨伞就绪");
    eq(await page.evaluate((id) => Boolean(window.telaCanvas.getNode(id).materialPending), materialId), false, "确认清掉待确认标记");
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").materialApplied?.["prop.雨伞"]), "outputs/materials/雨伞.png", "确认记录结果路径");
    eq(await page.evaluate((id) => window.telaCanvas.getNode(id).path, materialId), "outputs/materials/雨伞.png", "确认后结果仍留在生成节点");
    // 刷新后确认状态仍在
    await page.evaluate(() => window.telaCanvas.save());
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    await page.locator("#overviewBtn").click();
    await page.locator(".ovShotRow").first().waitFor({ state: "visible", timeout: 3000 });
    eq(await page.locator(".ovGapRow").count(), 0, "刷新后确认后的缺口保持消除");
    ok((await page.locator('.ovShotRow[data-key="S2"]').innerText()).includes("素材齐"), "刷新后第二镜保持素材齐");
    ok((await page.locator(".ovMatRow").filter({ hasText: "雨伞" }).innerText()).includes("素材齐"), "刷新后雨伞仍就绪");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      deskSkeleton: true,
      deskSent: true,
      deskCards: { storyboard: true, materials: true },
      md: gapPrompts,
      assets: [{ key: "char.林默", role: "角色", name: "林默", aliases: [], brief: "黑色短发、深灰风衣", views: [], requirement: "必需" }],
    }, {
      id: "sb1", k: "deskcard", x: 40, y: 520, width: 720, links: ["story"], p: {}, owner: "story", deskCard: "storyboard", createdBy: "desk",
    }, {
      id: "mat1", k: "deskcard", x: 40, y: 1080, width: 420, links: [], p: {}, owner: "story", deskCard: "materials", createdBy: "desk",
    }, {
      id: "ref-lin", k: "file", x: 800, y: 140, links: [], p: {}, path: "refs/林默.png", url: "", assetKey: "char.林默", assetName: "林默", readOnly: true,
    }, {
      id: "cand-ticket", k: "file", x: 800, y: 280, links: [], p: {}, path: "props/旧车票_正面.png", url: "", readOnly: true,
    }],
  });

  await caseRun("初始态手动创建菜单三项完整可见可点", async (page) => {
    await page.locator("#cards .deskPanel").waitFor({ timeout: 5000 });
    await page.locator("#cards .deskManualCreate").click();
    const menu = page.locator("#deskMenu");
    await menu.waitFor({ state: "visible", timeout: 3000 });
    eq(await menu.locator("button").count(), 3, "菜单包含剧本/分镜/素材三项");
    const inView = await menu.locator("button").evaluateAll((items) => items.every((item) => {
      const box = item.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight && box.left >= 0 && box.right <= window.innerWidth;
    }));
    ok(inView, "三项都在视口内");
    await menu.locator('[data-arg="storyboard"]').click();
    await page.locator("#cards .deskStoryboard").waitFor({ timeout: 4000 });
    eq(await page.locator("#cards .deskCard").count(), 1, "手动创建分镜卡成功");
    eq(await page.locator("#cards [data-input='desk-chat']").count(), 1, "输入框仍在");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskInput: "" }],
  });

  await caseRun("1440 视野下分镜表不横向溢出且状态列可见", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const z = await page.evaluate(() => window.telaCanvas.getBoard().z || 1);
    const prompt = await page.locator("#cards .deskShotTable th").nth(3).boundingBox();
    ok(prompt.width / z >= 240, `提示词列宽 ${(prompt.width / z).toFixed(1)}px`);
    const status = await page.locator("#cards .deskShotTable th").last().boundingBox();
    const card = await page.locator("#cards .deskStoryboard").boundingBox();
    ok(status.x + status.width <= card.x + card.width + 1, "状态列完整落在卡片内");
    eq(await page.locator("#cards .deskShotTable th").last().innerText(), "状态", "第七列是状态");
    const wrap = await page.locator("#cards .deskTableWrap").boundingBox();
    const table = await page.locator("#cards .deskShotTable").boundingBox();
    ok(table.width <= wrap.width + 1, `表格不宽于容器 (${table.width} / ${wrap.width})`);
    const scroll = await page.locator("#cards .deskTableWrap").evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    ok(scroll.sw <= scroll.cw + 1, `1440 下无需横向滚动 (${scroll.sw}/${scroll.cw})`);
    eq(await page.locator("#cards .deskTableHint").isVisible(), false, "宽容器不显示横向滚动提示");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考\n\n空站台全景，冷白顶灯映在湿地面。\n\n## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n- 素材：角色·林默｜必需｜参考\n\n中近景，林默攥紧旧车票。",
      assets: [{ key: "loc.站台", role: "场景", name: "站台", requirement: "必需" }],
    }],
  });

  await caseRun("1024 宽下分镜节点仍是 720px 且表格不溢出", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const boardWidth = await page.locator("#cards .deskStoryboard").evaluate((el) => parseFloat(el.closest("article").style.width));
    ok(boardWidth >= 715 && boardWidth <= 725, `分镜节点宽度 ${boardWidth.toFixed(1)}px`);
    const card = await page.locator("#cards .deskStoryboard").boundingBox();
    const status = await page.locator("#cards .deskShotTable th").last().boundingBox();
    ok(status.x + status.width <= card.x + card.width + 1, "状态列右缘落在卡片内");
    const scroll = await page.locator("#cards .deskTableWrap").evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    ok(scroll.sw <= scroll.cw + 1, `1024 下表格不溢出容器 (${scroll.sw}/${scroll.cw})`);
  }, {
    width: 1024,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考\n\n空站台全景。\n\n## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n\n中近景。",
      assets: [{ key: "loc.站台", role: "场景", name: "站台", requirement: "必需" }],
    }],
  });

  await caseRun("分镜表控件等高可点，画幅改 9:16 写回 MD 并同步下游视频", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    // P1 台面更高，分镜表可能落在初始视口外；先适应画布再验证命中，避免把「视口外」误判为遮挡。
    await page.locator('[data-action="fit"]').click();
    await page.waitForTimeout(400);
    const table = page.locator("#cards .deskShotTable");
    const row = table.locator("tbody tr").first();
    await page.locator(".deskSections button").filter({hasText:"分镜"}).click();

    // 1) 点击可达：控件中心的最上层就是控件本身（不是被节点备注或卡片 footer 盖住）
    const reach = await row.evaluate((tr) =>
      [...tr.querySelectorAll('input:not([hidden]), select, textarea:not([hidden]), .shotPromptPreview')].map((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { prop: el.dataset.prop || "preview", hit: top === el || el.contains(top) };
      }));
    ok(reach.every((item) => item.hit), `表格控件都能直接点到：${reach.map((i) => `${i.prop}=${i.hit}`).join(" ")}`);

    // 2) 同一行控件等高（含提示词框），落在 32–36px，行与行等高
    const z = await page.evaluate(() => window.telaCanvas.getBoard().z || 1);
    const heights = await row.evaluate((tr) =>
      [...tr.querySelectorAll('input:not([hidden]), select, textarea:not([hidden]), .shotPromptPreview')].map((el) => el.getBoundingClientRect().height));
    const logical = heights.map((h) => h / z);
    ok(Math.max(...logical) - Math.min(...logical) <= 1, `同行控件等高 ${logical.map((h) => h.toFixed(1)).join("/")}`);
    ok(logical.every((h) => h >= 31 && h <= 37), `控件高度 32–36px ${logical.map((h) => h.toFixed(1)).join("/")}`);
    const rowHeights = await table.locator("tbody tr").evaluateAll((rows) =>
      rows.map((tr) => Math.round(tr.getBoundingClientRect().height)));
    ok(new Set(rowHeights).size === 1, `两行行高一致 ${rowHeights.join("/")}`);

    // 3) 画幅下拉真实可点，改完写回 MD 并同步已绑定的下游视频节点
    const aspect = row.locator('select[data-prop="aspect"]');
    eq(await aspect.evaluate((el) => el.tagName), "SELECT", "画幅是原生下拉");
    eq(await aspect.inputValue(), "16:9", "初始画幅 16:9");
    // 真实鼠标点击必须落在下拉本身：被其它层盖住时 click 不会触发
    await aspect.evaluate((el) => {
      window.__shotClicks = 0;
      el.addEventListener("click", () => { window.__shotClicks += 1; }, { once: true });
    });
    const box = await aspect.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    eq(await page.evaluate(() => window.__shotClicks), 1, "真实鼠标点击落在画幅下拉上");
    await page.keyboard.press("Escape");
    await aspect.selectOption("9:16");
    await page.waitForTimeout(250);
    eq(await aspect.inputValue(), "9:16", "控件值变成 9:16");
    ok(await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("画幅：9:16")), "MD 写回画幅 9:16");
    eq(await page.evaluate(() => window.telaCanvas.getNode("v1").p.aspect), "9:16", "下游视频节点画幅同步");
    eq(await page.evaluate(() => window.telaCanvas.getNode("v1").p.seconds), 5, "下游其它参数保持不变");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考\n\n空站台全景。\n\n## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n\n中近景。",
      assets: [{ key: "loc.站台", role: "场景", name: "站台", requirement: "必需" }],
    }, {
      id: "v1", k: "video", x: 900, y: 96, links: [], p: {}, sbKey: "S1", owner: "story",
    }],
  });

  await caseRun("每行拆出本镜只生成第2镜节点，手动连线让现有视频实际收到提示词/时长/画幅", async (page) => {
    await page.locator("#cards .deskStoryboard .deskShotTable").waitFor({ timeout: 5000 });
    const split = page.locator('#cards .deskStoryboard [data-action="desk-split-shot"]');
    eq(await split.count(), 3, "三镜每行都有拆出本镜入口");
    await split.nth(1).click();
    await page.waitForTimeout(500);
    const created = await page.evaluate(() => {
      const b = window.telaCanvas.getBoard();
      return b.nodes.filter((node) => node.sbFrom === "row").map((node) => ({
        id: node.id,
        key: node.sbKey,
        shot: node.shot,
        text: node.text,
        owner: node.owner,
      }));
    });
    eq(created.length, 1, "只拆第2镜，没有批量生成其它镜头节点");
    eq(created[0].key, "S2", "节点绑定第2镜的稳定 key");
    eq(created[0].shot, "镜头 2", "节点标题是镜头 2");
    eq(created[0].text, "第2镜：竖屏近景，雨落在旧车票上。", "拆出节点只携带第2镜提示词");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.filter((n) => n.k === "video").length), 1, "没有额外创建视频节点");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.some((n) => n.job || n.busy || n.submissionId)), false, "拆出不会自动运行");
    const promptId = created[0].id;
    const tableRows = page.locator("#cards .deskStoryboard .deskShotTable tbody tr");
    eq(await tableRows.nth(0).locator('[data-action="desk-split-shot"]').innerText(), "拆出本镜", "未拆出的镜头仍显示拆出本镜");
    eq(await tableRows.nth(1).locator('[data-action="desk-locate-shot"]').innerText(), "定位镜头节点", "已拆出的镜头显示定位镜头节点");
    eq(await tableRows.nth(1).locator('[data-action="desk-split-shot"]').count(), 0, "已拆出的行不再给重复拆出入口");
    await page.evaluate(() => window.telaCanvas.fit());
    await page.waitForTimeout(300);
    await page.locator('#cards [id="v1"] .title').click();
    await page.waitForTimeout(150);
    await tableRows.nth(1).locator('[data-action="desk-locate-shot"]').click();
    await page.waitForTimeout(200);
    eq(await page.evaluate((id) => document.getElementById(id)?.classList.contains("current"), promptId), true, "定位镜头节点选中现有第2镜节点");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.filter((n) => n.sbFrom === "row").length), 1, "定位复用现有节点，不新建");

    await page.evaluate(() => window.telaCanvas.fit());
    await page.waitForTimeout(300);
    const out = await page.locator(`[id="${promptId}"] .port.out`).first().boundingBox();
    const input = await page.locator('[id="v1"] .port.in').first().boundingBox();
    ok(out && input, "第2镜节点输出端口与现有视频输入端口都可见");
    await page.mouse.move(out.x + out.width / 2, out.y + out.height / 2);
    await page.mouse.down();
    await page.mouse.move(input.x + input.width / 2, input.y + input.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    const wired = await page.evaluate(() => {
      const v = window.telaCanvas.getNode("v1");
      return { links: v.links, p: v.p, job: v.job || null, busy: Boolean(v.busy) };
    });
    eq(wired.links.includes(promptId), true, "视频节点实际连到第2镜节点");
    eq(wired.p.prompt, undefined, "视频节点不额外复制提示词输入，提示词走文本连线");
    eq(wired.p.seconds, 8, "视频节点时长收到第2镜的 8 秒");
    eq(wired.p.aspect, "9:16", "视频节点画幅收到第2镜的 9:16");
    eq(wired.p.mp, "0.5", "视频节点像素同步第2镜分辨率");
    eq(wired.job, null, "连线后没有自动提交任务");
    eq(wired.busy, false, "连线后没有自动忙碌");
    eq(await page.locator('[id="v1"] textarea').count(), 0, "视频节点没有第二个提示词输入框");
    eq(await page.locator('[id="v1"] .shotSourceSummary').innerText(), "来自镜头 2 · 8 秒 · 9:16", "视频卡显示简洁来源摘要");
    eq(await page.locator('[id="v1"] .shotSourceSummary :is(input, textarea, select, [contenteditable=true])').count(), 0, "来源摘要不带可编辑输入");
  }, {
    width: 1600,
    height: 1000,
    zoom: 1,
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      deskSkeleton: true,
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n\n第一镜。\n\n## 镜头 2\n- 时长：8 秒\n- 画幅：9:16\n- 键：S2\n\n第2镜：竖屏近景，雨落在旧车票上。\n\n## 镜头 3\n- 时长：6 秒\n- 画幅：16:9\n- 键：S3\n\n第三镜。",
    }, {
      id: "v1",
      k: "video",
      x: 120,
      y: 700,
      links: [],
      p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "standard" },
    }],
  });

  await caseRun("分镜详情表九列不横向溢出，画幅/分辨率/模式都是可点的下拉", async (page) => {
    const table = page.locator("#story .shotTable");
    await table.waitFor({ timeout: 5000 });
    const overflow = await page.locator("#story .shotTableWrap:has(.shotTable)").evaluate((el) => ({
      sw: el.scrollWidth,
      cw: el.clientWidth,
    }));
    ok(overflow.sw <= overflow.cw + 1, `九列在默认宽度内放得下 (${overflow.sw}/${overflow.cw})`);

    const z = await page.evaluate(() => window.telaCanvas.getBoard().z || 1);
    const widths = await table.evaluate((t) => {
      const w = (prop) => t.querySelector(`tbody tr [data-prop="${prop}"]`)?.getBoundingClientRect().width || 0;
      return { aspect: w("aspect"), resolution: w("resolution"), mode: w("mode"), status: w("status") };
    });
    ok(widths.aspect / z >= 60, `画幅列宽 ${(widths.aspect / z).toFixed(1)}px`);
    ok(widths.resolution / z >= 70, `分辨率列宽 ${(widths.resolution / z).toFixed(1)}px`);
    ok(widths.mode / z >= 70, `模式列宽 ${(widths.mode / z).toFixed(1)}px`);
    ok(widths.status / z >= 56, `状态列宽 ${(widths.status / z).toFixed(1)}px`);

    const heights = await table.locator("tbody tr").first().evaluate((tr) =>
      [...tr.querySelectorAll("input, select, textarea")].map((el) => ({
        prop: el.dataset.prop,
        h: el.getBoundingClientRect().height / (window.telaCanvas.getBoard().z || 1),
      })));
    const fixed = heights.filter((item) => item.prop !== "prompt").map((item) => item.h);
    ok(Math.max(...fixed) - Math.min(...fixed) <= 1, `详情表非提示词控件等高 ${fixed.map((h) => h.toFixed(1)).join("/")}`);
    const promptHeight = heights.find((item) => item.prop === "prompt")?.h || 0;
    ok(promptHeight >= 31, `详情表长提示词可展开编辑（${promptHeight.toFixed(1)}px）`);

    eq(await table.locator('[data-prop="resolution"]').first().evaluate((el) => el.tagName), "SELECT", "分辨率是原生下拉");
    ok(await table.locator('[data-prop="resolution"] option').count() >= 4, "分辨率档位齐全");
    await table.locator('[data-prop="resolution"]').first().selectOption("0.98");
    await page.waitForTimeout(250);
    ok(await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("分辨率：0.98")), "分辨率写回 MD");
    eq(await page.evaluate(() => window.telaCanvas.getNode("v1").p.mp), "0.98", "下游视频节点分辨率同步");

    await table.locator('[data-prop="aspect"]').first().selectOption("9:16");
    await page.waitForTimeout(250);
    ok(await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("画幅：9:16")), "详情表改画幅写回 MD");
    eq(await page.evaluate(() => window.telaCanvas.getNode("v1").p.aspect), "9:16", "详情表改画幅同步下游");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {},
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 分辨率：0.5\n\n空站台全景，冷白顶灯。",
    }, {
      id: "v1", k: "video", x: 1240, y: 96, links: [], p: {}, sbKey: "S1", owner: "story",
    }],
  });


  await caseRun("主分镜表与详情表双向同步，MD 原文回填且改动即刷新表格", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const main = page.locator("#cards .deskShotTable").first();
    const card = page.locator("#cards .deskStoryboard").first();
    const meta = card.locator("[data-desk-meta]");
    eq(await meta.innerText(), "2 镜 · 总时长 9 秒", "初始总时长 9 秒");

    // 记住节点身份，后面用它断言「没有整卡重绘」
    await page.evaluate(() => {
      window.__shotTable = document.querySelector("#cards .deskShotTable");
      window.__shotPrompt = document.querySelector("#cards .deskShotTable .shotPromptPreview");
    });

    // D1 正向：主表改提示词与时长 → 展开详情表应当读到同一份数据
    await fillMainPrompt(page, 0, "主表第一镜：雨夜月台。");
    await main.locator('input[data-prop="seconds"]').first().fill("7");
    await page.waitForTimeout(250);
    eq(await meta.innerText(), "2 镜 · 总时长 11 秒", "总时长跟着改，不用刷新");
    await card.locator(".deskMore > summary").click();
    const detail = card.locator(".shotTable");
    eq(await detail.locator('textarea[data-prop="prompt"]').first().inputValue(), "主表第一镜：雨夜月台。", "详情表跟着主表显示提示词");
    eq(await detail.locator('input[data-prop="seconds"]').first().inputValue(), "7", "详情表时长同步 7 秒");

    // 不整卡重绘：主表与提示词控件仍是同一批 DOM 节点
    eq(await page.evaluate(() => window.__shotTable === document.querySelector("#cards .deskShotTable")), true, "主表没有整表重绘");
    eq(await page.evaluate(() => window.__shotPrompt === document.querySelector("#cards .deskShotTable .shotPromptPreview")), true, "提示词预览控件保留原节点");

    // 详情表横向滚动位置在另一张表改动后保持不动
    await page.evaluate(() => {
      document.querySelector("#cards .deskStoryboard .shotTableWrap").scrollLeft = 120;
    });
    // D1 反向：详情表改画幅 → 主表跟着变
    await detail.locator('select[data-prop="aspect"]').first().selectOption("9:16");
    await page.waitForTimeout(250);
    eq(await main.locator('select[data-prop="aspect"]').first().inputValue(), "9:16", "主表画幅跟着详情表变");
    ok(await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("画幅：9:16")), "画幅写回 MD");
    eq(await page.evaluate(() => document.querySelector("#cards .deskStoryboard .shotTableWrap").scrollLeft), 120, "详情表横向滚动位置保留");

    // D1 组字期间不抢更新
    await main.locator(".shotPromptPreview").first().click();
    const prompt = main.locator(".shotPromptEditor").first();
    await prompt.evaluate((el, value) => {
      el.focus();
      el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      el.value = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: value }));
    }, "组字中的第二版提示词");
    await page.waitForTimeout(200);
    eq(await detail.locator('textarea[data-prop="prompt"]').first().inputValue(), "主表第一镜：雨夜月台。", "组字期间不抢同步");
    ok(await page.evaluate(() => !window.telaCanvas.getNode("story").md.includes("组字中的第二版提示词")), "组字期间不写回 MD");
    await prompt.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "提示词" }));
    });
    await page.waitForTimeout(250);
    eq(await detail.locator('textarea[data-prop="prompt"]').first().inputValue(), "组字中的第二版提示词", "组字结束后补同步");
    ok(await page.evaluate(() => window.telaCanvas.getNode("story").md.includes("组字中的第二版提示词")), "组字结束后写回 MD");

    // D2：MD 原文要回填当前完整正文
    await card.locator('[data-action="open-shot-md"]').click();
    const md = card.locator('textarea[data-prop="md"]');
    const filled = await md.inputValue();
    ok(filled.length > 0, `MD 原文已回填（${filled.length} 字符）`);
    ok(filled.includes("组字中的第二版提示词") && filled.includes("画幅：9:16"), "回填的是最新内容");

    // D2：解析不出镜头时保留草稿与上一份有效分镜
    const committed = await page.evaluate(() => window.telaCanvas.getNode("story").md);
    await md.fill("随便写点没有镜头标题的正文。");
    await page.waitForTimeout(250);
    eq(await main.locator("tbody tr").count(), 2, "解析失败时主表不清空");
    eq(await detail.locator("tbody tr").count(), 2, "解析失败时详情表不清空");
    eq(await md.inputValue(), "随便写点没有镜头标题的正文。", "草稿保留在输入框");
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").md), committed, "无效正文不覆盖已提交分镜");
    eq(await card.locator(".shotMdError").isVisible(), true, "给出无法解析的提示");

    // D2：直接改 MD → 两张可见表格立即刷新，无需刷新页面
    await md.fill("## 镜头 1\n- 时长：6 秒\n- 画幅：9:16\n\n只留一镜。");
    await page.waitForTimeout(300);
    eq(await main.locator("tbody tr").count(), 1, "主表刷新成 1 行");
    eq(await detail.locator("tbody tr").count(), 1, "详情表刷新成 1 行");
    eq(await main.locator('input[data-prop="seconds"]').first().inputValue(), "6", "新时长进主表");
    eq(await detail.locator('textarea[data-prop="prompt"]').first().inputValue(), "只留一镜。", "新提示词进详情表");
    eq(await meta.innerText(), "1 镜 · 总时长 6 秒", "镜数与总时长同步刷新");
    eq(await card.locator(".shotMdError").isVisible(), false, "有效正文清掉错误提示");
    eq(await md.evaluate((el) => document.activeElement === el), true, "改 MD 后焦点仍在 MD 原文");
    eq(await page.evaluate(() => document.querySelector("#cards .deskStoryboard .shotTableWrap").scrollLeft), 120, "刷新表格后横向滚动位置仍在");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考\n\n空站台全景。\n\n## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n\n中近景。",
      assets: [{ key: "loc.站台", role: "场景", name: "站台", requirement: "必需" }],
    }],
  });

  await caseRun("1024×768 四行长提示词下两张表仍同步且主表不溢出", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const main = page.locator("#cards .deskShotTable").first();
    const long = "第一行：雨夜月台，冷白顶灯。\n第二行：林默蹲在长椅边翻找车票。\n第三行：湿地面反着车厢的灯。\n第四行：列车进站，风把衣角吹起。";
    await fillMainPrompt(page, 0, long);
    await main.locator('input[data-prop="seconds"]').first().fill("7");
    await page.waitForTimeout(250);
    await page.locator("#cards .deskStoryboard .deskMore > summary").click();
    const detail = page.locator("#cards .deskStoryboard .shotTable");
    eq(await detail.locator('textarea[data-prop="prompt"]').first().inputValue(), long, "四行长提示词原样进详情表");
    eq(await detail.locator('input[data-prop="seconds"]').first().inputValue(), "7", "1024 下时长同步");
    const metaText = await page.locator("#cards .deskStoryboard [data-desk-meta]").innerText();
    ok(metaText.includes("11 秒"), `总时长同步（${metaText}）`);
    const scroll = await page.locator("#cards .deskTableWrap").evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    ok(scroll.sw <= scroll.cw + 1, `1024 下主表不横向溢出 (${scroll.sw}/${scroll.cw})`);
  }, {
    width: 1024,
    height: 768,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n\n空站台全景。\n\n## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n\n中近景。",
    }],
  });

  await caseRun("刷新与整卡重绘后 MD 原文仍回填当前分镜", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const openMd = async () => {
      const card = page.locator("#cards .deskStoryboard").first();
      if (!(await card.locator(".deskMore").evaluate((d) => d.open))) await card.locator(".deskMore > summary").click();
      if (!(await card.locator(".shotMd").evaluate((d) => d.open))) await card.locator(".shotMd > summary").click();
      return card.locator('textarea[data-prop="md"]');
    };
    const storyMd = () => page.evaluate(() => window.telaCanvas.getNode("story").md);
    const first = await openMd();
    const initial = await first.inputValue();
    ok(initial.length > 0, `首次打开 MD 原文非空（${initial.length} 字符）`);
    eq(initial, await storyMd(), "首屏 MD 原文 === story.md");
    eq((initial.match(/## 镜头 \d/g) || []).length, 4, "正文包含四镜");

    // 本次改动：主表改第一镜提示词，写回 story.md
    await fillMainPrompt(page, 0, "本次改动：月台雨更密。");
    await page.waitForTimeout(300);
    const changedMd = await storyMd();
    ok(changedMd.includes("本次改动：月台雨更密。"), "本次改动写回 story.md");
    eq(await (await openMd()).inputValue(), changedMd, "改动后 MD 原文 === story.md");

    // 刷新再打开：仍是同一份完整正文
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    const afterReload = await openMd();
    eq(await afterReload.inputValue(), await storyMd(), "刷新后 MD 原文 === story.md");
    eq(await afterReload.inputValue(), changedMd, "刷新后仍是同一份完整正文");
    ok((await afterReload.inputValue()).includes("本次改动：月台雨更密。"), "刷新后仍含本次改动");

    // 收起再展开（整卡重绘）：仍等于同一份正文
    await page.locator('#cards [data-action="desk-card-expand"][data-arg="storyboard"]').click();
    await page.waitForTimeout(200);
    await page.locator('#cards [data-action="desk-card-expand"][data-arg="storyboard"]').click();
    await page.waitForTimeout(300);
    const afterToggle = await openMd();
    eq(await afterToggle.inputValue(), changedMd, "收起再展开后仍是同一份完整正文");
    eq(await afterToggle.inputValue(), await storyMd(), "重绘后 MD 原文 === story.md");

    // 编辑中触发重绘：草稿、焦点与光标都不能丢，也不能写回 md
    const draft = "正在编辑的草稿，还没有镜头标题。";
    await afterToggle.click();
    await afterToggle.fill(draft);
    await afterToggle.evaluate((el) => el.setSelectionRange(3, 3));
    await page.waitForTimeout(150);
    eq(await page.evaluate(() => document.activeElement?.dataset?.prop), "md", "焦点在 MD 原文");
    eq(await afterToggle.inputValue(), draft, "草稿先落到输入框");
    await page.evaluate(() => window.telaCanvas.draw());
    await page.waitForTimeout(300);
    eq(await afterToggle.inputValue(), draft, "重绘后草稿仍在");
    eq(await page.evaluate(() => document.activeElement?.dataset?.prop), "md", "重绘后焦点仍在 MD 原文");
    eq(await afterToggle.evaluate((el) => el.selectionStart), 3, "重绘后光标位置保留");
    eq(await storyMd(), changedMd, "草稿没有写回 story.md");

    // 即使整卡被重建，草稿也要跟着回来
    await page.locator('#cards [data-action="desk-card-expand"][data-arg="storyboard"]').click();
    await page.waitForTimeout(200);
    await page.locator('#cards [data-action="desk-card-expand"][data-arg="storyboard"]').click();
    await page.waitForTimeout(300);
    const afterDraftRedraw = await openMd();
    eq(await afterDraftRedraw.inputValue(), draft, "整卡重建后草稿不丢");
    eq(await page.locator("#cards .deskStoryboard .shotMdError").isVisible(), true, "草稿的解析提示一起保留");

    // 改成有效正文后，草稿清除、提示消失、回填跟随 story.md
    const valid = "## 镜头 1\n- 时长：5 秒\n- 画幅：9:16\n\n回到有效正文。";
    await afterDraftRedraw.fill(valid);
    await page.waitForTimeout(300);
    eq(await storyMd(), valid, "有效正文写回 story.md");
    eq(await page.locator("#cards .deskStoryboard .shotMdError").isVisible(), false, "有效正文清掉提示");
    await page.evaluate(() => window.telaCanvas.draw());
    await page.waitForTimeout(300);
    eq(await openMd().then((box) => box.inputValue()), valid, "保存后重绘按 story.md 回填");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: [
        "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n\n空站台全景，冷白顶灯映在湿地面。",
        "## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n\n林默蹲在长椅边翻找车票。",
        "## 镜头 3\n- 时长：6 秒\n- 画幅：16:9\n- 键：S3\n\n列车进站，风把衣角吹起。",
        "## 镜头 4\n- 时长：3 秒\n- 画幅：16:9\n- 键：S4\n\n远景，站台灯一盏盏熄灭。",
      ].join("\n\n"),
    }],
  });

  await caseRun("窄分镜节点横向滚动且状态列固定可见", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const scroll = await page.locator("#cards .deskTableWrap").evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    ok(scroll.sw > scroll.cw + 1, `窄节点有明确横向滚动 (${scroll.sw}/${scroll.cw})`);
    const status = await page.locator("#cards .deskShotTable th").last().boundingBox();
    const card = await page.locator("#cards .deskStoryboard").boundingBox();
    ok(status.x + status.width <= card.x + card.width + 1, "状态列固定在右侧可见");
    eq(await page.locator("#cards .deskTableHint").isVisible(), true, "窄节点显示横向滚动提示");
    ok((await page.locator("#cards .deskTableHint").innerText()).includes("横向滚动"), "提示文案明确");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜，林默在空站台等车。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考\n\n空站台全景。\n\n## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n\n中近景。",
      assets: [{ key: "loc.站台", role: "场景", name: "站台", requirement: "必需" }],
    }, {
      id: "sb-narrow", k: "deskcard", x: 900, y: 96, links: [], p: {},
      owner: "story", deskCard: "storyboard", width: 430,
    }],
  });

  await caseRun("素材行补进分镜有正常宽度，不与移除按钮重叠", async (page) => {
    await page.locator("#cards .deskAssetCard").waitFor({ timeout: 5000 });
    const row = page.locator("#cards .deskAssetRow").first();
    const z = await page.evaluate(() => window.telaCanvas.getBoard().z || 1);
    const action = await row.locator(".deskAssetAction").boundingBox();
    const remove = await row.locator('[data-action="remove-asset-card"]').boundingBox();
    ok(action.width / z >= 72, `补进分镜宽度 ${(action.width / z).toFixed(1)}px`);
    const clipped = await row.locator(".deskAssetAction").evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    ok(clipped, "补进分镜文字没有被截断");
    const separated = action.x + action.width <= remove.x + 1 || remove.x + remove.width <= action.x + 1 ||
      action.y + action.height <= remove.y + 1 || remove.y + remove.height <= action.y + 1;
    ok(separated, "补进分镜与移除按钮互不遮挡");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true, scriptPos: "canvas",
      script: "雨夜。", md: "",
      assets: Array.from({ length: 5 }, (_, i) => ({ key: `prop.道具${i}`, role: "道具", name: `道具${i}`, requirement: "必需" })),
    }],
  });

  await caseRun("素材卡首屏显示更多行并支持展开收起", async (page) => {
    await page.locator("#cards .deskAssetCard").waitFor({ timeout: 5000 });
    eq(await page.locator("#cards .deskAssetRow").count(), 5, "五条素材都在列表里");
    const visible = await page.locator("#cards .deskAssetCard").evaluate((card) => {
      const box = card.getBoundingClientRect();
      return [...card.querySelectorAll(".deskAssetRow")].filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
      }).length;
    });
    ok(visible >= 4, `首屏可见 ${visible}/5 条素材`);
    await page.locator('#cards [data-action="desk-card-expand"][data-arg="materials"]').click();
    await page.waitForTimeout(200);
    eq(await page.locator("#cards .deskAssetCard").evaluate((el) => el.classList.contains("expanded")), true, "素材卡可展开");
    await page.locator('#cards [data-action="desk-card-expand"][data-arg="storyboard"]').click();
    await page.waitForTimeout(200);
    eq(await page.locator("#cards .deskStoryboard").evaluate((el) => el.classList.contains("expanded")), true, "分镜卡可展开");
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜。", md: "",
      assets: Array.from({ length: 5 }, (_, i) => ({ key: `prop.道具${i}`, role: "道具", name: `道具${i}`, requirement: "必需" })),
    }],
  });

  await caseRun("素材节点首屏至少完整显示 3 行素材", async (page) => {
    await page.locator("#cards .deskAssetCard").waitFor({ timeout: 5000 });
    const visible = await page.locator("#cards .deskAssetCard").evaluate((card) => {
      const scroll = card.querySelector(".deskCardScroll");
      const box = scroll.getBoundingClientRect();
      return [...card.querySelectorAll(".deskAssetRow")].filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
      }).length;
    });
    ok(visible >= 3, `1440×900 素材节点首屏完整显示 ${visible} 行素材`);
  }, {
    width: 1440,
    height: 900,
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考\n\n空站台全景。\n\n## 镜头 2\n- 时长：4 秒\n- 画幅：16:9\n- 键：S2\n\n中近景。",
      assets: Array.from({ length: 5 }, (_, i) => ({ key: `prop.道具${i}`, role: "道具", name: `道具${i}`, requirement: "必需" })),
    }],
  });

  await caseRun("缺口生成清掉旧失败并停在待运行", async (page) => {
    await page.locator("#cards .deskGapPanel").waitFor({ timeout: 5000 });
    await page.locator('#cards [data-action="desk-gap-toggle"]').click();
    const row = page.locator('#cards .deskGapRow[data-gap-key="prop.黄铜钥匙"]');
    await row.waitFor({ timeout: 3000 });
    ok((await row.innerText()).includes("上次失败"), "先显示上次失败");
    await row.locator('[data-action="material-gap-gen"]').click();
    await page.waitForTimeout(400);
    const state = await page.evaluate(() => {
      const node = window.telaCanvas.getBoard().nodes.find((n) => n.materialKey === "mat:story:prop.黄铜钥匙");
      return node ? { failed: node.failed, status: node.status, msg: node.msg } : null;
    });
    ok(state, "素材节点仍在");
    eq(state.failed, undefined, "失败标记已清");
    eq(state.status, undefined, "失败状态已清");
    eq(state.msg, "待运行", "节点标记待运行");
    const text = await page.locator('#cards .deskGapRow[data-gap-key="prop.黄铜钥匙"]').innerText();
    ok(text.includes("待运行") && text.includes("去运行"), `缺口行改为待运行 (${text})`);
  }, {
    width: 1440,
    height: 900,
    nodes: [
      {
        id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
        script: "雨夜。",
        md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：道具·黄铜钥匙｜必需｜参考\n\n钥匙在掌心转动。",
        assets: [{
          key: "prop.黄铜钥匙", role: "道具", name: "黄铜钥匙", aliases: [], requirement: "必需",
          generate: { kind: "image", prompt: "铜钥匙特写" },
        }],
      },
      {
        id: "matnode", k: "image", x: 1200, y: 260, links: [], p: {},
        materialKey: "mat:story:prop.黄铜钥匙", failed: true, status: "failed", msg: "上次失败",
      },
    ],
  });

  await caseRun("创作台菜单支持键盘上下移动", async (page) => {
    await page.locator("#cards .deskPanel").waitFor({ timeout: 5000 });
    await page.locator("#cards .deskManualCreate").click();
    await page.locator("#deskMenu").waitFor({ state: "visible", timeout: 3000 });
    const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim() || "");
    eq(await focused(), "剧本卡", "打开菜单聚焦第一项");
    await page.keyboard.press("ArrowDown");
    eq(await focused(), "分镜卡", "ArrowDown 移到第二项");
    await page.keyboard.press("ArrowUp");
    eq(await focused(), "剧本卡", "ArrowUp 回到第一项");
  }, {
    nodes: [{ id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskInput: "" }],
  });

  await caseRun("剧本编辑卡限高，语言/备注/排序都收进更多", async (page) => {
    await page.locator('#cards [data-action="script-edit"]').click();
    await page.locator("#cards .scriptDocEdit").waitFor({ timeout: 3000 });
    const card = await page.locator("#cards .scriptCard").boundingBox();
    ok(card.height <= 600, `编辑卡高度 ${card.height}px`);
    const block = await page.locator("#cards .scriptBlockEdit").first().boundingBox();
    ok(block.height <= 110, `单块高度 ${block.height}px`);
    const head = await page.locator("#cards .scriptBlockHead").first().boundingBox();
    ok(head.width <= block.width + 1, `块头不超出卡片 (${head.width} / ${block.width})`);
    eq(await page.locator('#cards [data-change="script-block-lang"]').first().isVisible(), false, "语言收进更多");
    eq(await page.locator("#cards .scriptBlockNote").first().isVisible(), false, "备注收进更多");
    eq(await page.locator("#cards .scriptBlockTools button").first().isVisible(), false, "排序收进更多");
    await page.locator("#cards .scriptBlockMore > summary").first().click();
    await page.waitForTimeout(150);
    const tools = page.locator("#cards .scriptBlockTools").first();
    eq(await tools.locator("button").count(), 3, "更多里保留上移/下移/删除");
    const toolBox = await tools.boundingBox();
    ok(toolBox.x >= block.x - 1 && toolBox.x + toolBox.width <= block.x + block.width + 1,
      `排序按钮不裁切 (${toolBox.x}..${toolBox.x + toolBox.width} / ${block.x}..${block.x + block.width})`);
  }, {
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "场 1｜内景·站台·夜\n\n空站台。\n林默（低声）：这班车……不是末班车吗？\n音效：远处轨道传来震动。",
    }],
  });

  await caseRun("素材缺口面板可展开收起，且有生成/素材库/上传/跳过与回到分镜", async (page) => {
    await page.locator("#cards .deskGapPanel").waitFor({ timeout: 5000 });
    eq(await page.locator("#cards .deskGapRow").count(), 0, "缺口面板默认收起");
    await page.locator('#cards [data-action="desk-gap-toggle"]').click();
    await page.locator("#cards .deskGapRow").first().waitFor({ timeout: 3000 });
    const row = page.locator("#cards .deskGapRow").first();
    const labels = (await row.locator("button").allInnerTexts()).join("/");
    ok(labels.includes("生成") && labels.includes("素材库") && labels.includes("上传") && labels.includes("跳过"), `四态按钮 ${labels}`);
    eq(await page.locator('#cards [data-action="desk-gap-back"]').count(), 1, "有回到分镜");
    await row.locator('[data-action="desk-gap-skip"]').click();
    await page.waitForTimeout(200);
    eq(await page.locator("#cards .deskGapRow.skipped").count(), 1, "跳过状态可见");
    await page.locator("#cards .deskGapRow.skipped [data-action='desk-gap-restore']").click();
    await page.waitForTimeout(200);
    eq(await page.locator("#cards .deskGapRow.skipped").count(), 0, "可以恢复");
    await page.locator("#cards .deskGapRow").first().locator('[data-action="desk-gap-library"]').click();
    await page.locator("#toast").filter({ hasText: "没有同名素材" }).waitFor({ timeout: 3000 });
    await page.locator('#cards [data-action="desk-gap-toggle"]').click();
    await page.waitForTimeout(150);
    eq(await page.locator("#cards .deskGapRow").count(), 0, "可再次收起缺口面板");
  }, {
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜。",
      md: "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 键：S1\n- 素材：场景·站台｜必需｜参考；角色·林默｜必需｜参考\n\n空站台全景。",
      assets: [{ key: "loc.站台", role: "场景", name: "站台", requirement: "必需" }],
    }],
  });

  await caseRun("剧本与素材是独立节点，素材动作与品类菜单齐全", async (page) => {
    // 新架构：创作台是普通画布节点，台内卡渲染在创作台节点内部；卡片仍是独立节点，
    // 保留自己的 ID、归属与连线，移到画布后才成为 #cards 下的 article。
    const desk = page.locator("#cards article.story");
    await desk.waitFor({ timeout: 5000 });
    const scriptCard = desk.locator('[data-desk-type="script"]');
    await scriptCard.waitFor({ timeout: 3000 });
    const scriptId = await scriptCard.getAttribute("id");
    ok(Boolean(scriptId), "台内剧本卡保留节点 ID");
    eq(await page.locator("#cards article.script").count(), 0, "台内剧本卡不重复成为画布节点");
    eq(await scriptCard.getAttribute("data-docked"), "node", "台内卡沿用 node 标记");
    ok((await scriptCard.locator(".deskCardHead").innerText()).includes("剧本"), "卡头标题是剧本");
    eq(await scriptCard.locator(".deskNodeMenu").count(), 1, "卡头保留节点菜单");
    const graph = await page.evaluate((id) => {
      const board = window.telaCanvas.getBoard();
      const node = board.nodes.find((n) => n.id === id);
      return { owner: node.owner, links: node.links, script: node.script, story: board.nodes.find((n) => n.k === "story").id };
    }, scriptId);
    eq(graph.owner, graph.story, "台内剧本卡归属创作台");
    eq(JSON.stringify(graph.links), JSON.stringify([graph.story]), "台内剧本卡保留与创作台的连线");

    const assetHead = desk.locator(".deskAssetCard .deskCardHead");
    eq(await assetHead.locator("strong").first().innerText(), "素材", "卡片标题是素材");
    eq(await assetHead.locator(".deskSource").innerText(), "本地", "来源徽标不再重复素材");
    eq(await desk.locator(".deskAssetRow").first().locator("button").count(), 2, "素材行有补进分镜与移除");
    ok((await desk.locator(".deskAssetRow").first().innerText()).includes("补进分镜"), "有补进分镜动作");
    await desk.locator(".deskAssetCard [data-action='desk-add-menu']").click();
    const menu = page.locator("#deskMenu");
    await menu.waitFor({ state: "visible", timeout: 3000 });
    const items = (await menu.locator("button").allInnerTexts()).map((text) => text.trim()).join("/");
    eq(items, "图像/视频/音频/文本/3D", "添加素材菜单覆盖五类");
    await page.keyboard.press("Escape");

    // 移到画布：同一节点变成 #cards 下的 article，ID/归属/连线/内容不变。
    await scriptCard.locator("[data-action='desk-place']").click();
    await page.locator("#cards > article.script").waitFor({ timeout: 3000 });
    eq(await page.locator("#cards > article.script").getAttribute("id"), scriptId, "移出后仍是同一节点 ID");
    eq(await desk.locator('[data-desk-type="script"]').count(), 0, "移出后台内不再有剧本卡");
    eq(await page.locator("#cards article.script > .title").isVisible(), false, "节点外层标题不重复");
    ok((await page.locator("#cards > article.script .deskCardHead").innerText()).includes("剧本"), "画布卡头标题是剧本");
    const moved = await page.evaluate((id) => {
      const node = window.telaCanvas.getBoard().nodes.find((n) => n.id === id);
      return { owner: node.owner, links: node.links, script: node.script };
    }, scriptId);
    eq(moved.owner, graph.owner, "移出后归属不变");
    eq(JSON.stringify(moved.links), JSON.stringify(graph.links), "移出后连线不变");
    eq(moved.script, graph.script, "移出后内容不变");

    // 收回：回到创作台节点内部，数据仍然不变。
    await page.locator("#cards > article.script [data-action='desk-place']").click();
    await desk.locator('[data-desk-type="script"]').waitFor({ timeout: 3000 });
    eq(await desk.locator('[data-desk-type="script"]').getAttribute("id"), scriptId, "收回后仍是同一节点 ID");
    eq(await page.locator("#cards article.script").count(), 0, "收回后不再占用画布 article");
    const back = await page.evaluate((id) => {
      const node = window.telaCanvas.getBoard().nodes.find((n) => n.id === id);
      return { owner: node.owner, links: node.links, script: node.script };
    }, scriptId);
    eq(back.owner, graph.owner, "收回后归属不变");
    eq(JSON.stringify(back.links), JSON.stringify(graph.links), "收回后连线不变");
    eq(back.script, graph.script, "收回后内容不变");
  }, {
    nodes: [{
      id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
      script: "雨夜。", md: "", assets: [{ key: "loc.站台", role: "场景", name: "站台", requirement: "必需" }],
    }],
  });

  await caseRun("工作空间卡片网格、弹窗重命名与删除", async (page) => {
    await page.locator("#boards").click();
    await page.locator(".wsGrid").waitFor({ timeout: 4000 });
    eq(await page.locator(".wsCard").count(), 3, "工作空间以卡片网格列出");
    ok((await page.locator(".wsCard").first().innerText()).includes("创作台"), "卡片显示类型元数据");
    ok((await page.locator(".wsCard").first().innerText()).includes("个节点"), "卡片显示节点数");
    await page.locator(".wsCard").nth(1).locator(".wsMore").click();
    await page.locator(".wsCard").nth(1).locator('[data-action="rename-board"]').click();
    await page.locator("#boardDialog").waitFor({ state: "visible", timeout: 3000 });
    await page.locator("#boardNameInput").fill("海边广告片 · 改名");
    await page.locator('[data-action="rename-board-confirm"]').click();
    await page.waitForTimeout(300);
    ok((await page.locator(".wsGrid").innerText()).includes("海边广告片 · 改名"), "弹窗重命名生效");

    await page.locator(".wsCard").nth(2).locator(".wsMore").click();
    await page.locator(".wsCard").nth(2).locator('[data-action="delete-board"]').click();
    await page.locator("#boardDialog").waitFor({ state: "visible", timeout: 3000 });
    const dialog = await page.locator("#boardDialog").innerText();
    ok(dialog.includes("个节点") && dialog.includes("张卡片"), "删除确认列出节点与卡片数");
    await page.locator('[data-action="delete-board-confirm"]').click();
    await page.waitForTimeout(300);
    eq(await page.locator(".wsCard").count(), 2, "确认后删除工作空间");
  }, {
    nodes: [],
    setup: async (page) => {
      await page.addInitScript(() => localStorage.setItem("telaBoards", JSON.stringify({
        index: 0,
        boards: [
          { title: "雨夜地铁 · 创作台", x: 0, y: 0, z: 1, nodes: [{ id: "s", k: "story", x: 0, y: 0, links: [], p: {}, deskSkeleton: true, deskSent: true }] },
          { title: "海边广告片 · 创作台", x: 0, y: 0, z: 1, nodes: [] },
          { title: "角色设定测试", x: 0, y: 0, z: 1, nodes: [] },
        ],
      })));
    },
  });

  await caseRun("最后一个工作空间不可删除", async (page) => {
    await page.locator("#boards").click();
    await page.locator(".wsCard").first().locator(".wsMore").click();
    await page.locator(".wsCard").first().locator('[data-action="delete-board"]').click();
    await page.locator("#boardDialog").waitFor({ state: "visible", timeout: 3000 });
    ok((await page.locator("#boardDialog").innerText()).includes("至少保留一个工作空间"), "保护提示可见");
    eq(await page.locator('[data-action="delete-board-confirm"]').isDisabled(), true, "最后一个工作空间删除按钮禁用");
    await page.locator('#boardDialog .dialogActions [data-action="close-dialog"]').click();
  }, { nodes: [] });

  await caseRun("剧本按场阅读，编辑块并把转场留在场尾", async (page) => {
    await page.locator("#cards .scriptCard").waitFor({ timeout: 5000 });
    eq(await page.locator("#cards .scriptSceneRead").count(), 2, "阅读按场分节");
    ok(
      (await page.locator("#cards .scriptSceneTitle").first().innerText()).includes("场 1 · 内景 · 站台 · 夜"),
      "场头显示场号、地点与时间",
    );
    eq(
      await page.locator("#cards .scriptDialogue .scriptSpeaker").first().innerText(),
      "林默（低声）",
      "对白带说话人",
    );
    eq(
      await page.locator("#cards .scriptDialogue .scriptLine").first().innerText(),
      "I thought you'd be gone.",
      "对白单独成行",
    );
    const reading = await page.locator("#cards .scriptBody").innerText();
    ok(!reading.includes("说话人") && !reading.includes("对白"), "阅读不显示字段名");

    await page.locator('#cards [data-action="script-edit"]').click();
    await page.locator("#cards .scriptSceneEdit").first().waitFor({ timeout: 3000 });
    eq(await page.locator("#cards .scriptSceneEdit").count(), 2, "编辑按场列出块");

    const transition = page.locator('#cards .scriptBlockEdit[data-type="transition"]').first();
    eq(
      await transition.locator('[data-change="script-block-type"]').inputValue(),
      "transition",
      "转场块类型正确",
    );
    await transition.locator(".scriptBlockMore > summary").click();
    await transition.locator('[data-action="script-block-move"][data-arg="up"]').click();
    await page.locator("#toast").filter({ hasText: "场尾" }).waitFor({ timeout: 3000 });
    const lastType = await page
      .locator("#cards .scriptSceneEdit")
      .first()
      .locator(".scriptBlockEdit")
      .last()
      .locator('[data-change="script-block-type"]')
      .inputValue();
    eq(lastType, "transition", "转场自动回到场尾");

    const firstScene = page.locator("#cards .scriptSceneEdit").first();
    await firstScene
      .locator(".scriptBlockEdit")
      .first()
      .locator('[data-input="script-block"][data-prop="content"]')
      .fill("雨刷停了。");
    const before = await firstScene.locator(".scriptBlockEdit").count();
    await firstScene.locator('[data-action="script-add-block"][data-arg="dialogue"]').click();
    eq(await firstScene.locator(".scriptBlockEdit").count(), before + 1, "可以增加块");

    await page.locator('#cards [data-action="script-save"]').click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => {
      const n = window.telaCanvas.getBoard().nodes.find((x) => x.id === "story");
      return {
        script: n.script,
        scenes: n.scriptDoc.scenes.length,
        last: n.scriptDoc.scenes[0].blocks.at(-1).type,
        dialogue: n.scriptDoc.scenes[0].blocks.find((block) => block.type === "dialogue")?.content,
      };
    });
    eq(after.scenes, 2, "scriptDoc 保留两场");
    eq(after.last, "transition", "保存后转场仍在场尾");
    eq(after.dialogue, "I thought you'd be gone.", "结构保留对白");
    ok(after.script.includes("雨刷停了。"), "正文写回 story.script");
    ok(after.script.includes("I thought you'd be gone."), "对白同步写回纯文本");
    ok((await page.locator("#cards .scriptBody").innerText()).includes("雨刷停了。"), "保存后回到阅读");
  }, {
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      deskSkeleton: true,
      deskSent: true,
      script: [
        "场 1｜内景·站台·夜",
        "摘要：雨夜，林默在站台等车。",
        "",
        "△ 雨刷扫过玻璃。",
        "林默（低声）：I thought you'd be gone.",
        "音效：远处列车进站。",
        "转场：切至站台外。",
        "",
        "场 2｜外景·站台外·清晨",
        "他抬头看向电子屏。",
      ].join("\n"),
    }],
  });

  await caseRun("图片缩略图双击放大、滚轮拖动与键盘切换", async (page) => {
    const view = await page.evaluate(() => {
      const board = window.telaCanvas.getBoard();
      return { z: board.z, x: board.x, y: board.y };
    });
    await page.locator("#img1 img.media").dblclick();
    eq(await page.locator("#zoomLayer").isVisible(), true, "画布内浮层打开");
    const fitted = await page.locator("#zoomImage").evaluate((img) => img.style.transform);
    ok(/scale\(/.test(fitted), "打开后适应窗口");
    const box = await page.locator("#zoomCanvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(150);
    const afterWheel = await page.evaluate(() => {
      const board = window.telaCanvas.getBoard();
      return {
        z: board.z,
        x: board.x,
        y: board.y,
        transform: document.querySelector("#zoomImage").style.transform,
        meta: document.querySelector("#zoomMeta").textContent,
      };
    });
    eq(afterWheel.z, view.z, "放大时滚轮不缩放画布");
    eq(afterWheel.x, view.x, "滚轮不横向平移画布");
    eq(afterWheel.y, view.y, "滚轮不纵向平移画布");
    ok(afterWheel.transform !== fitted, "滚轮放大了图片");
    ok(afterWheel.meta.includes("·"), "状态栏显示张数与比例");

    await page.mouse.move(box.x + 300, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 380, box.y + 340, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(120);
    const afterDrag = await page.evaluate(() => {
      const board = window.telaCanvas.getBoard();
      return { x: board.x, y: board.y, transform: document.querySelector("#zoomImage").style.transform };
    });
    eq(afterDrag.x, view.x, "拖动不横向平移画布");
    eq(afterDrag.y, view.y, "拖动不纵向平移画布");
    ok(afterDrag.transform !== afterWheel.transform, "拖动平移了图片");

    await page.locator('[data-action="zoom-reset"]').click();
    ok(
      /scale\(1\)$/.test(await page.locator("#zoomImage").evaluate((img) => img.style.transform)),
      "复位到 100%",
    );
    await page.locator('[data-action="zoom-fit"]').click();
    ok(
      (await page.locator("#zoomMeta").innerText()).includes("339%"),
      "适应窗口重新计算比例",
    );
    await page.keyboard.press("Escape");
    eq(await page.locator("#zoomLayer").isVisible(), false, "Esc 关闭浮层");

    await page.locator("#v1 .pictures img").first().dblclick();
    eq(await page.locator("#zoomMeta").innerText(), "1 / 2 · 800%", "参考组从第一张开始");
    const firstSrc = await page.locator("#zoomImage").getAttribute("src");
    await page.keyboard.press("ArrowRight");
    const secondSrc = await page.locator("#zoomImage").getAttribute("src");
    ok(secondSrc !== firstSrc, "方向键切换同组图片");
    eq(await page.locator("#zoomMeta").innerText(), "2 / 2 · 800%", "切到第二张");
    await page.mouse.click(box.x + 20, box.y + 20);
    await page.waitForTimeout(100);
    eq(await page.locator("#zoomLayer").isVisible(), false, "点击遮罩关闭");

    await page.locator("#img1 img.media").dblclick();
    await page.locator('[data-action="zoom-close"]').click();
    eq(await page.locator("#zoomLayer").isVisible(), false, "关闭按钮生效");
  }, {
    nodes: [
      { id: "f1", k: "file", x: 40, y: 96, links: [], p: {}, path: "ref.png", url: TINY },
      { id: "f2", k: "file", x: 40, y: 400, links: [], p: {}, path: "next.png", url: TINY2 },
      {
        id: "v1", k: "video", x: 460, y: 96, links: ["f1", "f2"],
        p: { aspect: "16:9", mp: "0.5", seconds: 5 }, url: TINY, path: "out.mp4",
      },
      {
        id: "img1", k: "image", x: 1120, y: 96, links: [], url: BIG_IMAGE, path: "out.png",
        completed: true, p: { aspect: "16:9", megapixels: "4mp" },
      },
    ],
  });

  await caseRun("节点选择器按工作流分组，插入即带预设", async (page) => {
    const picker = page.locator("#nodePicker");
    await page.locator('[data-action="menu"]').click();
    await picker.locator('[data-action="picker-group"]').first().waitFor({ timeout: 5000 });
    eq((await picker.locator('[data-action="insert-node"][data-arg="story"]').innerText()).trim(), "创作台", "创作台与新建节点同名");
    eq(await picker.locator('[data-action="insert-node"][data-arg="story"]').count(), 1, "选择器保留创作台入口");
    ok(!(await picker.innerText()).includes("AI 创作"), "旧名 AI 创作 已统一");
    eq(await picker.locator('[data-action="insert-node"][data-arg="video"]').count(), 0, "视频不再单列入口");
    eq(await picker.locator('[data-action="picker-group"][data-arg="video"]').count(), 1, "视频收进分组");
    await picker.locator('[data-action="picker-group"][data-arg="video"]').click();
    eq((await picker.locator(".pickerTitle").innerText()).trim(), "Tela 视频 · 选择工作流", "分组内显示标题");
    eq(await picker.locator('[data-action="insert-node"]').count(), 7, "列出 7 个官方视频工作流");
    await picker.locator('[data-action="picker-back"]').click();
    eq(await picker.locator('[data-action="picker-group"][data-arg="video"]').count(), 1, "可返回一级列表");
    await picker.locator('[data-action="picker-group"][data-arg="video"]').click();
    await picker.locator('button[data-workflow="video/fl2va"]').click();
    await page.waitForTimeout(300);
    const added = await page.evaluate(() => {
      const n = window.telaCanvas.getBoard().nodes.at(-1);
      return {
        id: n.id,
        k: n.k,
        mode: n.p.video_submode,
        current: document.querySelector("#cards article.current")?.id === n.id,
      };
    });
    eq(added.k, "video", "插入视频节点");
    eq(added.mode, "fl2va", "按所选工作流预设参数");
    eq(added.current, true, "插入后选中新节点");
    await page.locator(`[id="${added.id}"] [data-action=details]`).click();
    const select = page.locator('aside select[data-change="workflow"]');
    await select.waitFor({ timeout: 5000 });
    eq(await select.inputValue(), "video/fl2va", "属性栏显示当前工作流");
    await select.selectOption("video/extend");
    await page.waitForTimeout(300);
    eq(
      await page.evaluate((id) => window.telaCanvas.getNode(id).p.video_submode, added.id),
      "extend",
      "属性栏切换工作流",
    );
    ok((await page.locator(`[id="${added.id}"] .titles b`).innerText()).includes("视频续写"), "卡片标题跟随工作流");
  });

  await caseRun("Ctrl 多选后一次删除，撤销恢复", async (page) => {
    const button = page.locator("#deleteSelected");
    eq(await button.isHidden(), true, "未多选时不显示删除按钮");
    const before = await page.evaluate(() => window.telaCanvas.getBoard().nodes.length);
    await page.keyboard.down("Control");
    await page.locator("#s1 .title").click({ position: { x: 55, y: 12 } });
    await page.locator("#h1 .title").click({ position: { x: 55, y: 12 } });
    await page.keyboard.up("Control");
    await page.waitForTimeout(250);
    eq(await button.isVisible(), true, "多选后出现删除按钮");
    ok((await button.getAttribute("title")).includes("2 个节点"), "按钮说明删除数量");
    await button.click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => ({
      count: window.telaCanvas.getBoard().nodes.length,
      gone: !window.telaCanvas.getNode("s1") && !window.telaCanvas.getNode("h1"),
    }));
    eq(after.count, before - 2, "一次删除两个节点");
    eq(after.gone, true, "删除的正是所选节点");
    await page.locator('nav [data-action="undo"]').click();
    await page.waitForTimeout(300);
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.length), before, "撤销恢复节点");
  });

  await caseRun("服务灯显示 Tela 连接状态", async (page) => {
    await page.locator("#health .dot").waitFor({ timeout: 5000 });
    eq(
      await page.evaluate(() => document.querySelector("#health .dot").classList.contains("online")),
      true,
      "Tela 已连接时为在线",
    );
    ok((await page.locator("#health").innerText()).includes("0.4.15-test"), "顶栏显示 Studio 版本");
    await page.locator("#health").click();
    await page.locator(".serviceCheck .svcDot").first().waitFor({ timeout: 5000 });
    eq(await page.locator(".serviceCheck .svcDot").count(), 1, "仅显示 Tela 状态灯");
    eq(await page.locator("#mieState,#comfyState").count(), 0, "无旧引擎状态");
  });

  await caseRun("图片 / Mie / 角色替换卡都不再带提示词与导入参考，只走端口", async (page) => {
    eq(await page.locator("#mie1 .run").count(), 0, "旧预览节点不能提交");
    for (const id of ["pic", "swap1"]) {
      const card = page.locator("#" + id);
      await card.waitFor({ timeout: 5000 });
      eq(await card.locator("textarea, .inlinePrompt").count(), 0, `${id} 没有卡内提示词输入框`);
      eq(await card.locator('.drop [data-action="pick"]').count(), 0, `${id} 没有卡内导入参考按钮`);
      ok((await card.innerText()).includes("生成结果将在这里显示"), `${id} 空态只保留结果占位`);
      eq(await card.locator('[data-action="run"]').count(), 1, `${id} 保留运行按钮`);
    }
    const pic = page.locator("#pic");
    await pic.locator('[data-action="run"]').click();
    await page.waitForTimeout(300);
    ok(
      (await page.locator("#toast").innerText()).includes("接一个提示词节点"),
      "缺提示词时提示从端口接入",
    );
    ok(
      (await pic.locator(".validationHint").innerText()).includes("接一个提示词节点"),
      "图片卡校验文案改为接线提示",
    );
  }, {
    nodes: [
      { id: "pic", k: "image", x: 80, y: 120, links: [], p: { image_submode: "inpaint", aspect: "16:9", megapixels: 4 } },
      { id: "mie1", k: "mie", x: 520, y: 120, links: [], p: { aspect: "16:9", mp: 0.5, frames: 107 } },
      { id: "swap1", k: "swap", x: 960, y: 120, links: [], p: {} },
    ],
  });

  await caseRun("视频卡不显示提示词，缺提示词给出接线提示", async (page) => {
    const withPrompt = page.locator("#vid");
    const bare = page.locator("#vid2");
    await withPrompt.waitFor({ timeout: 5000 });
    eq(await withPrompt.locator("textarea, .inlinePrompt").count(), 0, "视频卡没有提示词输入框");
    eq(await bare.locator("textarea, .inlinePrompt").count(), 0, "空态视频卡也没有提示词框");
    eq(
      (await withPrompt.innerText()).includes("SECRET_PROMPT_XYZ"),
      false,
      "视频卡一个字也不显示提示词",
    );
    ok((await withPrompt.innerText()).includes("生成结果将在这里显示"), "空态只保留结果占位");
    await bare.locator('[data-action="run"]').click();
    await page.waitForTimeout(300);
    ok(
      (await page.locator("#toast").innerText()).includes("接一个提示词节点，或从分镜节点生成"),
      "缺提示词语义改为接线提示",
    );
    ok(
      (await bare.locator(".validationHint").innerText()).includes("接一个提示词节点"),
      "卡内提示不再指向输入框",
    );
    eq(await bare.locator(".inlinePrompt").count(), 0, "校验后仍不出现提示词输入框");
  }, {
    nodes: [
      { id: "t1", k: "text", x: 40, y: 96, links: [], p: {}, text: "SECRET_PROMPT_XYZ" },
      {
        id: "vid", k: "video", x: 520, y: 96, links: ["t1"],
        p: { aspect: "16:9", mp: "0.5", seconds: 5 },
      },
      {
        id: "vid2", k: "video", x: 520, y: 420, links: [],
        p: { aspect: "16:9", mp: "0.5", seconds: 5 },
      },
    ],
  });

  await caseRun("AI 创作卡把托管与场景按钮并进底部主操作行", async (page) => {
    await page.locator("#story").waitFor({ timeout: 5000 });
    const row = await page.evaluate(() => {
      const card = document.getElementById("story");
      const flow = card.querySelector(".prepFlow");
      const buttons = [...flow.querySelectorAll("button")];
      const tops = buttons.map((button) => Math.round(button.getBoundingClientRect().top));
      return {
        labels: buttons.map((button) => button.textContent.trim()),
        sameRow: Math.max(...tops) - Math.min(...tops) <= 2,
        auto: flow.querySelectorAll('[data-work="auto"]').length,
        scene: flow.querySelectorAll('[data-work="scene"]').length,
        wholeCardAuto: card.querySelectorAll('[data-work="auto"]').length,
        wholeCardScene: card.querySelectorAll('[data-work="scene"]').length,
        audit: [...card.querySelectorAll("details > summary")].some((s) => s.textContent.includes("托管与审核")),
        gates: card.querySelectorAll('details [data-change="node-bool"][data-prop="shotGate"]').length,
      };
    });
    ok(!row.labels.includes("启动托管") && row.labels.includes("搭建场景"), "只保留手动操作");
    eq(row.labels[0], "生成分镜", "分镜操作仍在最前");
    eq(row.labels[1], "生成分镜节点", "第二个仍是分镜节点");
    ok(row.labels[2].startsWith("一致性检查"), "第三个仍是一致性检查");
    eq(row.sameRow, true, "五个按钮排在同一行");
    ok(!row.labels.includes("批准并继续"), "未托管时不显示托管状态操作");
    eq(row.auto, 0, "隐藏托管入口");
    eq(row.scene, 1, "搭建场景只有一个入口");
    eq(row.wholeCardAuto, 0, "卡内没有重复的启动托管");
    eq(row.wholeCardScene, 1, "卡内没有重复的搭建场景");
    eq(row.audit, true, "托管与审核折叠区保留");
    eq(row.gates, 1, "审核开关仍在折叠区里");
  }, {
    prefs: { managedEntry: "on" },
    nodes: [{
      id: "story",
      k: "story",
      x: 40,
      y: 96,
      links: [],
      p: {},
      md: STORY_MD,
      assets: [
        {
          key: "char.林默",
          role: "角色",
          name: "林默",
          aliases: ["阿默"],
          brief: "黑短发、深灰长风衣",
          views: ["正", "侧"],
          requirement: "必需",
          generate: { kind: "image", prompt: "灰底三视图" },
        },
        {
          key: "loc.s1",
          role: "场景",
          name: "S1 站台",
          aliases: ["站台"],
          brief: "顶灯冷白",
          views: ["全景"],
          requirement: "必需",
          generate: null,
        },
      ],
    }],
  });

  await caseRun("提示词弹窗：两个页签一份草稿，扩写→结构化→应用不关窗", async (page) => {
    await page.route("**/tools/config", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ base: "http://127.0.0.1:8181/v1", model: "local-test", hasKey: true }),
      }),
    );
    await page.route("**/tools/write", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          prompt:
            "雨夜，穿荧光雨衣的外卖员在楼下等客户开门，右手提着餐袋，左手按了两次门铃。\n补：陈设=单元门；光=暖黄门灯",
        }),
      }),
    );

    const card = page.locator("#wr");
    await card.waitFor({ timeout: 5000 });
    await card.locator('[data-action="write-prompt"][data-method="structure"]').click();
    const dialog = page.locator("dialog[open]");
    await dialog.waitFor({ timeout: 5000 });

    eq(await dialog.locator("#writerTabs button").count(), 2, "扩写与结构化在同一弹窗的两个页签");
    const structureTab = dialog.locator('#writerTabs button[data-step="structure"]');
    eq(await structureTab.getAttribute("aria-pressed"), "true", "六段结构入口直接落在结构化页签");
    const draft = dialog.locator("#draft");
    ok((await draft.inputValue()).includes("subject_definitions:"), "结构化页签预填六段草稿");

    await dialog.locator("#applyDraft").click();
    await page.waitForTimeout(200);
    ok(await dialog.isVisible(), "应用后弹窗不关闭");
    eq(await dialog.locator("#applyDraft").textContent(), "已应用", "应用后按钮标记已应用");
    ok(
      (await page.evaluate(() => window.telaCanvas.getNode("wr").text)).includes("subject_definitions:"),
      "应用把六段草稿写回节点",
    );

    await dialog.locator('#writerTabs button[data-step="expand"]').click();
    const kept = await draft.inputValue();
    ok(kept.includes("subject_definitions:"), "切页签保留同一份草稿");

    await draft.fill("雨夜，外卖员在楼下等客户开门");
    await dialog.locator("#aiGo").click();
    await page.waitForFunction(
      () => document.querySelector("#draft")?.value.includes("荧光雨衣"),
      null,
      { timeout: 8000 },
    );
    ok((await draft.inputValue()).includes("补："), "扩写结果带上补充项");
    const chain = dialog.locator("#writerChain");
    ok(await chain.isVisible(), "扩写成功后出现「接着结构化」");

    await chain.click();
    eq(await structureTab.getAttribute("aria-pressed"), "true", "串联后切到结构化页签");
    ok((await draft.inputValue()).includes("荧光雨衣"), "串联时草稿不丢");

    const before = await page.evaluate(() => window.telaCanvas.getNode("wr").text);
    await draft.fill("no camera movement, cinematic");
    await dialog.locator("#applyDraft").click();
    await page.waitForTimeout(200);
    eq(await page.evaluate(() => window.telaCanvas.getNode("wr").text), before, "error 级问题阻断写回");
    ok((await dialog.locator("#writerLint").textContent()).includes("阻断"), "阻断原因可见");
  }, {
    nodes: [
      { id: "wr", k: "text", x: 60, y: 80, links: [], p: {}, text: "雨夜，外卖员在楼下等客户开门" },
      { id: "wv", k: "video", x: 440, y: 80, links: ["wr"], p: {} },
    ],
  });

  await caseRun("历史面板三视图与资产页分类筛选", async (page) => {
    await page.route(base + "/prod/catalog", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], trash: [] }) }),
    );
    // P2 之前宿主没有 /prod/temp；视图必须降级到同结构的示例数据并标注。
    await page.route(base + "/prod/temp", (route) =>
      route.fulfill({ status: 404, contentType: "application/json", body: "{}" }),
    );
    await page.locator('header [data-action="history-panel"]').click();
    const views = page.locator(".historyView .histViews");
    await views.waitFor({ timeout: 5000 });
    eq(await views.locator("button").count(), 3, "记录 / 资产 / 回收区三个视图");

    await views.locator('[data-action="show-assets"]').click();
    const bar = page.locator(".historyView .assetBar");
    await bar.waitFor({ timeout: 5000 });
    eq(await page.locator(".assetNotice").count(), 1, "未接 /prod/temp 时标注示例数据");
    eq(await page.locator(".assetGroups button").count(), 4, "全部 + 建模 / 图像 / 视频");
    const labels = await page.locator(".assetGroups button").allInnerTexts();
    ok(
      labels.some((t) => t.includes("建模 · 1")) &&
        labels.some((t) => t.includes("图像 · 3")) &&
        labels.some((t) => t.includes("视频 · 2")),
      "分类计数：" + labels.join(" / "),
    );
    eq(await page.locator(".assetCard").count(), 2, "默认只看临时");
    eq((await page.locator(".historyView h3").first().innerText()).trim(), "建模 · 1", "按分类分块");

    await bar.locator("select").selectOption("");
    await page.waitForTimeout(200);
    eq(await page.locator(".assetCard").count(), 6, "全部状态 6 条");
    await page.locator('.assetGroups button[data-arg="video"]').click();
    await page.waitForTimeout(200);
    eq(await page.locator(".assetCard").count(), 2, "视频分类 2 条");
    const badges = await page.locator(".assetCard .assetBadge").allInnerTexts();
    ok(badges.includes("5s") && badges.includes("124 帧"), "视频展示秒数与帧数");
    ok(badges.includes("基础 928x544"), "超分版本显示基础尺寸");

    await views.locator('[data-action="show-records"]').click();
    await page.waitForSelector(".histBar", { timeout: 5000 });
    eq(await page.locator(".histBar").count(), 1, "可回到记录视图");
  }, { nodes: [] });

  await caseRun("资产页读真实 /prod/temp，保留入库展示路径与摘要", async (page) => {
    let kept = false;
    const record = (over = {}) => ({
      id: "tmp_keep01",
      kind: "image",
      state: "temp",
      media: { path: "D:/tmp/img_a.png", ext: ".png", size: 2048, digest: "0123456789abcdef" },
      job: { engine: "studio", state: "done" },
      meta: { size: "1920x1080", aspect: "16:9", megapixels: "2mp", seed: 12 },
      leases: [],
      attempts: 0,
      lastError: null,
      ...over,
    });
    await page.route(base + "/prod/temp", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            record(),
            record({
              id: "tmp_fail01",
              state: "delete_failed",
              lastError: "关闭清理时文件被占用",
              media: { path: "D:/tmp/img_b.png", size: 1024, digest: "fedcba9876543210" },
            }),
            record({
              id: "tmp_pend01",
              kind: "video",
              state: "keep_pending",
              lastError: "磁盘已满",
              media: { path: "D:/tmp/clip.webm", size: 4096, digest: "aaaabbbbccccdddd" },
            }),
          ],
          counts: { image: 2, video: 1, model: 0 },
        }),
      }),
    );
    await page.route(base + "/lib/roots", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(["S:/lib"]) }),
    );
    await page.route(base + "/vault/tree*", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(["shots", "refs"]) }),
    );
    await page.route(base + "/prod/temp/keep", (route) => {
      kept = true;
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          state: "kept",
          item: record({
            state: "kept",
            media: { path: "D:/tmp/img_a.png", size: 2048, digest: "0123456789abcdef" },
            keep: { targetDir: "S:/lib/shots", mediaPath: "S:/lib/shots/img_a.png", digest: "0123456789abcdef" },
          }),
        }),
      });
    });

    await page.locator('header [data-action="history-panel"]').click();
    await page.locator('.histViews [data-action="show-assets"]').click();
    await page.locator(".historyView .assetBar").waitFor({ timeout: 5000 });
    eq(await page.locator(".assetNotice").count(), 0, "接口可用时不再标注示例数据");
    eq(await page.locator(".assetCard").count(), 1, "默认只看临时状态");
    await page.locator('.historyView select[data-change="asset-state"]').selectOption("");
    await page.waitForTimeout(150);
    eq(await page.locator(".assetCard").count(), 3, "全部状态三条");
    const hints = await page.locator(".assetHint").allInnerTexts();
    ok(hints.some((t) => t.includes("关闭清理时文件被占用")), "delete_failed 展示原因");
    ok(hints.some((t) => t.includes("磁盘已满") && t.includes("重试保留")), "keep_pending 展示原因与下一步");

    await page.locator('[data-action="keep-retry"][data-arg="tmp_fail01"]').click();
    const dialog = page.locator("dialog#keep");
    await dialog.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => document.querySelector("#keepRoot")?.options.length > 0);
    await page.locator("#keepFolder").selectOption("shots");
    eq(await page.locator("#keepPath").inputValue(), "S:/lib/shots", "目标路径按素材库根与子目录拼接");
    await page.locator("#keepGo").click();
    await page.waitForFunction(() => (document.querySelector("#keepState")?.textContent || "").includes("已保留"));
    const state = await page.locator("#keepState").innerText();
    ok(state.includes("S:/lib/shots/img_a.png"), "展示入库后的目标路径：" + state);
    const tail = await page.locator("#keepTail").innerText();
    ok(tail.includes("0123456789abcdef".slice(0, 16)), "展示 digest 摘要：" + tail);
    eq(kept, true, "调用了一次 /prod/temp/keep");
    await page.locator("dialog#keep [data-action='close-dialog']").click();
    const keptCard = page.locator(".assetCard", { has: page.locator(".assetKept") }).first();
    const keptText = await keptCard.locator(".assetKept").innerText();
    ok(keptText.includes("S:/lib/shots/img_a.png"), "卡片展示入库后的目标路径：" + keptText);
    ok(keptText.includes("摘要 0123456789ab"), "卡片展示 digest 摘要：" + keptText);
    eq(await keptCard.locator(".assetHint").count(), 0, "已保留卡片不再重复提示");
  }, { nodes: [] });

  await caseRun("保留失败按 403/500 分别提示，500 后卡片落到待归档", async (page) => {
    let calls = 0;
    const item = (state, lastError = null) => ({
      id: "tmp_keep02",
      kind: "image",
      state,
      lastError,
      media: { path: "D:/tmp/img_c.png", size: 512, digest: "abababababababab" },
      job: { engine: "studio", state: "done" },
      meta: null,
      leases: [],
      attempts: state === "keep_pending" ? 1 : 0,
    });
    await page.route(base + "/prod/temp", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ items: [calls === 0 ? item("temp") : item("keep_pending", "校验失败")] }),
      }),
    );
    await page.route(base + "/lib/roots", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(["S:/lib"]) }),
    );
    await page.route(base + "/vault/tree*", (route) =>
      route.fulfill({ contentType: "application/json", body: "[]" }),
    );
    await page.route(base + "/prod/temp/keep", (route) => {
      calls += 1;
      if (calls === 1) {
        route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ detail: "目标目录不在已接入的素材库内" }),
        });
        return;
      }
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ detail: "校验失败", state: "keep_pending" }),
      });
    });

    await page.locator('header [data-action="history-panel"]').click();
    await page.locator('.histViews [data-action="show-assets"]').click();
    await page.locator(".assetCard").first().waitFor({ timeout: 5000 });
    await page.locator('[data-action="keep-asset"]').first().click();
    await page.waitForFunction(() => document.querySelector("#keepRoot")?.options.length > 0);
    await page.locator("#keepGo").click();
    await page.waitForFunction(() => (document.querySelector("#keepState")?.textContent || "").includes("403"));
    ok((await page.locator("#keepState").innerText()).includes("不在已接入的素材库内"), "403 指向素材库目录问题");

    await page.locator("#keepGo").click();
    await page.waitForFunction(() => (document.querySelector("#keepState")?.textContent || "").includes("500"));
    ok((await page.locator("#keepState").innerText()).includes("待归档"), "500 提示已落到待归档");
    await page.locator("dialog#keep [data-action='close-dialog']").click();
    // 记录已从 temp 移到 keep_pending，切到「全部状态」才能看到它。
    await page.locator('.historyView select[data-change="asset-state"]').selectOption("");
    await page.waitForTimeout(300);
    const hint = await page.locator(".assetHint").first().innerText();
    ok(hint.includes("校验失败") && hint.includes("重试保留"), "刷新后卡片展示原因与重试入口：" + hint);
  }, { nodes: [] });

  // ---------- P1 视觉修正回归（22px 字号 / 素材列 / 确认失败 / 越界写入 / 端口态 / 设置三段 / 拖动条） ----------
  const DENSE_MD = [
    "## 镜头 1", "- 时长：5 秒", "- 画幅：16:9", "- 键：S1",
    "- 素材：场景·站台｜必需｜参考；道具·雨伞｜可选｜参考", "",
    "空站台全景，冷白顶灯映在湿地面。", "",
    "## 镜头 2", "- 时长：4 秒", "- 画幅：16:9", "- 键：S2", "- 素材：角色·林默｜必需｜参考", "",
    "中近景，林默攥紧旧车票。", "",
    "## 镜头 3", "- 时长：6 秒", "- 画幅：16:9", "- 键：S3", "", "雨落在旧车票上。", "",
    "## 镜头 4", "- 时长：3 秒", "- 画幅：9:16", "- 键：S4", "", "灯箱熄灭。",
  ].join("\n");
  const denseNodes = (extra = []) => [{
    id: "story", k: "story", x: 40, y: 96, links: [], p: {}, deskSkeleton: true, deskSent: true,
    script: "雨夜，林默在空站台等车。",
    md: DENSE_MD,
    assets: [
      { key: "loc.站台", role: "场景", name: "站台", requirement: "必需" },
      { key: "prop.雨伞", role: "道具", name: "雨伞", requirement: "可选" },
      ...extra,
    ],
  }];
  const styleSize = (page, selector) => page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? parseFloat(getComputedStyle(el).fontSize) : null;
  }, selector);
  const worldScale = (page) => page.evaluate(() => {
    const t = getComputedStyle(document.querySelector("#world")).transform;
    const m = t && t !== "none" ? t.match(/matrix\(([^)]+)\)/) : null;
    return m ? Number(m[1].split(",")[0]) : 1;
  });

  await caseRun("22px 界面字号放大分镜正文与卡标题，85% 缩放后仍无 9–11px 表格文字", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const z = await worldScale(page);
    const body = await styleSize(page, ".deskShotTable tbody td.c-prompt .shotPromptPreview");
    const header = await styleSize(page, ".deskShotTable th.c-prompt");
    const title = await styleSize(page, '#cards [data-desk-type="storyboard"] .deskCardHead strong');
    const action = await styleSize(page, '#cards [data-desk-type="storyboard"] .deskCardFoot button');
    ok(body >= 16, `正文实际字号 ${body}px ≥ 16`);
    ok(header >= 14, `表头实际字号 ${header}px ≥ 14`);
    ok(title >= 18, `卡标题实际字号 ${title}px ≥ 18`);
    ok(action >= 13, `次级动作实际字号 ${action}px ≥ 13`);
    const minTable = await page.evaluate(() => {
      const els = [...document.querySelectorAll(".deskShotTable th, .deskShotTable td, .deskShotTable input, .deskShotTable select, .deskShotTable button, .deskShotTable .deskMatPill")];
      return els.map((el) => parseFloat(getComputedStyle(el).fontSize)).reduce((a, b) => Math.min(a, b), 99);
    });
    ok(minTable * z > 11, `85% 缩放下表格最小字号 ${(minTable * z).toFixed(2)}px，不落在 9–11px`);
    eq(await page.evaluate(() => new Set([...document.querySelectorAll(".deskShotTable tbody tr")].map((tr) => Math.round(tr.getBoundingClientRect().height))).size), 1, "22px 下分镜仍一行一镜、行高一致");
  }, { width: 1600, height: 1000, zoom: 0.85, prefs: { telaSize: "22" }, nodes: denseNodes() });

  await caseRun("16px 时字号保持原密度，不因 22px 规则变松", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    eq(await styleSize(page, ".deskShotTable tbody td.c-prompt .shotPromptPreview"), 13, "16px 正文仍是 13px");
    eq(await styleSize(page, ".deskShotTable th.c-prompt"), 12, "16px 表头仍是 12px");
    eq(await styleSize(page, '#cards [data-desk-type="storyboard"] .deskCardHead strong'), 15, "16px 卡标题仍是 15px");
    const rowHeights = await page.evaluate(() => [...document.querySelectorAll(".deskShotTable tbody tr")].map((tr) => Math.round(tr.getBoundingClientRect().height)));
    eq(new Set(rowHeights).size, 1, `16px 行高一致 ${rowHeights.join("/")}`);
    eq(await page.evaluate(() => getComputedStyle(document.querySelector(".deskShotTable")).minWidth), "660px", "16px 表格最小宽仍是 660px");
  }, { width: 1600, height: 1000, zoom: 0.85, prefs: { telaSize: "16" }, nodes: denseNodes() });

  await caseRun("素材列第一颗 pill 完整、第二项显示 +N 完整提示，单元格不横向溢出", async (page) => {
    await page.locator("#cards .deskShotTable").waitFor({ timeout: 5000 });
    const table = await page.evaluate(() => {
      const cells = [...document.querySelectorAll(".deskShotTable th, .deskShotTable td")];
      const overflow = cells.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className);
      const cell = document.querySelector(".deskShotTable tbody td.c-materials");
      const pill = cell.querySelector(".deskMatPill");
      const more = cell.querySelector(".deskMatMore");
      const cr = cell.getBoundingClientRect();
      const pr = pill.getBoundingClientRect();
      return {
        overflow,
        pill: pill.textContent,
        inside: pr.left >= cr.left - 0.5 && pr.right <= cr.right + 0.5,
        more: more ? { text: more.textContent.trim(), title: more.getAttribute("title") } : null,
      };
    });
    eq(table.overflow.length, 0, `所有 th/td 不横向溢出 ${table.overflow.join(",")}`);
    eq(table.pill, "场景·站台", "素材列第一颗 pill 是第一条素材");
    eq(table.inside, true, "第一颗 pill 完整落在素材单元格内");
    ok(table.more && /^\+\d+$/.test(table.more.text), `第二项以 +N 提示 ${table.more?.text}`);
    ok(table.more && table.more.title.includes("雨伞"), "提示里带完整素材名 " + table.more?.title);
  }, { width: 1024, height: 900, zoom: 0.85, prefs: { telaSize: "22" }, nodes: denseNodes() });

  await caseRun("素材确认失败时弹窗内联报错、禁用确认且不保留旧目标列表", async (page) => {
    await page.locator("#cards .deskAssetCard").waitFor({ timeout: 5000 });
    const before = await page.evaluate(() => window.telaCanvas.getNode("story").md);
    await page.locator("#cards .deskAssetRow").filter({ hasText: "雨伞" }).locator('[data-action="desk-asset-shot"]').click();
    const dialog = page.locator("#assetTarget");
    await dialog.waitFor({ state: "visible", timeout: 3000 });
    eq(await dialog.locator(".assetTargetList").count(), 1, "打开时保留目标镜头列表");
    // 镜头 1 已含雨伞：把已禁用的第一项强行选上，触发重复失败。
    await dialog.locator('input[name="assetTargetShot"][value="0"]').evaluate((el) => { el.disabled = false; el.checked = true; });
    await dialog.locator('[data-action="desk-asset-confirm"]').click();
    await page.locator("#assetTarget .assetTargetError").waitFor({ timeout: 3000 });
    ok((await dialog.locator(".assetTargetError").innerText()).includes("原素材绑定保持不变"), "失败原因内联显示在弹窗里");
    eq(await dialog.locator(".assetTargetList").count(), 0, "失败后不保留旧目标列表");
    eq(await dialog.locator('[data-action="desk-asset-confirm"]').isDisabled(), true, "确认按钮被禁用");
    ok((await dialog.locator('[data-action="desk-asset-confirm"]').innerText()).includes("无法写入"), "确认按钮改成无法写入");
    eq(await page.evaluate(() => window.telaCanvas.getNode("story").md), before, "失败不改写分镜原文");
  }, { width: 1600, height: 1000, nodes: denseNodes() });

  await caseRun("素材确认只改目标镜，其他镜头字节完全一致且不补 ｜1/｜2", async (page) => {
    await page.locator("#cards .deskAssetCard").waitFor({ timeout: 5000 });
    await page.evaluate(() => {
      const story = window.telaCanvas.getNode("story");
      story.assets = [...story.assets, { key: "prop.车票", role: "道具", name: "车票", requirement: "必需" }];
      window.telaCanvas.draw();
    });
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => window.telaCanvas.getNode("story").md);
    await page.locator("#cards .deskAssetRow").filter({ hasText: "车票" }).locator('[data-action="desk-asset-shot"]').click();
    const dialog = page.locator("#assetTarget");
    await dialog.waitFor({ state: "visible", timeout: 3000 });
    await dialog.locator('input[name="assetTargetShot"][value="2"]').check();
    await dialog.locator('[data-action="desk-asset-confirm"]').click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.telaCanvas.getNode("story").md);
    const blocks = (md) => [...md.matchAll(/^## 镜头\s*(\d+)\s*$/gm)].map((m, i, arr) => ({
      no: Number(m[1]),
      text: md.slice(m.index, arr[i + 1]?.index ?? md.length),
    }));
    const b1 = blocks(before);
    const b2 = blocks(after);
    const changed = b1.filter((block) => b2.find((x) => x.no === block.no).text !== block.text).map((block) => block.no);
    eq(changed.join(","), "3", "只有第 3 镜变化");
    ok(b2.find((x) => x.no === 3).text.includes("道具·车票"), "第 3 镜写入车票");
    ok(!/林默#2|站台#2|雨伞#2/.test(after), "其他素材未被补 #2 变体");
  }, { width: 1600, height: 1100, nodes: denseNodes() });

  await caseRun("卡片移出夹取到视口内，端口完整可见且已接入状态跟随真实 links", async (page) => {
    await page.locator('#cards [data-desk-type="script"]').waitFor({ timeout: 5000 });
    await page.locator('#cards [data-desk-type="script"] [data-action="desk-place"]').click();
    await page.waitForTimeout(400);
    const state = await page.evaluate(() => {
      const node = window.telaCanvas.getBoard().nodes.find((n) => n.k === "script" && n.deskPlace === "canvas");
      const el = document.getElementById(node.id);
      const r = el.getBoundingClientRect();
      const ports = [...el.querySelectorAll(".port")].map((p) => {
        const pr = p.getBoundingClientRect();
        return { side: p.classList.contains("in") ? "in" : "out", inside: pr.left >= 0 && pr.top >= 0 && pr.right <= innerWidth && pr.bottom <= innerHeight, hit: document.elementFromPoint(pr.left + pr.width / 2, pr.top + pr.height / 2) === p };
      });
      return { id: node.id, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, links: node.links, ports, inLinked: el.querySelector(".port.in").classList.contains("is-linked") };
    });
    eq(state.inside, true, "移出后整卡在视口内");
    ok(state.ports.some((p) => p.inside && p.hit), "至少一个端口完整可见且可命中");
    eq(state.inLinked, state.links.includes("story"), "已接入状态与真实 links 一致");
    const toggled = await page.evaluate((id) => {
      const node = window.telaCanvas.getNode(id);
      node.links = [];
      window.telaCanvas.draw();
      const off = document.getElementById(id).querySelector(".port.in").classList.contains("is-linked");
      node.links = ["story"];
      window.telaCanvas.draw();
      const on = document.getElementById(id).querySelector(".port.in").classList.contains("is-linked");
      return { off, on };
    }, state.id);
    eq(JSON.stringify(toggled), JSON.stringify({ off: false, on: true }), "links 为空/恢复时端口已接入状态同步");
  }, {
    width: 1280,
    height: 800,
    nodes: denseNodes().map((node) => ({ ...node, x: 1180, y: 700 })),
  });

  await caseRun("外观三段有可见分隔，1024/22px 快捷入口不滚动即可点", async (page) => {
    await page.locator('[data-action="preferences"]').press("Enter");
    await page.locator("#preferences").waitFor({ state: "visible", timeout: 5000 });
    await page.waitForTimeout(300);
    const state = await page.evaluate(() => {
      const app = document.querySelector("#appearance");
      const heads = [...app.querySelectorAll(".prefGroupHead")];
      const buttons = [...app.querySelectorAll(":scope > button")].map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.innerText.trim(), top: r.top, bottom: r.bottom, visible: r.width > 0 && r.height > 0, position: getComputedStyle(el).position };
      });
      return {
        separators: heads.map((h) => getComputedStyle(h).borderTopWidth).slice(1),
        buttons,
        overflowX: app.scrollWidth - app.clientWidth,
        vh: innerHeight,
      };
    });
    ok(state.separators.every((width) => parseFloat(width) > 0), `第 2/3 段有可见分隔线 ${state.separators.join("/")}`);
    eq(state.buttons.length, 2, "保留两个快捷入口");
    ok(state.buttons.every((b) => b.visible && b.top >= 0 && b.bottom <= state.vh), "快捷入口在首屏内可见");
    ok(state.buttons.every((b) => b.position === "sticky"), "快捷入口吸底");
    eq(state.overflowX <= 0, true, "外观页无横向溢出");
  }, { width: 1024, height: 768, prefs: { telaSize: "22" }, nodes: denseNodes() });

  for (const side of ["top", "bottom"]) {
    await caseRun(`工具栏在${side === "top" ? "上" : "下"}方时拖动条中心都能拖`, async (page) => {
      const band = page.locator('#cards [id="story"] .dragBand');
      await band.waitFor({ timeout: 5000 });
      const box = await band.boundingBox();
      const hit = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return { band: Boolean(el?.closest(".dragBand")), id: el?.closest("article")?.id || "" };
      }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      eq(JSON.stringify(hit), JSON.stringify({ band: true, id: "story" }), "拖动条中心命中拖动条");
      const z = await worldScale(page);
      const before = await page.evaluate(() => window.telaCanvas.getNode("story").y);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2 + 80, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(250);
      const after = await page.evaluate(() => window.telaCanvas.getNode("story").y);
      close(after - before, 80 / z, 4, "实际拖动位移接近屏幕 80px");
    }, { prefs: { telaDock: side }, nodes: denseNodes() });
  }

  await caseRun("分镜单镜上限：设置 5 秒后 AI 请求带硬上限并压回超长镜头", async (page) => {
    const control = page.locator('#s .deskComposerFoot select[data-change="shot-max-seconds"]');
    await control.waitFor({ timeout: 5000 });
    eq(await control.inputValue(), "10", "默认上限 10 秒");
    await control.selectOption("5");
    eq(await page.evaluate(() => localStorage.shotMaxSeconds), "5", "上限写入偏好");
    eq(await page.locator('#s .deskComposerFoot select[data-change="shot-max-seconds"]').inputValue(), "5", "重绘后保留 5 秒");

    await page.route("**/tools/config", (route) =>
      route.fulfill({ json: { base: "http://127.0.0.1:11434", model: "local-test" } }),
    );
    const requests = [];
    await page.route("**/prod/ai", (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({
        json: {
          text: [
            "## 镜头 1", "- 时长：8 秒", "- 画幅：16:9", "",
            "雨夜的站台被冷白顶灯照亮，林默拖着旧皮箱向前走。", "",
            "## 镜头 2", "- 时长：4 秒", "- 画幅：16:9", "",
            "林默攥紧旧车票，抬头望向列车进站的方向。",
          ].join("\n"),
        },
      });
    });
    await page.locator('#s [data-input="desk-chat"]').fill("雨中等车");
    await page.locator('#s [data-action="desk-board"]').click();
    await page.locator("#cards .deskShotTable .shotPromptPreview").first().waitFor({ timeout: 15000 });
    const instruction = requests[0]?.instruction || "";
    ok(instruction.includes("每镜时长 2 至 5 秒") && instruction.includes("硬上限"), "请求写明 5 秒硬上限");
    const seconds = await page.evaluate(async () => {
      const { parseStoryboard } = await import("/js/storyboard.js");
      return parseStoryboard(window.telaCanvas.getNode("s").md).map((shot) => shot.seconds);
    });
    eq(JSON.stringify(seconds), JSON.stringify([5, 4]), "超限 8 秒压回 5 秒，4 秒保留");
    eq(await page.locator('#cards [data-desk-type="storyboard"] [data-shot-limit]').innerText(), "单镜 ≤ 5 秒", "分镜卡显示当前上限");
    const values = await page.locator("#cards .deskShotTable .c-seconds input").evaluateAll((els) => els.map((el) => el.value));
    eq(JSON.stringify(values), JSON.stringify(["5", "4"]), "表格时长同步为压回后的值");
    ok((await page.locator("#toast").innerText()).includes("其中 1 镜已按单镜上限 5 秒压回"), "提示已压回的数量");
  }, {
    width: 1440,
    height: 900,
    nodes: [{ id: "s", k: "story", deskSkeleton: true, x: 40, y: 90, links: [], p: {} }],
  });

  await browser.close();
  return counts;
}
