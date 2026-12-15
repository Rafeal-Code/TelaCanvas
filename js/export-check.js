import { clipListWithTakes, takeRefOf } from "./takes.js";

// The estimate and the render request must use the same cuts and version choices.
export function exportClips(cut, getNode) {
  const list = clipListWithTakes(cut, getNode);
  if (!list.length) throw Error("请先连接视频片段");
  return list.map(({ id, start, end, path, take }, i) => {
    const pinned = takeRefOf(cut, id);
    if (pinned !== null && pinned !== take) throw Error("第 " + (i + 1) + " 段所选版本已失效，请重新选择");
    if (!path) throw Error("第 " + (i + 1) + " 段没有视频，请完成生成或重新关联");
    return { id, start, end, path };
  });
}

function gib(bytes) {
  return (bytes / (1024 ** 3)).toFixed(2) + "\u00a0GiB";
}

export function describeBudget(budget) {
  const { unreadable_clips: missing, disk_free_bytes: free, required_bytes: needed } = budget;
  if (missing?.length) {
    const reasons = budget.unreadable_reasons;
    if (reasons?.length) return missing.map((i, j) => "第 " + i + " 段 · " + reasons[j]).join("\n");
    return "第 " + missing.join("、") + " 段无法读取，请检查文件位置和视频格式";
  }
  if (budget.degraded || !Number.isFinite(needed) || !Number.isFinite(budget.duration)) {
    return "未能核实全部片段，请检查视频后重试";
  }
  const space = "需要 " + gib(needed) + (Number.isFinite(free) ? "，可用 " + gib(free) : "，可用空间未知");
  if (Number.isFinite(free) && free < needed) return "空间不足 · " + space;
  return budget.clips + " 段 · 预计时长 " + Number(budget.duration.toFixed(2)) + " 秒\n" + space;
}
