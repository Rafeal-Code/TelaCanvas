import { MIE_ORIGIN, STUDIO_ORIGIN } from "./api.js";
import { jobFeedback } from "./job-feedback.js";

export function historyDate(record) {
  const time = record.time;
  return +new Date(typeof time === "number" && time < 1e12 ? time * 1000 : time) || 0;
}

function list(items) {
  if (!Array.isArray(items)) throw Error("历史列表格式不正确");
  return items;
}

function studioRecords(data) {
  return list(data.items).filter(item => item.result_url).map(item => ({
    task: item.kind === "video" ? item.id : null,
    url: STUDIO_ORIGIN + item.result_url,
    path: item.result?.path,
    text: item.prompt,
    label: item.title,
    time: item.created_at,
  }));
}

async function sessionRecords(session, request, projects) {
  if (!session?.id) throw Error("缺少会话编号");
  const data = await request("/m/api/sessions/" + encodeURIComponent(session.id));
  if (data.id && data.id !== session.id) throw Error("会话编号不匹配");
  if (!data.attempts && !data.refines) throw Error("缺少会话记录");
  const attempts = list(data.attempts ?? []);
  const videos = [...attempts, ...list(data.refines ?? [])];
  return videos.filter(item => item.video_url).map(item => ({
    url: MIE_ORIGIN + item.video_url,
    path: projects ? projects.replace(/\/?$/, "/") + item.video_url.slice(7) : "",
    text: data.prompt,
    label: `Mie · ${session.title} ${item.id}`,
    time: item.created,
    result: attempts.includes(item) && item.id ? { session_id: session.id, attempt_id: item.id } : null,
  }));
}

async function mieRecords(request, projects, signal) {
  const sessions = list(await request("/m/api/sessions"));
  const records = [];
  let missing = 0;
  // Limit fan-out on large workspaces and stop dispatching when the panel changes.
  for (let start = 0; start < sessions.length; start += 4) {
    signal?.throwIfAborted();
    const batch = sessions.slice(start, start + 4);
    const details = await Promise.allSettled(batch.map(s => sessionRecords(s, request, projects)));
    for (const item of details) {
      if (item.status === "fulfilled") records.push(...item.value);
      else missing++;
    }
  }
  return { records, missing };
}

function catalogRecords(data) {
  const items = list(data.items);
  const trash = list(data.trash);
  if (items.some(item => !item?.url) || trash.some(item => typeof item?.path !== "string" || !item.id)) {
    throw Error("本机历史格式不正确");
  }
  return { items, trash };
}

// Each request owns its snapshot. Never publish records while the visible tools still
// reference indices from a different request.
export async function loadHistory(request, projects = "", signal = undefined) {
  const [studio, mie, catalog] = await Promise.allSettled([
    request("/t/api/history?limit=500").then(studioRecords),
    mieRecords(request, projects, signal),
    request("/prod/catalog").then(catalogRecords),
  ]);
  signal?.throwIfAborted();
  const issues = [];
  for (const [name, result] of Object.entries({ "Tela Studio": studio, Mie: mie, "本机成片与回收区": catalog })) {
    if (result.status === "rejected") {
      issues.push(name + (result.reason?.offline ? " 未连接" : " 读取失败"));
    }
  }
  if (mie.status === "fulfilled" && mie.value.missing) {
    issues.push(`Mie 有 ${mie.value.missing} 个会话读取失败`);
  }
  const trash = catalog.status === "fulfilled" ? catalog.value.trash : null;
  const norm = path => typeof path === "string" ? path.replaceAll("\\", "/").toLowerCase() : "";
  const removed = new Set((trash || []).map(item => norm(item.path)).filter(Boolean));
  const records = [
    ...(studio.status === "fulfilled" ? studio.value : []),
    ...(mie.status === "fulfilled" ? mie.value.records : []),
    ...(catalog.status === "fulfilled" ? catalog.value.items : []),
  ].filter(record => !removed.has(norm(record.path))).sort((a, b) => historyDate(b) - historyDate(a));
  return { records, trash, issues };
}

export function activeHistoryJobs(boards, names) {
  return boards.flatMap((board, index) => board.nodes
    .filter(node => node.busy || node.job || node.submissionId)
    .map(node => {
      const { state, title } = jobFeedback(node);
      const percent = state === "running" && Number.isFinite(node.pct) ? " " + Math.round(node.pct) + "%" : "";
      return {
        index, id: node.id, board: board.title,
        label: node.note || node.shot || names[node.k] || "生成任务",
        status: title + percent,
      };
    }));
}
