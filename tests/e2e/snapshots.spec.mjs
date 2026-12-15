import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runSnapshotSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (a, b) => { counts.assertions++; assert.deepEqual(a, b); };
  try {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({viewport: {width: theme === "light" ? 1366 : 1024, height: 768}});
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      const copies = [];
      await page.addInitScript((mode) => localStorage.setItem("themeChoice", mode), theme);
      let damaged = false;
      await page.route("**/backups**", route => {
        const url = new URL(route.request().url());
        if (route.request().method() === "POST") {
          const id = String(copies.length);
          copies.unshift({ id, auto: url.searchParams.has("auto"), data: route.request().postDataJSON() });
          return route.fulfill({json: {created: true, id}});
        }
        if (url.pathname === "/backups") return route.fulfill({
          json: copies.map(({id,auto}) => ({id,auto,time: new Date().toISOString()})),
        });
        const data = copies.find(c => c.id === url.pathname.split("/").pop()).data;
        return route.fulfill({json: damaged ? { ...data, boards: [{nodes: [{id:"s",k:"story",links:[],shots:{}}]}] } : data});
      });
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas);
      const auto = page.waitForResponse(r => r.url().endsWith("/backups?auto=1"));
      await page.evaluate(() => { window.telaCanvas.getBoard().title = "雨夜"; window.telaCanvas.save(); });
      await auto;
      eq(copies[0].data.boards[0].title, "雨夜");
      eq(copies[0].auto, true);
      await page.locator("#boards").click();
      await page.locator('[data-action="snapshots"]').click();
      await page.locator('.snapshots button').first().waitFor();
      await page.locator('[data-action="save-snapshot"]').click();
      await page.getByText("已备份到本机").waitFor();
      eq(copies.length, 2);
      eq(copies[0].auto, false);
      await page.screenshot({path: artifactPath("screenshots/backups-" + theme + ".png")});
      const stored = () => page.evaluate(() => localStorage.telaBoards);
      const before = await stored();
      damaged = true;
      page.on("dialog", dialog => dialog.accept());
      await page.locator(".snapshots button").first().click();
      await page.getByText("无法恢复这份备份", {exact: false}).waitFor();
      eq(await stored(), before);
      await page.screenshot({path: artifactPath("screenshots/invalid-backup-" + theme + ".png")});
      damaged = false;
      await page.locator(".snapshots button").last().click();
      await page.locator("#archiveDialog").waitFor({state:"hidden"});
      await page.reload();
      await page.waitForFunction(() => window.telaCanvas);
      const after = JSON.parse(await stored());
      eq(after.boards.length, JSON.parse(before).boards.length * 2);
      eq(after.boards[0].title, "雨夜");
      eq(after.boards[after.index].title, "雨夜 · 导入");
      eq(errors, []);
      counts.cases++;
      console.log("PASS 自动备份、手动备份、损坏拦截、追加恢复 · " + theme);
      await page.context().close();
    }
  } finally {
    await browser.close();
  }
  return counts;
}
