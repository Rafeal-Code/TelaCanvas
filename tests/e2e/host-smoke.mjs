import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const [, , base, mode] = process.argv;
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  // Only static files and the actual backup API may reach the isolated host.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(base).origin) return route.abort();
    if (/^\/(?:$|(?:js|styles|vendor)\/|backups(?:$|\/)|[\w-]+\.(?:js|css|ico)$)/.test(url.pathname)) {
      return route.continue();
    }
    return route.fulfill({json: {}});
  });
  await page.goto(base);
  await page.waitForFunction(() => window.telaCanvas);
  if (mode === "save") {
    await page.evaluate(() => {
      window.telaCanvas.getBoard().title = "本机回读";
      window.telaCanvas.save();
    });
  }
  await page.locator("#boards").click();
  await page.locator('[data-action="snapshots"]').click();
  if (mode === "save") {
    await page.locator('[data-action="save-snapshot"]').click();
    await page.getByText("已备份到本机").waitFor();
  } else {
    page.on("dialog", d => d.accept());
    await page.locator(".snapshots button").filter({hasText: "手动"}).click();
    await page.waitForFunction(() => window.telaCanvas.getBoard().title === "本机回读 · 导入");
    const boards = await page.evaluate(() => JSON.parse(localStorage.telaBoards));
    assert.equal(boards.boards[boards.index].title, "本机回读 · 导入");
    assert.notEqual(boards.boards[0].title, "本机回读 · 导入");
  }
  assert.deepEqual(errors, []);
  console.log("PASS Chrome + CanvasHost " + mode);
} finally {
  await browser.close();
}
