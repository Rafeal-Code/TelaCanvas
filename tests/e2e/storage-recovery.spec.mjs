// M1-001 storage-recovery regression (Agent F).
// Drives the real canvas UI in Chrome with an isolated profile and synthetic
// archives, and records — for every checkpoint — the raw archive digest,
// per-key setItem count, visible state and console exceptions.
//
// Run: CHROME_PATH=/opt/google/chrome/chrome node tests/e2e/run.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { artifactPath, writeJson } from "./artifacts.mjs";
import { storageProbe } from "./storage-probe.mjs";

const STORAGE_KEY = "telaBoards";

// 截断的 JSON：有值但 parse 失败，代表“写到一半”的存档。
const CORRUPT_JSON = '{"index":0,"boards":[{"title":"损坏存档 · café 🎬","nodes":[';
// 语法合法但 nodes 不是数组，且缺 id/k 之外的结构也能识别为结构错误。
const WRONG_STRUCTURE = '{"index":0,"boards":[{"title":"结构异常","nodes":{"0":{"id":"n1","k":"text"}}}]}';
// 正常画布：x/y 非 0，避免启动期 fit() 触发隐式写盘。
const VALID_SEED = JSON.stringify({
  index: 0,
  boards: [
    {
      title: "正常画布",
      x: 30,
      y: 40,
      z: 1,
      nodes: [
        { id: "p1", k: "text", x: 40, y: 80, links: [], p: {}, text: "原始提示词" },
        { id: "v1", k: "video", x: 420, y: 60, links: ["p1"], p: { seconds: 5 } },
      ],
    },
  ],
});
// 恢复后的合法数据（E09/E11 用外部写入模拟用户清理站点数据后重新导入）。
const RECOVERED_JSON = JSON.stringify({
  index: 0,
  boards: [
    {
      title: "恢复后的画布",
      x: 30,
      y: 40,
      z: 1,
      nodes: [{ id: "r1", k: "text", x: 60, y: 90, links: [], p: {}, text: "恢复成功" }],
    },
  ],
});
// 旧版存档：缺 index/z/p/links，links 指向已删除节点，带未知字段。
const LEGACY_JSON = JSON.stringify({
  boards: [
    {
      title: "旧版画布",
      x: 30,
      y: 40,
      nodes: [
        { id: "t1", k: "text", x: 40, y: 80, text: "旧版提示词", legacyFlag: "keep" },
        { id: "v1", k: "video", x: 420, y: 60, links: ["t1", "ghost"], p: null },
      ],
    },
  ],
  legacyTop: { kept: true },
});

const digest = (raw) =>
  raw === null || raw === undefined ? "null" : createHash("sha256").update(raw).digest("hex");

async function snapshot(page, checkpoint, extra = {}) {
  const state = await page.evaluate(() => {
    const shown = (el) => Boolean(el) && !el.hidden && el.getClientRects().length > 0;
    const panelEl = document.querySelector("#tela-recovery .tr-panel");
    const bannerEl = document.querySelector("#tela-recovery .tr-banner");
    const chipEl = document.querySelector("#tela-recovery .tr-chip");
    const savedEl = document.querySelector("#saved");
    const storage =
      window.telaCanvas && window.telaCanvas.storage ? window.telaCanvas.storage.status() : null;
    const board = window.telaCanvas ? window.telaCanvas.getBoard() : null;
    return {
      beforeSeed: window.__telaBeforeSeed ?? null,
      raw: window.__telaProbe ? window.__telaProbe.read() : null,
      calls: JSON.parse(JSON.stringify(window.__telaCalls || {})),
      storage,
      saved: {
        text: savedEl ? savedEl.textContent.trim() : "",
        state: savedEl ? savedEl.dataset.state || "" : "",
      },
      panel: shown(panelEl)
        ? {
            title: (panelEl.querySelector("h2")?.textContent || "").trim(),
            code: (panelEl.querySelector(".tr-code")?.textContent || "").trim(),
            message: (panelEl.querySelector(".tr-message")?.textContent || "").trim(),
            notice: (panelEl.querySelector(".tr-notice")?.textContent || "").trim(),
            exportDisabled:
              panelEl.querySelector('[data-recovery-action="export"]')?.disabled ?? null,
          }
        : null,
      banner: shown(bannerEl)
        ? { text: (bannerEl.querySelector(".tr-bannerText")?.textContent || "").trim() }
        : null,
      chip: shown(chipEl),
      board: board
        ? {
            title: board.title,
            z: board.z,
            x: board.x,
            y: board.y,
            nodes: board.nodes.length,
            temp: Boolean(board.temp),
          }
        : null,
    };
  });
  return {
    checkpoint,
    at: new Date().toISOString(),
    rawDigest: digest(state.raw),
    rawLength: state.raw === null ? 0 : state.raw.length,
    ...state,
    ...extra,
  };
}

export async function runStorageRecoverySuite({ base, chromePath }) {
  const browser = await chromium.launch(
    chromePath
      ? { executablePath: chromePath, headless: true, args: ["--no-sandbox"] }
      : { channel: "chrome", headless: true },
  );
  const counts = { cases: 0, assertions: 0 };
  const evidence = [];
  const failures = [];
  const eq = (actual, expected, message) => {
    counts.assertions += 1;
    assert.equal(actual, expected, message);
  };
  const ok = (value, message) => {
    counts.assertions += 1;
    assert.ok(value, message);
  };

  const openCase = async (options, errors) => {
    const {
      seedRaw = null,
      theme = "light",
      failRead = false,
      viewport = { width: 1400, height: 900 },
    } = options || {};
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport,
      colorScheme: theme,
      locale: "zh-CN",
    });
    await context.addInitScript(storageProbe, {
      key: STORAGE_KEY,
      seedRaw,
      theme,
      failRead,
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console: ${message.text()}`);
    });
    page.on("dialog", (dialog) => {
      errors.push(`dialog: ${dialog.type()}`);
      dialog.accept().catch(() => {});
    });
    return { context, page };
  };

  const waitPanel = (page) =>
    page.waitForFunction(
      () => {
        const panel = document.querySelector("#tela-recovery .tr-panel");
        return Boolean(panel) && !panel.hidden;
      },
      null,
      { timeout: 10000 },
    );

  const waitBanner = (page) =>
    page.waitForFunction(
      () => {
        const banner = document.querySelector("#tela-recovery .tr-banner");
        return Boolean(banner) && !banner.hidden;
      },
      null,
      { timeout: 10000 },
    );

  const waitSaved = (page) =>
    page.waitForFunction(
      () => document.querySelector("#saved")?.textContent.includes("已保存"),
      null,
      { timeout: 8000 },
    );

  const gotoApp = async (page) => {
    await page.goto(`${base}/`, { waitUntil: "load" });
    await page.waitForFunction(() => Boolean(window.telaCanvas), null, { timeout: 10000 });
  };

  const expectProtected = (snap, status, title) => {
    eq(snap.storage?.load, status, "加载分级");
    eq(snap.storage?.protected, true, "写入保护已生效");
    eq(snap.saved.text, "保护模式 · 未写入", "#saved 显示保护文案");
    eq(snap.saved.state, "blocked", "#saved data-state");
    eq(snap.panel?.title, title, "恢复面板标题");
    ok(snap.panel?.code?.includes(status), "面板显示错误代码");
    eq(snap.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "原键 setItem 次数为 0");
  };

  // 画布空白点：只接受“最顶层命中就是画布”的点，恢复层/横幅/节点都不算。
  const canvasPoint = (page) =>
    page.evaluate(() => {
      const skip = (el) =>
        el.closest("#tela-recovery") ||
        el.closest("article") ||
        el.closest("nav") ||
        el.closest("footer") ||
        el.closest("#emptyGuide");
      for (let y = 120; y < innerHeight - 160; y += 20) {
        for (let x = 140; x < innerWidth - 140; x += 20) {
          const top = document.elementFromPoint(x, y);
          if (!top || skip(top)) continue;
          if (top.id === "view" || top.id === "cards" || top.closest("#view")) return { x, y };
        }
      }
      return null;
    });

  async function scenario(id, title, fn) {
    counts.cases += 1;
    const before = counts.assertions;
    const log = [];
    const errors = [];
    const soft = [];
    const ctx = {
      errors,
      softOk: (value, message) => {
        counts.assertions += 1;
        if (!value) soft.push(message);
      },
      record: async (page, checkpoint, extra = {}) => {
        const snap = await snapshot(page, checkpoint, extra);
        log.push(snap);
        return snap;
      },
    };
    let failure = null;
    try {
      await fn(ctx);
      const pageErrors = errors.filter((e) => e.startsWith("pageerror"));
      if (pageErrors.length) {
        counts.assertions += 1;
        throw new Error(`出现未捕获页面异常：${pageErrors.join(" | ")}`);
      }
      if (soft.length) throw new Error(soft.join("；"));
    } catch (error) {
      failure = error;
    }

    const first = log[0];
    if (first) {
      log.unshift({
        checkpoint: "注入前",
        at: first.at,
        rawDigest: digest(first.beforeSeed),
        rawLength: first.beforeSeed === null ? 0 : String(first.beforeSeed).length,
        note: "init script 在应用读取前记录",
      });
    }
    const checkpoints = log.map(({ raw, ...rest }) => ({
      ...rest,
      rawHead: raw === null ? null : String(raw).slice(0, 160),
    }));
    const assertions = counts.assertions - before;
    await writeJson(`logs/${id}.json`, {
      case: id,
      title,
      status: failure ? "FAIL" : "PASS",
      assertions,
      pageErrors: errors.filter((e) => e.startsWith("pageerror")),
      consoleErrors: errors.filter((e) => e.startsWith("console")),
      dialogs: errors.filter((e) => e.startsWith("dialog")),
      failure: failure ? { message: failure.message, stack: failure.stack } : null,
      checkpoints,
    });
    evidence.push({
      id,
      title,
      status: failure ? "FAIL" : "PASS",
      assertions,
      failure: failure ? failure.message : null,
    });
    console.log(`${failure ? "FAIL" : "PASS"} ${id} ${title} · ${assertions} assertions`);
    if (failure) failures.push({ id, message: failure.message });
  }

  try {
    await scenario("E01", "损坏 JSON 首次加载不覆盖原始存储", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: CORRUPT_JSON }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        const after = await record(page, "读取后");
        eq(after.beforeSeed, null, "注入前原键不存在");
        eq(after.raw, CORRUPT_JSON, "读取后原始存储逐字节不变");
        eq(after.rawDigest, digest(CORRUPT_JSON), "原始存储 sha256 与注入值一致");
        expectProtected(after, "INVALID_JSON", "本地存档无法解析");
        eq(after.panel?.message.includes("已停止自动保存"), true, "面板说明已停止自动保存");
        eq(await page.locator("#cards article").count(), 3, "画布仍渲染默认节点");
      } finally {
        await context.close();
      }
    });

    await scenario("E02", "连续刷新 3 次仍保持原始存储", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: CORRUPT_JSON }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        for (let i = 1; i <= 3; i += 1) {
          await page.reload({ waitUntil: "load" });
          await waitPanel(page);
          const snap = await record(page, `第 ${i} 次刷新后`);
          eq(snap.raw, CORRUPT_JSON, `第 ${i} 次刷新原始存储逐字节不变`);
          eq(snap.rawDigest, digest(CORRUPT_JSON), `第 ${i} 次刷新 sha256 不变`);
          eq(snap.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, `第 ${i} 次刷新原键 setItem 次数为 0`);
          eq(snap.storage.load, "INVALID_JSON", `第 ${i} 次刷新仍是 INVALID_JSON`);
          eq(snap.storage.protected, true, `第 ${i} 次刷新仍处于保护态`);
          ok(snap.panel, `第 ${i} 次刷新仍显示恢复面板`);
          eq(snap.beforeSeed, CORRUPT_JSON, `第 ${i} 次刷新读到的仍是原始串`);
        }
      } finally {
        await context.close();
      }
    });

    await scenario("E03", "临时画布编辑/平移/缩放后原存储不变", async ({ record, errors, softOk }) => {
      const { context, page } = await openCase({ seedRaw: CORRUPT_JSON }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        await record(page, "打开临时画布前");
        await page.locator('[data-recovery-action="temp"]').click();
        await waitBanner(page);
        const opened = await record(page, "打开临时画布后");
        eq(opened.storage.tempBoards, 1, "临时画布数量为 1");
        eq(opened.board?.temp, true, "当前画布标记为临时");
        eq(opened.banner?.text, "临时画布 · 未写入原存档", "常驻横幅文案");
        eq(opened.chip, true, "折叠后的重开入口可见");

        const hit = await page.evaluate(() => {
          const el = document.elementFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2));
          return el ? { tag: el.tagName, id: el.id } : null;
        });
        const blocked = hit?.id === "tela-recovery";

        // 键盘输入编辑（fill 直接派发 input 事件）。
        await page.locator("#cards textarea").first().fill("临时画布里的未导出改动");
        const edited = await record(page, "编辑后");
        eq(
          await page.evaluate(
            () => window.telaCanvas.getBoard().nodes.find((n) => n.k === "text")?.text,
          ),
          "临时画布里的未导出改动",
          "编辑写入内存中的临时画布",
        );

        // 真实指针平移。
        const point = await canvasPoint(page);
        const xyBefore = [opened.board.x, opened.board.y];
        if (point) {
          await page.mouse.move(point.x, point.y);
          await page.mouse.down();
          await page.mouse.move(point.x + 60, point.y + 40, { steps: 10 });
          await page.mouse.up();
          await page.waitForTimeout(320);
        }
        const panned = await record(page, "平移后");
        const didPan = panned.board.x !== xyBefore[0] || panned.board.y !== xyBefore[1];

        // 真实滚轮缩放。
        const zBefore = opened.board.z;
        if (point) {
          await page.mouse.move(point.x, point.y);
          await page.mouse.wheel(0, -240);
          await page.waitForTimeout(420);
        }
        const zoomed = await record(page, "缩放后");
        const didZoom = zoomed.board.z !== zBefore;

        eq(zoomed.raw, CORRUPT_JSON, "编辑/平移/缩放后原始存储逐字节不变");
        eq(zoomed.rawDigest, digest(CORRUPT_JSON), "原始存储 sha256 不变");
        eq(zoomed.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "全过程原键 setItem 次数为 0");
        eq(zoomed.calls.removedKeys.includes(STORAGE_KEY), false, "未删除原键");
        ok(zoomed.storage.blockedWrites > 0, "保护态拦截了编辑写入");

        softOk(!blocked, `恢复层 #tela-recovery 拦截画布指针（命中 ${hit?.tag}#${hit?.id}）`);
        softOk(Boolean(point), "可在画布空白处落点");
        softOk(didPan, "临时画布可平移");
        softOk(didZoom, "临时画布可缩放");

        await page.reload({ waitUntil: "load" });
        await waitPanel(page);
        const refreshed = await record(page, "刷新后");
        eq(refreshed.raw, CORRUPT_JSON, "刷新后原始存储仍逐字节不变");
        eq(refreshed.storage.tempBoards, 0, "临时画布不进入存档，刷新即丢失");
        eq(refreshed.storage.load, "INVALID_JSON", "刷新后仍为 INVALID_JSON");
        eq(refreshed.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "刷新期间原键 setItem 次数为 0");
      } finally {
        await context.close();
      }
    });

    await scenario("E04", "导出原始数据与下载内容逐字节一致", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: CORRUPT_JSON }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        const beforeExport = await record(page, "导出前");
        const downloadPromise = page.waitForEvent("download", { timeout: 10000 });
        await page.locator('[data-recovery-action="export"]').click();
        const download = await downloadPromise;
        const suggested = download.suggestedFilename();
        const file = artifactPath("exports/E04-raw.json");
        await download.saveAs(file);
        const bytes = await readFile(file);
        const text = bytes.toString("utf8");
        await record(page, "导出后", { download: { name: suggested, bytes: bytes.length } });
        eq(text, CORRUPT_JSON, "下载内容与原始串逐字节一致");
        eq(bytes.length, Buffer.byteLength(CORRUPT_JSON, "utf8"), "下载字节数与 UTF-8 编码一致");
        ok(/^tela-canvas-raw-.*\.json$/.test(suggested), `下载文件名格式 (${suggested})`);
        eq(beforeExport.storage.protected, true, "导出过程不解保护");
        eq(beforeExport.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "导出不触发原键写入");
      } finally {
        await context.close();
      }
    });

    await scenario("E05", "语法合法但 nodes 结构错误不崩溃并进入保护", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: WRONG_STRUCTURE }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        const snap = await record(page, "读取后");
        expectProtected(snap, "INVALID_STRUCTURE", "本地存档结构异常");
        eq(snap.raw, WRONG_STRUCTURE, "结构错误时原始存储不变");
        eq(snap.panel?.message.includes("不是画布数据结构"), true, "面板说明结构异常");
        eq(await page.locator("#cards article").count(), 3, "不崩溃：仍渲染默认画布");
      } finally {
        await context.close();
      }
    });

    await scenario("E06", "正常编辑保存刷新一致", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: VALID_SEED }, errors);
      try {
        await gotoApp(page);
        await page.waitForFunction(() => window.telaCanvas.getBoard().title === "正常画布");
        const loaded = await record(page, "读取后");
        eq(loaded.storage.load, "VALID", "合法存档分级为 VALID");
        eq(loaded.storage.protected, false, "不进入保护态");
        eq(loaded.panel, null, "不显示恢复面板");
        eq(loaded.raw, VALID_SEED, "读取合法存档不隐式回写");

        await page.locator("#p1 textarea").fill("刷新后仍一致的提示词");
        await waitSaved(page);
        const saved = await record(page, "保存后");
        eq(saved.saved.state, "saved", "#saved 恢复为已保存");
        ok(saved.calls.setByKey?.[STORAGE_KEY] >= 1, "编辑触发了原键写入");
        eq(JSON.parse(saved.raw).boards[0].nodes[0].text, "刷新后仍一致的提示词", "写入内容正确");

        await page.reload({ waitUntil: "load" });
        await page.waitForFunction(() => Boolean(window.telaCanvas));
        const refreshed = await record(page, "刷新后");
        eq(await page.locator("#p1 textarea").inputValue(), "刷新后仍一致的提示词", "刷新后编辑保留");
        eq(refreshed.rawDigest, saved.rawDigest, "刷新前后存档一致");
        eq(refreshed.raw, saved.raw, "刷新不改变存档内容");
        eq(refreshed.storage.protected, false, "刷新后仍无保护态");
      } finally {
        await context.close();
      }
    });

    await scenario("E07", "旧版画布加载成功", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: LEGACY_JSON }, errors);
      try {
        await gotoApp(page);
        await page.waitForFunction(() => window.telaCanvas.getBoard().title === "旧版画布");
        const snap = await record(page, "读取后");
        eq(snap.storage.load, "VALID", "旧版存档分级为 VALID");
        eq(snap.storage.protected, false, "旧版存档不进入保护态");
        eq(snap.panel, null, "不显示恢复面板");
        eq(snap.board.nodes, 2, "节点数量保留");
        eq(snap.board.z, 1, "缺失 z 修复为 1");
        eq(snap.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "加载旧版存档不隐式回写");
        const links = await page.evaluate(() => window.telaCanvas.getNode("v1").links);
        eq(JSON.stringify(links), JSON.stringify(["t1"]), "悬空连线被剔除");
        const legacyFlag = await page.evaluate(() => window.telaCanvas.getNode("t1").legacyFlag);
        eq(legacyFlag, "keep", "未知字段原样保留");
        eq(await page.locator("#cards article").count(), 2, "旧版节点可渲染");
      } finally {
        await context.close();
      }
    });

    await scenario("E08", "读取 storage 失败时给出提示", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: VALID_SEED, failRead: true }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        const snap = await record(page, "读取失败后");
        eq(snap.storage.load, "READ_FAILED", "加载分级为 READ_FAILED");
        eq(snap.storage.protected, true, "读取失败进入保护态");
        eq(snap.saved.text, "保护模式 · 未写入", "#saved 保护文案");
        eq(snap.panel?.title, "无法读取本地存储", "面板标题");
        eq(snap.panel?.code.includes("READ_FAILED"), true, "面板显示 READ_FAILED");
        eq(snap.panel?.exportDisabled, true, "读不到原始串时导出按钮禁用");
        eq(snap.raw, VALID_SEED, "磁盘上的存档未被改写");
        eq(snap.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "读取失败不触发原键写入");
        eq(await page.evaluate(() => window.telaCanvas.storage.exportRaw()), null, "exportRaw 返回 null");
      } finally {
        await context.close();
      }
    });

    await scenario("E09", "重读有效数据后恢复正常", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: CORRUPT_JSON }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        await record(page, "修复前");
        await page.evaluate((raw) => window.__telaProbe.write("telaBoards", raw), RECOVERED_JSON);
        await page.locator('[data-recovery-action="retry-panel"]').click();
        await page.waitForFunction(
          () => document.querySelector("#tela-recovery")?.hidden === true,
          null,
          { timeout: 10000 },
        );
        const snap = await record(page, "重读成功后");
        eq(snap.storage.load, "VALID", "重读后分级为 VALID");
        eq(snap.storage.protected, false, "重读后解除保护");
        eq(snap.panel, null, "恢复面板已卸载");
        eq(snap.board?.title, "恢复后的画布", "载入恢复后的画布");
        eq(snap.raw, RECOVERED_JSON, "重读不改变磁盘内容");
        eq(snap.saved.text, "本地保存", "#saved 回到本地保存");
        eq(snap.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "重读本身不写原键");
      } finally {
        await context.close();
      }
    });

    await scenario("E10", "深/浅/窄窗口下恢复面板可操作", async ({ record, errors }) => {
      const sizes = [
        { name: "深窗口 1920×1080", viewport: { width: 1920, height: 1080 } },
        { name: "窄窗口 1024×768", viewport: { width: 1024, height: 768 } },
        { name: "浅窗口 1440×420", viewport: { width: 1440, height: 420 } },
      ];
      for (const size of sizes) {
        const localErrors = [];
        const { context, page } = await openCase(
          { seedRaw: CORRUPT_JSON, viewport: size.viewport },
          localErrors,
        );
        try {
          await gotoApp(page);
          await waitPanel(page);
          const box = await page.evaluate(() => {
            const panel = document.querySelector("#tela-recovery .tr-panel");
            const rect = panel.getBoundingClientRect();
            const button = (action) => {
              const el = panel.querySelector(`[data-recovery-action="${action}"]`);
              const br = el.getBoundingClientRect();
              return { visible: br.width > 0 && br.height > 0, disabled: el.disabled };
            };
            return {
              rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
              vw: innerWidth,
              vh: innerHeight,
              overflow: document.documentElement.scrollWidth - innerWidth,
              exportBtn: button("export"),
              tempBtn: button("temp"),
              retryBtn: button("retry-panel"),
            };
          });
          const snap = await record(page, `${size.name} 读取后`, { viewport: size.viewport });
          eq(box.overflow, 0, `${size.name} 无横向滚动`);
          ok(
            box.rect.left >= -1 &&
              box.rect.right <= box.vw + 1 &&
              box.rect.top >= -1 &&
              box.rect.bottom <= box.vh + 1,
            `${size.name} 面板在视口内 ${JSON.stringify(box.rect)}`,
          );
          ok(box.exportBtn.visible && !box.exportBtn.disabled, `${size.name} 导出按钮可点`);
          ok(box.tempBtn.visible && !box.tempBtn.disabled, `${size.name} 临时画布按钮可点`);
          ok(box.retryBtn.visible && !box.retryBtn.disabled, `${size.name} 重新读取按钮可点`);
          eq(snap.storage.protected, true, `${size.name} 仍处于保护态`);

          await page.locator('[data-recovery-action="temp"]').click();
          await waitBanner(page);
          const after = await record(page, `${size.name} 打开临时画布`);
          eq(after.storage.tempBoards, 1, `${size.name} 可新建临时画布`);
          eq(after.raw, CORRUPT_JSON, `${size.name} 原始存储不变`);
          for (const error of localErrors.filter((e) => e.startsWith("pageerror"))) {
            errors.push(`${size.name} ${error}`);
          }
        } finally {
          await context.close();
        }
      }
    });

    await scenario("E11", "临时画布有未导出修改时重读需确认", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: CORRUPT_JSON }, errors);
      try {
        await gotoApp(page);
        await waitPanel(page);
        await page.locator('[data-recovery-action="temp"]').click();
        await waitBanner(page);
        await page.locator('[data-recovery-action="reopen"]').click();
        await waitPanel(page);
        await page.locator("#cards textarea").first().fill("未导出的临时修改");
        const beforeRetry = await record(page, "重读前");
        eq(beforeRetry.raw, CORRUPT_JSON, "临时修改未写入原存储");

        await page.locator('[data-recovery-action="retry-panel"]').click();
        await page.waitForFunction(
          () => {
            const warn = document.querySelector("#tela-recovery .tr-panel .tr-warn");
            return Boolean(warn) && !warn.hidden;
          },
          null,
          { timeout: 5000 },
        );
        const warned = await record(page, "重读确认");
        eq(
          await page.locator("#tela-recovery .tr-panel .tr-warnText").textContent(),
          "重新读取会丢失临时画布中未导出的修改。",
          "确认提示说明会丢失临时修改",
        );
        eq(warned.raw, CORRUPT_JSON, "确认提示期间原存储不变");

        await page.locator('[data-recovery-action="retry-cancel:panel"]').click();
        await page.waitForFunction(
          () => document.querySelector("#tela-recovery .tr-panel .tr-warn").hidden,
          null,
          { timeout: 5000 },
        );
        const cancelled = await record(page, "取消重读");
        eq(cancelled.board?.temp, true, "取消后仍停留在临时画布");
        eq(cancelled.storage.tempBoards, 1, "临时画布未丢失");

        await page.evaluate((raw) => window.__telaProbe.write("telaBoards", raw), RECOVERED_JSON);
        await page.locator('[data-recovery-action="retry-panel"]').click();
        await page.waitForFunction(
          () => {
            const warn = document.querySelector("#tela-recovery .tr-panel .tr-warn");
            return Boolean(warn) && !warn.hidden;
          },
          null,
          { timeout: 5000 },
        );
        await page.locator('[data-recovery-action="retry-confirm:panel"]').click();
        await page.waitForFunction(
          () => document.querySelector("#tela-recovery")?.hidden === true,
          null,
          { timeout: 10000 },
        );
        const done = await record(page, "确认重读后");
        eq(done.storage.load, "VALID", "确认后载入合法存档");
        eq(done.storage.tempBoards, 0, "临时画布已被丢弃");
        eq(done.board?.temp, false, "当前不再是临时画布");
        eq(done.board?.title, "恢复后的画布", "载入恢复后的画布");
        eq(done.raw, RECOVERED_JSON, "确认重读不改变磁盘内容");
        eq(done.calls.setByKey?.[STORAGE_KEY] ?? 0, 0, "确认重读不写原键");
      } finally {
        await context.close();
      }
    });

    await scenario("E12", "配额不足时保留重试且不破坏原存档", async ({ record, errors }) => {
      const { context, page } = await openCase({ seedRaw: VALID_SEED }, errors);
      try {
        await gotoApp(page);
        await page.waitForFunction(() => window.telaCanvas.getBoard().title === "正常画布");
        await page.evaluate(() => {
          window.__failSave = true;
        });
        await page.locator("#p1 textarea").fill("配额失败时的新提示词");
        const failed = await record(page, "写入失败后");
        eq(failed.saved.text, "未保存 · 重试", "配额失败保留既有重试文案");
        eq(failed.saved.state, "failed", "data-state 为 failed");
        eq(failed.raw, VALID_SEED, "配额失败不破坏已存存档");
        eq(failed.rawDigest, digest(VALID_SEED), "已存存档 sha256 不变");
        ok(failed.calls.setByKey?.[STORAGE_KEY] >= 1, "记录到对原键的写入尝试");
        eq(JSON.parse(failed.raw).boards[0].nodes[0].text, "原始提示词", "落盘内容仍是旧值");

        await page.evaluate(() => {
          window.__failSave = false;
        });
        await page.locator("#saved").click();
        await waitSaved(page);
        const retried = await record(page, "重试成功后");
        eq(retried.saved.state, "saved", "重试后回到已保存");
        eq(JSON.parse(retried.raw).boards[0].nodes[0].text, "配额失败时的新提示词", "重试写入最新内容");
        ok(retried.calls.setByKey?.[STORAGE_KEY] >= 2, "重试产生了新的写入");
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }

  return { counts, evidence, failures };
}
