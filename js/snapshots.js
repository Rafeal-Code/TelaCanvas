import { createBackup } from "./persistence.js";

export function createSnapshotPanel({ api, modalStart, actionBtn, toast, appendBackup, isBoardWriter, getDb }) {
  let timer;
  let savedDay = "";
  let retryAfter = 0;

  // Batch typing and polling. The host checks the day again across tabs and restarts.
  function schedule() {
    if (timer || Date.now() < retryAfter || savedDay === new Date().toDateString()) return;
    timer = setTimeout(async () => {
      try {
        if (!isBoardWriter()) return;
        await api("/backups?auto=1", createBackup(getDb()));
        savedDay = new Date().toDateString();
      } catch {
        retryAfter = Date.now() + 60000;
        toast("自动备份失败 · 浏览器存档仍在，请在画布菜单导出 JSON");
      } finally {
        timer = null;
      }
    }, 2000);
  }

  async function open() {
    const dialog = modalStart("archiveDialog", "本机备份与恢复",
      '<p>每天首次保存后自动备份画布和素材路径，媒体文件需另存。恢复时会添加副本，原画布保持不变。</p>' +
      '<div class="archiveActions"><p role="status">正在读取备份…</p>' +
      actionBtn("save-snapshot", "立即备份", "download") + '</div><div class="snapshots"></div>');
    const status = dialog.querySelector('[role="status"]');
    const list = dialog.querySelector(".snapshots");
    const save = dialog.querySelector('[data-action="save-snapshot"]');
    save.disabled = !isBoardWriter();

    async function refresh(message = "") {
      try {
        const rows = await api("/backups");
        list.replaceChildren();
        for (const row of rows) {
          const button = document.createElement("button");
          const time = new Date(row.time).toLocaleString("zh-CN", { hour12: false });
          const label = document.createElement("span");
          label.textContent = time + (row.auto ? " · 自动" : " · 手动");
          button.append(label, "恢复副本");
          button.onclick = async () => {
            if (!confirm("将这份备份追加到画布列表？已有画布会保留，恢复的任务不会自动启动下游。")) return;
            button.disabled = true;
            try {
              const data = await api("/backups/" + encodeURIComponent(row.id));
              if (!dialog.open || !list.contains(button)) return;
              appendBackup(data);
              dialog.close();
            } catch {
              status.textContent = "无法恢复这份备份，请检查文件或选择其他备份。";
              button.disabled = false;
            }
          };
          list.append(button);
        }
        status.textContent = message || (rows.length ? "选择要恢复的版本" : "还没有本机备份");
      } catch {
        status.textContent = "无法读取备份，请检查画布服务是否已启动。";
      }
    }

    save.onclick = async () => {
      if (!isBoardWriter()) return;
      save.disabled = true;
      status.textContent = "正在备份…";
      try {
        await api("/backups", createBackup(getDb()));
        await refresh("已备份到本机");
      } catch {
        status.textContent = "备份失败，请检查磁盘空间和目录权限，或导出 JSON。";
      } finally {
        save.disabled = !isBoardWriter();
      }
    };
    await refresh();
  }

  return { open, schedule };
}
