// Resolve before reading the archive. The browser also releases the lock if a tab crashes.
export async function acquireBoardWriter(locks) {
  return new Promise((resolve, reject) => {
    if (!locks?.request) return resolve({ reason: "unavailable" });
    locks.request("telaBoards.writer", { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve({ reason: "occupied" });
        return;
      }
      return new Promise((release) => resolve({ release }));
    }).catch(reject);
  }).catch(() => ({ reason: "unavailable" }));
}

export const pauseMessages = {
  occupied: ["另一页正在编辑画布", "本页暂不保存，也不能提交任务。请先导出本页修改，再关闭另一页，重新载入最新画布。"],
  stale: ["存档已在其他位置更改", "为保留最新版本，本页已暂停保存和提交任务。请先导出本页的修改，再重新载入。"],
  unavailable: ["浏览器无法协调多个标签页", "本页已暂停保存和提交任务。请先导出本页内容，再用支持 Web Locks 的浏览器打开本机画布。"],
};
