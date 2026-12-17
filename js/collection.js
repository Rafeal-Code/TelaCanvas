// Collection node: one card fans a list of items out to configurable ports.
//
// Storyboard shots are the first consumer, but nothing here is shot-specific:
// ports address items by stable key, never by position, so a later video
// merge/split node can reuse the same model without a second special case.

export const COLLECTION_KIND = "shotset";
export const PORT_LIMIT = { min: 1, max: 12, default: 3 };

export const portId = (index) => `p${index + 1}`;

export function clampPortCount(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return PORT_LIMIT.default;
  return Math.min(PORT_LIMIT.max, Math.max(PORT_LIMIT.min, n));
}

export function isCollection(node) {
  return node?.k === COLLECTION_KIND;
}

export function createCollection(ownerId, x, y, idGen) {
  return {
    id: idGen(),
    k: COLLECTION_KIND,
    x,
    y,
    links: [],
    p: {},
    owner: ownerId,
    createdBy: "storyboard",
    portCount: PORT_LIMIT.default,
    ports: [],
  };
}

export function findCollection(board, ownerId) {
  return board.nodes.find((n) => n.k === COLLECTION_KIND && n.owner === ownerId) || null;
}

// Saved assignments win; empty ports fill in item order. A saved key that no
// longer exists is dropped rather than silently remapped to another shot.
export function collectionPorts(node, items = []) {
  const count = clampPortCount(node.portCount ?? node.ports?.length ?? PORT_LIMIT.default);
  const byKey = new Map(items.map((item) => [item.key, item]));
  const used = new Set();
  const ports = [];
  for (let i = 0; i < count; i++) {
    const id = portId(i);
    const saved = (node.ports || []).find((port) => port.id === id);
    let key = saved && byKey.has(saved.key) ? saved.key : "";
    if (key) used.add(key);
    ports.push({ id, key });
  }
  for (const port of ports) {
    if (port.key) continue;
    const next = items.find((item) => !used.has(item.key));
    if (!next) break;
    port.key = next.key;
    used.add(next.key);
  }
  return ports.map((port) => ({ ...port, item: byKey.get(port.key) || null }));
}

export function applyPorts(node, ports = []) {
  node.ports = ports.map(({ id, key }) => ({ id, key }));
  node.portCount = node.ports.length;
  return node.ports;
}

// Persist auto-filled assignments so later edits keep the same key on the
// same port even if the shot list is reordered.
export function syncCollection(node, items = []) {
  return applyPorts(node, collectionPorts(node, items));
}

export function setPortCount(node, count, items = []) {
  const before = new Set((node.ports || []).map((port) => port.id));
  node.portCount = clampPortCount(count);
  const ports = collectionPorts(node, items);
  applyPorts(node, ports);
  const keep = new Set(ports.map((port) => port.id));
  return { ports, removed: [...before].filter((id) => !keep.has(id)) };
}

export function assignPort(node, id, key, items = []) {
  const ports = collectionPorts(node, items);
  const target = ports.find((port) => port.id === id);
  if (!target) return ports;
  target.key = key;
  applyPorts(node, ports);
  return ports;
}

export function portTargets(board, node, id) {
  return board.nodes.filter(
    (target) => target.port === id && (target.links || []).includes(node.id),
  );
}

// Removing a port must also remove the wire it owned, but keeps the receiving
// node and its prompt so the user never loses generated/manual work.
export function detachPort(board, node, id) {
  const targets = portTargets(board, node, id);
  for (const target of targets) {
    target.links = target.links.filter((from) => from !== node.id);
    delete target.port;
    if (target.sbSource === node.id) {
      delete target.sbSource;
      delete target.sbKey;
    }
  }
  return targets;
}

// Shot media facts are first-class on the shot, so binding a port copies them
// into the video node instead of asking the user to repeat the numbers.
export function shotVideoParams(shot) {
  /** @type {Record<string, any>} */
  const params = { seconds: shot.seconds, aspect: shot.aspect };
  const resolution = String(shot.resolution || "");
  if (/^\d+(?:\.\d+)?$/.test(resolution)) {
    params.mp = resolution;
  } else if (/^\d+x\d+$/i.test(resolution)) {
    params.mp = "custom";
    params.size = resolution.toLowerCase();
  }
  if (shot.mode) params.video_submode = shot.mode;
  return params;
}

export function applyShotToNode(shot, target) {
  if (!target || (target.k !== "video" && target.k !== "mie")) return false;
  if (target.k === "mie") {
    // Mie exposes duration as a frame count at 24 fps (server snap_frames
    // aligns it before execution), while keeping the same aspect field.
    const frames = Math.max(5, Math.round(Number(shot.seconds) * 24) || 120);
    target.p = { ...(target.p || {}), aspect: shot.aspect, frames };
    return true;
  }
  target.p = { ...(target.p || {}), ...shotVideoParams(shot) };
  return true;
}
