const $ = (s) => document.querySelector(s),
  panel = $("aside"),
  view = $("main"),
  T = "http://127.0.0.1:17860",
  M = "http://127.0.0.1:17870";
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const icon = (n) => '<i data-lucide="' + n + '"></i>',
  icons = () => lucide.createIcons(),
  uid = () => crypto.randomUUID().slice(0, 12);
let timer;
function toast(t) {
  $("#toast").textContent = t;
  $("#toast").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#toast").hidden = true), 5000);
}
window.onunhandledrejection = (e) => toast(e.reason.message);
async function api(url, data, method) {
  const form = data instanceof FormData,
    r = await fetch(url, {
      method: method || (data ? "POST" : "GET"),
      headers: form ? {} : { "Content-Type": "application/json" },
      body: form ? data : JSON.stringify(data),
    });
  let b = await r.text();
  try {
    b = JSON.parse(b);
  } catch {}
  if (!r.ok || (b?.ok === false && !url.endsWith("health")))
    throw Error(
      typeof b === "string"
        ? b
        : typeof b.detail === "string"
          ? b.detail
          : JSON.stringify(b.detail || b.error || b),
    );
  return b;
}
const prod = (path, data) => api("http://127.0.0.1:17892/" + path, data);
const special = (k) => ["story", "cut", "scene"].includes(k);
let names = {
    text: "提示词",
    file: "参考素材",
    video: "Tela 视频",
    image: "Tela 图片",
    mie: "Mie · 预览抽卡",
    hd: "Mie · 高清重建",
    swap: "Tela 角色替换",
    upscale: "Tela 超分辨率",
    seedvr: "SeedVR2 · 视频超分",
    story: "AI 创作",
    scene: "场景搭建",
    cut: "剪辑台",
  },
  glyph = {
    story: "notebook-pen",
    scene: "box",
    cut: "scissors",
    text: "type",
    file: "image",
    video: "clapperboard",
    image: "images",
    mie: "layers",
    hd: "scan",
    swap: "users",
    upscale: "expand",
  };
let schema = {},
  studio = {},
  health = {},
  metrics = {},
  selected,
  drag,
  temp,
  undoStack = [];
function node(k, x, y, links = []) {
  return {
    id: uid(),
    k,
    x,
    y,
    links,
    p:
      {
        seedvr: {
          resolution: 1088,
          max_resolution: 0,
          batch_size: 5,
          temporal_overlap: 1,
          seed: 42,
          color_correction: "lab",
          input_noise_scale: 0,
          latent_noise_scale: 0,
        },
        video: { aspect: "16:9", mp: "0.5", seconds: 5 },
        image: { aspect: "16:9", megapixels: "4mp" },
        mie: {
          aspect: "16:9",
          frames: 107,
          mp: 0.5,
          steps: 6,
          sampler: "pika_6",
          vram_budget: "8gb",
          seed: -1,
          attention_mode: "default",
          extra_lora: "none",
          extra_lora_strength: 1,
        },
        hd: {
          target_mp: 2,
          denoise: 0.3,
          steps: 4,
          sampler: "euler",
          seed: -1,
          vram_budget: "8gb",
          first_frame_mode: "none",
          lora: "none",
          lora_strength: 1,
          attention_mode: "default",
          no_upscale: false,
        },
      }[k] || {},
  };
}
function board(k) {
  let a = node("text", 0, 0),
    b = node("file", 0, 236),
    c = node(k, 455, 0, [a.id, b.id]);
  return {
    title: names[k],
    nodes: [a, b, c, ...(k === "mie" ? [node("hd", 955, 45, [c.id])] : [])],
    z: 1,
    x: 0,
    y: 0,
  };
}
let db = JSON.parse(localStorage.telaBoards || "null") || {
    index: 0,
    boards: [board("video"), board("mie"), board("image")],
  },
  B = db.boards[db.index];
const get = (id) => B.nodes.find((n) => n.id === id),
  el = (n) => document.getElementById(n.id),
  gen = (n) => !special(n.k) && !["file", "text"].includes(n.k);
function save() {
  localStorage.telaBoards = JSON.stringify(db);
  $("#saved").textContent = "已自动保存";
  queuePressure();
}
function snapshot() {
  undoStack.push(JSON.stringify(B));
  if (undoStack.length > 40) undoStack.shift();
}
function undo() {
  if (workLock || !undoStack.length || B.nodes.some((n) => n.job || n.busy))
    return toast("暂无可撤销操作，或任务正在运行");
  B = db.boards[db.index] = JSON.parse(undoStack.pop());
  if (panel.classList.contains("editor")) panel.hidden = true;
  draw();
}
const toolbar = $("nav"),
  positions = $("#positions");
function togglePositions(open) {
  positions.hidden = !open;
  $("#dock").setAttribute("aria-expanded", String(open));
}
function dockToolbar(side) {
  toolbar.dataset.side = side;
  for (const item of positions.querySelectorAll("button"))
    item.setAttribute("aria-pressed", String(item.dataset.side === side));
  togglePositions(false);
}
dockToolbar(localStorage.telaDock || "top");
$("#dock").onclick = () => togglePositions(positions.hidden);
positions.onclick = (event) => {
  const side = event.target.closest("button")?.dataset.side;
  if (!side) return;
  localStorage.telaDock = side;
  dockToolbar(side);
  $("#dock").focus({ preventScroll: true });
};
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#dock, #positions")) togglePositions(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") togglePositions(false);
});
function show(title, html, isBoards = false) {
  panel.classList.remove(
    "matrix",
    "historyView",
    "library",
    "editor",
    "expanded",
  );
  panel.classList.toggle("boards", isBoards);
  panel.hidden = false;
  panel.innerHTML =
    '<div class="title">' +
    esc(title) +
    '<div class="sp"></div><button onclick="panel.hidden=true">' +
    icon("x") +
    "</button></div>" +
    html;
  panel.scrollTop = 0;
  icons();
}
function button(code, txt, i = "chevron-right") {
  return (
    '<button onclick="' + esc(code) + '">' + icon(i) + esc(txt) + "</button>"
  );
}
function menu() {
  show(
    "添加节点",
    Object.keys(names)
      .map((k) => button("add('" + k + "')", names[k], glyph[k] || "box"))
      .join("") +
      "<hr><p>点选已有卡片后再添加生成节点，会自动接线。也可以拖动端点自行组合。</p>",
  );
}
$("#boards").onclick = () => {
  if (!panel.hidden && panel.classList.contains("boards")) {
    panel.hidden = true;
    return;
  }
  show(
    "切换画布",
    db.boards
      .map((b, i) =>
        button(
          "change(" + i + ")",
          b.title,
          i === db.index ? "check" : "layers",
        ),
      )
      .join("") +
      "<hr>" +
      button("rename()", "重命名当前画布", "pencil") +
      button("duplicate()", "复制当前画布", "copy") +
      button("nativeBoard('turbo')", "Turbo 3+1 · 1080p 级", "zap") +
      button("nativeBoard('pika')", "Pika 4+2 · 多参考图", "images") +
      button("refBoard()", "Ref 25 步 → SeedVR2", "workflow") +
      button("create('video')", "新建视频画布", "plus") +
      button("create('mie')", "新建二阶段画布", "plus") +
      button("create('image')", "新建图片画布", "plus"),
    true,
  );
};
function rename() {
  let t = prompt("画布名称", B.title);
  if (t) {
    B.title = t;
    draw();
    panel.hidden = true;
  }
}
function create(k) {
  db.boards.push(board(k));
  change(db.boards.length - 1);
  fit();
}
function duplicate() {
  let b = structuredClone(B);
  b.title += " 副本";
  b.nodes.forEach((n) => {
    delete n.busy;
    delete n.job;
    delete n.batch;
    delete n.managed;
  });
  db.boards.push(b);
  change(db.boards.length - 1);
}
function change(i) {
  if (workLock?.n?.batch) {
    workLock.stop = true;
    workLock.n.note = "切换画布，已暂停托管";
  }
  marked.clear();
  selected = null;
  B = db.boards[(db.index = i)];
  undoStack = [];
  panel.hidden = true;
  draw();
  if (!B.x) fit();
}
function add(k) {
  snapshot();
  let a = get(selected),
    n = node(
      k,
      a ? a.x + 470 : 100 - B.x / B.z,
      a ? a.y : 115 - B.y / B.z,
      a && (gen({ k }) || k === "cut" || k === "story") && allowed(a, k)
        ? [a.id]
        : [],
    );
  while (
    B.nodes.some((m) => Math.abs(m.x - n.x) < 340 && Math.abs(m.y - n.y) < 215)
  )
    n.y += 260;
  B.nodes.push(n);
  selected = n.id;
  draw();
  fit();
  if (k === "file") pick(n.id);
}
function remove(id) {
  if (get(id)?.batch) return toast("请先结束托管");
  if (get(id).job || get(id).busy) return toast("请先取消任务");
  snapshot();
  B.nodes = B.nodes.filter((n) => n.id !== id);
  B.nodes.forEach((n) => (n.links = n.links.filter((x) => x !== id)));
  if (panel.dataset.node === id && panel.classList.contains("editor"))
    panel.hidden = true;
  draw();
}
function media(u) {
  if (!u) return "";
  let tag = /\.(mp4|webm|mov|mkv|avi)/i.test(u)
    ? "video"
    : /\.(mp3|wav|flac|ogg|m4a)/i.test(u)
      ? "audio"
      : "img";
  return (
    "<" + tag + ' class="media" controls src="' + esc(u) + '"></' + tag + ">"
  );
}
function options(obj, val) {
  return Object.entries(obj)
    .map(
      ([v, l]) =>
        '<option value="' +
        esc(v) +
        '" ' +
        (v == val ? "selected" : "") +
        ">" +
        esc(l) +
        "</option>",
    )
    .join("");
}
function field(n, k, label, values) {
  let v = n.p[k] ?? schema[n.k]?.[k]?.default ?? "",
    id = n.id;
  return (
    "<div><label>" +
    esc(label) +
    "</label>" +
    (values
      ? "<select onchange=\"setVal('" +
        id +
        "','" +
        k +
        "',this.value)\">" +
        (["mp", "megapixels"].includes(k)
          ? "<button><selectedcontent></selectedcontent></button>"
          : "") +
        values
          .map(
            (x) =>
              `<option value="${esc(x)}" ${x == v ? "selected" : ""}>${pixelOption(n, k, x)}</option>`,
          )
          .join("") +
        "</select>"
      : '<input type="number" step="any" value="' +
        esc(v) +
        '" onchange="setVal(\'' +
        id +
        "','" +
        k +
        "',this.value)\">") +
    "</div>"
  );
}
function setVal(id, k, v) {
  let n = get(id),
    d = schema[n.k]?.[k],
    type = d?.type || d?.anyOf?.[0]?.type || typeof n.p[k];
  if (v === "" && type !== "string") delete n.p[k];
  else
    n.p[k] = ["integer", "number"].includes(type)
      ? Number(v)
      : ["array", "object", "boolean"].includes(type)
        ? JSON.parse(v)
        : v;
  save();
  if (!panel.hidden && $("#fields") && panel.dataset.node === id) {
    const f = Array.from(document.querySelectorAll("#fields [data-key]")).find(
      (x) => x.dataset.key === k,
    );
    if (f) f.value = v;
    if (panel.dataset.node === id && panel.classList.contains("editor")) {
      for (const control of el(n).querySelectorAll(".row input,.row select")) {
        if (control.getAttribute("onchange")?.includes("'" + k + "'")) {
          if (
            control.tagName === "SELECT" &&
            !Array.from(control.options).some((o) => o.value === String(v))
          )
            control.add(new Option(v, v));
          control.value = v;
        }
      }
    }
  }
  if (n.k === "video" && k === "aspect" && n.p.mp === "custom") {
    const [x, y] = v.split(":").map(Number);
    if (x && y) {
      const w = Math.round(Math.sqrt((960 * 544 * x) / y) / 32) * 32;
      n.p.size = w + "x" + Math.round((960 * 544) / w / 32) * 32;
      const size = $('#fields [data-key="size"]');
      if (size && panel.dataset.node === id) size.value = n.p.size;
      save();
    }
  }
  if (n.k === "video" && k === "mp" && v === "custom" && !n.p.size) {
    n.p.size = "960x544";
    save();
  }
  syncPixels(n);
  B.nodes
    .filter((m) => ["hd", "seedvr"].includes(m.k) && m.links.includes(n.id))
    .forEach(syncPixels);
  requestAnimationFrame(lines);
}
function card(n) {
  if (special(n.k)) return workCard(n);
  let k = n.k,
    id = n.id,
    f = (...a) => field(n, ...a),
    g = gen(n);
  let body =
    k === "text"
      ? '<textarea placeholder="描述主体、动作、场景和镜头…" oninput="get(\'' +
        id +
        "').text=this.value;save()\">" +
        esc(n.text) +
        "</textarea>" +
        writerButtons(n)
      : k === "file"
        ? media(n.url) ||
          '<button class="drop" onclick="pick(\'' +
            id +
            "')\">" +
            icon("upload") +
            "点击或拖入素材<small>图片 · 视频 · 音频</small></button>"
        : '<select title="切换工作流" onchange="switchKind(\'' +
          id +
          "',this.value)\">" +
          options(
            Object.fromEntries(
              Object.entries(names)
                .slice(2)
                .filter(([k]) => !special(k)),
            ),
            k,
          ) +
          '</select><div class="row">' +
          (["image", "video", "mie"].includes(k)
            ? f("aspect", "画幅", ["16:9", "9:16", "1:1", "4:3", "3:4"]) +
              (k === "image"
                ? f("megapixels", "分辨率", ["4mp", "8mp", "16mp"])
                : f(
                    "mp",
                    "像素 MP",
                    k === "video"
                      ? [
                          ...Object.keys(
                            studio.video_size_map || {
                              0.38: 1,
                              0.5: 1,
                              0.98: 1,
                              1.5: 1,
                              "2.0": 1,
                            },
                          ),
                          "custom",
                        ]
                      : [0.38, 0.5, 0.98, 1.5, 2],
                  ) +
                  (k === "mie"
                    ? f("frames", "帧数")
                    : f("seconds", "时长 / 秒")))
            : k === "seedvr"
              ? f("resolution", "输出短边（像素）") +
                f("batch_size", "每批帧数")
              : k === "hd"
                ? f("target_mp", "目标 MP") + f("denoise", "降噪强度")
                : "") +
          "</div>" +
          pixelNote(
            n,
            ["hd", "image", "video", "mie", "seedvr"].includes(k)
              ? { hd: "target_mp", image: "megapixels", seedvr: "resolution" }[
                  k
                ] || "mp"
              : "",
          ) +
          pictureStrip(n) +
          chain(n) +
          '<div style="height:12px"></div>' +
          (media(n.url) ||
            '<div class="drop">' +
              icon(k === "image" ? "image" : "film") +
              (k === "hd" ? "连接预览后重建" : "生成结果将在这里显示") +
              "</div>") +
          '<div class="status"></div><button class="dark run" onclick="run(\'' +
          id +
          "')\"></button>";
  return (
    '<article id="' +
    id +
    '" class="' +
    (g ? "gen " : k === "text" ? "promptNode " : "") +
    (selected === id ? "focus" : "") +
    '" style="left:' +
    n.x +
    "px;top:" +
    n.y +
    "px;" +
    '"><div class="title">' +
    icon(glyph[k] || "box") +
    (g
      ? k === "video" && n.p.steps === 25 && n.p.checkpoint?.includes("ref2va")
        ? "Ref · 25 步"
        : "生成节点"
      : k === "file"
        ? fileTitle(n)
        : esc(n.shot || names[k])) +
    '<div class="sp"></div>' +
    (g
      ? button("details('" + id + "')", "细节", "sliders-horizontal")
      : '<button title="节点操作" onclick="nodeActions(event,\'' +
        id +
        "')\">" +
        icon("ellipsis") +
        "</button>") +
    "</div>" +
    body +
    (k === "file" ? fileNumber(n) : "") +
    (g
      ? '<div class="port in"></div>'
      : n.shot && n.links.includes(n.owner)
        ? '<div class="port in" style="pointer-events:none"></div>'
        : "") +
    '<div class="port out"></div></article>'
  );
}
function resetNode(button) {
  const node = get(button.closest("article").id);
  snapshot();
  delete node.width;
  delete node.height;
  draw();
}
function resizeNode(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const grip = e.currentTarget,
    card = grip.closest("article"),
    n = get(card.id);
  const width = card.offsetWidth,
    height = card.offsetHeight,
    z = B.z;
  selectNodes([n.id]);
  let moved = false;
  grip.setPointerCapture(e.pointerId);
  grip.onpointermove = (event) => {
    if (!moved) {
      snapshot();
      moved = true;
    }
    n.width = Math.max(1, Math.round(width + (event.clientX - e.clientX) / z));
    n.height = Math.max(
      1,
      Math.round(height + (event.clientY - e.clientY) / z),
    );
    sizeCard(card, n);
    lines();
  };
  grip.onlostpointercapture = () => {
    grip.onpointermove = null;
    save();
  };
}
function switchKind(id, k) {
  const updating =
    !panel.hidden &&
    panel.classList.contains("editor") &&
    panel.dataset.node === id;
  let n = get(id);
  if (!n.job && !n.busy) {
    snapshot();
    Object.assign(n, node(k, n.x, n.y, n.links), {
      id,
      url: null,
      path: null,
      result: null,
      msg: null,
      last: null,
      auto: false,
      review: false,
    });
  }
  draw();
  if (updating) details(id);
}
function status(n) {
  let a = el(n);
  if (!a || !gen(n)) return;
  a.querySelector(".run").disabled = !!n.busy;
  const box = a.querySelector(".status");
  let meter = box.querySelector("progress");
  if (n.job) {
    if (!meter) {
      meter = document.createElement("progress");
      meter.max = 100;
      box.prepend(meter);
    }
    if (n.pct == null) meter.removeAttribute("value");
    else meter.value = n.pct;
  } else meter?.remove();
  let msg = box.querySelector("span");
  const label = (n.gate ? "⌛ 完成后人工审核 · " : "") + (n.msg || "");
  if (label) {
    if (!msg) {
      msg = document.createElement("span");
      box.append(msg);
    }
    msg.textContent = label;
  } else msg?.remove();
  a.querySelector(".run").textContent = n.busy
    ? "正在检查…"
    : n.job
      ? "停止任务"
      : n.k === "seedvr"
        ? n.review
          ? "审核通过，开始超分"
          : "开始超分"
        : n.k === "hd"
          ? "高清重建"
          : n.k === "mie"
            ? "生成预览"
            : "开始生成";
}
function draw() {
  $("#boards").innerHTML = esc(B.title) + icon("chevron-down");
  $("#cards").innerHTML = B.nodes.map(card).join("");
  if (selected && !marked.has(selected)) marked.clear();
  for (const key of marked) if (!get(key)) marked.delete(key);
  reflectSelection();
  B.nodes.forEach(status);
  monitorBatch();
  for (const n of B.nodes) {
    const a = el(n);
    if (localStorage.grabMode !== "title")
      a.insertAdjacentHTML(
        "afterbegin",
        '<div class="dragBand" title="拖动节点 · 右键打开菜单"></div>',
      );
    sizeCard(a, n);
    a.insertAdjacentHTML(
      "beforeend",
      `<button class="resizeHandle ${n.k === "text" ? "grip" : ""}" aria-label="调整${esc(names[n.k])}节点大小" title="拖动调整宽高，双击恢复" onpointerdown="resizeNode(event)" ondblclick="event.stopPropagation();resetNode(this)"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 13L13 3M9 13L13 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>`,
    );
    if (gen(n))
      a.querySelector(".run").insertAdjacentHTML(
        "beforebegin",
        '<div class="pressure"></div>',
      );
    if (n.k === "scene") paintScene(n);
  }
  icons();
  B.nodes.forEach((n) => cardMinimum(el(n)));
  transform();
  lines();
  save();
}
function transform() {
  $("#world").style.transform =
    "translate(" + B.x + "px," + B.y + "px) scale(" + B.z + ")";
  view.style.backgroundPosition = B.x + "px " + B.y + "px";
  view.style.backgroundSize = 22 * B.z + "px " + 22 * B.z + "px";
  if (!drag) $("#scale").textContent = Math.round(B.z * 100) + "%";
}
let lastLines = null;
function lines() {
  let svg = "";
  const hint = $("#hint"),
    bounds = hint.getBoundingClientRect();
  hint.style.visibility = B.nodes.some((n) => {
    const a = el(n)?.getBoundingClientRect();
    return (
      a &&
      a.bottom >= bounds.top - 8 &&
      a.top < bounds.bottom &&
      a.right >= bounds.left &&
      a.left <= bounds.right
    );
  })
    ? "hidden"
    : "visible";
  function line(a, x, y, live = false) {
    let l = a.x + el(a).offsetWidth,
      t = a.y + el(a).offsetHeight / 2,
      d = Math.max(55, Math.abs(x - l) * 0.5);
    const path = `M${l} ${t} C${l + d} ${t} ${x - d} ${y} ${x} ${y}`;
    svg += `<path class="wireBase" d="${path}"/><path class="wireFlow ${live ? "live" : ""}" d="${path}"/>`;
  }
  const busy = (n) => n.job || n.busy || workLock?.n === n;
  for (let n of B.nodes)
    for (let id of n.links) {
      const a = get(id);
      if (a) line(a, n.x, n.y + el(n).offsetHeight / 2, busy(n) || busy(a));
    }
  if (temp && temp.x != null) {
    if (temp.reverse) {
      const x = temp.n.x,
        y = temp.n.y + el(temp.n).offsetHeight / 2;
      svg +=
        '<path d="M' +
        temp.x +
        " " +
        temp.y +
        " C" +
        (temp.x + 70) +
        " " +
        temp.y +
        " " +
        (x - 70) +
        " " +
        y +
        " " +
        x +
        " " +
        y +
        '" fill="none" stroke="var(--wire)" stroke-width="var(--thickness)"/>';
    } else line(temp.n, temp.x, temp.y);
  }
  if (svg !== lastLines) {
    $("#lines").innerHTML = svg;
    lastLines = svg;
  }
}
function fit() {
  fitNodes(B.nodes);
}
function fitNodes(nodes) {
  if (!nodes.length) return;
  let l = Math.min(...nodes.map((n) => n.x)),
    t = Math.min(...nodes.map((n) => n.y)),
    w = Math.max(...nodes.map((n) => n.x + el(n).offsetWidth)) - l,
    h = Math.max(...nodes.map((n) => n.y + el(n).offsetHeight)) - t;
  const margin = !vault.hidden && innerWidth > 860 ? vault.offsetWidth + 24 : 0;
  const end =
    !panel.hidden &&
    !panel.classList.contains("boards") &&
    innerWidth - margin > 920
      ? panel.offsetWidth + 24
      : 0;
  B.z = Math.max(
    0.12,
    Math.min(
      1.12,
      (view.clientWidth - margin - end - 105) / w,
      (view.clientHeight - 176) / h,
    ),
  );
  B.x = (view.clientWidth + margin - end - w * B.z) / 2 - l * B.z;
  B.y = (view.clientHeight - h * B.z) / 2 - t * B.z;
  transform();
  save();
}
let zoomTimer;
window.addEventListener("pagehide", () => {
  if (zoomTimer) save();
});
function zoom(s, x = view.clientWidth / 2, y = view.clientHeight / 2) {
  let z = Math.min(2.4, Math.max(0.12, B.z * s));
  B.x = x - ((x - B.x) * z) / B.z;
  B.y = y - ((y - B.y) * z) / B.z;
  B.z = z;
  transform();
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => {
    zoomTimer = null;
    save();
    lines();
  }, 160);
}
function layout() {
  snapshot();
  let ys = {},
    depth = (n) =>
      n.links.length ? 1 + Math.max(...n.links.map((id) => depth(get(id)))) : 0;
  const widths = [];
  for (const n of B.nodes) {
    const i = depth(n);
    widths[i] = Math.max(widths[i] || 0, el(n).offsetWidth + 110);
  }
  for (let n of B.nodes) {
    let i = depth(n);
    n.x = widths.slice(0, i).reduce((a, b) => a + b, 0);
    n.y = ys[i] || 0;
    ys[i] = n.y + el(n).offsetHeight + 40;
  }
  draw();
  fit();
}
view.onwheel = (e) => {
  if (drag || temp) {
    e.preventDefault();
    return;
  }
  if (
    e.target.closest(
      "textarea,select,.workNode details,.clipList,.timeline,.prepRefs",
    )
  )
    return;
  e.preventDefault();
  zoom(e.deltaY > 0 ? 0.91 : 1.1, e.clientX, e.clientY - 64);
};
const choices = $("#choices");
let pending;
function dismissChoices() {
  choices.hidden = true;
  pending = null;
}
function allowed(a, k) {
  if (!a) return true;
  if (k === "story") return !special(a.k);
  if (k === "cut")
    return ["video", "seedvr", "hd", "mie", "upscale", "swap", "file"].includes(
      a.k,
    );
  if (special(k) || special(a.k)) return false;
  const type =
    a.k === "file" && a.path
      ? { 视频参考: "video", 音频参考: "audio", 图像参考: "image" }[
          fileTitle(a)
        ]
      : a.k;
  if (k === "hd") return type === "mie" || !!a.result?.attempt_id;
  if (k === "seedvr")
    return ["video", "file", "mie", "hd", "upscale", "swap", "seedvr"].includes(
      type,
    );
  if (k === "upscale") return !["text", "audio"].includes(type);
  if (["image", "mie"].includes(k))
    return ["image", "text", "file"].includes(type);
  if (k === "swap") return type !== "audio";
  return !["file", "text"].includes(k);
}
function nodeMenu(e, source, reverse = false) {
  const x = e.clientX,
    y = e.clientY;
  const keys = Object.keys(names).filter(
    (k) => !source || (reverse ? allowed({ k }, source.k) : allowed(source, k)),
  );
  pending = { x: (x - B.x) / B.z, y: (y - 64 - B.y) / B.z, source, reverse };
  choices.innerHTML =
    "<small>" +
    (!source ? "添加节点" : reverse ? "添加并连接上游" : "添加并连接下游") +
    "</small>" +
    keys
      .map((k) => button("placeNode('" + k + "')", names[k], glyph[k] || "box"))
      .join("");
  choices.hidden = false;
  icons();
  choices.style.left =
    Math.max(8, Math.min(innerWidth - choices.offsetWidth - 8, x + 6)) + "px";
  choices.style.top =
    Math.max(66, Math.min(innerHeight - choices.offsetHeight - 8, y + 4)) +
    "px";
}
function placeNode(k) {
  if (!pending) return;
  const { x, y, source, reverse } = pending;
  dismissChoices();
  if (source && get(source.id) !== source) return;
  snapshot();
  const n = node(
    k,
    x - (reverse ? 390 : 0),
    y - 40,
    source && !reverse ? [source.id] : [],
  );
  if (source && reverse) source.links.push(n.id);
  B.nodes.push(n);
  selected = n.id;
  draw();
  if (source) n.y = y - el(n).offsetHeight / 2;
  el(n).style.top = n.y + "px";
  const rect = el(n).getBoundingClientRect(),
    left = vault.hidden ? 10 : vault.getBoundingClientRect().right + 8,
    right =
      panel.hidden || panel.classList.contains("boards")
        ? innerWidth - 10
        : panel.getBoundingClientRect().left - 8;
  if (right - left > rect.width)
    B.x += Math.max(left - rect.left, Math.min(0, right - rect.right));
  B.y += Math.max(80 - rect.top, Math.min(0, innerHeight - rect.bottom - 10));
  transform();
  lines();
  save();
  if (
    !panel.hidden &&
    panel.classList.contains("editor") &&
    source?.id === panel.dataset.node
  )
    details(source.id);
}
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#choices")) dismissChoices();
});
function blankMenu(e) {
  if (e.target.closest("article") || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  nodeMenu(e);
}
view.ondblclick = blankMenu;
view.oncontextmenu = (e) => {
  const head = e.target.closest("article .title,article .dragBand");
  if (!head) return blankMenu(e);
  e.preventDefault();
  nodeActions(
    {
      currentTarget: {
        getBoundingClientRect: () => ({
          top: e.clientY,
          bottom: e.clientY,
          right: e.clientX + 135,
        }),
      },
    },
    head.closest("article").id,
  );
};
let gestureId = null;
let marked = new Set();
const marquee = document.createElement("div");
marquee.id = "marquee";
marquee.hidden = true;
view.append(marquee);
const countMark = document.createElement("div");
countMark.id = "selectionInfo";
countMark.hidden = true;
document.body.append(countMark);
function reflectSelection() {
  for (const a of document.querySelectorAll("#cards article"))
    a.classList.toggle("focus", marked.has(a.id) || a.id === selected);
  countMark.hidden = marked.size < 2;
  countMark.textContent =
    "已选 " + marked.size + " 个节点　·　拖动顶部一起移动　·　Esc 取消";
}
function selectNodes(ids) {
  marked = new Set(ids);
  selected = marked.size === 1 ? [...marked][0] : undefined;
  reflectSelection();
}
function selectBox(e) {
  const { sx, sy, bounds, cards, base } = drag;
  const l = Math.min(sx, e.clientX),
    t = Math.min(sy, e.clientY),
    r = Math.max(sx, e.clientX),
    b = Math.max(sy, e.clientY);
  marquee.hidden = false;
  Object.assign(marquee.style, {
    left: l - bounds.left + "px",
    top: t - bounds.top + "px",
    width: r - l + "px",
    height: b - t + "px",
  });
  const ids = cards
    .filter(
      ([id, rect]) =>
        rect.left < r && rect.right > l && rect.top < b && rect.bottom > t,
    )
    .map(([id]) => id);
  selectNodes([...base, ...ids]);
}

function stopGesture() {
  if (gestureId === null) return;
  flushMotion();
  marquee.hidden = true;
  if (drag?.moved && !drag.selecting) save();
  const id = gestureId;
  gestureId = null;
  document.body.classList.remove("canvasGesture");
  temp = drag = null;
  if (view.hasPointerCapture(id)) view.releasePointerCapture(id);
  lines();
}
view.addEventListener("lostpointercapture", (e) => {
  if (e.pointerId === gestureId) stopGesture();
});
window.addEventListener("blur", stopGesture);
view.addEventListener("dragstart", (e) => {
  if (!e.target.closest("textarea,input,[contenteditable=true]"))
    e.preventDefault();
});
view.onpointerdown = (e) => {
  if (e.button !== 0 || !e.isPrimary || gestureId !== null) return;
  let a = e.target.closest("article"),
    n = a && get(a.id);
  const ctrl = e.ctrlKey || e.metaKey;
  if (
    e.target.closest(
      "button,input,select,textarea,video,audio,summary,label,a,[contenteditable=true]",
    )
  ) {
    if (n && !marked.has(n.id)) selectNodes([n.id]);
    return;
  }
  const port = e.target.closest(".port"),
    handle = e.target.closest(
      localStorage.grabMode === "title" ? ".title" : ".dragBand",
    );
  if (port) {
    selectNodes([n.id]);
    temp = { n, reverse: !!e.target.closest(".in") };
  } else if (ctrl && n && !handle) {
    e.preventDefault();
    const ids = new Set(marked);
    if (selected) ids.add(selected);
    if (!ids.delete(n.id)) ids.add(n.id);
    selectNodes(ids);
    return;
  } else if (!a || handle) {
    const before = new Set(marked);
    if (selected) before.add(selected);
    if (!a) {
      if (!ctrl || !e.shiftKey) selectNodes([]);
    } else if (!before.has(n.id)) {
      selectNodes(ctrl ? [...before, n.id] : [n.id]);
    }
    drag = {
      n,
      x: e.clientX,
      y: e.clientY,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
      selecting: !a && ctrl,
      toggle: n && ctrl && before.has(n.id),
      before,
      members: n ? B.nodes.filter((m) => marked.has(m.id) || n === m) : [],
    };
    if (drag.selecting) {
      drag.base = e.shiftKey ? [...before] : [];
      drag.bounds = view.getBoundingClientRect();
      drag.cards = B.nodes.map((m) => [m.id, el(m).getBoundingClientRect()]);
    }
  } else if (n && !marked.has(n.id)) selectNodes([n.id]);
  if (drag || temp) {
    e.preventDefault();
    if (document.activeElement?.matches("input, textarea, select"))
      document.activeElement.blur();
    window.getSelection()?.removeAllRanges();
    gestureId = e.pointerId;
    view.setPointerCapture(gestureId);
    document.body.classList.add("canvasGesture");
  }
};
let frame = 0,
  lastMotion;
function flushMotion() {
  cancelAnimationFrame(frame);
  frame = 0;
  if (lastMotion) moveCanvas(lastMotion);
  lastMotion = null;
}
window.onpointermove = (e) => {
  if (e.pointerId === gestureId) {
    lastMotion = e;
    if (!frame) frame = requestAnimationFrame(flushMotion);
  }
};
function moveCanvas(e) {
  if (e.pointerId !== gestureId) return;
  if (temp) {
    temp.x = (e.clientX - B.x) / B.z;
    temp.y = (e.clientY - 64 - B.y) / B.z;
    lines();
  }
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4)
    return;
  if (!drag.moved && drag.n) snapshot();
  drag.moved = true;
  if (drag.selecting) return selectBox(e);
  const { n, x, y } = drag,
    dx = e.clientX - x,
    dy = e.clientY - y;
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (!n) {
    B.x += dx;
    B.y += dy;
    transform();
    return;
  }
  for (const m of drag.members) {
    if (!el(m)) continue;
    m.x += dx / B.z;
    m.y += dy / B.z;
    el(m).style.left = m.x + "px";
    el(m).style.top = m.y + "px";
  }
  lines();
}
window.onpointerup = (e) => {
  if (e.pointerId !== gestureId) return;
  flushMotion();
  if (drag) {
    moveCanvas(e);
    if (!drag.moved && drag.toggle) {
      drag.before.delete(drag.n.id);
      selectNodes(drag.before);
    }
  }
  if (temp) {
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const target = get(hit?.closest("article")?.id);
    if (!target && view.contains(hit)) nodeMenu(e, temp.n, temp.reverse);
    else if (target) {
      const [a, b] = temp.reverse ? [target, temp.n] : [temp.n, target];
      const has = (n) => n === b || n.links.some((x) => has(get(x)));
      if (
        (gen(b) || b.k === "cut" || b.k === "story") &&
        !has(a) &&
        (b.links.includes(a.id) || allowed(a, b.k))
      ) {
        snapshot();
        b.links = b.links.includes(a.id)
          ? b.links.filter((x) => x !== a.id)
          : [...b.links, a.id];
        if (
          !panel.hidden &&
          panel.classList.contains("editor") &&
          panel.dataset.node === b.id
        )
          details(b.id);
      } else toast("节点不兼容或连接会形成回路");
    }
    temp = null;
    if (target) draw();
    else lines();
    save();
  }

  stopGesture();
};
window.onkeydown = (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
    dismissChoices();
    stopGesture();
    selectNodes([]);
  }
  if (document.querySelector("dialog[open]")) return;
  if (e.target.matches("textarea,input,select")) return;
  if (e.key === "Delete" && marked.size > 1)
    return toast("已选多项，按 Esc 退出多选后可单独删除");
  if (e.key === "Delete" && get(selected)) remove(selected);
  if (e.ctrlKey && e.key === "z") undo();
};
function pick(id) {
  $("#picker").value = "";
  $("#picker").onchange = (e) => importFiles(get(id), [...e.target.files]);
  $("#picker").click();
}
async function importFiles(anchor, files, e) {
  if (!files.length) return;
  const owner = B,
    first = anchor?.k === "file" ? anchor : null;
  const targets = first
    ? B.nodes.filter((o) => o.links.includes(first.id))
    : anchor && (gen(anchor) || anchor.k === "story")
      ? [anchor]
      : [];
  let x =
    first?.x ?? (targets.length ? anchor.x - 400 : (e.clientX - B.x) / B.z);
  let y =
    first?.y ?? (targets.length ? anchor.y : (e.clientY - 64 - B.y) / B.z);
  snapshot();
  for (const [i, file] of files.entries()) {
    if (owner !== B) break;
    let n = i === 0 && first ? first : null;
    if (!n) {
      while (
        B.nodes.some((a) => Math.abs(a.x - x) < 330 && Math.abs(a.y - y) < 255)
      )
        y += 275;
      n = node("file", x, y);
      B.nodes.push(n);
      for (const t of targets) t.links.push(n.id);
    }
    await upload(n, file);
  }
  if (owner === B && files.length > 1) fit();
}
async function upload(n, file) {
  if (!file) return;
  let f = new FormData();
  f.append("file", file);
  toast("正在导入…");
  let r = await api("/t/api/upload", f);
  n.path = r.path;
  n.url = T + r.url;
  draw();
  toast("已导入 " + file.name);
}
view.ondragover = (e) => e.preventDefault();
view.ondrop = (e) => {
  if (e.dataTransfer.types.includes("application/x-tela")) {
    e.preventDefault();
    return putAsset(+e.dataTransfer.getData("application/x-tela"), e);
  }
  e.preventDefault();
  return importFiles(
    get(e.target.closest("article")?.id),
    [...e.dataTransfer.files],
    e,
  );
};
const isM = (n) => ["mie", "hd"].includes(n.k);
function input(n, getNode = get) {
  let a = n.links.map(getNode),
    prompt = a
      .map((m) => m.text)
      .filter(Boolean)
      .join("\n"),
    refs = a.map((m) => m.path).filter(Boolean),
    p = { ...n.p },
    images = refs.filter((x) => /\.(png|jpe?g|webp|bmp)$/i.test(x));
  prompt = normalizeTags(prompt);
  if (n.k === "video" && Number(p.mp) === 2) p.mp = "2.0";
  if (n.k === "video" && p.mp === "custom" && !p.size) p.size = "960x544";
  if (n.k === "seedvr") return { ...p, input_path: refs[0] };
  if (n.k === "hd")
    return {
      ...p,
      attempt_id: a.find((m) => m.result?.attempt_id)?.result.attempt_id,
    };
  if (n.k === "mie")
    return {
      title: prompt.slice(0, 25) || "画布预览",
      params: p,
      prompt,
      refs: images,
    };
  if (prompt) p[n.k === "swap" ? "custom_prompt" : "prompt"] = prompt;
  if (refs.length)
    switch (n.k) {
      case "video":
        if (p.video_submode === "fl2va") {
          p.first_frame = images[0];
          if (images[1]) p.last_frame = images[1];
        } else if (p.video_submode === "shots") {
          p.ref_items = refs;
        } else if (p.video_submode === "inpaint") {
          p.canvas_path = refs[0];
          if (refs[1]) p.mask_path = refs[1];
        } else {
          p.ref_items = refs;
          p.video_submode = "multiref";
        }
        break;
      case "image":
        p.ref_images = images;
        break;
      case "swap":
        p.role_image = images[0];
        p.guide_video = refs.find((x) => /\.(mp4|mov|webm|mkv|avi)$/i.test(x));
        break;
      case "upscale":
        p.input_path = refs[0];
    }
  return p;
}
async function run(id, owner = B) {
  const findNode = (x) => owner.nodes.find((o) => o.id === x);
  let n = findNode(id);
  if (n.job) return cancel(n);
  if (!workLock?.n?.batch) delete n.managed;

  if (!n.managed && workLock?.n?.batch)
    return toast("托管运行中，请等待审核点或结束托管");
  if (n.busy) return;
  if (db.boards.some((b) => b.nodes.some((x) => x.busy || x.job)))
    return toast("已有任务在运行，请等待完成后再生成，避免抢占显存");
  let p = input(n, findNode),
    k = n.k;
  if (
    n.links.some(
      (x) => gen(findNode(x)) && (!findNode(x).url || findNode(x).job),
    )
  )
    return toast("请先完成上游生成");
  if (["video", "image", "mie"].includes(k) && !p.prompt?.trim())
    return toast("请先填写并连接提示词");
  if (
    k === "mie" &&
    n.links.some((x) => findNode(x).path && !p.refs.includes(findNode(x).path))
  )
    return toast("Mie 预览只支持参考图片");
  if (
    k === "hd" &&
    n.links.map(findNode).filter((x) => x.result?.attempt_id).length > 1
  )
    return toast("请只连接一条 Mie 预览");
  if (
    k === "video" &&
    p.video_submode === "fl2va" &&
    !p.first_frame &&
    !p.last_frame
  )
    return toast("请为 FL2VA 连接首帧图片");
  if (
    k === "video" &&
    p.video_submode === "fl2va" &&
    n.links.map(findNode).filter((a) => a?.path).length > 2
  )
    return toast("FL2VA 只接受首尾两帧，多张参考图请使用 Pika 4+2");
  if (k === "hd" && !p.attempt_id)
    return toast("需要先生成或从历史导入 Mie 预览");
  if (isM(n) || k === "seedvr") {
    if (!allowPressure(n, localPressure(n))) return;
  }
  n.busy = true;
  n.msg = "正在检查…";
  if (owner === B) status(n);
  lines();
  try {
    let job;
    if (k === "seedvr") {
      if (n.links.length !== 1 || !p.input_path) throw Error("请连接一条视频");
      n.msg = "准备 SeedVR2 · 首次启动可能需要几分钟";
      if (owner === B) status(n);
      job = await api(bridge + "/seed/run", p);
      n.started = Date.now();
    } else if (isM(n)) {
      if (!(await api("/m/api/health")).ok)
        throw Error("Mie 尚未就绪，请查看服务状态");
      if (k === "mie") {
        let s = await api("/m/api/sessions", p);
        job = (await api("/m/api/sessions/" + s.id + "/preview", {})).jobs[0];
      } else {
        let a = n.links.map(findNode).find((x) => x.result?.attempt_id);
        job = (
          await api("/m/api/sessions/" + a.result.session_id + "/refine", p)
        ).job;
      }
    } else {
      n.msg = "检查参考素材…";
      if (owner === B) status(n);
      await prepareMedia(p);
      if (["video", "image", "swap", "upscale"].includes(k)) {
        let q = await studioPreview(k, p);
        const report = studioReport(n, q);
        if (owner === B) showPressure(n, report);
        if (!allowPressure(n, report)) throw Error("已暂停，请检查节点参数");
        if (q.readiness?.ready === false)
          throw Error(q.readiness.reasons.join(" · "));
        if (report.level === "error")
          throw Error("预检未通过 " + report.messages.join(" · "));
      }
      let res = await api("/t/api/generate/" + k, p);
      job = res.tasks?.[0];
      if (!job) throw Error("未收到任务编号，请检查原版队列");
    }
    n.completed = false;
    delete n.audit;
    n.review = false;
    n.last = p;
    n.job = job.id;
    n.current = isM(n) ? job : null;
    n.msg = "已提交";
    n.pct = null;
    undoStack = [];
  } catch (e) {
    n.msg = e.message;
    toast(e.message);
  } finally {
    delete n.busy;
    if (owner === B) status(n);
    lines();
    save();
  }
}
async function cancel(n) {
  if (n.k === "seedvr") return api(bridge + "/seed/" + n.job, {});
  if (isM(n)) await api("/m/api/jobs/" + n.job + "/cancel", {});
  else {
    let q = (await api("/t/api/task")).queue;
    if (q.active?.id === n.job) await api("/t/api/task/cancel", {});
    else if (q.pending.some((a) => a.id === n.job))
      await api("/t/api/queue/" + n.job, undefined, "DELETE");
  }
}
async function poll(n, b) {
  let m = isM(n),
    j =
      n.k === "seedvr"
        ? await api(bridge + "/seed/" + n.job)
        : m
          ? (await api("/m/api/jobs")).find((x) => x.id === n.job)
          : (await api("/t/api/history/" + n.job)).task;
  if (!j) {
    delete n.job;
    n.msg = "任务已离线，请检查历史";
    return;
  }
  let t = j.phase || j.progress_text || "排队中";
  if (n.k === "seedvr") j.elapsed_sec = (Date.now() - n.started) / 1000;
  if (!m && n.k !== "seedvr" && j.status === "running") {
    let a = await api("/t/api/task");
    if (a.queue.active?.id === j.id) {
      t = a.progress_text || "正在启动";
      j.elapsed_sec = a.elapsed_sec || j.elapsed_sec;
    }
  }
  let pct = t.match(/(\d+(?:\.\d+)?)\s*%/),
    steps = t.match(/\b(\d+)\s*\/\s*(\d+)\b/);
  n.pct =
    n.k === "seedvr"
      ? j.pct
      : m
        ? j.progress * 100 || null
        : pct
          ? +pct[1]
          : steps && +steps[2]
            ? (100 * steps[1]) / steps[2]
            : null;
  const bar = t.match(/[█▓▒░·━]{8,}/)?.[0];
  const split =
    n.last?.latent_upscaler_mode === "split" &&
    n.last.latent_upscaler !== "off" &&
    n.last.latent_upscaler_s2;
  const second = split && steps && Number(steps[2]) === Number(split);
  if (!m && n.k !== "seedvr" && bar && !pct && steps) {
    const ratio =
      [...bar].reduce(
        (v, c) => v + ({ "█": 1, "▓": 0.75, "▒": 0.5, "░": 0.25 }[c] || 0),
        0,
      ) / bar.length;
    n.pct = Math.min(100, ratio * 100);
  }
  const stepText =
    steps && /step/i.test(t)
      ? (second ? "放大后采样 " : split ? "基础采样 " : "采样 ") +
        steps[1] +
        " / " +
        steps[2]
      : t
          .replace(/[░▒▓█━·]{2,}/g, "")
          .replace(/\s+[\d.]+\s*s.*$/, "")
          .trim();
  n.msg =
    (m && n.pct ? Math.round(n.pct) + "% · " : "") +
    stepText +
    (j.elapsed_sec > 0 ? " · 已用 " + Math.round(j.elapsed_sec) + " 秒" : "");
  if (j.status === "done") {
    if (n.k === "seedvr") {
      n.url = bridge + j.url;
      n.path = j.path;
    } else if (m) {
      let s = await api("/m/api/sessions/" + j.session_id),
        hd = n.k === "hd",
        a = (hd ? s.refines : s.attempts).find(
          (i) => i.id === (hd ? j.refine_id : j.attempt_id),
        );
      n.url = M + a.video_url;
      n.path = miePath(a.video_url);
      n.result = j;
    } else {
      n.url = j.result_url ? T + j.result_url : "";
      n.path = j.result?.path;
    }
    undoStack = [];
    delete n.job;
    if (n.managed) {
      const host = b.nodes.find((x) => x.batch?.output === n.id);
      if (host && host.batch.phase === "video") host.batch.phase = "review";
      else if (host && host.batch.phase === "hd") host.batch.phase = "reviewHD";
    }
    n.completed = true;
    n.msg = "已完成 · " + Math.round(j.elapsed_sec || 0) + " 秒";
    if (b === B) draw();
    const children = b.nodes.filter(
      (x) =>
        x.links.includes(n.id) && ["seedvr", "hd", "upscale"].includes(x.k),
    );
    for (const child of children) {
      child.review = true;
      child.msg = "等待审核 · 查看上游视频后手动启动";
      if (b === B) status(child);
    }
    save();
    const automatic =
      n.managed ||
      n.gate ||
      b.nodes.some(
        (s) =>
          s.batch &&
          s.batch.queue.some(
            (id) =>
              (
                b.nodes.find((t) => t.id === id) ||
                s.targets?.find((x) => x.id === id)
              )?.video === n.id,
          ),
      )
        ? []
        : children.filter((x) => x.auto);
    delete n.managed;
    if (automatic.length === 1 && n.url) {
      const key = "tela-chain-" + j.id + "-" + automatic[0].id;
      await navigator.locks.request(key, async () => {
        if (j.id && localStorage.getItem(key)) return;
        if (j.id) localStorage.setItem(key, "1");
        await run(automatic[0].id, b);
      });
    } else if (automatic.length > 1) toast("多个自动分支，请手动选择一个启动");
  } else if (["failed", "error", "canceled", "cancelled"].includes(j.status)) {
    delete n.job;
    n.msg = j.error || "已取消";
  }
}
function miePath(u) {
  return (window.mieProjects || "") + u.slice(7);
}
async function follow() {
  for (let b of db.boards)
    for (let n of b.nodes.filter((n) => n.job)) {
      try {
        await poll(n, b);
      } catch (e) {
        n.msg = "同步中 · " + e.message;
        if (e.message.includes("找不到指定任务")) delete n.job;
      }
      if (b === B) {
        status(n);
        if (!drag) lines();
      }
      save();
    }
  setTimeout(follow, 1100);
}
const labels = {
  size: "自定义尺寸 · 宽x高",
  extra_loras: "附加 LoRA",
  latent_upscaler: "原生潜空间放大模型",
  latent_upscaler_scale: "放大倍数",
  latent_upscaler_mode: "潜空间二采方式",
  latent_upscaler_size: "指定输出尺寸 · 宽x高",
  latent_upscaler_s1: "低分采样步数",
  latent_upscaler_s2: "放大后采样步数",
  latent_upscaler_denoise: "精修降噪强度",
  latent_upscaler_split_sigma: "分界噪声（可留空）",
  controlnet: "ControlNet 模型",
  control_media: "控制素材",
  shots: "多镜头 JSON",
  aspect: "画幅",
  mp: "像素 MP",
  megapixels: "分辨率",
  seconds: "时长（秒）",
  resolution: "输出短边（像素）",
  max_resolution: "最长边上限（0 不限）",
  batch_size: "每批帧数",
  temporal_overlap: "重叠帧",
  color_correction: "色彩校正",
  input_noise_scale: "输入噪声",
  latent_noise_scale: "潜空间噪声",
  lora: "LoRA 模型",
  cfg: "引导强度",
  target_mp: "目标 MP",
  out_name: "输出名称",
  shift: "偏移",
  no_upscale: "保持尺寸",
  checkpoint: "模型",
  sampler: "采样器",
  steps: "步数",
  seed: "随机种子",
  prompt_neg: "负面提示词",
  lora_strength: "LoRA 强度",
  vram_budget: "显存预算",
  frames: "帧数",
  first_frame_mode: "首帧模式",
  denoise: "降噪",
  video_submode: "视频模式",
  audio_mode: "音频模式",
  text_encoder: "文本编码器",
  gpu_limit: "显存限制",
  batch_count: "批量数量",
  extra_lora: "附加 LoRA",
};
const bridge = "http://127.0.0.1:17889";
function fontSize(size) {
  localStorage.telaSize = size;
  document.documentElement.style.setProperty("--size", size + "px");
  if ($("#fontNum")) $("#fontNum").textContent = size + " px";
  requestAnimationFrame(lines);
}
const companion = "http://127.0.0.1:17891",
  callTool = (path, d = {}) => api(companion + "/" + path, d);
const scheme = matchMedia("(prefers-color-scheme: dark)");

const palettes = {
  graphite: "石墨",
  signal: "界标黄",
  cobalt: "雾蓝",
  clay: "陶土",
  frontier: "蓝图 21",
  press: "活版手记",
  studio: "录音棚",
};
const paintGroups = {
  画布与面板: {
    canvas: "画布背景",
    dots: "网格点",
    sheet: "面板底色",
    toolbar: "工具栏",
    input: "输入框",
    border: "分隔边框",
  },
  节点与文字: {
    node: "节点底色",
    nodeHead: "节点标题",
    ink: "正文",
    muted: "次要文字",
    key: "强调色",
    focus: "选中描边",
    action: "主按钮",
    actionText: "按钮文字",
  },
  连线与进度: {
    wire: "常规连线",
    port: "端口",
    pulse: "流动光点",
    track: "进度底槽",
    fill: "进度条",
    shine: "进度亮部",
  },
};
const paintKeys = Object.keys(Object.assign({}, ...Object.values(paintGroups)));
const motionOptions = {
  flow: { active: "任务运行时", always: "始终显示", off: "关闭" },
  motion: { beam: "光点流动", dash: "虚线流动", breath: "呼吸" },
  meter: { glide: "扫光", stripe: "斜纹", breath: "呼吸", off: "静态" },
};
const paintDefaults = {
  flow: "active",
  motion: "beam",
  meter: "glide",
  speed: 1,
  thickness: 2,
};
const rootUI = document.documentElement;
function cleanPaint(obj) {
  const result = {};
  for (const k of paintKeys)
    if (/^#[a-f0-9]{6}$/i.test(obj?.[k])) result[k] = obj[k];
  for (const [k, choices] of Object.entries(motionOptions))
    if (Object.hasOwn(choices, obj?.[k])) result[k] = obj[k];
  if (obj?.speed >= 0.5 && obj.speed <= 3) result.speed = +obj.speed;
  if (obj?.thickness >= 1 && obj.thickness <= 5)
    result.thickness = +obj.thickness;
  return result;
}
function paintKey() {
  return "telaPaint-" + rootUI.dataset.palette + "-" + rootUI.dataset.theme;
}
function currentPaint() {
  try {
    return cleanPaint(JSON.parse(localStorage.getItem(paintKey())));
  } catch {
    return {};
  }
}
function renderPaint() {
  const p = currentPaint(),
    conf = { ...paintDefaults, ...p };
  for (const k of paintKeys) {
    if (p[k]) rootUI.style.setProperty("--" + k, p[k]);
    else rootUI.style.removeProperty("--" + k);
  }
  for (const k of Object.keys(motionOptions)) rootUI.dataset[k] = conf[k];
  rootUI.style.setProperty("--tempo", 1.75 / conf.speed + "s");
  rootUI.style.setProperty("--thickness", conf.thickness + "px");
  const t = $("#paintLabel");
  if (t)
    t.textContent =
      palettes[rootUI.dataset.palette] +
      " · " +
      (rootUI.dataset.theme === "dark" ? "黑夜" : "白天") +
      (Object.keys(p).length ? " · 已自定义" : "");
}
function applyPalette(k) {
  if (!Object.hasOwn(palettes, k)) k = "graphite";
  rootUI.dataset.palette = localStorage.canvasPalette = k;
  rootUI.dataset.art = localStorage.telaArt || "on";
  document
    .querySelectorAll("[data-swatch]")
    .forEach((a) => a.setAttribute("aria-pressed", a.dataset.swatch === k));
  renderPaint();
  if ($("#paintEditor")?.open) paintPanel();
}
function setTheme(mode) {
  localStorage.themeChoice = mode;
  rootUI.dataset.theme =
    mode === "system" ? (scheme.matches ? "dark" : "light") : mode;
  renderPaint();
  if ($("#paintEditor")?.open) paintPanel();
}
function sampleColors() {
  const probe = document.createElement("span"),
    paint = {};
  probe.style.position = "fixed";
  probe.style.visibility = "hidden";
  document.body.append(probe);
  const ctx = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  for (const k of paintKeys) {
    probe.style.color = "var(--" + k + ")";
    ctx.fillStyle = getComputedStyle(probe).color;
    ctx.fillRect(0, 0, 1, 1);
    paint[k] =
      "#" +
      Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join("");
  }
  probe.remove();
  return paint;
}
function paintContrast(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16) / 255)
    .map((x) => (x < 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
}
function updatePaintInputs() {
  const colors = sampleColors();
  for (const k of paintKeys) {
    const input = $("#tone-" + k),
      hex = $("#hex-" + k);
    if (!input) continue;
    if (document.activeElement !== input) input.value = colors[k];
    if (document.activeElement !== hex) hex.value = colors[k].toUpperCase();
  }
  const bad = [
    ["ink", "node", "节点"],
    ["ink", "sheet", "面板"],
    ["ink", "input", "输入框"],
    ["actionText", "action", "主按钮"],
    ["nodeHead", "node", "标题"],
  ].filter(([a, b]) => {
    let x = paintContrast(colors[a]) / paintContrast(colors[b]);
    return Math.max(x, 1 / x) < 3;
  });
  $("#paintWarning").textContent = bad.length
    ? bad.map((x) => x[2]).join("、") + "对比度偏低，请调亮或调暗文字。"
    : "";
}
function savePaint(p) {
  localStorage.setItem(paintKey(), JSON.stringify(cleanPaint(p)));
  renderPaint();
  if ($("#paintEditor")?.open) updatePaintInputs();
}
function paintOne(k, v) {
  const p = currentPaint();
  if (v == null) delete p[k];
  else p[k] = v;
  savePaint(p);
}
function saveThemeFile() {
  const data = {
    type: "TelaCanvasTheme",
    version: 1,
    base: rootUI.dataset.palette,
    mode: rootUI.dataset.theme,
    values: { ...paintDefaults, ...sampleColors(), ...currentPaint() },
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  a.download = "Tela-" + data.base + "-" + data.mode + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function loadThemeFile(file) {
  if (!file) return;
  try {
    if (file.size > 16384) throw Error();
    const a = JSON.parse(await file.text());
    if (
      a.type !== "TelaCanvasTheme" ||
      a.version !== 1 ||
      !cleanPaint(a.values).ink
    )
      throw Error();
    if (confirm("应用到当前配色和明暗模式？可以点撤销恢复原方案。")) {
      rememberPaint();
      savePaint(a.values);
      paintPanel();
    }
  } catch {
    alert("无法读取，请使用 Canvas 导出的主题 JSON。");
  }
}
let lastPaint;
function rememberPaint() {
  lastPaint = { key: paintKey(), values: currentPaint() };
}
function restorePaint() {
  if (lastPaint?.key === paintKey()) {
    const p = lastPaint.values;
    rememberPaint();
    savePaint(p);
    paintPanel();
  }
}
function paintPanel() {
  if (!$("#paintEditor")?.open) return;
  const values = { ...paintDefaults, ...currentPaint() };
  const picker = (k, label) =>
    `<label>${label}<select aria-label="${label}" onchange="paintOne('${k}',this.value)">${options(motionOptions[k], values[k])}</select></label>`;
  const slider = (k, label, min, max, step, unit) =>
    `<label>${label} <output>${values[k]}${unit}</output><input aria-label="${label}" type="range" min="${min}" max="${max}" step="${step}" value="${values[k]}" oninput="this.previousElementSibling.value=this.value+'${unit}';paintOne('${k}',+this.value)"></label>`;
  $("#paintContent").innerHTML =
    `<div class="previewStage"><div class="previewCard"><b>提示词</b><span>参考素材</span></div><svg viewBox="0 0 96 44"><path d="M0 34 C46 34 50 10 96 10" class="wireBase"/><path d="M0 34 C46 34 50 10 96 10" class="wireFlow live"/></svg><div class="previewCard"><b>生成中 · 62%</b><progress max="100" value="62"></progress></div></div>
 <small id="paintWarning"></small>
 <div class="paintBar"><button onclick="rememberPaint();savePaint({});paintPanel()">还原预设</button>${lastPaint?.key === paintKey() ? '<button onclick="restorePaint()">撤销还原</button>' : ""}<div class="sp"></div><button onclick="saveThemeFile()">导出</button><button onclick="this.nextElementSibling.click()">导入</button><input hidden type="file" accept=".json" onchange="loadThemeFile(this.files[0]);this.value=''"></div>
 <div class="paintMotion">${picker("flow", "连线动效")}${picker("motion", "流动形式")}${picker("meter", "进度动效")}</div>
 <div class="paintPairs">${slider("speed", "动效速度", 0.5, 3, 0.25, "×")}${slider("thickness", "线宽", 1, 5, 0.5, " px")}</div>
 ${Object.entries(paintGroups)
   .map(
     ([title, fields]) =>
       `<h4>${title}</h4><div class="paintPairs">${Object.entries(fields)
         .map(
           ([k, label]) =>
             `<div class="tone"><input type="color" id="tone-${k}" aria-label="${label}" oninput="paintOne('${k}',this.value)"><label for="tone-${k}">${label}</label><input aria-label="${label}色值" id="hex-${k}" maxlength="7" spellcheck="false" onchange="if(/^#?[0-9a-f]{6}$/i.test(this.value))paintOne('${k}','#'+this.value.replace('#',''));this.value=sampleColors()['${k}'].toUpperCase()"><button title="重置${label}" onclick="paintOne('${k}',null)">↺</button></div>`,
         )
         .join("")}</div>`,
   )
   .join("")}`;
  updatePaintInputs();
}
applyPalette(localStorage.canvasPalette);

scheme.addEventListener("change", () => setTheme(localStorage.themeChoice));
setTheme(localStorage.themeChoice || "system");
function modalStart(id, title, html) {
  const d = $("#" + id);
  d.innerHTML =
    '<div class="title">' +
    esc(title) +
    '<div class="sp"></div><button aria-label="关闭" onclick="this.closest(\'dialog\').close()">' +
    icon("x") +
    "</button></div>" +
    html;
  icons();
  if (!d.open) d.showModal();
  return d;
}
function studioPanel(mode) {
  const d = modalStart(
    "native",
    mode === "models"
      ? "Tela Studio · 模型管理与下载"
      : "Tela Studio · 完整设置",
    '<iframe title="Tela Studio" src="' +
      companion +
      "/native?mode=" +
      mode +
      "&theme=" +
      document.documentElement.dataset.theme +
      '"></iframe>',
  );
  d.onclose = () => {
    if (d.open) return;
    d.replaceChildren();
    refresh();
  };
}
function preferences() {
  const d = modalStart(
    "preferences",
    "全局设置",
    `
 <div class="prefTabs"><button onclick="prefTab(0)">外观</button><button onclick="prefTab(1)">提示词模型</button><button onclick="prefTab(2)">Tela Studio</button><button onclick="prefTab(3)">环境安装</button></div>
 <section><label>明暗模式</label><select id="scheme" onchange="setTheme(this.value)">${options({ system: "跟随系统", light: "白天", dark: "黑夜" }, localStorage.themeChoice)}</select>
 <label>主题皮肤</label><div class="swatches skins">${Object.entries(palettes)
   .slice(4)
   .map(
     ([k, v]) =>
       `<button data-swatch="${k}" aria-pressed="${localStorage.canvasPalette === k}" onclick="applyPalette('${k}')"><i></i>${v}</button>`,
   )
   .join("")}</div>
 <label class="artSetting"><input type="checkbox" ${rootUI.dataset.art === "on" ? "checked" : ""} onchange="rootUI.dataset.art=localStorage.telaArt=this.checked?'on':'off'"> 显示画布装饰</label>
 <label>经典配色</label><div class="swatches">${Object.entries(palettes)
   .slice(0, 4)
   .map(
     ([k, v]) =>
       `<button data-swatch="${k}" aria-pressed="${localStorage.canvasPalette === k}" onclick="applyPalette('${k}')"><i></i>${v}</button>`,
   )
   .join("")}</div>
 <details id="paintEditor" ontoggle="if(this.open){paintPanel();this.scrollIntoView({block:'start'})}"><summary>自定义配色与动效 <small id="paintLabel"></small></summary><div id="paintContent"></div></details>
 <label>界面字号　<b id="fontNum">${localStorage.telaSize} px</b></label><input type="range" min="14" max="22" value="${localStorage.telaSize}" oninput="fontSize(this.value)">
 <label>工具栏位置</label><select onchange="dockToolbar(localStorage.telaDock=this.value)">${options({ top: "上方", bottom: "下方", left: "左侧", right: "右侧" }, toolbar.dataset.side)}</select>
 <label>拖动节点</label><select onchange="localStorage.grabMode=this.value;draw()">${options({ band: "顶部专用拖动条", title: "整个标题栏（原方式）" }, localStorage.grabMode || "band")}</select>
 <label>画布背景</label><select onchange="background(this.value)">${options({ dots: "点阵", plain: "纯色" }, localStorage.background || "dots")}</select>
 <hr>${button("closePrefs();openLib()", "管理素材库", "folder-open")}${button("closePrefs();refBoard()", "新建 Ref 25 步 → SeedVR2", "workflow")}</section>
 <section hidden id="provider"></section>
 <section hidden><div id="modelCheck"></div><div class="studioActions">${button("closePrefs();studioPanel('settings')", "完整原生设置", "settings")}${button("closePrefs();studioPanel('models')", "模型下载与管理", "download")}${button("closePrefs();memoryPanel()", "释放内存与显存", "cpu")}${button("closePrefs();services()", "服务与同步", "server")}</div><p>设置和下载直接使用本机的 Tela Studio，保存后与画布共用。下载完成后自动刷新工作流模型列表。</p></section><section hidden id="setupPanel"></section>`,
  );
  prefTab(0);
  renderPaint();
}
function closePrefs() {
  $("#preferences").close();
}
function prefTab(i) {
  document
    .querySelectorAll("#preferences section")
    .forEach((s, j) => (s.hidden = j !== i));
  document
    .querySelectorAll(".prefTabs button")
    .forEach((s, j) => s.classList.toggle("active", i === j));
  if (i === 1 && !$("#provider").innerHTML) loadProvider();
  if (i === 2) detectModels();
  if (i === 3) inspectSystem();
  $("#preferences").classList.toggle("showStudio", i >= 2);
}
function isLocal(base) {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname);
  } catch {
    return false;
  }
}
let configNow,
  found = [];
const deepSeekBase = "https://api.deepseek.com";
const deepSeekModels = {
  "deepseek-flash": "DeepSeek · Flash",
  "deepseek-v4-pro": "DeepSeek · V4 Pro",
};
function providerType(cfg) {
  if (isLocal(cfg.base)) return "local";
  if (
    !cfg.base ||
    (cfg.base.replace(/\/+$/, "") === deepSeekBase &&
      Object.hasOwn(deepSeekModels, cfg.model))
  )
    return "deepseek";
  return "cloud";
}
async function loadProvider() {
  const panel = $("#provider");
  panel.textContent = "读取中…";
  configNow = await callTool("config");
  panel.innerHTML = `<label>剧本、分镜与提示词服务</label><select id="sourceType" onchange="sourceChanged()"><option value="local">本地模型</option><option value="deepseek">DeepSeek 官方</option><option value="cloud">云端 · OpenAI 兼容接口</option></select>
 <div id="localArea">${button("scanLocal()", "自动查找本地模型", "search")}<div id="modelResults"></div></div>
 <div id="dsArea"><label>选择模型</label><select id="dsModel">${options(deepSeekModels, "deepseek-flash")}</select><small>使用 DeepSeek 官方接口，按用量计费。<a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">获取 API Key ↗</a></small></div>
 <div id="customArea"><label>接口地址</label><input id="modelURL" autocomplete="off">
 <label>模型名称</label><input id="modelName"></div>
 <div id="cloudArea"><label>API Key</label><input id="secret" type="password" autocomplete="new-password"><small>密钥由 Tela Studio 保存。更换接口会清除旧密钥，发送内容前会单独确认。</small></div>
 <div class="row modelActions"><button class="dark" onclick="saveProvider()">保存配置</button><button onclick="saveProvider(true)">保存并测试</button></div><small id="providerMsg"></small>`;
  $("#sourceType").value = providerType(configNow);
  sourceChanged();
  icons();
}
function sourceChanged() {
  const type = $("#sourceType").value,
    local = type === "local",
    ds = type === "deepseek",
    same = !!configNow.base && type === providerType(configNow);
  $("#dsArea").hidden = !ds;
  $("#customArea").hidden = ds;
  $("#dsModel").value = ds && same ? configNow.model : "deepseek-flash";
  $("#providerMsg").textContent = "";
  $("#modelURL").value = same
    ? configNow.base
    : local
      ? "http://127.0.0.1:11435/v1"
      : "";
  $("#modelName").value = same ? configNow.model : "";
  $("#secret").value = "";
  $("#secret").placeholder =
    same && configNow.hasKey ? "已保存，留空保留" : "输入 API Key";
  $("#cloudArea").hidden = local;
  $("#localArea").hidden = !local;
}
async function scanLocal() {
  const h = $("#modelResults");
  h.textContent = "正在检查 Ollama 和本地接口…";
  found = await callTool("discover");
  h.innerHTML = found.length
    ? found
        .map((x, i) =>
          button(
            "useLocal(" + i + ")",
            x.model +
              " · " +
              (x.online ? "在线" : "已安装") +
              " · " +
              new URL(x.base).port,
            "box",
          ),
        )
        .join("")
    : "未发现本地服务。可以手动填写接口地址。";
  icons();
}
function useLocal(i) {
  $("#modelURL").value = found[i].base;
  $("#modelName").value = found[i].model;
}
async function saveProvider(test = false) {
  const ds = $("#sourceType").value === "deepseek",
    base = ds ? deepSeekBase : $("#modelURL").value.trim(),
    local = $("#sourceType").value === "local",
    msg = $("#providerMsg");
  if (
    ds &&
    !$("#secret").value.trim() &&
    !(configNow.hasKey && configNow.base?.replace(/\/+$/, "") === deepSeekBase)
  )
    return (msg.textContent = "请填写 DeepSeek API Key");
  if (isLocal(base) !== local)
    return (msg.textContent = "接口地址与本地或云端选择不匹配");
  msg.textContent = "保存中…";
  try {
    configNow = await callTool("save", {
      base,
      model: ds ? $("#dsModel").value : $("#modelName").value,
      key: $("#secret").value.trim(),
      clear: local,
    });
    $("#secret").value = "";
    $("#secret").placeholder = configNow.hasKey
      ? "已保存，留空保留"
      : "输入 API Key";
    msg.textContent = "已保存到 Tela Studio";
    if (test) {
      msg.textContent = "正在测试，首次启动可能需要一分钟…";
      await callTool("test", { ...configNow, consent: true });
      msg.textContent = "已保存，连接成功";
    }
  } catch (e) {
    msg.textContent = e.message;
  }
}
function memoryPanel() {
  modalStart(
    "memory",
    "释放内存与显存",
    '<p>仅请求空闲的 Mie、SeedVR2 和本地写词服务卸载模型、清理缓存。不关闭其他软件，下一次使用模型时会重新加载。</p><p id="freed"></p><button class="dark" onclick="releaseMemory(this)">立即释放</button>',
  );
}
async function releaseMemory(btn) {
  if (db.boards.some((b) => b.nodes.some((n) => n.job || n.busy)))
    return ($("#freed").textContent = "请等待任务完成");
  btn.disabled = true;
  const out = $("#freed");
  out.textContent = "检查空闲服务…";
  try {
    const r = await callTool("release");
    out.textContent =
      "可用内存 " +
      r.before +
      " → " +
      r.after +
      " GB。" +
      (r.actions.length
        ? "已请求释放 " + r.actions.join("、")
        : "没有发现可释放的模型。");
  } catch (e) {
    out.textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}
async function prepareMedia(p) {
  const keys = [
    "ref_items",
    "ref_images",
    "ref_image",
    "first_frame",
    "last_frame",
    "audio_file",
    "control_media",
    "guide_video",
    "role_image",
    "extra_ref_images",
    "canvas_path",
    "mask_path",
    "input_path",
    "ref_mask",
  ];
  const files = keys.flatMap((k) => p[k] || []).filter(Boolean);
  if (!files.length) return p;
  const map = await callTool("stage", { files });
  for (const k of keys)
    if (p[k])
      p[k] = Array.isArray(p[k])
        ? p[k].map((x) => map[x] || x)
        : map[p[k]] || p[k];
  return p;
}
function normalizeTags(text) {
  return text
    .replace(/<?\bpicture\s*(\d+)\b>?/gi, "<Picture $1>")
    .replace(
      /图(\d+|[一二三四五六七八九])(?![\d一二三四五六七八九十])/g,
      (_, i) =>
        "<Picture " + (Number(i) || " 一二三四五六七八九".indexOf(i)) + ">",
    );
}
const isPic = (n) => n?.path && /\.(png|jpg|jpeg|webp|bmp)$/i.test(n.path);
function imagesFor(n) {
  return n.links.map(get).filter(isPic);
}
function fileNumber(n) {
  if (!isPic(n)) return "";
  const consumers = B.nodes.filter(
    (o) =>
      o.links.includes(n.id) && ["video", "image", "mie", "swap"].includes(o.k),
  );
  if (consumers.length !== 1)
    return consumers.length ? "<small>编号见各生成节点</small>" : "";
  const target = consumers[0],
    pics = imagesFor(target),
    i = pics.indexOf(n);
  return `<select class="fileNumber" title="调整图像编号" onchange="orderPic('${target.id}',${i},+this.value)">${options(Object.fromEntries(pics.map((_, j) => [j, "picture" + (j + 1)])), i)}</select>`;
}
function pictureStrip(n) {
  const pics = imagesFor(n);
  if (!pics.length || !["video", "image", "mie", "swap"].includes(n.k))
    return "";
  return (
    '<div class="pictures">' +
    pics
      .map(
        (a, i) =>
          `<div title="${esc(a.path)}"><img src="${esc(a.url)}"><select title="调整引用顺序" onchange="orderPic('${n.id}',${i},+this.value)">${options(Object.fromEntries(pics.map((_, j) => [j, "picture" + (j + 1)])), i)}</select></div>`,
      )
      .join("") +
    "</div>"
  );
}
function orderPic(id, i, j) {
  const n = get(id),
    pics = imagesFor(n);
  if (!pics[j] || i === j) return;
  snapshot();
  pics.splice(j, 0, pics.splice(i, 1)[0]);
  n.links = n.links.map((x) => (isPic(get(x)) ? pics.shift().id : x));
  draw();
  toast("图像顺序已更新，提示词中的编号对应新顺序");
}
function nodeActions(e, id) {
  const a = e.currentTarget.getBoundingClientRect(),
    n = get(id);
  dismissChoices();
  choices.innerHTML =
    (gen(n) && n.path && /\.mp4$/i.test(n.path)
      ? button("reviewOne('" + id + "')", "AI 抽帧审片", "eye")
      : "") +
    (gen(n)
      ? button(
          "dismissChoices();details('" + id + "')",
          "工作流细节",
          "sliders-horizontal",
        ) +
        button(
          "toggleGate('" + id + "')",
          n.gate ? "取消人工审核" : "托管时需人工审核",
          "user",
        )
      : "") +
    (n.k === "file"
      ? button("dismissChoices();pick('" + id + "')", "更换素材", "upload")
      : "") +
    (n.url
      ? '<a href="' + esc(n.url) + '" target="_blank">打开原文件 ↗</a>'
      : "") +
    button("duplicateNode('" + id + "')", "复制节点", "copy") +
    button("dismissChoices();remove('" + id + "')", "删除节点", "trash-2");
  icons();
  choices.hidden = false;
  choices.style.left =
    Math.min(
      innerWidth - choices.offsetWidth - 8,
      Math.max(8, a.right - choices.offsetWidth),
    ) + "px";
  choices.style.top =
    (a.bottom + choices.offsetHeight + 10 < innerHeight
      ? a.bottom + 5
      : Math.max(66, a.top - choices.offsetHeight - 6)) + "px";
}
function duplicateNode(id) {
  dismissChoices();
  snapshot();
  const n = structuredClone(get(id));
  n.id = uid();
  delete n.targets;
  delete n.shots;
  delete n.video;
  if (n.shot) n.links = n.links.filter((x) => x !== n.owner);
  delete n.shot;
  delete n.job;
  delete n.busy;
  delete n.managed;
  delete n.owner;
  delete n.batch;
  n.x += 38;
  n.y += 56;
  B.nodes.push(n);
  selected = n.id;
  draw();
}

function writerButtons(n) {
  return (
    '<div class="writeButtons">' +
    button("writePrompt('" + n.id + "','write')", "AI 扩写", "sparkles") +
    button("writePrompt('" + n.id + "','structure')", "六段结构", "list-tree") +
    "</div>"
  );
}
const six = [
  "subject_definitions",
  "summary",
  "retention_analysis",
  "detailed_description",
  "overall_soundscape",
  "non_diegetic_music",
];
function sixDraft(text, imgs) {
  if (six.every((x) => text.includes(x + ":"))) return text;
  return six
    .map(
      (k, i) =>
        k +
        ":\n" +
        [
          imgs
            .map(
              (_, j) => "<Subject " + (j + 1) + "> — <Picture " + (j + 1) + ">",
            )
            .join("\n") || "N/A",
          text,
          imgs
            .map((_, j) => "<Picture " + (j + 1) + ">: fully_preserved")
            .join("\n") || "N/A",
          "[Shot 1] " + text,
          "N/A",
          "N/A",
        ][i],
    )
    .join("\n\n");
}
function writePrompt(id, method) {
  const n = get(id),
    targets = B.nodes.filter(
      (m) =>
        m.links.includes(id) && ["video", "image", "mie", "swap"].includes(m.k),
    );
  const d = modalStart(
    "writer",
    method === "write" ? "AI 扩写" : "六段结构化提示词",
    `
 <div class="row"><select id="writingTarget">${targets.length ? options(Object.fromEntries(targets.map((x, i) => [x.id, i + 1 + " · " + names[x.k] + " · " + imagesFor(x).length + " 张图"])), targets[0].id) : '<option value="">默认视频</option>'}</select>
 <button onclick="this.closest('dialog').close();preferences();prefTab(1)">模型设置</button></div>
 <label id="writerInfo"></label>
 <textarea id="draft" rows="11"></textarea>
 <small id="writeState"></small>
 <div class="row"><button id="aiGo">${method === "write" ? "开始扩写" : "AI 细化六段"}</button><button id="applyDraft" class="dark">应用到节点</button></div>`,
  );
  const draft = $("#draft"),
    state = $("#writeState"),
    apply = $("#applyDraft"),
    go = $("#aiGo"),
    target = $("#writingTarget");
  function init() {
    const pics = target.value ? imagesFor(get(target.value)) : [];
    draft.value =
      method === "write"
        ? n.text || ""
        : sixDraft(normalizeTags(n.text || ""), pics);
    state.textContent =
      method === "write"
        ? "原文保留到你点击应用。点击开始扩写会使用关联图片。"
        : "已生成可编辑的本地模板，默认每张图对应一个主体。可直接应用或调用模型细化。";
  }
  target.onchange = init;
  init();
  const info = $("#writerInfo");
  callTool("config").then(
    (c) =>
      (info.textContent =
        (isLocal(c.base) ? "本地" : "云端") +
        " · " +
        (c.model || "请先配置模型")),
  );
  apply.onclick = () => {
    if (!draft.value.trim()) return;
    snapshot();
    n.text = draft.value.trim();
    draw();
    d.close();
  };
  go.onclick = async () => {
    const t = get(target.value),
      pics = t ? imagesFor(t) : [],
      raw = normalizeTags(draft.value.trim());
    if (!raw && !pics.length)
      return (state.textContent = "请先输入描述或接入参考图");
    go.disabled = apply.disabled = target.disabled = true;
    try {
      const c = await callTool("config"),
        cloud = !isLocal(c.base);
      const polish = t?.k === "swap" || !pics.length;
      if (
        cloud &&
        !confirm(
          "将把当前草稿和 " +
            (polish ? 0 : pics.length) +
            " 张参考图发送到 " +
            new URL(c.base).host +
            "，可能产生费用。继续吗？",
        )
      )
        return;
      state.textContent = "写词中，首次加载本地模型需要一些时间…";
      const mode =
        method === "structure"
          ? "video_multiref"
          : t?.k === "image"
            ? "image"
            : t?.p.video_submode === "fl2va"
              ? "video_fl2va"
              : pics.length
                ? "video_multiref"
                : "video_standard";
      const args = polish
        ? {
            mode:
              t?.k === "swap"
                ? "swap"
                : mode === "video_standard"
                  ? "video_base"
                  : mode,
            seconds: +t?.p.seconds || 5,
            raw_text: raw,
          }
        : {
            mode,
            seconds: +t?.p.seconds || 5,
            images: (
              await prepareMedia({ ref_images: pics.map((x) => x.path) })
            ).ref_images,
            user_text:
              method === "structure"
                ? "严格按以下六个字段返回完整提示词，保留全部英文标题和图像编号。\n" +
                  raw
                : raw,
          };
      const res = await callTool("write", {
        ...c,
        method: polish ? "polish" : "write",
        consent: cloud,
        args,
      });
      if (!res.prompt) throw Error("模型未返回提示词");
      draft.value = res.prompt;
      state.textContent = "已生成，请检查后应用。";
    } catch (e) {
      state.textContent = e.message;
    } finally {
      go.disabled = apply.disabled = target.disabled = false;
    }
  };
}
const series = [],
  charts = [
    ["cpu", "CPU", "%"],
    ["gpu", "GPU", "%"],
    ["ram", "内存", "%"],
    ["vram", "显存", "%"],
    ["ct", "CPU", "°C"],
    ["temp", "GPU", "°C"],
  ];
function plot(key, label, unit) {
  const end = series.at(-1)?.time || Date.now(),
    val = series.at(-1)?.[key],
    max = unit === "%" ? 100 : 110;
  let line = "",
    start = true;
  for (const s of series) {
    if (s[key] == null) {
      start = true;
      continue;
    }
    line +=
      (start ? "M" : "L") +
      (
        158 -
        ((end - s.time) * 156) / Math.max(15000, end - series[0].time)
      ).toFixed(1) +
      " " +
      (42 - (40 * Math.min(max, s[key])) / max).toFixed(1) +
      " ";
    start = false;
  }
  const alert = (key === "temp" && val >= 85) || (key === "ct" && val >= 95);
  return `<div class="trace ${alert ? "bad" : ""}"><div>${label}<strong>${val == null ? "未连接" : val + unit}</strong></div><svg viewBox="0 0 160 44" preserveAspectRatio="none" aria-label="${label} ${unit}"><path d="M0 2H160 M0 22H160 M0 42H160" stroke="var(--edge)" stroke-dasharray="3 3"/><path d="${line}" fill="none" stroke="${alert ? "#dc6349" : "currentColor"}" stroke-width="2" stroke-linecap="round"/>${val == null ? "" : '<circle cx="158" cy="' + (42 - (40 * Math.min(max, val)) / max) + '" r="2" fill="currentColor"/>'}</svg></div>`;
}
function plotAll() {
  for (const x of document.querySelectorAll(".plots"))
    x.innerHTML = charts.map((a) => plot(...a)).join("");
}
function hardware() {
  show(
    "设备监控",
    button("enableTemp()", "连接 CPU 温度 · 需系统授权", "thermometer") +
      '<div class="row">' +
      button("floatStats(true)", "画布小窗", "picture-in-picture-2") +
      button("memoryPanel()", "释放内存", "cpu") +
      '</div><label>最近 2 分钟 · 使用率与温度</label><div class="plots"></div><pre id="device"></pre>',
  );
  plotAll();
  if (typeof latestDevice !== "undefined")
    $("#device").textContent = latestDevice;
}
let latestDevice = "";
function floatStats(open) {
  localStorage.monitorOpen = open ? "1" : "0";
  let box = $("#monitor");
  if (!open) {
    box?.remove();
    return;
  }
  if (box) return;
  box = document.createElement("div");
  box.id = "monitor";
  box.innerHTML =
    '<div class="title">' +
    icon("grip-horizontal") +
    '硬件 · 2 分钟<div class="sp"></div><button title="设备监控" onclick="hardware()">' +
    icon("expand") +
    '</button><button title="关闭小窗" onclick="floatStats(false)">' +
    icon("x") +
    '</button></div><div class="plots"></div>';
  document.body.append(box);
  icons();
  plotAll();
  function move(x, y) {
    box.style.left =
      Math.max(6, Math.min(innerWidth - box.offsetWidth - 6, x)) + "px";
    box.style.top =
      Math.max(66, Math.min(innerHeight - box.offsetHeight - 6, y)) + "px";
  }
  const pos = JSON.parse(localStorage.monitorPos || "null");
  move(
    ...(pos || [vault.hidden ? 18 : innerWidth - box.offsetWidth - 20, 145]),
  );
  const bar = box.firstElementChild;
  bar.onpointerdown = (e) => {
    if (e.target.closest("button")) return;
    e.preventDefault();
    const dx = e.clientX - box.offsetLeft,
      dy = e.clientY - box.offsetTop;
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = (e) => move(e.clientX - dx, e.clientY - dy);
    bar.onlostpointercapture = () => {
      bar.onpointermove = null;
      localStorage.monitorPos = JSON.stringify([box.offsetLeft, box.offsetTop]);
    };
  };
}
window.addEventListener("resize", () => {
  let b = $("#monitor");
  if (b) {
    b.remove();
    floatStats(true);
  }
});
if (localStorage.monitorOpen === "1") floatStats(true);

function background(mode) {
  localStorage.background = mode;
  view.style.backgroundImage = mode === "plain" ? "none" : "";
}
function nativeBoard(mode) {
  const turbo = mode === "turbo",
    b = board("video"),
    v = b.nodes[2];
  b.title = turbo ? "Turbo 3+1 · 1080p 级" : "Pika 4+2 · 多参考图";
  v.p = {
    checkpoint: turbo
      ? "minimax-h3-fl2va-int4.safetensors"
      : "minimax-h3-ref2va-int4.safetensors",
    video_submode: turbo ? "fl2va" : "multiref",
    sampler: turbo ? "euler" : "lcm",
    steps: turbo ? 4 : 6,
    cfg: 1,
    lora: turbo
      ? "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors"
      : "pika_h3_flex_ref2va_v1_bf16.safetensors",
    lora_strength: 1,
    seed: turbo ? 192614 : -1,
    aspect: "16:9",
    mp: "custom",
    size: "960x544",
    seconds: turbo ? 5.875 : 5,
    latent_upscaler:
      studio.models?.available_latent_upscalers?.find(
        (x) => x.variant === "3d_conv_v1",
      )?.filename || "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
    latent_upscaler_mode: "split",
    latent_upscaler_s1: turbo ? 3 : 4,
    latent_upscaler_s2: turbo ? 1 : 2,
    latent_upscaler_scale: 2,
    audio_mode: "generate",
  };
  db.boards.push(b);
  change(db.boards.length - 1);
  fit();
  toast(
    turbo
      ? "接入首帧，可再接尾帧。默认 141 帧，改为 5 秒可生成 124 帧。"
      : "接入角色参考图，按 picture1、picture2 排序。",
  );
}
function nativeSize(n) {
  const p = n.p;
  if (!p.latent_upscaler || p.latent_upscaler === "off") return "";
  const raw =
    p.mp === "custom"
      ? p.size
      : studio.video_size_map?.[p.mp === "2" ? "2.0" : p.mp]?.[p.aspect];
  if (!raw) return "请在细节中检查尺寸";
  const [w, h] = p.latent_upscaler_size?.includes("x")
    ? p.latent_upscaler_size.split("x").map(Number)
    : raw
        .split("x")
        .map(
          (x) =>
            Math.round((Number(x) * (p.latent_upscaler_scale || 2)) / 32) * 32,
        );
  const steps =
    p.latent_upscaler_mode === "split"
      ? (p.latent_upscaler_s1 || 0) + "+" + (p.latent_upscaler_s2 || 0)
      : p.latent_upscaler_mode === "refine"
        ? "精修"
        : "放大";
  const frames = 5 + 17 * Math.max(1, Math.round((p.seconds * 24 - 5) / 17));
  return (
    "原生 " +
    steps +
    " → " +
    ((w * h) / 1e6).toFixed(2) +
    " MP（约 " +
    (Math.max(w, h) / 1000).toFixed(1) +
    "K · " +
    w +
    " × " +
    h +
    "） · " +
    frames +
    " 帧"
  );
}
function refBoard() {
  let b = board("video"),
    a = b.nodes[2];
  Object.assign(a.p, {
    checkpoint: "minimax-h3-ref2va-int4.safetensors",
    steps: 25,
    lora: "none",
    sampler: "euler",
    video_submode: "multiref",
  });
  b.title = "Ref 25 步 → SeedVR2";
  b.nodes.push(node("seedvr", 935, 0, [a.id]));
  db.boards.push(b);
  change(db.boards.length - 1);
  fit();
}
function chain(n) {
  if (!gen(n)) return "";
  if (["seedvr", "hd", "upscale"].includes(n.k))
    return `<label>上游完成后</label><select onchange="get('${n.id}').auto=this.value==='auto';save()">${options({ review: "等待审核 · 手动启动", auto: "自动启动此节点" }, n.auto ? "auto" : "review")}</select>`;
  return ["video", "mie", "swap"].includes(n.k)
    ? (n.k === "video"
        ? `<small class="nativeSize">${esc(nativeSize(n))}</small>`
        : "") +
        button(
          "selected='" + n.id + "';add('seedvr')",
          "接 SeedVR2 超分",
          "git-branch",
        )
    : "";
}
function fileTitle(n) {
  if (!n.path) return "参考素材";
  return /\.(mp4|webm|mov|mkv|avi)$/i.test(n.path)
    ? "视频参考"
    : /\.(mp3|wav|flac|ogg|m4a)$/i.test(n.path)
      ? "音频参考"
      : "图像参考";
}
let roots = [],
  assets = [],
  rev = 0;
const vault = $("#vault"),
  fsURL = "http://127.0.0.1:17890";
let branch = [],
  folder = "",
  allFiles = false,
  treeRun = 0;
const joinPath = (a, b) => (a ? a + "\\" + b : b);
async function repairPaths() {
  const map = await api(fsURL + "/moves");
  let changed = false;
  for (const board of db.boards)
    for (const n of board.nodes) {
      const hit = map[n.path];
      if (n.k === "file" && hit) {
        n.path = hit[0];
        n.url = bridge + hit[1];
        changed = true;
      }
    }
  if (changed) {
    undoStack = [];
    draw();
  }
}
async function openLib(action) {
  if (!action && !vault.hidden) return;
  const items = await api(bridge + "/lib/roots", action);
  roots = items;
  if (action?.pick || !items.includes(localStorage.activeRoot))
    localStorage.activeRoot = items.at(-1) || "";
  vault.hidden = false;
  vault.innerHTML =
    '<div class="title">' +
    icon("folders") +
    '素材库<div class="sp"></div><button title="接入文件夹" onclick="openLib({pick:true})">' +
    icon("folder-plus") +
    '接入</button><button title="刷新" onclick="loadTree(true)">' +
    icon("refresh-cw") +
    '</button><button title="关闭素材库" onclick="vault.hidden=true">' +
    icon("x") +
    "</button></div>" +
    (items.length
      ? '<div class="row"><input id="query" placeholder="搜索当前库的文件或路径" oninput="listAssets()"><select id="kind" onchange="listAssets()"><option value="">全部</option><option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option></select></div><div id="tree"></div><div class="row" id="breadcrumb"></div><div class="row" id="vaultTools"><small id="count">正在读取…</small><button title="在当前目录新建文件夹" onclick="newFolder()">' +
        icon("folder-plus") +
        '</button><button id="flat" onclick="allFiles=!allFiles;listAssets()">含子目录</button></div><div id="results"><div id="assets"></div><div class="row" id="pages"></div></div>'
      : "<p>点击「接入」选择本地目录，可同时接入多个盘。</p>");
  icons();
  if (items.length) await loadTree(true);
}
async function loadTree(refresh = false) {
  const seq = ++treeRun,
    root = localStorage.activeRoot;
  const tree = $("#tree");
  tree.innerHTML = "";
  for (const [i, r] of roots.entries()) {
    const line = document.createElement("div");
    line.className = "root row";
    line.innerHTML =
      button(
        "activateRoot(" + i + ")",
        r,
        r === root ? "folder-open" : "folder",
      ) + button("detachRoot(" + i + ")", "", "unlink");
    line.lastElementChild.title = "断开目录，不删除文件";
    tree.append(line);
    if (r === root) {
      line.classList.add("active");
      line.insertAdjacentHTML("afterend", '<div id="branches">读取目录…</div>');
      wireFolder(line.firstElementChild, "");
    }
  }
  icons();
  const [paths] = await Promise.all([
    api(fsURL + "/tree?" + new URLSearchParams({ root })),
    refresh
      ? api(
          bridge + "/lib/search?" + new URLSearchParams({ root, refresh: "1" }),
        )
      : null,
  ]);
  if (seq !== treeRun || !$("#branches")) return;
  folder = localStorage["folder:" + root] || "";
  if (!paths.includes(folder)) folder = "";
  branch = paths.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
  paintTree();
  await listAssets();
}
function activateRoot(i) {
  if (roots[i] === localStorage.activeRoot) return browse("");
  localStorage.activeRoot = roots[i];
  allFiles = false;
  $("#query").value = "";
  loadTree(true);
}
function detachRoot(i) {
  if (confirm("断开目录？不会删除本地文件。\n" + roots[i]))
    openLib({ remove: roots[i] });
}
function paintTree() {
  const host = $("#branches"),
    dirs = new Map([["", host]]);
  host.replaceChildren();
  for (const path of [...branch].sort(
    (a, b) => a.split("\\").length - b.split("\\").length,
  )) {
    const parts = path.split("\\"),
      name = parts.pop(),
      parent = parts.join("\\");
    const wrap = document.createElement("details"),
      row = document.createElement("summary");
    row.innerHTML = icon("folder") + "<span>" + esc(name) + "</span>";
    row.title = path;
    row.onclick = (e) => {
      e.preventDefault();
      const open = !wrap.open || folder !== path;
      browse(path);
      wrap.open = open;
    };
    wireFolder(row, path);
    wrap.open = path === folder || folder.startsWith(path + "\\");
    wrap.append(row);
    (dirs.get(parent) || host).append(wrap);
    dirs.set(path, wrap);
  }
  icons();
  const active = dirs.get(folder)?.querySelector("summary");
  if (folder && active) {
    active.classList.add("current");
    active.scrollIntoView({ block: "nearest" });
  }
}
function browse(path) {
  folder = path;
  localStorage["folder:" + localStorage.activeRoot] = path;
  allFiles = false;
  $("#query").value = "";
  for (const s of document.querySelectorAll("#branches summary")) {
    s.classList.toggle("current", s.title === path);
    if (path === s.title || path.startsWith(s.title + "\\"))
      s.parentNode.open = true;
  }
  listAssets();
}
function wireFolder(row, path) {
  row.ondragover = (e) => {
    if (e.dataTransfer.types.includes("application/x-tela")) {
      e.preventDefault();
      row.classList.add("hover");
    }
  };
  row.ondragleave = () => row.classList.remove("hover");
  row.ondrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    row.classList.remove("hover");
    const key = e.dataTransfer.getData("application/x-tela");
    if (!key) return;
    const a = assets[+key],
      root = localStorage.activeRoot;
    if (!a || a.rel === joinPath(path, a.name)) return;
    if (
      !confirm(
        "将移动原文件，外部工程可能需要重新链接。\n\n" +
          a.path +
          "\n→ " +
          joinPath(root, joinPath(path, a.name)),
      )
    )
      return;
    await api(fsURL + "/move", { root, folder: path, file: a.rel });
    await loadTree(true);
    await repairPaths();
    toast("已移动 " + a.name);
  };
}
async function newFolder() {
  const name = prompt(
    "在 " + (folder || localStorage.activeRoot) + " 下新建文件夹",
  )?.trim();
  if (!name) return;
  await api(fsURL + "/mkdir", { root: localStorage.activeRoot, folder, name });
  localStorage["folder:" + localStorage.activeRoot] = joinPath(folder, name);
  $("#query").value = "";
  allFiles = false;
  await loadTree();
}
async function listAssets(skip = 0) {
  if (!$("#tree")) return;
  const seq = ++rev,
    root = localStorage.activeRoot,
    q = $("#query").value.trim(),
    kind = $("#kind").value;
  const deep = allFiles || !!q;
  $("#flat").textContent = allFiles ? "按目录" : "全库平铺";
  $("#breadcrumb").innerHTML =
    button("browse('')", "", "home") +
    '<span title="' +
    esc(folder) +
    '">' +
    esc(q ? "全库搜索" : allFiles ? "全部素材" : folder || "根目录") +
    "</span>";
  if (folder)
    $("#breadcrumb").innerHTML += button(
      "browse(folder.split('\\\\').slice(0,-1).join('\\\\'))",
      "",
      "arrow-up",
    );
  icons();
  const r = await api(
    (deep ? bridge + "/lib/search?" : fsURL + "/browse?") +
      new URLSearchParams({ root, folder, q, kind, skip }),
  );
  if (seq !== rev || !$("#assets")) return;
  assets = r.items;
  const children = deep
    ? []
    : branch.filter((p) => p.split("\\").slice(0, -1).join("\\") === folder);
  $("#count").textContent =
    (children.length ? children.length + " 个目录 · " : "") +
    r.total +
    " 个素材";
  $("#results").scrollTop = 0;
  $("#assets").innerHTML =
    assets
      .map(
        (
          a,
          i,
        ) => `<div class="asset" draggable="true" title="${esc(a.rel)}" ondragstart="event.dataTransfer.setData('application/x-tela',${i})">
 ${a.kind === "image" ? '<img loading="lazy" draggable="false" src="' + bridge + a.url + '?thumb=1">' : a.kind === "video" ? '<video muted preload="metadata" onmouseenter="this.play().catch(()=>{})" onmouseleave="this.pause()" src="' + bridge + a.url + '"></video>' : icon("music")}
 <button onclick="putAsset(${i})"><span>${esc(a.name)}</span>${icon("plus")}</button>
 <a target="_blank" href="${bridge + a.url}" title="预览">${icon("expand")}</a></div>`,
      )
      .join("") || "<p>没有匹配的素材</p>";
  if (children.length && !skip) {
    if (!assets.length) $("#assets").innerHTML = "";
    for (const path of [...children].reverse()) {
      const item = document.createElement("button");
      item.className = "folderTile";
      item.innerHTML =
        icon("folder") + "<span>" + esc(path.split("\\").pop()) + "</span>";
      item.onclick = () => browse(path);
      item.title = path;
      wireFolder(item, path);
      $("#assets").prepend(item);
    }
  }
  $("#pages").innerHTML =
    (skip
      ? button("listAssets(" + (skip - 36) + ")", "上一页", "chevron-left")
      : "") +
    (skip + 36 < r.total
      ? button("listAssets(" + (skip + 36) + ")", "下一页")
      : "");
  icons();
}
function putAsset(i, e) {
  const a = assets[i];
  if (!a) return;
  snapshot();
  let dest = e && get(e.target.closest("article")?.id);
  let n =
    dest?.k === "file" && !dest.path
      ? dest
      : node(
          "file",
          ((e?.clientX ?? view.clientWidth * 0.65) - B.x) / B.z - 140,
          ((e?.clientY ?? view.clientHeight * 0.45) - 64 - B.y) / B.z - 70,
        );
  if (n !== dest) {
    if (!e)
      while (
        B.nodes.some(
          (o) => Math.abs(o.x - n.x) < 300 && Math.abs(o.y - n.y) < 200,
        )
      )
        n.y += 250;
    if (dest && (gen(dest) || dest.k === "story")) {
      n.x = dest.x - 395;
      n.y = dest.y;
      while (
        B.nodes.some(
          (o) => Math.abs(o.x - n.x) < 300 && Math.abs(o.y - n.y) < 200,
        )
      )
        n.y += 250;
      dest.links.push(n.id);
    }
    B.nodes.push(n);
  }
  Object.assign(n, { url: bridge + a.url, path: a.path });
  selected = n.id;
  draw();
  if (!e) fit();
}
const groupNames = [
  "常用",
  "模型",
  "采样",
  "参考",
  "音频",
  "性能",
  "输出",
  "其他",
];
function group(k) {
  if (k === "size" || k.startsWith("latent_upscaler")) return 0;
  if (
    /^(aspect|seconds|steps|mp|frames|seed|cfg|sampler|denoise|video_submode|megapixels|resolution|batch_size|target_mp|prompt_neg|temporal_overlap|color_correction)$/.test(
      k,
    )
  )
    return 0;
  if (/lora|checkpoint|encoder|adapter|image_vae/.test(k)) return 1;
  if (/audio/.test(k)) return 4;
  if (/ref|frame|mask|canvas|shot|role|guide/.test(k)) return 3;
  if (/gpu|quant|spark|cache|cuda|vram|attention|window/.test(k)) return 5;
  if (/out|upscal|crf|pix_fmt|batch|resolution/.test(k)) return 6;
  if (/shift|knots|noise|denoise|sampl/.test(k)) return 2;
  return 7;
}
function editUI(n) {
  let data = Object.entries(schema[n.k] || n.p).filter(
    ([k]) => !["batch_count", "prompt", "ref_items", "ref_images"].includes(k),
  );
  let groups = groupNames
    .map((label, i) => ({ label, items: data.filter(([k]) => group(k) === i) }))
    .filter((g) => g.items.length);
  const id = n.id;
  return `<div class="parambar"><input placeholder="查找参数 · 中文或英文" oninput="filterFields(this.value)"><button title="在画布展开参数组" onclick="expandParams()">${icon("panels-top-left")}画布展开</button></div>
 <div class="tabs">${groups.map((g, i) => `<button onclick="selectGroup(${i})">${g.label}</button>`).join("")}</div>
 <div id="fields">${groups.map((g) => `<section><h3>${g.label}</h3><div class="params">${g.items.map(([k, d]) => control(n, k, d)).join("")}</div></section>`).join("")}</div>`;
}
function editLora(id, i, field, value) {
  const n = get(id);
  n.p.extra_loras ??= [];
  const a = n.p.extra_loras;
  if (field === "add") a.push({ file: "", strength: 1, mode: "auto" });
  else if (field === "remove") a.splice(i, 1);
  else
    a[i][field] =
      field === "strength" ? Math.min(2, Math.max(0, Number(value))) : value;
  save();
  if (["add", "remove"].includes(field)) {
    const box = panel.querySelector(".multiLora");
    box.outerHTML = extraLoraPanel(n);
    icons();
  }
}
function extraLoraPanel(n) {
  const files = [
    "",
    ...(studio.models?.available_loras || []).map((a) => a.filename),
  ];
  return `<div class="wide multiLora" data-find="extra_loras 附加 LoRA"><label>附加 LoRA</label>${(n.p.extra_loras || []).map((a, i) => `<select onchange="editLora('${n.id}',${i},'file',this.value)">${options(Object.fromEntries([...new Set([...files, a.file])].map((f) => [f, f || "选择模型"])), a.file)}</select><div class="row"><input aria-label="强度" type="number" step=".05" min="0" max="2" value="${esc(a.strength)}" onchange="editLora('${n.id}',${i},'strength',this.value)"><select onchange="editLora('${n.id}',${i},'mode',this.value)">${options({ auto: "自动", branch: "分支", fold: "合并", ref: "参考" }, a.mode)}</select>${button("editLora('" + n.id + "'," + i + ",'remove')", "移除", "x")}</div>`).join("")}${button("editLora('" + n.id + "',0,'add')", "添加 LoRA", "plus")}</div>`;
}
function control(n, k, d) {
  if (k === "extra_loras") return extraLoraPanel(n);
  let v = n.p[k] ?? d?.default ?? "",
    type = d?.type || d?.anyOf?.[0]?.type || typeof v;
  let list =
    studio.models?.[
      "available_" +
        {
          checkpoint: "dit",
          lora: "loras",
          lora2: "loras",
          extra_lora: "loras",
          text_encoder: "text_encoders",
          image_vae: "image_vaes",
          dwd_adapter: "dwd_adapters",
          upscaler: "upscalers",
          latent_upscaler: "latent_upscalers",
          controlnet: "controlnets",
        }[k]
    ] || [];
  let opts =
    d?.enum ||
    {
      latent_upscaler_mode: ["split", "refine", "upscale_only"],
      mp:
        n.k === "video"
          ? [...Object.keys(studio.video_size_map || {}), "custom"]
          : null,
      video_submode: ["standard", "multiref", "fl2va", "inpaint", "shots"],
      audio_mode: ["generate", "forced", "custom_file", "none"],
      first_frame_mode: ["none", "ref", "first"],
      aspect: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      color_correction: [
        "lab",
        "none",
        "wavelet",
        "wavelet_adaptive",
        "hsv",
        "adain",
      ],
    }[k];
  if (type === "boolean") opts = ["true", "false"];
  if (
    [
      "checkpoint",
      "lora",
      "lora2",
      "extra_lora",
      "text_encoder",
      "image_vae",
      "dwd_adapter",
    ].includes(k) ||
    (["upscaler", "latent_upscaler", "controlnet"].includes(k) && list.length)
  ) {
    let defaults = {
      checkpoint: ["auto"],
      lora: ["auto", "none"],
      lora2: [""],
      extra_lora: ["none"],
      image_vae: ["auto", "off"],
      upscaler: ["off"],
      latent_upscaler: ["off"],
      controlnet: ["off"],
    }[k] || [""];
    if (isM(n) && ["extra_lora", "lora"].includes(k)) defaults = ["none"];
    opts = [...defaults, ...list.map((x) => x.filename)];
  }
  let attrs = `data-key="${esc(k)}" onchange="setVal('${n.id}',this.dataset.key,this.value)"`;
  return `<div data-find="${esc(k + " " + (labels[k] || ""))}" class="${list.length || k.includes("prompt") ? "wide" : ""}"><label title="${esc(k)}">${esc(labels[k] || k)}</label>${pixelNote(n, k)}${opts ? `<select ${attrs}>${options(Object.fromEntries([...new Set([v, ...opts])].map((x) => [x, pixels(n, k, x)])), v)}</select>` : `<input ${attrs} type="${["integer", "number"].includes(type) ? "number" : "text"}" step="any" list="list-${k}" value="${esc(typeof v === "object" ? JSON.stringify(v) : v)}"><datalist id="list-${k}">${list.map((x) => '<option value="' + esc(x.filename) + '">').join("")}</datalist>`}</div>`;
}
function selectGroup(i) {
  $(".parambar input").value = "";
  document
    .querySelectorAll(".tabs button")
    .forEach((x, j) => x.classList.toggle("active", i === j));
  document.querySelectorAll("#fields section").forEach((x, j) => {
    x.hidden = !panel.classList.contains("expanded") && i !== j;
    x.querySelectorAll("[data-find]").forEach((f) => (f.hidden = false));
  });
  $("#fields").scrollTop = 0;
}
function filterFields(v) {
  if (!v) return selectGroup(0);
  document.querySelectorAll("#fields section").forEach((s) => {
    s.querySelectorAll("[data-find]").forEach(
      (f) =>
        (f.hidden = !f.dataset.find.toLowerCase().includes(v.toLowerCase())),
    );
    s.hidden = !s.querySelector("[data-find]:not([hidden])");
  });
}
function expandParams() {
  let on = panel.classList.toggle("expanded");
  panel.querySelector(".pathway")?.remove();
  if (on) {
    const n = get(panel.dataset.node);
    const blocks = (arr, empty) =>
      arr.length
        ? arr
            .map((o) =>
              o.id === n.id
                ? "<b>" + esc(names[o.k]) + "</b>"
                : "<button onclick=\"details('" +
                  o.id +
                  "');" +
                  (gen(o) ? "expandParams()" : "") +
                  '">' +
                  esc(o.k === "file" ? fileTitle(o) : names[o.k]) +
                  "</button>",
            )
            .join("")
        : esc(empty);
    $(".parambar").insertAdjacentHTML(
      "afterend",
      '<div class="pathway"><div>' +
        blocks(n.links.map(get), "输入") +
        "</div>" +
        icon("arrow-right") +
        blocks([n]) +
        icon("arrow-right") +
        "<div>" +
        blocks(
          B.nodes.filter((o) => o.links.includes(n.id)),
          "生成结果",
        ) +
        "</div></div>",
    );
  }
  $(".parambar button").innerHTML =
    icon(on ? "panel-right" : "panels-top-left") +
    (on ? "收回侧栏" : "画布展开");
  selectGroup(0);
  if (on)
    document
      .querySelectorAll("#fields section")
      .forEach((s) => (s.hidden = false));
  icons();
}
function details(id) {
  panel.dataset.node = id;
  let n = get(id),
    k = n.k,
    cmd = (f) => f + "('" + id + "')";
  show(
    names[k] + " · 细节",
    (gen(n) ? editUI(n) : "") +
      '<div class="actions">' +
      (n.url
        ? '<a target="_blank" href="' + esc(n.url) + '">打开原文件 ↗</a>'
        : "") +
      (k === "file" ? button(cmd("pick"), "更换素材", "upload") : "") +
      (gen(n)
        ? button(cmd("inspect"), "查看当前请求与工作流", "braces") +
          "<details><summary>输入连接 · " +
          n.links.length +
          "</summary>" +
          n.links
            .map((x) =>
              button(
                "unlink('" + id + "','" + x + "')",
                names[get(x).k],
                "unlink",
              ),
            )
            .join("") +
          "</details>" +
          (n.last
            ? "<details><summary>上次提交参数</summary><pre>" +
              esc(JSON.stringify(n.last, null, 2)) +
              "</pre></details>"
            : "")
        : "") +
      (gen(n) ? button(cmd("toggleGate"), "切换托管审核点", "user") : "") +
      button(cmd("remove"), "删除节点", "trash-2") +
      "</div>",
  );
  if (gen(n)) {
    panel.classList.add("editor");
    selectGroup(0);
  }
}

function unlink(id, x) {
  snapshot();
  get(id).links = get(id).links.filter((i) => i !== x);
  draw();
  details(id);
}
async function inspect(id) {
  let n = get(id),
    p = input(n),
    j = n.job ? n.current : n.result,
    extra =
      n.k === "seedvr"
        ? await api(bridge + "/seed/graph", p)
        : isM(n)
          ? j
            ? await api(
                "/graph?sid=" +
                  j.session_id +
                  "&id=" +
                  (j.refine_id || j.attempt_id) +
                  "&hd=" +
                  (n.k === "hd"),
              )
            : health.models
          : await api("/t/api/preview-cmd", {
              task: n.k,
              params: await prepareMedia(p),
            });
  show(
    "工作流详情",
    button("details('" + id + "')", "返回参数", "arrow-left") +
      "<label>当前输入</label><pre>" +
      esc(JSON.stringify(p, null, 2)) +
      "</pre><label>" +
      (isM(n)
        ? j
          ? "根据当前任务或上次结果重建的节点图"
          : "可用模型 · 出片后可查看实际节点"
        : n.k === "seedvr"
          ? "SeedVR2 节点图"
          : "Tela 命令预览与检查") +
      "</label><pre>" +
      esc(JSON.stringify(extra, null, 2)) +
      "</pre>",
  );
}
let records = [];
async function historyPanel() {
  show("生成历史", "读取中…");
  panel.classList.add("historyView");
  let [t, m] = await Promise.all([
    api("/t/api/history?limit=500").catch(() => ({ items: [] })),
    api("/m/api/sessions").catch(() => []),
  ]);
  records = t.items
    .filter((a) => a.result_url)
    .map((a) => ({
      task: a.kind === "video" ? a.id : null,
      url: T + a.result_url,
      path: a.result?.path,
      text: a.prompt,
      label: a.title,
      time: a.created_at,
    }));
  for (let s of m) {
    let r = await api("/m/api/sessions/" + s.id).catch(() => null);
    if (!r) continue;
    for (let a of [...r.attempts, ...r.refines])
      if (a.video_url)
        records.push({
          url: M + a.video_url,
          path: miePath(a.video_url),
          text: r.prompt,
          label: "Mie · " + s.title + " " + a.id,
          time: a.created,
          result: a.id.startsWith("a")
            ? { session_id: s.id, attempt_id: a.id }
            : null,
        });
  }

  const more = await prod("catalog").catch(() => null);
  if (panel.hidden || !panel.classList.contains("historyView")) return;
  deletedItems = more?.trash || [];
  const key = (p) => p?.replaceAll("\\", "/").toLowerCase();
  const removed = new Set(deletedItems.map((a) => key(a.path)));
  records = records
    .concat(more?.items || [])
    .filter((r) => !removed.has(key(r.path)))
    .sort((a, b) => dateOf(b) - dateOf(a));
  paintHistory();
  if (!more) toast("剪辑与回收服务未连接，请重新启动 Canvas");
}
async function restoreTake(i) {
  const r = records[i],
    task = (await api("/t/api/history/" + encodeURIComponent(r.task))).task;
  const p = structuredClone(task.params);
  if (
    !p ||
    !["fl2va", "multiref", "standard"].includes(p.video_submode || "standard")
  )
    return toast("这类任务请在原版 Studio 中复用");
  const b = board("video"),
    [txt, file, v] = b.nodes;
  txt.text = p.prompt || r.text || "";
  const refs = (
    p.video_submode === "fl2va"
      ? [p.first_frame, p.last_frame]
      : p.ref_items || []
  ).filter(Boolean);
  if (
    refs.some(
      (x) =>
        typeof x !== "string" || !x.replaceAll("\\", "/").includes("/outputs/"),
    )
  )
    return toast("包含外部参考，请在原版 Studio 中复用");
  if (p.video_submode === "fl2va" && p.last_frame && !p.first_frame)
    return toast("仅尾帧任务请在 Studio 中复用");
  for (const k of [
    "first_frame",
    "last_frame",
    "ref_items",
    "prompt",
    "out_name",
    "batch_count",
  ])
    delete p[k];
  v.p = p;
  if (p.seed === -1 && task.seed >= 0) v.p.seed = task.seed;
  if (v.p.mp === "2") v.p.mp = "2.0";
  v.url = r.url;
  v.path = r.path;
  v.msg = "历史成片 · " + Math.round(task.elapsed_sec || 0) + " 秒";
  v.last = task.params;
  v.completed = true;
  b.title =
    (p.latent_upscaler_s1
      ? `原生 ${p.latent_upscaler_s1}+${p.latent_upscaler_s2}`
      : "历史视频") +
    " · " +
    String(r.time).slice(5, 16).replace("T", " ");
  refs.forEach((path, j) => {
    const a = j ? node("file", file.x, file.y + 330 * j) : file;
    a.path = path;
    a.url =
      T +
      "/outputs/" +
      path
        .replaceAll("\\", "/")
        .split("/outputs/")
        .at(-1)
        .split("/")
        .map(encodeURIComponent)
        .join("/");
    if (j) {
      b.nodes.push(a);
      v.links.push(a.id);
    }
  });
  db.boards.push(b);
  change(db.boards.length - 1);
  fit();
}
function reuse(i, text) {
  let r = records[i];
  snapshot();
  let n = node(
    text ? "text" : "file",
    Math.max(0, ...B.nodes.map((x) => x.x)) + 480,
    0,
  );
  if (text) n.text = r.text;
  else Object.assign(n, { url: r.url, path: r.path, result: r.result });
  B.nodes.push(n);
  if (!text && n.result) B.nodes.push(node("hd", n.x + 445, 0, [n.id]));
  draw();
  fit();
}
async function refresh() {
  window.mieProjects = (await api("/paths").catch(() => ({}))).projects;
  let spec = await api("/t/openapi.json").catch(() => null);
  if (spec?.paths && spec.components?.schemas)
    for (let [path, d] of Object.entries(spec.paths)) {
      if (!path.startsWith("/api/generate/")) continue;
      let key = path.split("/").pop(),
        ref = d.post?.requestBody?.content?.["application/json"]?.schema?.$ref;
      if (!ref) continue;
      names[key] ??= "Tela · " + key;
      schema[key] =
        spec.components.schemas[ref.split("/").pop()]?.properties || {};
    }
  studio = await api("/t/api/status").catch(() => ({}));
  B.nodes.forEach(syncPixels);
  queuePressure(true);
  health = await api("/m/api/health").catch(() => ({}));
  $("#health").innerHTML =
    '<span class="dot ' +
    (studio.version && health.ok ? "ok" : "") +
    '"></span>服务';
  if (!studio.version && !localStorage.telaSetupNotice) {
    localStorage.telaSetupNotice = "1";
    if (!$("dialog[open]")) {
      preferences();
      prefTab(3);
    }
  }
  clearTimeout(refresh.timer);
  if (!health.ok || !studio.version) refresh.timer = setTimeout(refresh, 15000);
}
function services() {
  prod("book")
    .then(() => {
      if ($("#directorState")) $("#directorState").textContent = "已连接";
    })
    .catch(() => {
      if ($("#directorState"))
        $("#directorState").textContent = "未连接，请重新双击启动画布";
    });
  show(
    "本地服务",
    "<p>Tela Studio　" +
      esc(studio.version || "未连接") +
      '\n导演与剪辑　<span id="directorState">检查中</span>\nMie　' +
      esc(health.engine?.version || "未连接") +
      "\nComfyUI　" +
      esc(health.comfy?.version || "启动中或未连接") +
      "\n" +
      esc(health.warnings?.join("\n")) +
      "</p>" +
      button("refresh().then(services)", "同步功能与模型", "refresh-cw") +
      '<hr><a target="_blank" href="' +
      T +
      '">Tela Studio · 原版功能 ↗</a><a target="_blank" href="' +
      M +
      '">Mie 二阶段工作台 ↗</a><a target="_blank" href="http://127.0.0.1:8191">ComfyUI 节点编辑器 ↗</a><p>更新后重新同步即可读取兼容的生成接口和字段。新类型的输入和交互可能需要适配。</p>',
  );
}
async function stats() {
  let d = (metrics = await api("/metrics").catch(() => ({}))),
    hot = d.temp >= 85 || d.ct >= 95;
  let txt = "CPU " + (d.cpu ?? "—") + "%　" + (d.ct ?? "—") + "°C",
    gpu = "GPU " + (d.gpu ?? "—") + "%　" + (d.temp ?? "—") + "°C",
    ram = "内存 " + (d.ram ?? "—") + "%",
    vram =
      "显存 " +
      (d.total
        ? (d.used / 1024).toFixed(1) +
          " / " +
          Math.round(d.total / 1024) +
          " GB"
        : "—");
  $("#stats").innerHTML =
    '<b class="' +
    (hot ? "bad" : "") +
    '">' +
    txt +
    "　 " +
    gpu +
    '</b><span class="extra">' +
    vram +
    "　 " +
    ram +
    "</span>";
  series.push({
    ...d,
    time: Date.now(),
    vram: d.total ? Math.round((d.used / d.total) * 100) : null,
  });
  while (series[0]?.time < Date.now() - 120000) series.shift();
  plotAll();
  latestDevice = [
    txt,
    gpu,
    vram,
    ram,
    "GPU 功耗 " + (d.power ?? "—") + " W",
    "E 盘剩余 " + (d.disk ?? "—") + " GB",
    hot ? "温度提醒，请留意散热" : "",
    d.ct
      ? "联想 GameZone 温度接口"
      : "当前权限无法读取联想 GameZone，点击上方连接按钮并同意系统授权。",
    "GPU ≥ 85°C 或 CPU ≥ 95°C 时标红提醒，阈值仅用于提示，不会自动停机。",
  ].join("\n\n");
  if ($("#device")) $("#device").textContent = latestDevice;
  setTimeout(stats, 2200);
}
let deletedItems = [],
  historyLimit = 24;
function dateOf(r) {
  let d = new Date(
    typeof r.time === "number" && r.time < 1e12 ? r.time * 1000 : r.time,
  );
  return +d || 0;
}
function paintHistory(limit = 24, recycle = false) {
  historyLimit = limit;
  const oldScroll = panel.scrollTop;
  const grid = localStorage.historyMode === "grid",
    group = localStorage.historyGroup || "day";
  let html = `<div class="histBar"><select onchange="localStorage.historyMode=this.value;paintHistory()">${options({ grid: "矩阵平铺", flow: "单列流式" }, grid ? "grid" : "flow")}</select><select onchange="localStorage.historyGroup=this.value;paintHistory()">${options({ day: "按天", month: "按月", year: "按年", all: "全部时间" }, group)}</select>${button("paintHistory(24," + !recycle + ")", recycle ? "返回" : "回收区 " + deletedItems.length, "archive")}</div>`;
  let prev = "";
  if (recycle)
    html +=
      deletedItems
        .map(
          (r, i) =>
            `<p>${esc(r.path.split(/[\\/]/).pop())}</p>${button("restoreAsset(" + i + ")", "恢复原文件", "undo")}`,
        )
        .join("") || "<p>回收区为空</p>";
  else {
    records.slice(0, limit).forEach((r, i) => {
      const d = new Date(dateOf(r)),
        stamp = d.toLocaleDateString("sv-SE"),
        key = !dateOf(r)
          ? "时间未知"
          : group === "all"
            ? "全部"
            : stamp.slice(0, { day: 10, month: 7, year: 4 }[group]);
      if (prev !== key) {
        html +=
          (prev ? "</div>" : "") + `<h3>${key}</h3><div class="historyItems">`;
        prev = key;
      }
      html += `<div class="take">${media(r.url).replace("<video ", '<video preload="metadata" ').replace("<img ", '<img loading="lazy" ')}<small title="${esc(r.label)}">${dateOf(r) ? d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : ""}　${esc(r.label)}</small><div class="takeTools">${button("reuse(" + i + ")", r.result ? "接重建" : "放入画布", "plus")}${r.text ? button("reuse(" + i + ",true)", "提示词", "type") : ""}${r.task ? `<button aria-label="复原为新画布" title="复原为新画布 · 含参数与参考素材" onclick="restoreTake(${i})">${icon("workflow")}</button>` : ""}<button title="删除到回收区" onclick="dropAsset(${i})">${icon("trash-2")}</button></div></div>`;
    });
    html += prev ? "</div>" : "<p>还没有生成结果</p>";
    if (records.length > limit)
      html += button(
        "paintHistory(historyLimit+24)",
        "显示更多 · 共 " + records.length + " 项",
        "chevron-down",
      );
  }
  show("生成历史", html);
  panel.classList.add("historyView");
  panel.classList.toggle("matrix", grid && !recycle);
  if (limit > 24) panel.scrollTop = oldScroll;
}
async function dropAsset(i) {
  const r = records[i],
    path = r.path;
  if (!path) return toast("未找到原文件");
  const key = (p) => p?.replaceAll("\\", "/").toLowerCase();
  if (db.boards.some((b) => b.nodes.some((n) => key(n.path) === key(path))))
    return toast("画布仍在使用此文件，请先移除对应节点或结果");
  if (
    !confirm(
      "将真实文件移入 Canvas 回收区？原生历史记录仍会保留，外部引用暂时失效。\n" +
        path,
    )
  )
    return;
  await prod("trash", { path });
  historyPanel();
}
async function restoreAsset(i) {
  await prod("trash", { restore: deletedItems[i].id });
  historyPanel();
}
async function enableTemp() {
  await prod("cpu", {});
  toast("请在 Windows 授权窗口确认，随后等待读数");
}
function pixels(n, k, v) {
  if (n.k === "seedvr" && k === "resolution") return seedOutput(n);
  if (k === "mp" && v === "custom") {
    const [w, h] = (n.p.size || "960x544").split("x").map(Number);
    return w && h
      ? ((w * h) / 1e6).toFixed(2) +
          " MP（自定 · 约 " +
          (Math.max(w, h) / 1000).toFixed(1) +
          "K · " +
          w +
          " × " +
          h +
          "）"
      : "自定义";
  }
  if (!["mp", "megapixels", "target_mp"].includes(k) || !(parseFloat(v) > 0))
    return v;
  const a = n.p.aspect || get(n.links[0])?.p.aspect || "16:9",
    [x, y] = a.split(":").map(Number),
    mp = parseFloat(v);
  let exact =
    n.k === "image"
      ? studio.image_size_map?.[a + "|" + v]
      : n.k === "video"
        ? studio.video_size_map?.[Number(v) === 2 ? "2.0" : v]?.[a]
        : null;
  let w = Math.round(Math.sqrt((mp * 1e6 * x) / y) / 32) * 32,
    h = Math.round((mp * 1e6) / w / 32) * 32;
  if (typeof exact === "string" && exact.includes("x"))
    [w, h] = exact.split("x").map(Number);
  let long = Math.max(w, h),
    short = Math.min(w, h);
  return (
    mp +
    " MP（约 " +
    Math.round(long / 100) / 10 +
    "K" +
    (Math.abs(short - 1080) <= 10 ? " · 1080p" : "") +
    " · " +
    (exact ? "" : "≈") +
    w +
    " × " +
    h +
    "）"
  );
}
function pixelOption(n, k, x) {
  const [value, extra] = String(pixels(n, k, x)).split("（");
  return esc(value) + (extra ? "<span>（" + esc(extra) + "</span>" : "");
}
function pixelNote(n, k) {
  return ["mp", "megapixels", "target_mp", "resolution"].includes(k)
    ? `<small class="pixelNote" data-mp="${k}" data-id="${n.id}">${esc(pixels(n, k, n.p[k]))}</small>`
    : "";
}
function syncPixels(n) {
  const out = el(n)?.querySelector(".nativeSize");
  if (out) out.textContent = nativeSize(n);
  if (!gen(n)) return;
  document
    .querySelectorAll(`[data-mp][data-id="${n.id}"]`)
    .forEach(
      (p) => (p.textContent = pixels(n, p.dataset.mp, n.p[p.dataset.mp])),
    );
  for (let s of [
    ...(el(n)?.querySelectorAll("select") || []),
    ...(panel.dataset.node === n.id
      ? panel.querySelectorAll("select[data-key]")
      : []),
  ]) {
    const k = s.dataset.key || s.getAttribute("onchange")?.split("'")[3];
    if (["mp", "megapixels"].includes(k))
      for (const o of s.options) o.innerHTML = pixelOption(n, k, o.value);
  }
}
function toggleGate(id) {
  const n = get(id);
  n.gate = !n.gate;
  dismissChoices();
  status(n);
  lines();
  save();
  toast(n.gate ? "该节点完成后等待审核" : "已关闭此节点审核");
}
function jump(n) {
  if (!n) return;
  selectNodes([n.id]);
  B.z = Math.max(
    0.55,
    Math.min(
      1,
      (view.clientWidth - 80) / el(n).offsetWidth,
      (view.clientHeight - 135) / el(n).offsetHeight,
    ),
  );
  B.x =
    (view.clientWidth -
      (panel.hidden ? 0 : panel.offsetWidth) -
      el(n).offsetWidth * B.z) /
      2 -
    n.x * B.z;
  B.y = 84 - n.y * B.z;
  transform();
  save();
}
function monitorBatch() {
  let bar = $("#batchStatus");
  const n = B.nodes.find((x) => x.batch);
  if (!n) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "batchStatus";
    document.body.append(bar);
  }
  const job = n.batch,
    locked = workLock?.n === n,
    target = get(job.phase === "export" ? job.cut : job.output);
  bar.innerHTML = `<div class="workBtns">${button("jump(get('" + n.id + "'))", "回到创作", "clapperboard")}${target ? button("jump(get('" + target.id + "'))", "查看当前", "focus") : ""}${locked ? "" : button("work('" + n.id + "','continue')", job.phase === "export" ? "批准导出" : job.wait ? "批准继续" : "继续任务", "check")}${button("work('" + n.id + "','end')", "结束", "square")}</div><small>${esc(n.note || "准备托管")}</small>`;
  icons();
}
async function reviewOne(id) {
  dismissChoices();
  const n = get(id);
  const path = n.path;
  if (!path || n.job || !n.url) return toast("请等待视频完成");
  if (workLock || db.boards.some((b) => b.nodes.some((x) => x.job || x.busy)))
    return toast("请等待当前任务完成");
  const goal = prompt(
    "审片要求 · 将检查三张抽帧",
    n.last?.prompt || "核对主体、画面质量和构图",
  );
  if (!goal) return;
  try {
    n.msg = "AI 抽帧审片中…";
    status(n);
    const report = await askDirector(
      "根据三张按时间排序的抽帧给出通过、复用、返工或待审意见和理由。用中文，在一百字内。",
      goal,
      path,
    );
    if (get(id) !== n || path !== n.path) return;
    n.audit = report;
    n.msg = report;
    save();
  } catch (e) {
    n.msg = "请人工审核 · " + e.message;
  }
  if (get(id) === n) {
    status(n);
    lines();
  }
}
function existingVideos() {
  const nodes = B.nodes.filter(
    (n) => n.k === "video" && n.links.some((i) => get(i)?.k === "text"),
  );
  if (!nodes.length) return toast("请先连接提示词和 Tela 视频节点");
  snapshot();
  newWork("story");
  const host = B.nodes.at(-1);
  host.shots = [];
  for (const [i, v] of nodes.entries()) {
    const prompt = v.links.map(get).find((m) => m.k === "text");
    const item = {
      id: uid(),
      video: v.id,
      shot: prompt.shot || "镜头 " + (i + 1),
      source: prompt.id,
    };
    host.targets ??= [];
    host.targets.push(item);
    host.shots.push(item.id);
  }
  host.note = "已接入已有视频节点。勾选后会重新生成，请先检查参数。";
  draw();
  jump(host);
}
function directorHome() {
  const list = B.nodes.filter((n) => special(n.k));
  show(
    "导演台",
    `<div class="workBtns">${button("newWork('story')", "新建创作", "plus")}${button("existingVideos()", "接管已有视频", "workflow")}${button("newWork('cut')", "剪辑台", "scissors")}${button("newWork('scene')", "场景", "box")}</div><p>创作 → 分镜 → 生成 → 审片 → 剪辑</p>${list.map((n) => button("jump(get('" + n.id + "'))", names[n.k] + " · " + (n.note || n.idea || n.id).slice(0, 26), glyph[n.k])).join("")}${button("preferences();prefTab(1)", "共用提示词模型", "settings")}${button("readBook()", "托管工作手册", "book-open")}<p>托管只运行本次勾选的镜头。右键生成节点顶部可单独设审核点。运行期间保持当前画布打开。</p>`,
  );
}
async function readBook() {
  show("托管工作手册", "<pre>" + esc((await prod("book")).text) + "</pre>");
}
function newWork(k) {
  panel.hidden = true;
  const n = node(k, Math.max(0, ...B.nodes.map((a) => a.x)) + 650, 0);
  snapshot();
  B.nodes.push(n);
  draw();
  jump(n);
}

const prepTabs = {
  script: "剧本",
  md: "分镜",
  inventory: "已有素材",
  missing: "待生成素材",
  questions: "问答",
};
function referenceList(n) {
  return n.links
    .map(get)
    .filter(Boolean)
    .map((a) => ({
      id: a.id,
      path: a.path,
      note: n.notes?.[a.id] || "",
      kind:
        a.k === "text"
          ? "文本"
          : !a.path
            ? "未就绪"
            : isPic(a)
              ? "图片"
              : /\.(mp3|ogg|m4a|flac|wav)$/i.test(a.path)
                ? "音频"
                : "视频",
      text: a.k === "text" ? a.text : "",
      url: a.url,
    }));
}
function tabPrep(id, k) {
  const n = get(id);
  n.prepTab = k;
  el(n)
    .querySelectorAll("[data-prep]")
    .forEach((e) => (e.hidden = e.dataset.prep !== k));
  el(n)
    .querySelectorAll("[data-tab]")
    .forEach((e) => e.setAttribute("aria-pressed", e.dataset.tab === k));
  save();
  lines();
}
function unrefStory(id, x) {
  const n = get(id);
  snapshot();
  n.links = n.links.filter((i) => i !== x);
  draw();
}
function carryRef(id, x, value) {
  const n = get(id);
  n.carry ??= {};
  n.carry[x] = value;
  save();
}
function referencePanel(n) {
  const refs = referenceList(n),
    id = n.id;
  return `<section class="prepSources"><div class="prepHeading"><strong>参考素材 · ${refs.length}</strong><div class="sp"></div>${button("pick('" + id + "')", "添加", "plus")}</div>
 <div class="prepRefs">${
   refs
     .map(
       (ref, i) => `<div class="prepRef">
 <button class="prepThumb" title="定位原节点" onclick="jump(get('${ref.id}'))">${ref.url ? (ref.kind === "视频" ? `<video src="${esc(ref.url)}" muted preload="metadata"></video>` : ref.kind === "图片" ? `<img src="${esc(ref.url)}">` : icon("music")) : icon("type")}</button>
 <div><div class="prepHeading"><b>${String(i + 1).padStart(2, "0")}　${ref.kind}</b><div class="sp"></div>${ref.kind === "图片" ? `<label title="拆分时也将本图连入各个新视频节点"><input type="checkbox" ${n.carry?.[ref.id] ? "checked" : ""} onchange="carryRef('${id}','${ref.id}',this.checked)">随镜头</label>` : ""}<button title="断开参考" onclick="unrefStory('${id}','${ref.id}')">${icon("x")}</button></div>
 <input maxlength="500" value="${esc(ref.note)}" placeholder="${ref.kind === "音频" ? "仅备注，如轻快钢琴" : "用途，如只参考发型"}" oninput="(get('${id}').notes??={})['${ref.id}']=this.value;save()"></div></div>`,
     )
     .join("") ||
   `<button class="refEmpty" onclick="pick('${id}')">${icon("image-plus")}拖入素材或点击添加<small>也可以从节点圆点连入</small></button>`
 }</div>
 <small>图片看全图，视频取 3 帧，音频只读备注。勾选「随镜头」可将图片接入新分镜。</small>
 </section>`;
}
function prepWorkspace(n, b, area) {
  const tab = n.prepTab || (parseShots(n.md).length ? "md" : "script"),
    id = n.id;
  const tips = {
    script: "剧本会显示在这里，可以直接改写。",
    md: "每镜另起一行，正文也可写在标题下方。\n镜头 1：列车进站\n镜头 2：车门打开",
    inventory: "AI 将按编号整理已有素材及可用细节。",
    missing: "缺少的角色、场景、道具和建议生成提示词。",
    questions: "点击追问，AI 会结合参考素材向你提问。",
  };
  return `<div class="port in"></div><div class="port out" style="pointer-events:none"></div><div class="prepGrid">
 <div><strong>创作方向</strong>${area("idea", "描述故事、风格与时长…", 3)}${referencePanel(n)}</div>
 <div class="prepManuscript"><div class="prepTabs">${Object.entries(prepTabs)
   .map(
     ([k, t]) =>
       `<button data-tab="${k}" aria-pressed="${tab === k}" onclick="tabPrep('${id}','${k}')">${t}${n[k] ? " ·" : ""}</button>`,
   )
   .join("")}</div>
 ${Object.keys(prepTabs)
   .map(
     (k) =>
       `<div data-prep="${k}" ${k === tab ? "" : "hidden"}><textarea aria-label="${prepTabs[k]}" placeholder="${tips[k]}" oninput="get('${id}').${k}=this.value;save()">${esc(n[k])}</textarea></div>`,
   )
   .join("")}
 ${area("feedback", "回答问题，或输入修改意见…", 2)}
 <div class="workBtns">${b("ask", "追问", "messages-square")}${b("draft", "写剧本", "pen-line")}${b("inventory", "盘点素材", "list-checks")}${b("revise", "按意见修改", "pencil")}</div>
 </div></div>
 <div class="prepFlow workBtns">${b("board", "生成分镜", "film")}${b("split", "拆为镜头", "split")}<div class="sp"></div>
 ${n.versions?.length ? `<select aria-label="草稿版本" onchange="version('${id}',this.value)"><option value="">草稿 · ${n.versions.length} 版</option>${n.versions.map((v, i) => `<option value="${i}">${i + 1} · ${esc(v.slice(0, 24))}</option>`).join("")}</select>` : ""}
 <label class="loadMD">读入 MD<input hidden type="file" accept=".md,.txt" onchange="loadMD('${id}',this)"></label>${b("download", "保存 MD", "download")}</div>`;
}
function prepBrief(n) {
  return [
    ["创意", n.idea],
    ["剧本", n.script],
    ["已有素材", n.inventory],
    ["需补充", n.missing],
    ["问答", n.questions],
    ["分镜稿", n.md],
    ["最新要求", n.feedback],
  ]
    .filter((a) => a[1])
    .map(([k, v]) => k + "\n" + v)
    .join("\n\n");
}
function prepExport(n) {
  return Object.entries(prepTabs)
    .filter(([k]) => n[k])
    .map(([k, v]) => "# " + v + "\n\n" + n[k])
    .join("\n\n");
}
function setPrepResult(n, k, t) {
  n.versions = [
    ...new Set([...(n.versions || []), n[k], t].filter(Boolean)),
  ].slice(-8);
  n[k] = t;
  n.prepTab = k;
  n.feedback = "";
}
const prepInstruction =
  "只返回合法 JSON 对象，不要围栏。字段 script 是中文完整短片剧本，inventory 是逐项核对参考编号、可用细节与限制的中文清单，missing 是待生成素材清单（角色、道具、场景等，含用途、优先级和建议英文生成提示词），没有缺口就写无需补充。字段均用字符串，不要混在一起。";
function decodePrep(n, t, only) {
  let a;
  try {
    a = jsonAnswer(t);
  } catch {}
  const field = (v, level = 0) => {
    if (level > 6 || v == null) return "";
    if (typeof v === "string") return v;
    if (Array.isArray(v))
      return v.map((x, i) => i + 1 + " · " + field(x, level + 1)).join("\n\n");
    const names = {
      item: "素材",
      asset: "素材",
      ref_id: "参考",
      priority: "优先级",
      usage: "用途",
      purpose: "用途",
      available_details: "已有细节",
      available_detail: "已有细节",
      restrictions: "限制",
      limit: "限制",
      prompt: "提示词",
      en_prompt: "提示词",
      description: "描述",
      scene: "场景",
      action: "动作",
      dialogue: "对白",
      id: "序号",
    };
    return typeof v === "object"
      ? Object.entries(v)
          .map(
            ([k, x]) =>
              (Object.hasOwn(names, k) ? names[k] : k) +
              "　" +
              field(x, level + 1),
          )
          .join("\n")
      : String(v);
  };
  if (a && typeof a === "object") {
    if (Array.isArray(a.inventory) && !a.inventory.length)
      a.inventory = "当前没有已识别的参考素材。";
    if (Array.isArray(a.missing) && !a.missing.length)
      a.missing = "当前无需补充素材。";
  }
  if (
    !a ||
    (!only && !field(a.script)) ||
    !field(a.inventory) ||
    !field(a.missing)
  ) {
    n.rawReply = t;
    throw Error("模型未按分类返回，已保留原回复，点击「查看原回复」查看");
  }
  n.inventory = field(a.inventory);
  n.missing = field(a.missing);
  delete n.rawReply;
  if (!only) setPrepResult(n, "script", field(a.script));
  else n.prepTab = "missing";
}
function prepRequest(n) {
  const refs = referenceList(n),
    pictures = refs.filter((r) => r.kind !== "文本");
  if (pictures.some((r) => !r.path))
    throw Error("有参考节点未就绪，请先添加素材或断开连接");
  const count = pictures.reduce(
    (v, x) => v + (x.kind === "视频" ? 3 : x.kind === "图片" ? 1 : 0),
    0,
  );
  if (count > 12 || pictures.length > 12)
    throw Error("每次最多 12 份素材、12 张画面，每个视频占 3 张");
  return {
    refs: pictures.map((r) => ({
      path: r.path,
      note:
        "画布参考 " + (refs.indexOf(r) + 1) + " · " + (r.note || "综合参考"),
    })),
    extra: refs
      .map((r, i) =>
        r.kind === "文本"
          ? "参考 " + (i + 1) + " 文本 · " + r.note + "\n" + (r.text || "")
          : "",
      )
      .filter(Boolean)
      .join("\n"),
    count,
  };
}

function workCard(n) {
  const id = n.id,
    b = (fn, t, i = "chevron-right") => button(`work('${id}','${fn}')`, t, i),
    area = (k, h, rows) =>
      `<textarea rows="${rows}" placeholder="${h}" oninput="get('${id}').${k}=this.value;save()">${esc(n[k])}</textarea>`,
    check = (k, t, def = false) =>
      `<label><input type="checkbox" ${(n[k] ?? def) ? "checked" : ""} onchange="get('${id}').${k}=this.checked;save()"> ${t}</label>`;
  let body = "";
  if (n.k === "story") {
    const shots = childrenOf(n);
    body =
      prepWorkspace(n, b, area) +
      `<details class="skillInfo"><summary>导演技能 · 剧本拆解　已启用</summary><pre>${esc(Object.values(storySkill).join("\n\n"))}</pre></details>` +
      `${n.rawReply ? "<details><summary>查看原回复</summary><pre>" + esc(n.rawReply) + "</pre></details>" : ""}
 <details ${shots.length || n.batch ? "open" : ""}><summary>托管与审核 · ${shots.length} 镜</summary>
 <div class="workBtns">${check("scriptGate", "剧本确认", true)}${check("shotGate", "逐镜确认", true)}${check("reviewAI", "AI 抽帧审片")}${check("hd", "SeedVR2 超分")}${check("cutGate", "导出前确认", true)}</div>
 ${shots.map((a, i) => `<div class="shotRow"><input type="checkbox" ${a.skip ? "" : "checked"} ${n.batch && !n.batch.selecting ? "disabled" : ""} onchange="shotSkip('${id}','${a.id}',!this.checked)">${button("jump(get('" + a.video + "'))", a.shot, "focus")}${button("prioritize('" + id + "'," + i + ")", "前移", "arrow-up")}${button("work('" + id + "','single','" + a.id + "')", "单镜", "play")}</div>`).join("")}
 </details><div class="workBtns">${b("auto", "启动托管", "play")}${n.batch ? b("continue", "批准并继续", "check") + b("end", "结束托管", "square") : ""}${b("scene", "搭建场景", "box")}</div>`;
  } else if (n.k === "scene") {
    body =
      area("idea", "场景描述，例如一条街道两侧是高低不同的楼房", 3) +
      `<canvas width="400" height="232"></canvas><input aria-label="旋转视角" type="range" min="0" max="360" value="${n.angle ?? 35}" oninput="get('${id}').angle=+this.value;paintScene(get('${id}'));save()"><div class="workBtns">${b("layout", "AI 布景", "box")}${b("blend", "保存 .blend", "download")}</div>`;
  } else {
    const clips = clipList(n);
    body = `<div class="port in"></div>${media(n.url) || "<small>将已生成的视频连入左侧端口</small>"}<div class="timeline">${clips.map((c, i) => `<button style="flex:${Math.max(0.5, (c.end || 5) - c.start)}" onclick="previewClip('${id}',${i})">${i + 1}</button>`).join("")}</div><div class="clipList">${clips.map((c, i) => `<div class="shotRow"><button title="预览" onclick="previewClip('${id}',${i})">▶ ${i + 1}</button>${["start", "end"].map((k) => `<input type="number" min="0" step=".1" placeholder="片尾" title="${k === "start" ? "入点" : "出点"}（秒）" value="${c[k] ?? ""}" onchange="trimClip('${id}',${i},'${k}',this.value)">`).join("")}${button("moveClip('" + id + "'," + i + ")", "", "arrow-up")}${button("removeClip('" + id + "'," + i + ")", "", "x")}</div>`).join("")}</div><small>入点 / 出点（秒） · 留空至片尾</small>${area("feedback", "例如将第 2 镜提前，去掉前 0.5 秒", 2)}<div class="workBtns">${b("suggest", "AI 调整", "sparkles")}${b("render", "导出 MP4", "download")}</div>${n.path ? "<small>上次导出 · " + esc(n.path) + "</small>" : ""}`;
  }
  return `<article id="${id}" class="workNode ${n.k} ${selected === id ? "focus" : ""}" style="left:${n.x}px;top:${n.y}px"><div class="title">${icon(glyph[n.k])}${names[n.k]}<div class="sp"></div><button onclick="nodeActions(event,'${id}')">${icon("ellipsis")}</button></div>${body}<p class="workNote">${esc(n.note)}</p>${(n.batch?.audit || n.auditLog)?.length ? `<details><summary>审片记录</summary><pre>${esc((n.batch?.audit || n.auditLog).join("\n"))}</pre></details>` : ""}</article>`;
}
function shotRecord(n, id) {
  return get(id) || n.targets?.find((t) => t.id === id);
}
function childrenOf(n) {
  return (n.shots || [])
    .map((id) => shotRecord(n, id))
    .filter((s) => s && get(s.video));
}
function shotSkip(id, sid, val) {
  shotRecord(get(id), sid).skip = val;
  save();
}
function prioritize(id, i) {
  const n = get(id);
  if (n.batch && !n.batch.selecting)
    return toast("队列已锁定，请结束托管后调整");
  const a = childrenOf(n).map((x) => x.id);
  if (i) {
    snapshot();
    a.splice(i - 1, 0, ...a.splice(i, 1));
    n.shots = a;
    draw();
  }
}
function version(id, i) {
  if (i === "") return;
  snapshot();
  const n = get(id);
  const key = parseShots(n.versions[i], false).length ? "md" : "script";
  n[key] = n.versions[i];
  n.prepTab = key;
  draw();
}
async function loadMD(id, e) {
  const n = get(id),
    file = e.files[0];
  if (!file || file.size > 150000) return toast("请选择小于 150 KB 的文本");
  const t = await file.text();
  if (get(id) === n) {
    snapshot();
    const sections = t.split(/^# (剧本|已有素材|待生成素材|分镜|问答)\s*$/gm);
    if (sections.length > 1) {
      for (let j = 1; j < sections.length; j += 2) {
        const k = Object.keys(prepTabs).find(
          (k) => prepTabs[k] === sections[j],
        );
        n[k] = sections[j + 1].trim();
      }
      n.prepTab = n.md ? "md" : "script";
    } else {
      n.md = t;
      n.prepTab = "md";
    }
    draw();
  }
}
function shotNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  const [a, b] = value.split("十");
  return b === undefined
    ? digits.indexOf(a)
    : (a ? digits.indexOf(a) : 1) * 10 + digits.indexOf(b);
}
function parseShots(source = "", numbered = true) {
  const md = (source || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const headings =
    /^[ \t]*(?:#{1,6}[ \t]*)?(?:[-*][ \t]+)?(?:\*\*)?[【\[]?[ \t]*(?:(?:镜头|分镜|shot)[ \t]*#?[ \t]*(\d+|[一二三四五六七八九十]{1,3})|第[ \t]*(\d+|[一二三四五六七八九十]{1,3})[ \t]*镜头?)[ \t]*[】\]]?(?:\*\*)?[ \t]*(?:[:：、.．\-—][ \t]*)?(?:\*\*)?[ \t]*/gim;
  let parts = [...md.matchAll(headings)];
  if (!parts.length && numbered) {
    parts = [...md.matchAll(/^[ \t]*(\d+)(?:[、)）]|[.．](?!\d))[ \t]*/gm)];
    if (parts[0]?.index || parts.some((m, i) => Number(m[1]) !== i + 1))
      return [];
  }
  return parts.map((m, i) => ({
    number: shotNumber(m[1] || m[2]),
    text: md.slice(m.index + m[0].length, parts[i + 1]?.index).trim(),
    prefix: i === 0 && md.slice(0, m.index).trim(),
  }));
}
function shotSource(n) {
  if (n.md?.trim()) return n.md;
  return [n.script, n.idea].find((t) => parseShots(t, false).length);
}
function splitShots(n) {
  const source = shotSource(n);
  const shots = parseShots(source);
  if (!shots.length)
    throw Error(
      "未识别到分镜，请每镜另起一行，例如「镜头 1：列车进站」，或点击「生成分镜」",
    );
  if (shots.length > 32)
    throw Error("一次最多拆 32 镜，当前有 " + shots.length + " 镜，请分批拆分");
  const empty = shots.find((s) => !s.text);
  if (empty)
    throw Error(
      "镜头 " + empty.number + " 缺少内容，请在编号后或下一行写画面描述",
    );
  snapshot();
  n.splitText = source;
  n.shots = [];
  const existing = B.nodes.slice();
  const pairs = shots.map(({ number, text }) => {
    const s = node("text", 0, 0, [n.id]),
      v = node("video", 0, 0, [
        s.id,
        ...n.links.filter((i) => n.carry?.[i] && isPic(get(i))),
      ]);
    s.text = text;
    s.shot = "镜头 " + number;
    s.owner = n.id;
    s.video = v.id;
    v.owner = n.id;
    n.shots.push(s.id);
    B.nodes.push(s, v);
    return [s, v];
  });
  draw();
  // Measure rendered cards so wrapped controls and zoom-independent dimensions count.
  const x = n.x + el(n).offsetWidth + 110;
  const vx = x + Math.max(...pairs.map(([s]) => el(s).offsetWidth)) + 100;
  const right = vx + Math.max(...pairs.map(([, v]) => el(v).offsetWidth));
  const occupied = existing
    .filter((m) => m.x + el(m).offsetWidth + 40 > x && m.x < right + 40)
    .sort((a, b) => a.y - b.y);
  let y = n.y;
  for (const [s, v] of pairs) {
    const h = Math.max(el(s).offsetHeight, el(v).offsetHeight);
    for (const m of occupied) {
      if (m.y >= y + h + 40) break;
      y = Math.max(y, m.y + el(m).offsetHeight + 40);
    }
    s.x = x;
    v.x = vx;
    s.y = y + (h - el(s).offsetHeight) / 2;
    v.y = y + (h - el(v).offsetHeight) / 2;
    for (const m of [s, v]) {
      el(m).style.left = m.x + "px";
      el(m).style.top = m.y + "px";
    }
    y += h + 64;
  }
  lines();
  save();
}
function clipList(n) {
  return n.links.map((id) => ({ id, start: 0, ...n.trims?.[id] }));
}
function trimClip(id, i, k, v) {
  snapshot();
  let n = get(id),
    a = n.links[i];
  n.trims ??= {};
  n.trims[a] ??= {};
  n.trims[a][k] = v === "" ? null : +v;
  draw();
}
function moveClip(id, i) {
  if (!i) return;
  snapshot();
  const n = get(id);
  n.links.splice(i - 1, 0, ...n.links.splice(i, 1));
  draw();
}
function removeClip(id, i) {
  snapshot();
  get(id).links.splice(i, 1);
  draw();
}
function previewClip(id, i) {
  const n = get(id),
    c = clipList(n)[i],
    u = get(c.id).url;
  if (!u) return toast("上游还没有视频");
  let v = el(n).querySelector("video");
  if (!v) {
    el(n)
      .querySelector(".timeline")
      .insertAdjacentHTML("beforebegin", media(u));
    v = el(n).querySelector("video");
  }
  if (!v) return toast("只支持视频");
  v.src = u;
  v.currentTime = c.start || 0;
  v.ontimeupdate = () => {
    if (c.end && v.currentTime >= c.end) v.pause();
  };
  v.play();
  lines();
}
const baseBoxes = [
  [0, 0, -0.1, 10, 8, 0.2],
  [-3, 1, 1.5, 2, 3, 3],
  [3, 1, 2, 2, 3, 4],
];
function paintScene(n) {
  const ctx = el(n).querySelector("canvas").getContext("2d"),
    a = ((n.angle ?? 35) * Math.PI) / 180,
    s = Math.sin(a),
    c = Math.cos(a);
  ctx.clearRect(0, 0, 400, 232);
  const proj = ([x, y, z]) => [
    200 + 22 * (x * c - y * s),
    151 + 10 * (x * s + y * c) - 20 * z,
  ];
  const faces = [];
  for (const [x, y, z, w, d, h] of n.boxes || baseBoxes) {
    const pts = Array.from({ length: 8 }, (_, i) => [
      x + (i & 1 ? 0.5 : -0.5) * w,
      y + (i & 2 ? 0.5 : -0.5) * d,
      z + (i & 4 ? 0.5 : -0.5) * h,
    ]);
    for (const [i, f] of [
      [0, 1, 3, 2],
      [0, 1, 5, 4],
      [2, 3, 7, 6],
      [0, 2, 6, 4],
      [1, 3, 7, 5],
      [4, 5, 7, 6],
    ].entries()) {
      let p = f.map((j) => pts[j]);
      faces.push({
        p: p.map(proj),
        i,
        depth: p.reduce((sum, [x, y, z]) => sum + x * s + y * c + z * 0.5, 0),
      });
    }
  }
  faces
    .sort((a, b) => a.depth - b.depth)
    .forEach(({ p, i }) => {
      ctx.beginPath();
      p.forEach((t) => ctx.lineTo(...t));
      ctx.closePath();
      ctx.fillStyle = ["#555", "#888", "#888", "#aaa", "#aaa", "#ddd"][i];
      ctx.fill();
      ctx.strokeStyle = "#666";
      ctx.stroke();
    });
}

let workLock = null;
function jsonAnswer(t) {
  return JSON.parse(t.replace(/^```(?:json)?\s*|\s*```$/gi, "").trim());
}
const storyboardFormat =
  "输出 Markdown。每个镜头必须单独一行标题 ## 镜头 1，按数字递增。标题下一段只写可直接提交给视频生成器的英文提示词，包含主体、环境、动作、镜头和光线。各镜保持连续性。不加代码围栏或尾注。最多 8 镜。";
async function askDirector(instruction, text, path, story, split = false) {
  const request = story ? prepRequest(story) : null;
  if (request?.extra) text += "\n" + request.extra;
  if (request?.refs.length)
    instruction +=
      "\n编号优先以备注中的「画布参考」为准。所有描述都以用户的实际画面为准。";
  let send = prod;
  if (request?.refs.length) {
    const features = await prod("capabilities").catch(() => null);
    if (!features?.story_refs) {
      const alt = (path, d) => api("http://127.0.0.1:17893/" + path, d);
      if (!(await alt("capabilities").catch(() => null))?.story_refs)
        throw Error(
          "导演服务仍在运行旧版本，重启电脑后打开 Canvas 即可读取参考。未发送素材。",
        );
      send = alt;
    }
  }
  const cfg = await callTool("config"),
    cloud = !isLocal(cfg.base);
  if (!cfg.base || !cfg.model || (cfg.base === deepSeekBase && !cfg.hasKey))
    throw Error(
      "请先在「全局设置 → 提示词模型」选择 DeepSeek 或其他模型，保存并测试",
    );
  if (
    (cloud || split) &&
    !confirm(
      (split
        ? "还没有分镜，将由 AI 生成分镜并拆成节点，不启动视频生成。\n"
        : "") +
        "向 " +
        cfg.base +
        " 的 " +
        cfg.model +
        " 发送本次创作文本和工作手册" +
        (story ? "、导演技能" : "") +
        (path
          ? "及三张视频抽帧"
          : request?.refs.length
            ? "、参考备注及 " + request.count + " 张参考画面（含视频抽帧）"
            : "") +
        (cloud ? "？可能产生费用。" : "？"),
    )
  )
    throw Error("已取消模型调用");
  const answer = await send("ai", {
    refs: request?.refs,
    ...cfg,
    instruction,
    text,
    path,
    consent: cloud,
  });
  return answer.text;
}
function note(n, t) {
  n.note = t;
  monitorBatch();
  const p = B.nodes.includes(n) && el(n)?.querySelector(".workNote");
  if (p) p.textContent = t;
  save();
  lines();
}
function remember(n, t) {
  const md = t
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const shots = parseShots(md);
  if (
    !shots.length ||
    shots.length > 8 ||
    shots.some(
      (s, i) =>
        s.prefix ||
        s.number !== i + 1 ||
        !s.text ||
        /^\s*(?:#|```)/m.test(s.text),
    )
  ) {
    n.rawReply = t;
    throw Error(
      "分镜需从 1 连续编号，每镜有正文，最多 8 镜。原稿未改动，可查看原回复。",
    );
  }
  delete n.rawReply;
  setPrepResult(n, "md", md);
}
async function work(id, action, arg) {
  const n = get(id);
  if (action === "end") {
    if (workLock?.n === n) workLock.stop = true;
    n.auditLog = n.batch?.audit;
    delete n.batch;
    note(n, "已结束托管。已提交的任务可在生成节点单独停止。");
    draw();
    return;
  }
  if (workLock) return toast("已有创作任务，请等待或结束托管");
  const lock = (workLock = { n, board: B });
  const check = () => {
    if (lock.stop || B !== lock.board || get(id) !== n)
      throw Error("托管已中止，未继续提交");
  };
  const ai = async (instruction, text, path, stage) => {
    note(n, "正在等待模型…");
    const t = await askDirector(
      stage ? storyInstruction(stage, instruction) : instruction,
      text,
      path,
      stage ? n : null,
      action === "split",
    );
    check();
    return t;
  };
  try {
    const brief = () => prepBrief(n);
    const plan = (stage, instruction) => ai(instruction, brief(), null, stage);
    if (n.batch && !["continue", "end", "download"].includes(action))
      throw Error("请先结束现有托管，再修改计划");
    if (["ask", "draft", "inventory", "revise", "board"].includes(action)) {
      if (!brief() && !n.links.length) throw Error("先写创意或接入参考");
      const reviseBoard = action === "revise" && n.prepTab === "md" && n.md;
      const prompts = {
        ask: "结合参考素材和现有问答，仅提出最多三个尚未明确的中文问题。",
        draft: "结合创意写剧本，核对仍缺少的素材。" + prepInstruction,
        inventory:
          "核对素材，不要改写现有剧本，script 可留空。" + prepInstruction,
        revise: reviseBoard
          ? "按最新意见修改分镜。" + storyboardFormat
          : "按最新意见修改剧本，同步检查所需素材。" + prepInstruction,
        board: storyboardFormat,
      };
      const t = await plan(reviseBoard ? "board" : action, prompts[action]);
      if (action === "ask") {
        n.questions = [n.questions, n.feedback, t].filter(Boolean).join("\n");
        n.feedback = "";
        n.prepTab = "questions";
      } else if (action === "board" || reviseBoard) remember(n, t);
      else decodePrep(n, t, action === "inventory");
      note(
        n,
        action === "board" || reviseBoard
          ? "已保存分镜，剧本仍保留。"
          : action === "ask"
            ? "在意见框回答后，可继续追问或写剧本。"
            : "已分类整理，请核对已有素材与待生成清单。",
      );
      draw();
      return;
    }
    if (action === "download") {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([prepExport(n)], { type: "text/markdown" }),
      );
      a.download = "分镜-" + id + ".md";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return;
    }
    if (action === "scene") {
      newWork("scene");
      B.nodes.at(-1).idea = brief();
      draw();
      return;
    }
    if (action === "layout") {
      const boxes = jsonAnswer(
        await ai(
          "将场景抽象为最多20个长方体，中心在原点附近，范围正负5米。仅输出 JSON 二维数组 [[x,y,z,宽,深,高],...]，尺寸为正数，z向上。",
          n.idea || "街道",
        ),
      );
      if (
        !Array.isArray(boxes) ||
        !boxes.length ||
        boxes.length > 50 ||
        !boxes.every(
          (x) =>
            Array.isArray(x) &&
            x.length === 6 &&
            x.every(Number.isFinite) &&
            x.slice(3).every((v) => v > 0),
        )
      )
        throw Error("模型没有返回有效场景");
      n.boxes = boxes;
      note(n, "草模已更新，拖动滑块旋转查看");
      draw();
      return;
    }
    if (action === "blend") {
      note(n, "Blender 正在创建场景…");
      const r = await prod("scene", { boxes: n.boxes || baseBoxes });
      check();
      note(n, "已保存 " + r.file);
      return;
    }
    if (action === "split") {
      if (!shotSource(n)) {
        if (!n.script?.trim() && !n.idea?.trim() && !n.links.length)
          throw Error("先写剧本或创意，或在「分镜」页输入「镜头 1：画面描述」");
        remember(n, await plan("board", storyboardFormat));
      }
      splitShots(n);
      const first = get(n.shots[0]);
      selectNodes([n.id]);
      fitNodes([n, first, get(first.video)]);
      note(
        n,
        "已创建 " + n.shots.length + " 个新镜头，旧节点保留。勾选后可托管。",
      );
      return;
    }
    if (action === "suggest") {
      const list = clipList(n).map((c, i) => ({
        index: i + 1,
        start: c.start,
        end: c.end || null,
        description: get(c.id).last?.prompt || get(c.id).shot || "",
      }));
      const edits = jsonAnswer(
        await ai(
          '根据剪辑指令重排和裁切。只返回 JSON 数组 [{"index":1,"start":0,"end":null}]，索引从1开始，单位秒，end 为 null 表示片尾。不得重复。',
          JSON.stringify(list) + "\n" + n.feedback,
        ),
      );
      if (
        !Array.isArray(edits) ||
        !edits.length ||
        new Set(edits.map((e) => e.index)).size !== edits.length ||
        edits.some(
          (e) =>
            !Number.isInteger(e.index) ||
            !list[e.index - 1] ||
            !Number.isFinite(e.start) ||
            e.start < 0 ||
            (e.end !== null && (!Number.isFinite(e.end) || e.end <= e.start)),
        )
      )
        throw Error("无效剪辑方案，已保留原时间线");
      snapshot();
      n.links = edits.map((e) => n.links[e.index - 1]);
      n.trims = Object.fromEntries(
        edits.map(({ start, end }, i) => [n.links[i], { start, end }]),
      );
      note(n, "已按建议更新，可预览或 Ctrl+Z 撤销");
      draw();
      return;
    }
    if (action === "render") {
      const host = B.nodes.find((x) => x.batch?.cut === id);
      if (host) throw Error("请使用托管栏的批准导出，避免重复合成");
      await renderCut(n, check);
      return;
    }
    if (action === "single") {
      const s = shotRecord(n, arg),
        v = get(s.video);
      if (!v) return toast("生成节点已删除");
      jump(v);
      await run(v.id);
      return;
    }
    if (action === "auto") {
      if (
        db.boards.some((b) => b.nodes.some((a) => a.batch || a.job || a.busy))
      )
        throw Error("请先结束其他批次或等待当前任务完成");
      if (!brief() && !childrenOf(n).length && !n.links.length)
        throw Error("请先写创意或导入分镜");
      const selectedShots = childrenOf(n).filter((s) => !s.skip);
      if (n.shots?.length && !selectedShots.length)
        throw Error("请勾选至少一个镜头");
      if (
        !confirm(
          "启动本次托管？" +
            (selectedShots.length
              ? "将依次重新生成 " + selectedShots.length + " 镜"
              : "将根据创意生成最多 8 镜") +
            (n.hd ? "，并进行超分" : "") +
            "。请保持此画布打开，模型调用和生成可能消耗较长时间。",
        )
      )
        return;
      if (
        n.shots?.length &&
        shotSource(n) &&
        n.splitText !== shotSource(n) &&
        !confirm(
          "分镜文稿已有改动，本次仍以画布上的镜头节点为准。继续吗？如需使用新稿请先重新拆分。",
        )
      )
        return;
      n.batch = {
        phase: selectedShots.length
          ? "video"
          : n.md || n.script
            ? "board"
            : "script",
        queue: selectedShots.map((s) => s.id),
        index: 0,
        done: [],
        audit: [],
        hd: n.hd,
        review: n.reviewAI,
        shotGate: n.shotGate ?? true,
        cutGate: n.cutGate ?? true,
      };
      draw();
    }
    const job = n.batch;
    if (!job) throw Error("尚未启动托管");
    if (
      action === "continue" &&
      db.boards.some((b) => b.nodes.some((a) => a.busy || a.job))
    )
      throw Error("请等待当前任务完成再继续");
    const pause = (t) => {
      job.wait = t;
      note(n, t);
      draw();
      if (job.phase === "next" || job.phase === "hd") jump(get(job.output));
      else if (job.phase !== "export") jump(n);
    };
    const stage = async (v) => {
      if (v?.job && v.managed) {
        while (v.job) {
          await new Promise((r) => setTimeout(r, 850));
          check();
        }
        if (!v.completed || !v.path) throw Error(v.msg || "未获得视频");
        return;
      }
      if (!v || v.job || v.busy) throw Error("节点不可用，请检查任务");
      v.completed = false;
      v.managed = true;
      try {
        await run(v.id);
        check();
        if (!v.job && !v.completed) throw Error(v.msg || "任务未提交");
        while (v.job) {
          await new Promise((r) => setTimeout(r, 850));
          check();
          if (get(v.id) !== v) throw Error("生成节点已变化");
        }
        if (!v.completed || !v.path) throw Error(v.msg || "未获得视频");
      } finally {
        if (!v.job) delete v.managed;
      }
    };
    if (job.selecting) {
      const ids = childrenOf(n)
        .filter((s) => !s.skip)
        .map((s) => s.id);
      if (!ids.length) throw Error("请选择镜头");
      job.queue = ids;
      delete job.selecting;
    }
    delete job.wait;
    while (n.batch === job) {
      check();
      if (job.phase === "script") {
        decodePrep(n, await plan("draft", prepInstruction), false);
        job.phase = "board";
        draw();
        if (n.scriptGate ?? true)
          return pause("请审阅剧本，可直接编辑，批准后生成分镜");
      } else if (job.phase === "board") {
        if (!shotSource(n)) remember(n, await plan("board", storyboardFormat));
        if (parseShots(shotSource(n)).length > 8)
          throw Error("自动拆分超过 8 镜，请改为手动拆分后勾选");
        splitShots(n);
        job.queue = [...n.shots];
        job.phase = "video";
        if (n.scriptGate ?? true) {
          job.selecting = true;
          return pause("分镜已拆好。检查、勾选并调整顺序后批准。");
        }
      } else if (job.phase === "edit") {
        const cut = node(
          "cut",
          Math.max(...B.nodes.map((a) => a.x)) + 560,
          n.y,
          [...job.done],
        );
        B.nodes.push(cut);
        job.cut = cut.id;
        job.phase = "export";
        draw();
        if (job.cutGate) {
          jump(cut);
          return pause(
            "剪辑台已就绪，可修改顺序和入出点。返回创作节点批准导出。",
          );
        }
      } else if (job.phase === "export") {
        const cut = get(job.cut);
        if (!cut) throw Error("剪辑节点已删除");
        await renderCut(cut, check);
        n.auditLog = job.audit;
        delete n.batch;
        note(n, "成片已导出 · " + cut.path);
        draw();
        jump(cut);
        return;
      } else {
        const s = shotRecord(n, job.queue[job.index]),
          v = get(s?.video);
        if (!v || v.k !== "video" || !v.links.includes(s.source || s.id))
          throw Error("镜头或视频节点已更改，请重新选择");
        const label = s.shot + " · " + (job.index + 1) + "/" + job.queue.length;
        if (job.phase === "video") {
          job.output = v.id;
          note(n, label + " 正在生成");
          await stage(v);
          job.output = v.id;
          job.phase = "review";
        } else if (job.phase === "review" || job.phase === "reviewHD") {
          const target = get(job.output),
            beforeHD = job.phase === "review" && job.hd;
          let verdict = null;
          if (job.review) {
            try {
              const r = jsonAnswer(
                await ai(
                  '检查三张按时间排序的抽帧。返回 JSON {"status":"通过或返工或复用或待审","reason":"依据"}。不能确认则待审。',
                  v.last?.prompt || get(s.source || s.id)?.text || "检查画面",
                  target.path,
                ),
              );
              if (typeof r.reason !== "string" || !r.reason.trim())
                throw Error("缺少意见");
              verdict = r;
            } catch (e) {
              check();
              verdict = { status: "待审", reason: e.message };
            }
            target.audit = String(verdict.status) + " · " + verdict.reason;
            job.audit.push(label + " " + target.audit);
            target.msg = target.audit;
            status(target);
          }
          job.phase = beforeHD ? "hd" : "next";
          if (
            job.shotGate ||
            target.gate ||
            (verdict && verdict.status !== "通过")
          )
            return pause(
              label +
                " 请检查" +
                (target.k === "seedvr" ? "超分" : "视频") +
                "。" +
                (verdict ? target.audit : "") +
                " 可手动重做，批准后继续。",
            );
        } else if (job.phase === "hd") {
          let hd = B.nodes.find(
            (x) =>
              x.k === "seedvr" && x.links.length === 1 && x.links[0] === v.id,
          );
          if (!hd) {
            hd = node("seedvr", v.x + 490, v.y, [v.id]);
            B.nodes.push(hd);
            draw();
          }
          job.output = hd.id;
          note(n, label + " 正在超分");
          await stage(hd);
          job.output = hd.id;
          job.phase = "reviewHD";
        } else if (job.phase === "next") {
          const t = get(job.output);
          if (!t?.path || t.job || !t.completed) throw Error("请先完成该镜头");
          job.done.push(job.output);
          job.index++;
          job.phase = job.index === job.queue.length ? "edit" : "video";
        } else throw Error("请结束旧批次并重试");
      }
      save();
    }
  } catch (e) {
    if (get(id) === n && !lock.stop) {
      note(n, (action === "split" ? "未拆分 · " : "已暂停 · ") + e.message);
      draw();
    }
    toast(e.message);
  } finally {
    workLock = null;
    monitorBatch();
    lines();
  }
}
async function renderCut(n, check) {
  const clips = clipList(n).map((c) => ({ ...c, path: get(c.id)?.path }));
  if (!clips.length || clips.some((c) => !c.path))
    throw Error("请连接已完成的视频");
  note(n, "正在合成…");
  const result = await prod("render", { clips });
  check();
  Object.assign(n, result);
  note(n, "已导出 · 24 fps · MP4");
  draw();
}

$("#stats").onclick = hardware;
fontSize(localStorage.telaSize || 16);
background(localStorage.background || "dots");
// Restore older shot branches unless the user already fed them back as references.
for (let b of db.boards) {
  const byID = new Map(b.nodes.map((n) => [n.id, n]));
  for (let n of b.nodes) {
    if (
      n.k === "text" &&
      n.shot &&
      !n.links.length &&
      byID.get(n.owner)?.k === "story"
    ) {
      const seen = new Set();
      function reachesShot(id) {
        if (id === n.id) return true;
        if (seen.has(id)) return false;
        seen.add(id);
        return byID.get(id)?.links.some(reachesShot);
      }
      if (!reachesShot(n.owner)) n.links.push(n.owner);
    }
    delete n.busy;
    if (!n.job) delete n.managed;
    if (n.batch) n.note = "已暂停 · 页面重新加载，请检查当前任务后继续";
  }
}
const workObserver = new ResizeObserver((entries) => {
  for (const { target } of entries) if (target.isConnected) cardMinimum(target);
  if (!drag) requestAnimationFrame(lines);
});
const watchCards = new MutationObserver(() => {
  workObserver.disconnect();
  document
    .querySelectorAll("#cards article")
    .forEach((a) => workObserver.observe(a));
});
watchCards.observe($("#cards"), { childList: true });
draw();
if (!B.x) fit();
refresh();
stats();
follow();
repairPaths().catch(() => toast("目录服务未连接，请重新双击启动画布"));
