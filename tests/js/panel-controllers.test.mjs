import test from "node:test";
import assert from "node:assert/strict";
import { createLibraryController, createProviderController, providerType } from "../../js/panel-controllers.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("providerType discriminates local, deepseek, and arbitrary OpenAI cloud endpoints", () => {
  assert.equal(providerType({ base: "http://127.0.0.1:11435/v1" }), "local");
  assert.equal(providerType({ base: "", model: "" }), "deepseek");
  assert.equal(providerType({ base: "https://api.deepseek.com", model: "deepseek-flash" }), "deepseek");
  assert.equal(providerType({ base: "https://example.com/v1", model: "gpt-4o" }), "cloud");
});

test("provider checkModel ignores stale responses when a newer read finishes first", async () => {
  const first = deferred();
  const second = deferred();
  const note = { textContent: "" };
  let call = 0;
  const provider = createProviderController({
    getBox: () => null,
    focusTab: () => {},
    getModelNoteEls: () => [note],
    callTool: () => (call++ === 0 ? first.promise : second.promise),
    esc: String,
    optionsHtml: () => "",
    actionBtn: () => "",
    glass: { disposeControls() {}, enhanceFields() {} },
    icons: () => {},
  });

  const p1 = provider.checkModel();
  const p2 = provider.checkModel();
  second.resolve({ base: "http://127.0.0.1:11435/v1", model: "qwen3" });
  await p2;
  assert.equal(provider.getModelLabel(), "本地 · qwen3");

  first.resolve({ base: "https://api.deepseek.com", model: "deepseek-flash", hasKey: true });
  await p1;
  assert.equal(provider.getModelLabel(), "本地 · qwen3");
  assert.equal(note.textContent, "本地 · qwen3");
});

test("library controller drops stale root/asset responses after closeLib()", async () => {
  const rootsReq = deferred();
  const storage = {};
  let emptyEl = false;
  const vault = {
    hidden: true,
    innerHTML: "",
    contains: () => false,
    querySelector: (sel) => (sel === "#tree" ? null : emptyEl),
    querySelectorAll: () => [],
  };
  const lib = createLibraryController({
    vault,
    view: { clientWidth: 1200, clientHeight: 800 },
    store: { db: { boards: [] }, current: { nodes: [] }, clearHistory() {}, notify() {} },
    getNode: () => null,
    el: () => null,
    esc: String,
    icon: () => "",
    icons: () => {},
    actionBtn: () => "",
    uid: () => "n1",
    snapshot: () => {},
    draw: () => {},
    persistAndCheck: () => {},
    toast: () => {},
    boardPoint: (p) => p,
    viewPoint: (p) => p,
    placeNearControl: () => {},
    fit: () => {},
    mediaImports: { supersede() {} },
    isPanelBlocking: () => false,
    closePanel: () => {},
    onSelectNode: () => {},
    onBeforeOpen: () => {},
    focusOpenBtn: () => {},
    storage,
    libRequest: () => rootsReq.promise,
    vaultRequest: async () => [],
  });

  const opening = lib.openLib();
  lib.closeLib(false);
  rootsReq.resolve(["C:/media"]);
  await opening;
  assert.equal(vault.hidden, true);
  assert.equal(vault.innerHTML, "");
});
