// Isolated Chrome + real BoardArchive/localStorage. No network polling or inference.
// For an A/B run, pass an earlier commit to compare the scheduler in that revision.
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { createMockHost } from "../tests/e2e/mock-host.mjs";

const base = process.argv[2];
const host = createMockHost();
const server = await host.listen(0);
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port + "/__state");
  if (base) {
    let body;
    try {
      body = execFileSync("git", ["show", base + ":js/job-lifecycle.js"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      body = execFileSync("git", ["show", base + ":js/job-tracker.js"], { encoding: "utf8" });
    }
    await page.route("**/js/job-baseline.js", (route) =>
      route.fulfill({ contentType: "text/javascript", body }));
  }
  console.log("Chrome", browser.version(), "200 nodes across 4 boards, 30 ticks, 7 samples");
  const results = await page.evaluate(async (compare) => {
    const { BoardArchive } = await import("/js/persistence.js");
    const current = await import("/js/job-lifecycle.js");
    const versions = compare ? [await import("/js/job-baseline.js"), current] : [current];
    const samples = [];
    for (const jobCount of [1, 16]) {
      const rows = versions.map(() => []);
      for (let round = 0; round <= 7; round++) {
        for (let offset = 0; offset < versions.length; offset++) {
          const index = (round + offset) % versions.length;
          const boards = Array.from({ length: 4 }, (_, b) => ({
            title: "画布" + b, x: 0, y: 0, z: 1,
            nodes: Array.from({ length: 50 }, (_, i) => ({
              id: "n" + i, k: "video", x: i * 400, y: b * 340, links: [],
              p: { aspect: "16:9", mp: "0.5", seconds: 5, prompt: "雨后的站台，列车缓缓驶入。" },
              job: i * 4 + b < jobCount ? "job-" + b + "-" + i : undefined,
            })),
          }));
          let writes = 0;
          let polls = 0;
          const archive = new BoardArchive(localStorage, { key: "bench" });
          const loop = versions[index].createJobLoop({
            getBoards: () => boards,
            poll: async (node) => {
              polls++;
              node.msg = "采样";
              node.pct = (node.pct || 0) + 1;
            },
            persist() {
              if (!archive.save({ boards, index: 0 }).ok) throw Error("benchmark write failed");
              writes++;
            },
            schedule() {},
          });
          const start = performance.now();
          for (let tick = 0; tick < 30; tick++) await loop.tick();
          const ms = performance.now() - start;
          const saved = JSON.parse(localStorage.bench).boards.flatMap((b) => b.nodes).filter((n) => n.job);
          if (!writes || polls !== 30 * jobCount || saved.length !== jobCount || saved.some((n) => n.pct !== 30)) {
            throw Error("scheduler dropped progress");
          }
          if (round) rows[index].push({ ms, writes, polls });
        }
      }
      for (const row of rows) {
        const times = row.map((r) => r.ms).sort((a, b) => a - b);
        samples.push({ jobCount, writes: row[0].writes, polls: row[0].polls, medianMs: times[3], times });
      }
    }
    return samples;
  }, Boolean(base));
  for (const [i, sample] of results.entries()) {
    console.log(base && i % 2 === 0 ? base : "workspace", JSON.stringify(sample));
  }
} finally {
  await browser.close();
  await host.close();
}
