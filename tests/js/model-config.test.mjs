import test from "node:test";
import assert from "node:assert/strict";
import { DEEPSEEK_BASE, modelIssue } from "../../js/api.js";
import { studioAdapter } from "../../js/engines.js";

test("model settings distinguish missing fields, local and provider requirements", () => {
  const model = "model";
  assert.match(modelIssue(null), /尚未配置/);
  assert.match(modelIssue({ base: "https://example.org", model: " " }), /尚未配置/);
  assert.match(modelIssue({ base: "wrong", model }), /地址/);
  assert.match(modelIssue({ base: DEEPSEEK_BASE + "/", model }), /密钥/);
  assert.equal(modelIssue({ base: DEEPSEEK_BASE, model, hasKey: true }), "");
  assert.equal(modelIssue({ base: "http://127.0.0.1:11435/v1", model }), "");
  assert.equal(modelIssue({ base: "https://example.org/v1", model }), "");
});

test("offline Studio does not label a local edit as invalid", async () => {
  const report = await studioAdapter.preview({ k: "video" }, {}, {});
  assert.equal(report.level, "unknown");
  assert.equal(report.offline, true);
  assert.equal(report.failed, true);
});
