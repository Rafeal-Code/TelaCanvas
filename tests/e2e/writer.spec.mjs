import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runWriterSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const errors = [];
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected) => { counts.assertions++; assert.deepEqual(actual, expected); };
  try {
    for (const theme of ["light", "dark"]) {
      const ctx = await browser.newContext({
        viewport: { width: theme === "dark" ? 1024 : 1366, height: 768 },
        deviceScaleFactor: theme === "dark" ? 1.25 : 1,
      });
      await ctx.addInitScript((mode) => localStorage.setItem("themeChoice", mode), theme);
      const open = async () => {
        const p = await ctx.newPage();
        p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(base);
        await p.waitForFunction(() => window.telaCanvas);
        return p;
      };
      const a = await open();
      const b = await open();
      const stored = (p) => p.evaluate(() => JSON.parse(localStorage.telaBoards).boards[0].title);
      const save = (p, title) => p.evaluate((t) => {
        window.telaCanvas.getBoard().title = t;
        window.telaCanvas.save();
      }, title);
      await b.locator("#archiveDialog[open]").waitFor();
      eq(await b.locator("#saved").textContent(), "本页未保存");
      await b.screenshot({path: artifactPath("screenshots/writer-" + theme + ".png")});
      await b.keyboard.press("Escape");
      await save(a, "新版分镜");
      await save(b, "旧标签页");
      eq(await stored(b), "新版分镜");
      await b.locator("#saved").click();
      const download = b.waitForEvent("download");
      await b.locator('#archiveDialog [data-action="export-backup"]').click();
      const {readFile} = await import("node:fs/promises");
      const copy = JSON.parse(await readFile(await (await download).path(), "utf8"));
      eq(copy.boards[0].title, "旧标签页");
      await a.close();
      await save(b, "不能自动接管");
      eq(await stored(b), "新版分镜");
      b.once("dialog", d => d.accept());
      await b.locator('[data-action="reload-boards"]').click();
      await b.waitForFunction(() => window.telaCanvas?.getBoard().title === "新版分镜");
      await save(b, "接管成功");
      eq(await stored(b), "接管成功");
      // An older app in the same profile can still write outside Web Locks.
      await b.evaluate(() => localStorage.setItem("telaBoards", "{broken"));
      await save(b, "旧值");
      eq(await b.evaluate(() => localStorage.telaBoards), "{broken");
      eq(await b.evaluate(() => window.telaCanvas.storage.status().paused), "stale");
      // 冲突落败方的本页内容另存为副本，较新/外部内容仍在原键。
      const conflict = await b.evaluate(() => window.telaCanvas.storage.status().conflict);
      eq(conflict?.preserved, true);
      const keptCopy = await b.evaluate(() =>
        JSON.parse(localStorage.getItem("telaBoards.conflict") || "null"));
      eq(keptCopy?.boards?.[0]?.title, "旧值");
      eq(await b.evaluate(() => localStorage.telaBoards), "{broken");
      eq(/冲突副本/.test(await b.locator("#archiveDialog").textContent()), true);
      eq(errors, []);
      await ctx.close();
      counts.cases++;
      console.log("PASS 多页冲突、导出、显式接管、外部损坏 · " + theme);
    }
    return counts;
  } finally {
    await browser.close();
  }
}
