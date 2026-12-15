import assert from "node:assert/strict";
import { artifactPath } from "./artifacts.mjs";
import { chromium } from "playwright-core";

const board = (title, text, seconds) => ({
  title, x: 40, y: 40, z: 1,
  nodes: [
    { id: "script", k: "text", x: 0, y: 40, links: [], p: {}, text },
    { id: "movie", k: "video", x: 420, y: 40, links: ["script"], p: { seconds, aspect: "16:9", mp: "0.5" } },
  ],
});

export async function runRenderingSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, message);
  };
  const pass = (label) => {
    counts.cases++;
    console.log("PASS " + label);
  };

  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route((url) => url.origin !== base, (route) => route.abort());
    await page.addInitScript((boards) => {
      localStorage.setItem("telaBoards", JSON.stringify({ index: 0, boards }));
    }, [board("夜景", "夜色中的站台", 5), board("黎明", "晨雾中的山路", 6)]);
    let previews = 0;
    page.on("request", r => { if (r.url().endsWith("/t/api/preview-cmd")) previews++; });
    await page.goto(base);
    await page.locator("#movie .pressure summary").waitFor();
    eq(previews, 1, "首次预检");
    const visible = value => page.evaluate(visible => {
      Object.defineProperty(document, "hidden", { configurable: true, value: !visible });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
    const reveal = async () => {
      const loaded = page.waitForResponse(r => r.url().endsWith("/t/api/status"));
      await visible(true);
      await loaded;
      await page.waitForTimeout(750);
    };
    eq(await page.evaluate(() => {
      const details = document.querySelector("#movie .pressure details");
      details.open = true;
      for (let i = 0; i < 10; i++) window.telaCanvas.draw();
      return details.isConnected && details.open;
    }), true, "重绘不会关闭或替换预检详情");
    await visible(false);
    await reveal();
    eq(previews, 1, "切回前台复用已有报告");
    await page.evaluate(() => {
      window.telaCanvas.setVal("movie", "seconds", 7);
      window.telaCanvas.draw();
    });
    await visible(false);
    await page.waitForTimeout(750);
    eq(previews, 1, "后台不执行排队预检");
    eq(await page.locator("#movie .pressure details").count(), 0, "不保留过期预检");
    await reveal();
    eq(previews, 2, "返回后补检已更改的参数");
    await page.route("**/t/api/status", route => route.fulfill({ json: { version: "test-changed" } }));
    await visible(false);
    await reveal();
    eq(previews, 3, "服务版本更新后重新预检");
    await page.unroute("**/t/api/status");
    await page.evaluate(() => {
      window.telaCanvas.setVal("movie", "seconds", 5);
      window.telaCanvas.draw();
    });
    await page.locator("#movie .pressure summary").waitFor();
    pass("保留预检展开状态，隐藏时暂停，恢复时只更新已失效报告");
    const prompt = page.locator("#script textarea");
    const seconds = page.locator('#movie input[data-field-key="seconds"]');
    await page.evaluate(() => {
      window.originalPrompt = new WeakRef(document.querySelector("#script textarea"));
    });
    // If the model returns to the last rendered value, a cached HTML string
    // alone cannot detect an input whose live value has changed meanwhile.
    await seconds.fill("8");
    await seconds.blur();
    eq(Number(await page.evaluate(() => window.telaCanvas.getNode("movie").p.seconds)), 8, "用户输入写回模型");
    await page.evaluate(() => {
      window.telaCanvas.setVal("movie", "seconds", 5);
      window.telaCanvas.draw();
    });
    eq(await seconds.inputValue(), "5", "恢复原值时不得复用过期的输入值");
    const pixels = page.locator("#movie .pixelNote");
    const initial = await pixels.textContent();
    eq(await page.evaluate(() => {
      const changes = new MutationObserver(() => {});
      for (const item of document.querySelectorAll("#movie .pixelNote, #movie option")) {
        changes.observe(item, { subtree: true, childList: true, characterData: true });
      }
      window.telaCanvas.setVal("movie", "seconds", 6);
      const count = changes.takeRecords().length;
      changes.disconnect();
      return count;
    }), 0, "修改时长不改写分辨率选项或说明");
    await seconds.fill("8");
    await seconds.blur();
    await page.locator('#movie select[data-field-key="aspect"]').selectOption("9:16");
    eq(await page.evaluate(() => {
      const { seconds, aspect } = window.telaCanvas.getNode("movie").p;
      return [Number(seconds), aspect, window.originalPrompt.deref() === document.querySelector("#script textarea")];
    }), [8, "9:16", true], "时长和画幅写回，无关文本框不重建");
    eq((await pixels.textContent()) !== initial, true, "画幅改变后刷新像素说明");
    const mp = page.locator('#movie select[data-field-key="mp"]');
    const aspect = page.locator('#movie select[data-field-key="aspect"]');
    await mp.selectOption("custom");
    await aspect.selectOption("4:3");
    eq(await page.evaluate(() => window.telaCanvas.getNode("movie").p.size), "832x640", "自定义尺寸跟随画幅");
    eq(await mp.locator("selectedcontent").textContent(), await pixels.textContent(),
      "选中的像素值与当前画幅同步，不能保留旧尺寸");
    await mp.selectOption("0.5");
    await aspect.selectOption("9:16");
    pass("修改视频参数只更新相关区域");

    // Count actual Chrome listeners on shared event targets, not addEventListener calls.
    const cdp = await page.context().newCDPSession(page);
    const listeners = async () => {
      const { result } = await cdp.send("Runtime.evaluate", {
        expression: '[window, document, document.querySelector("#view"), document.querySelector("#cards"),' +
          ' ...document.querySelectorAll("#cards article, #cards article *")]' +
          '.flatMap(target => Object.values(getEventListeners(target)).flat().map(listener => listener.type)).sort()',
        includeCommandLineAPI: true,
        returnByValue: true,
      });
      eq(Array.isArray(result.value), true, "已读到 Chrome 监听器数量");
      return result.value;
    };
    const before = await listeners();
    await page.evaluate(() => {
      window.oldCards = [];
      for (let i = 0; i < 10; i++) {
        for (const card of document.querySelectorAll("#cards article")) window.oldCards.push(new WeakRef(card));
        window.telaCanvas.draw();
      }
    });
    eq(await listeners(), before, "连续重绘不重复绑定监听器");
    // Both boards deliberately reuse the same node IDs.
    for (const index of [1, 0, 1, 0]) {
      await page.evaluate(() => {
        for (const el of document.querySelectorAll("#cards article")) window.oldCards.push(new WeakRef(el));
      });
      await page.locator("#boards").click();
      await page.locator('[data-action="change-board"][data-arg="' + index + '"]').click();
      eq(await prompt.inputValue(), index ? "晨雾中的山路" : "夜色中的站台", "同 ID 节点不串画布");
      eq(await seconds.inputValue(), index ? "6" : "8", "切换后参数隔离");
    }
    await page.locator("#movie .pressure summary").waitFor();
    await cdp.send("HeapProfiler.collectGarbage");
    const retained = await page.evaluate(() => window.oldCards.filter((ref) => ref.deref()?.isConnected === false).length);
    eq(retained, 0, "切换后不保留已脱离 DOM 的旧节点");
    eq(await listeners(), before, "反复重绘与切换后全局监听器数稳定");
    pass("跨画布同名节点隔离，旧节点和监听器不累积");

    await page.evaluate(() => {
      const api = window.telaCanvas;
      const movie = document.querySelector("#movie");
      if (!movie.querySelector(".run svg")) throw Error("未加载主操作图标");
      window.oldGenerator = new WeakRef(movie);
      window.previousNodes = api.getBoard().nodes;
      api.setNodes([api.getNode("script")]);
      api.draw();
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await cdp.send("HeapProfiler.collectGarbage");
    eq(await page.evaluate(() => !window.oldGenerator.deref()), true, "纯文本画布不保留上一张生成卡片及其媒体");
    await page.evaluate(() => {
      window.telaCanvas.setNodes(window.previousNodes);
      delete window.previousNodes;
      window.telaCanvas.draw();
    });
    eq(await page.locator("#movie .run svg").count(), 1, "返回生成画布后主按钮图标恢复");
    pass("从单个生成节点切换到纯文本画布后释放生成卡片");

    const draft = "窗外的霓虹灯从玻璃上闪过。\n".repeat(80);
    await prompt.fill(draft);
    const state = await page.evaluate(() => {
      const input = document.querySelector("#script textarea");
      input.focus();
      input.setSelectionRange(41, 52, "backward");
      input.scrollTop = 119;
      const scroll = input.scrollTop;
      const app = window.telaCanvas;
      app.setVal("movie", "seconds", 9);
      app.draw();
      const current = document.querySelector("#script textarea");
      return {
        same: input === current,
        focused: document.activeElement === current,
        selection: [current.selectionStart, current.selectionEnd, current.selectionDirection],
        scroll, after: current.scrollTop,
      };
    });
    eq(state.same, true, "无关节点刷新不替换正在编辑的文本框");
    eq(state.focused, true, "焦点留在提示词");
    eq(state.selection, [41, 52, "backward"], "保留反向选区与光标");
    eq(state.scroll > 0 && state.after === state.scroll, true, "保留真实滚动位置");
    eq(await prompt.inputValue(), draft, "草稿保留");
    eq(await seconds.inputValue(), "9", "同时展示另一节点的新参数");
    await page.keyboard.insertText("路灯");
    eq(await page.evaluate(() => window.telaCanvas.getNode("script").text),
      draft.slice(0, 41) + "路灯" + draft.slice(52), "继续输入只替换选中内容");
    eq(errors, [], "浏览器无未捕获异常");
    pass("重绘保留提示词编辑、反向选区和滚动");
    await page.evaluate(() => {
      const app = window.telaCanvas;
      const story = app.createNode("story", 0, 0);
      app.getBoard().nodes.push(story);
      app.draw();
    });
    const manuscript = page.locator('#cards .story textarea[data-prop="script"]');
    await manuscript.fill(draft);
    await manuscript.evaluate((input) => {
      input.focus();
      input.setSelectionRange(29, 31);
      input.scrollTop = 120;
      window.telaCanvas.setVal("movie", "seconds", 7);
      window.telaCanvas.draw();
    });
    eq(await manuscript.evaluate((input) => [
      document.activeElement === input, input.selectionStart, input.selectionEnd, input.scrollTop,
    ]), [true, 29, 31, 120], "刷新后剧本仍可原位编辑");
    await page.keyboard.insertText("夜幕");
    eq(await manuscript.inputValue(), draft.slice(0, 29) + "夜幕" + draft.slice(31), "剧本从原有选区继续输入");
    eq(errors, [], "剧本编辑无异常");
    pass("保留 AI 创作剧本框的焦点和滚动");
    // The first character changes the role-panel heading and its open markup.
    await page.locator("#cards .story .castPanel:not(.voicePanel) summary").click();
    const cast = page.locator('#cards .story textarea[data-prop="cast"]');
    await cast.fill(draft);
    await cast.evaluate((input) => {
      input.focus();
      input.setSelectionRange(29, 31, "backward");
      input.scrollTop = 120;
      window.telaCanvas.setVal("movie", "seconds", 6);
      window.telaCanvas.draw();
    });
    eq(await cast.evaluate((input) => [
      document.activeElement === input, input.selectionStart, input.selectionEnd, input.selectionDirection, input.scrollTop,
    ]), [true, 29, 31, "backward", 120], "角色卡首次填写触发结构变化也要保留焦点、选区和滚动");
    await page.keyboard.insertText("主角");
    eq(await cast.inputValue(), draft.slice(0, 29) + "主角" + draft.slice(31), "角色卡原位替换选中内容");
    eq(errors, [], "角色卡编辑无异常");
    pass("角色卡标题变化后继续输入");

    // The far card is culled by Chrome during a pan. Its placeholder must
    // reserve the content height only; padding and borders are still added.
    await page.evaluate(() => {
      const app = window.telaCanvas;
      const remote = app.createNode("text", 10000, 0);
      remote.id = "remote";
      app.getBoard().nodes.push(remote);
      app.draw();
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const height = () => page.locator("#remote").evaluate(card => card.offsetHeight);
    const initialHeight = await height();
    eq(initialHeight > 0, true, "屏外卡片具有实际高度");
    await cast.evaluate((input) => {
      input.focus();
      input.setSelectionRange(32, 37, "backward");
      input.scrollTop = 120;
    });
    await page.mouse.move(1150, 560);
    await page.mouse.wheel(0, -120);
    await page.waitForFunction(() => window.telaCanvas.getBoard().z > 1);
    eq(await cast.evaluate((input) => [
      document.activeElement === input, input.selectionStart, input.selectionEnd, input.selectionDirection, input.scrollTop,
    ]), [true, 32, 37, "backward", 120], "滚轮缩放保留角色卡编辑状态");
    const startX = await page.evaluate(() => window.telaCanvas.getBoard().x);
    await page.mouse.down();
    await page.mouse.move(1250, 600, { steps: 5 });
    await page.waitForFunction(x => window.telaCanvas.getBoard().x > x + 90, startX);
    eq(await height(), initialHeight, "平移时屏外卡片不应重复计入内边距与边框");
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector("#view").classList.contains("navigating"));
    eq(await height(), initialHeight, "平移后卡片高度不变");
    eq(errors, [], "平移和缩放无异常");
    pass("滚轮缩放保留编辑状态，平移时屏外节点尺寸稳定");

    await cast.fill("");
    await page.evaluate(() => window.telaCanvas.draw());
    eq(await cast.evaluate(input => [input.closest("details").open, document.activeElement === input]),
      [true, true], "清空最后的角色信息时仍保持展开和焦点");
    await page.keyboard.insertText("旁白");
    eq(await cast.inputValue(), "旁白", "清空后可以继续输入角色");
    pass("清空角色卡不折叠正在编辑的面板");

    await page.evaluate(() => {
      const app = window.telaCanvas;
      app.getBoard().nodes.find(n => n.k === "story").versions = ["第一稿", "第二稿"];
      app.draw();
    });
    const versions = page.locator('.story [data-change="story-version"]');
    await versions.selectOption("0");
    eq(await manuscript.inputValue(), "第一稿", "应用第一稿");
    eq(await versions.inputValue(), "", "切换后版本选择器复位");
    await manuscript.fill("修改后");
    await versions.press("ArrowDown");
    if (await versions.evaluate(select => select.matches(":open"))) {
      // Chrome's base-select opens the picker on the first arrow key.
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    }
    eq(await manuscript.inputValue(), "第一稿", "修改后仍可再次选中同一稿");
    eq(await versions.inputValue(), "", "重复应用后再次复位");
    pass("剧本草稿可重复应用");

    const minutes = page.locator('.story input[data-prop="targetMinutes"]');
    await minutes.fill("10");
    await page.evaluate(() => window.telaCanvas.draw());
    eq(await minutes.evaluate(input => [document.activeElement === input, input.value]),
      [true, "10"], "刷新长篇计划时保留时长输入焦点");
    await page.keyboard.press("ArrowUp");
    eq(await minutes.inputValue(), "11", "刷新后继续编辑时长");
    eq(errors, [], "时长输入没有调用不支持的选区 API");
    pass("长篇目标重绘后可继续输入");

    const history = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    history.on("pageerror", error => errors.push(error.message));
    await history.route(url => url.origin !== base, route => route.abort());
    const background = board("同名画布", "C", 7);
    background.nodes[1].job = "job-inactive";
    let finished = false;
    await history.route("**/t/api/history/job-inactive", route => route.fulfill({
      json: { task: finished
        ? { id: "job-inactive", status: "done", result_url: "/out.mp4", result: { path: "/tmp/finished.mp4" } }
        : { id: "job-inactive", status: "running" } },
    }));
    await history.addInitScript(boards => {
      localStorage.setItem("telaBoards", JSON.stringify({ index: 0, boards }));
    }, [
      { ...board("同名画布", "A", 5), x: 0, y: 30, z: 0.8 },
      { ...board("同名画布", "B", 6), x: 0, y: 90, z: 1 },
      background,
    ]);
    await history.goto(base);
    await history.locator("#movie .pressure summary").waitFor();
    const viewport = () => history.evaluate(() => {
      const { x, y, z } = window.telaCanvas.getBoard();
      return [x, y, z];
    });
    const nodeX = () => history.evaluate(() => window.telaCanvas.getNode("script").x);
    const switchBoard = async index => {
      await history.locator("#boards").click();
      await history.locator('[data-action="change-board"][data-arg="' + index + '"]').click();
    };
    const dragScript = async dx => {
      const band = await history.locator("#script .dragBand").boundingBox();
      const x = band.x + band.width / 2;
      const y = band.y + band.height / 2;
      await history.mouse.move(x, y);
      await history.mouse.down();
      await history.mouse.move(x + dx, y, { steps: 4 });
      await history.mouse.up();
    };
    eq(await viewport(), [0, 30, 0.8], "启动时保留横坐标为零的视口");
    await dragScript(80);
    eq(await nodeX(), 100, "缩放后的拖动位置");
    await history.keyboard.press("Control+z");
    eq(await nodeX(), 0, "撤销 A");
    finished = true;
    await history.waitForFunction(() => JSON.parse(localStorage.telaBoards).boards[2].nodes[1].completed);
    await switchBoard(1);
    eq(await viewport(), [0, 90, 1], "切换时保留横坐标为零的视口");
    await dragScript(60);
    await switchBoard(0);
    await history.keyboard.press("Control+Shift+z");
    eq(await nodeX(), 100, "切回 A 仍能重做");
    eq(await history.evaluate(() => JSON.parse(localStorage.telaBoards).boards.map(b => [
      b.nodes[0].text, b.nodes[1].job ?? null, b.nodes[1].path ?? null,
    ])), [["A", null, null], ["B", null, null], ["C", null, "/tmp/finished.mp4"]],
    "后台任务写回后重做不会串用同名节点、复活任务或覆盖产物");
    await switchBoard(1);
    await history.keyboard.press("Control+z");
    eq(await nodeX(), 0, "B 只撤销自己的拖动");
    await history.keyboard.press("Control+y");
    eq(await nodeX(), 60, "Ctrl+Y 重做 B");
    const field = history.locator("#script textarea");
    await field.focus();
    await history.keyboard.press("Control+z");
    eq(await nodeX(), 60, "文本输入框的撤销不作用于画布");
    await field.blur();
    await history.keyboard.press("Control+z");
    await field.fill("B 的新草稿");
    await field.blur();
    await history.keyboard.press("Control+y");
    eq(await field.inputValue(), "B 的新草稿", "直接输入废止旧重做分支");
    eq(await nodeX(), 0, "保留最后一次撤销后的位置");
    await history.locator("#boards").click();
    await history.locator('[data-action="create-board"][data-arg="video"]').click();
    eq((await viewport())[0] > 0, true, "新建画布仍自动适配视口");
    eq(errors, [], "独立撤销重做无异常");
    pass("各画布独立撤销重做，保留零坐标视口和原生文本快捷键");

    await switchBoard(0);
    const queue = [];
    await history.route("**/t/api/upload", async route => {
      const upload = queue.shift();
      upload.started.resolve();
      await upload.release.promise;
      await route.fulfill(upload.response);
    });
    const addFile = '[data-action="add"][data-arg="file"]';
    const replace = '#cards .fileFoot [data-action="pick"]';
    const choose = async (selector, ...names) => {
      const uploads = names.map(name => ({
        started: Promise.withResolvers(), release: Promise.withResolvers(),
        response: name === "fail.png"
          ? { status: 400, json: { detail: "上传失败" } }
          : { json: { path: name, url: "/media/" + name } },
      }));
      queue.push(...uploads);
      const chooser = history.waitForEvent("filechooser");
      await history.locator(selector).first().click();
      // Await this exact change handler even for rejected or obsolete replies.
      await history.evaluate(name => {
        const picker = document.querySelector("#picker");
        const change = picker.onchange;
        picker.onchange = event => { window[name] = change(event); };
      }, names[0]);
      await (await chooser).setFiles(names.map(name => ({ name, mimeType: "image/png", buffer: Buffer.from("mock") })));
      await uploads[0].started.promise;
      return async () => {
        for (const upload of uploads) upload.release.resolve();
        await history.evaluate(name => window[name], names[0]);
      };
    };
    const paths = (index = 0) => history.evaluate(i =>
      JSON.parse(localStorage.telaBoards).boards[i].nodes.filter(n => n.k === "file").map(n => n.path), index);
    const addText = () => history.locator('[data-action="add"][data-arg="text"]:visible').first().click();
    const texts = () => history.locator("#cards article.text").count();
    const undo = () => history.keyboard.press("Control+z");
    const redo = () => history.keyboard.press("Control+y");
    const finish = await choose(addFile, "asset.png");
    await addText();
    eq(await paths(), [], "上传中新增提示词也不保存素材占位");
    await finish();
    eq(await paths(), ["asset.png"], "上传结束后才绑定路径");
    await undo();
    eq([await paths(), await texts()], [[], 2], "整次导入可撤销，不影响之前已完成的提示词编辑");
    await redo();
    eq([await paths(), await texts()], [["asset.png"], 2], "重做恢复完整素材");
    pass("上传期间编辑只记录完成的素材，撤销重做不产生空节点");

    await addText();
    const finishReplace = await choose(replace, "new.png");
    await undo();
    eq([await paths(), await texts()], [["asset.png"], 2], "上传中可先撤销提示词");
    await switchBoard(1);
    await finishReplace();
    eq(await paths(1), [], "不写入当前同名画布");
    eq(await paths(), ["new.png"], "原画布经过撤销仍接收上传结果");
    await switchBoard(0);
    await undo();
    eq(await paths(), ["asset.png"], "只撤销后台完成的替换");
    await redo();
    eq(await paths(), ["new.png"], "恢复后台上传");
    pass("上传中先撤销再切板，原画布仍可独立撤销替换");

    const earlier = await choose(replace, "early.png");
    const later = await choose(replace, "late.png");
    await later();
    await earlier();
    eq(await paths(), ["late.png"], "迟到的旧上传不覆盖新选择");
    await (await choose(addFile, "fail.png"))();
    eq(await paths(), ["late.png"], "失败不保存空节点");
    await (await choose(replace, "fail.png", "extra.png"))();
    eq(await paths(), ["late.png", "extra.png"], "首项失败不覆盖原素材，后续项仍导入");
    await undo();
    eq(await paths(), ["late.png"], "一次导入只占用一次撤销");
    await undo();
    eq(await paths(), ["new.png"], "失败与过期请求不污染历史");
    const detached = await choose(replace, "detached.png");
    await undo();
    await detached();
    eq(await paths(), ["asset.png"], "上传期间撤销上一次替换，旧回复不会覆盖恢复的路径");
    await redo();
    eq(await paths(), ["new.png"], "放弃过期替换不影响重做");
    eq(errors, [], "导入无未捕获异常");
    pass("并发替换、部分失败和重试不会损坏已有素材");

    const sizing = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    sizing.on("pageerror", error => errors.push(error.message));
    await sizing.route(url => url.origin !== base, route => route.abort());
    await sizing.addInitScript(item => {
      localStorage.telaBoards = JSON.stringify({ index: 0, boards: [item] });
    }, board("尺寸", "午后的街角", 5));
    await sizing.goto(base);
    await sizing.locator("#movie .pressure summary").waitFor();
    eq(await sizing.locator("#cards article").evaluateAll(cards => cards.map(c => c.style.minWidth)),
      ["", ""], "默认宽度足够时不再写入冗余的最小宽度");
    const defaultWidth = await sizing.locator("#movie").evaluate(card => card.offsetWidth);
    const grip = sizing.locator("#movie .resizeHandle");
    const start = await grip.boundingBox();
    const point = [start.x + start.width / 2, start.y + start.height / 2];
    await sizing.mouse.move(...point);
    await sizing.mouse.down();
    await sizing.mouse.move(point[0] - defaultWidth, point[1]);
    await sizing.mouse.up();
    const compact = await sizing.locator("#movie").evaluate(card => ({
      width: card.offsetWidth,
      min: parseFloat(card.style.minWidth),
      titleFits: card.querySelector(".title").scrollWidth <= card.clientWidth,
    }));
    eq(compact.width, compact.min, "首轮缩窄就应用实测下限");
    eq(compact.titleFits && compact.width > 100 && compact.width < defaultWidth, true, "标题和设置入口不被挤出");
    await grip.dblclick();
    eq(await sizing.locator("#movie").evaluate(c => c.offsetWidth), defaultWidth, "重置恢复默认布局");
    eq(await sizing.evaluate(() => {
      window.telaCanvas.getNode("script").width = 1;
      window.telaCanvas.draw();
      const card = document.getElementById("script");
      return card.offsetWidth > 1 && card.offsetWidth === parseFloat(card.style.minWidth);
    }), true, "同一节点从默认宽度切到指定宽度，立即应用下限");
    eq(errors, [], "宽度测量无未捕获异常");
    await sizing.close();
    pass("宽度足够时只读测量，首次拖动与指定窄宽度仍执行约束");
    // Pointer positions are viewport-relative. The board is translated inside #view.
    const pointerPage = await browser.newPage({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1.25 });
    pointerPage.setDefaultTimeout(5000);
    pointerPage.on("pageerror", error => errors.push(error.message));
    await pointerPage.route(url => url.origin !== base, route => route.abort());
    await pointerPage.addInitScript(() => {
      localStorage.telaBoards = JSON.stringify({ index: 0, boards: [{
        title: "落点", x: 50, y: 90, z: 0.75,
        nodes: [{ id: "source", k: "text", x: 40, y: 80, links: [], text: "远山" }],
      }] });
    });
    await pointerPage.goto(base);
    await pointerPage.locator("#source").waitFor();
    const origin = await pointerPage.locator("#view").boundingBox();
    const anchor = () => pointerPage.evaluate(() => {
      const { x, y, z } = window.telaCanvas.getBoard();
      const rect = document.querySelector("#view").getBoundingClientRect();
      return [(680 - rect.left - x) / z, (310 - rect.top - y) / z];
    });
    const original = await anchor();
    await pointerPage.mouse.move(680, 310);
    await pointerPage.mouse.wheel(0, -120);
    await pointerPage.waitForFunction(() => window.telaCanvas.getBoard().z > 0.75);
    const after = await anchor();
    eq(after.every((v, k) => Math.abs(v - original[k]) < 0.001), true, "滚轮缩放保持鼠标下的画布坐标");
    const port = await pointerPage.locator("#source .port.out").boundingBox();
    await pointerPage.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await pointerPage.mouse.down();
    await pointerPage.mouse.move(640, 345, { steps: 4 });
    const wire = pointerPage.locator("#lines path.wireBase").last();
    await wire.waitFor({ state: "attached" });
    await pointerPage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    eq(await wire.evaluate(path => {
      const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
      return [Math.round(end.x), Math.round(end.y)];
    }), [640, 345], "临时连线尾端跟随光标");
    await pointerPage.screenshot({ path: artifactPath("screenshots/pointer-wire.png") });
    await pointerPage.mouse.up();
    await pointerPage.keyboard.press("Escape");
    await pointerPage.mouse.click(525, 260, { button: "right" });
    await pointerPage.locator('[data-action="place-node"][data-arg="text"]').click();
    const newest = (dx, dy) => pointerPage.evaluate(([dx, dy]) => {
      const b = window.telaCanvas.getBoard();
      const rect = document.getElementById(b.nodes.at(-1).id).getBoundingClientRect();
      return [Math.round(rect.left + dx * b.z), Math.round(rect.top + dy * b.z)];
    }, [dx, dy]);
    eq(await newest(0, 40), [525, 260], "右键菜单按标题锚点放置新节点");
    await pointerPage.route("http://127.0.0.1:17860/upload.png", r => r.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#b895ac"/></svg>',
    }));
    await pointerPage.route(base + "/t/api/upload", r => r.fulfill({ json: { path: "upload.png", url: "/upload.png" } }));
    await pointerPage.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["fixture"], "upload.png", { type: "image/png" }));
      document.querySelector("#view").dispatchEvent(new DragEvent("drop", {
        dataTransfer, bubbles: true, clientX: 930, clientY: 216,
      }));
    });
    await pointerPage.waitForFunction(() => window.telaCanvas.getBoard().nodes.at(-1).path === "upload.png");
    eq(await newest(0, 0), [930, 216], "文件拖入空白区不偏移");
    await pointerPage.route(base + "/lib/roots", r => r.fulfill({ json: ["mock"] }));
    await pointerPage.route(base + "/lib/search?*", r => r.fulfill({ json: {} }));
    await pointerPage.route(base + "/vault/tree?*", r => r.fulfill({ json: [] }));
    await pointerPage.route(base + "/vault/browse?*", r => r.fulfill({ json: {
      total: 1, items: [{ path: "mock/lake.png", rel: "lake.png", kind: "image", name: "lake.png", url: "/lake.png" }],
    } }));
    await pointerPage.route(base + "/lake.png*", r => r.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#68779e"/></svg>',
    }));
    await pointerPage.locator('[data-action="open-lib"]').click();
    await pointerPage.locator("#assets .asset").dragTo(pointerPage.locator("#view"), {
      targetPosition: { x: 860 - origin.x, y: 620 - origin.y },
    });
    await pointerPage.waitForFunction(() => window.telaCanvas.getBoard().nodes.at(-1).path === "mock/lake.png");
    eq(await newest(140, 70), [860, 620], "素材库拖放保留卡片原有锚点");
    eq(errors, [], "落点交互没有脚本异常");
    await pointerPage.screenshot({ path: artifactPath("screenshots/pointer-import.png") });
    await pointerPage.close();
    pass("非原点画布的滚轮、连线、菜单和两种素材拖入位置准确");
    return counts;
  } finally {
    await browser.close();
  }
}
