import test from "node:test";
import assert from "node:assert/strict";
import { acquireBoardWriter } from "../../js/board-writer.js";
import { BoardArchive, writeBoards } from "../../js/persistence.js";

const db = (title) => ({ index: 0, boards: [{title, nodes: []}] });
// 真实 localStorage 按 key 分槽；版本元数据写在 telaBoards.meta，
// 所以测试替身也必须分槽，否则元数据会盖掉画布键。
const storage = () => {
  const data = new Map();
  return {
    get raw() { return data.get("telaBoards") ?? null; },
    set raw(value) {
      if (value === null) data.delete("telaBoards");
      else data.set("telaBoards", value);
    },
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
  };
};

test("两个存档实例各自保留读取基线，旧页不能抹去新记录", () => {
  const s = storage();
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
  for (const raw of [null, "{", JSON.stringify(db("已修改"))]) {
    const s = storage();
    const archive = new BoardArchive(s);
    assert.equal(archive.save(db("原版")).ok, true);
    s.raw = raw;
    assert.equal(archive.save(db("旧版")).reason, "CONFLICT");
    assert.equal(writeBoards(s, db("旧版")).reason, "CONFLICT");
    assert.equal(s.raw, raw);
  }
});

test("写前读取失败不能写，读取恢复后可重试", () => {
  const s = storage();
  const archive = new BoardArchive(s);
  const get = s.getItem;
  s.getItem = () => { throw new Error("denied"); };
  assert.equal(archive.save(db("甲")).reason, "WRITE_FAILED");
  assert.equal(s.raw, null);
  s.getItem = get;
  assert.equal(archive.save(db("乙")).ok, true);
});

test("无法获得浏览器锁时安全退回只在本页编辑", async () => {
  assert.equal((await acquireBoardWriter(null)).reason, "unavailable");
  assert.equal((await acquireBoardWriter({ request: async () => { throw Error(); } })).reason, "unavailable");
  assert.equal((await acquireBoardWriter({
    request() { throw new DOMException("denied", "SecurityError"); },
  })).reason, "unavailable");
  const locks = { request: async (_, opts, cb) => opts.ifAvailable && cb(null) };
  assert.equal((await acquireBoardWriter(locks)).reason, "occupied");
});
