import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";

const chrome = process.env.CHROME_PATH || "/opt/google/chrome/google-chrome";
const base = process.env.BASE || "http://127.0.0.1:17888";
const profile = "/tmp/tela/profile-explore2";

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
await page.waitForTimeout(1200);
await page.locator("#boards").click();
await page.getByRole("button", { name: "新建创作台" }).click();
await page.waitForTimeout(600);

const dumpBoard = async (label) => {
  const raw = await page.evaluate(() => localStorage.getItem("telaBoards"));
  const db = JSON.parse(raw);
  const b = db.boards[db.index];
  console.log(`--- ${label} title=${b.title} nodes=${b.nodes.length}`);
  for (const n of b.nodes) {
    console.log(JSON.stringify({ id: n.id, k: n.k, owner: n.owner, deskCard: n.deskCard, deskPlace: n.deskPlace, x: n.x, y: n.y, links: n.links, deskCards: n.deskCards, md: (n.md || "").slice(0, 80) }));
  }
  return b;
};
await dumpBoard("empty studio");

await page.getByRole("button", { name: /手动创建/ }).click();
await page.waitForTimeout(300);
console.log("desk menu:", await page.locator("#deskMenu").innerText());
await page.locator("#deskMenu button", { hasText: "分镜卡" }).click();
await page.waitForTimeout(700);
console.log("docked cards:", await page.locator("#deskShelfCards > section").count());
console.log("storyboard text:", (await page.locator('#deskShelfCards section[data-desk-type="storyboard"]').innerText()).slice(0, 500));

for (let i = 0; i < 4; i++) {
  await page.locator('#deskShelfCards section[data-desk-type="storyboard"] .deskCardHead button', { hasText: "镜头" }).click();
  await page.waitForTimeout(300);
}
console.log("shot rows:", await page.locator('#deskShelfCards section[data-desk-type="storyboard"] tr[data-key]').count());
console.log("board after 4 shots:");
await dumpBoard("4shots");
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-4shots.png" });

// 移到画布 via card head button
await page.locator('#deskShelfCards section[data-desk-type="storyboard"] .deskPlaceBtn').click();
await page.waitForTimeout(900);
console.log("canvas articles:", await page.locator("#cards article").count());
console.log("canvas article classes:", await page.locator("#cards article").evaluateAll((els) => els.map((e) => ({ id: e.id, cls: e.className, text: e.innerText.slice(0, 40) }))));
console.log("port count:", await page.locator("#cards article .deskPort").count());
await dumpBoard("storyboard on canvas");
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-storyboard-canvas.png" });

// 拆出第 2 镜
const rows = page.locator('#cards article[data-desk-type="storyboard"] tr[data-key]');
console.log("canvas storyboard rows:", await rows.count());
await rows.nth(1).locator("button.shotSplitBtn").click();
await page.waitForTimeout(900);
console.log("articles after split:", await page.locator("#cards article").count());
await dumpBoard("split shot2");
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-split-shot2.png" });
console.log("LOGS:\n" + logs.join("\n"));
await ctx.close();
