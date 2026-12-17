import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";
const ctx = await chromium.launchPersistentContext("/tmp/tela/profile-explore5", {
  executablePath: "/opt/google/chrome/chrome", headless: true, viewport: { width: 1024, height: 800 },
});
const page = ctx.pages()[0] || (await ctx.newPage());
await page.goto("http://127.0.0.1:17888/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1000);
const db = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
const b = db.boards[db.index];
const split = b.nodes.find((n) => n.k === "text" && n.sbKey);
const pb = await page.locator(`#cards article[id="${split.id}"] .port.out`).boundingBox();
console.log("portbox", pb);
console.log("stack", await page.evaluate(([x, y]) => document.elementsFromPoint(x, y).slice(0, 8).map((e) => ({ tag: e.tagName, id: e.id, cls: String(e.className).slice(0, 80), art: e.closest("article")?.id })), [pb.x + pb.width / 2, pb.y + pb.height / 2]));
console.log("articles", await page.locator("#cards article").evaluateAll((els) => els.map((e) => ({ id: e.id, rect: e.getBoundingClientRect().toJSON(), z: getComputedStyle(e).zIndex }))));
console.log("desk layer rect", await page.locator("#deskLayer").evaluate((e) => e.getBoundingClientRect().toJSON()));
console.log("panel", await page.locator("#panel").evaluate((e) => ({ hidden: e.hidden, cls: e.className, rect: e.getBoundingClientRect().toJSON() })));
console.log("port styles", await page.locator(`#cards article[id="${split.id}"] .port.out`).evaluate((e) => ({ z: getComputedStyle(e).zIndex, pos: getComputedStyle(e).position, pe: getComputedStyle(e).pointerEvents })));
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/debug-port.png" });
await ctx.close();
