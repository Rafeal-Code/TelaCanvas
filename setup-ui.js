function seedOutput(n) {
  const p = n.p,
    source = get(n.links[0]),
    media = source && el(source)?.querySelector("video");
  let w = media?.videoWidth,
    h = media?.videoHeight,
    prefix = "输入";
  if (!w || !h) {
    const a = source?.p || {};
    const size =
      (a.latent_upscaler &&
        a.latent_upscaler !== "off" &&
        a.latent_upscaler_size) ||
      (a.mp === "custom"
        ? a.size
        : studio.video_size_map?.[Number(a.mp) === 2 ? "2.0" : a.mp]?.[
            a.aspect
          ]);
    [w, h] = String(size || "")
      .split("x")
      .map(Number);
    prefix = "上游";
    if (!w || !h) {
      [w, h] = (a.aspect || get(source?.links[0])?.p.aspect || "")
        .split(":")
        .map(Number);
      prefix = "画幅";
    }
    if (!w || !h) {
      w = 16;
      h = 9;
      prefix = "示例";
    }
  }
  const side = Math.floor(p.resolution),
    limit = Number(p.max_resolution);
  if (!(side > 0)) return "请设置有效的输出短边";
  const long = Math.floor((side * Math.max(w, h)) / Math.min(w, h));
  let [x, y] = w >= h ? [long, side] : [side, long];
  const capped = limit > 0 && long > limit;
  if (capped) {
    x = Math.round((x * limit) / long);
    y = Math.round((y * limit) / long);
  }
  x -= x % 2;
  y -= y % 2;
  const tier = Math.min(x, y);
  return (
    (prefix === "示例"
      ? "以 16:9 为例"
      : prefix + " " + w + (prefix === "画幅" ? ":" : " × ") + h) +
    " → 预计 " +
    x +
    " × " +
    y +
    " 像素" +
    (capped
      ? " · 已限制长边"
      : tier >= 2160
        ? " · 4K 级"
        : tier >= 1440
          ? " · 1440p 级"
          : tier >= 1080
            ? " · 1080p 级"
            : tier >= 720
              ? " · 720p 级"
              : "")
  );
}
document.addEventListener(
  "loadedmetadata",
  (event) => {
    const card = event.target.closest?.("#cards article");
    if (card)
      B.nodes
        .filter((n) => n.k === "seedvr" && n.links.includes(card.id))
        .forEach(syncPixels);
  },
  true,
);

let setupPoll, modelPoll;
async function inspectSystem() {
  const panel = $("#setupPanel");
  panel.innerHTML = "<p>正在检查本机环境与服务…</p>";
  try {
    const [d, s, m, c] = await Promise.all([
      api("/setup/check"),
      api("/t/api/status").catch(() => null),
      api("/m/api/health").catch(() => null),
      api("/c/system_stats").catch(() => null),
    ]);
    if (!panel.isConnected) return;
    const env = s?.environment || {},
      driver = env.driver || {},
      gpus = env.gpus?.length ? env.gpus : d.gpu;
    const row = (label, ok, value) =>
      `<div class="checkLine"><b>${esc(label)}</b><span class="${ok ? "pass" : "attention"}">${ok ? "✓" : "!"}</span><span>${esc(value)}</span></div>`;
    const supported =
      /AMD64|x86_64/i.test(d.arch) && d.os.startsWith("Windows");
    const card = (k, title, version, ok, desc) => {
      const status = d.packages[k],
        installable = ["new", "resume"].includes(status) && !ok;
      return `<div class="pkg"><b>${title}</b><small>${version}</small><p>${desc}</p><strong>${ok ? "已连接" : status === "occupied" ? "存在同名目录，已保护" : status === "present" ? "已安装，服务未就绪" : status === "resume" ? "上次未完成" : "待安装"}</strong>
 ${installable ? `<button class="dark" onclick="installBackend('${k}')" ${!supported || !d.writable || d.install.running || (k === "mie" && !s) ? "disabled" : ""}>${status === "resume" ? "继续安装" : "下载并安装"}</button>` : ok ? "" : "<small>检查启动日志和端口后重新启动画布</small>"}</div>`;
    };
    const gpuText = gpus
      .map(
        (g) =>
          g.name +
          " · " +
          (g.vram_total_gb ?? g.total) +
          " GB 显存 · 驱动 " +
          (g.driver_version || g.driver),
      )
      .join(" / ");
    const ramNote =
      d.ram < 32 ? " · 内存紧张时优先 INT4 并关闭其他生成任务" : "";
    const badPorts = [
      [17860, s],
      [17870, m],
      [8191, c],
    ]
      .filter(([p, v]) => d.ports[p] && !v)
      .map(([p]) => p);
    const missing = [17889, 17890, 17891, 17892].filter((p) => !d.ports[p]);
    const warns = [...(m?.warnings || [])];
    if (
      c?.devices?.length &&
      !c.devices.some((device) => device.type === "cuda")
    )
      warns.push("ComfyUI 未识别 CUDA 显卡");
    if (
      s &&
      !m &&
      gpus.length &&
      gpus.every((g) => parseInt(g.driver_version || g.driver) < 580)
    )
      warns.push("当前驱动可能不支持 CUDA 13，建议先升级 NVIDIA 驱动");
    if (!m?.engine?.ok) warns.push("未确认 Mie 独立引擎");
    if (!m?.comfy?.ok) warns.push("等待 ComfyUI 8191");
    panel.innerHTML = `<div class="setupTop"><b>本机环境</b><button onclick="inspectSystem()">重新检测</button></div>
 ${row("系统", supported, d.os + " · " + d.arch + " · Python " + d.python + (supported ? "" : " · 安装器仅支持 Windows x64"))}
 ${row("显卡", gpus.length && driver.driver_ok !== false && gpus.every((g) => g.cc_supported !== false), (gpuText || "未读到 NVIDIA 显卡，请检查硬件和驱动。仍可编辑画布") + (driver.driver_warn || "") + (gpus.some((g) => g.cc_supported === false) ? " · 此 GPU 算力不受当前引擎支持" : ""))}
 ${row("内存", d.ram >= 32, d.freeRam + " / " + d.ram + " GB 可用" + (env.commit_avail_gb != null ? " · 可提交 " + env.commit_avail_gb + " GB" : "") + ramNote)}
 ${row("安装盘", d.writable && d.free >= 12, d.root + " · 剩余 " + d.free + " GB" + (!d.writable ? " · 请选择可写目录" : d.free < 12 ? " · 请清理空间" : ""))}
 ${row("Tela", env.tela_exe_ok && env.cublas_ok, s ? "引擎 " + (env.engine || "未识别") + (env.cublas_ok ? " · CUDA 运行库就绪" : " · 缺少 " + (env.cuda_missing_dlls?.join("、") || "CUDA 运行库")) : "未连接 Studio 17860，安装或启动后复检")}
 ${row("Mie", m?.ok && !warns.length, warns.join(" · ") || "工作台、ComfyUI 与引擎已连接")}
 ${row("视频工具", d.tools.ffmpeg && d.tools.ffprobe, d.tools.ffmpeg && d.tools.ffprobe ? "FFmpeg、FFprobe 已加入 PATH" : "请将 FFmpeg 和 FFprobe 加入 PATH，以支持读片和剪辑")}
 ${row("画布服务", !missing.length && !badPorts.length, [missing.length ? "未连接 " + missing.join("、") : "", badPorts.length ? "端口有响应但接口异常 " + badPorts.join("、") + "，请检查是否被占用" : ""].filter(Boolean).join(" · ") || "素材、工具和导演服务在线")}
 ${d.missing?.length ? row("本地缺项", false, d.missing.join("、") + "。外部服务已连接时可忽略相应目录。") : ""}
 <small>可选组件 · Blender ${d.tools.blender ? "已在 PATH" : "未在 PATH 检出"} · 独立 SeedVR2 ${d.ports[8192] ? "8192 已监听" : d.seed ? "未运行，按需启动" : "未配置（可改用 Studio 原生超分）"}</small>
 <div class="setupTop"><b>安装生成后端</b><select aria-label="安装渠道" id="pkgSource" onchange="localStorage.pkgSource=this.value">${options({ mirror: "国内镜像", direct: "官方直连" }, localStorage.pkgSource || "mirror")}</select></div>
 <div class="pkgGrid">${card("studio", "01　Tela Studio", "Studio 0.4.15 · Tela 0.5.20", !!s, "基础生成与模型管理。预留 4 GB，模型另计。")}${card("mie", "02　Mie 二阶段", "ComfyUI 0.43 · Mie 0.19", !!m, "可选。先连接 Studio，共用模型目录。预留 12 GB，需兼容 CUDA 13 的驱动。")}</div>
 <div id="installProgress" role="status"></div>
 <small>直连使用 GitHub、PyPI 和 PyTorch。镜像使用 gh-proxy.com、阿里云 PyPI 和南京大学 PyTorch 镜像。安装包通过 SHA-256 校验，依赖装在独立环境中。</small>
 <div class="setupTop"><button onclick="prefTab(2)">进入模型下载</button><a href="https://www.nvidia.com/drivers/" target="_blank" rel="noopener">显卡驱动 ↗</a><a href="https://ffmpeg.org/download.html" target="_blank" rel="noopener">FFmpeg ↗</a></div>`;
    pollInstall(d.install);
  } catch (e) {
    panel.innerHTML = `<p>${esc(e.message)}</p><button onclick="inspectSystem()">重新检测</button>`;
  }
}
async function pollInstall(status) {
  clearTimeout(setupPoll);
  const line = $("#installProgress");
  if (!line) return;
  line.textContent = status.message;
  if (status.running)
    setupPoll = setTimeout(async () => {
      try {
        const next = await api("/setup/progress");
        if (!next.running) {
          refresh();
          await inspectSystem();
        } else pollInstall(next);
      } catch {
        line.textContent = "与安装服务失去连接，请重新检测";
      }
    }, 1800);
}
async function installBackend(kind) {
  const source = $("#pkgSource").value;
  if (
    !confirm(
      "下载并安装 " +
        (kind === "studio"
          ? "Tela Studio 和 Tela 引擎"
          : "Mie 工作台、引擎、ComfyUI 和 CUDA 版 PyTorch") +
        "？\n将在画布同级目录创建独立环境，安装第三方依赖并启动本地服务。不会下载模型权重。",
    )
  )
    return;
  const buttons = document.querySelectorAll(".pkg button");
  buttons.forEach((b) => (b.disabled = true));
  try {
    pollInstall(await api("/setup/install", { kind, source }));
  } catch (e) {
    $("#installProgress").textContent = e.message;
    buttons.forEach((b) => (b.disabled = false));
  }
}
const modelSources = {
  auto: "自动选源",
  huggingface: "直连 · Hugging Face",
  hf_mirror: "镜像 · HF-Mirror",
  modelscope: "国内 · ModelScope",
};
function mountDownloads(box, data) {
  const catalog = data.models.catalog,
    missing = catalog.filter((f) => !f.installed);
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
  const ref = ["dit_ref2va_int4", "lora_pika_ref2va_6step"],
    fl = ["dit_fl2va_int4", "lora_lightx2v_fl2va_8step"],
    up = "latent_upscaler_3d_conv";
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
  const list = box.querySelector(".modelList");
  list.lastElementChild.remove();
  const selected = new Set();
  const hub = document.createElement("div");
  hub.id = "downloadHub";
  box.querySelector("input[type=search]").before(hub);
  hub.innerHTML = `<div class="setupTop"><b>下载模型</b><select id="modelSource" aria-label="模型下载源">${options(modelSources, localStorage.modelSource || "auto")}</select></div>
 <div class="bundles">${Object.keys(presets)
   .map((t) => `<button>${t}</button>`)
   .join("")}</div>
 <details><summary>单独选择模型 · ${missing.length} 项未安装</summary>
 <input aria-label="搜索待下载模型" placeholder="搜索名称、文件名或精度" type="search">
 <div class="pendingModels">${missing.map((f) => `<label><input type="checkbox" value="${esc(f.id)}" ${f.id.includes("nvfp4") && cc && cc < 120 ? "disabled" : ""}><span>${esc(f.name)}${f.id.includes("nvfp4") && cc && cc < 120 ? " · 当前显卡不支持" : ""}<small>${esc(f.filename)}</small></span><span>${esc(f.size_gb)} GB</span></label>`).join("")}</div></details>
 <div class="setupTop"><span id="downloadSize"></span><button class="dark" id="startModels">下载所选</button></div>
 <div id="downloadProgress" role="status"></div>`;
  const checks = [...hub.querySelectorAll("input[type=checkbox]")],
    go = hub.querySelector("#startModels"),
    source = hub.querySelector("select");
  source.onchange = () => (localStorage.modelSource = source.value);
  const selectedFiles = () => missing.filter((f) => selected.has(f.id));
  function update() {
    const size = selectedFiles().reduce((sum, f) => sum + (+f.size_gb || 0), 0),
      low = data.modelFree != null && size + 1 > data.modelFree;
    hub.querySelector("#downloadSize").textContent =
      `已选 ${selected.size} 项 · 约 ${size.toFixed(2)} GB` +
      (data.modelFree != null
        ? " · 剩余 " + data.modelFree + " GB"
        : " · 请先在原生设置选择模型目录") +
      (low ? " · 空间不足" : "");
    go.disabled =
      !selected.size ||
      low ||
      data.modelFree == null ||
      hub.dataset.busy === "1";
    for (const c of checks) c.checked = selected.has(c.value);
  }
  hub.querySelector("input[type=search]").oninput = (e) => {
    for (const c of checks)
      c.parentElement.hidden = !c.parentElement.textContent
        .toLowerCase()
        .includes(e.target.value.trim().toLowerCase());
  };
  for (const c of checks)
    c.onchange = () => {
      if (c.checked) selected.add(c.value);
      else selected.delete(c.value);
      update();
    };
  hub.querySelectorAll(".bundles button").forEach(
    (b) =>
      (b.onclick = () => {
        selected.clear();
        const ids = presets[b.textContent];
        for (const f of missing) if (ids.includes(f.id)) selected.add(f.id);
        hub
          .querySelectorAll(".bundles button")
          .forEach((i) => i.setAttribute("aria-pressed", i === b));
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
      }),
  );
  go.onclick = async () => {
    const ids = [...selected],
      src = source.value;
    if (
      !confirm(
        "使用 " +
          modelSources[src] +
          " 下载到 " +
          data.models.models_dir +
          "？\n" +
          hub.querySelector("#downloadSize").textContent +
          "\n" +
          selectedFiles()
            .map((f) => f.name)
            .join("\n") +
          "\nStudio 将保存本次下载源，并可能补装下载依赖、CUDA 运行库和 FFmpeg。",
      )
    )
      return;
    go.disabled = true;
    try {
      const result = await api("/setup/models", { ids, source: src });
      if (result.skipped) {
        toast("已安装，正在刷新");
        return detectModels();
      }
      localStorage.telaPendingModels = JSON.stringify(ids);
      await pollModels();
    } catch (e) {
      hub.querySelector("#downloadProgress").textContent = e.message;
      update();
    }
  };
  update();
  pollModels();
}
async function pollModels() {
  clearTimeout(modelPoll);
  const line = $("#downloadProgress");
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
        $("#startModels").disabled = true;
        line.innerHTML = `<b>${esc(task.title)}</b><br>${esc(task.progress_text)} · ${esc(task.elapsed_text)}<progress max="${items.length || 1}" value="${items.filter((i) => i.state === "installed").length}"></progress>${items.map((i) => esc(i.name) + " · " + esc(states[i.state] || i.state) + " " + esc(i.source)).join("<br>")}`;
      }
      modelPoll = setTimeout(pollModels, 2500);
    } else if (pending.length || line?.parentElement.dataset.busy === "1") {
      const data = await api("/t/api/status");
      const absent = pending.filter(
        (id) => !data.models.catalog.some((f) => f.installed && f.id === id),
      );
      localStorage.removeItem("telaPendingModels");
      studio = data;
      const msg = absent.length
        ? "还有 " +
          absent.length +
          " 项未就绪，可切换下载源重试。" +
          (task.last_error || "")
        : "下载完成，模型已加入工作流选项。";
      if ($("#modelCheck") && $("#preferences").open) {
        await detectModels();
        if ($("#downloadProgress")) $("#downloadProgress").textContent = msg;
      }
      if (
        !panel.hidden &&
        panel.classList.contains("editor") &&
        get(panel.dataset.node)
      )
        details(panel.dataset.node);
      queuePressure(true);
      toast(msg);
    }
  } catch (e) {
    if (line) line.textContent = "暂时无法读取进度 · " + e.message;
    if (pending.length) modelPoll = setTimeout(pollModels, 6000);
  }
}
document.addEventListener("DOMContentLoaded", () => {
  if (localStorage.telaPendingModels) pollModels();
});
