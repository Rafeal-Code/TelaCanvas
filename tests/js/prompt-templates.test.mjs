import test from "node:test";
import assert from "node:assert/strict";

import {
  PROMPT_TEMPLATES,
  findPromptTemplate,
  templateText,
  templatesForTarget,
} from "../../js/prompt-templates.js";

test("image targets get the built-in still-image templates", () => {
  const image = { k: "image", p: {} };
  const list = templatesForTarget(image, 0);
  assert.ok(list.length >= 8);
  assert.ok(list.every((template) => template.target === "image"));
  assert.ok(list.some((template) => template.id === "image.character.turnaround"));
  assert.ok(list.some((template) => template.id === "image.style.watercolor"));
});

test("the video six-part template is only offered for multiref video targets", () => {
  const video = { k: "video", p: {} };
  const withRefs = templatesForTarget(video, 2);
  assert.ok(withRefs.some((template) => template.id === "video.reference.six-sections"));
  assert.equal(templatesForTarget(video, 0).length, 0);
  assert.equal(templatesForTarget({ k: "image", p: {} }, 1).some(
    (template) => template.id === "video.reference.six-sections",
  ), false);
});

test("templateText returns still-image captions and builds the six-part draft locally", () => {
  const turnaround = findPromptTemplate("image.character.turnaround");
  assert.match(templateText(turnaround), /character turnaround sheet/i);
  const six = findPromptTemplate("video.reference.six-sections");
  const draft = templateText(six, { text: "a green-haired dancer", pics: 2 });
  assert.match(draft, /^subject_definitions:/);
  assert.match(draft, /<Subject 2>/);
  assert.match(draft, /<Picture 2>/);
  assert.equal(findPromptTemplate("missing"), null);
  assert.ok(PROMPT_TEMPLATES.some((template) => template.target === "video"));
});
