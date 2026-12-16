// M1-002 多标签页写入冲突与旧状态覆盖保护
// 覆盖：版本推进、旧标签保存被拦截、冲突副本保留、revision 缺失兼容、
// M1-001 损坏保护不退化、配额失败仍可重试。
import test from "node:test";
import assert from "node:assert/strict";

import {
  BoardArchive,
  CONFLICT_KEY,
  LOAD_STATUS,
  META_KEY,
  RECOVERY_KEY,
  STORAGE_KEY,
  readArchiveMeta,
  readConflictCopy,
  readRawArchive,
  writeBoards,
} from "../../js/persistence.js";

// 按 key 分槽、可注入失败的内存 storage，同时记录每个键的写入次数。
function createStorage(initial = {}, failKeys = {}) {
  const data = new Map(Object.entries(initial));
  const fail = { ...failKeys };
  const calls = { set: {}, get: {} };
  return {
    data,
    calls,
    fail,
    getItem(key) {
      calls.get[key] = (calls.get[key] || 0) + 1;
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      calls.set[key] = (calls.set[key] || 0) + 1;
      if (fail[key]) {
        const error = new Error("QuotaExceededError: The quota has been exceeded.");
        error.name = "QuotaExceededError";
        throw error;
      }
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

function db(title, extra = {}) {
  return {
    index: 0,
    boards: [
      {
        title,
        x: 0,
        y: 0,
        z: 1,
        nodes: [{ id: "n1", k: "text", x: 10, y: 20, links: [], p: {}, text: title }],
      },
    ],
    ...extra,
  };
}

const storedTitle = (storage) => JSON.parse(storage.data.get(STORAGE_KEY)).boards[0].title;

// 场景 1：两个标签页同基线，版本号随每次成功写入推进。
test("场景 01：两个标签页各自读写，revision 单调推进", () => {
  const storage = createStorage();
  const tabA = new BoardArchive(storage, { tab: "A" });
  const tabB = new BoardArchive(storage, { tab: "B" });

  assert.equal(tabA.revision, 0, "首次启动版本从 0 开始");
  const first = tabA.save(db("甲"));
  assert.equal(first.ok, true);
  assert.equal(first.revision, 1);
  assert.equal(tabA.revision, 1);

  const meta = readArchiveMeta(storage);
  assert.equal(meta.revision, 1);
  assert.equal(meta.tab, "A");
  assert.ok(meta.savedAt > 0, "写入时记录时间戳");

  // B 读到的是 A 写入后的版本。
  tabB.load();
  assert.equal(tabB.revision, 1);
  assert.equal(tabB.db.boards[0].title, "甲");

  const second = tabB.save(db("乙"));
  assert.equal(second.ok, true);
  assert.equal(second.revision, 2);
  assert.equal(readArchiveMeta(storage).revision, 2);
  assert.equal(readArchiveMeta(storage).tab, "B");
});

// 场景 2：旧标签页保存被拦截，磁盘保留较新记录，且不静默覆盖。
test("场景 02：旧标签页保存被拦截，新记录不被覆盖", () => {
  const storage = createStorage();
  const tabA = new BoardArchive(storage);
  const tabB = new BoardArchive(storage);

  assert.equal(tabA.save(db("新版分镜")).ok, true);
  const blocked = tabB.save(db("旧标签页"));

  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "CONFLICT");
  assert.equal(blocked.revision, 0, "本页仍停留在读取时的第 0 版");
  assert.equal(blocked.latestRevision, 1, "磁盘已推进到第 1 版");
  assert.equal(blocked.behind, true, "明确标记本页版本落后");
  assert.match(blocked.latestRaw, /新版分镜/, "冲突结果带出较新内容供导出/提示");
  assert.equal(storedTitle(storage), "新版分镜", "较新记录原样保留");
  assert.equal(storage.data.has(CONFLICT_KEY), false, "save 本身不写第二个键");

  // 旧页重新读到最新版本后才能继续写。
  tabB.load();
  assert.equal(tabB.revision, 1);
  assert.equal(tabB.db.boards[0].title, "新版分镜");
  assert.equal(tabB.save(db("旧标签页-合并后")).ok, true);

  // A 此时也落后了：再次保存同样被拦截。
  const staleA = tabA.save(db("甲-再改"));
  assert.equal(staleA.reason, "CONFLICT");
  assert.equal(staleA.behind, true);
  assert.equal(staleA.latestRevision, 2);
  assert.equal(storedTitle(storage), "旧标签页-合并后");
});

// 场景 3：冲突落败方数据保留在独立键，双方数据都可取回。
test("场景 03：冲突副本保留落败方内容，较新记录仍在原键", () => {
  const storage = createStorage();
  const tabA = new BoardArchive(storage);
  const tabB = new BoardArchive(storage);

  tabA.save(db("较新记录"));
  const blocked = tabB.save(db("未保存的旧页"));

  const kept = tabB.preserveConflictCopy(db("未保存的旧页"), blocked);
  assert.equal(kept.ok, true);
  assert.equal(kept.key, CONFLICT_KEY);
  assert.equal(storedTitle(storage), "较新记录", "原键不被冲突副本影响");

  const copy = readConflictCopy(storage);
  assert.equal(copy.ok, true);
  assert.equal(copy.kind, "tela-canvas-conflict");
  assert.equal(copy.revision, 0);
  assert.equal(copy.latestRevision, 1);
  assert.equal(copy.behind, true);
  assert.equal(copy.boards[0].title, "未保存的旧页", "落败方内容被完整保留");
  assert.match(copy.at, /^\d{4}-\d{2}-\d{2}T/, "副本带 ISO 时间戳");

  // 通过实例读取同样可用；没有副本时明确返回 NONE。
  assert.deepEqual(tabB.readConflictCopy().boards[0].title, "未保存的旧页");
  assert.equal(readConflictCopy(createStorage()).reason, "NONE");
  storage.data.set(CONFLICT_KEY, "{oops");
  assert.equal(readConflictCopy(storage).reason, "INVALID");
});

// 场景 4：没有 revision 的旧版存档照常可读可写，版本从 0 起算。
test("场景 04：revision 缺失（旧版存档）兼容，写入后补上版本", () => {
  const legacyRaw = JSON.stringify(db("旧版画布"));
  const storage = createStorage({ [STORAGE_KEY]: legacyRaw });
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.VALID);
  assert.equal(archive.revision, 0, "缺少 meta 时按 0 处理");

  const saved = archive.save(db("旧版画布-改"));
  assert.equal(saved.ok, true);
  assert.equal(saved.revision, 1, "旧存档第一次写入补上第 1 版");
  assert.equal(readArchiveMeta(storage).revision, 1);

  // 两个都从旧存档（无 meta）启动的页面：A 写入后补上第 1 版，B 被拦截。
  const storage2 = createStorage({ [STORAGE_KEY]: legacyRaw });
  const tabA = new BoardArchive(storage2);
  const tabB = new BoardArchive(storage2);
  assert.equal(tabA.save(db("甲")).ok, true);
  const blocked = tabB.save(db("乙"));
  assert.equal(blocked.reason, "CONFLICT");
  assert.equal(blocked.revision, 0);
  assert.equal(blocked.latestRevision, 1);
  assert.equal(storedTitle(storage2), "甲");

  // 完全不写 meta 的旧版页面直接改画布键：版本号都是 0，仍靠 raw 基线拦截，
  // 且不能谎报"落后"。
  const external = createStorage({ [STORAGE_KEY]: legacyRaw });
  const staleTab = new BoardArchive(external);
  external.data.set(STORAGE_KEY, JSON.stringify(db("外部写入")));
  const staleSave = staleTab.save(db("本页"));
  assert.equal(staleSave.reason, "CONFLICT");
  assert.equal(staleSave.revision, 0);
  assert.equal(staleSave.latestRevision, 0);
  assert.equal(staleSave.behind, false);
  assert.equal(storedTitle(external), "外部写入");

  // 旧版页面完全不写 meta：writeBoards 只动画布键。
  const plain = createStorage();
  assert.equal(writeBoards(plain, db("旧入口")).ok, true);
  assert.equal(plain.data.has(META_KEY), false);
  assert.equal(plain.calls.set[STORAGE_KEY], 1);

  // meta 损坏只影响提示精度，不阻止保存。
  const brokenMeta = createStorage({ [STORAGE_KEY]: legacyRaw, [META_KEY]: "{not json" });
  assert.equal(readArchiveMeta(brokenMeta).revision, 0);
  const repaired = new BoardArchive(brokenMeta);
  assert.equal(repaired.status, LOAD_STATUS.VALID);
  assert.equal(repaired.save(db("修复版本")).ok, true);
  assert.equal(readArchiveMeta(brokenMeta).revision, 1);
});

// 场景 5：M1-001 损坏保护仍然优先，原键与版本键都不写。
test("场景 05：损坏存档保护仍生效，冲突/版本逻辑不绕过保护", () => {
  for (const raw of ['{"index":0,"boards":[', "", "null", "{}"]) {
    const storage = createStorage({ [STORAGE_KEY]: raw, [META_KEY]: JSON.stringify({ revision: 7 }) });
    const archive = new BoardArchive(storage);

    assert.equal(archive.protected, true, JSON.stringify(raw));
    assert.equal(archive.revision, 7, "保护态下版本只读");

    const blocked = archive.save(db("不该写入"));
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "PROTECTED");
    assert.equal(storage.data.get(STORAGE_KEY), raw, "原键逐字符不变");
    assert.equal(storage.calls.set[STORAGE_KEY], undefined, "保护态不写原键");
    assert.equal(storage.calls.set[META_KEY], undefined, "保护态也不写版本键");
    assert.equal(writeBoards(storage, db("不该写入")).reason, "PROTECTED");

    // 保护态下的恢复副本仍只写独立键。
    assert.equal(archive.preserveProtectedCopy().key, RECOVERY_KEY);
    assert.equal(storage.data.get(STORAGE_KEY), raw);
  }
});

// 场景 6：配额失败保留「未保存·重试」语义，恢复后可继续写并推进版本。
test("场景 06：配额失败不落盘、不推进版本，恢复后可重试", () => {
  const storage = createStorage({}, { [STORAGE_KEY]: true });
  const archive = new BoardArchive(storage);

  const failed = archive.save(db("配额失败的新内容"));
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "WRITE_FAILED");
  assert.equal(failed.error.name, "QuotaExceededError");
  assert.equal(storage.data.has(STORAGE_KEY), false, "失败不落盘");
  assert.equal(storage.data.has(META_KEY), false, "失败不推进版本");

  storage.fail[STORAGE_KEY] = false;
  const retried = archive.save(db("配额失败的新内容"));
  assert.equal(retried.ok, true);
  assert.equal(retried.revision, 1);
  assert.equal(storedTitle(storage), "配额失败的新内容");

  // 版本键写失败不影响主存档保存成功，也不抛异常。
  const metaFail = createStorage({}, { [META_KEY]: true });
  const partial = new BoardArchive(metaFail).save(db("只写正文"));
  assert.equal(partial.ok, true);
  assert.equal(partial.revision, null, "版本号缺失而不是保存失败");
  assert.equal(storedTitle(metaFail), "只写正文");

  // 冲突副本写失败同样只返回 ok:false，不影响原键。
  const conflictFail = createStorage({}, { [CONFLICT_KEY]: true });
  const kept = new BoardArchive(conflictFail).preserveConflictCopy(db("落败"), {});
  assert.equal(kept.ok, false);
  assert.equal(kept.reason, "WRITE_FAILED");
});

// 场景 7：读取失败不得写入，恢复后仍能写入。
test("场景 07：写前读取失败不写版本键，读取恢复后可重试", () => {
  const storage = createStorage();
  const archive = new BoardArchive(storage);
  const get = storage.getItem;
  storage.getItem = () => {
    throw new Error("denied");
  };
  const failed = archive.save(db("甲"));
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "WRITE_FAILED");
  assert.equal(storage.data.has(STORAGE_KEY), false);
  assert.equal(storage.data.has(META_KEY), false);

  storage.getItem = get;
  assert.equal(archive.save(db("甲")).ok, true);
  assert.equal(readArchiveMeta(storage).revision, 1);
  assert.equal(readRawArchive(storage).raw, JSON.stringify(db("甲")));
});
