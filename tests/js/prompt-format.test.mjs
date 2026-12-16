import test from "node:test";
import assert from "node:assert/strict";

import { promptModeForTarget, promptScopeForTarget } from "../../js/prompt-format.js";

test("image targets use the still-image caption mode regardless of reference count", () => {
  const image = { k: "image", p: {} };
  assert.equal(promptModeForTarget(image, 0), "image");
  assert.equal(promptModeForTarget(image, 3), "image");
  assert.equal(promptScopeForTarget(image), "image");
});

test("video targets follow fl2va, reference and standard modes", () => {
  assert.equal(promptModeForTarget({ k: "video", p: { video_submode: "fl2va" } }, 0), "video_fl2va");
  assert.equal(promptModeForTarget({ k: "video", p: {} }, 2), "video_multiref");
  assert.equal(promptModeForTarget({ k: "video", p: {} }, 0), "video_standard");
  assert.equal(promptScopeForTarget({ k: "video", p: {} }), "video");
});

test("swap and missing targets keep their existing modes", () => {
  assert.equal(promptModeForTarget({ k: "swap", p: {} }, 1), "swap");
  assert.equal(promptModeForTarget(null, 0), "video_standard");
  assert.equal(promptScopeForTarget(null), "");
  assert.equal(promptScopeForTarget({ k: "swap", p: {} }), "video");
});
