// Day3 usability regression: 1366/1586 layout, inspector density and keyboard paths.
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const TINY =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='90'%3E%3Crect width='160' height='90' fill='%23555'/%3E%3C/svg%3E";

const SCHEMA = {
  aspect: { type: "string", default: "16:9" },
  mp: { type: "string", default: "0.5" },
  seconds: { type: "number", default: 5 },
  frames: { type: "integer", default: 107 },
  video_submode: { type: "string", default: "standard" },
  first_frame_mode: { type: "string", default: "none" },
  steps: { type: "integer", default: 9 },
  seed: { type: "integer", default: 17 },
  cfg: { type: "number", default: 4 },
  sampler: { type: "string", default: "auto" },
  shift: { type: "number", default: 3 },
  denoise: { type: "number", default: 0.3 },
  checkpoint: { type: "string", default: "auto" },
  lora: { type: "string", default: "auto" },
  text_encoder: { type: "string", default: "auto" },
  reference_mode: { type: "string", default: "auto" },
  audio_mode: { type: "string", default: "auto" },
  vram_budget: { type: "number", default: 8 },
  resolution: { type: "integer", default: 1088 },
  target_mp: { type: "number", default: 2 },
  batch_size: { type: "integer", default: 5 },
  out_name: { type: "string", default: "" },
  prompt_neg: { type: "string", default: "" },
};

const nodes = () => [
  {
    id: "p1", k: "text", x: 40, y: 96, links: [], p: {}, note: "", width: 342,
    text: "雨夜的深夜咖啡馆，窗外霓虹被雨水拉长。她坐在靠窗的位置，抬头看向门口。",
  },
  {
    id: "v1", k: "video", x: 452, y: 82, links: ["p1"],
    p: { aspect: "16:9", mp: "0.5", seconds: 5 }, note: "",
    url: TINY, path: "out.mp4", completed: true,
  },
  {
    id: "v2", k: "video", x: 880, y: 82, links: ["p1"],
    p: { aspect: "16:9", mp: "0.5", seconds: 5 }, note: "",
    url: TINY, path: "out2.mp4", completed: true,
  },
  { id: "cut1", k: "cut", x: 1040, y: 60, links: ["v1", "v2"], p: {}, note: "" },
];

export async function runDay3Suite({ base, chromePath }) {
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
  const shotDir = artifactPath("screenshots");
  await mkdir(shotDir, { recursive: true });

  async function open({ width, height, theme = "dark" }) {
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: "zh-CN" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.addInitScript(({ nodes }) => {
      const title = "雨夜咖啡馆 · 镜头 01 · 导演托管 · 第三版合成与超分 · 客户修订终稿";
      localStorage.setItem(
        "telaBoards",
        JSON.stringify({ index: 0, boards: [{ title, x: 30, y: 40, z: 0.86, nodes }] }),
      );
      localStorage.setItem("themeChoice", "dark");
      localStorage.setItem("canvasPalette", "graphite");
      localStorage.setItem("telaDock", "bottom");
    }, { nodes: nodes() });
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await page.evaluate((schema) => {
      window.telaCanvas.statusStore.schema.video = schema;
    }, SCHEMA);
    return { context, page, errors };
  }

  async function caseRun(name, fn, options = {}) {
    counts.cases += 1;
    const { context, page, errors } = await open(options);
    try {
      await fn(page);
      eq(errors.length, 0, `${name} · 无未捕获错误 ${errors.join(" | ")}`);
      console.log(`PASS ${name}`);
    } finally {
      await context.close();
    }
  }

  await caseRun("1366×768 画布、顶栏、检查器与剪辑台无横向溢出", async (page) => {
    await page.locator("#v1 [data-action=details]").click();
    await page.waitForTimeout(500);
    // Stress the device label with a realistic long GPU/VRAM readout.
    await page.evaluate(() => {
      document.querySelector("#stats").innerHTML =
        '<b class="ok">12.3/24 GB</b><span class="extra">RTX 4090 · 62°C · 功耗 350W · 风扇 1800RPM · 驱动 551.23</span><i class="chev">›</i>';
    });
    const m = await page.evaluate(() => {
      const rect = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return [b.left, b.right, b.top, b.bottom];
      };
      const outside = (el) => {
        const b = el.getBoundingClientRect();
        return b.left < -0.5 || b.right > innerWidth + 0.5;
      };
      const header = document.querySelector("header");
      const editor = document.querySelector("aside.editor[data-node]");
      const cut = document.querySelector("#cut1");
      const list = cut?.querySelector(".clipList");
      return {
        viewport: [innerWidth, innerHeight],
        docOverflow: document.documentElement.scrollWidth - innerWidth,
        bodyOverflow: document.body.scrollWidth - innerWidth,
        header: rect(header),
        headerOutside: [...header.querySelectorAll("button")].filter(outside).map((b) => b.textContent.trim()),
        editor: rect(editor),
        editorInside: editor ? !outside(editor) : false,
        editorScroll: editor ? [editor.scrollWidth, editor.clientWidth] : null,
        cut: rect(cut),
        cutScroll: cut ? [cut.scrollWidth, cut.clientWidth] : null,
        listScroll: list ? [list.scrollWidth, list.clientWidth] : null,
        nav: rect(document.querySelector("nav")),
        footer: rect(document.querySelector(".canvasTools footer")),
      };
    });
    eq(m.docOverflow, 0, "页面无横向滚动");
    eq(m.bodyOverflow, 0, "body 无横向滚动");
    eq(m.headerOutside.length, 0, `顶栏按钮均在视口内 ${m.headerOutside.join(" / ")}`);
    eq(m.editorInside, true, `检查器在视口内 ${JSON.stringify(m.editor)}`);
    ok(m.editorScroll[0] <= m.editorScroll[1], `检查器无横向溢出 ${m.editorScroll}`);
    ok(m.cutScroll[0] <= m.cutScroll[1], `剪辑台卡片无横向溢出 ${m.cutScroll}`);
    ok(m.listScroll[0] <= m.listScroll[1], `剪辑列表无横向溢出 ${m.listScroll}`);
    ok(m.nav[0] >= 0 && m.nav[1] <= 1366 && m.nav[3] <= 768, `工具栏在视口内 ${m.nav}`);
    ok(m.footer[0] >= 0 && m.footer[1] <= 1366 && m.footer[3] <= 768, `缩放条在视口内 ${m.footer}`);
    await page.screenshot({ path: artifactPath("screenshots/day3-1366x768.png"), scale: "css" });
  }, { width: 1366, height: 768 });

  await caseRun("1586px 检查器按基础/生成/媒体分页且首屏不再纵向滚动", async (page) => {
    await page.locator("#v1 [data-action=details]").click();
    await page.waitForTimeout(500);
    const m = await page.evaluate(() => {
      const editor = document.querySelector("aside.editor[data-node]");
      const tabs = [...document.querySelectorAll(".tabs button")];
      const sections = [...document.querySelectorAll("#fields section")];
      const visible = [...document.querySelectorAll("#fields [data-find]")].filter((f) => f.offsetParent);
      const basic = sections.find((s) => s.querySelector("h3")?.textContent === "基础");
      const allKeys = [...document.querySelectorAll("#fields [data-key]")].map((f) => f.dataset.key);
      return {
        editorWidth: editor.getBoundingClientRect().width,
        editorScroll: [editor.scrollWidth, editor.clientWidth],
        editorHeight: [editor.scrollHeight, editor.clientHeight],
        tabs: tabs.map((b) => b.textContent.trim()),
        tabRows: new Set(tabs.map((b) => Math.round(b.getBoundingClientRect().top))).size,
        basicFields: basic ? [...basic.querySelectorAll("[data-find]")].length : 0,
        visibleFields: visible.length,
        allKeys,
        sectionNames: sections.map((s) => s.querySelector("h3")?.textContent),
      };
    });
    ok(m.editorWidth >= 340, `宽屏检查器加宽到 ${m.editorWidth}`);
    ok(m.editorScroll[0] <= m.editorScroll[1], `检查器无横向溢出 ${m.editorScroll}`);
    ok(m.editorHeight[0] <= m.editorHeight[1] + 1, `首屏无纵向滚动 ${m.editorHeight}`);
    ok(m.tabs.includes("基础") && m.tabs.includes("生成") && m.tabs.includes("媒体"), m.tabs.join("/"));
    eq(m.tabRows, 1, "页签保持单行");
    ok(m.basicFields <= 8, `基础页签 ${m.basicFields} 项`);
    eq(Object.keys(SCHEMA).every((key) => m.allKeys.includes(key)), true, "所有参数仍在 DOM 中");
    ok(m.sectionNames.includes("生成") && m.sectionNames.includes("媒体"), "分组存在");
    await page.screenshot({ path: artifactPath("screenshots/day3-1586x900.png"), scale: "css" });
    await page.getByRole("button", { name: "生成", exact: true }).click();
    const generated = await page.evaluate(() => ({
      visible: [...document.querySelectorAll("#fields [data-find]")].filter((f) => f.offsetParent)
        .map((f) => f.querySelector("[data-key]")?.dataset.key),
      active: document.querySelector(".tabs .active")?.textContent.trim(),
    }));
    eq(generated.active, "生成", "键盘/点击可切换到生成页签");
    ok(generated.visible.includes("steps") && generated.visible.includes("seed"), "生成参数可见");
  }, { width: 1586, height: 900 });

  await caseRun("Tab 顺序、焦点可见、Esc 关闭弹层与快捷键提示", async (page) => {
    const active = () => page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      return {
        tag: el?.tagName, id: el?.id, cls: el?.className,
        text: el?.textContent?.trim().slice(0, 18),
        outline: style.outlineStyle, width: style.outlineWidth,
      };
    });
    await page.keyboard.press("Tab");
    const first = await active();
    eq(first.tag, "A", "第一个 Tab 到达跳转链接");
    eq(first.cls, "skipLink", "跳转链接可见");
    eq(first.outline, "solid", "跳转链接焦点描边可见");
    ok(parseFloat(first.width) >= 1.5, `跳转链接描边宽度 ${first.width}`);
    await page.keyboard.press("Enter");
    const nav = await active();
    eq(nav.id, "canvasToolsNav", "跳转链接把焦点送到工具栏");
    await page.keyboard.press("Tab");
    const firstTool = await active();
    eq(firstTool.cls, "dark", "工具栏第一项可聚焦");
    eq(firstTool.outline, "solid", "工具栏按钮焦点描边可见");

    const hint = await page.locator("#hint").textContent();
    for (const key of ["Ctrl+Z", "Ctrl+Y", "Delete", "Esc"]) {
      ok(hint.includes(key), `快捷键提示包含 ${key}`);
    }
    eq(await page.locator('[data-action="undo"]').getAttribute("aria-keyshortcuts"), "Control+Z", "撤销声明快捷键");
    eq(await page.locator('[data-action="redo"]').getAttribute("aria-keyshortcuts"), "Control+Y Control+Shift+Z", "重做声明快捷键");

    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    eq(await page.evaluate(() => document.querySelector("#nodePicker").matches(":popover-open")), true, "节点选择弹层打开");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    eq(await page.evaluate(() => document.querySelector("#nodePicker").matches(":popover-open")), false, "Esc 关闭节点选择");
    eq((await active()).cls, "dark", "焦点回到添加节点");

    await page.locator("#v1 [data-action=details]").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    eq(await page.evaluate(() => !document.querySelector("aside.editor").hidden), true, "键盘打开检查器");
    eq(await page.evaluate(() => document.querySelector("aside.editor").contains(document.activeElement)), true, "焦点进入检查器");
    await page.locator("header #saved").focus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    eq(await page.evaluate(() => document.querySelector("aside.editor").hidden), true, "焦点在顶栏时 Esc 也关闭检查器");
    eq((await active()).text, "细节", "关闭后焦点回到细节按钮");
    await page.screenshot({ path: artifactPath("screenshots/day3-keyboard.png"), scale: "css" });
  }, { width: 1366, height: 768 });

  await browser.close();
  return counts;
}
