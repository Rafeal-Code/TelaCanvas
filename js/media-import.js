// Keep File objects out of board snapshots and backups. Only failed items
// survive a completed attempt, with their original slots in the selection.
export function importProblem(error) {
  if (error?.status === 413) return "文件过大，请选择较小的文件。";
  if (error?.offline) return "请检查画布和 Studio 连接后重试。";
  if (error?.status >= 500) return "导入服务暂不可用，请稍后重试。";
  if (error?.status === 415 || error?.status === 400) return "文件无法读取，请检查格式或重新选择。";
  return "没有收到可用的素材，请重试或重新选择。";
}

// Mie history binds a file node to one specific preview. A new file cannot
// inherit that attempt, but a refreshed library URL for the same file can.
export function replaceFileMedia(node, { path, url }) {
  const identity = value => {
    if (typeof value !== "string") return "";
    const normalized = value.replaceAll("\\", "/");
    return /^(?:[a-z]:\/|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized;
  };
  if (!path || identity(path) !== identity(node.path)) {
    delete node.result;
    delete node.sourceUrl;
  }
  Object.assign(node, { path, url });
}

export function linkImportedFile(target, siblings, position, id) {
  const next = siblings.slice(position + 1).find(other => target.links.includes(other));
  if (next) target.links.splice(target.links.indexOf(next), 0, id);
  else target.links.push(id);
}

export function createMediaImports({ store, upload, commit, refresh, notify }) {
  const batches = new Map();
  let nextId = 0;

  function destination(batch) {
    // Undo replaces the board object in the same slot. Reload replaces the DB.
    const board = batch.db === store.db && batch.db.boards[batch.index];
    if (!board) return null;
    const target = board.nodes.find(n => n.id === batch.anchorId);
    if (batch.anchorId && target?.k !== batch.kind) return null;
    if (batch.kind === "file" && (target.path !== batch.path || target.url !== batch.url)) return null;
    return { board, target };
  }

  function remove(id) {
    batches.delete(id);
    refresh();
  }

  async function run(batch) {
    if (!batch || batch.busy || batch.index !== store.db.index) return;
    batch.busy = true;
    refresh();
    const results = [];
    const failed = [];
    let problem = "";
    for (const item of batch.items) {
      if (!destination(batch)) break;
      try {
        const { path, url } = await upload(item.file);
        if (typeof path !== "string" || !path.trim() || typeof url !== "string" || !url.trim()) {
          throw Error("missing media");
        }
        results.push({ i: item.i, path, url });
      } catch (error) {
        failed.push(item);
        problem ||= importProblem(error);
      }
      if (!batches.has(batch.id)) return;
    }
    const dest = destination(batch);
    if (!dest) {
      remove(batch.id);
      return notify("导入位置已更改，未添加素材，请重新选择");
    }
    if (results.length) {
      commit(batch, dest, results);
      // A successful first slot may itself have replaced the destination.
      batch.path = dest.target?.path;
      batch.url = dest.target?.url;
    }
    batch.busy = false;
    if (!failed.length) {
      remove(batch.id);
      notify("已导入 " + (results.length === 1 ? batch.items[0].file.name : results.length + " 项素材"));
      return;
    }
    batch.items = failed;
    batch.problem = problem;
    refresh();
    if (store.current !== dest.board) notify("「" + dest.board.title + "」有素材未导入，请切回该画布重试");
  }

  function supersede(anchor) {
    if (anchor?.k !== "file") return;
    for (const prior of batches.values()) {
      if (prior.index === store.db.index && prior.anchorId === anchor.id) remove(prior.id);
    }
  }

  return {
    supersede,
    start(anchor, files, placement) {
      if (!files.length) return;
      const { db } = store;
      supersede(anchor);
      const batch = {
        id: ++nextId, db, index: db.index, placement,
        anchorId: anchor?.id, kind: anchor?.k, path: anchor?.path, url: anchor?.url,
        siblings: [], items: files.map((file, i) => ({ file, i })),
      };
      batches.set(batch.id, batch);
      return run(batch);
    },
    retry: id => run(batches.get(id)),
    dismiss: remove,
    clear() {
      batches.clear();
      refresh();
    },
    issues: () => Array.from(batches.values()).filter(b => b.index === store.db.index),
  };
}
