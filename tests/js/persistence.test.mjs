import test from "node:test";
import assert from "node:assert/strict";

import {
  BACKUP_KIND,
  BACKUP_NOTE,
  createBackup,
  parseBackup,
  saveLabel,
  writeBoards,
} from "../../js/persistence.js";

function memoryStorage(fail = false) {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (fail) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
  };
}

function dbWithJob() {
  return {
    index: 0,
    boards: [
      {
        title: "测试画布",
        x: 0,
        y: 0,
        z: 1,
        nodes: [
          {
            id: "n1",
            k: "video",
            x: 10,
            y: 20,
            links: [],
            p: { aspect: "16:9", mp: "0.5", seconds: 5 },
            job: "job-1",
            msg: "运行中",
          },
        ],
      },
    ],
  };
}

test("writeBoards reports quota failures instead of throwing", () => {
  const db = dbWithJob();
  const ok = writeBoards(memoryStorage(), db);
  assert.equal(ok.ok, true);

  const failed = writeBoards(memoryStorage(true), db);
  assert.equal(failed.ok, false);
  assert.match(failed.error.message, /Quota/);
});

test("saveLabel never claims saved before the first write", () => {
  assert.equal(saveLabel(0), "本地保存");
  const label = saveLabel(new Date(2026, 0, 2, 9, 5).getTime());
  assert.match(label, /^已保存 \d{2}:\d{2}$/);
});

test("backup keeps board structure and job ids, and excludes media files", () => {
  const backup = createBackup(dbWithJob(), Date.UTC(2026, 0, 2, 3, 4));
  assert.equal(backup.kind, BACKUP_KIND);
  assert.equal(backup.note, BACKUP_NOTE);
  assert.match(backup.note, /不包含图片、视频、音频/);
  assert.equal(backup.exportedAt, "2026-01-02T03:04:00.000Z");
  assert.equal(backup.boards[0].nodes[0].job, "job-1");

  const parsed = parseBackup(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.boards.length, 1);
  assert.equal(parsed.boards[0].nodes[0].job, "job-1");
});

test("parseBackup fills in missing node fields", () => {
  const parsed = parseBackup(
    JSON.stringify({
      kind: BACKUP_KIND,
      boards: [{ title: "旧备份", nodes: [{ id: "n1", k: "video", links: [] }] }],
    }),
  );
  assert.equal(parsed.ok, true);
  const node = parsed.boards[0].nodes[0];
  assert.deepEqual(node.p, {});
  assert.equal(node.x, 0);
  assert.equal(node.y, 0);
});

test("parseBackup rejects files that are not Tela canvas backups", () => {
  assert.match(parseBackup("{oops").error, /JSON/);
  assert.match(parseBackup(JSON.stringify({ kind: "theme" })).error, /kind/);
  assert.match(
    parseBackup(JSON.stringify({ kind: BACKUP_KIND, boards: [] })).error,
    /没有画布/,
  );
  assert.match(
    parseBackup(
      JSON.stringify({
        kind: BACKUP_KIND,
        boards: [{ title: "坏画布", nodes: [{ id: 1, k: "video" }] }],
      }),
    ).error,
    /无法识别的节点/,
  );
});
