// Visibility only affects optional monitoring. Job tracking runs separately.
export function visiblePoll(task, delay, page = document) {
  let timer;
  let pending;
  function run() {
    clearTimeout(timer);
    if (pending) return pending;
    pending = task().then((repeat) => {
      if (repeat !== false && !page.hidden) timer = setTimeout(run, delay);
    }).finally(() => { pending = null; });
    return pending;
  }
  page.addEventListener("visibilitychange", () => {
    if (page.hidden) clearTimeout(timer);
    else run();
  });
  return run;
}
