import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";
const ctx = await chromium.launchPersistentContext("/tmp/tela/profile-explore5", {
  executablePath: "/opt/google/chrome/chrome", headless: true, viewport: { width: 1024, height: 800 },
});
const page = ctx.pages()[0] || (await ctx.newPage());
page.on("pageerror", (e) => console.log("pageerror", e.message));
await page.goto("http://127.0.0.1:17888/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const db = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
const b = db.boards[db.index];
console.log("nodes", b.nodes.map((n) => ({ id: n.id, k: n.k, links: n.links, sbKey: n.sbKey })), "view", { z: b.z, x: b.x, y: b.y });
const split = b.nodes.find((n) => n.k === "text" && n.sbKey);
const video = b.nodes.find((n) => n.k === "video");
const pb = await page.locator(`#cards article[id="${split.id}"] .port.out`).boundingBox();
const cx = pb.x + pb.width / 2, cy = pb.y + pb.height / 2;
console.log("port center", cx, cy, "elementFromPoint", await page.evaluate(([x, y]) => {
  const e = document.elementFromPoint(x, y);
  return e ? { tag: e.tagName, cls: e.className, id: e.id, art: e.closest("article")?.id } : null;
}, [cx, cy]));
await page.mouse.move(cx, cy);
await page.mouse.down();
await page.waitForTimeout(100);
console.log("after down body:", await page.evaluate(() => document.body.className));
await page.mouse.move(cx + 20, cy - 10, { steps: 4 });
await page.waitForTimeout(100);
console.log("after move body:", await page.evaluate(() => document.body.className), "can", await page.locator(".can-connect").count());
await page.mouse.up();
console.log("toast", await page.locator("#toast").innerText().catch(() => ""));
await ctx.close();
