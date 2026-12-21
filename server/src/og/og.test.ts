/**
 * Link previews end to end: pages served through finishApp() with each
 * page's tags (real games, challenges and players in the in-memory server),
 * the pictures they point to, escaping, unknown ids and caching.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Express, Request } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Challenge } from '@gir/shared';
import { ROOT_DIR } from '../config';
import { FIVE_FOR_BLACK, newGame, playOut, registeredPlayer, uniqueName } from '../games/testkit';
import { createApp, finishApp, type PageHtml } from '../http/app';
import { startTestServer, type TestServer } from '../testing/harness';
import { createUser } from '../users/repo';
import { DEFAULT_TITLE } from './html';
import { clearImageCache, createPageHtml, ogRouter } from './index';
import { decodePng, pngSize, PNG_SIGNATURE } from './testkit';

let srv: TestServer; // owns the in-memory database, the games and the challenges
let dir: string;
const servers: http.Server[] = [];

/** An app serving `dir` the way server.ts does, on its own port. */
async function site(opts: { pageHtml?: PageHtml; total?: number } = {}): Promise<string> {
  const { app, api } = createApp({ publicUrl: '', production: false });
  app.use(ogRouter({ total: opts.total ?? 10_000, perAddress: 10_000 }));
  finishApp(app as Express, api, dir, opts.pageHtml ?? createPageHtml({ publicUrl: '' }));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

let base: string;

beforeAll(async () => {
  srv = await startTestServer();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gir-og-'));
  // The real index.html, with its page-meta comments and defaults.
  fs.copyFileSync(path.join(ROOT_DIR, 'client', 'index.html'), path.join(dir, 'index.html'));
  base = await site();
});

afterAll(async () => {
  for (const s of servers) await new Promise<void>((resolve) => s.close(() => resolve()));
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const unescape = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

interface Page {
  status: number;
  headers: Headers;
  html: string;
  /** Unescaped content of a meta tag (null when missing). */
  tag(key: string): string | null;
  title(): string | null;
}

async function page(p: string, headers: Record<string, string> = {}, at = base): Promise<Page> {
  const res = await fetch(at + p, { headers: { accept: 'text/html', ...headers } });
  const html = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    html,
    tag(key) {
      const all = [...html.matchAll(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)" />`, 'g'))];
      if (all.length > 1) throw new Error(`${key} appears ${all.length} times`);
      return all.length ? unescape(all[0][1]) : null;
    },
    title() {
      const m = /<title>([^<]*)<\/title>/.exec(html);
      return m ? unescape(m[1]) : null;
    },
  };
}

async function image(url: string) {
  const res = await fetch(url);
  const body = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, body };
}

function expectDefaults(p: Page) {
  expect(p.status).toBe(200);
  expect(p.tag('og:title')).toBe(DEFAULT_TITLE);
  expect(p.tag('og:image')).toBe(`${base}/og/default.png`);
  expect(p.title()).toBe('Go in Row');
}

describe('site defaults', () => {
  it('serves the defaults on other pages, with absolute addresses from the request', async () => {
    const p = await page('/learn');
    expectDefaults(p);
    expect(p.tag('og:url')).toBe(`${base}/learn`);
    expect(p.tag('og:site_name')).toBe('Go in Row');
    expect(p.tag('og:image:width')).toBe('1200');
    expect(p.tag('twitter:card')).toBe('summary_large_image');
    expect(p.html).toContain('<div id="root"></div>');
  });

  it('serves the site picture, cached for a day and usable by other sites', async () => {
    const img = await image(`${base}/og/default.png`);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(img.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(img.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect([...img.body.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(pngSize(img.body)).toEqual({ width: 1200, height: 630 });
  });

  it('keeps index.html revalidated on every load (ETag, 304)', async () => {
    const first = await page('/learn');
    expect(first.headers.get('cache-control')).toBe('no-cache');
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();
    // node:http, not fetch: fetch adds Cache-Control: no-cache to conditional requests.
    const status = await new Promise<number>((resolve, reject) => {
      http.get(`${base}/learn`, { headers: { accept: 'text/html', 'if-none-match': etag! } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on('error', reject);
    });
    expect(status).toBe(304);
  });

  it('answers 404 for unknown pictures', async () => {
    expect((await image(`${base}/og/nope.png`)).status).toBe(404);
    expect((await image(`${base}/og/game/nope1234/0.png`)).status).toBe(404);
  });
});

describe('game pages', () => {
  it('describes a live game and links its current position', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const view = await newGame(alice, bob, { rated: true });
    await playOut(alice, bob, view.id, ['G7', 'H8', 'G8']);

    const p = await page(`/game/${view.id}`);
    expect(p.tag('og:title')).toBe(`${bob.username} (1500) vs ${alice.username} (1500)`);
    expect(p.title()).toBe(`${bob.username} vs ${alice.username} · Go in Row`);
    expect(p.tag('og:description')).toBe('Rated 3+2 blitz · Live now · move 3');
    expect(p.tag('description')).toBe('Rated 3+2 blitz · Live now · move 3');
    expect(p.tag('og:url')).toBe(`${base}/game/${view.id}`);
    expect(p.tag('og:image')).toBe(`${base}/og/game/${view.id}/3.png`);
    expect(p.tag('og:image:alt')).toBe(`The board after move 3 of ${bob.username} vs ${alice.username}.`);

    clearImageCache();
    const img = await image(p.tag('og:image')!);
    expect(img.status).toBe(200);
    expect(img.headers.get('cache-control')).toBe('public, max-age=60');
    expect(img.headers.get('server-timing')).toMatch(/^render;dur=\d+(\.\d)?$/);
    const decoded = decodePng(img.body);
    expect([decoded.width, decoded.height]).toEqual([1200, 630]);
    // A second request comes from the cache: no new render.
    const again = await image(p.tag('og:image')!);
    expect(again.headers.get('server-timing')).toBeNull();
    expect(Buffer.from(again.body).equals(Buffer.from(img.body))).toBe(true);
    // Earlier plies exist; later ones don't.
    expect((await image(`${base}/og/game/${view.id}/0.png`)).status).toBe(200);
    expect((await image(`${base}/og/game/${view.id}/4.png`)).status).toBe(404);
  });

  it('gives the result of a finished game, its final position cached long, and its analysis page', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const view = await newGame(alice, bob);
    await playOut(alice, bob, view.id, FIVE_FOR_BLACK);

    const p = await page(`/game/${view.id}`);
    expect(p.tag('og:title')).toBe(`${bob.username} vs ${alice.username}`);
    expect(p.tag('og:description')).toBe(`Casual 3+2 blitz · ${alice.username} won with five in a row · 9 moves`);
    expect(p.tag('og:image:alt')).toBe(`The final position of ${bob.username} vs ${alice.username}.`);
    const img = await image(p.tag('og:image')!);
    expect(p.tag('og:image')).toBe(`${base}/og/game/${view.id}/9.png`);
    expect(img.status).toBe(200);
    expect(img.headers.get('cache-control')).toBe('public, max-age=2592000');

    const a = await page(`/analysis/${view.id}`);
    expect(a.tag('og:title')).toBe(`Analysis: ${alice.username} vs ${bob.username}`);
    expect(a.title()).toBe(`Analysis: ${alice.username} vs ${bob.username} · Go in Row`);
    expect(a.tag('og:url')).toBe(`${base}/analysis/${view.id}`);
    expect(a.tag('og:image')).toBe(`${base}/og/game/${view.id}/9.png`);
  });

  it('falls back to the defaults for unknown or malformed ids, quickly', async () => {
    const start = Date.now();
    expectDefaults(await page('/game/nope1234'));
    expectDefaults(await page('/analysis/nope1234'));
    expectDefaults(await page(`/game/${encodeURIComponent('"><script>')}`));
    expectDefaults(await page(`/game/${'x'.repeat(41)}`));
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe('analysis links', () => {
  it('previews a shared position', async () => {
    const p = await page('/analysis?moves=g7,h8,g8&ply=2&utm_source=chat');
    expect(p.tag('og:title')).toBe('Analysis: position after move 2');
    expect(p.tag('og:description')).toBe('Black to play · 3 moves in this line');
    expect(p.title()).toBe('Analysis board · Go in Row');
    expect(p.tag('og:url')).toBe(`${base}/analysis?moves=G7,H8,G8&ply=2`);
    expect(p.tag('og:image')).toBe(`${base}/og/analysis.png?moves=G7,H8,G8&ply=2`);
    const img = await image(p.tag('og:image')!);
    expect(img.status).toBe(200);
    expect(img.headers.get('cache-control')).toBe('public, max-age=2592000');
    expect(pngSize(img.body)).toEqual({ width: 1200, height: 630 });
  });

  it('falls back to the defaults for broken links, and has no picture for them', async () => {
    expectDefaults(await page('/analysis'));
    expectDefaults(await page('/analysis?moves=G7,G7'));
    expectDefaults(await page(`/analysis?moves=${encodeURIComponent('"><script>alert(1)</script>')}`));
    expect((await image(`${base}/og/analysis.png?moves=G7,G7`)).status).toBe(404);
    expect((await image(`${base}/og/analysis.png?moves=G7&ply=9`)).status).toBe(404);
  });
});

describe('challenge pages', () => {
  const tc = { kind: 'realtime', initial: 300, increment: 3 } as const;

  it('previews an open challenge link, then its outcome', async () => {
    const alice = await registeredPlayer(srv);
    const ch = await alice.client.post<Challenge>('/api/challenges', { timeControl: tc, rated: false, color: 'black' });
    const p = await page(`/challenge/${ch.id}`);
    expect(p.tag('og:title')).toBe(`${alice.username} challenges you to a game`);
    expect(p.tag('og:description')).toBe(`Casual 5+3 blitz · ${alice.username} plays Black`);
    expect(p.tag('og:image')).toBe(`${base}/og/board.png`);
    expect(p.title()).toBe('Challenge · Go in Row');
    expect((await image(p.tag('og:image')!)).status).toBe(200);

    await alice.client.post(`/api/challenges/${ch.id}/cancel`);
    const after = await page(`/challenge/${ch.id}`);
    expect(after.tag('og:title')).toBe(`Challenge from ${alice.username}`);
    expect(after.tag('og:description')).toBe('This challenge was canceled.');
  });

  it('shows nothing of a direct challenge (only its two players may see it)', async () => {
    const alice = await registeredPlayer(srv);
    const bob = await registeredPlayer(srv);
    const ch = await alice.client.post<Challenge>('/api/challenges', { to: bob.username, timeControl: tc, rated: true, color: 'random' });
    const p = await page(`/challenge/${ch.id}`);
    expectDefaults(p);
    expect(p.html).not.toContain(alice.username);
    expect(p.html).not.toContain(bob.username);
    expectDefaults(await page('/challenge/nope1234'));
  });
});

describe('profiles', () => {
  it('shows rating and games played', async () => {
    const carol = await registeredPlayer(srv);
    const dave = await registeredPlayer(srv);
    const view = await newGame(carol, dave);
    await playOut(carol, dave, view.id, FIVE_FOR_BLACK);
    const p = await page(`/@/${carol.username}`);
    expect(p.tag('og:title')).toBe(carol.username);
    expect(p.tag('og:description')).toBe('Rating 1500? · 1 game: 1 win, 0 losses, 0 draws');
    expect(p.tag('og:type')).toBe('profile');
    expect(p.tag('profile:username')).toBe(carol.username);
    expect(p.title()).toBe(`${carol.username} · Go in Row`);
    expect(p.tag('og:image')).toBe(`${base}/og/default.png`);
  });

  it('gives the defaults for guests and unknown names', async () => {
    const guest = await srv.client();
    expectDefaults(await page(`/@/${guest.me.username}`));
    expectDefaults(await page(`/@/${uniqueName('nobody')}`));
    expectDefaults(await page(`/@/${'x'.repeat(41)}`));
  });

  it('escapes a hostile username everywhere', async () => {
    const name = `"><script>alert(1)</script>'&`;
    const hostile = await createUser({ username: name });
    const bob = await registeredPlayer(srv);
    const view = await newGame(bob, hostile);

    for (const p of [await page(`/@/${encodeURIComponent(name)}`), await page(`/game/${view.id}`)]) {
      expect(p.html).not.toContain('<script>alert');
      expect(p.html).not.toMatch(/content="[^"]*"><script>/);
      expect(p.html).toContain('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&#39;&amp;');
    }
    expect((await page(`/@/${encodeURIComponent(name)}`)).tag('og:title')).toBe(name);
    expect((await page(`/game/${view.id}`)).tag('og:title')).toBe(`${name} vs ${bob.username}`);
  });
});

describe('addresses and failures', () => {
  const fakeReq = (host: string) => ({ path: '/learn', originalUrl: '/learn', protocol: 'http', headers: { host } }) as unknown as Request;
  const index = fs.readFileSync(path.join(ROOT_DIR, 'client', 'index.html'), 'utf8');

  it('uses PUBLIC_URL when set, else the request host (checked)', async () => {
    const withPublic = await createPageHtml({ publicUrl: 'https://goinrow.com/' })(fakeReq('evil.test'), index);
    expect(withPublic).toContain('content="https://goinrow.com/og/default.png"');
    expect(withPublic).not.toContain('evil.test');
    const dev = await createPageHtml({ publicUrl: '' })(fakeReq('localhost:5173'), index);
    expect(dev).toContain('content="http://localhost:5173/og/default.png"');
    const odd = await createPageHtml({ publicUrl: '' })(fakeReq('a b"c'), index);
    expect(odd).toContain('content="http://localhost/og/default.png"');
  });

  it('still serves index.html when building the tags fails', async () => {
    const broken = await site({ pageHtml: () => Promise.reject(new Error('boom')) });
    const p = await page('/game/abc', {}, broken);
    expect(p.status).toBe(200);
    expect(p.html).toContain('<!-- page-meta -->');
    expect(p.headers.get('cache-control')).toBe('no-cache');
  });

  it('limits fresh renders, not cached pictures', async () => {
    clearImageCache();
    const limited = await site({ total: 2 });
    expect((await image(`${limited}/og/analysis.png?moves=A1`)).status).toBe(200);
    expect((await image(`${limited}/og/analysis.png?moves=A2`)).status).toBe(200);
    const refused = await image(`${limited}/og/analysis.png?moves=A3`);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect(refused.headers.get('cache-control')).toBe('no-store');
    expect((await image(`${limited}/og/analysis.png?moves=A1`)).status).toBe(200);
  });
});
