// Page-side instrumentation shared by the storage-recovery and visual suites.
// Seeds an isolated profile, counts every localStorage call per key, and can
// simulate quota failures / storage read failures at the real localStorage boundary.

export function storageProbe(options) {
  const { key = "telaBoards", seedRaw = null, theme = "light", failRead = false } = options || {};
  const rawSet = Storage.prototype.setItem;
  const rawGet = Storage.prototype.getItem;
  const rawRemove = Storage.prototype.removeItem;

  let before = null;
  try {
    before = rawGet.call(window.localStorage, key);
  } catch {
    before = "<unreadable>";
  }
  let seeded = false;
  try {
    seeded = rawGet.call(window.localStorage, "__tela_e2e_seeded__") === "1";
  } catch {
    seeded = false;
  }
  if (!seeded) {
    if (seedRaw === null) rawRemove.call(window.localStorage, key);
    else rawSet.call(window.localStorage, key, seedRaw);
    rawSet.call(window.localStorage, "themeChoice", theme);
    rawSet.call(window.localStorage, "__tela_e2e_seeded__", "1");
  }

  const calls = { set: 0, get: 0, remove: 0, setByKey: {}, writeLens: [], removedKeys: [] };
  window.__telaCalls = calls;
  window.__telaBeforeSeed = before;
  window.__failSave = false;
  window.__failRead = Boolean(failRead);
  window.__telaProbe = {
    read: (k = key) => rawGet.call(window.localStorage, k),
    write: (k, value) => rawSet.call(window.localStorage, k, value),
    remove: (k) => rawRemove.call(window.localStorage, k),
  };

  Storage.prototype.setItem = function (k, value) {
    calls.set += 1;
    calls.setByKey[k] = (calls.setByKey[k] || 0) + 1;
    if (k === key) {
      if (window.__failSave) {
        // 真实配额行为：抛错且不落盘。
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      calls.writeLens.push(String(value).length);
    }
    return rawSet.call(this, k, value);
  };
  Storage.prototype.getItem = function (k) {
    calls.get += 1;
    if (k === key && window.__failRead) {
      throw new DOMException("Storage access denied", "SecurityError");
    }
    return rawGet.call(this, k);
  };
  Storage.prototype.removeItem = function (k) {
    calls.remove += 1;
    calls.removedKeys.push(k);
    return rawRemove.call(this, k);
  };
}
