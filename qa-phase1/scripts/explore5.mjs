import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";

const chrome = "/opt/google/chrome/chrome";
const base = "http://127.0.0.1:17888";
const profile = "/tmp/tela/profile-explore5";

const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: chrome,
  headless: true,
  viewport: { width: 1024, height: 800 },
});
const page = ctx.pages()[0] || (await ctx.newPage());
const logs = [];
page.on("console", (m) => logs.push(`console.${m.type()}: ${m.text()}`));
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
await page.goto(base + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1000);
await page.locator("#boards").click();
await page.getByRole("button", { name: "新建创作台" }).click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: /手动创建/ }).click();
await page.locator("#deskMenu button", { hasText: "分镜卡" }).click();
await page.waitForTimeout(400);
for (let i = 0; i < 4; i++) {
  await page.locator('#deskShelfCards section[data-desk-type="storyboard"] .deskCardHead button', { hasText: "镜头" }).click();
  await page.waitForTimeout(150);
}
const card = page.locator('#deskShelfCards section[data-desk-type="storyboard"]');
const rows = card.locator(".deskCardScroll > .deskTableWrap tbody tr[data-key]");
for (let i = 0; i < 4; i++) {
  await rows.nth(i).locator(".shotPromptPreview").click();
  await rows.nth(i).locator(".shotPromptEditor").fill(`镜头${i + 1}的提示词：清晨的街道，人物向前走，镜头缓慢推进`);
  await page.keyboard.press("Control+Enter");
  await page.waitForTimeout(120);
}
// add video with nothing selected
await page.mouse.click(30, 400);
await page.waitForTimeout(300);
await page.getByRole("button", { name: "添加节点" }).click();
await page.waitForTimeout(300);
await page.locator("#nodePicker button", { hasText: "Tela 视频 ›" }).click();
await page.waitForTimeout(300);
await page.locator("#nodePicker button", { hasText: "Tela 视频（文生 / 单图）" }).click();
await page.waitForTimeout(700);
// split 2
await rows.nth(1).locator("button.shotSplitBtn").click();
await page.waitForTimeout(900);
await page.getByRole("button", { name: "适应画布" }).click();
await page.waitForTimeout(700);
const db = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
const b = db.boards[db.index];
console.log("nodes:", b.nodes.map((n) => ({ id: n.id, k: n.k, x: +n.x.toFixed(1), y: +n.y.toFixed(1), links: n.links, sbKey: n.sbKey })));
console.log("z", b.z, "x", b.x, "y", b.y);
const split = b.nodes.find((n) => n.k === "text" && n.sbKey);
const video = b.nodes.find((n) => n.k === "video");
const port = page.locator(`#cards article[id="${split.id}"] .port.out`);
const target = page.locator(`#cards article[id="${video.id}"]`);
const pb = await port.boundingBox();
const tb = await target.boundingBox();
console.log("port box", pb, "video box", tb, "video links before", video.links);
await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
await page.mouse.down();
await page.mouse.move(pb.x + 30, pb.y - 20, { steps: 5 });
await page.mouse.move(tb.x + Math.min(100, tb.width / 2), tb.y + 50, { steps: 12 });
await page.waitForTimeout(200);
console.log("can-connect dots:", await page.locator(".can-connect").count(), "wireTargetOk:", await page.locator("article.wireTargetOk").count());
await page.mouse.up();
await page.waitForTimeout(700);
const db2 = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
const b2 = db2.boards[db2.index];
console.log("video after connect:", b2.nodes.filter((n) => n.k === "video").map((n) => ({ id: n.id, links: n.links, sbKey: n.sbKey, sbSource: n.sbSource })));
console.log("toast:", await page.locator("#toast").innerText().catch(() => ""));
console.log("paths:", await page.locator("#lines path").evaluateAll((els) => els.map((e) => e.getAttribute("d"))));
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-connected2.png" });
console.log("LOGS:\n" + logs.join("\n"));
await ctx.close();
