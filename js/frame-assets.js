// Manual frame extraction creates ordinary reference-image nodes on the board.
// Reuse the same frame instead of piling up duplicate file nodes on repeated clicks.
import { createNode } from "./board-graph.js";

export const TAIL_FRAME_AT = 0.98;
export const TAIL_FRAME_MSG = "尾帧素材 · 98%";

export function findTailFrameAsset(board, path) {
  return board.nodes.find(
    (n) => n.k === "file" && n.path === path && n.msg === TAIL_FRAME_MSG,
  );
}

export function addTailFrameAsset(board, source, frame, uid) {
  if (!source || source.k !== "video") throw Error("只能从视频节点抽取尾帧");
  if (!frame?.path) throw Error("抽帧失败（无输出）");
  const existing = findTailFrameAsset(board, frame.path);
  if (existing) {
    if (frame.url) existing.url = frame.url;
    return { node: existing, reused: true };
  }
  let x = source.x;
  let y = source.y + 300;
  while (board.nodes.some((n) => Math.abs(n.x - x) < 340 && Math.abs(n.y - y) < 215)) {
    y += 260;
  }
  const node = createNode("file", x, y, [], uid);
  node.path = frame.path;
  node.url = frame.url || "";
  node.msg = TAIL_FRAME_MSG;
  board.nodes.push(node);
  return { node, reused: false };
}
