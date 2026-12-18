import {chromium} from "playwright-core";
import assert from "node:assert/strict";
import {createMockHost} from "./mock-host.mjs";

const host = createMockHost();
const server = await host.listen();
const browser = await chromium.launch(process.env.CHROME_PATH ?
  {executablePath: process.env.CHROME_PATH} : {channel: "chrome"});
try {
  const page = await browser.newPage({viewport:{width:1500,height:950}});
  const errors = [];
  page.on("pageerror", error => {errors.push(error.message); console.error(error);});
  page.setDefaultTimeout(4000);
  await page.addInitScript(() => {
    const nodes = [
      {id:"f", k:"file", x:0, y:120, path:"rain.png", url:"/rain.png"},
      {id:"s", k:"story", deskSkeleton:true, x:430, y:90},
      {id:"ghost", k:"script", x:0, y:0},
    ].map(n=>({...n, links:[],p:{}}));
    localStorage.telaBoards=JSON.stringify({index:0,boards:[{title:"流程",x:50,y:20,z:1,storyStrict:true,nodes}]});
    localStorage.themeChoice="light";
  });
  await page.route("**/rain.png", r => r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="220"><rect width="400" height="220" fill="#c4dce8"/><circle cx="295" cy="92" r="32" fill="#fff2bb"/><path d="M0 125L120 70L230 119L400 90V220H0Z" fill="#65849b"/><path d="M0 130H400V220H0Z" fill="#92b2c8"/></svg>'}));
  await page.goto("http://127.0.0.1:"+server.address().port,{waitUntil:"networkidle"});
  assert.equal(await page.locator("#ghost").count(),0);
  const start = await page.locator("#f .out").boundingBox();
  const end = await page.locator("#s .deskPort.in").boundingBox();
  await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
  await page.mouse.down();
  await page.mouse.move(end.x+end.width/2,end.y+end.height/2,{steps:10});
  await page.mouse.up();
  await page.waitForSelector("#s .deskPort.is-linked");
  assert.match(await page.innerText("#s .deskInputs"),/rain.png/);
  if(process.env.FLOW_SCREEN) await page.screenshot({path:process.env.FLOW_SCREEN});
  await page.evaluate(()=>{
    const api=window.telaCanvas;
    api.getNode("s").script="主线：小满提着旧灯，在码头等待多年未归的父亲。\n场 1｜外景·码头·黄昏·0–12 秒\n人物：小满，提着一盏旧灯。\n环境：薄雾贴着水面。\n动作：小满走到岸边。\n小满（轻声）：你还记得这盏灯吗？\n音效：远处传来汽笛。\n转场：淡出";
    api.draw();
  });
  await page.locator('[data-action="script-edit"]').click();
  await page.locator('[data-input="script-scene"][data-prop="place"]').fill("南港码头");
  if(process.env.FLOW_SCREEN) await page.locator("#s .scriptCard").screenshot({path:process.env.FLOW_SCREEN+".edit.png"});
  const action = page.locator('[data-type="action"] textarea');
  assert.ok((await action.boundingBox()).height < 42);
  await action.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  assert.equal(await action.count(),2);
  await page.keyboard.press("Backspace");
  assert.equal(await action.count(),1);
  assert.equal(await action.inputValue(),"小满走到岸边。");
  await page.locator('[data-action="script-add-block"][data-arg="environment"]').click();
  await page.locator('[data-type="environment"] textarea').last().fill("灯塔亮起。");
  await page.locator('[data-action="script-add-scene"]').click();
  await page.locator('[data-input="script-scene"][data-prop="place"]').last().fill("灯塔");
  await page.locator('[data-action="script-add-block"][data-arg="action"]').last().click();
  await page.locator('[data-type="action"] textarea').last().fill("她抬头望去，远处一艘小船正向她驶来。");
  await page.locator('[data-action="script-save"]').click();
  assert.match(await page.innerText(".scriptBody"), /南港码头/);
  assert.match(await page.innerText(".scriptBody"), /灯塔亮起/);
  assert.equal(await page.locator(".scriptSceneTitle").count(),2);
  assert.equal(await page.locator(".scriptDialogue").count(),1);
  assert.equal(await page.locator(".scriptAction").count(),2);
  if(process.env.FLOW_SCREEN) {
    await page.locator("#toast").waitFor({state:"hidden",timeout:6500});
    await page.locator(".deskSections button").filter({hasText:"剧本"}).click();
    await page.locator("#s .scriptCard").screenshot({path:process.env.FLOW_SCREEN+".script.png"});
  }
  await page.evaluate(()=>{
    const api=window.telaCanvas;
    api.getNode("s").md="## 镜头 1\n- 时长：5 秒\n- 素材：角色·小满｜必需｜参考；场景·码头｜必需｜参考\n- 键：S1\n\n海面日出。小满站在码头边，远处的灯塔逐渐熄灭，晨光照亮她的侧脸。\n\n## 镜头 2\n- 时长：5 秒\n- 素材：道具·旧灯｜必需｜参考\n- 键：S2\n\n特写。小满松开握紧的手指，灯罩上映出一个熟悉的身影。\n\n## 镜头 3\n- 时长：4 秒\n- 键：S3\n\n她抬起头，向雾中驶来的小船挥手。";
    api.draw();
  });
  await page.locator(".deskSections button").filter({hasText:"分镜"}).click();
  assert.equal(await page.locator(".deskShotTable th").count(),6);
  assert.equal(await page.locator(".deskShotTable tr[data-key=S1] .deskMatPill").count(),2);
  if(process.env.FLOW_SCREEN) await page.locator("#s .deskShotTable").screenshot({path:process.env.FLOW_SCREEN+".shots.png"});
  await page.evaluate(async ()=>{
    const api=window.telaCanvas;
    const {buildSixPartDraft}=await import("/js/board-graph.js");
    const s=api.getNode("s");
    s.md=s.md.replace("海面日出。",buildSixPartDraft("<Picture 1> 海面日出。",1));
    api.draw();
  });
  const cell=page.locator(".deskShotTable .shotPromptPreview").first();
  assert.match(await cell.innerText(),/^图1 海面日出/);
  await cell.click();
  const field=page.locator(".deskShotTable .shotPromptEditor").first();
  assert.doesNotMatch(await field.inputValue(),/subject_definitions|Picture|Shot 1/);
  await field.fill("图1 海面日出。晨光落在小满的脸上。");
  await field.press("Control+Enter");
  assert.equal(await cell.innerText(),"图1 海面日出。晨光落在小满的脸上。");
  await page.locator('[data-action="desk-video"]').first().click();
  const video=await page.evaluate(()=>window.telaCanvas.getBoard().nodes.filter(n=>n.k==="video"));
  assert.equal(video.length,1);
  assert.match(video[0].p.prompt,/<Picture 1> 海面日出。晨光/);
  assert.match(video[0].p.prompt,/fully_preserved/);
  assert.ok(!video[0].job);
  await page.evaluate(()=>{
    const api=window.telaCanvas;
    const board=api.getBoard();
    Object.assign(board,{x:50,y:50,z:1,nodes:[
      {id:"cut",k:"cut",x:10,y:50,links:[],p:{},path:"out.mp4",url:"/prod/movie/out.mp4"}
    ]});
    api.draw();
  });
  await page.locator('[data-action="post-open"]').click();
  await page.waitForSelector('.post [data-action="open-folder"]');
  await page.route("**/prod/frame", route => route.fulfill({json:{url:"/prod/frame/a.png",path:"a.png"}}));
  await page.locator(".post video").evaluate(video => Object.defineProperty(video,"duration",{value:10}));
  await page.locator('[data-action="post-frame"]').click();
  await page.waitForSelector('article.image [data-action="cover-mode"]');
  const cover=await page.evaluate(()=>window.telaCanvas.getBoard().nodes.find(n=>n.k==="image"));
  assert.equal(cover.cover,true);
  assert.equal(cover.links.length,2);
  assert.ok(!cover.job);
  await page.locator('article.image select[data-field-key="aspect"]').selectOption("9:16");
  assert.equal(await page.evaluate(()=>window.telaCanvas.getBoard().nodes.find(n=>n.cover).p.aspect),"9:16");
  await page.evaluate(()=>{
    const api=window.telaCanvas;
    const story=api.createNode("story",450,100,[]);
    story.deskSkeleton=true;
    Object.assign(api.getBoard(),{x:50,y:20,z:1,nodes:[story]});
    api.draw();
  });
  await page.route("**/t/api/upload",r=>r.fulfill({json:{path:"uploads/hash.png",url:"/hash.png"}}));
  await page.locator('[data-action="desk-add-menu"]').click();
  const chooser=page.waitForEvent("filechooser");
  await page.locator('#deskMenu [data-arg="image"]').click();
  await (await chooser).setFiles({name:"雨伞.png",mimeType:"image/png",buffer:Buffer.from("fixture")});
  await page.waitForSelector(".story .deskPort.is-linked");
  assert.match(await page.innerText(".deskInputs"),/雨伞/);
  assert.match(await page.innerText(".deskAssetRow"),/已就绪/);
  await page.route("**/tools/config",r=>r.fulfill({json:{base:"http://127.0.0.1:11434",model:"local-test"}}));
  let requests=0;
  await page.route("**/prod/ai",r=>{
    const body=r.request().postDataJSON();
    assert.match(body.instruction,/自然中文/);
    assert.match(body.text,/雨中等车/);
    requests++;
    return r.fulfill({json:{text:requests===1?"## 镜头 1\nUsing reference 1.":"## 镜头 1\n- 时长：6 秒\n- 画幅：9:16\n- 素材：道具·雨伞\n\n中景。小满撑伞在雨中等车。"}});
  });
  await page.locator('[data-input="desk-chat"]').fill("雨中等车");
  await page.locator('[data-action="desk-board"]').click();
  await page.locator('.deskError [data-action="desk-retry"]').click();
  await page.waitForSelector(".deskShotTable .shotPromptPreview");
  assert.equal(await page.innerText(".deskShotTable .shotPromptPreview"),"中景。小满撑伞在雨中等车。");
  assert.equal(await page.inputValue(".deskShotTable .c-seconds input"),"6");
  assert.equal(await page.inputValue(".deskShotTable .c-aspect select"),"9:16");
  assert.equal(requests,2);
  assert.deepEqual(errors,[]);
  console.log("Tela flow passed");
} finally {
  await browser.close();
  await host.close();
}
