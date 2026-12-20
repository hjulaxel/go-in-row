/**
 * Serving the built client: hashed assets are immutable and never fall back
 * to index.html (an open tab must get a 404 for a chunk removed by a deploy),
 * index.html is revalidated, unknown API paths stay JSON 404s.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, finishApp } from './app';

let dir: string;
let server: http.Server;
let base: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gir-dist-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Go in Row</title>');
  fs.writeFileSync(path.join(dir, 'assets', 'Game-abc123.js'), 'export default 1;');
  fs.writeFileSync(path.join(dir, 'favicon.svg'), '<svg/>');
  // createApp() mounts session loading on the API router; no API routes are called here.
  const { app, api } = createApp();
  finishApp(app, api, dir);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('client files', () => {
  it('serves hashed assets with immutable caching', async () => {
    const res = await fetch(`${base}/assets/Game-abc123.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/javascript/);
    expect(res.headers.get('cache-control')).toMatch(/immutable/);
    expect(res.headers.get('cache-control')).toMatch(/max-age=31536000/);
  });

  it('answers 404 (not index.html) for an asset that no longer exists', async () => {
    const res = await fetch(`${base}/assets/Game-OLDHASH.js`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).not.toMatch(/html/);
  });

  it('serves index.html for app routes, revalidated on every load', async () => {
    const res = await fetch(`${base}/game/abc123`, { headers: { accept: 'text/html' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/html/);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toContain('Go in Row');
  });

  it('serves other static files and keeps API 404s as JSON', async () => {
    expect((await fetch(`${base}/favicon.svg`)).status).toBe(200);
    expect((await fetch(`${base}/nope.json`, { headers: { accept: 'application/json' } })).status).toBe(404);
    const api = await fetch(`${base}/api/nope`);
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: 'Unknown API endpoint' });
  });
});
