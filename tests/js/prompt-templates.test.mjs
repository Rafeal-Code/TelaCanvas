import test from "node:test";
import assert from "node:assert/strict";

import {
  PROMPT_TEMPLATES,
  builtinTemplateCatalog,
  findPromptTemplate,
  searchPromptTemplates,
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

test("builtinTemplateCatalog returns editable copies without mutating the bundled defaults", () => {
  const catalog = builtinTemplateCatalog();
  assert.ok(catalog.length >= 9);
  assert.ok(catalog.every((template) => template.builtin === true));
  catalog[0].name = "改过的名字";
  assert.notEqual(PROMPT_TEMPLATES[0].name, "改过的名字");
});

test("a custom catalog can add, filter and search user templates", () => {
  const custom = {
    id: "custom.fox",
    name: "水彩狐狸",
    category: "我的分类",
    target: "image",
    description: "雨夜街角的小狐狸",
    text: "A zebra moon over a quiet watercolor valley.",
    builtin: false,
  };
  const catalog = [...builtinTemplateCatalog(), custom];
  const image = { k: "image", p: {} };
  assert.ok(templatesForTarget(image, 0, catalog).some((template) => template.id === custom.id));
  assert.equal(templatesForTarget({ k: "video", p: {} }, 0, catalog).some((template) => template.id === custom.id), false);
  assert.deepEqual(searchPromptTemplates(catalog, "水彩 狐狸").map((template) => template.id), [custom.id]);
  assert.deepEqual(searchPromptTemplates(catalog, "ZEBRA").map((template) => template.id), [custom.id]);
  assert.deepEqual(searchPromptTemplates(catalog, "我的分类").map((template) => template.id), [custom.id]);
  assert.deepEqual(searchPromptTemplates(catalog, "找不到的词"), []);
  assert.equal(searchPromptTemplates(catalog, "").length, catalog.length);
  assert.equal(findPromptTemplate(custom.id, catalog).name, "水彩狐狸");
});
