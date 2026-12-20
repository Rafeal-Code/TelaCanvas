// Screenshot set for the step-by-step visual review of the panel.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/review.mjs <step> [tag] [only]
//   step: console | ...        tag: file prefix (default "r")        only: comma list of shot names to keep
// Needs the static server first: node dev/serve.mjs 17898
// Output: dev/shots/<tag>-<name>.png — close-ups are taken at 2x so 12px text stays readable.
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const base = process.env.PLAY_URL ?? 'http://127.0.0.1:17898';
const [step = 'console', tag = 'r', only = ''] = process.argv.slice(2);
const outDir = join(root, 'dev', 'shots');
await mkdir(outDir, { recursive: true });
const want = (name) => !only || only.split(',').includes(name);
const errors = [];

const browser = await chromium.launch({ channel: 'msedge', headless: true });

/** open the mock panel in a fresh context; scale 2 for close-ups, 1 for whole views */
async function visit(opts = {}, fn) {
  if (typeof opts === 'function') [opts, fn] = [{}, opts];
  const { w = 1600, h = 900, scale = 1, noai = false, dark = false } = opts;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  if (dark) await page.emulateMedia({ colorScheme: 'dark' });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(5000);
  await page.goto(`${base}/?mock=1${noai ? '&noai=1' : ''}`, { waitUntil: 'load' });
  await page.waitForSelector('.topbar', { timeout: 20000 });
  await page.waitForTimeout(450);
  const path = (name) => join(outDir, `${tag}-${name}.png`);
  const api = {
    page,
    /** whole viewport */
    view: async (name) => (await page.screenshot({ path: path(name) }), path(name)),
    /** one element, enlarged by the context scale */
    close: async (name, selector) => (await page.locator(selector).first().screenshot({ path: path(name) }), path(name)),
    /** a box around the first match of each selector, with padding */
    around: async (name, selectors, pad = 16) => {
      const box = await page.evaluate(
        ([sels, p]) => {
          let r = null;
          for (const s of sels)
            for (const el of document.querySelectorAll(s)) {
              const b = el.getBoundingClientRect();
              if (b.width < 1 || b.height < 1) continue;
              r = r ? { x: Math.min(r.x, b.x), y: Math.min(r.y, b.y), right: Math.max(r.right, b.right), bottom: Math.max(r.bottom, b.bottom) } : { x: b.x, y: b.y, right: b.right, bottom: b.bottom };
            }
          return r && { x: Math.max(0, r.x - p), y: Math.max(0, r.y - p), width: r.right - r.x + 2 * p, height: r.bottom - r.y + 2 * p };
        },
        [selectors, pad],
      );
      if (!box) return null;
      await page.screenshot({ path: path(name), clip: box });
      return path(name);
    },
  };
  try {
    return await fn(api);
  } finally {
    await ctx.close();
  }
}

const dock = (page, title) => page.click(`.dock-btn[title="${title}"]`).then(() => page.waitForTimeout(350));
const fit = async (page) => {
  await dock(page, '画布');
  await page.click('.zoom .icon-btn[title^="适配画布"]');
  await page.waitForTimeout(350);
};
const openConsoleModal = (page) => page.click('.dock-btn[title="让 AI 规划结构、写出整集"]').then(() => page.waitForSelector('.modal .console'));

const steps = {
  /** 创作台: the dropdowns, the primary action, the no-AI state */
  async console() {
    await visit({ scale: 2 }, async ({ page, close, around }) => {
      await fit(page);
      const native = (await page.locator('.console select.select').count()) > 0;
      console.log(JSON.stringify({ zoom: (await page.locator('.zoom-value').innerText()).trim(), nativeSelect: native }));
      if (want('console-card')) console.log(await close('console-card', '.node[data-kind="console"]'));
      if (native) return;
      if (want('console-open')) {
        await page.click('.node[data-kind="console"] .sel');
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await around('console-open', ['.node[data-kind="console"]', '.pop.sel-pop']));
        await page.keyboard.press('Escape');
      }
      if (want('console-scene-open')) {
        // 场景医生 is the first scene-scoped skill: it brings up the second dropdown
        await page.click('.node[data-kind="console"] .sel');
        await page.click('.pop.sel-pop button:has-text("场景医生")');
        await page.locator('.node[data-kind="console"] .sel').nth(1).click();
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await around('console-scene-open', ['.node[data-kind="console"]', '.pop.sel-pop']));
        await page.keyboard.press('Escape');
      }
    });
    await visit(async ({ page, view }) => {
      if (!want('canvas-open-1x') || (await page.locator('.console select.select').count())) return;
      await fit(page);
      await page.click('.node[data-kind="console"] .sel');
      await page.waitForSelector('.pop.sel-pop');
      await page.waitForTimeout(250);
      console.log(await view('canvas-open-1x'));
    });
    // the modal twin at panel widths
    for (const w of [560, 420]) {
      if (!want(`console-modal-open-${w}`)) continue;
      await visit({ w, h: 900 }, async ({ page, view }) => {
        await dock(page, '剧本页');
        if ((await page.locator('.modal .console select.select').count())) return;
        await openConsoleModal(page);
        await page.click('.modal .console .sel');
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await view(`console-modal-open-${w}`));
      });
    }
    if (want('console-open-dark'))
      await visit({ scale: 2, dark: true }, async ({ page, around }) => {
        await fit(page);
        if (await page.locator('.console select.select').count()) return;
        await page.click('.node[data-kind="console"] .sel');
        await page.waitForSelector('.pop.sel-pop');
        await page.waitForTimeout(250);
        console.log(await around('console-open-dark', ['.node[data-kind="console"]', '.pop.sel-pop']));
      });
    // no AI key yet
    await visit({ scale: 2, noai: true }, async ({ page, close }) => {
      if (!want('console-noai')) return;
      await fit(page);
      console.log(await close('console-noai', '.node[data-kind="console"]'));
    });
    await visit({ w: 560, h: 900, noai: true }, async ({ page, view }) => {
      if (!want('console-noai-modal-560')) return;
      await dock(page, '剧本页');
      await openConsoleModal(page);
      await page.waitForTimeout(300);
      console.log(await view('console-noai-modal-560'));
    });
  },

  /** 创作台 dropdown by keyboard, and Escape inside the modal */
  async consoleKeys() {
    await visit({ w: 560, h: 900 }, async ({ page }) => {
      await dock(page, '剧本页');
      await openConsoleModal(page);
      const trigger = page.locator('.modal .console .sel').first();
      const label = () => trigger.locator('.sel-label').innerText();
      const start = await label();
      // arrow key opens, arrows walk, Enter picks
      await trigger.focus();
      await page.keyboard.press('ArrowDown');
      await page.waitForSelector('.pop.sel-pop');
      const focusedList = await page.evaluate(() => document.activeElement?.classList.contains('sel-list'));
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      const cursor = await page.evaluate(() => document.querySelector('.sel-opt.is-cursor .sel-opt-label')?.textContent);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      const afterPick = await label();
      const popGone = (await page.locator('.pop.sel-pop').count()) === 0;
      const focusBack = await page.evaluate(() => document.activeElement?.classList.contains('sel'));
      const activeNow = await page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`.slice(0, 60));
      // Escape closes the dropdown but leaves the modal; a second Escape closes the modal
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      const modalStillOpen = (await page.locator('.modal').count()) === 1;
      // click outside dismisses the dropdown only
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      await page.mouse.click(20, 450);
      await page.waitForTimeout(150);
      const dismissed = (await page.locator('.pop.sel-pop').count()) === 0 && (await page.locator('.modal').count()) === 1;
      // the popover stays inside the viewport
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      const box = await page.locator('.pop.sel-pop').first().boundingBox();
      const inside = box.x >= 0 && box.y >= 0 && box.x + box.width <= 560 && box.y + box.height <= 900;
      console.log(JSON.stringify({ start, focusedList, cursor, afterPick, popGone, focusBack, activeNow, modalStillOpen, dismissed, box, inside }));
    });
  },

  /** 创作台 dropdown while the canvas is zoomed / panned / the panel resized underneath it */
  async consoleFollow() {
    await visit({ w: 1360, h: 980, scale: 2 }, async ({ page, around }) => {
      await fit(page);
      const trigger = page.locator('.node[data-kind="console"] .sel');
      const pop = page.locator('.pop.sel-pop');
      /** popover offset from the trigger; dx 0 and a small |dy| = still attached */
      const gap = async () => {
        const t = await trigger.boundingBox();
        const p = await pop.boundingBox().catch(() => null);
        return { open: !!p, dx: p ? Math.round(p.x - t.x) : null, dy: p ? Math.round(p.y - (t.y + t.height)) : null, w: p ? Math.round(p.width) : null, tw: Math.round(t.width) };
      };
      /** a point on the bare canvas: no card, no popover, no bar */
      const free = () =>
        page.evaluate(() => {
          for (let y = 220; y < innerHeight - 130; y += 24)
            for (let x = 40; x < innerWidth - 80; x += 24) {
              const el = document.elementFromPoint(x, y);
              if (el && el.classList.contains('canvas')) return { x, y };
            }
          return null;
        });
      await trigger.click();
      await page.waitForSelector('.pop.sel-pop');
      await page.waitForTimeout(250);
      const atOpen = await gap();
      // mouse wheel over the canvas zooms it around the cursor
      const p1 = await free();
      await page.mouse.move(p1.x, p1.y);
      await page.mouse.wheel(0, -240);
      await page.waitForTimeout(400);
      const afterZoom = await gap();
      // the panel got wider
      await page.setViewportSize({ width: 1800, height: 980 });
      await page.waitForTimeout(400);
      const afterResize = await gap();
      if (want('follow-attached')) console.log(await around('follow-attached', ['.node[data-kind="console"]', '.pop.sel-pop']));
      // pan the canvas with small wheel steps until the trigger has left the screen (a drag would
      // count as a click outside and close the dropdown for a different reason)
      const p2 = await free();
      let pans = 0;
      for (; pans < 160 && (await pop.count()); pans++) {
        await page.mouse.move(p2.x, p2.y);
        await page.mouse.wheel(0, 14);
        await page.waitForTimeout(30);
      }
      // hidden = off the screen, or tucked under a bar (nothing of the trigger is on top any more)
      const hidden = await page.evaluate(() => {
        const a = document.querySelector('.node[data-kind="console"] .sel-anchor');
        const r = a.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return r.bottom <= 0 || r.top >= innerHeight || !top || !a.contains(top);
      });
      const closedHidden = (await pop.count()) === 0 && hidden;
      console.log(JSON.stringify({ atOpen, afterZoom, afterResize, pans, triggerTop: Math.round((await trigger.boundingBox()).y), closedHidden }));
    });
  },
};

try {
  await steps[step]();
} catch (e) {
  console.log(JSON.stringify({ failed: String(e.message).split('\n').slice(0, 4).join(' | ').slice(0, 500) }));
}
console.log(JSON.stringify({ errors }));
await browser.close();
