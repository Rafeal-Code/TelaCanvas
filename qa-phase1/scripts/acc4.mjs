import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";
import fs from "node:fs";

const BASE = "http://127.0.0.1:17888";
const OUT = "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots";
const PROFILE = "/tmp/tela/profile-acc4";
const results = [];
const record = (id, name, pass, evidence) => { results.push({ id, name, pass, evidence }); console.log(`${pass ? "PASS" : "FAIL"} ${id} ${name} :: ${JSON.stringify(evidence)}`); };
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(PROFILE, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(PROFILE, { executablePath: "/opt/google/chrome/chrome", headless: true, viewport: { width: 1024, height: 800 } });
const page = ctx.pages()[0] || (await ctx.newPage());
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const board = () => page.evaluate(() => window.telaCanvas.getBoard());
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });
const styleOf = (sel) => page.locator(sel).evaluate((e) => { const c = getComputedStyle(e); return { cls: e.className, w: c.width, h: c.height, transform: c.transform, border: c.borderColor, bg: c.backgroundColor, shadow: c.boxShadow, z: c.zIndex, opacity: c.opacity, pe: c.pointerEvents }; });

await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await page.locator("#boards").click();
await page.getByRole("button", { name: "新建创作台" }).click();
await page.locator("#deskHost .deskPanel").waitFor();
await wait(400);
await page.getByRole("button", { name: /手动创建/ }).click();
await page.locator("#deskMenu button", { hasText: "分镜卡" }).click();
await wait(400);
const card = page.locator('#deskShelfCards section[data-desk-type="storyboard"]');
const rows = card.locator(".deskCardScroll > .deskTableWrap tbody tr[data-key]");
for (let i = 0; i < 4; i++) { await card.locator(".deskCardHead button", { hasText: "镜头" }).click(); await wait(120); }
for (let i = 0; i < 4; i++) {
  await rows.nth(i).locator(".shotPromptPreview").click();
  await rows.nth(i).locator(".shotPromptEditor").fill(`镜头${i + 1}：清晨街道，人物向前走，镜头缓慢推进`);
  await page.keyboard.press("Control+Enter");
  await wait(100);
}
// storyboard to canvas, then split #2
await card.locator(".deskPlaceBtn").click();
await wait(700);
await page.locator('#cards article .deskCardScroll > .deskTableWrap tbody tr[data-key]').nth(1).locator("button.shotSplitBtn").click();
await wait(900);
// add video with nothing selected
await page.mouse.click(20, 760);
await wait(250);
await page.getByRole("button", { name: "添加节点" }).click();
await wait(250);
await page.locator("#nodePicker button", { hasText: "Tela 视频 ›" }).click();
await wait(250);
await page.locator("#nodePicker button", { hasText: "Tela 视频（文生 / 单图）" }).click();
await wait(700);
// set 85% zoom via UI
await page.locator('footer button[data-action="actual-size"]').click();
await wait(350);
await page.locator('footer button[data-action="zoom"][data-arg="0.85"]').click();
await wait(500);
const scaleText = await page.locator("#scale").innerText();
// bring split port below the desk frame
const b0 = await board();
const split = b0.nodes.find((n) => n.k === "text" && n.sbKey === "S2");
const video = b0.nodes.find((n) => n.k === "video");
const splitSel = `#cards article[id="${split.id}"] .port.out`;
let posInfo = null;
for (let i = 0; i < 10; i++) {
  posInfo = await page.evaluate((sel) => {
    const e = document.querySelector(sel);
    const frame = document.querySelector(".deskPanelFrame")?.getBoundingClientRect();
    if (!e) return null;
    const r = e.getBoundingClientRect();
    const hit = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)[0];
    return { rect: r.toJSON(), frameBottom: frame?.bottom, hit: hit ? { tag: hit.tagName, cls: String(hit.className).slice(0, 40) } : null };
  }, splitSel);
  if (posInfo && posInfo.rect.y > posInfo.frameBottom + 10 && posInfo.rect.y + posInfo.rect.height < 790) break;
  await page.mouse.move(900, 650); await page.mouse.down(); await page.mouse.move(900, 740, { steps: 8 }); await page.mouse.up(); await wait(250);
}
record("S4.0", "85% 缩放下拆出节点端口可通过平移看见", Boolean(posInfo && posInfo.rect.y > posInfo.frameBottom + 10), { scaleText, posInfo });
await shot("s4-port-visible-85");

const sbNodeEarly = b0.nodes.find((n) => n.deskCard === "storyboard");
const deskHitBefore = await page.evaluate((sel) => {
  const e = document.querySelector(sel);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, hit = 0;
  for (let dx = -24; dx <= 24; dx++) for (let dy = -24; dy <= 24; dy++) {
    const el = document.elementFromPoint(cx + dx, cy + dy);
    if (el === e) { hit++; minX = Math.min(minX, dx); maxX = Math.max(maxX, dx); minY = Math.min(minY, dy); maxY = Math.max(maxY, dy); }
  }
  return { w: maxX - minX + 1, h: maxY - minY + 1, hit, visual: r.toJSON() };
}, `#cards article[id="${sbNodeEarly.id}"] .deskPort.out`);

// Test setup: place the split node and video side-by-side below the desk overlay so both ports are reachable.
await page.evaluate(({ sid, vid }) => {
  const b = window.telaCanvas.getBoard();
  b.z = 0.85; b.x = 0; b.y = 0;
  const s = b.nodes.find((n) => n.id === sid);
  const v = b.nodes.find((n) => n.id === vid);
  s.x = 40; s.y = 620; v.x = 560; v.y = 560;
  window.telaCanvas.draw();
}, { sid: split.id, vid: video.id });
await wait(500);

// port hit area at 85% (desk port and generic port)
const hitArea = (sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, hit = 0;
  for (let dx = -24; dx <= 24; dx++) for (let dy = -24; dy <= 24; dy++) {
    const el = document.elementFromPoint(cx + dx, cy + dy);
    if (el === e) { hit++; minX = Math.min(minX, dx); maxX = Math.max(maxX, dx); minY = Math.min(minY, dy); maxY = Math.max(maxY, dy); }
  }
  return { w: maxX - minX + 1, h: maxY - minY + 1, hit, visual: r.toJSON() };
}, sel);
const sbNode0 = b0.nodes.find((n) => n.deskCard === "storyboard");
const deskPortSel = `#cards article[id="${sbNode0.id}"] .deskPort.out`;
const genericPortSel = `#cards article[id="${video.id}"] .port.in`;
const genericHit = await hitArea(genericPortSel);
await shot("s4-hit-area-85");
record("S4.1", "85% 下创作台圆球实际命中区 >= 24px", Boolean(deskHitBefore && deskHitBefore.w >= 24 && deskHitBefore.h >= 24), { deskHit: deskHitBefore, genericHit });

// states before connection
const normalDesk = await styleOf(deskPortSel);
await page.locator(deskPortSel).first().hover();
await wait(250);
const hoverDesk = await styleOf(deskPortSel);
const states = { normalDesk, hoverDesk };
await shot("s4-port-hover");

// connect split -> video, capture can-connect while dragging
const pb = await page.locator(splitSel).boundingBox();
const tb = await page.locator(`#cards article[id="${video.id}"]`).boundingBox();
let connectInfo = {};
if (pb && tb) {
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.mouse.move(pb.x + 50, pb.y - 30, { steps: 6 });
  await page.mouse.move(tb.x + 80, tb.y + 60, { steps: 14 });
  await wait(200);
  connectInfo = {
    linking: await page.evaluate(() => document.body.classList.contains("deskLinking")),
    canConnect: await page.locator(".can-connect").count(),
    genericCan: await styleOf(`#cards article[id="${video.id}"] .port.in`),
    otherPortOpacity: await page.locator(`#cards article[id="${video.id}"] .port.in`).evaluate((e) => getComputedStyle(e).opacity),
    wireTargetOk: await page.locator("article.wireTargetOk").count(),
  };
  await shot("s4-port-canconnect");
  await page.mouse.up();
  await wait(800);
} else {
  connectInfo = { pb, tb };
}
const bConn = await board();
const videoConn = bConn.nodes.find((n) => n.id === video.id);
const linked = Boolean(videoConn?.links?.includes(split.id));
record("S4.2", "从拆出节点手动拖圆点接到视频", linked, { linked, connectInfo, toast: await page.locator("#toast").innerText().catch(() => "") });

// connection line alignment at 85%
const align = () => page.evaluate(({ splitId, videoId }) => {
  const paths = [...document.querySelectorAll("#lines path")];
  const srcPort = document.querySelector(`#cards article[id="${splitId}"] .port.out`);
  const dstPort = document.querySelector(`#cards article[id="${videoId}"] .port.in`);
  const path = paths.at(-1);
  if (!path || !srcPort || !dstPort) return null;
  const m = path.getScreenCTM();
  const p0 = path.getPointAtLength(0).matrixTransform(m);
  const p1 = path.getPointAtLength(path.getTotalLength()).matrixTransform(m);
  const a = srcPort.getBoundingClientRect(), b = dstPort.getBoundingClientRect();
  const src = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const dst = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  return { srcErr: Math.hypot(p0.x - src.x, p0.y - src.y), dstErr: Math.hypot(p1.x - dst.x, p1.y - dst.y), pathCount: paths.length, src, dst, p0: { x: p0.x, y: p0.y }, p1: { x: p1.x, y: p1.y } };
}, { splitId: split.id, videoId: video.id });
const align85 = await align();
await shot("s4-wire-85");
record("S4.3", "85% 缩放下线头两端与端口中心对齐（误差 <=1px）", Boolean(align85 && align85.srcErr <= 1 && align85.dstErr <= 1), align85);

// resize video card and re-check alignment
const handle = page.locator(`#cards article[id="${video.id}"] .resizeHandle`);
const hb = await handle.boundingBox();
if (hb) {
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + 90, { steps: 10 });
  await page.mouse.up();
  await wait(700);
}
const alignResized = await align();
await shot("s4-wire-resized");
record("S4.4", "调整节点大小后线头仍对齐（误差 <=1px）", Boolean(alignResized && alignResized.srcErr <= 1 && alignResized.dstErr <= 1), alignResized);

// linked desk port: connect storyboard card -> shotset (new storyboard edge)
const sbNode = bConn.nodes.find((n) => n.deskCard === "storyboard");
await page.evaluate((id) => { const b = window.telaCanvas.getBoard(); b.z = 0.6; b.x = 0; b.y = 0; const n = b.nodes.find((x) => x.id === id); n.x = 30; n.y = 800; window.telaCanvas.draw(); }, sbNode.id);
await wait(500);
// batch collection via more menu
const moreBtn = page.locator(`#cards article[id="${sbNode.id}"] [data-action="desk-more-actions"]`);
await moreBtn.click();
await wait(300);
await page.locator('#deskMenu [data-action="desk-split"]').click();
await wait(900);
const bSet = await board();
const storyId = bSet.nodes.find((n) => n.k === "story").id;
const set = bSet.nodes.find((n) => n.k === "shotset" && n.owner === storyId);
if (set) {
  await page.evaluate(({ sid, cid }) => { const b = window.telaCanvas.getBoard(); const s = b.nodes.find((n) => n.id === sid); const c = b.nodes.find((n) => n.id === cid); s.x = 30; s.y = 1000; c.x = 820; c.y = 1000; window.telaCanvas.draw(); }, { sid: sbNode.id, cid: set.id });
  await wait(500);
  const outSel = `#cards article[id="${sbNode.id}"] .deskPort.out`;
  const normalLinkedBefore = await styleOf(outSel);
  const op = await page.locator(outSel).boundingBox();
  const cp = await page.locator(`#cards article[id="${set.id}"]`).boundingBox();
  let linkedInfo = {};
  if (op && cp) {
    linkedInfo.stack = await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).slice(0, 4).map((n) => ({ tag: n.tagName, cls: String(n.className).slice(0, 50), art: n.closest?.("article")?.id || "" })), { x: op.x + op.width / 2, y: op.y + op.height / 2 });
    linkedInfo.op = op; linkedInfo.cp = cp;
    await page.mouse.move(op.x + op.width / 2, op.y + op.height / 2);
    await page.mouse.down();
    await page.mouse.move(op.x + 40, op.y - 20, { steps: 5 });
    await page.mouse.move(cp.x + 40, cp.y + 40, { steps: 10 });
    await wait(200);
    linkedInfo = { wireTargetOk: await page.locator("article.wireTargetOk").count(), canConnect: await page.locator(".can-connect").count() };
    await shot("s4-shotset-linkable");
    await page.mouse.up();
    await wait(700);
  }
  const bAfterSet = await board();
  const setAfter = bAfterSet.nodes.find((n) => n.id === set.id);
  const linkedAfter = await styleOf(outSel);
  states.normalLinkedBefore = normalLinkedBefore;
  states.linkedAfter = linkedAfter;
  states.linkedInfo = linkedInfo;
  record("S4.5", "分镜卡输出口可接分镜集合，已接入端口状态可辨", Boolean(setAfter?.links?.includes(sbNode.id) && linkedAfter.cls.includes("is-linked")), { setLinks: setAfter?.links, linkedAfter, linkedInfo, normalLinkedBefore });
  await shot("s4-linked");
} else {
  record("S4.5", "分镜卡输出口可接分镜集合，已接入端口状态可辨", false, { set: null });
}

fs.writeFileSync("/workspace/TelaCanvas-v0g6n624/qa-phase1/logs/acc4-results.json", JSON.stringify({ results, states, errors }, null, 2));
console.log("states", JSON.stringify(states));
console.log("errors", errors);
await ctx.close();
