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
  },
  glyph = {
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
  gen = (n) => !["file", "text"].includes(n.k);
function save() {
  localStorage.telaBoards = JSON.stringify(db);
  $("#saved").textContent = "已自动保存";
}
function snapshot() {
  undoStack.push(JSON.stringify(B));
  if (undoStack.length > 40) undoStack.shift();
}
function undo() {
  if (!undoStack.length || B.nodes.some((n) => n.job || n.busy))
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
  panel.classList.remove("library", "editor", "expanded");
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
  });
  db.boards.push(b);
  change(db.boards.length - 1);
}
function change(i) {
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
      a && gen({ k }) ? [a.id] : [],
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
        options(Object.fromEntries(values.map((x) => [x, x])), v) +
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
  requestAnimationFrame(lines);
}
function card(n) {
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
          options(Object.fromEntries(Object.entries(names).slice(2)), k) +
          '</select><div class="row">' +
          (["image", "video", "mie"].includes(k)
            ? f("aspect", "画幅", ["16:9", "9:16", "1:1", "4:3", "3:4"]) +
              (k === "image"
                ? f("megapixels", "分辨率", ["4mp", "8mp", "16mp"])
                : f("mp", "像素 MP", [0.38, 0.5, 0.98, 1.5, 2]) +
                  (k === "mie"
                    ? f("frames", "帧数")
                    : f("seconds", "时长 / 秒")))
            : k === "seedvr"
              ? f("resolution", "短边像素") + f("batch_size", "每批帧数")
              : k === "hd"
                ? f("target_mp", "目标 MP") + f("denoise", "降噪强度")
                : "") +
          "</div>" +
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
    (k === "text"
      ? "width:" + (n.width || 342) + "px;height:" + (n.height || 222) + "px;"
      : "") +
    '"><div class="title">' +
    icon(glyph[k] || "box") +
    (g
      ? k === "video" && n.p.steps === 25 && n.p.checkpoint?.includes("ref2va")
        ? "Ref · 25 步"
        : "生成节点"
      : k === "file"
        ? fileTitle(n)
        : names[k]) +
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
    (k === "text"
      ? '<button class="grip" aria-label="调整提示词节点大小" title="拖动调整宽高，双击恢复" onpointerdown="resizePrompt(event)" ondblclick="resetPrompt(this)"><svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 13L13 3M9 13L13 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>'
      : "") +
    (g ? '<div class="port in"></div>' : "") +
    '<div class="port out"></div></article>'
  );
}
function resetPrompt(button) {
  const node = get(button.closest("article").id);
  snapshot();
  delete node.width;
  delete node.height;
  draw();
}
function resizePrompt(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const grip = e.currentTarget,
    card = grip.closest("article"),
    n = get(card.id);
  const width = card.offsetWidth,
    height = card.offsetHeight,
    z = B.z;
  selected = n.id;
  document
    .querySelectorAll("article")
    .forEach((a) => a.classList.toggle("focus", a === card));
  let moved = false;
  grip.setPointerCapture(e.pointerId);
  grip.onpointermove = (event) => {
    if (!moved) {
      snapshot();
      moved = true;
    }
    n.width = Math.max(
      300,
      Math.round(width + (event.clientX - e.clientX) / z),
    );
    n.height = Math.max(
      210,
      Math.round(height + (event.clientY - e.clientY) / z),
    );
    card.style.width = n.width + "px";
    card.style.height = n.height + "px";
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
  a.querySelector(".status").innerHTML =
    (n.job
      ? '<progress max="100" ' +
        (n.pct != null ? 'value="' + n.pct + '"' : "") +
        "></progress>"
      : "") + esc(n.msg || "");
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
  B.nodes.forEach(status);
  icons();
  transform();
  lines();
  save();
}
function transform() {
  $("#world").style.transform =
    "translate(" + B.x + "px," + B.y + "px) scale(" + B.z + ")";
  view.style.backgroundPosition = B.x + "px " + B.y + "px";
  view.style.backgroundSize = 22 * B.z + "px " + 22 * B.z + "px";
  $("#scale").textContent = Math.round(B.z * 100) + "%";
}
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
  function line(a, x, y) {
    let l = a.x + el(a).offsetWidth,
      t = a.y + el(a).offsetHeight / 2,
      d = Math.max(55, Math.abs(x - l) * 0.5);
    svg +=
      '<path d="M' +
      l +
      " " +
      t +
      " C" +
      (l + d) +
      " " +
      t +
      " " +
      (x - d) +
      " " +
      y +
      " " +
      x +
      " " +
      y +
      '" fill="none" stroke="#909090" stroke-width="2"/>';
  }
  for (let n of B.nodes)
    for (let id of n.links) line(get(id), n.x, n.y + el(n).offsetHeight / 2);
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
        '" fill="none" stroke="#8a8a8a" stroke-width="2"/>';
    } else line(temp.n, temp.x, temp.y);
  }
  $("#lines").innerHTML = svg;
}
function fit() {
  if (!B.nodes.length) return;
  let l = Math.min(...B.nodes.map((n) => n.x)),
    t = Math.min(...B.nodes.map((n) => n.y)),
    w = Math.max(...B.nodes.map((n) => n.x + el(n).offsetWidth)) - l,
    h = Math.max(...B.nodes.map((n) => n.y + el(n).offsetHeight)) - t;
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
function zoom(s, x = view.clientWidth / 2, y = view.clientHeight / 2) {
  let z = Math.min(2.4, Math.max(0.12, B.z * s));
  B.x = x - ((x - B.x) * z) / B.z;
  B.y = y - ((y - B.y) * z) / B.z;
  B.z = z;
  transform();
  save();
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
  if (e.target.closest("textarea,select")) return;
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
  if (e.target.closest("article")) return;
  e.preventDefault();
  nodeMenu(e);
}
view.ondblclick = blankMenu;
view.oncontextmenu = blankMenu;
let gestureId = null;
function stopGesture() {
  if (gestureId === null) return;
  if (drag?.moved) save();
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
  selected = n?.id;
  document
    .querySelectorAll("article")
    .forEach((c) => c.classList.toggle("focus", c === a));
  if (e.target.closest("button,input,select,textarea,video,audio")) return;
  if (e.target.closest(".port"))
    temp = { n, reverse: !!e.target.closest(".in") };
  else if (!a || e.target.closest(".title")) {
    drag = {
      n,
      x: e.clientX,
      y: e.clientY,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
    };
  }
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
window.onpointermove = (e) => {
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
  let { n, x, y } = drag,
    d = n ? B.z : 1,
    o = n || B;
  o.x += (e.clientX - x) / d;
  o.y += (e.clientY - y) / d;
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (n) {
    el(n).style.left = n.x + "px";
    el(n).style.top = n.y + "px";
    lines();
  } else transform();
};
window.onpointerup = (e) => {
  if (e.pointerId !== gestureId) return;
  if (temp) {
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const target = get(hit?.closest("article")?.id);
    if (!target && view.contains(hit)) nodeMenu(e, temp.n, temp.reverse);
    else if (target) {
      const [a, b] = temp.reverse ? [target, temp.n] : [temp.n, target];
      const has = (n) => n === b || n.links.some((x) => has(get(x)));
      if (gen(b) && !has(a) && (b.links.includes(a.id) || allowed(a, b.k))) {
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
  if (e.key === "Escape") {
    dismissChoices();
    stopGesture();
  }
  if (document.querySelector("dialog[open]")) return;
  if (e.target.matches("textarea,input,select")) return;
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
    : anchor && gen(anchor)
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
  if (k === "hd" && !p.attempt_id)
    return toast("需要先生成或从历史导入 Mie 预览");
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
        let q = await api("/t/api/preview-cmd", { task: k, params: p });
        if (q.has_errors || q.has_hard_errors)
          throw Error("预检未通过 " + JSON.stringify(q.conflicts));
      }
      let res = await api("/t/api/generate/" + k, p);
      job = res.tasks?.[0];
      if (!job) throw Error("未收到任务编号，请检查原版队列");
    }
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
  const stepText =
    steps && /step/i.test(t)
      ? "采样 " + steps[1] + " / " + steps[2]
      : t.replace(/[░▒▓█━]{2,}/g, "").trim();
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
    const automatic = children.filter((x) => x.auto);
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
        lines();
      }
      save();
    }
  setTimeout(follow, 1100);
}
const labels = {
  aspect: "画幅",
  mp: "像素 MP",
  megapixels: "分辨率",
  seconds: "时长（秒）",
  resolution: "短边像素",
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
function setTheme(mode) {
  localStorage.themeChoice = mode;
  document.documentElement.dataset.theme =
    mode === "system" ? (scheme.matches ? "dark" : "light") : mode;
}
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
 <div class="prefTabs"><button onclick="prefTab(0)">外观</button><button onclick="prefTab(1)">提示词模型</button><button onclick="prefTab(2)">Tela Studio</button></div>
 <section><label>明暗模式</label><select id="scheme" onchange="setTheme(this.value)">${options({ system: "跟随系统", light: "白天", dark: "黑夜" }, localStorage.themeChoice)}</select>
 <label>界面字号　<b id="fontNum">${localStorage.telaSize} px</b></label><input type="range" min="14" max="22" value="${localStorage.telaSize}" oninput="fontSize(this.value)">
 <label>工具栏位置</label><select onchange="dockToolbar(localStorage.telaDock=this.value)">${options({ top: "上方", bottom: "下方", left: "左侧", right: "右侧" }, toolbar.dataset.side)}</select>
 <label>画布背景</label><select onchange="background(this.value)">${options({ dots: "点阵", plain: "纯色" }, localStorage.background || "dots")}</select>
 <hr>${button("closePrefs();openLib()", "管理素材库", "folder-open")}${button("closePrefs();refBoard()", "新建 Ref 25 步 → SeedVR2", "workflow")}</section>
 <section hidden id="provider"></section>
 <section hidden>${button("closePrefs();studioPanel('settings')", "完整原生设置", "settings")}${button("closePrefs();studioPanel('models')", "模型下载与管理", "download")}${button("closePrefs();memoryPanel()", "释放内存与显存", "cpu")}${button("closePrefs();services()", "服务与同步", "server")}<p>设置和下载直接使用本机的 Tela Studio，保存后与画布共用。关闭窗口后会刷新模型列表。</p></section>`,
  );
  prefTab(0);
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
async function loadProvider() {
  const panel = $("#provider");
  panel.textContent = "读取中…";
  configNow = await callTool("config");
  const local = isLocal(configNow.base);
  panel.innerHTML = `<label>写词服务</label><select id="sourceType" onchange="sourceChanged()"><option value="local">本地模型</option><option value="cloud">云端 · OpenAI 兼容接口</option></select>
 <div id="localArea">${button("scanLocal()", "自动查找本地模型", "search")}<div id="modelResults"></div></div>
 <label>接口地址</label><input id="modelURL" autocomplete="off">
 <label>模型名称</label><input id="modelName">
 <div id="cloudArea"><label>API Key</label><input id="secret" type="password" autocomplete="new-password"><small>密钥由 Tela Studio 保存。更换接口会清除旧密钥，发送内容前会单独确认。</small></div>
 <div class="row modelActions"><button class="dark" onclick="saveProvider()">保存配置</button><button onclick="saveProvider(true)">保存并测试</button></div><small id="providerMsg"></small>`;
  $("#sourceType").value = local ? "local" : "cloud";
  sourceChanged();
  icons();
}
function sourceChanged() {
  const local = $("#sourceType").value === "local",
    same = local === isLocal(configNow.base);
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
  const base = $("#modelURL").value.trim(),
    local = $("#sourceType").value === "local",
    msg = $("#providerMsg");
  if (isLocal(base) !== local)
    return (msg.textContent = "接口地址与本地或云端选择不匹配");
  msg.textContent = "保存中…";
  try {
    configNow = await callTool("save", {
      base,
      model: $("#modelName").value,
      key: $("#secret").value,
      clear: local,
    });
    $("#secret").value = "";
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
    ? button(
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
    if (dest && gen(dest)) {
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
function control(n, k, d) {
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
        }[k]
    ] || [];
  let opts =
    d?.enum ||
    {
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
    (k === "upscaler" && list.length)
  ) {
    let defaults = {
      checkpoint: ["auto"],
      lora: ["auto", "none"],
      lora2: [""],
      extra_lora: ["none"],
      image_vae: ["auto", "off"],
      upscaler: ["off"],
    }[k] || [""];
    if (isM(n) && ["extra_lora", "lora"].includes(k)) defaults = ["none"];
    opts = [...defaults, ...list.map((x) => x.filename)];
  }
  let attrs = `data-key="${esc(k)}" onchange="setVal('${n.id}',this.dataset.key,this.value)"`;
  return `<div data-find="${esc(k + " " + (labels[k] || ""))}" class="${list.length || k.includes("prompt") ? "wide" : ""}"><label title="${esc(k)}">${esc(labels[k] || k)}</label>${opts ? `<select ${attrs}>${options(Object.fromEntries([...new Set([v, ...opts])].map((x) => [x, x])), v)}</select>` : `<input ${attrs} type="${["integer", "number"].includes(type) ? "number" : "text"}" step="any" list="list-${k}" value="${esc(typeof v === "object" ? JSON.stringify(v) : v)}"><datalist id="list-${k}">${list.map((x) => '<option value="' + esc(x.filename) + '">').join("")}</datalist>`}</div>`;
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
  let [t, m] = await Promise.all([
    api("/t/api/history?limit=30").catch(() => ({ items: [] })),
    api("/m/api/sessions").catch(() => []),
  ]);
  records = t.items
    .filter((a) => a.result_url)
    .map((a) => ({
      url: T + a.result_url,
      path: a.result?.path,
      text: a.prompt,
      label: a.title,
      time: a.created_at,
    }));
  for (let s of m.slice(0, 20)) {
    let r = await api("/m/api/sessions/" + s.id);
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
  records.sort((a, b) => b.time.localeCompare(a.time));
  show(
    "生成历史",
    records
      .map(
        (r, i) =>
          media(r.url) +
          "<p>" +
          esc(r.label) +
          '</p><div class="row">' +
          button(
            "reuse(" + i + ")",
            r.result ? "接高清重建" : "放入画布",
            "plus",
          ) +
          button("reuse(" + i + ",true)", "复用提示词", "type") +
          "</div>",
      )
      .join("") || "还没有生成结果",
  );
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
  window.mieProjects = (await api("/paths").catch(()=>({}))).projects;
  let spec = await api("/t/openapi.json").catch(() => null);
  if (spec)
    for (let [path, d] of Object.entries(spec.paths)) {
      if (!path.startsWith("/api/generate/")) continue;
      let key = path.split("/").pop(),
        ref = d.post?.requestBody?.content?.["application/json"]?.schema?.$ref;
      if (!ref) continue;
      names[key] ??= "Tela · " + key;
      schema[key] = spec.components.schemas[ref.split("/").pop()].properties;
    }
  studio = await api("/t/api/status").catch(() => ({}));
  health = await api("/m/api/health").catch(() => ({}));
  $("#health").innerHTML =
    '<span class="dot ' +
    (studio.version && health.ok ? "ok" : "") +
    '"></span>服务';
  if (!health.ok || !studio.version) setTimeout(refresh, 12000);
}
function services() {
  show(
    "本地服务",
    "<p>Tela Studio　" +
      esc(studio.version || "未连接") +
      "\nMie　" +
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
      : "CPU 温度未连接。双击项目内的「开启CPU温度.cmd」并同意系统授权。",
    "GPU ≥ 85°C 或 CPU ≥ 95°C 时标红提醒，阈值仅用于提示，不会自动停机。",
  ].join("\n\n");
  if ($("#device")) $("#device").textContent = latestDevice;
  setTimeout(stats, 2200);
}
$("#stats").onclick = hardware;
fontSize(localStorage.telaSize || 16);
background(localStorage.background || "dots");
for (let b of db.boards) for (let n of b.nodes) delete n.busy;
draw();
if (!B.x) fit();
refresh();
stats();
follow();
repairPaths().catch(() => toast("目录服务未连接，请重新双击启动画布"));
