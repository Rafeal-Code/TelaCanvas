// Isolated browser integration of all generation requests with deterministic mock replies.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createMockHost } from "./mock-host.mjs";
import { resetArtifacts, artifactPath } from "./artifacts.mjs";

await resetArtifacts();
const host = createMockHost();
const base = "http://127.0.0.1:" + (await host.listen(0)).address().port;
const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:"chrome"});
try {
  const page = await browser.newPage({ viewport:{width:1536,height:864} });
  const errors = [], sent = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.route(url => url.origin !== base, r => r.abort());
  const videos = ["/media/s1/a1.mp4", "/media/s1/r1.mp4", "/seed.mp4", "/cut.mp4"];
  for (const [index, url] of videos.entries()) {
    const width = [320, 480, 640, 640][index];
    const video = execFileSync("ffmpeg", [
      "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=" + width + "x" + width*9/16 + ":r=24:d=3",
      "-c:v", "libx264", "-preset", "ultrafast", "-movflags", "frag_keyframe+empty_moov",
      "-f", "mp4", "pipe:1",
    ], {maxBuffer: 8*1024**2});
    await page.route(u => u.pathname === url, r => r.fulfill({
      body:video, contentType:"video/mp4", headers:{"Access-Control-Allow-Origin":"*"},
    }));
  }
  const respond = (path, body) => page.route(base + path, r => {
    const req = r.request();
    if (req.method() === "POST") sent.push({ path, data:req.postDataJSON(), token:req.headers()["x-tela-submission"] });
    return r.fulfill({ json:body });
  });
  const preview = { id:"job-a", session_id:"s1", attempt_id:"a1" };
  const hd = { id:"job-b", session_id:"s1", refine_id:"r1" };
  await respond("/m/api/health", {ok:true});
  await respond("/m/api/sessions", {id:"s1"});
  await respond("/m/api/sessions/s1/preview", {jobs:[preview]});
  await respond("/m/api/sessions/s1/refine", {job:hd});
  await respond("/m/api/jobs", [preview,hd].map(j => ({...j,status:"done"})));
  await respond("/m/api/sessions/s1", {id:"s1",
    attempts:[{id:"a1",video_url:"/media/s1/a1.mp4",seed:22}],
    refines:[{id:"r1",video_url:"/media/s1/r1.mp4",seed:33}]});
  await respond("/seed/run", {id:"job-c"});
  await respond("/seed/job-c", {status:"done",path:"D:/output/seed.mp4",url:"/seed.mp4"});
  await respond("/prod/budget", {duration:3,clips:1,required_bytes:2**30,disk_free_bytes:2**35});
  await respond("/prod/render", {path:"D:/output/result.mp4",url:"/cut.mp4"});
  await page.addInitScript(() => {
    const nodes = ["text","mie","hd","seedvr","cut"].map((k,i) => ({
      k, id:"step"+i, x:410*i, y:0, p:{target_mp:2,resolution:1088,batch_size:4,frames:72}, links:i?["step"+(i-1)]:[],
      ...(i===0?{text:"雨后，山谷升起薄雾。"}:{}),
    }));
    localStorage.telaBoards ??= JSON.stringify({index:0,boards:[{title:"山谷 · 全流程",x:16,y:60,z:0.7,nodes}]});
  });
  await page.goto(base);
  await page.locator("#step1 .pressure summary").waitFor();
  for (const i of [1,2,3]) {
    const id = "step"+i;
    await page.locator("#"+id+" .run").click();
    await page.waitForFunction(id => window.telaCanvas.getNode(id).completed, id);
    const node = await page.evaluate(id => window.telaCanvas.getNode(id),id);
    assert.equal(node.takes.length,1);
    console.log("PASS",node.k,node.path);
  }
  await page.reload();
  await page.locator('[data-action="check-export"]').click();
  await page.getByText(/预计时长 3 秒/).waitFor();
  await page.locator('[data-work="render"]').click();
  await page.getByText(/已导出 · 24 fps/).waitFor();
  assert.deepEqual(sent.map(s => s.path),["/m/api/sessions","/m/api/sessions/s1/preview",
    "/m/api/sessions/s1/refine","/seed/run","/prod/budget","/prod/render"]);
  const tokens = sent.slice(1,4).map(s => s.token);
  assert.ok(tokens.every(t => t && t.length === 36));
  assert.equal(new Set(tokens).size,3);
  assert.equal(sent[2].data.attempt_id,"a1");
  assert.equal(sent[3].data.input_path,"/tmp/tela-projects/s1/r1.mp4");
  assert.equal(sent[4].data.clips[0].path,"D:/output/seed.mp4");
  assert.deepEqual(sent[4].data,sent[5].data);
  assert.deepEqual(errors,[]);
  await page.evaluate(() => document.querySelectorAll("article video").forEach(video => {
    video.preload = "auto";
    video.load();
  }));
  await page.waitForFunction(() => [...document.querySelectorAll("article video")].filter(v => v.readyState >= 2).length === 4);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("article video")].map(v=>v.videoWidth)),[320,480,640,640]);
  await page.screenshot({path:artifactPath("screenshots/chain.png")});
  console.log("PASS validated 3 distinct submission identifiers, selected inputs, reload and export");
} finally {
  await browser.close();
  await host.close();
}
