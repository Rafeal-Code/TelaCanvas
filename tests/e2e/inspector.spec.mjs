import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runInspectorSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (value, expected, message) => {
    counts.assertions++;
    assert.deepEqual(value, expected, message);
  };
  try {
    for (const [width, height, theme] of [[1280, 800, "light"], [1024, 768, "dark"], [360, 680, "light"]]) {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme, deviceScaleFactor: 1.25 });
      const errors = [];
      let submissions = 0;
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(6000);
      await page.route(u => u.origin !== base, r => r.abort());
      await page.route("**/t/api/status", r => r.fulfill({ status: 502, json: {} }));
      await page.route("**/t/api/generate/**", r => { submissions++; return r.abort(); });
      await page.route("**/inspector/*.png", r => {
        if (r.request().url().endsWith("/0.png")) return r.fulfill({ status: 404 });
        const x = r.request().url().endsWith("/1.png") ? 70 : 190;
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">' +
            '<rect width="320" height="180" fill="#b590af"/><circle cx="' + x +
            '" cy="65" r="24" fill="#fffbdc"/><path d="M0 115L88 68 224 130 320 110V180H0Z" fill="#36446c"/></svg>',
        });
      });
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas);
      await page.evaluate(({ theme, width }) => {
        const app = window.telaCanvas;
        app.setTheme(theme);
        const takes = [0, 1, 2].map(i => ({
          path: "frame-" + i + ".png", url: "/inspector/" + i + ".png", params: { steps: i + 4 },
        }));
        const n = {
          ...app.createNode("image", 0, 0), id: "shot", takes, take: 2, path: takes[2].path, url: takes[2].url,
          p: { aspect: "16:9", megapixels: "4mp", steps: 9, seed: 17, cfg: 4, sampler: "auto", checkpoint: "auto",
            shift: 3, audio_mode: "auto", vram_budget: 8, batch_size: 4, first_frame_mode: "none", out_name: "" },
        };
        Object.assign(app.getBoard(), { x: width > 600 ? width - 390 : 12, y: 88, z: width > 600 ? 0.9 : 0.72 });
        app.setNodes([n]);
        app.draw();
      }, { theme, width });
      const side = page.locator("aside.editor");
      const opener = page.locator("#shot [data-action=details]");
      const preview = side.locator("[data-action=select-take]");
      const compare = side.locator("[data-action=compare-takes]");
      const take = () => page.evaluate(() => window.telaCanvas.getNode("shot").take);
      const shot = name => page.screenshot({ path: artifactPath("screenshots/inspector-" + name + "-" + width + ".png"), scale: "css" });
      eq(await side.isVisible(), false, "打开画布不占侧栏");
      await opener.focus();
      await page.keyboard.press("Enter");
      await side.waitFor();
      eq(await page.locator("#shot.current").count(), 1, "键盘选中编辑目标");
      if (width > 600) {
        eq(await side.evaluate(s => document.querySelector("#shot").getBoundingClientRect().right < s.getBoundingClientRect().left),
          true, "打开属性后保留目标节点及其操作");
      }
      eq(await side.evaluate(s => s.clientWidth >= s.scrollWidth), true, "面板无横向溢出");
      eq(await side.locator('[data-action="close-panel"]').evaluate(button => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }), true, "离线提示不遮挡收起操作");
      eq(await preview.count(), 2, "仅加载相邻两个预览");
      await shot("open");
      const search = side.locator("input[type=search]");
      await search.fill("SEED");
      const expand = side.locator("[data-action=expand-params]");
      await expand.click();
      eq(await search.inputValue(), "SEED", "展开保留搜索");
      await search.fill("");
      eq(await side.evaluate(s => {
        const groups = [...s.querySelectorAll("#fields section")].map(n => n.getBoundingClientRect());
        return groups.length > 4 && groups.every((a, i) => groups.slice(i + 1).every(b =>
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
      }), true, "展开后各参数组不相互遮挡");
      await shot("expanded");
      await expand.click();
      await side.locator('[data-key="megapixels"]').selectOption("8mp");
      eq(await page.locator('#shot [data-field-key="megapixels"]').inputValue(), "8mp", "离线设置与卡片同步");
      await side.getByRole("button", { name: "上一版" }).click();
      await preview.first().getByText("无法预览").waitFor();
      eq(await take(), 2, "翻页和预览失败不改当前版本");
      await page.evaluate(() => { window.telaCanvas.getNode("shot").busy = true; });
      await preview.nth(1).click();
      eq(await take(), 2, "任务进行中禁止切换");
      eq(await side.locator(".takeFeedback").textContent(), "任务进行中，结束后可切换版本或复用参数", "任务锁定原因可见");
      await page.evaluate(() => { delete window.telaCanvas.getNode("shot").busy; });
      await preview.nth(1).click();
      eq(await take(), 1, "点击缩略图切换版本");
      eq(await side.locator(".takeFeedback").textContent(), "已切换到第 2 版 · 可撤销", "切换反馈留在侧栏内");
      eq(await side.evaluate(s => {
        const box = s.getBoundingClientRect();
        const compare = s.querySelector("[data-action=compare-takes]").getBoundingClientRect();
        const message = s.querySelector(".takeFeedback").getBoundingClientRect();
        return message.bottom <= box.bottom + 1 && compare.bottom <= message.top;
      }), true, "切换反馈与比较入口同时可见");
      await shot("take");
      eq(await preview.nth(1).getAttribute("aria-pressed"), "true", "缩略图选中状态同步");
      await compare.click();
      await page.locator("dialog.takeCompare section").nth(1).getByText("复用参数").click();
      eq(await side.locator('[data-key="steps"]').inputValue(), "4", "复用参数后侧栏更新");
      eq(await compare.evaluate(b => b === document.activeElement), true, "比较结束焦点返回侧栏");
      await page.keyboard.press("Escape");
      eq(await side.isVisible(), false, "收起属性");
      eq(await opener.evaluate(b => b === document.activeElement), true, "收起后焦点返回细节按钮");
      eq(submissions, 0, "离线编辑与选片不提交任务");
      eq(errors, [], "无脚本异常");
      counts.cases++;
      console.log("PASS 生成属性 / 版本 / 键盘 / 离线 · " + width + " " + theme);
      await page.close();
    }
    return counts;
  } finally {
    await browser.close();
  }
}
