import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";

const chrome = "/opt/google/chrome/chrome";
const base = "http://127.0.0.1:17888";
const profile = "/tmp/tela/profile-explore4";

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
console.log("rows", await rows.count());
for (let i = 0; i < 4; i++) {
  await rows.nth(i).locator(".shotPromptPreview").click();
  await rows.nth(i).locator(".shotPromptEditor").fill(`镜头${i + 1}的提示词：清晨的街道，人物向前走，镜头缓慢推进`);
  await page.keyboard.press("Control+Enter");
  await page.waitForTimeout(200);
}
const db1 = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
console.log("md after prompts:\n" + db1.boards[db1.index].nodes[0].md);
// split row 2 while docked
await rows.nth(1).locator("button.shotSplitBtn").click();
await page.waitForTimeout(900);
const db2 = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
const b2 = db2.boards[db2.index];
console.log("nodes after split:", b2.nodes.map((n) => ({ id: n.id, k: n.k, sbKey: n.sbKey, owner: n.owner, text: (n.text || "").slice(0, 40), x: n.x, y: n.y, links: n.links })));
console.log("toast:", await page.locator("#toast").innerText().catch(() => ""));
console.log("articles:", await page.locator("#cards article").evaluateAll((els) => els.map((e) => ({ id: e.id, cls: e.className, x: e.style.left, y: e.style.top, rect: e.getBoundingClientRect().toJSON() }))));
// Add video node
await page.getByRole("button", { name: "添加节点" }).click();
await page.waitForTimeout(300);
await page.locator("#nodePicker button", { hasText: "Tela 视频 ›" }).click();
await page.waitForTimeout(300);
console.log("submenu:", (await page.locator("#nodePicker").innerText()).slice(0, 300));
await page.locator("#nodePicker button", { hasText: "Tela 视频（文生 / 单图）" }).click();
await page.waitForTimeout(900);
const db3 = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
const b3 = db3.boards[db3.index];
console.log("nodes after video:", b3.nodes.map((n) => ({ id: n.id, k: n.k, x: +n.x.toFixed(1), y: +n.y.toFixed(1), links: n.links, sbKey: n.sbKey })));
console.log("articles:", await page.locator("#cards article").evaluateAll((els) => els.map((e) => ({ id: e.id, cls: e.className, rect: e.getBoundingClientRect().toJSON() }))));
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-video-node.png" });
const split = b3.nodes.find((n) => n.k === "text" && n.sbKey);
const port = page.locator(`#cards article#${split.id} .port.out`);
console.log("split port count", await port.count(), "split rect", await page.locator(`#cards article#${split.id}`).boundingBox());
const video = b3.nodes.find((n) => n.k === "video");
const target = page.locator(`#cards article#${video.id}`);
const pb = await port.boundingBox();
const tb = await target.boundingBox();
console.log("port box", pb, "video box", tb);
await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
await page.mouse.down();
await page.mouse.move(pb.x + 30, pb.y - 20, { steps: 5 });
await page.mouse.move(tb.x + Math.min(100, tb.width / 2), tb.y + 50, { steps: 12 });
await page.waitForTimeout(200);
console.log("can-connect dots:", await page.locator(".can-connect").count(), "wireTargetOk:", await page.locator("article.wireTargetOk").count());
await page.mouse.up();
await page.waitForTimeout(700);
const db4 = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
const b4 = db4.boards[db4.index];
console.log("video after connect:", b4.nodes.filter((n) => n.k === "video").map((n) => ({ id: n.id, links: n.links, sbKey: n.sbKey, sbSource: n.sbSource, p: n.p })));
console.log("toast:", await page.locator("#toast").innerText().catch(() => ""));
console.log("paths:", await page.locator("#lines path").evaluateAll((els) => els.map((e) => e.getAttribute("d"))));
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-connected.png" });
console.log("LOGS:\n" + logs.join("\n"));
await ctx.close();
