import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";

const chrome = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";
const base = process.env.BASE || "http://127.0.0.1:17888";
const profile = process.env.PROFILE || "/tmp/tela/profile-explore";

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
await page.waitForTimeout(1500);
console.log("title", await page.title());
console.log("boards text", await page.locator("#boards").innerText());
await page.locator("#boards").click();
await page.waitForTimeout(300);
console.log("panel text", (await page.locator("#panel").innerText()).slice(0, 300));
await page.getByRole("button", { name: "新建创作台" }).click();
await page.waitForTimeout(800);
console.log("desk hidden", await page.locator("#deskLayer").getAttribute("hidden"));
console.log("deskHost html", (await page.locator("#deskHost").innerHTML()).slice(0, 1200));
console.log("shelf cards html", (await page.locator("#deskShelfCards").innerHTML()).slice(0, 800));
console.log("localStorage", (await page.evaluate(() => localStorage.getItem("telaBoards")))?.slice(0, 800));
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-empty-desk.png", fullPage: false });
console.log(logs.join("\n"));
await ctx.close();
