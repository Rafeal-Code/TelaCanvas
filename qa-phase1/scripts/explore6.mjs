import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";
const ctx = await chromium.launchPersistentContext("/tmp/tela/profile-explore6", {
  executablePath: "/opt/google/chrome/chrome", headless: true, viewport: { width: 1024, height: 800 },
});
const page = ctx.pages()[0] || (await ctx.newPage());
const logs = [];
page.on("pageerror", (e) => logs.push("pageerror " + e.message));
page.on("console", (m) => { if (m.type() === "error") logs.push("console " + m.text()); });
await page.goto("http://127.0.0.1:17888/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1000);
await page.evaluate(() => localStorage.setItem("telaSize", "16"));
await page.locator("#boards").click();
await page.getByRole("button", { name: "新建创作台" }).click();
await page.waitForTimeout(500);
// manual storyboard
await page.getByRole("button", { name: /手动创建/ }).click();
await page.locator("#deskMenu button", { hasText: "分镜卡" }).click();
await page.waitForTimeout(400);
for (let i = 0; i < 4; i++) { await page.locator('#deskShelfCards section[data-desk-type="storyboard"] .deskCardHead button', { hasText: "镜头" }).click(); await page.waitForTimeout(100); }
// add a prompt text node for article textarea
await page.mouse.click(30, 700);
await page.getByRole("button", { name: "添加节点" }).click();
await page.waitForTimeout(200);
await page.locator("#nodePicker button", { hasText: /^提示词$/ }).click();
await page.waitForTimeout(600);
const measure = async (label) => {
  const data = await page.evaluate(() => {
    const pick = (sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const cs = getComputedStyle(e);
      return { fs: parseFloat(cs.fontSize), lh: cs.lineHeight, w: e.getBoundingClientRect().width, sw: e.scrollWidth, cw: e.clientWidth };
    };
    return {
      sizeVar: getComputedStyle(document.documentElement).getPropertyValue("--size").trim(),
      body: pick("body"),
      boards: pick("#boards"),
      deskTop: pick("#deskHost .deskTopText b"),
      deskSub: pick("#deskHost .deskTopText small"),
      composer: pick("#deskHost .deskComposer textarea"),
      manual: pick("#deskHost .deskManualBar b"),
      cardHead: pick("#deskShelfCards .deskCardHead strong"),
      tableCell: pick("#deskShelfCards .deskShotTable td.c-prompt .shotPromptPreview"),
      tableTh: pick("#deskShelfCards .deskShotTable th"),
      cardFoot: pick("#deskShelfCards .deskCardFoot .deskMuted"),
      articleTextarea: pick("#cards article textarea"),
    };
  });
  console.log(label, JSON.stringify(data, null, 1));
  return data;
};
const m16 = await measure("16px");
// preferences
await page.getByRole("button", { name: "全局设置" }).click();
await page.waitForTimeout(600);
console.log("prefs groups:", await page.locator("#preferences .prefGroupHead b").allInnerTexts());
console.log("prefs labels:", await page.locator("#preferences .prefGroupLabel").allInnerTexts());
console.log("scheme", await page.locator("#scheme").inputValue(), "size", await page.locator("#prefSize").inputValue(), "dock", await page.locator("#prefDock").inputValue(), "grab", await page.locator("#prefGrab").inputValue(), "bg", await page.locator("#prefBackground").inputValue());
const sw = await page.locator("#preferences .swatches button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { text: e.innerText, w: +r.width.toFixed(1), h: +r.height.toFixed(1), top: +r.top.toFixed(1) }; }));
console.log("swatches", sw);
// 22
await page.locator("#prefSize").fill("22");
await page.waitForTimeout(500);
const m22 = await measure("22px");
console.log("prefs 22 geometry:", await page.locator("#preferences").evaluate((e) => ({ rect: e.getBoundingClientRect().toJSON(), sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight })));
const clip = await page.evaluate(() => {
  const out = [];
  for (const e of document.querySelectorAll("#preferences label, #preferences select, #preferences button, #preferences .prefGroupHead b")) {
    const r = e.getBoundingClientRect();
    if (r.width && (e.scrollWidth > e.clientWidth + 1)) out.push({ tag: e.tagName, txt: e.innerText.slice(0, 30), sw: e.scrollWidth, cw: e.clientWidth });
  }
  return out;
});
console.log("clipped", clip);
// dark
await page.locator("#scheme").selectOption("dark");
await page.waitForTimeout(500);
console.log("theme", await page.locator("html").getAttribute("data-theme"), await page.locator("html").getAttribute("data-palette"));
console.log("logs", logs);
await page.screenshot({ path: "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots/explore-prefs22-dark.png" });
await ctx.close();
