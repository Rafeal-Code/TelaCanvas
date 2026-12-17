import { chromium } from "/tmp/tela/impl/node_modules/playwright-core/index.mjs";
import fs from "node:fs";

const BASE = "http://127.0.0.1:17888";
const OUT = "/workspace/TelaCanvas-v0g6n624/qa-phase1/screenshots";
const PROFILE = "/tmp/tela/profile-acc1";

const results = [];
const record = (id, name, pass, evidence) => {
  results.push({ id, name, pass, evidence });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} ${name} :: ${JSON.stringify(evidence)}`);
};

fs.rmSync(PROFILE, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(PROFILE, {
  executablePath: "/opt/google/chrome/chrome",
  headless: true,
  viewport: { width: 1024, height: 800 },
});
const page = ctx.pages()[0] || (await ctx.newPage());
const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));

const board = () => page.evaluate(() => window.telaCanvas.getBoard());
const shot = async (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const wait = (ms = 300) => page.waitForTimeout(ms);

async function createStudio() {
  await page.locator("#boards").click();
  await page.getByRole("button", { name: "新建创作台" }).click();
  await page.locator("#deskHost .deskPanel").waitFor({ timeout: 5000 });
  await wait(400);
}
async function createCard(label) {
  await page.getByRole("button", { name: /手动创建/ }).click();
  await page.locator("#deskMenu button", { hasText: label }).click();
  await wait(400);
}
const dockedCard = (type) => page.locator(`#deskShelfCards section[data-desk-type="${type}"]`);
const cardRows = (type) => dockedCard(type).locator(".deskCardScroll > .deskTableWrap tbody tr[data-key]");
async function addShots(n) {
  for (let i = 0; i < n; i++) {
    await dockedCard("storyboard").locator(".deskCardHead button", { hasText: "镜头" }).click();
    await wait(120);
  }
}
async function fillPrompts(n) {
  for (let i = 0; i < n; i++) {
    await cardRows("storyboard").nth(i).locator(".shotPromptPreview").click();
    await cardRows("storyboard").nth(i).locator(".shotPromptEditor").fill(`镜头${i + 1}：清晨街道，人物向前走，镜头缓慢推进`);
    await page.keyboard.press("Control+Enter");
    await wait(100);
  }
}
async function addVideo() {
  await page.mouse.click(20, 760);
  await wait(250);
  await page.getByRole("button", { name: "添加节点" }).click();
  await wait(250);
  await page.locator("#nodePicker button", { hasText: "Tela 视频 ›" }).click();
  await wait(250);
  await page.locator("#nodePicker button", { hasText: "Tela 视频（文生 / 单图）" }).click();
  await wait(600);
}
async function panDown(times = 1, px = 120) {
  for (let i = 0; i < times; i++) {
    await page.mouse.move(900, 650);
    await page.mouse.down();
    await page.mouse.move(900, 650 + px, { steps: 8 });
    await page.mouse.up();
    await wait(250);
  }
}
async function ensurePortUsable(portSel) {
  for (let i = 0; i < 8; i++) {
    const info = await page.evaluate((sel) => {
      const e = document.querySelector(sel);
      const frame = document.querySelector(".deskPanelFrame");
      if (!e || !frame) return null;
      const r = e.getBoundingClientRect();
      const f = frame.getBoundingClientRect();
      const hit = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).slice(0, 3)
        .map((x) => ({ tag: x.tagName, cls: String(x.className).slice(0, 40), art: x.closest?.("article")?.id || "" }));
      return { port: r.toJSON(), frameBottom: f.bottom, covered: hit[0]?.cls !== "port out" && !hit.some((h) => h.cls.includes("port out")), hit };
    }, portSel);
    if (!info) return null;
    if (info.port.y + info.port.height / 2 > info.frameBottom + 6 && info.port.y + info.port.height < 790) return info;
    await panDown(1, 110);
  }
  return null;
}

await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
await wait(1200);
await createStudio();

// ---- Scenario 1: empty -> 4 shots -> drag out/retract -> split #2 -> connect video -> reload
const empty = {
  docked: await page.locator("#deskShelfCards > section").count(),
  hostVisible: await page.locator("#deskHost .deskPanel").isVisible(),
  overviewHidden: !(await page.locator("#overviewBtn").isVisible()),
  composer: await page.locator('#deskHost [data-input="desk-chat"]').count(),
};
await shot("s1-empty");
record("S1.1", "空创作台无卡片、有输入框与手动创建", empty.docked === 0 && empty.hostVisible && empty.composer === 1, empty);

await createCard("分镜卡");
await addShots(4);
await fillPrompts(4);
const b4 = await board();
const story = b4.nodes.find((n) => n.k === "story");
const sb = b4.nodes.find((n) => n.deskCard === "storyboard");
const shots4 = (story.md.match(/^## 镜头/gm) || []).length;
await shot("s1-4shots");
record("S1.2", "手动建分镜卡并加四镜，提示词写回 story.md", shots4 === 4 && sb && sb.deskPlace === "desk", { shots4, cardId: sb?.id, deskPlace: sb?.deskPlace, mdLen: story.md.length });

// drag storyboard card out by its head
const head = dockedCard("storyboard").locator(".deskCardHead");
const hb = await head.boundingBox();
await page.mouse.move(hb.x + 40, hb.y + hb.height / 2);
await page.mouse.down();
await page.mouse.move(hb.x + 80, hb.y + 40, { steps: 5 });
await page.mouse.move(500, 700, { steps: 15 });
await wait(200);
await page.mouse.up();
await wait(900);
const afterDrag = await board();
const sbDrag = afterDrag.nodes.find((n) => n.id === sb.id);
const dragOut = { count: afterDrag.nodes.length, place: sbDrag?.deskPlace, sameId: Boolean(sbDrag), article: await page.locator(`#cards article[id="${sb.id}"]`).count() };
await shot("s1-dragged-out");
record("S1.3", "拖动标题把分镜卡拉出到画布", dragOut.place === "canvas" && dragOut.article === 1 && dragOut.count === 3, dragOut);

// retract by button
await page.locator(`#cards article[id="${sb.id}"] .deskPlaceBtn`).click();
await wait(700);
const afterRetract = await board();
const sbBack = afterRetract.nodes.find((n) => n.id === sb.id);
record("S1.4", "点「收回创作台」回到台内且仍是同一节点", sbBack?.deskPlace === "desk" && afterRetract.nodes.length === 3, { place: sbBack?.deskPlace, nodes: afterRetract.nodes.length });
await shot("s1-retracted");

// split only shot 2
await cardRows("storyboard").nth(1).locator("button.shotSplitBtn").click();
await wait(900);
const afterSplit = await board();
const splitNodes = afterSplit.nodes.filter((n) => n.k === "text" && n.sbKey);
const split = splitNodes[0];
const splitInfo = { count: splitNodes.length, keys: splitNodes.map((n) => n.sbKey), toast: await page.locator("#toast").innerText().catch(() => "") };
await shot("s1-split-shot2");
record("S1.5", "只拆第 2 镜，只生成 S2 独立节点", splitNodes.length === 1 && split?.sbKey === "S2", splitInfo);

// visibility of the split node right after creation (before any pan)
const visAfterSplit = split ? await page.evaluate((id) => {
  const card = document.querySelector(`#cards article[id="${id}"]`);
  const port = card?.querySelector(".port.out");
  if (!card || !port) return null;
  const r = port.getBoundingClientRect();
  const hit = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).slice(0, 2)
    .map((x) => ({ tag: x.tagName, cls: String(x.className).slice(0, 50), art: x.closest?.("article")?.id || "" }));
  const cr = card.getBoundingClientRect();
  const frame = document.querySelector(".deskPanelFrame")?.getBoundingClientRect();
  return { card: cr.toJSON(), port: r.toJSON(), frameBottom: frame?.bottom, hit };
}, split.id) : null;
record("S1.5b", "拆出后节点端口不应被创作台浮层遮挡", Boolean(visAfterSplit && visAfterSplit.hit.some((h) => String(h.cls).includes("port"))), visAfterSplit);

// add a video node without selection, then connect the split port manually
await addVideo();
const beforeConn = await board();
const video = beforeConn.nodes.find((n) => n.k === "video");
const portSel = `#cards article[id="${split.id}"] .port.out`;
const usable = await ensurePortUsable(portSel);
const pb = await page.locator(portSel).boundingBox();
const tb = await page.locator(`#cards article[id="${video.id}"]`).boundingBox();
if (pb && tb) {
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.mouse.move(pb.x + 40, pb.y - 20, { steps: 6 });
  await page.mouse.move(tb.x + 60, tb.y + 40, { steps: 14 });
  await wait(150);
  const connecting = { can: await page.locator(".can-connect").count(), outline: await page.locator("article.wireTargetOk").count() };
  await page.mouse.up();
  await wait(700);
  const afterConn = await board();
  const v2 = afterConn.nodes.find((n) => n.id === video.id);
  const toast2 = await page.locator("#toast").innerText().catch(() => "");
  await shot("s1-connected");
  record("S1.6", "手动拖输出口圆点接到视频节点", Boolean(v2?.links?.includes(split.id)), { included: v2?.links?.includes(split.id), links: v2?.links, connecting, toast: toast2, usable });
} else {
  record("S1.6", "手动拖输出口圆点接到视频节点", false, { pb, tb, usable });
}

// reload and verify persistence
await wait(800);
await page.reload({ waitUntil: "domcontentloaded" });
await wait(1400);
const afterReload = await board();
const storyR = afterReload.nodes.find((n) => n.k === "story");
const sbR = afterReload.nodes.find((n) => n.deskCard === "storyboard");
const splitR = afterReload.nodes.find((n) => n.k === "text" && n.sbKey === "S2");
const videoR = afterReload.nodes.find((n) => n.k === "video");
const reloadInfo = {
  shots: (storyR?.md.match(/^## 镜头/gm) || []).length,
  cardPlace: sbR?.deskPlace,
  split: Boolean(splitR),
  videoLinked: Boolean(videoR?.links?.includes(splitR?.id)),
  cardCount: await page.locator("#deskShelfCards > section").count(),
};
await shot("s1-reload");
record("S1.7", "刷新后四镜、卡片位置、拆出节点与连线恢复", reloadInfo.shots === 4 && reloadInfo.split && reloadInfo.videoLinked, reloadInfo);

// ---- Scenario 6: move out/back only changes placement ----
const beforeMove = JSON.parse(JSON.stringify(await board()));
const sbNow = beforeMove.nodes.find((n) => n.deskCard === "storyboard");
const normalize = (n) => {
  const c = JSON.parse(JSON.stringify(n));
  for (const k of ["x", "y", "deskPlace", "deskLast", "width", "height"]) delete c[k];
  return c;
};
const baseNode = normalize(beforeMove.nodes.find((n) => n.id === sbNow.id));
const storyBefore = normalize(beforeMove.nodes.find((n) => n.k === "story"));
await page.locator(`#deskShelfCards section[data-desk-type="storyboard"] .deskPlaceBtn`).click();
await wait(800);
const midMove = JSON.parse(JSON.stringify(await board()));
const midNode = normalize(midMove.nodes.find((n) => n.id === sbNow.id));
const midStory = normalize(midMove.nodes.find((n) => n.k === "story"));
await page.locator(`#cards article[id="${sbNow.id}"] .deskPlaceBtn`).click();
await wait(800);
const afterBack = JSON.parse(JSON.stringify(await board()));
const backNode = normalize(afterBack.nodes.find((n) => n.id === sbNow.id));
const backStory = normalize(afterBack.nodes.find((n) => n.k === "story"));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const s6 = {
  nodeOutSame: same(baseNode, midNode), storyOutSame: same(storyBefore, midStory),
  nodeBackSame: same(baseNode, backNode), storyBackSame: same(storyBefore, backStory),
  linksBefore: sbNow.links, linksOut: midMove.nodes.find((n) => n.id === sbNow.id).links,
  linksBack: afterBack.nodes.find((n) => n.id === sbNow.id).links,
  owner: afterBack.nodes.find((n) => n.id === sbNow.id).owner,
  script: afterBack.nodes.find((n) => n.k === "story").script,
  mdShots: (afterBack.nodes.find((n) => n.k === "story").md.match(/^## 镜头/gm) || []).length,
};
record("S6", "移出/收回只改摆放，不改归属、数据与连线", s6.nodeOutSame && s6.storyOutSame && s6.nodeBackSame && s6.storyBackSame && s6.mdShots === 4, s6);

await shot("s6-after-back");
fs.writeFileSync("/workspace/TelaCanvas-v0g6n624/qa-phase1/logs/acc1-results.json", JSON.stringify({ results, consoleErrors }, null, 2));
await ctx.close();
console.log("consoleErrors", JSON.stringify(consoleErrors));
