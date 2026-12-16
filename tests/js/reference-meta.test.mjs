import test from "node:test";
import assert from "node:assert/strict";

import { isImageReferencePath, normalizeSourceUrl } from "../../js/reference-meta.js";

test("source URLs accept only http and https and normalize their host", () => {
  assert.deepEqual(normalizeSourceUrl("  https://www.example.com/ref?id=1 "), {
    ok: true,
    url: "https://www.example.com/ref?id=1",
    host: "example.com",
  });
  assert.equal(normalizeSourceUrl("http://127.0.0.1:8080/a").ok, true);
});

test("source URLs clear on blank input and reject other schemes or malformed values", () => {
  assert.deepEqual(normalizeSourceUrl(""), { ok: true, url: "", host: "" });
  assert.deepEqual(normalizeSourceUrl(null), { ok: true, url: "", host: "" });
  for (const raw of ["javascript:alert(1)", "data:image/png;base64,AAAA", "file:///C:/a.png", "example.com"]) {
    const result = normalizeSourceUrl(raw);
    assert.equal(result.ok, false, raw);
    assert.ok(result.error);
  }
  assert.equal(normalizeSourceUrl("https://example.com/" + "a".repeat(2000)).ok, false);
});

test("only image reference paths get the source URL editor", () => {
  assert.equal(isImageReferencePath("C:\\Tela\\frame.PNG"), true);
  assert.equal(isImageReferencePath("C:\\Tela\\clip.mp4"), false);
  assert.equal(isImageReferencePath(""), false);
});
