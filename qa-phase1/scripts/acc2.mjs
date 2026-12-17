import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";
import fs from "node:fs";

const BASE = "http://127.0.0.1:17888";
const OUT = "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots";
const PROFILE = "/tmp/tela/profile-acc2";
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

await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await page.locator("#boards").click();
await page.getByRole("button", { name: "新建创作台" }).click();
await page.locator("#deskHost .deskPanel").waitFor();
await wait(400);
for (const label of ["分镜卡", "素材卡"]) {
  await page.getByRole("button", { name: /手动创建/ }).click();
  await page.locator("#deskMenu button", { hasText: label }).click();
  await wait(350);
}
for (const type of ["storyboard", "materials"]) {
  await page.locator(`#deskShelfCards section[data-desk-type="${type}"] .deskPlaceBtn`).click();
  await wait(650);
}
let b = await board();
const back = b.nodes.find((n) => n.deskCard === "storyboard");
const front = b.nodes.find((n) => n.deskCard === "materials");
const geometry = await page.evaluate(({ backId, frontId, backX, backY, frontX, frontY }) => {
  const b = window.telaCanvas.getBoard();
  b.z = 1; b.x = 0; b.y = 0;
  const back = b.nodes.find((n) => n.id === backId);
  const front = b.nodes.find((n) => n.id === frontId);
  back.x = backX; back.y = backY; front.x = frontX; front.y = frontY;
  window.telaCanvas.draw();
  const be = document.querySelector(`#cards article[id="${backId}"]`);
  const fe = document.querySelector(`#cards article[id="${frontId}"]`);
  const band = be.querySelector(".dragBand").getBoundingClientRect();
  const out = be.querySelector(".deskPort.out").getBoundingClientRect();
  return {
    back: be.getBoundingClientRect().toJSON(), front: fe.getBoundingClientRect().toJSON(),
    band: band.toJSON(), out: out.toJSON(),
    order: [be, fe].map((e) => [...document.querySelectorAll("#cards article")].indexOf(e)),
  };
}, { backId: back.id, frontId: front.id, backX: 40, backY: 520, frontX: 64, frontY: 490 });
await wait(400);
console.log("geometry", JSON.stringify(geometry));

const point = { x: geometry.band.x + geometry.band.width / 2, y: geometry.band.y + geometry.band.height / 2 };
const stack = await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).slice(0, 5).map((n) => ({ tag: n.tagName, cls: String(n.className).slice(0, 40), art: n.closest?.("article")?.id || "" })), point);
const beforeBack = (await board()).nodes.find((n) => n.id === back.id);
await page.mouse.move(point.x, point.y);
await page.mouse.down();
await page.mouse.move(point.x + 50, point.y + 50, { steps: 8 });
await page.mouse.up();
await wait(400);
const afterBack = (await board()).nodes.find((n) => n.id === back.id);
const s21 = {
  point, stack,
  upperIsFront: stack[0]?.art === front.id,
  backBandHit: stack.some((s) => s.cls.includes("dragBand") && s.art === back.id),
  backMoved: beforeBack.x !== afterBack.x || beforeBack.y !== afterBack.y,
  before: { x: beforeBack.x, y: beforeBack.y }, after: { x: afterBack.x, y: afterBack.y },
  zOrder: geometry.order,
};
await shot("s2-overlap-band");
record("S2.1", "重叠时下层卡拖动条不穿到前卡/不抢点击", s21.upperIsFront && !s21.backBandHit && !s21.backMoved, s21);

// front covers back's output port
const geo2 = await page.evaluate(({ backId, frontId }) => {
  const b = window.telaCanvas.getBoard();
  const back = b.nodes.find((n) => n.id === backId);
  const front = b.nodes.find((n) => n.id === frontId);
  const be = document.querySelector(`#cards article[id="${backId}"]`);
  const out = be.querySelector(".deskPort.out").getBoundingClientRect();
  const inp = be.querySelector(".deskPort.in").getBoundingClientRect();
  const br = be.getBoundingClientRect();
  front.x = back.x + br.width - 90;
  front.y = back.y + (out.y - br.y) - 50;
  window.telaCanvas.draw();
  const fe = document.querySelector(`#cards article[id="${frontId}"]`);
  return { out: out.toJSON(), in: inp.toJSON(), front: fe.getBoundingClientRect().toJSON(), back: br.toJSON() };
}, { backId: back.id, frontId: front.id });
await wait(400);
const portProbe = async (r, id) => page.evaluate(({ x, y, id }) => {
  const stack = document.elementsFromPoint(x, y).slice(0, 4).map((n) => ({ tag: n.tagName, cls: String(n.className).slice(0, 40), art: n.closest?.("article")?.id || "" }));
  return { stack, hit: stack[0]?.art === id && String(stack[0].cls).includes("deskPort"), visibleStyle: (() => { const e = document.elementFromPoint(x, y); if (!e || !e.classList.contains("deskPort")) return null; const cs = getComputedStyle(e); return { border: cs.borderColor, bg: cs.backgroundColor, z: cs.zIndex, w: cs.width, h: cs.height }; })() };
}, { x: r.x + r.width / 2, y: r.y + r.height / 2, id: back.id });
const outProbe = await portProbe(geo2.out, back.id);
const inProbe = await portProbe(geo2.in, back.id);
await shot("s2-port-overlap");
record("S2.2", "重叠时下层卡输入/输出端口仍可命中（不被前卡隐藏）", outProbe.hit && inProbe.hit, { geo2, outProbe, inProbe });

fs.writeFileSync("/workspace/TelaCanvas-v0g6n624/qa-phase1/logs/acc2-results.json", JSON.stringify({ results, errors }, null, 2));
console.log("errors", errors);
await ctx.close();
