import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKFLOW_GROUPS,
  createNode,
  workflowForKind,
  workflowHint,
  workflowTitle,
} from "../../js/board-graph.js";
import { studioAdapter } from "../../js/engines.js";

const NO_LINKS = () => "n";

function videoNode(p = {}, links = []) {
  return { ...createNode("video", 0, 0, links, NO_LINKS), p };
}

test("official workflow labels, titles and reference capacities", () => {
  const video = workflowForKind("video");
  assert.deepEqual(
    video.workflows.map((item) => item.label),
    ["文生 / 单图", "多参合拍", "首尾帧", "局部重绘", "故事板", "视频续写", "无损配音"],
  );
  const defaultVideo = videoNode();
  assert.equal(workflowTitle(defaultVideo), "Tela 视频（文生 / 单图）");
  assert.match(workflowHint(defaultVideo), /1 图/);
  const extend = videoNode({ video_submode: "extend" });
  assert.equal(workflowTitle(extend), "Tela 视频（视频续写）");
  assert.match(workflowHint(extend), /1 视频/);
  assert.equal(workflowTitle({ k: "mie", p: {} }), "Mie 预览抽卡（低清预览）");
  assert.equal(workflowTitle({ k: "hd", p: {} }), "Mie 高清重建（二采）");
  assert.ok(WORKFLOW_GROUPS.some((group) => group.id === "mie"));
});

test("Studio payload maps linked media to each video workflow", () => {
  const nodes = {
    clip: { id: "clip", k: "file", path: "E:/out/clip.mp4" },
    pic: { id: "pic", k: "file", path: "E:/out/frame.png" },
  };
  const get = (id) => nodes[id];
  const extend = videoNode({ video_submode: "extend", prompt: "续写" }, ["clip"]);
  assert.equal(studioAdapter.buildInput(extend, get).extend_clip, "E:/out/clip.mp4");
  const dub = videoNode({ video_submode: "dub", prompt: "配音" }, ["clip"]);
  assert.equal(studioAdapter.buildInput(dub, get).dub_video, "E:/out/clip.mp4");
  const single = videoNode({ video_submode: "standard", prompt: "文生" }, ["pic"]);
  const payload = studioAdapter.buildInput(single, get);
  assert.equal(payload.ref_image, "E:/out/frame.png");
  assert.equal(payload.video_submode, "standard");
  assert.equal(payload.ref_items, undefined);
  const multi = videoNode({ prompt: "多参" }, ["pic"]);
  assert.equal(studioAdapter.buildInput(multi, get).video_submode, "multiref");
});

test("dub/extend and image inpaint validate their required inputs", () => {
  const empty = { id: "v", k: "video", links: [], p: { video_submode: "dub", prompt: "x" } };
  assert.match(studioAdapter.validate(empty, { prompt: "x", video_submode: "dub" }, () => undefined), /待配音/);
  const extend = { id: "v", k: "video", links: [], p: { video_submode: "extend", prompt: "x" } };
  assert.match(studioAdapter.validate(extend, { prompt: "x", video_submode: "extend" }, () => undefined), /续写/);
  const image = { id: "i", k: "image", links: [], p: { image_submode: "inpaint", prompt: "x" } };
  assert.match(studioAdapter.validate(image, { prompt: "x", image_submode: "inpaint" }, () => undefined), /原图/);
  const twoImages = {
    id: "v",
    k: "video",
    links: ["a", "b"],
    p: { video_submode: "standard", prompt: "x" },
  };
  const nodes = { a: { id: "a", k: "file", path: "a.png" }, b: { id: "b", k: "file", path: "b.png" } };
  assert.match(
    studioAdapter.validate(twoImages, { prompt: "x", video_submode: "standard" }, (id) => nodes[id]),
    /只接受 1 张/,
  );
});
