// "拆出本镜": one row of a storyboard can become one small prompt node on
// the canvas. It is not a batch or a second storyboard: the node only carries
// that shot's prompt and a wire that writes the shot facts into a video target.

import { createNode } from "./board-graph.js";
import { applyShotToNode } from "./collection.js";

export const ROW_SHOT_SOURCE = "row";

export function isRowShotNode(node) {
  return (
    node?.k === "text" &&
    node.createdBy === "storyboard" &&
    node.sbFrom === ROW_SHOT_SOURCE
  );
}

export function findRowShotNode(board, storyId, key) {
  return (
    board?.nodes?.find(
      (node) => isRowShotNode(node) && node.owner === storyId && node.sbKey === key,
    ) || null
  );
}

export function createRowShotNode(story, shot, x, y, idGen, text = "") {
  const node = createNode("text", x, y, [], idGen);
  Object.assign(node, {
    text,
    shot: `镜头 ${shot.number}`,
    owner: story.id,
    createdBy: "storyboard",
    sbFrom: ROW_SHOT_SOURCE,
    sbKey: shot.key,
  });
  return node;
}

export function applyRowShotText(node, shot, text) {
  if (!isRowShotNode(node) || !shot) return false;
  node.text = text;
  node.shot = `镜头 ${shot.number}`;
  return true;
}

export function bindRowShotTarget(rowNode, story, shot, target) {
  if (!isRowShotNode(rowNode) || !story || !shot || !target) return false;
  if (target.k !== "video" && target.k !== "mie") return false;
  // sbSource points at the row node, not the storyboard: disconnecting or
  // deleting that one node is enough to stop future shot edits following it.
  target.sbKey = shot.key;
  target.sbSource = rowNode.id;
  applyShotToNode(shot, target);
  return true;
}

export function linkedRowShotNode(board, target) {
  const linked = (target?.links || [])
    .map((id) => board?.nodes?.find((node) => node.id === id))
    .filter(isRowShotNode);
  return linked.at(-1) || null;
}
