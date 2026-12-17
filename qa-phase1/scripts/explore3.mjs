import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";

const chrome = "/opt/google/chrome/chrome";
const base = "http://127.0.0.1:17888";
const profile = "/tmp/tela/profile-explore3";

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
await page.waitForTimeout(500);
const dumpBoard = async (label) => {
  const db = JSON.parse(await page.evaluate(() => localStorage.getItem("telaBoards")));
  const b = db.boards[db.index];
  console.log(`--- ${label} nodes=${b.nodes.length} stories=${b.nodes.filter((n) => n.k === "story").length}`);
  for (const n of b.nodes) console.log(JSON.stringify({ id: n.id, k: n.k, owner: n.owner, deskCard: n.deskCard, deskPlace: n.deskPlace, x: +n.x?.toFixed?.(1), y: +n.y?.toFixed?.(1), links: n.links, sbKey: n.sbKey, port: n.port }));
  return b;
};
await page.getByRole("button", { name: /手动创建/ }).click();
await page.locator("#deskMenu button", { hasText: "分镜卡" }).click();
await page.waitForTimeout(500);
for (let i = 0; i < 4; i++) {
  await page.locator('#deskShelfCards section[data-desk-type="storyboard"] .deskCardHead button', { hasText: "镜头" }).click();
  await page.waitForTimeout(200);
}
await page.locator('#deskShelfCards section[data-desk-type="storyboard"] .deskPlaceBtn').click();
await page.waitForTimeout(700);
// Split shot 2: main table is in .deskCardScroll .deskShotTable, not the details duplicate
const mainRows = page.locator('#cards article .deskCardScroll > .deskTableWrap tr[data-key]');
console.log("main rows:", await mainRows.count());
await mainRows.nth(1).locator("button.shotSplitBtn").click();
await page.waitForTimeout(900);
console.log("articles after split:", await page.locator("#cards article").count());
await dumpBoard("split shot2");
console.log("article texts:", await page.locator("#cards article").evaluateAll((els) => els.map((e) => ({ id: e.id, cls: e.className, txt: e.innerText.slice(0, 120) }))));
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-split-shot2.png" });
// find split node ports
console.log("shotset articles:", await page.locator("#cards article .port[data-port-id]").count());
console.log("port info:", await page.locator("#cards article .port[data-port-id]").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { id: e.closest("article").id, pid: e.dataset.portId, x: r.x, y: r.y, w: r.width, h: r.height }; })));
// Add a video node
await page.getByRole("button", { name: "添加节点" }).click();
await page.waitForTimeout(400);
console.log("picker text:", (await page.locator("#nodePicker").innerText()).slice(0, 500));
console.log(logs.join("\n"));
await ctx.close();
