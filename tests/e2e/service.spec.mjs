import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runServiceSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, message);
  };
  try {
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 390, height: 720 }, colorScheme: "dark" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.route(u => u.origin !== base, r => r.abort());
    let update = true;
    await page.route(base + "/canvas/identity?check=1", r => update === null ? r.abort() :
      r.fulfill({ json: { app: "TelaCanvas", role: "canvas", version: "0.1.0.dev0", update } }));
    let reply;
    const initial = new Promise(resolve => { reply = resolve; });
    await page.route(base + "/ports", r => r.fulfill({ json: { 17860: true, 17870: true } }));
    await page.route(base + "/m/api/health", r => r.fulfill({ json: {
      ok: true, engine: { ok: true, version: "Mie-test" }, comfy: { ok: true, version: "" },
    } }));
    await page.route(base + "/t/api/status", async r => { await initial; await r.continue(); }, { times: 1 });
    await page.goto(base);
    await page.locator("#health").click();
    const sync = page.locator('[data-action="sync-services"]');
    await page.getByText("本机文件已更改", { exact: false }).waitFor();
    eq(await page.locator("#canvasVersion").textContent(), "0.1.0.dev0", "画布版本独立于 Studio");
    eq(await sync.evaluate(b => b === document.activeElement), true, "键盘焦点进入检查按钮");
    eq(await page.locator(".serviceCheck").evaluate(el =>
      el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom < innerHeight), true, "窄屏可读");
    reply();
    await page.locator("#studioState").filter({ hasText: "0.4.15-test" }).waitFor();
    eq(await page.locator("#mieState").textContent(), "Mie-test", "晚到服务刷新已打开面板");
    eq(await page.locator("#comfyState").textContent(), "已连接", "可连接但缺版本号");
    eq(await page.locator("#health .dot").getAttribute("class"), "dot partial", "部分服务连接显示黄灯");
    eq(await sync.evaluate(b => b === document.activeElement), true, "刷新不丢失焦点");
    await page.screenshot({ path: artifactPath("screenshots/services-dark.png") });
    await page.keyboard.press("Escape");
    eq(await page.locator("#health").evaluate(b => b === document.activeElement), true, "关闭回到服务入口");
    counts.cases++;
    update = false;
    await page.keyboard.press("Enter");
    await page.getByText("画布程序版本一致").waitFor();
    eq(await page.locator("#hostCheck.attention").count(), 0, "本地一致不告警");
    update = null;
    await sync.click();
    await page.getByText("无法核对运行版本", { exact: false }).waitFor();
    eq(await page.locator("#hostCheck.attention").count(), 1, "诊断失败不误报正常");
    counts.cases++;
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await page.route(base + "/t/api/status", async r => { await hold; await r.continue(); });
    const previous = await sync.elementHandle();
    const request = page.waitForRequest(base + "/t/api/status");
    await sync.click();
    await request;
    eq(await sync.isDisabled(), true, "同步期间避免再次提交");
    await page.locator("#boards").click();
    const response = page.waitForResponse(base + "/t/api/status");
    release();
    await response;
    await page.waitForFunction(button => !button.disabled, previous);
    await previous.dispose();
    eq(await page.locator("aside.boards").isVisible(), true, "旧响应不重开服务面板");
    eq(errors, [], "无未捕获异常");
    counts.cases++;
    return counts;
  } finally {
    await browser.close();
  }
}
