import test from "node:test";
import assert from "node:assert/strict";

import {
  WORKFLOW_GROUPS,
  applyWorkflowRefs,
  payloadWorkflowForNode,
  validateWorkflowRefs,
  workflowForKind,
  workflowForNode,
  workflowForPayload,
  workflowForRestore,
  workflowHint,
  workflowMediaFields,
  workflowMissingField,
  workflowPayloadFields,
  workflowRestoreStripFields,
  workflowTitle,
  workflowValues,
} from "../../js/workflows.js";

function videoNode(p = {}, links = []) {
  return { id: "v", k: "video", links, p };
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

test("标题、容量文案与参数枚举都来自同一张工作流表", () => {
  const seen = new Set();
  for (const group of WORKFLOW_GROUPS) {
    for (const workflow of group.workflows) {
      const key = `${group.id}/${workflow.id}`;
      assert.equal(seen.has(key), false, `重复工作流 ${key}`);
      seen.add(key);
      assert.ok(workflow.label && workflow.title && workflow.accepts, key);
      const node = { k: workflow.kind, p: { [String(group.param)]: workflow.value } };
      assert.equal(workflowTitle(node), workflow.title, key);
      assert.equal(workflowHint(node), workflow.accepts, key);
      if (group.param) assert.ok(workflowValues(group.param).includes(workflow.value), key);
    }
    if (group.param) {
      assert.deepEqual(
        workflowValues(group.param),
        group.workflows.map((workflow) => workflow.value),
        group.id,
      );
    }
  }
  assert.deepEqual(workflowValues("video_submode"), [
    "standard",
    "multiref",
    "fl2va",
    "inpaint",
    "shots",
    "extend",
    "dub",
  ]);
  assert.deepEqual(workflowValues("image_submode"), ["standard", "inpaint"]);
  assert.deepEqual(workflowValues("missing_param"), []);
});

test("payload 映射、参考校验与复原字段都由工作流定义驱动", () => {
  const custom = {
    id: "custom",
    kind: "video",
    value: "custom",
    label: "自定义",
    title: "Tela 视频（自定义）",
    accepts: "可接 3 图",
    refs: { source: "images", fields: [["main_image", 0]], rest: { field: "extra_images", from: 1 } },
    requires: [{ fields: ["main_image"], message: "需要主图" }],
    limits: [{ source: "images", max: 3, message: "最多 3 张" }],
    restore: true,
    restoreGuard: null,
  };
  const refs = { all: ["a.png", "b.png", "clip.mp4"], images: ["a.png", "b.png"], videos: ["clip.mp4"] };
  const payload = applyWorkflowRefs({}, custom, refs);
  assert.deepEqual(payload, { main_image: "a.png", extra_images: ["b.png"] });
  assert.deepEqual(workflowPayloadFields(custom), ["main_image", "extra_images"]);
  assert.equal(validateWorkflowRefs(custom, {}, { all: 0, images: 0 }), "需要主图");
  assert.equal(validateWorkflowRefs(custom, payload, { all: 4, images: 4 }), "最多 3 张");
  assert.equal(validateWorkflowRefs(custom, payload, { all: 3, images: 2 }), null);

  const inpaint = workflowForKind("image").workflows.find((item) => item.value === "inpaint");
  assert.deepEqual(
    applyWorkflowRefs({}, inpaint, {
      all: ["o.png", "m.png", "x.png"],
      images: ["o.png", "m.png", "x.png"],
      videos: [],
    }),
    { canvas_path: "o.png", mask_path: "m.png", ref_images: ["x.png"] },
  );
  assert.equal(validateWorkflowRefs(inpaint, {}, {}), "局部重绘需要先接入待修改的原图");
});

test("媒体字段白名单与历史复原范围从工作流定义派生", () => {
  assert.deepEqual(workflowMediaFields(), [
    "ref_image",
    "ref_items",
    "first_frame",
    "last_frame",
    "canvas_path",
    "mask_path",
    "extend_clip",
    "dub_video",
    "ref_images",
  ]);

  assert.equal(workflowForRestore("").value, "standard");
  assert.equal(workflowForRestore("dub").value, "dub");
  assert.equal(workflowForRestore("inpaint"), null);
  assert.equal(workflowForRestore("shots"), null);
  assert.equal(workflowForRestore("ref2va"), null);
  assert.deepEqual(workflowPayloadFields(workflowForRestore("fl2va")), ["first_frame", "last_frame"]);
  assert.deepEqual(workflowPayloadFields(workflowForRestore("multiref")), ["ref_items"]);
  assert.deepEqual(workflowRestoreStripFields(), [
    "ref_image",
    "ref_items",
    "first_frame",
    "last_frame",
    "extend_clip",
    "dub_video",
  ]);
  assert.equal(workflowForRestore("fl2va").restoreGuard.when, "last_frame");
});

test("未知或缺失的工作流值回退到展示的默认值", () => {
  assert.equal(payloadWorkflowForNode({ k: "video", p: {} }).value, "standard");
  assert.equal(payloadWorkflowForNode({ k: "video", p: { video_submode: "ref2va" } }).value, "standard");
  assert.equal(payloadWorkflowForNode({ k: "video", p: { video_submode: "extend" } }).value, "extend");
  assert.equal(payloadWorkflowForNode({ k: "image", p: {} }).value, "standard");
  assert.equal(workflowForNode({ k: "video", p: {} }).value, "standard");
  assert.equal(workflowForNode({ k: "video", p: {} }).value, payloadWorkflowForNode({ k: "video", p: {} }).value);
  assert.equal(workflowForPayload("video", { video_submode: "dub" }).value, "dub");
  assert.equal(workflowForPayload("video", {}), null);
  assert.equal(workflowForPayload("image", { image_submode: "inpaint" }).value, "inpaint");
  assert.equal(payloadWorkflowForNode({ k: "mie", p: {} }).kind, "mie");
  assert.equal(payloadWorkflowForNode({ k: "hd", p: {} }).kind, "hd");
  assert.equal(workflowForPayload("mie", {}).kind, "mie");
  assert.equal(workflowForPayload("hd", {}).kind, "hd");
  assert.equal(workflowForPayload("seedvr", {}), null);
  assert.equal(payloadWorkflowForNode({ k: "seedvr", p: {} }), null);
});

test("缺字段可以定位到具体输入", () => {
  const fl2va = workflowForKind("video").workflows.find((item) => item.value === "fl2va");
  assert.equal(workflowMissingField(fl2va, {}), "first_frame");
  assert.equal(workflowMissingField(fl2va, { first_frame: "a.png" }), null);
  const inpaint = workflowForKind("image").workflows.find((item) => item.value === "inpaint");
  assert.equal(workflowMissingField(inpaint, {}), "canvas_path");
  assert.equal(workflowMissingField(workflowForKind("video").workflows[0], {}), null);
});
