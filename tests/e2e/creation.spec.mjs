import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runCreationSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, message);
  };
  const errors = [];
  const open = async (boards, width = 1366, height = 800, colorScheme = "light") => {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme });
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.route(u => u.origin !== base, r => r.abort());
    await page.addInitScript(boards => {
      localStorage.telaBoards ??= JSON.stringify({ index: 0, boards });
    }, boards);
    return page;
  };
  try {
    const boards = Array.from({ length: 15 }, (_, i) =>
      ({ title: "风吹过站台 · " + i, x: 0, y: 0, z: 1, nodes: [] }));
    const page = await open(boards, 390, 680, "dark");
    await page.goto(base);
    const menu = page.locator("#boards");
    const blank = page.locator('[data-action="create-board"][data-arg="blank"]');
    const entries = page.locator('[data-action="change-board"]');
    await menu.click();
    eq(await blank.evaluate(b => b === document.activeElement), true, "键盘焦点进入新建项目");
    eq(await entries.count(), 15, "旧画布完整可达");
    await page.keyboard.press("Escape");
    eq(await menu.evaluate(b => b === document.activeElement), true, "Esc 返回入口");
    await menu.click();
    await entries.nth(12).click();
    await menu.click();
    await blank.click();
    await page.locator("#emptyGuide").waitFor();
    eq(await menu.textContent(), "未命名项目", "空项目可直接开始");
    await menu.click();
    await blank.click();
    eq(await menu.textContent(), "未命名项目 2", "名称不冲突");
    await page.reload();
    await menu.click();
    eq(await entries.evaluateAll(items => items.slice(0, 4).map(b => b.dataset.arg)),
      ["16", "15", "12", "0"], "刷新保留访问顺序");
    eq(await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[12].title),
      boards[12].title, "原始顺序不变");
    eq(await page.locator(".projectStart").evaluate(el => el.getBoundingClientRect().bottom < innerHeight),
      true, "新建和常用模板无需滚动");
    await page.screenshot({ path: artifactPath("screenshots/projects-dark.png") });
    await page.close();
    counts.cases++;
    console.log("PASS 项目入口 / 最近画布 / 原顺序 / 键盘操作");
    eq(errors, [], "浏览器无未处理异常");
    return counts;
  } finally {
    await browser.close();
  }
}
