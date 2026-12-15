// Same Chrome, viewport, fixture and sample counts on both sides of a local change.
import { chromium } from "playwright-core";
import { createMockHost } from "../tests/e2e/mock-host.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const root = process.argv[2] || process.cwd();
const rev = execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], {encoding:"utf8"}).trim();
const host = createMockHost({root});
const base = "http://127.0.0.1:" + (await host.listen(0)).address().port;
const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:"chrome"});
const viewport = {width:1536, height:864};
const results = {rev, viewport, chrome:browser.version(), runs:[]};
const errors = [];
try {
  const page = await browser.newPage({viewport});
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base);
  await page.waitForFunction(() => window.telaCanvas);
  await page.evaluate(() => document.fonts.ready);
  for (const count of [10,50,100,200]) {
    const samples = await page.evaluate(async count => {
      const api = window.telaCanvas;
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const board = api.getBoard();
      Object.assign(board, {x:60,y:80,z:0.72});
      function replace(prefix) {
        const nodes = Array.from({length:count}, (_, i) => {
          const n = api.createNode(i%2 ? "video" : "text", i%6*460, Math.floor(i/6)*420, i%2 ? [prefix+(i-1)] : []);
          n.id = prefix+i;
          if (n.k === "text") n.text = "雨后的街角，灯光落在路面上。" + i;
          return n;
        });
        api.setNodes(nodes);
      }
      const measure = () => {
        const start = performance.now();
        api.draw();
        document.querySelector("#cards").lastElementChild.getBoundingClientRect();
        return performance.now() - start;
      };
      const full = [], unchanged = [], edit = [], feedback = [], zoom = [];
      for (let i=-2;i<9;i++) {
        replace("bench"+(i%2===0?"A":"B"));
        await frame();
        const first = measure();
        await frame();
        const repeat = measure();
        if(i>=0){full.push(first);unchanged.push(repeat);}
      }
      const view = document.querySelector("#view");
      for (let i=0; i<34; i++) {
        await frame();
        const start = performance.now();
        api.setVal(board.nodes[1].id,"seconds",String(5+i%2));
        document.querySelector("#cards").getBoundingClientRect();
        if (i>=4) edit.push(performance.now()-start);
        await frame();
        if (i>=4) feedback.push(performance.now()-start);
      }
      let previous = await frame();
      for (let i=0;i<64;i++) {
        view.dispatchEvent(new WheelEvent("wheel",{clientX:600,clientY:400,deltaY:i%2?-100:100,cancelable:true}));
        const next = await frame();
        if (i>=4) zoom.push(next-previous);
        previous = next;
      }
      return {count, full, unchanged, edit, feedback, zoom, cards:document.querySelectorAll("#cards article").length,
        wires:document.querySelectorAll("#lines .wireBase").length};
    }, count);
    await page.mouse.move(12, 152);
    await page.mouse.down();
    samples.pan = await page.evaluate(async () => {
      const frames = [];
      const x = window.telaCanvas.getBoard().x;
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      let prev = await frame();
      for (let i=0;i<64;i++) {
        window.dispatchEvent(new PointerEvent("pointermove", {
          pointerId:1, isPrimary:true, pointerType:"mouse", clientX:18+i, clientY:152, buttons:1,
        }));
        const now = await frame();
        if (i>=4) frames.push(now-prev);
        prev=now;
      }
      if (Math.abs(window.telaCanvas.getBoard().x-x)<55) throw Error("Pan gesture did not move the canvas");
      return frames;
    });
    await page.mouse.up();
    assert.equal(samples.cards,count);
    assert.equal(samples.wires,count/2);
    const percentile = (values, p) => Number([...values].sort((a,b)=>a-b)[Math.ceil(p*values.length)-1].toFixed(2));
    const summary = {count, fullMedian:percentile(samples.full,.5), unchangedMedian:percentile(samples.unchanged,.5),
      editSyncP95:percentile(samples.edit,.95), editNextFrameP95:percentile(samples.feedback,.95),
      zoomFrameP95:percentile(samples.zoom,.95), panFrameP95:percentile(samples.pan,.95)};
    console.log(summary);
    results.runs.push({summary, samples});
  }
  assert.deepEqual(errors, []);
  await mkdir("output/playwright", {recursive:true});
  const path = "output/playwright/bench-" + rev + "-" + Date.now() + ".json";
  await writeFile(path,JSON.stringify(results,null,2));
  console.log(browser.version(), path);
} finally {
  await browser.close();
  await host.close();
}
