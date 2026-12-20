// Shared helpers for the end-to-end scripts: boot the production bundle on a
// random port with an in-memory database, and open browser contexts that each
// act as a separate person.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Playwright is preinstalled globally in CI/dev containers (not a project
// dependency); `require` resolves it through NODE_PATH where ESM imports can't.
const { chromium } = createRequire(import.meta.url)('playwright');

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ARTIFACTS = path.join(ROOT, 'e2e', 'artifacts');
mkdirSync(ARTIFACTS, { recursive: true });

async function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Start `node server/dist/index.js`. Run `npm run build` first. */
export async function startServer(env = {}) {
  const port = await freePort();
  const child = spawn('node', ['server/dist/index.js'], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), DATA_DIR: 'memory', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs = [];
  child.stdout.on('data', (d) => logs.push(d.toString()));
  child.stderr.on('data', (d) => logs.push(d.toString()));
  const url = `http://localhost:${port}`;
  let up = false;
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) {
        up = true;
        break;
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!up) throw new Error(`server did not start:\n${logs.join('')}`);
  return {
    url,
    logs,
    /** Log lines that mention an error or an unhandled rejection. */
    errorLines() {
      return logs
        .join('')
        .split('\n')
        .filter((l) => /error|unhandled/i.test(l));
    },
    async stop() {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
    },
  };
}

export async function launch() {
  return chromium.launch();
}

/**
 * Recorders installed before any page script runs:
 *  - window.__sounds: every AudioParam value set ({t, v}); playSound() sets
 *    oscillator frequencies through `.value`, so 'start' shows up as 523 → 784.
 *  - window.__notifications: desktop notifications ({t, title, body}); the
 *    Notification API is replaced by a recorder with permission "granted",
 *    as for a person who allowed notifications.
 *  - window.__titles: every document.title change ({t, title}).
 *  - setHidden(true|false) via window.__setHidden: emulate the tab being in
 *    the background (document.hidden + visibilitychange).
 */
const RECORDERS = () => {
  const now = () => Date.now();
  window.__sounds = [];
  try {
    const desc = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
    Object.defineProperty(AudioParam.prototype, 'value', {
      configurable: true,
      get() {
        return desc.get.call(this);
      },
      set(v) {
        window.__sounds.push({ t: now(), v });
        desc.set.call(this, v);
      },
    });
  } catch {
    /* no Web Audio */
  }
  window.__notifications = [];
  class RecordingNotification {
    constructor(title, opts = {}) {
      window.__notifications.push({ t: now(), title, body: opts.body ?? '', tag: opts.tag ?? '' });
      this.onclick = null;
    }
    close() {}
    static get permission() {
      return 'granted';
    }
    static requestPermission() {
      return Promise.resolve('granted');
    }
  }
  window.Notification = RecordingNotification;
  window.__titles = [];
  const titleDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'title');
  Object.defineProperty(document, 'title', {
    configurable: true,
    get() {
      return titleDesc.get.call(this);
    },
    set(v) {
      window.__titles.push({ t: now(), title: String(v) });
      titleDesc.set.call(this, v);
    },
  });
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  window.__setHidden = (h) => {
    hidden = !!h;
    document.dispatchEvent(new Event('visibilitychange'));
    if (!hidden) window.dispatchEvent(new Event('focus'));
  };
};

/** A browser context = one person. Collects console errors and page errors. */
export async function person(browser, baseURL, name, opts = {}) {
  const context = await browser.newContext({ baseURL, viewport: opts.viewport ?? { width: 1400, height: 900 }, deviceScaleFactor: 1 });
  if (opts.instrument !== false) await context.addInitScript(RECORDERS);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const loc = m.location();
      errors.push(`[${name}] console: ${m.text()}${loc?.url ? ` (${loc.url.replace(baseURL, '')})` : ''}`);
    }
  });
  page.on('pageerror', (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  return { name, context, page, errors };
}

export async function shot(page, file) {
  await page.screenshot({ path: path.join(ARTIFACTS, file), fullPage: true });
  return path.join('e2e', 'artifacts', file);
}

export function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll `fn` until it returns a truthy value; throws `msg` after `timeout` ms. */
export async function waitUntil(fn, { timeout = 10_000, interval = 150, msg = 'condition' } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    if (Date.now() > end) throw new Error(`Timed out after ${timeout} ms waiting for ${msg}${last instanceof Error ? ` (${last.message})` : ''}`);
    await sleep(interval);
  }
}

/* ------------------------------------------------------------------ */
/* Accounts                                                            */
/* ------------------------------------------------------------------ */

export const PASSWORD = 'stones-and-lines-42';

/** Sign up through /signup like a person: type the fields, press the button. */
export async function signup(p, username, password = PASSWORD) {
  const { page } = p;
  await page.goto('/signup');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  // Let the availability check finish so the field message does not move the button.
  await page.getByText(`${username} is available`).waitFor({ timeout: 5000 }).catch(() => undefined);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL((u) => new URL(u).pathname === '/', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Create a game' }).first().waitFor();
  p.username = username;
}

/* ------------------------------------------------------------------ */
/* The board                                                           */
/* ------------------------------------------------------------------ */

export const COLUMNS = 'ABCDEFGHJKLMN';
const SIZE = 13;

/** "K10" → {x, y} with (0,0) top-left. */
export function pointOf(coord) {
  const col = COLUMNS.indexOf(coord[0].toUpperCase());
  const row = Number(coord.slice(1));
  if (col < 0 || !(row >= 1 && row <= SIZE)) throw new Error(`bad coordinate ${coord}`);
  return { x: col, y: SIZE - row };
}

/** Screen position of a board point, from the SVG's viewBox and bounding box. */
export async function pointPosition(board, coord) {
  const { x, y } = pointOf(coord);
  const box = await board.boundingBox();
  if (!box) throw new Error('board not visible');
  const vb = (await board.getAttribute('viewBox')).split(/\s+/).map(Number);
  const W = vb[2];
  const m = (W - (SIZE - 1)) / 2;
  const scale = Math.min(box.width / W, box.height / vb[3]);
  const ox = box.x + (box.width - W * scale) / 2;
  const oy = box.y + (box.height - vb[3] * scale) / 2;
  return { x: ox + (m + x) * scale, y: oy + (m + y) * scale };
}

/** Click a board point like a person (moves the mouse there first so the hover preview runs). */
export async function clickPoint(page, board, coord) {
  const pos = await pointPosition(board, coord);
  await page.mouse.move(pos.x, pos.y);
  await page.mouse.click(pos.x, pos.y);
}

/** The game page's board. */
export const gameBoard = (page) => page.locator('svg[role="img"][aria-label^="Go in Row board"]');
/** The analysis page's board. */
export const analysisBoard = (page) => page.locator('svg[role="img"][aria-label^="Analysis board"]');

/** Number of moves the game page shows (from the board's accessible label). */
export async function shownMoves(page) {
  const label = (await gameBoard(page).getAttribute('aria-label')) ?? '';
  const m = /after move (\d+)/.exec(label);
  return m ? Number(m[1]) : 0;
}

/* ------------------------------------------------------------------ */
/* Recorders (see RECORDERS)                                           */
/* ------------------------------------------------------------------ */

/** Frequencies set since `since` (ms epoch). */
export async function soundsSince(page, since = 0) {
  return page.evaluate((t) => (window.__sounds ?? []).filter((s) => s.t >= t).map((s) => s.v), since);
}

/** Did playSound(name) run since `since`? Detected by its tone sequence. */
export async function heard(page, name, since = 0) {
  const SEQ = { start: [523, 784], notify: [880, 1175], challenge: [587, 880, 1175], end: [659, 523, 392], error: [180] };
  const vals = await soundsSince(page, since);
  const seq = SEQ[name];
  for (let i = 0; i + seq.length <= vals.length; i++) {
    if (seq.every((v, k) => vals[i + k] === v)) return true;
  }
  return false;
}

export async function notificationsSince(page, since = 0) {
  return page.evaluate((t) => (window.__notifications ?? []).filter((n) => n.t >= t), since);
}

export async function titlesSince(page, since = 0) {
  return page.evaluate((t) => (window.__titles ?? []).filter((n) => n.t >= t).map((n) => n.title), since);
}

export async function setHidden(page, hidden) {
  await page.evaluate((h) => window.__setHidden?.(h), hidden);
}

/** Texts of the visible toasts. */
export async function toastTexts(page) {
  return page.locator('[aria-live="polite"] > div[role="status"], [aria-live="polite"] > div[role="alert"]').allInnerTexts();
}
