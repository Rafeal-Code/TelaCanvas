// Canvas persistence helpers: storage writes, save-state labels, and JSON backup.
// DOM-free so save failures and restores can be exercised in Node.

export const BACKUP_KIND = "tela-canvas-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_NOTE =
  "仅备份画布结构、节点参数和素材引用路径，不包含图片、视频、音频等媒体文件。";

export function writeBoards(storage, db) {
  try {
    storage.setItem("telaBoards", JSON.stringify(db));
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

export function saveLabel(savedAt = 0) {
  if (!savedAt) return "本地保存";
  const date = new Date(savedAt);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `已保存 ${hh}:${mm}`;
}

export function createBackup(db, now = Date.now()) {
  return {
    app: "TelaCanvas",
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    note: BACKUP_NOTE,
    index: db.index || 0,
    boards: structuredClone(db.boards),
  };
}

function invalid(message) {
  return { ok: false, error: message };
}

export function parseBackup(raw) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return invalid("不是有效的 JSON 文件");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return invalid("备份内容不是画布对象");
  }
  if (data.kind !== BACKUP_KIND) {
    return invalid("不是 Tela 画布备份，未找到匹配的 kind");
  }
  if (!Array.isArray(data.boards) || !data.boards.length) {
    return invalid("备份中没有画布");
  }
  const boards = [];
  for (const [index, board] of data.boards.entries()) {
    const label = `第 ${index + 1} 个画布`;
    if (!board || typeof board !== "object" || !Array.isArray(board.nodes)) {
      return invalid(`${label}缺少节点列表`);
    }
    for (const node of board.nodes) {
      if (
        !node ||
        typeof node !== "object" ||
        typeof node.id !== "string" ||
        typeof node.k !== "string" ||
        !Array.isArray(node.links)
      ) {
        return invalid(`${label}含无法识别的节点`);
      }
    }
    boards.push({
      ...structuredClone(board),
      title: String(board.title || `导入画布 ${index + 1}`),
      x: Number.isFinite(board.x) ? board.x : 0,
      y: Number.isFinite(board.y) ? board.y : 0,
      z: Number.isFinite(board.z) && board.z > 0 ? board.z : 1,
      nodes: board.nodes.map((node) => ({
        ...structuredClone(node),
        links: [...node.links],
        p: node.p && typeof node.p === "object" ? node.p : {},
        x: Number.isFinite(node.x) ? node.x : 0,
        y: Number.isFinite(node.y) ? node.y : 0,
      })),
    });
  }
  return { ok: true, boards, exportedAt: data.exportedAt || "" };
}
