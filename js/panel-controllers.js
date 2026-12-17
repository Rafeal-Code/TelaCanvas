// Race-safe controllers for the local asset library (vault) and AI provider settings panel.

import { DEEPSEEK_BASE, isLocalUrl, libApi, modelIssue, vaultApi } from "./api.js";
import { createNode, isGen } from "./board-graph.js";
import { replaceFileMedia } from "./media-import.js";
import { normalizeSourceUrl } from "./reference-meta.js";

const DEEPSEEK_MODELS = {
  "deepseek-flash": "DeepSeek · Flash",
  "deepseek-v4-pro": "DeepSeek · V4 Pro",
};

const joinWinPath = (a, b) => (a ? `${a}\\${b}` : b);

export function providerType(cfg) {
  if (isLocalUrl(cfg?.base)) return "local";
  if (
    !cfg?.base ||
    (cfg.base.replace(/\/+$/, "") === DEEPSEEK_BASE && Object.hasOwn(DEEPSEEK_MODELS, cfg.model))
  ) {
    return "deepseek";
  }
  return "cloud";
}

export function createProviderController(ports) {
  const {
    getBox,
    focusTab,
    getModelNoteEls,
    callTool,
    esc,
    optionsHtml,
    actionBtn,
    glass,
    icons,
  } = ports;

  let modelLabel = "";
  let modelRead = 0;
  let configNow = {};
  let lastProviderSave;
  let foundLocal = [];
  let savingProvider = false;

  const q = (box, sel) => box?.querySelector(sel);

  function setProviderSaving(saving) {
    savingProvider = saving;
    const box = getBox();
    for (const button of box?.querySelectorAll(".modelActions button") || []) {
      if (button instanceof HTMLButtonElement) button.disabled = saving;
    }
  }

  function displayModel(config) {
    modelRead++;
    modelLabel = config
      ? modelIssue(config) || (isLocalUrl(config.base) ? "本地 · " : "云端 · ") + config.model
      : "无法读取模型设置";
    for (const note of getModelNoteEls()) {
      note.textContent = modelLabel;
    }
  }

  async function checkModel() {
    const turn = ++modelRead;
    const config = await callTool("config").catch(() => null);
    if (modelRead === turn) displayModel(config);
  }

  function ensureChecked() {
    if (!modelRead) void checkModel();
  }

  function refreshOnReconnect(hasHint) {
    if (modelLabel && hasHint && !savingProvider) void checkModel();
  }

  function sourceChanged() {
    const box = getBox();
    const sourceEl = q(box, "#sourceType");
    if (!(sourceEl instanceof HTMLSelectElement)) return;
    const type = sourceEl.value;
    const local = type === "local";
    const ds = type === "deepseek";
    const same = !!configNow.base && type === providerType(configNow);
    const dsArea = q(box, "#dsArea");
    const customArea = q(box, "#customArea");
    const dsModel = q(box, "#dsModel");
    const msg = q(box, "#providerMsg");
    const modelURL = q(box, "#modelURL");
    const modelName = q(box, "#modelName");
    const secret = q(box, "#secret");
    const cloudArea = q(box, "#cloudArea");
    const localArea = q(box, "#localArea");
    if (dsArea) dsArea.hidden = !ds;
    if (customArea) customArea.hidden = ds;
    if (dsModel instanceof HTMLSelectElement) {
      dsModel.value = ds && same ? configNow.model : "deepseek-flash";
    }
    if (msg) msg.textContent = "";
    if (modelURL instanceof HTMLInputElement) {
      modelURL.value = same ? configNow.base : local ? "http://127.0.0.1:11435/v1" : "";
    }
    if (modelName instanceof HTMLInputElement) {
      modelName.value = same ? configNow.model : "";
    }
    if (secret instanceof HTMLInputElement) {
      secret.value = "";
      secret.placeholder = same && configNow.hasKey ? "已保存，留空保留" : "输入 API Key";
    }
    if (cloudArea) cloudArea.hidden = local;
    if (localArea) localArea.hidden = !local;
  }

  async function loadProvider() {
    const box = getBox();
    if (!box) return;
    if (box.contains(document.activeElement)) focusTab?.();
    glass.disposeControls(box);
    box.textContent = "读取中…";
    try {
      // A reopened dialog can read the previous config while its save is in flight.
      const before = lastProviderSave;
      const config = await callTool("config");
      if (!box.isConnected) return;
      configNow = before === lastProviderSave ? config : lastProviderSave;
      displayModel(configNow);
    } catch (error) {
      box.innerHTML = `<div class="prefError"><b>无法读取模型设置</b><p role="alert">${esc(error.message)}</p><button>重试</button></div>`;
      box.querySelector("button")?.addEventListener("click", loadProvider);
      return;
    }
    box.innerHTML = `<label for="sourceType">剧本、分镜与提示词服务</label><select id="sourceType" data-glass-field data-change="source-changed"><option value="local">本地模型</option><option value="deepseek">DeepSeek 官方</option><option value="cloud">云端 · OpenAI 兼容接口</option></select>
    <div id="localArea">${actionBtn("scan-local", "自动查找本地模型", "search")}<div id="modelResults"></div></div>
    <div id="dsArea"><label for="dsModel">选择模型</label><select id="dsModel" data-glass-field>${optionsHtml(DEEPSEEK_MODELS, "deepseek-flash")}</select><small>使用 DeepSeek 官方接口，按用量计费。<a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">获取 API Key ↗</a></small></div>
    <div id="customArea"><label for="modelURL">接口地址</label><input id="modelURL" autocomplete="off">
    <label for="modelName">模型名称</label><input id="modelName"></div>
    <div id="cloudArea"><label for="secret">API Key</label><input id="secret" data-glass-field type="password" autocomplete="new-password"><small>密钥由 Tela Studio 保存。更换接口会清除旧密钥，发送内容前会单独确认。</small></div>
    <div class="row modelActions"><button class="dark" data-action="save-provider">保存配置</button><button data-action="save-provider-test">保存并测试</button></div><small id="providerMsg" role="status"></small>`;
    box.addEventListener("input", () => { box.dataset.edited = "1"; }, { once: true });
    const sourceEl = q(box, "#sourceType");
    if (sourceEl instanceof HTMLSelectElement) sourceEl.value = providerType(configNow);
    sourceChanged();
    setProviderSaving(savingProvider);
    glass.enhanceFields(box);
    icons();
  }

  async function scanLocal() {
    const box = getBox();
    const h = q(box, "#modelResults");
    if (!h) return;
    h.textContent = "正在检查 Ollama 和本地接口…";
    foundLocal = await callTool("discover");
    h.innerHTML = foundLocal.length
      ? foundLocal
          .map((x, i) =>
            actionBtn(
              "use-local",
              `${x.model} · ${x.online ? "在线" : "已安装"} · ${new URL(x.base).port}`,
              "box",
              { idx: i },
            ),
          )
          .join("")
      : "未发现本地服务。可以手动填写接口地址。";
    icons();
  }

  function useLocal(idx) {
    const item = foundLocal[idx];
    const box = getBox();
    if (!item || !box) return;
    box.dataset.edited = "1";
    const url = q(box, "#modelURL");
    const name = q(box, "#modelName");
    if (url instanceof HTMLInputElement) url.value = item.base;
    if (name instanceof HTMLInputElement) name.value = item.model;
  }

  async function saveProvider(test = false) {
    if (savingProvider) return;
    const box = getBox();
    const source = /** @type {HTMLSelectElement} */ (q(box, "#sourceType"));
    const ds = source.value === "deepseek";
    const url = /** @type {HTMLInputElement} */ (q(box, "#modelURL"));
    const model = /** @type {HTMLSelectElement | HTMLInputElement} */ (
      ds ? q(box, "#dsModel") : q(box, "#modelName")
    );
    const secret = /** @type {HTMLInputElement} */ (q(box, "#secret"));
    const base = ds ? DEEPSEEK_BASE : url.value.trim();
    const local = source.value === "local";
    const msg = q(box, "#providerMsg");
    if (
      ds &&
      !secret.value.trim() &&
      !(configNow.hasKey && configNow.base?.replace(/\/+$/, "") === DEEPSEEK_BASE)
    ) {
      msg.textContent = "请填写 DeepSeek API Key";
      return;
    }
    if (isLocalUrl(base) !== local) {
      msg.textContent = "接口地址与本地或云端选择不匹配";
      return;
    }
    const selection = source.value;
    const submittedModel = model.value;
    let editedKey = false;
    const onKeyInput = () => { editedKey = true; };
    secret.addEventListener("input", onKeyInput);
    const report = (text) => {
      const changed =
        editedKey ||
        source.value !== selection ||
        model.value !== submittedModel ||
        (!ds && url.value.trim() !== base);
      msg.textContent = changed ? text + " · 后续修改尚未保存" : text;
    };
    setProviderSaving(true);
    msg.textContent = "保存中…";
    try {
      const saved = await callTool("save", {
        base,
        model: submittedModel,
        key: secret.value.trim(),
        clear: local,
      });
      lastProviderSave = saved;
      displayModel(saved);
      // The dialog may have reopened with an entirely different draft.
      if (secret.isConnected) {
        configNow = saved;
        if (!editedKey) secret.value = "";
        if (source.value === selection && (ds || url.value.trim() === base)) {
          secret.placeholder = saved.hasKey ? "已保存，留空保留" : "输入 API Key";
        }
      } else {
        const freshBox = getBox();
        if (q(freshBox, "#sourceType")) {
          if (freshBox.dataset.edited) {
            const freshMsg = q(freshBox, "#providerMsg");
            if (freshMsg) freshMsg.textContent = "上次配置已保存 · 当前草稿尚未保存";
          } else {
            configNow = saved;
            const freshSource = q(freshBox, "#sourceType");
            if (freshSource instanceof HTMLSelectElement) {
              freshSource.value = providerType(configNow);
            }
            sourceChanged();
          }
        }
      }
      report("已保存到 Tela Studio");
      if (test) {
        report("正在测试，首次启动可能需要一分钟…");
        await callTool("test", { ...saved, consent: true });
        report("已保存，连接成功");
      }
    } catch (e) {
      report(e.message);
    } finally {
      secret.removeEventListener("input", onKeyInput);
      setProviderSaving(false);
    }
  }

  return {
    getModelLabel: () => modelLabel,
    checkModel,
    ensureChecked,
    refreshOnReconnect,
    loadProvider,
    sourceChanged,
    scanLocal,
    useLocal,
    saveProvider,
  };
}

export function createLibraryController(ports) {
  const {
    vault,
    view,
    store,
    getNode,
    el,
    esc,
    icon,
    icons,
    actionBtn,
    uid,
    snapshot,
    draw,
    persistAndCheck,
    toast,
    boardPoint,
    viewPoint,
    placeNearControl,
    fit,
    mediaImports,
    isPanelBlocking,
    closePanel,
    onSelectNode,
    onBeforeOpen,
    focusOpenBtn,
    modalStart,
    storage = globalThis.localStorage,
    libRequest = libApi,
    vaultRequest = vaultApi,
  } = ports;

  let roots = [];
  let libraryLinks = [];
  let assets = [];
  let assetRev = 0;
  let branch = [];
  let folder = "";
  let allFiles = false;
  let treeRun = 0;
  let rootsRun = 0;
  let treeReady = false;
  let activeRoot = "";

  const q = (sel) => vault?.querySelector(sel);

  async function repairPaths() {
    const map = await vaultRequest("moves");
    let changed = false;
    for (const b of store.db.boards) {
      for (const n of b.nodes) {
        const hit = map[n.path];
        if (n.k === "file" && hit) {
          store.clearHistory(b);
          n.path = hit[0];
          n.url = hit[1];
          changed = true;
        }
      }
    }
    if (changed) {
      persistAndCheck();
      draw();
    }
  }

  function closeLib(restoreFocus = true) {
    rootsRun++;
    treeRun++;
    assetRev++;
    treeReady = false;
    vault.hidden = true;
    if (restoreFocus) focusOpenBtn?.();
  }

  function focusLibrary() {
    q("#query, .libraryEmpty button")?.focus();
  }

  function setTreeReady(ready) {
    treeReady = ready;
    for (const control of vault.querySelectorAll('#kind, #flat, [data-action="new-folder"]')) {
      if (control instanceof HTMLButtonElement || control instanceof HTMLSelectElement) {
        control.disabled = !ready;
      }
    }
  }

  function paintLibraryLinks() {
    const host = q("#links");
    if (!host) return;
    host.replaceChildren();
    if (!libraryLinks.length) return;
    const label = document.createElement("div");
    label.className = "sourceLabel";
    label.textContent = "网址来源";
    host.append(label);
    for (const [i, raw] of libraryLinks.entries()) {
      const source = normalizeSourceUrl(raw);
      if (!source.ok || !source.url) continue;
      const line = document.createElement("div");
      line.className = "root row linkRoot";
      line.innerHTML =
        `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer" title="打开网址来源：${esc(source.url)}">${icon("external-link")}<span>${esc(source.url.replace(/^https?:\/\//, ""))}</span></a>` +
        `<button data-action="detach-link" data-idx="${i}" title="移除来源网址，不删除素材" aria-label="移除来源网址">${icon("unlink")}</button>`;
      host.append(line);
    }
    icons();
  }

  function attachLibrary() {
    const d = modalStart?.(
      "libAttach",
      "接入素材",
      `<p class="attachHint">选择本地文件夹浏览素材，或添加一个可随时打开的素材来源网址。</p>
      <button type="button" class="attachOption" data-action="lib-pick">${icon("folder")}<span><b>选择本地文件夹</b><small>图片、视频和音频留在本机，按文件夹浏览</small></span></button>
      <form id="libLinkForm" class="attachLink">
        <label for="libLinkUrl">添加网址</label>
        <div class="row"><input id="libLinkUrl" type="text" inputmode="url" autocomplete="url" spellcheck="false" placeholder="https://example.com/source" aria-describedby="libLinkState"><button class="dark" type="submit" id="libLinkAdd">添加网址</button></div>
        <small id="libLinkState" role="status">只保存来源链接，不会抓取网页或下载素材。</small>
      </form>`,
    );
    if (!d) return;
    const form = d.querySelector("#libLinkForm");
    const input = d.querySelector("#libLinkUrl");
    const state = d.querySelector("#libLinkState");
    const addButton = d.querySelector("#libLinkAdd");
    if (
      !(form instanceof HTMLFormElement) ||
      !(input instanceof HTMLInputElement) ||
      !(state instanceof HTMLElement) ||
      !(addButton instanceof HTMLButtonElement)
    ) {
      return;
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const source = normalizeSourceUrl(input.value);
      if (!source.ok || !source.url) {
        state.textContent = source.error || "请输入素材来源网址";
        input.focus();
        return;
      }
      addButton.disabled = true;
      state.textContent = "正在保存…";
      try {
        const saved = await libRequest("links", { url: source.url });
        libraryLinks = Array.isArray(saved)
          ? saved.filter((value) => typeof value === "string")
          : libraryLinks;
        if (d.open) d.close();
        if (!vault.hidden) await openLib(undefined, true);
        toast("已添加来源网址");
      } catch (error) {
        state.textContent = "添加失败：" + (error?.message || "请检查素材库服务");
        addButton.disabled = false;
        input.focus();
      }
    });
    d.querySelector(".attachOption")?.focus();
  }

  async function detachLibraryLink(i) {
    const url = libraryLinks[i];
    if (!url) return;
    if (!confirm(`移除这个来源网址？不会删除任何素材文件。\n\n${url}`)) return;
    try {
      const saved = await libRequest("links", { remove: url });
      libraryLinks = Array.isArray(saved)
        ? saved.filter((value) => typeof value === "string")
        : [];
      if (!vault.hidden) await openLib(undefined, true);
      toast("已移除来源网址");
    } catch (error) {
      toast("移除来源网址失败：" + (error?.message || "请检查素材库服务"));
    }
  }

  vault?.addEventListener?.("keydown", (e) => {
    // A focused asset action must not forward Delete / Undo to the selected canvas node.
    e.stopPropagation();
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
    e.preventDefault();
    const query = q("#query");
    if (query instanceof HTMLInputElement && query.value) {
      query.value = "";
      query.focus();
      void listAssets();
    } else {
      closeLib();
    }
  });

  function wireFolder(row, path) {
    row.addEventListener("dragover", (e) => {
      if (e.dataTransfer.types.includes("application/x-tela")) {
        e.preventDefault();
        row.classList.add("hover");
      }
    });
    row.addEventListener("dragleave", () => row.classList.remove("hover"));
    row.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove("hover");
      const key = e.dataTransfer.getData("application/x-tela");
      if (!key) return;
      const a = assets[+key];
      const root = activeRoot;
      if (!a || a.rel === joinWinPath(path, a.name)) return;
      if (
        !confirm(
          `将移动原文件，外部工程可能需要重新链接。\n\n${a.path}\n→ ${joinWinPath(root, joinWinPath(path, a.name))}`,
        )
      ) {
        return;
      }
      await vaultRequest("move", { root, folder: path, file: a.rel });
      if (root === activeRoot) await loadTree(true);
      await repairPaths();
      toast("已移动 " + a.name);
    });
  }

  function paintTree() {
    const host = q("#branches");
    if (!host) return;
    const dirs = new Map([["", host]]);
    host.replaceChildren();
    for (const path of [...branch].sort((a, b) => a.split("\\").length - b.split("\\").length)) {
      const parts = path.split("\\");
      const name = parts.pop();
      const parent = parts.join("\\");
      const wrap = document.createElement("details");
      const row = document.createElement("summary");
      row.innerHTML = `${icon("folder")}<span>${esc(name)}</span>`;
      row.title = path;
      row.addEventListener("click", (e) => {
        e.preventDefault();
        const open = !wrap.open || folder !== path;
        browse(path);
        wrap.open = open;
      });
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
    if (!treeReady) return;
    folder = path;
    storage["folder:" + activeRoot] = path;
    allFiles = false;
    const query = q("#query");
    if (query instanceof HTMLInputElement) query.value = "";
    for (const s of vault.querySelectorAll("#branches summary")) {
      if (!(s instanceof HTMLElement)) continue;
      s.classList.toggle("current", s.title === path);
      if (
        (path === s.title || path.startsWith(s.title + "\\")) &&
        s.parentNode instanceof HTMLDetailsElement
      ) {
        s.parentNode.open = true;
      }
    }
    void listAssets();
  }

  async function listAssets(skip = 0) {
    if (!treeReady || !q("#tree")) return;
    const seq = ++assetRev;
    const root = activeRoot;
    const queryEl = q("#query");
    const kindEl = q("#kind");
    const queryVal = queryEl instanceof HTMLInputElement ? queryEl.value.trim() : "";
    const kind = kindEl instanceof HTMLSelectElement ? kindEl.value : "";
    const deep = allFiles || !!queryVal;
    const flatEl = q("#flat");
    if (flatEl) {
      flatEl.textContent = allFiles ? "按目录" : "全库平铺";
      flatEl.setAttribute("aria-pressed", String(allFiles));
    }
    const resultsEl = q("#results");
    const breadcrumbEl = q("#breadcrumb");
    if (resultsEl?.contains(document.activeElement) || breadcrumbEl?.contains(document.activeElement)) {
      if (queryEl instanceof HTMLElement) queryEl.focus();
    }
    if (breadcrumbEl) {
      breadcrumbEl.innerHTML =
        `<button data-action="browse-root" title="返回根目录">${icon("home")}</button>` +
        `<span title="${esc(folder)}">${esc(queryVal ? "全库搜索" : allFiles ? "全部素材" : folder || "根目录")}</span>` +
        (folder ? `<button data-action="browse-up" title="上一级">${icon("arrow-up")}</button>` : "");
    }
    icons();
    const params = new URLSearchParams({ root, folder, q: queryVal, kind, skip: String(skip) });
    const countEl = q("#count");
    if (countEl) countEl.textContent = "正在读取…";
    if (resultsEl) resultsEl.inert = true;
    let r;
    try {
      r = await (deep ? libRequest("search?" + params) : vaultRequest("browse?" + params));
    } catch {
      if (seq !== assetRev || !q("#assets")) return;
      assets = [];
      if (countEl) countEl.textContent = "素材读取失败";
      q("#pages")?.replaceChildren();
      q("#assets").innerHTML = actionBtn("list-assets", "重新读取", "refresh-cw", { skip });
      icons();
      return;
    } finally {
      if (seq === assetRev && resultsEl) resultsEl.inert = false;
    }
    if (seq !== assetRev || !q("#assets")) return;
    assets = r.items;
    const children = deep
      ? []
      : branch.filter((p) => p.split("\\").slice(0, -1).join("\\") === folder);
    if (countEl) {
      countEl.textContent = `${children.length ? children.length + " 个目录 · " : ""}${r.total} 个素材`;
    }
    if (resultsEl) resultsEl.scrollTop = 0;
    const assetsEl = q("#assets");
    assetsEl.innerHTML =
      assets
        .map(
          (a, i) => `<div class="asset" draggable="true" title="${esc(a.rel)}" data-drag-asset="${i}">
          ${a.kind === "image" ? `<img loading="lazy" draggable="false" src="${esc(a.url)}?thumb=1">` : a.kind === "video" ? `<video muted preload="metadata" data-hover-play="1" src="${esc(a.url)}"></video>` : icon("music")}
          <button data-action="put-asset" data-idx="${i}" title="添加到画布 · ${esc(a.name)}"><span>${esc(a.name)}</span>${icon("plus")}</button>
          <a class="assetPreview" target="_blank" href="${esc(a.url)}" title="预览" aria-label="预览 ${esc(a.name)}">${icon("expand")}</a></div>`,
        )
        .join("") || `<p role="status">${queryVal || kind ? "没有匹配的素材，试试其他关键词或类型。" : "这里还没有图片、视频或音频。"}</p>`;

    if (children.length && !skip) {
      if (!assets.length) assetsEl.innerHTML = "";
      for (const path of [...children].reverse()) {
        const item = document.createElement("button");
        item.className = "folderTile";
        item.innerHTML = `${icon("folder")}<span>${esc(path.split("\\").pop())}</span>`;
        item.addEventListener("click", () => browse(path));
        item.title = path;
        wireFolder(item, path);
        assetsEl.prepend(item);
      }
    }
    const pagesEl = q("#pages");
    if (pagesEl) {
      pagesEl.innerHTML =
        (skip ? actionBtn("list-assets", "上一页", "chevron-left", { skip: skip - 36 }) : "") +
        (skip + 36 < r.total ? actionBtn("list-assets", "下一页", "chevron-right", { skip: skip + 36 }) : "");
    }
    icons();
  }

  async function loadTree(refresh = false) {
    if (vault.hidden || !q("#tree")) return;
    const seq = ++treeRun;
    assetRev++;
    assets = [];
    setTreeReady(false);
    folder = "";
    branch = [];
    if (vault.contains(document.activeElement)) q("#query")?.focus();
    q("#breadcrumb")?.replaceChildren();
    const resultsEl = q("#results");
    if (resultsEl) resultsEl.inert = false;
    q("#assets")?.replaceChildren();
    q("#pages")?.replaceChildren();
    const countEl = q("#count");
    if (countEl) countEl.textContent = "正在读取…";
    const root = activeRoot;
    const tree = q("#tree");
    tree.innerHTML = "";
    for (const [i, r] of roots.entries()) {
      const line = document.createElement("div");
      line.className = "root row";
      line.innerHTML =
        actionBtn("activate-root", r, r === root ? "folder-open" : "folder", { idx: i }) +
        actionBtn("detach-root", "", "unlink", { idx: i });
      if (line.lastElementChild instanceof HTMLElement) {
        line.lastElementChild.title = "断开目录，不删除文件";
      }
      line.firstElementChild?.setAttribute("title", r);
      tree.append(line);
      if (r === root) {
        line.classList.add("active");
        line.insertAdjacentHTML("afterend", '<div id="branches">读取目录…</div>');
        wireFolder(line.firstElementChild, "");
      }
    }
    icons();
    let paths;
    try {
      [paths] = await Promise.all([
        vaultRequest("tree?" + new URLSearchParams({ root })),
        refresh ? libRequest("search?" + new URLSearchParams({ root, refresh: "1" })) : null,
      ]);
    } catch {
      if (seq !== treeRun || !q("#branches")) return;
      q("#branches")?.replaceChildren();
      if (countEl) countEl.textContent = "读取失败";
      q("#assets").innerHTML = `<p class="libraryEmpty">请检查文件夹是否可用。${actionBtn("lib-refresh", "重新读取", "refresh-cw")}</p>`;
      icons();
      return;
    }
    if (seq !== treeRun || !q("#branches")) return;
    folder = storage["folder:" + root] || "";
    if (!paths.includes(folder)) folder = "";
    branch = paths.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
    setTreeReady(true);
    paintTree();
    await listAssets();
  }

  async function openLib(action = undefined, retry = false) {
    onBeforeOpen?.();
    if (!action && !vault.hidden && !retry) return focusLibrary();
    const seq = ++rootsRun;
    const title = (tools) =>
      `<div class="title">${icon("folders")}素材库<div class="sp"></div>${tools}<button title="关闭素材库" data-action="close-vault">${icon("x")}</button></div>`;
    let items;
    try {
      items = await libRequest("roots", action);
    } catch {
      if (seq !== rootsRun) return;
      treeRun++;
      assetRev++;
      treeReady = false;
      vault.hidden = false;
      vault.innerHTML =
        title("") +
        `<div class="libraryEmpty">${icon("folder-open")}<b role="alert">无法读取素材库</b><p>请检查画布服务，重新读取已接入的目录。</p>${actionBtn("lib-read", "重新读取", "refresh-cw")}</div>`;
      icons();
      focusLibrary();
      return;
    }
    if (seq !== rootsRun) return;
    roots = items;
    let nextLinks = libraryLinks;
    try {
      const saved = await libRequest("links");
      if (Array.isArray(saved)) nextLinks = saved.filter((url) => typeof url === "string");
    } catch {
      // Link sources are optional metadata; an older host must not block local folders.
    }
    if (seq !== rootsRun) return;
    libraryLinks = nextLinks;
    if (action?.pick || !items.includes(storage.activeRoot)) {
      storage.activeRoot = items.at(-1) || "";
    }
    activeRoot = storage.activeRoot;
    vault.hidden = false;
    const tools =
      '<button title="接入素材" data-action="lib-attach">' +
      icon("folder-plus") +
      '接入</button>' +
      (items.length
        ? '<button title="刷新" data-action="lib-refresh">' + icon("refresh-cw") + "</button>"
        : "");
    const emptyBody = `<div class="libraryEmpty">${icon("folder-open")}<b>还没有接入文件夹</b><p>选择本地文件夹浏览图片、视频和音频，<br>或添加网址记录素材来源。</p>${actionBtn("lib-attach", "接入素材", "folder-plus")}</div>`;
    vault.innerHTML =
      title(tools) +
      (items.length
        ? `<div class="row"><input id="query" type="search" aria-label="搜索当前素材库" placeholder="搜索文件名或路径" data-input="lib-query"><select id="kind" aria-label="素材类型" data-change="lib-kind"><option value="">全部</option><option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option></select></div><div id="links"></div><div id="tree"></div><div class="row" id="breadcrumb"></div><div class="row" id="vaultTools"><small id="count" role="status">正在读取…</small><button title="在当前目录新建文件夹" data-action="new-folder">${icon("folder-plus")}</button><button id="flat" data-action="toggle-flat">含子目录</button></div><div id="results"><div id="assets"></div><div class="row" id="pages"></div></div>`
        : (libraryLinks.length ? '<div id="links"></div>' : "") + emptyBody);
    icons();
    paintLibraryLinks();
    focusLibrary();
    if (items.length) await loadTree(true);
  }

  function activateRoot(i) {
    if (roots[i] === activeRoot && treeReady) return browse("");
    activeRoot = storage.activeRoot = roots[i];
    allFiles = false;
    const query = q("#query");
    if (query instanceof HTMLInputElement) query.value = "";
    void loadTree(true);
  }

  function detachRoot(i) {
    if (confirm(`断开目录？不会删除本地文件。\n${roots[i]}`)) {
      void openLib({ remove: roots[i] });
    }
  }

  async function newFolder() {
    if (!treeReady) return;
    const root = activeRoot;
    const current = folder;
    const name = prompt(`在 ${current || root} 下新建文件夹`)?.trim();
    if (!name) return;
    await vaultRequest("mkdir", { root, folder: current, name });
    if (!treeReady || root !== activeRoot || current !== folder) return;
    storage["folder:" + root] = joinWinPath(current, name);
    const query = q("#query");
    if (query instanceof HTMLInputElement) query.value = "";
    allFiles = false;
    await loadTree();
  }

  function putAsset(i, e = undefined) {
    const a = assets[i];
    if (!a) return;
    const B = store.current;
    snapshot();
    if (!e && isPanelBlocking?.()) closePanel();
    const dest = e && getNode(e.target.closest("article")?.id);
    const point = boardPoint(
      e ? viewPoint(e) : { x: view.clientWidth * 0.65, y: view.clientHeight * 0.45 },
    );
    const n =
      dest?.k === "file" && (!dest.path || el(dest)?.querySelector(".fileUnavailable:not([hidden])"))
        ? dest
        : createNode("file", point.x - 140, point.y - 70, [], uid);
    if (n !== dest) {
      if (!e) {
        while (B.nodes.some((o) => Math.abs(o.x - n.x) < 300 && Math.abs(o.y - n.y) < 200)) n.y += 250;
      }
      if (dest && (isGen(dest) || dest.k === "story")) {
        n.x = dest.x - 395;
        n.y = dest.y;
        while (B.nodes.some((o) => Math.abs(o.x - n.x) < 300 && Math.abs(o.y - n.y) < 200)) n.y += 250;
        dest.links.push(n.id);
      }
      B.nodes.push(n);
    }
    if (n === dest) mediaImports.supersede(dest);
    replaceFileMedia(n, a);
    onSelectNode(n.id);
    store.notify("put-asset");
    draw();
    if (!e) {
      if (innerWidth <= 760) {
        closeLib();
        fit();
      } else {
        const tile = vault.querySelector('[data-action="put-asset"][data-idx="' + i + '"]')?.getBoundingClientRect();
        if (tile) placeNearControl(n, { x: tile.right, y: tile.top }, null);
      }
    }
    toast((n === dest ? "已重新关联 · " : "已添加到画布 · ") + a.name);
  }

  return {
    repairPaths,
    closeLib,
    openLib,
    loadTree,
    activateRoot,
    detachRoot,
    browse,
    browseUp: () => browse(folder.split("\\").slice(0, -1).join("\\")),
    toggleFlat: () => {
      allFiles = !allFiles;
      return listAssets();
    },
    newFolder,
    listAssets,
    putAsset,
    attachLibrary,
    detachLibraryLink,
    getAsset: (idx) => assets[idx],
  };
}
