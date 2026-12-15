// A real drag plus one minute of hidden-tab timers using Playwright's clock.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createMockHost } from "../tests/e2e/mock-host.mjs";
import { resetArtifacts, artifactPath } from "../tests/e2e/artifacts.mjs";

const browser = await chromium.launch(process.env.CHROME_PATH
  ? {executablePath:process.env.CHROME_PATH} : {channel:"chrome"});
await resetArtifacts();
try {
  for (const root of process.argv.slice(2).concat(process.cwd())) {
    const host = createMockHost({root});
    const base = "http://127.0.0.1:" + (await host.listen(0)).address().port;
    const page = await browser.newPage({viewport:{width:1366,height:768}});
    const requests = [], errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => requests.push(new URL(r.url()).pathname));
    try {
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas);
      await page.evaluate(() => {
        const app = window.telaCanvas;
        Object.assign(app.getBoard(), {x:40, y:35, z:0.8});
        app.setNodes(Array.from({length:100}, (_, i) => {
          const node = app.createNode(i%2 ? "video" : "text", (i%2)*520, Math.floor(i/2)*460, i%2 ? ["node"+(i-1)] : []);
          node.id = "node"+i;
          return node;
        }));
        app.draw();
      });
      await page.waitForTimeout(900);
      await page.evaluate(() => {
        window.paths = Array.from(document.querySelectorAll("#lines .wireBase"));
        window.oldD = window.paths[0].getAttribute("d");
        window.replaced = 0;
        new MutationObserver(records => {
          for(const record of records) window.replaced += record.removedNodes.length;
        }).observe(document.querySelector("#lines"), {childList:true});
      });
      const box = await page.locator("#node0 .dragBand").boundingBox();
      await page.mouse.move(box.x+30,box.y+5);
      await page.mouse.down();
      await page.mouse.move(box.x+90,box.y+45,{steps:20});
      await page.mouse.up();
      await page.waitForFunction(() => document.querySelector("#lines .wireBase").getAttribute("d") !== window.oldD);
      const drag = await page.evaluate(() => ({
        removedPaths:window.replaced,
        stable:window.paths.filter(el=>el.isConnected).length,
        connected:document.querySelectorAll("#lines .wireBase").length,
      }));
      const current = root === process.cwd();
      assert.equal(drag.connected,50);
      if(current) assert.equal(drag.stable,50);
      await page.screenshot({path:artifactPath("screenshots/drag-" + (current?"after":"before") + ".png")});
      await page.reload();
      await page.waitForFunction(() => window.telaCanvas);
      await page.clock.install();
      await page.clock.pauseAt(new Date(Date.now()+1000));
      await page.reload();
      await page.waitForFunction(() => window.telaCanvas && document.querySelector("#stats b"),null,{polling:100});
      await page.evaluate(() => {
        Object.defineProperty(document,"hidden",{get:()=>window.isHidden});
        window.isHidden=true;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      requests.length=0;
      for(let i=0;i<60;i++){
        await page.clock.runFor(1000);
        await page.waitForTimeout(10);
      }
      const hidden = {metrics:requests.filter(p=>p==="/metrics").length, ports:requests.filter(p=>p==="/ports").length};
      await page.evaluate(() => { window.isHidden=false; document.dispatchEvent(new Event("visibilitychange")); });
      await page.waitForTimeout(100);
      if(current){
        assert.deepEqual(hidden,{metrics:0,ports:0});
        assert.ok(requests.includes("/metrics") && requests.includes("/ports"));
      }
      assert.deepEqual(errors,[]);
      console.log({root,drag,hidden});
    } finally {
      await page.close();
      await host.close();
    }
  }
} finally {
  await browser.close();
}
