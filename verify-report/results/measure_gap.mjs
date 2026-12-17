import { createHost } from "./server.mjs";
import { chromium } from "playwright-core";

for (const root of ["/tmp/verify/impl-patch", "/tmp/verify/base"]) {
  const host = createHost(root);
  const server = await host.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  const m = await page.evaluate(() => {
    const t = document.querySelector(".promptNode");
    const f = document.querySelector(".fileNode");
    const ta = t?.querySelector("textarea");
    const cs = ta ? getComputedStyle(ta) : null;
    return {
      textTop: t?.offsetTop, textH: t?.offsetHeight, fileTop: f?.offsetTop,
      gap: f && t ? f.offsetTop - t.offsetTop - t.offsetHeight : null,
      textW: t?.offsetWidth, textScrollH: t?.scrollHeight,
      taH: ta?.offsetHeight, taRows: ta?.rows, taStyleH: cs?.height, taMinH: cs?.minHeight,
      title: document.querySelector("#boards")?.textContent.trim(),
      cls: t?.className,
    };
  });
  console.log(root, JSON.stringify(m));
  await browser.close();
  await host.close();
}
process.exit(0);
