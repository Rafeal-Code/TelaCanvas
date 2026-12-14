// 镜头版本（take）栈：纯函数、零依赖、不抛异常。
// 生成节点的 takes 记录每一版产物，path/url 始终镜像当前 take；
// 旧画布只有 path/url 时按「单 take」兜底，既有读取方无需改动。

const text = (v) => typeof v === "string" && v !== "";

function isTake(v) {
  return Boolean(v) && typeof v === "object" && (text(v.path) || text(v.url));
}

function legacyTake(node) {
  return { path: node?.path || "", url: node?.url || "", at: null };
}

// 写入前的归一：补齐 takes、剔除坏条目、把旧画布的 path 提升为第 1 版。
function ensureTakes(node) {
  if (!node || typeof node !== "object") return null;
  if (!Array.isArray(node.takes)) node.takes = [];
  node.takes = node.takes.filter(isTake);
  if (!node.takes.length && (text(node.path) || text(node.url))) {
    node.takes.push(legacyTake(node));
  }
  return node.takes;
}

// 只读取值：不修改节点，缺省时不凭空创建 takes。
export function takeList(node) {
  const raw = Array.isArray(node?.takes) ? node.takes.filter(isTake) : [];
  if (raw.length) return raw;
  return text(node?.path) || text(node?.url) ? [legacyTake(node)] : [];
}

export function takeCount(node) {
  return takeList(node).length;
}

export function currentTakeIndex(node) {
  const list = takeList(node);
  if (!list.length) return -1;
  const i = node?.take;
  return Number.isInteger(i) && i >= 0 && i < list.length ? i : 0;
}

// index 非法（缺省、越界、非整数）时退回当前 take；没有产物时返回 null。
export function resolveTake(node, index) {
  const list = takeList(node);
  if (!list.length) return null;
  const i =
    Number.isInteger(index) && index >= 0 && index < list.length ? index : currentTakeIndex(node);
  return { ...list[i], index: i };
}

export function takeVerdict(node, index) {
  const take = resolveTake(node, index);
  return text(take?.verdict) ? take.verdict : "";
}

// 产物完成时追加一版（旧画布的 path 会先落成第 1 版），并镜像 path/url。
export function pushTake(node, entry) {
  const list = ensureTakes(node);
  if (!list || !entry || typeof entry !== "object") return null;
  const path = text(entry.path) ? entry.path : "";
  const url = text(entry.url) ? entry.url : "";
  if (!path && !url) return null;
  const take = { path, url, at: Number.isFinite(entry.at) ? entry.at : Date.now() };
  if (text(entry.time)) take.time = entry.time;
  if (entry.seed !== undefined && entry.seed !== null && entry.seed !== "") take.seed = entry.seed;
  if (text(entry.verdict)) take.verdict = entry.verdict;
  list.push(take);
  node.take = list.length - 1;
  if (path) node.path = path;
  if (url) node.url = url;
  return take;
}

// 切换当前 take；索引非法时不改动任何字段。
export function setTake(node, index) {
  const list = ensureTakes(node);
  if (!list || !Number.isInteger(index) || index < 0 || index >= list.length) return false;
  node.take = index;
  if (text(list[index].path)) node.path = list[index].path;
  if (text(list[index].url)) node.url = list[index].url;
  return true;
}

// 审片结论写在对应 take 上；索引非法时写到当前 take。
export function setTakeVerdict(node, index, verdict) {
  const list = ensureTakes(node);
  if (!list || !list.length) return false;
  const i =
    Number.isInteger(index) && index >= 0 && index < list.length ? index : currentTakeIndex(node);
  if (i < 0) return false;
  const value = typeof verdict === "string" ? verdict.trim() : "";
  if (value) list[i].verdict = value;
  else delete list[i].verdict;
  return true;
}

export function takeRefOf(cut, id) {
  const ref = cut?.takeRefs?.[id];
  return Number.isInteger(ref) ? ref : null;
}

// 剪辑台取片段：形状仍是 {id,start,end}，另带解析后的 path/url/take。
export function clipListWithTakes(cut, getNode) {
  const links = Array.isArray(cut?.links) ? cut.links : [];
  return links.map((id) => {
    let src = null;
    try {
      src = typeof getNode === "function" ? getNode(id) : null;
    } catch {
      src = null;
    }
    const trim = cut?.trims?.[id];
    const take = resolveTake(src, takeRefOf(cut, id));
    return {
      id,
      start: 0,
      ...(trim && typeof trim === "object" ? trim : {}),
      path: take?.path || (text(src?.path) ? src.path : null),
      url: take?.url || (text(src?.url) ? src.url : null),
      take: take ? take.index : -1,
    };
  });
}
