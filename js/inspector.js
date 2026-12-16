// Node inspector: unified parameter schema, grouping, formatting, layout adaptation, and editor panel controller.

import { DEFAULT_VIDEO_SIZE_KEYS, fileTitle, isGen, isMie, isSpecial } from "./board-graph.js";
import { workflowValues } from "./workflows.js";
import {
  currentTakeIndex,
  resolveTake,
  setTake,
  takeCount,
  takeList,
  takeSettings,
  takeVerdict,
} from "./takes.js";

export const GROUP_NAMES = ["基础", "模型", "生成", "媒体", "音频", "性能", "输出", "其他"];

export const IMAGE_RESOLUTIONS = ["4mp", "8mp", "16mp"];

export const PARAM_LABELS = {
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

// Version metadata is visible in exported boards. Keep only reusable model
// controls, never prompts, source media, session payloads, paths or credentials.
export const REUSABLE_CONTROLS = new Set((
  "aspect mp megapixels size width height seconds frames steps sampler cfg shift seed denoise " +
  "checkpoint text_encoder image_vae controlnet dwd_adapter video_submode audio_mode " +
  "lora lora_strength lora2 lora2_strength extra_lora extra_lora_strength " +
  "latent_upscaler latent_upscaler_mode latent_upscaler_scale latent_upscaler_size " +
  "latent_upscaler_s1 latent_upscaler_s2 latent_upscaler_denoise latent_upscaler_split_sigma " +
  "upscaler upscaler_scale upscaler_quant upscaler_tile target_mp first_frame_mode no_upscale " +
  "attention_mode vram_budget gpu_limit resolution max_resolution batch_size temporal_overlap " +
  "color_correction input_noise_scale latent_noise_scale"
).split(" "));

// Return the index into GROUP_NAMES for a parameter key. Order matters: the
// first matching bucket wins, so specific prefixes are handled before the
// broad "output" fallback.
export function groupOf(key) {
  const k = String(key);
  if (k === "size") return 0;
  if (k.startsWith("latent_upscaler")) return 2;
  if (/^(aspect|mp|megapixels|seconds|frames|video_submode|first_frame_mode)$/.test(k)) return 0;
  if (/lora|checkpoint|encoder|adapter|image_vae|upscaler|controlnet/.test(k)) return 1;
  if (/sampl|steps|seed|cfg|shift|denoise|noise|knots|prompt_neg/.test(k)) return 2;
  if (/audio/.test(k)) return 4;
  if (/ref|frame|mask|canvas|shot|role|guide|media/.test(k)) return 3;
  if (/gpu|quant|spark|cache|cuda|vram|attention|window/.test(k)) return 5;
  if (/out|upscal|crf|pix_fmt|batch|resolution|temporal|color|target_mp/.test(k)) return 6;
  return 7;
}

// Build non-empty groups from [key, definition] pairs. Every input pair is
// placed in exactly one group, so tabbing never drops a required parameter.
export function buildGroups(data) {
  return GROUP_NAMES.map((label, index) => ({
    label,
    index,
    items: data.filter(([key]) => groupOf(key) === index),
  })).filter((group) => group.items.length);
}

// Human-readable display for take parameter comparisons.
export function formatParamValue(key, v) {
  if (v === undefined) return "未记录";
  if (v === "") return "空值";
  if (key === "seed" && v === -1) return "随机";
  if (typeof v === "boolean") return v ? "是" : "否";
  if (Array.isArray(v)) {
    return v.map((x) => x.file + " × " + x.strength + " · " + x.mode).join("、") || "无";
  }
  return String(v);
}

// Use the same formatted pixel value as the editable field, without its size explanation.
export function quickValue(key, formatted) {
  if (formatted == null || formatted === "") return "默认";
  if (key === "seconds") return formatted + " 秒";
  if (key === "mp" || key === "megapixels") return String(formatted).split("（")[0];
  return String(formatted);
}

// Keep the active node clear of the inspector without changing its world position or zoom.
export function inspectorPan(rect, left, right) {
  if (right <= left) return 0;
  // Oversized cards still need their right-hand controls within reach.
  const visibleWidth = Math.min(rect.width, right - left);
  return Math.max(left + visibleWidth - rect.right, Math.min(0, right - rect.right));
}

// If a small, fully visible graph would just miss the available width, keep
// its inputs in view. Never zoom out a large graph or reframe a zoomed-in detail.
export function overviewScale(start, end, left, right, viewport) {
  if (start < 0 || end > viewport || end <= start || right <= left) return 1;
  const ratio = (right - left) / (end - start);
  return ratio >= 0.9 && ratio < 1 ? ratio : 1;
}

// Only the visible pair mounts media, regardless of the length of the take stack.
export function takeWindow(count, current) {
  const start = Math.max(0, Math.min(count - 2, current - 1));
  return Array.from({ length: Math.min(2, count) }, (_, i) => start + i);
}

export function takeTray(node, list, current, { esc, icon }, first = current - 1) {
  if (!list.length) return "";
  const indexes = takeWindow(list.length, first + 1);
  const page = (delta, label, arrow, disabled) =>
    '<button data-action="page-takes" data-idx="' + (indexes[0] + delta) +
    '" aria-label="' + label + '"' + (disabled ? " disabled" : "") + ">" + icon(arrow) + "</button>";
  const pages = list.length <= 2 ? "" :
    page(-1, "上一版", "chevron-left", indexes[0] === 0) +
    page(1, "下一版", "chevron-right", indexes[1] === list.length - 1);
  const previews = indexes.map(i => {
    const url = list[i].url;
    const title = "第 " + (i + 1) + " 版";
    const media = !url ? icon("file-question") : /\.(mp4|webm|mov|mkv|avi)/i.test(url)
      ? '<video muted playsinline preload="metadata" src="' + esc(url) + '"></video>'
      : '<img alt="" src="' + esc(url) + '">';
    return '<button data-action="select-take" data-idx="' + i + '" aria-label="' + title +
      '" aria-pressed="' + (i === current) + '">' + media + "<span>" +
      String(i + 1).padStart(2, "0") + "</span></button>";
  });
  return '<div class="trayTitle"><strong>生成版本</strong><span>' + (current + 1) + " / " + list.length +
    "</span>" + pages + '</div><div class="trayPreviews">' + previews.join("") +
    '</div><button data-action="compare-takes" data-node="' + esc(node.id) + '">' +
    icon("layers") + (list.length > 1 ? "比较版本" : "查看版本参数") + "</button>";
}

export function extraLoraPanelHtml(n, { availableLoras = [], esc, optionsHtml, actionBtn }) {
  const files = ["", ...availableLoras.map((a) => a.filename)];
  return `<div class="wide multiLora" data-find="extra_loras 附加 LoRA"><label>附加 LoRA</label>${(n.p.extra_loras || [])
    .map(
      (a, i) =>
        `<select data-change="edit-lora" data-node="${n.id}" data-idx="${i}" data-prop="file">${optionsHtml(Object.fromEntries([...new Set([...files, a.file])].map((f) => [f, f || "选择模型"])), a.file)}</select><div class="row"><input aria-label="强度" type="number" step=".05" min="0" max="2" value="${esc(a.strength)}" data-change="edit-lora" data-node="${n.id}" data-idx="${i}" data-prop="strength"><select data-change="edit-lora" data-node="${n.id}" data-idx="${i}" data-prop="mode">${optionsHtml({ auto: "自动", branch: "分支", fold: "合并", ref: "参考" }, a.mode)}</select>${actionBtn("edit-lora-remove", "移除", "x", { node: n.id, idx: i })}</div>`,
    )
    .join("")}${actionBtn("edit-lora-add", "添加 LoRA", "plus", { node: n.id })}</div>`;
}

export function controlHtml(n, k, d, ctx) {
  const { studio, esc, optionsHtml, actionBtn, pixelOption, pixelNote } = ctx;
  if (k === "extra_loras") {
    return extraLoraPanelHtml(n, {
      availableLoras: studio.models?.available_loras || [],
      esc,
      optionsHtml,
      actionBtn,
    });
  }
  const v = n.p[k] ?? d?.default ?? "";
  const type = d?.type || d?.anyOf?.[0]?.type || typeof v;
  const listKey = {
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
  }[k];
  const list = (listKey && studio.models?.["available_" + listKey]) || [];
  let opts =
    d?.enum ||
    {
      latent_upscaler_mode: ["split", "refine", "upscale_only"],
      megapixels: n.k === "image" ? IMAGE_RESOLUTIONS : null,
      mp:
        n.k === "video"
          ? [
              ...(Object.keys(studio.video_size_map || {}).length
                ? Object.keys(studio.video_size_map)
                : DEFAULT_VIDEO_SIZE_KEYS),
              "custom",
            ]
          : null,
      video_submode: workflowValues("video_submode"),
      audio_mode: ["generate", "forced", "custom_file", "none"],
      first_frame_mode: ["none", "ref", "first"],
      aspect: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      color_correction: ["lab", "none", "wavelet", "wavelet_adaptive", "hsv", "adain"],
    }[k];
  if (type === "boolean") opts = ["true", "false"];
  if (
    ["checkpoint", "lora", "lora2", "extra_lora", "text_encoder", "image_vae", "dwd_adapter"].includes(k) ||
    (["upscaler", "latent_upscaler", "controlnet"].includes(k) && list.length)
  ) {
    let defaults =
      {
        checkpoint: ["auto"],
        lora: ["auto", "none"],
        lora2: [""],
        extra_lora: ["none"],
        image_vae: ["auto", "off"],
        upscaler: ["off"],
        latent_upscaler: ["off"],
        controlnet: ["off"],
      }[k] || [""];
    if (isMie(n) && ["extra_lora", "lora"].includes(k)) defaults = ["none"];
    opts = [...defaults, ...list.map((x) => x.filename)];
  }
  const attrs = `aria-label="${esc(PARAM_LABELS[k] || k)}" data-key="${esc(k)}" data-change="set-val" data-node="${n.id}" data-field-key="${esc(k)}"`;
  return `<div data-find="${esc(k + " " + (PARAM_LABELS[k] || ""))}" class="${list.length || k.includes("prompt") ? "wide" : ""}"><label title="${esc(k)}">${esc(PARAM_LABELS[k] || k)}</label>${
    opts
      ? `<select ${attrs}>${["mp", "megapixels"].includes(k) ? "<button><selectedcontent></selectedcontent></button>" : ""}${[...new Set([v, ...opts])].map((x) => `<option value="${esc(x)}" ${x == v ? "selected" : ""}>${pixelOption(n, k, x)}</option>`).join("")}</select>`
      : `<input ${attrs} type="${["integer", "number"].includes(type) ? "number" : "text"}" step="any" list="list-${k}" value="${esc(typeof v === "object" ? JSON.stringify(v) : v)}"><datalist id="list-${k}">${list.map((x) => `<option value="${esc(x.filename)}">`).join("")}</datalist>`
  }${pixelNote(n, k)}</div>`;
}

export function editUIHtml(n, ctx) {
  const { schema, icon } = ctx;
  const data = Object.entries(schema[n.k] || n.p).filter(
    ([k]) => !["batch_count", "prompt", "ref_items", "ref_images"].includes(k),
  );
  const groups = buildGroups(data);
  return `<div class="parambar"><input id="paramSearch" type="search" aria-label="查找参数" placeholder="查找参数 · 中文或英文" data-input="filter-fields"><button title="在画布展开参数组" data-action="expand-params">${icon("panels-top-left")}全部参数</button></div>
    <div class="tabs" role="group" aria-label="参数分类">${groups.map((g, i) => `<button data-action="select-group" data-idx="${i}">${g.label}</button>`).join("")}</div>
    <p id="noFields" role="status" hidden>没有匹配的参数，请换个关键词。</p>
    <div id="fields">${groups.map((g) => `<section><h3>${g.label}</h3><div class="params">${g.items.map(([k, d]) => controlHtml(n, k, d, ctx)).join("")}</div></section>`).join("")}</div>`;
}

export function createInspectorController(ports) {
  const {
    panel,
    view,
    vault,
    toolbar,
    names,
    getNode,
    getBoard,
    getNodes,
    el,
    store,
    statusStore,
    isDirectorBusy,
    api,
    getAdapter,
    prepareMedia,
    esc,
    icon,
    icons,
    actionBtn,
    optionsHtml,
    pixelOption,
    pixelNote,
    originalLink,
    show,
    toast,
    snapshot,
    draw,
    lines,
    transform,
    selectNodes,
    onClosePanel,
    getHistoryOpener,
    focusEl,
  } = ports;

  let inspectorView;

  panel?.addEventListener?.(
    "error",
    (event) => {
      const media = event.target;
      if (!(media instanceof Element) || !media.matches(".takeTray :is(img,video)")) return;
      media.replaceWith("无法预览");
    },
    true,
  );

  function editorOpen(id = panel.dataset.node) {
    return !panel.hidden && panel.classList.contains("editor") && panel.dataset.node === id;
  }

  function resetView() {
    inspectorView = undefined;
  }

  function canvasLane() {
    const gap = parseFloat(getComputedStyle(document.body).getPropertyValue("--space-5"));
    const tool = document.querySelector("nav") || toolbar;
    const toolRect = tool?.getBoundingClientRect();
    const vertical = toolRect && toolRect.height > toolRect.width;
    const left =
      Math.max(
        vault.hidden ? 0 : vault.getBoundingClientRect().right,
        vertical && tool.getAttribute("data-side") === "left" ? toolRect.right : 0,
      ) + gap;
    const right =
      Math.min(
        panel.hidden ? innerWidth : panel.getBoundingClientRect().left,
        vertical && tool.getAttribute("data-side") === "right" ? toolRect.left : innerWidth,
      ) - gap;
    return right > left ? { left, right } : { left: gap, right: innerWidth - gap };
  }

  function revealNode(n) {
    const card = el(n);
    if (!card || innerWidth <= 600) return;
    const { left, right } = canvasLane();
    const dx = inspectorPan(card.getBoundingClientRect(), left, right);
    if (!dx) return;

    const board = getBoard();
    const { x, y, z } = board;
    const rects = board.nodes.map((item) => el(item).getBoundingClientRect());
    const start = Math.min(...rects.map((r) => r.left));
    const end = Math.max(...rects.map((r) => r.right));
    const ratio = overviewScale(start, end, left, right, innerWidth);
    if (ratio < 1 && z * ratio >= 0.12) {
      board.x = left + (x - start) * ratio;
      board.y = y * ratio + (view.clientHeight * (1 - ratio)) / 2;
      board.z = z * ratio;
    } else {
      board.x += dx;
    }
    inspectorView = { board, x, y, z, shownX: board.x, shownY: board.y, shownZ: board.z };
    transform();
    lines();
  }

  function restoreInspectorView() {
    const saved = inspectorView;
    inspectorView = undefined;
    const board = getBoard();
    if (
      !saved ||
      saved.board !== board ||
      board.x !== saved.shownX ||
      board.y !== saved.shownY ||
      board.z !== saved.shownZ
    ) {
      return;
    }
    Object.assign(board, { x: saved.x, y: saved.y, z: saved.z });
    transform();
    lines();
  }

  function selectGroup(i) {
    const inp = panel.querySelector(".parambar input");
    if (inp instanceof HTMLInputElement) inp.value = "";
    const noFields = panel.querySelector("#noFields");
    if (noFields instanceof HTMLElement) noFields.hidden = true;
    panel.querySelectorAll(".tabs button").forEach((x, j) => {
      x.classList.toggle("active", i === j);
      x.setAttribute("aria-pressed", String(i === j));
    });
    panel.querySelectorAll("#fields section").forEach((x, j) => {
      if (!(x instanceof HTMLElement)) return;
      x.hidden = !panel.classList.contains("expanded") && i !== j;
      x.querySelectorAll("[data-find]").forEach((f) => {
        if (f instanceof HTMLElement) f.hidden = false;
      });
    });
    const fields = panel.querySelector("#fields");
    if (fields) fields.scrollTop = 0;
  }

  function filterFields(v) {
    const query = v.trim().toLowerCase();
    if (!query) return selectGroup(0);
    panel.querySelectorAll(".tabs button").forEach((x) => {
      x.classList.remove("active");
      x.setAttribute("aria-pressed", "false");
    });
    panel.querySelectorAll("#fields section").forEach((s) => {
      s.querySelectorAll("[data-find]").forEach((f) => {
        if (f instanceof HTMLElement) {
          f.hidden = !(f.dataset.find || "").toLowerCase().includes(query);
        }
      });
      if (s instanceof HTMLElement) s.hidden = !s.querySelector("[data-find]:not([hidden])");
    });
    const noFields = panel.querySelector("#noFields");
    if (noFields instanceof HTMLElement) {
      noFields.hidden = !!panel.querySelector("#fields section:not([hidden])");
    }
    const fields = panel.querySelector("#fields");
    if (fields) fields.scrollTop = 0;
  }

  function expandParams() {
    const on = panel.classList.toggle("expanded");
    panel.querySelector(".pathway")?.remove();
    if (on) {
      const n = getNode(panel.dataset.node);
      const blocks = (arr, empty = "") =>
        arr.length
          ? arr
              .map((o) =>
                o.id === n.id
                  ? `<b>${esc(names[o.k])}</b>`
                  : `<button data-action="details-pathway" data-node="${o.id}" data-expand="${isGen(o) ? "1" : ""}">${esc(o.k === "file" ? fileTitle(o) : names[o.k])}</button>`,
              )
              .join("")
          : esc(empty);
      panel.querySelector(".parambar")?.insertAdjacentHTML(
        "afterend",
        `<div class="pathway"><div>${blocks(n.links.map((id) => getNode(id)).filter(Boolean), "输入")}</div>${icon("arrow-right")}${blocks([n])}${icon("arrow-right")}<div>${blocks(getNodes().filter((o) => o.links.includes(n.id)), "生成结果")}</div></div>`,
      );
    }
    const btn = panel.querySelector(".parambar button");
    if (btn instanceof HTMLButtonElement) {
      btn.title = on ? "收回侧栏" : "在画布展开参数组";
      btn.innerHTML = `${icon(on ? "panel-right" : "panels-top-left")}${on ? "收回侧栏" : "全部参数"}`;
    }
    const search = panel.querySelector("#paramSearch");
    const query = search instanceof HTMLInputElement ? search.value : "";
    if (query) filterFields(query);
    else selectGroup(0);
    panel.scrollTop = 0;
    if (!on) revealNode(getNode(panel.dataset.node));
    icons();
  }

  function editLora(id, i, field, value) {
    const n = getNode(id);
    if (!n) return;
    n.p.extra_loras ??= [];
    const a = n.p.extra_loras;
    if (field === "add") a.push({ file: "", strength: 1, mode: "auto" });
    else if (field === "remove") a.splice(i, 1);
    else a[i][field] = field === "strength" ? Math.min(2, Math.max(0, Number(value))) : value;
    store.notify("edit-lora");
    if (["add", "remove"].includes(field)) {
      const box = panel.querySelector(".multiLora");
      if (box) {
        box.outerHTML = extraLoraPanelHtml(n, {
          availableLoras: statusStore.studio.models?.available_loras || [],
          esc,
          optionsHtml,
          actionBtn,
        });
        icons();
      }
    }
  }

  function refreshTakeTray(n, first = currentTakeIndex(n) - 1) {
    const tray = panel.querySelector(".takeTray");
    if (!tray) return;
    const actions = panel.querySelector(".nodeTools .actions");
    const original = actions?.querySelector("a");
    if (!n.url) original?.remove();
    else if (original) original.setAttribute("href", n.url);
    else actions?.insertAdjacentHTML("afterbegin", originalLink(n));
    const fb = panel.querySelector(".takeFeedback");
    if (fb) fb.textContent = "";
    tray.innerHTML = takeTray(n, takeList(n), currentTakeIndex(n), { esc, icon }, first);
    icons();
  }

  function takeBlocked(n) {
    return (
      getNode(n.id) !== n ||
      getNodes().some((x) => x.busy || x.job || x.submissionId || x.batch) ||
      Boolean(isDirectorBusy?.())
    );
  }

  function applyVersion(n, index, reuse, fromPanel, first = undefined) {
    const feedback = (message) => {
      const status = fromPanel && editorOpen(n.id) && panel.querySelector(".takeFeedback");
      if (!status) return toast(message);
      status.textContent = message;
      status.scrollIntoView({ block: "nearest" });
    };
    if (takeBlocked(n)) return feedback("任务进行中，结束后可切换版本或复用参数");
    if (index < 0 || index >= takeCount(n) || !Number.isInteger(index)) return;
    if (!reuse && currentTakeIndex(n) === index) return;
    snapshot();
    if (reuse) Object.assign(n.p, takeSettings(resolveTake(n, index)));
    else {
      setTake(n, index);
      n.audit = takeVerdict(n, index);
      if (!n.failed && !n.cancelled) n.msg = n.audit || "当前版本 · " + (index + 1);
    }
    store.notify(reuse ? "reuse-take" : "select-take");
    draw();
    if (editorOpen(n.id)) {
      if (reuse) details(n.id);
      else refreshTakeTray(n, first);
    }
    const root = fromPanel && editorOpen(n.id) ? panel : el(n);
    const selector =
      first === undefined
        ? '[data-action="compare-takes"]'
        : '[data-action="select-take"][aria-pressed="true"]';
    const opener = root?.querySelector(selector);
    if (opener instanceof HTMLButtonElement) opener.focus({ preventScroll: !fromPanel });
    feedback((reuse ? "已复用第 " : "已切换到第 ") + (index + 1) + " 版" + (reuse ? "参数" : "") + " · 可撤销");
  }

  function closePanel() {
    onClosePanel?.();
    panel.hidden = true;
    if (panel.querySelector(".serviceCheck")) focusEl?.("#health")?.focus({ preventScroll: true });
    if (panel.classList.contains("boards")) focusEl?.("#boards")?.focus({ preventScroll: true });
    if (panel.classList.contains("historyView")) getHistoryOpener?.()?.focus({ preventScroll: true });
    if (panel.classList.contains("editor")) {
      restoreInspectorView();
      panel.querySelector(".takeTray")?.replaceChildren();
      const node = getNode(panel.dataset.node);
      const opener = el(node)?.querySelector('[data-action="details"]');
      if (opener instanceof HTMLButtonElement) opener.focus({ preventScroll: true });
    }
  }

  function details(id) {
    const n = getNode(id);
    if (!n) return;
    if (!editorOpen()) inspectorView = undefined;
    const k = n.k;
    show(
      isGen(n) ? "生成属性" : `${names[k]} · 细节`,
      (isGen(n)
        ? `<label class="workflow">工作流<select data-change="switch-kind" data-node="${id}">${optionsHtml(
            Object.fromEntries(Object.entries(names).slice(2).filter(([kind]) => !isSpecial(kind))),
            k,
          )}</select></label>`
        : "") +
        (isGen(n)
          ? editUIHtml(n, {
              schema: statusStore.schema,
              studio: statusStore.studio,
              esc,
              icon,
              optionsHtml,
              actionBtn,
              pixelOption,
              pixelNote,
            }) +
            '<section class="takeTray" aria-label="生成版本"></section>' +
            '<small class="takeFeedback" role="status"></small>' +
            '<details class="nodeTools"><summary>节点操作</summary>'
          : "") +
        '<div class="actions">' +
        (isGen(n) ? "" : originalLink(n)) +
        (k === "file" ? actionBtn("pick", "更换素材", "upload", { node: id }) : "") +
        (isGen(n)
          ? actionBtn("inspect", "查看当前请求与工作流", "braces", { node: id }) +
            `<details><summary>输入连接 · ${n.links.length}</summary>${n.links
              .map((x) => actionBtn("unlink", names[getNode(x)?.k] || x, "unlink", { node: id, ref: x }))
              .join("")}</details>` +
            (n.last ? `<details><summary>上次提交参数</summary><pre>${esc(JSON.stringify(n.last, null, 2))}</pre></details>` : "")
          : "") +
        (isGen(n) ? actionBtn("toggle-gate", "切换托管审核点", "user", { node: id }) : "") +
        actionBtn("remove", "删除节点", "trash-2", { node: id }) +
        "</div>" +
        (isGen(n) ? "</details>" : ""),
    );
    if (isGen(n)) {
      panel.dataset.node = id;
      panel.classList.add("editor");
      panel.querySelector(".title .sp")?.after(panel.querySelector(".workflow"));
      selectGroup(0);
      refreshTakeTray(n);
    }
  }

  function openDetails(id, expanded = false) {
    const n = getNode(id);
    if (!n) return;
    details(id);
    if (isGen(n)) {
      selectNodes([id]);
      if (expanded) expandParams();
      else revealNode(n);
    }
    const close = panel.querySelector('[data-action="close-panel"]');
    if (close instanceof HTMLButtonElement) close.focus({ preventScroll: true });
  }

  function syncSelection(n) {
    if (!editorOpen()) return;
    if (!n || !isGen(n)) {
      // Don't return focus to the previous card while the user is selecting or typing.
      inspectorView = undefined;
      panel.hidden = true;
      panel.querySelector(".takeTray")?.replaceChildren();
      delete panel.dataset.node;
    } else if (panel.dataset.node !== n.id) {
      details(n.id);
    }
  }

  async function inspectNode(id) {
    const n = getNode(id);
    const adapter = getAdapter(n.k);
    const payload = adapter.buildInput(n, getNode);
    const button = panel.querySelector('[data-action="inspect"]');
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;
    const signature = JSON.stringify(payload);
    const current = () => button.isConnected && editorOpen(id) && getNode(id) === n;
    button.disabled = true;
    let res;
    try {
      res = await adapter.inspect(n, payload, { api, statusStore, prepareMedia });
    } catch (error) {
      if (current()) toast("暂时无法查看工作流，请检查服务后重试 · " + error.message);
      return;
    } finally {
      button.disabled = false;
    }
    if (!current()) return;
    if (JSON.stringify(adapter.buildInput(n, getNode)) !== signature) {
      return toast("参数已改变，请重新查看工作流");
    }
    show(
      "工作流详情",
      actionBtn("details", "返回参数", "arrow-left", { node: id }) +
        `<label>当前输入</label><pre>${esc(JSON.stringify(payload, null, 2))}</pre>` +
        `<label>${esc(res.title)}</label><pre>${esc(JSON.stringify(res.data, null, 2))}</pre>`,
    );
  }

  return {
    editorOpen,
    canvasLane,
    revealNode,
    restoreInspectorView,
    resetView,
    syncSelection,
    selectGroup,
    filterFields,
    expandParams,
    editLora,
    refreshTakeTray,
    takeBlocked,
    applyVersion,
    closePanel,
    details,
    openDetails,
    inspectNode,
  };
}
