import test from "node:test";
import assert from "node:assert/strict";

import {
  acquireBoardWriter,
  BACKUP_KIND,
  BACKUP_NOTE,
  BoardArchive,
  createBackup,
  createBoardSession,
  parseBackup,
  saveLabel,
  stripTempBoards,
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

function slottedStorage() {
  const data = new Map();
  return {
    get raw() {
      return data.get("telaBoards") ?? null;
    },
    set raw(value) {
      if (value === null) data.delete("telaBoards");
      else data.set("telaBoards", value);
    },
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

test("两个存档实例各自保留读取基线，旧页不能抹去新记录", () => {
  const db = (title) => ({ index: 0, boards: [{ title, nodes: [] }] });
  const s = slottedStorage();
  const a = new BoardArchive(s);
  const b = new BoardArchive(s);
  assert.equal(a.save(db("甲")).ok, true);
  assert.equal(b.save(db("乙")).reason, "CONFLICT");
  assert.equal(a.save(db("甲2")).ok, true);
  assert.equal(b.load().db.boards[0].title, "甲2");
  assert.equal(b.save(db("乙")).ok, true);
  assert.equal(a.save(db("甲3")).reason, "CONFLICT");
  assert.deepEqual(JSON.parse(s.raw), db("乙"));
});

test("读取后外部清空、改坏、更新，所有写入口均拒绝覆盖", () => {
  const db = (title) => ({ index: 0, boards: [{ title, nodes: [] }] });
  for (const raw of [null, "{", JSON.stringify(db("已修改"))]) {
    const s = slottedStorage();
    const archive = new BoardArchive(s);
    assert.equal(archive.save(db("原版")).ok, true);
    s.raw = raw;
    assert.equal(archive.save(db("旧版")).reason, "CONFLICT");
    assert.equal(writeBoards(s, db("旧版")).reason, "CONFLICT");
    assert.equal(s.raw, raw);
  }
});

test("写前读取失败不能写，读取恢复后可重试", () => {
  const db = (title) => ({ index: 0, boards: [{ title, nodes: [] }] });
  const s = slottedStorage();
  const archive = new BoardArchive(s);
  const get = s.getItem;
  s.getItem = () => {
    throw new Error("denied");
  };
  assert.equal(archive.save(db("甲")).reason, "WRITE_FAILED");
  assert.equal(s.raw, null);
  s.getItem = get;
  assert.equal(archive.save(db("乙")).ok, true);
});

test("无法获得浏览器锁时安全退回只在本页编辑", async () => {
  assert.equal((await acquireBoardWriter(null)).reason, "unavailable");
  assert.equal(
    (
      await acquireBoardWriter({
        request: async () => {
          throw Error();
        },
      })
    ).reason,
    "unavailable",
  );
  assert.equal(
    (
      await acquireBoardWriter({
        request() {
          throw new DOMException("denied", "SecurityError");
        },
      })
    ).reason,
    "unavailable",
  );
  const locks = { request: async (_, opts, cb) => opts.ifAvailable && cb(null) };
  assert.equal((await acquireBoardWriter(locks)).reason, "occupied");
});

test("createBoardSession coordinates temp boards, conflict copies, storage events, and snapshots", () => {
  const s = slottedStorage();
  const db = {
    index: 1,
    boards: [
      { title: "正式", nodes: [] },
      { title: "临时", temp: true, nodes: [] },
    ],
  };
  assert.equal(stripTempBoards(db).boards.length, 1);
  assert.equal(stripTempBoards(db).index, 0);

  let released = 0;
  let pausedCalls = 0;
  let scheduled = 0;
  const session = createBoardSession({
    storage: s,
    safeStorage: s,
    writer: { release: () => released++ },
    getDb: () => db,
    isCurrentTemp: () => Boolean(db.boards[db.index]?.temp),
    onPause: () => pausedCalls++,
    onScheduleSnapshot: () => scheduled++,
  });

  // Temp board blocks writer authority, yet save() still persists non-temp boards.
  assert.equal(session.isWriter(), false);
  db.index = 0;
  session.markBooted();
  assert.equal(session.isWriter(), true);
  assert.equal(session.save(), true);
  assert.equal(scheduled, 1);

  // External change via storage event pauses writes and releases lock.
  session.handleStorageEvent({ storageArea: s, key: session.archive.key, newValue: "{}" });
  assert.equal(session.state.paused, "stale");
  assert.equal(released, 1);
  assert.equal(pausedCalls, 1);
  assert.equal(session.isWriter(), false);
  assert.equal(session.save(), false);

  // Conflict during save preserves conflict copy and exposes snapshot status.
  const other = new BoardArchive(s);
  const s2 = slottedStorage();
  const writerArchive = new BoardArchive(s2);
  const staleSession = createBoardSession({
    storage: s2,
    safeStorage: s2,
    archive: new BoardArchive(s2),
    getDb: () => ({ index: 0, boards: [{ title: "旧标签页", nodes: [] }] }),
  });
  assert.equal(writerArchive.save({ index: 0, boards: [{ title: "新标签页", nodes: [] }] }).ok, true);
  assert.equal(staleSession.save(), false);
  assert.equal(staleSession.state.paused, "stale");
  assert.equal(staleSession.state.conflictInfo.preserved, true);
  assert.equal(staleSession.statusSnapshot().blocked, true);
  assert.ok(other);
});
