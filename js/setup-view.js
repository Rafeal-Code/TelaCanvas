// Setup diagnostics, backend installer, and Studio model download UI module.
// Uses explicit dependencies and EngineStatusStore (no global mutations or inline handlers).

const MODEL_SOURCES = {
  auto: "自动选源",
  huggingface: "直连 · Hugging Face",
  hf_mirror: "镜像 · HF-Mirror",
  modelscope: "国内 · ModelScope",
};

const READINESS_LABELS = {
  image: "图片",
  video: "视频",
  swap: "角色替换",
  upscale: "原生超分",
  latent_upscaler: "潜空间放大",
  controlnet: "ControlNet",
  seedvr2_3b: "SeedVR2 3B",
  seedvr2_7b: "SeedVR2 7B",
};

const MODEL_CATEGORIES = {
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

// Turn browser-level network failures and raw upstream errors into actionable guidance.
function describeEngineError(error) {
  const raw = String(error?.message || error || "未知错误");
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) {
    return "无法连接本机画布服务。请确认画布进程仍在运行，刷新页面后重试。";
  }
  if (/未连接|暂未连接|连接 Studio 超时|Cannot connect|Connect call failed/i.test(raw)) {
    return "未连接 Tela Studio（17860）。若尚未安装，请先到「环境安装」下载并安装 Studio；已安装请启动后重试。";
  }
  return raw;
}

export function createSetupView({
  api,
  statusStore,
  esc,
  optionsHtml,
  toast,
  onModelsUpdated,
  onRefreshAll,
  onSwitchPrefTab,
}) {
  let setupPoll = null;
  let inspection = 0;
  let modelPoll = null;

  async function inspectSystem() {
    const panel = document.querySelector("#setupPanel");
    if (!panel) return;
    // Switching tabs reuses the panel. Only the latest check owns its controls and timer.
    const id = ++inspection;
    const current = () => id === inspection && panel.isConnected;
    clearTimeout(setupPoll);
    if (panel.contains(document.activeElement)) document.getElementById(panel.getAttribute("aria-labelledby"))?.focus();
    panel.innerHTML = '<p role="status">正在检查本机环境与服务…</p>';
    try {
      const d = await api("/setup/check");
      if (!current()) return;
      const [s, m, c] = await Promise.all([
        d.ports?.["17860"] !== false
          ? api("/t/api/status").catch(() => null)
          : Promise.resolve(null),
        d.ports?.["17870"] !== false
          ? api("/m/api/health").catch(() => null)
          : Promise.resolve(null),
        d.ports?.["8191"] !== false
          ? api("/c/system_stats").catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!current()) return;
      statusStore.setStatuses({ studio: s || {}, health: m || {} });
      const env = s?.environment || {};
      const driver = env.driver || {};
      const gpus = env.gpus?.length ? env.gpus : d.gpu || [];
      const row = (label, ok, value) =>
        `<div class="checkLine"><b>${esc(label)}</b><span class="${ok ? "pass" : "attention"}">${ok ? "✓" : "!"}</span><span>${esc(value)}</span></div>`;
      const supported = /AMD64|x86_64/i.test(d.arch || "") && String(d.os || "").startsWith("Windows");
      const card = (k, title, version, ok, desc) => {
        const st = d.packages?.[k];
        const installable = ["new", "resume"].includes(st) && !ok;
        const statusText = ok
          ? "已连接"
          : st === "occupied"
            ? "存在同名目录，已保护"
            : st === "present"
              ? "已安装，服务未就绪"
              : st === "resume"
                ? "上次未完成"
                : "待安装";
        return `<div class="pkg"><b>${title}</b><small>${version}</small><p>${desc}</p><strong>${statusText}</strong>
          ${
            installable
              ? `<button class="dark" data-install-kind="${k}" ${!supported || !d.writable || d.install?.running || (k === "mie" && !s) ? "disabled" : ""}>${st === "resume" ? "继续安装" : "下载并安装"}</button>`
              : ok
                ? ""
                : "<small>检查启动日志和端口后重新启动画布</small>"
          }</div>`;
      };

      const gpuText = gpus
        .map(
          (g) =>
            `${g.name} · ${g.vram_total_gb ?? g.total} GB 显存 · 驱动 ${g.driver_version || g.driver}`,
        )
        .join(" / ");
      const ramNote = d.ram < 32 ? " · 内存紧张时优先 INT4 并关闭其他生成任务" : "";
      const badPorts = [
        [17860, s],
        [17870, m],
        [8191, c],
      ]
        .filter(([p, v]) => d.ports?.[p] && !v)
        .map(([p]) => p);
      const missingHost = [17888, 17891].filter((p) => d.ports?.[p] === false);
      const warns = [...(m?.warnings || [])];
      if (c?.devices?.length && !c.devices.some((device) => device.type === "cuda")) {
        warns.push("ComfyUI 未识别 CUDA 显卡");
      }
      if (s && !m && gpus.length && gpus.every((g) => parseInt(g.driver_version || g.driver) < 580)) {
        warns.push("当前驱动可能不支持 CUDA 13，建议先升级 NVIDIA 驱动");
      }
      if (!m?.engine?.ok) warns.push("未确认 Mie 独立引擎");
      if (!m?.comfy?.ok) warns.push("等待 ComfyUI 8191");

      panel.innerHTML = `<div class="setupTop"><b>本机环境</b><button data-setup-act="recheck">重新检测</button></div>
        ${row("系统", supported, `${d.os} · ${d.arch} · Python ${d.python}${supported ? "" : " · 安装器仅支持 Windows x64"}`)}
        ${row("显卡", gpus.length && driver.driver_ok !== false && gpus.every((g) => g.cc_supported !== false), (gpuText || "未读到 NVIDIA 显卡，请检查硬件和驱动。仍可编辑画布") + (driver.driver_warn || "") + (gpus.some((g) => g.cc_supported === false) ? " · 此 GPU 算力不受当前引擎支持" : ""))}
        ${row("内存", d.ram >= 32, `${d.freeRam} / ${d.ram} GB 可用${env.commit_avail_gb != null ? " · 可提交 " + env.commit_avail_gb + " GB" : ""}${ramNote}`)}
        ${row("安装盘", d.writable && d.free >= 12, `${d.root} · 剩余 ${d.free} GB${!d.writable ? " · 请选择可写目录" : d.free < 12 ? " · 请清理空间" : ""}`)}
        ${row("Tela", env.tela_exe_ok && env.cublas_ok, s ? `引擎 ${env.engine || "未识别"}${env.cublas_ok ? " · CUDA 运行库就绪" : " · 缺少 " + (env.cuda_missing_dlls?.join("、") || "CUDA 运行库")}` : "未连接 Studio 17860，安装或启动后复检")}
        ${row("Mie", m?.ok && !warns.length, warns.join(" · ") || "工作台、ComfyUI 与引擎已连接")}
        ${row("视频工具", d.tools?.ffmpeg && d.tools?.ffprobe, d.tools?.ffmpeg && d.tools?.ffprobe ? "FFmpeg、FFprobe 已加入 PATH" : "请将 FFmpeg 和 FFprobe 加入 PATH，以支持读片和剪辑")}
        ${row("画布服务", !missingHost.length && !badPorts.length, [missingHost.length ? "未连接 " + missingHost.join("、") : "", badPorts.length ? "端口有响应但接口异常 " + badPorts.join("、") + "，请检查是否被占用" : ""].filter(Boolean).join(" · ") || "画布宿主与代理服务在线")}
        ${d.missing?.length ? row("本地缺项", false, d.missing.join("、") + "。外部服务已连接时可忽略相应目录。") : ""}
        <small>可选组件 · Blender ${d.tools?.blender ? "已在 PATH" : "未在 PATH 检出"} · 独立 SeedVR2 ${d.ports?.[8192] ? "8192 已监听" : d.seed ? "未运行，按需启动" : "未配置（可改用 Studio 原生超分）"}</small>
        <div class="setupTop"><b>安装生成后端</b><select aria-label="安装渠道" id="pkgSource">${optionsHtml({ mirror: "国内镜像", direct: "官方直连" }, localStorage.pkgSource || "mirror")}</select></div>
        <div class="pkgGrid">${card("studio", "01　Tela Studio", "Studio 0.4.15 · Tela 0.5.20", !!s, "基础生成与模型管理。预留 4 GB，模型另计。")}${card("mie", "02　Mie 二阶段", "ComfyUI 0.43 · Mie 0.19", !!m, "可选。先连接 Studio，共用模型目录。预留 12 GB，需兼容 CUDA 13 的驱动。")}</div>
        <div id="installProgress" role="status"></div>
        <small>直连使用 GitHub、PyPI 和 PyTorch。镜像使用 gh-proxy.com、阿里云 PyPI 和南京大学 PyTorch 镜像。安装包通过 SHA-256 校验，依赖装在独立环境中。</small>
        <div class="setupTop"><button data-setup-act="modelsTab">进入模型下载</button><a href="https://www.nvidia.com/drivers/" target="_blank" rel="noopener">显卡驱动 ↗</a><a href="https://ffmpeg.org/download.html" target="_blank" rel="noopener">FFmpeg ↗</a></div>`;

      panel.querySelector('[data-setup-act="recheck"]')?.addEventListener("click", inspectSystem);
      panel.querySelector('[data-setup-act="modelsTab"]')?.addEventListener("click", () => onSwitchPrefTab(2));
      panel.querySelector("#pkgSource")?.addEventListener("change", (e) => {
        if (e.target instanceof HTMLSelectElement) localStorage.pkgSource = e.target.value;
      });
      panel.querySelectorAll("[data-install-kind]").forEach((btn) => {
        if (btn instanceof HTMLElement) {
          btn.addEventListener("click", () => installBackend(btn.dataset.installKind, current));
        }
      });
      pollInstall(d.install || {}, current);
    } catch (e) {
      if (!current()) return;
      panel.innerHTML = `<div class="prefError"><b>未能检测本机环境</b><p role="alert">${esc(e.message)}</p><button data-setup-act="recheck">重新检测</button></div>`;
      panel.querySelector('[data-setup-act="recheck"]')?.addEventListener("click", inspectSystem);
    }
  }

  function pollInstall(status, current) {
    if (!current()) return;
    clearTimeout(setupPoll);
    const line = document.querySelector("#installProgress");
    if (!line) return;
    line.textContent = status.message || "";
    if (status.running) {
      setupPoll = setTimeout(async () => {
        if (!current()) return;
        try {
          const next = await api("/setup/progress");
          if (!current()) return;
          if (!next.running) {
            onRefreshAll();
            await inspectSystem();
          } else {
            pollInstall(next, current);
          }
        } catch {
          if (current()) line.textContent = "与安装服务失去连接，请重新检测";
        }
      }, 1800);
    }
  }

  async function installBackend(kind, current) {
    if (!current()) return;
    const pkgEl = document.querySelector("#pkgSource");
    const source = pkgEl instanceof HTMLSelectElement ? pkgEl.value : "mirror";
    if (
      !confirm(
        "下载并安装 " +
          (kind === "studio"
            ? "Tela Studio 和 Tela 引擎"
            : "Mie 工作台、引擎、ComfyUI 和 CUDA 版 PyTorch") +
          "？\n将在画布同级目录创建独立环境，安装第三方依赖并启动本地服务。不会下载模型权重。",
      )
    ) {
      return;
    }
    const buttons = document.querySelectorAll(".pkg button");
    buttons.forEach((b) => {
      if (b instanceof HTMLButtonElement) b.disabled = true;
    });
    try {
      pollInstall(await api("/setup/install", { kind, source }), current);
    } catch (e) {
      if (!current()) return;
      const progressEl = document.querySelector("#installProgress");
      if (progressEl) progressEl.textContent = e.message;
      buttons.forEach((b) => {
        if (b instanceof HTMLButtonElement) b.disabled = false;
      });
    }
  }

  function mountDownloads(box, data) {
    const catalog = Array.isArray(data?.models?.catalog) ? data.models.catalog : [];
    const missing = catalog.filter((f) => !f.installed);
    const cc = data.environment?.gpus?.find(
      (g) => g.index === data.environment?.active_gpu_device,
    )?.gpu_cc;
    const common = [
      catalog.find(
        (f) =>
          f.installed &&
          f.id.startsWith("qwen3vl_") &&
          (!f.id.includes("nvfp4") || cc >= 120),
      )?.id || "qwen3vl_int4",
      "video_vae_int8",
      "audio_vae_fp32",
      "image_vae_2d",
    ];
    const ref = ["dit_ref2va_int4", "lora_pika_ref2va_6step"];
    const fl = ["dit_fl2va_int4", "lora_lightx2v_fl2va_8step"];
    const up = "latent_upscaler_3d_conv";
    const presets = {
      视频基础: [...common, ...ref, ...fl],
      图片: [...common, "dit_image_int4"],
      "Turbo 3+1": [...common, ...fl, up],
      "Pika 4+2": [...common, ...ref, up],
      "Mie 二阶段": [
        "qwen3vl_int8",
        "video_vae_int8",
        "audio_vae_fp32",
        "video_vae_fp16",
        ...ref,
        "dit_fl2va_int4",
        up,
      ],
      角色替换: [...common, "dit_viggle_remake_swap_int4"],
      "原生超分 ×2": ["relayvsr_x2_dit", "relayvsr_x2_vae"],
    };

    const selected = new Set();
    const hub = document.createElement("div");
    hub.id = "downloadHub";
    box.querySelector("input[type=search]")?.before(hub);
    hub.innerHTML = `<div class="setupTop"><b>下载模型</b><select id="modelSource" aria-label="模型下载源">${optionsHtml(MODEL_SOURCES, localStorage.modelSource || "auto")}</select></div>
      <div class="bundles">${Object.keys(presets).map((t) => `<button>${t}</button>`).join("")}</div>
      <details><summary>单独选择模型 · ${missing.length} 项未安装</summary>
      <input aria-label="搜索待下载模型" placeholder="搜索名称、文件名或精度" type="search">
      <div class="pendingModels">${missing
        .map(
          (f) =>
            `<label><input type="checkbox" value="${esc(f.id)}" ${f.id.includes("nvfp4") && cc && cc < 120 ? "disabled" : ""}><span>${esc(f.name)}${f.id.includes("nvfp4") && cc && cc < 120 ? " · 当前显卡不支持" : ""}<small>${esc(f.filename)}</small></span><span>${esc(f.size_gb)} GB</span></label>`,
        )
        .join("")}</div></details>
      <div class="setupTop"><span id="downloadSize"></span><button class="dark" id="startModels">下载所选</button></div>
      <div id="downloadProgress" role="status"></div>`;

    const checks = [...hub.querySelectorAll("input[type=checkbox]")];
    const go = hub.querySelector("#startModels");
    const source = hub.querySelector("select");
    source.addEventListener("change", () => {
      localStorage.modelSource = source.value;
    });

    const selectedFiles = () => missing.filter((f) => selected.has(f.id));
    function update() {
      const size = selectedFiles().reduce((sum, f) => sum + (+f.size_gb || 0), 0);
      const low = data.modelFree != null && size + 1 > data.modelFree;
      hub.querySelector("#downloadSize").textContent =
        `已选 ${selected.size} 项 · 约 ${size.toFixed(2)} GB` +
        (data.modelFree != null
          ? " · 剩余 " + data.modelFree + " GB"
          : " · 请先在原生设置选择模型目录") +
        (low ? " · 空间不足" : "");
      if (go instanceof HTMLButtonElement) {
        go.disabled = !selected.size || low || data.modelFree == null || hub.dataset.busy === "1";
      }
      for (const c of checks) {
        if (c instanceof HTMLInputElement) c.checked = selected.has(c.value);
      }
    }

    hub.querySelector("input[type=search]").addEventListener("input", (e) => {
      const q = e.target instanceof HTMLInputElement ? e.target.value.trim().toLowerCase() : "";
      for (const c of checks) {
        c.parentElement.hidden = !c.parentElement.textContent.toLowerCase().includes(q);
      }
    });
    for (const c of checks) {
      c.addEventListener("change", () => {
        if (!(c instanceof HTMLInputElement)) return;
        if (c.checked) selected.add(c.value);
        else selected.delete(c.value);
        update();
      });
    }
    hub.querySelectorAll(".bundles button").forEach((b) => {
      b.addEventListener("click", () => {
        selected.clear();
        const ids = presets[b.textContent];
        for (const f of missing) if (ids.includes(f.id)) selected.add(f.id);
        hub.querySelectorAll(".bundles button").forEach((i) => i.setAttribute("aria-pressed", String(i === b)));
        const absent = ids.filter((k) => !catalog.some((f) => f.id === k));
        hub.querySelector("#downloadProgress").textContent = absent.length
          ? "当前 Studio 目录缺少 " + absent.join("、")
          : selected.size
            ? "已跳过已安装项。" +
              (b.textContent.startsWith("Mie")
                ? "适用于内置工作台，二采使用 INT8 文本编码器，需较大内存。"
                : "")
            : "该组合的模型均已安装。";
        update();
      });
    });

    go.addEventListener("click", async () => {
      const ids = [...selected];
      const src = source.value;
      if (
        !confirm(
          `使用 ${MODEL_SOURCES[src]} 下载到 ${data.models.models_dir}？\n` +
            hub.querySelector("#downloadSize").textContent +
            "\n" +
            selectedFiles().map((f) => f.name).join("\n") +
            "\nStudio 将保存本次下载源，并可能补装下载依赖、CUDA 运行库和 FFmpeg。",
        )
      ) {
        return;
      }
      if (go instanceof HTMLButtonElement) go.disabled = true;
      try {
        const result = await api("/setup/models", { ids, source: src });
        if (result.skipped) {
          toast("已安装，正在刷新");
          return detectModels();
        }
        localStorage.telaPendingModels = JSON.stringify(ids);
        await pollModels();
      } catch (e) {
        hub.querySelector("#downloadProgress").textContent = describeEngineError(e);
        update();
      }
    });

    update();
    pollModels();
  }

  async function detectModels() {
    const box = document.querySelector("#modelCheck");
    if (!box) return;
    box.innerHTML = "<p>正在读取本机 Studio 模型目录…</p>";
    try {
      const data = await statusStore.refreshStudio();
      const m = data?.models;
      if (!m) throw Error("Studio 未返回模型清单");
      if (!box.isConnected) return;
      const files = Object.entries(MODEL_CATEGORIES).flatMap(([k, t]) =>
        (m["available_" + k] || []).map((f) => [t, f]),
      );
      const rows = (items) =>
        items
          .map(
            ([t, f]) =>
              `<div class="modelRow"><b>${esc(t)}</b><span title="${esc(f.abs_path || f.desc)}">${esc(f.filename || f.name || f)}${f.reason ? " · " + esc(f.reason) : ""}</span><small>${f.size_gb ? esc(f.size_gb) + " GB" : ""}</small></div>`,
          )
          .join("");
      box.innerHTML = `<div class="row"><strong>模型检测 · ${esc(data.version)}</strong><button data-model-act="recheck">重新检测</button></div>
        <div class="readiness">${Object.entries(READINESS_LABELS)
          .map(
            ([k, v]) =>
              `<span class="${m["ready_for_" + k] ? "available" : ""}">${v} · ${m["ready_for_" + k] ? "就绪" : "缺件"}</span>`,
          )
          .join("")}</div>
        <small>检测目录</small><div>${(m.search_roots || [m.models_dir]).map((x) => esc(x.path || x)).join("<br>")}</div>
        <input type="search" aria-label="筛选模型" placeholder="筛选模型名称或类别">
        <div class="modelList"><details open><summary>已识别 · ${files.length}</summary>${rows(files)}</details>
        <details ${m.incompatible_dit?.length ? "open" : ""}><summary>不兼容 · ${m.incompatible_dit?.length || 0}</summary>${rows((m.incompatible_dit || []).map((f) => ["底座", f]))}</details></div>`;
      box.querySelector('[data-model-act="recheck"]')?.addEventListener("click", detectModels);
      box.querySelector("input[type=search]")?.addEventListener("input", (e) => {
        const query = e.target instanceof HTMLInputElement ? e.target.value.trim().toLowerCase() : "";
        const modelList = box.querySelector(".modelList");
        if (!modelList) return;
        for (const row of modelList.querySelectorAll(".modelRow")) {
          if (row instanceof HTMLElement) row.hidden = !row.textContent.toLowerCase().includes(query);
        }
        const groups = modelList.querySelectorAll("details");
        for (const group of groups) {
          group.open = query
            ? !!group.querySelector(".modelRow:not([hidden])")
            : group === groups[0];
        }
      });
      mountDownloads(box, data);
      onModelsUpdated();
    } catch (e) {
      box.innerHTML = `<p>无法检测 · ${esc(describeEngineError(e))}</p>
        <p>本画布自带安装入口：在「环境安装」页签点击 01 Tela Studio 的「下载并安装」即可（内置 Studio 0.4.15 与 Tela 0.5.20），无需另找安装包。</p>
        <button data-model-act="setupTab">去「环境安装」安装 Studio</button><button data-model-act="recheck">重试</button>`;
      box.querySelector('[data-model-act="setupTab"]')?.addEventListener("click", () => onSwitchPrefTab(3));
      box.querySelector('[data-model-act="recheck"]')?.addEventListener("click", detectModels);
    }
  }

  async function pollModels() {
    clearTimeout(modelPoll);
    const line = document.querySelector("#downloadProgress");
    let pending = [];
    try {
      const ids = JSON.parse(localStorage.telaPendingModels || "[]");
      if (Array.isArray(ids)) pending = ids;
    } catch {
      localStorage.removeItem("telaPendingModels");
    }
    if (!pending.length && !line) return;
    try {
      const task = await api("/t/api/task");
      if (task.running && task.task_type === "download") {
        const states = {
          installed: "完成",
          pending: "等待",
          failed: "失败",
          cancelled: "取消",
          downloading: "下载中",
          verifying: "校验中",
        };
        const items = task.download_items || [];
        if (line) {
          line.parentElement.dataset.busy = "1";
          const startBtn = document.querySelector("#startModels");
          if (startBtn instanceof HTMLButtonElement) startBtn.disabled = true;
          line.innerHTML = `<b>${esc(task.title)}</b><br>${esc(task.progress_text)} · ${esc(task.elapsed_text)}<progress max="${items.length || 1}" value="${items.filter((i) => i.state === "installed").length}"></progress>${items.map((i) => `${esc(i.name)} · ${esc(states[i.state] || i.state)} ${esc(i.source)}`).join("<br>")}`;
        }
        modelPoll = setTimeout(pollModels, 2500);
      } else if (pending.length || line?.parentElement.dataset.busy === "1") {
        const data = await statusStore.refreshStudio();
        const catalog = data?.models?.catalog;
        if (!Array.isArray(catalog)) {
          localStorage.removeItem("telaPendingModels");
          if (line) line.textContent = "无法读取 Studio 模型清单，请重新检测";
          return;
        }
        const absent = pending.filter(
          (id) => !catalog.some((f) => f.installed && f.id === id),
        );
        localStorage.removeItem("telaPendingModels");
        const msg = absent.length
          ? `还有 ${absent.length} 项未就绪，可切换下载源重试。${task.last_error || ""}`
          : "下载完成，模型已加入工作流选项。";
        const prefsDialog = document.querySelector("#preferences");
        if (document.querySelector("#modelCheck") && prefsDialog instanceof HTMLDialogElement && prefsDialog.open) {
          await detectModels();
          const p = document.querySelector("#downloadProgress");
          if (p) p.textContent = msg;
        }
        onModelsUpdated(msg);
      }
    } catch (e) {
      if (line) line.textContent = "暂时无法读取进度 · " + describeEngineError(e);
      if (pending.length) modelPoll = setTimeout(pollModels, 6000);
    }
  }

  return { inspectSystem, detectModels, pollModels };
}
