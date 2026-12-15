import test from "node:test";
import assert from "node:assert/strict";
import { createBackup, parseBackup } from "../../js/persistence.js";

function backup() {
  return createBackup({ index: 1, boards: [{ nodes: [] }, { nodes: [
    { id: "n1", k: "video", links: [], path: "视频.mp4", takes: [{path: "视频.mp4"}, {path: "镜头2.mp4"}] },
    { id: "n2", k: "file", links: ["n1"], voice: {sourcePath: "配音.wav"} },
  ] }]});
}

test("备份保留当前画布，列出不重复的版本和配音路径", () => {
  const item = backup();
  assert.deepEqual(item.mediaPaths.sort(), ["视频.mp4","镜头2.mp4","配音.wav"].sort());
  const parsed = parseBackup(item);
  assert.equal(parsed.index, 1);
  assert.deepEqual(parsed.boards[1].nodes[1].links, ["n1"]);
});

test("未来版本、重复或无法安全显示的节点标识不得污染存档", () => {
  assert.equal(parseBackup({ ...backup(), version: 2 }).ok, false);
  for (const id of ["n1", "", 'n" onclick="bad']) {
    const data = backup();
    data.boards[1].nodes[1].id = id;
    assert.equal(parseBackup(data).ok, false);
  }
});
test("Studio 的图片数组、首尾帧和音频字段均进入清单", () => {
  const db = backup();
  db.boards[0].nodes.push({ id: "media", k: "video", links: [], p: {
    ref_images: ["ref.png"], first_frame: "start.png", audio_file: "a.wav",
  } });
  const paths = createBackup(db).mediaPaths;
  for (const path of ["ref.png", "start.png", "a.wav"]) assert.ok(paths.includes(path));
});

test("损坏的分镜和托管字段在导入前被拒绝", () => {
  for (const invalid of [{ shots:{} }, { targets:[null] }, { batch:{ queue:1 } }, { auditLog:"x" }]) {
    const item = backup();
    Object.assign(item.boards[1].nodes[0], invalid);
    assert.equal(parseBackup(item).ok, false);
  }
});
