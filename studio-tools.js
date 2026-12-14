function sizeCard(a, n) {
  if (n.width) a.style.width = n.width + "px";
  if (n.height) a.style.minHeight = n.height + "px";
}
// The title is an intrinsic single-line ruler. Measure the selected workflow
// and non-wrapping actions, then allow the other rows to wrap independently.
const widthProbe = document.createElement("canvas").getContext("2d");
function cardMinimum(a) {
  const style = getComputedStyle(a);
  const title = a.querySelector(".title"),
    head = getComputedStyle(title);
  widthProbe.font = head.font || head.fontSize + " " + head.fontFamily;
  let min = parseFloat(head.paddingLeft) + parseFloat(head.paddingRight);
  for (const child of title.childNodes) {
    if (child.nodeType === 3)
      min += widthProbe.measureText(child.textContent).width;
    else if (!child.matches(".sp"))
      min += child.offsetWidth || child.getBoundingClientRect().width / B.z;
  }
  min += parseFloat(head.columnGap) * (title.childNodes.length - 1) + 8;
  for (const item of a.querySelectorAll(
    ":scope > select, .workBtns button, .writeButtons button,.prepHeading button,.shotRow button, .workBtns label, .prepTabs button, :scope > .run",
  )) {
    if (!item.offsetHeight) continue;
    const css = getComputedStyle(item);
    widthProbe.font = css.font || css.fontSize + " " + css.fontFamily;
    const text = item.selectedOptions?.[0]?.textContent || item.textContent;
    const width =
      widthProbe.measureText(text.trim()).width +
      parseFloat(css.paddingLeft) +
      parseFloat(css.paddingRight) +
      (item.matches("select") || item.querySelector("svg,input") ? 36 : 6);
    min = Math.max(min, width);
  }
  const px =
    Math.ceil(
      min + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 4,
    ) + "px";
  if (a.style.getPropertyValue("--minimum") !== px)
    a.style.setProperty("--minimum", px);
}
let pressureTimer,
  refreshRequested = false;
function queuePressure(force = false) {
  clearTimeout(pressureTimer);
  refreshRequested ||= force;
  pressureTimer = setTimeout(() => {
    const fresh = refreshRequested;
    refreshRequested = false;
    checkAll(fresh);
  }, 480);
}
const checks = new WeakMap();
async function studioPreview(task, params) {
  const res = await fetch("/t/api/preview-cmd", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task, params }),
  });
  const q = await res.json();
  if (!res.ok || !q.vram_plan)
    throw Error(
      typeof q.detail === "string"
        ? q.detail
        : JSON.stringify(q.detail || q.error || "Studio 未返回预检结果"),
    );
  return q;
}
function studioReport(n, q) {
  const vp = q.vram_plan,
    issues = [...(q.conflicts || []), ...(q.model_conflicts || [])];
  const messages = [
    ...new Set(
      [...issues.map((a) => a.message), ...(q.readiness?.reasons || [])].filter(
        Boolean,
      ),
    ),
  ];
  const fixes = [];
  for (const c of issues) {
    if (!c.fix_patch) continue;
    const patch = {};
    for (let [key, v] of Object.entries(c.fix_patch)) {
      if (n.k === "upscale")
        key =
          {
            upscaler_scale: "scale",
            upscaler_quant: "quant",
            upscaler_tile: "tile",
          }[key] || key;
      if (!Object.hasOwn(schema[n.k] || {}, key)) {
        Object.keys(patch).forEach((k) => delete patch[k]);
        break;
      }
      if (JSON.stringify(v) !== JSON.stringify(n.p[key])) patch[key] = v;
    }
    if (Object.keys(patch).length)
      fixes.push({ patch, label: c.fix_label || "应用建议" });
  }
  const blocked =
    q.has_errors ||
    q.has_hard_errors ||
    q.readiness?.ready === false ||
    issues.some((a) => a.severity === "error");
  const warn =
    q.has_warnings ||
    ["err", "warn"].includes(vp.level) ||
    issues.some((a) => a.severity === "warn");
  return {
    level: blocked ? "error" : warn ? "warn" : "ok",
    budget: vp.vram_budget_gb > 0 ? "预算 " + vp.vram_budget_gb + " GB" : "",
    needsModels:
      q.readiness?.ready === false ||
      issues.some((c) => /ckpt_missing|model_missing/.test(c.id)),
    summary: vp.summary || "Studio 参数预检",
    messages,
    fixes,
  };
}
function localPressure(n) {
  const p = n.p,
    patch = {};
  if (n.k === "seedvr") {
    if (p.resolution > 1088) patch.resolution = 1088;
    if (p.batch_size > 5) patch.batch_size = 5;
    if (p.temporal_overlap >= (patch.batch_size || p.batch_size))
      patch.temporal_overlap = 0;
  } else if (n.k === "hd") {
    if (p.target_mp > 2) patch.target_mp = 2;
  } else {
    if (p.mp > 0.5) patch.mp = 0.5;
    if (p.frames > 107) patch.frames = 107;
  }
  const fields = {
    resolution: "短边",
    batch_size: "每批帧数",
    target_mp: "目标 MP",
    mp: "像素 MP",
    frames: "帧数",
    temporal_overlap: "重叠帧",
  };
  const label = Object.entries(patch)
    .map(([k, v]) => fields[k] + " " + v)
    .join(" · ");
  return {
    local: true,
    level: label ? "warn" : "ok",
    summary:
      "本地经验估算 · 参照画布默认档位，实际占用还与输入素材和可用显存有关。",
    messages: label ? ["当前设置可能增加显存压力，建议 " + label] : [],
    fixes: label ? [{ label, patch }] : [],
  };
}
function allowPressure(n, report) {
  if (report.level !== "warn") return true;
  return confirm(
    names[n.k] +
      " · 参数风险提示\n" +
      [report.summary, ...report.messages].join("\n") +
      "\n\n继续使用当前参数？取消后可在节点上应用建议。",
  );
}
function showPressure(n, r) {
  const box = el(n)?.querySelector(".pressure");
  if (!box) return;
  const key = JSON.stringify(input(n));
  const title =
    r.level === "error"
      ? "预检未通过"
      : r.level === "warn"
        ? "参数风险"
        : r.local
          ? "默认档位内"
          : r.budget || "参数预检";
  box.dataset.level = r.level;
  box.innerHTML =
    `<details ${r.level === "ok" ? "" : "open"}><summary>${r.local ? "本地估算" : "Studio"} · ${title}</summary><div>${esc(r.summary)}</div>${r.messages.map((m) => "<p>" + esc(m) + "</p>").join("")}</details>` +
    r.fixes
      .map(
        (f) =>
          `<button title="${esc(JSON.stringify(f.patch))}">一键设置 · ${esc(f.label)}</button>`,
      )
      .join("");
  if (r.needsModels)
    box.insertAdjacentHTML(
      "beforeend",
      '<button onclick="preferences();prefTab(2)">查看模型检测</button>',
    );
  box.querySelectorAll("button:not([onclick])").forEach(
    (b, i) =>
      (b.onclick = () => {
        if (n.busy || n.job || workLock) return toast("请等待当前任务结束");
        if (key !== JSON.stringify(input(n)))
          return toast("参数已变化，正在重新检测");
        snapshot();
        Object.assign(n.p, r.fixes[i].patch);
        draw();
        if (!panel.hidden && panel.dataset.node === n.id) details(n.id);
        toast("已应用建议，正在复检 · 可撤销");
      }),
  );
}
async function checkAll(force) {
  for (const n of B.nodes.filter(gen)) {
    if (get(n.id) !== n || !el(n) || n.job || n.busy) continue;
    const p = input(n),
      key = JSON.stringify(p),
      old = checks.get(n);
    if (!force && old?.key === key && !old.failed) {
      if (old.result && !el(n).querySelector(".pressure").hasChildNodes())
        showPressure(n, old.result);
      continue;
    }
    const record = { key };
    checks.set(n, record);
    const box = el(n).querySelector(".pressure");
    box.textContent = "检测参数中…";
    try {
      if (isM(n) || n.k === "seedvr") record.result = localPressure(n);
      else {
        if (["video", "image"].includes(n.k) && !p.prompt) p.prompt = "preview";
        record.result = studioReport(n, await studioPreview(n.k, p));
      }
    } catch (e) {
      record.failed = true;
      record.result = {
        level: "error",
        summary: "暂无法预检 · " + e.message,
        messages: [],
        fixes: [],
      };
    }
    if (
      checks.get(n) === record &&
      get(n.id) === n &&
      key === JSON.stringify(input(n))
    )
      showPressure(n, record.result);
  }
}
async function detectModels() {
  const box = $("#modelCheck");
  box.innerHTML = "<p>正在读取本机 Studio 模型目录…</p>";
  try {
    const data = await api("/t/api/status"),
      m = data.models;
    if (!box.isConnected) return;
    studio = data;
    const readiness = {
      image: "图片",
      video: "视频",
      swap: "角色替换",
      upscale: "原生超分",
      latent_upscaler: "潜空间放大",
      controlnet: "ControlNet",
      seedvr2_3b: "SeedVR2 3B",
      seedvr2_7b: "SeedVR2 7B",
    };
    const categories = {
      dit: "底座",
      loras: "LoRA",
      text_encoders: "文本编码器",
      image_vaes: "图像 VAE",
      upscalers: "超分",
      upscaler_vaes: "超分 VAE",
      latent_upscalers: "潜空间放大",
      controlnets: "ControlNet",
      refmods: "RefMod",
      dials: "Dial",
      dwd_adapters: "DWD",
    };
    const files = Object.entries(categories).flatMap(([k, t]) =>
      (m["available_" + k] || []).map((f) => [t, f]),
    );
    const missing = m.catalog.filter((f) => !f.installed);
    const rows = (items) =>
      items
        .map(
          ([t, f]) =>
            `<div class="modelRow"><b>${esc(t)}</b><span title="${esc(f.abs_path || f.desc)}">${esc(f.filename || f.name || f)}${f.reason ? " · " + esc(f.reason) : ""}</span><small>${f.size_gb ? esc(f.size_gb) + " GB" : ""}</small></div>`,
        )
        .join("");
    box.innerHTML = `<div class="row"><strong>模型检测 · ${esc(data.version)}</strong><button onclick="detectModels()">重新检测</button></div>
 <div class="readiness">${Object.entries(readiness)
   .map(
     ([k, v]) =>
       `<span class="${m["ready_for_" + k] ? "available" : ""}">${v} · ${m["ready_for_" + k] ? "就绪" : "缺件"}</span>`,
   )
   .join("")}</div>
 <small>检测目录</small><div>${(m.search_roots || [m.models_dir]).map((x) => esc(x.path || x)).join("<br>")}</div>
 <input type="search" aria-label="筛选模型" placeholder="筛选模型名称或类别">
 <div class="modelList"><details open><summary>已识别 · ${files.length}</summary>${rows(files)}</details>
 <details ${m.incompatible_dit.length ? "open" : ""}><summary>不兼容 · ${m.incompatible_dit.length}</summary>${rows(m.incompatible_dit.map((f) => ["底座", f]))}</details>
 <details><summary>目录中未安装 · ${missing.length}（含可选模型）</summary>${rows(missing.map((f) => [f.name, f]))}</details></div>`;
    box.querySelector("input").oninput = (e) => {
      const query = e.target.value.trim().toLowerCase();
      for (const row of box.querySelectorAll(".modelRow"))
        row.hidden = !row.textContent.toLowerCase().includes(query);
      for (const group of box.querySelectorAll("details"))
        group.open = query
          ? !!group.querySelector(".modelRow:not([hidden])")
          : group === box.querySelector("details");
    };
    mountDownloads(box, data);
    queuePressure(true);
  } catch (e) {
    box.innerHTML = `<p>无法检测 · ${esc(e.message)}</p><button onclick="prefTab(3)">检查环境与安装</button><button onclick="detectModels()">重试</button>`;
  }
}
