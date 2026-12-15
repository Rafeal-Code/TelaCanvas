import { currentTakeIndex, takeList, takeSettings } from "./takes.js";

// A dialog only mounts the selected pair, even for a long stack of videos.
export function compareTakes(node, { mediaHtml, esc, labels, apply, blocked }) {
  const list = takeList(node);
  if (!list.length) return;
  const current = currentTakeIndex(node);
  const dialog = document.createElement("dialog");
  dialog.className = "takeCompare";
  dialog.setAttribute("aria-labelledby", "takeTitle");
  dialog.innerHTML = '<div class="title"><strong id="takeTitle"></strong><div class="sp"></div>' +
    '<button aria-label="关闭" data-action="close-dialog">关闭</button></div>' +
    '<div class="takePanes"></div><table aria-label="版本参数"></table><small role="status"></small>';
  dialog.querySelector("strong").textContent = list.length > 1 ? "比较版本" : "生成版本";
  const status = dialog.querySelector("small");
  status.textContent = blocked() ? "任务进行中，结束后可切换版本或复用参数。" :
    "切换版本不会改动剪辑台指定的版本。复用只更新已记录的参数，不启动生成。";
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
      if (key === "seed" && v === -1) return "随机";
      if (typeof v === "boolean") return v ? "是" : "否";
      if (Array.isArray(v)) return v.map(x => x.file + " × " + x.strength + " · " + x.mode).join("、") || "无";
      return v;
    };
    const rows = [...keys].map(k => {
      const different = params.length > 1 && JSON.stringify(params[0][k]) !== JSON.stringify(params[1][k]);
      return '<tr' + (different ? ' class="changed"' : "") + '><th scope="row">' +
        esc(labels[k] || k) + "</th>" + params.map(p => "<td>" + esc(value(k, p[k])) + "</td>").join("") + "</tr>";
    });
    const table = dialog.querySelector("table");
    table.hidden = !rows.length;
    table.innerHTML = "<thead><tr><th>参数</th>" +
      selected.map(i => '<th scope="col">第 ' + (i + 1) + " 版</th>").join("") + "</tr></thead><tbody>" +
      rows.join("") + "</tbody>";
  }
  function pane(start) {
    const side = selected.length;
    const column = document.createElement("section");
    const selector = document.createElement("select");
    selector.setAttribute("aria-label", "版本 " + (start === current ? "A" : "B"));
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
        '<div class="takeChoices"><button class="dark">' + (index === current ? "当前版本" : "使用此版") +
        "</button><button>复用参数</button></div>" +
        (disconnected ? "<small>缺少原会话，无法接高清重建。</small>" : "") +
        (item.verdict ? "<p>" + esc(item.verdict) + "</p>" : "") +
        (hasSettings ? "" : "<small>此版本未记录参数。</small>");
      const preview = content.querySelector(".takePreview");
      preview.firstElementChild?.addEventListener("error", () => {
        preview.textContent = "暂时无法预览，请检查文件和服务";
      });
      const [select, reuse] = content.querySelectorAll("button");
      select.disabled = index === current || blocked();
      reuse.disabled = !hasSettings || blocked();
      select.onclick = () => commit(index, false);
      reuse.onclick = () => commit(index, true);
    }
    selector.onchange = paint;
    paint();
    column.append(selector, content);
    dialog.querySelector(".takePanes").append(column);
  }
  pane(current);
  if (list.length > 1) pane(current > 0 ? current - 1 : 1);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}
