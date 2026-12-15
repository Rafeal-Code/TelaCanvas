import { currentTakeIndex, takeList, takeSettings } from "./takes.js";

// A dialog only mounts the selected pair, even for a long stack of videos.
export function compareTakes(node, { mediaHtml, esc, labels, apply, blocked }) {
  const list = takeList(node);
  if (!list.length) return;
  const current = currentTakeIndex(node);
  const dialog = document.createElement("dialog");
  dialog.className = "takeCompare";
  dialog.setAttribute("aria-labelledby", "takeTitle");
  dialog.innerHTML = '<div class="title"><strong id="takeTitle"></strong>' +
    '<span class="takeSummary" aria-live="polite"></span><div class="sp"></div>' +
    '<button aria-label="关闭" title="关闭 (Esc)" data-action="close-dialog">×</button></div>' +
    '<div class="takePanes"></div><small role="status"></small>' +
    '<div class="takeHeading"><strong>生成参数</strong>' +
    '<button aria-pressed="false">仅看差异</button></div>' +
    '<table aria-label="版本参数"></table>';
  dialog.querySelector("strong").textContent = list.length > 1 ? "比较版本" : "生成版本";
  const heading = dialog.querySelector(".takeHeading");
  const filter = heading.querySelector("button");
  const summary = dialog.querySelector(".takeSummary");
  filter.onclick = () => filter.setAttribute("aria-pressed", String(filter.getAttribute("aria-pressed") !== "true"));
  const status = dialog.querySelector("small");
  status.textContent = blocked() ? "任务进行中，结束后可切换版本或复用参数。" :
    "剪辑台未指定版本的片段会跟随切换，已指定的保持原版。复用参数不会启动生成。";
  function commit(index, reuse) {
    if (blocked() || takeList(node).length !== list.length) {
      status.textContent = "任务或版本已变化，请稍后重新打开。";
      return;
    }
    dialog.close();
    apply(index, reuse);
  }
  const selected = [];
  function compareControls() {
    const params = selected.map(i => takeSettings(list[i]));
    const keys = new Set(params.flatMap(p => Object.keys(p)));
    const value = (key, v) => {
      if (v === undefined) return "未记录";
      if (v === "") return "空值";
      if (key === "seed" && v === -1) return "随机";
      if (typeof v === "boolean") return v ? "是" : "否";
      if (Array.isArray(v)) return v.map(x => x.file + " × " + x.strength + " · " + x.mode).join("、") || "无";
      return String(v);
    };
    let differences = 0;
    const rows = [...keys].map(k => {
      const cells = params.map(p => value(k, p[k]));
      const different = cells.length > 1 && cells[0] !== cells[1];
      if (different) differences++;
      return '<tr' + (different ? ' class="changed"' : "") + '><th scope="row">' +
        esc(labels[k] || k) + "</th>" + cells.map(text => "<td>" + esc(text) + "</td>").join("") + "</tr>";
    });
    const table = dialog.querySelector("table");
    table.hidden = !rows.length;
    heading.toggleAttribute("hidden", table.hidden);
    filter.hidden = !differences || differences === rows.length;
    if (filter.hidden) filter.setAttribute("aria-pressed", "false");
    summary.textContent = list.length === 1 ? "" : selected[0] === selected[1] ? "已选择同一版" :
      !rows.length ? "未记录参数" : differences ? differences + " 项参数不同" : "已记录的参数相同";
    table.innerHTML = "<thead><tr><th>参数</th>" +
      selected.map((i, side) => '<th scope="col">' + (side ? "B" : "A") + " · 第 " + (i + 1) + " 版</th>").join("") + "</tr></thead><tbody>" +
      rows.join("") + "</tbody>";
  }
  function pane(start) {
    const side = selected.length;
    const column = document.createElement("section");
    const selector = document.createElement("select");
    const label = document.createElement("label");
    label.textContent = side === 0 ? "A" : "B";
    selector.setAttribute("aria-label", "版本 " + label.textContent);
    selector.autofocus = side === (list.length === 1 ? 0 : 1);
    label.append(selector);
    list.forEach((_, i) => selector.add(new Option("第 " + (i + 1) + " 版" + (i === current ? " · 当前" : ""), String(i))));
    selector.value = String(start);
    const content = document.createElement("div");
    function paint() {
      const index = Number(selector.value);
      const item = list[index];
      const params = takeSettings(item);
      selected[side] = index;
      compareControls();
      const hasSettings = Object.keys(params).length > 0;
      const media = item.url && mediaHtml(item.url);
      const disconnected = node.k === "mie" && !item.source && !(index === current && node.result?.attempt_id);
      content.innerHTML = '<div class="takePreview">' + (media || "此版本未记录预览地址") + "</div>" +
        '<div class="takeChoices"><button>' + (index === current ? "当前版本" : "使用此版") +
        "</button><button>复用参数</button></div>" +
        (disconnected ? "<small>缺少原会话，无法接高清重建。</small>" : "") +
        (item.verdict ? "<p>" + esc(item.verdict) + "</p>" : "") +
        (hasSettings ? "" : "<small>此版本未记录参数。</small>");
      const preview = content.querySelector(".takePreview");
      const image = preview.querySelector("img");
      if (image) image.alt = "第 " + (index + 1) + " 版预览";
      preview.firstElementChild?.addEventListener("error", () => {
        preview.textContent = "暂时无法预览，请检查文件和服务";
      });
      const [select, reuse] = content.querySelectorAll("button");
      select.disabled = index === current || blocked();
      const suffix = " · 第 " + (index + 1) + " 版";
      select.setAttribute("aria-label", select.textContent + suffix);
      reuse.setAttribute("aria-label", reuse.textContent + suffix);
      reuse.disabled = !hasSettings || blocked();
      select.onclick = () => commit(index, false);
      reuse.onclick = () => commit(index, true);
    }
    selector.onchange = paint;
    paint();
    column.append(label, content);
    dialog.querySelector(".takePanes").append(column);
  }
  pane(current);
  if (list.length > 1) pane(current > 0 ? current - 1 : 1);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}
