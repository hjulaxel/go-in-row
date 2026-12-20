/**
 * Security headers, the canonical-host redirect and the same-origin checks
 * for API writes and socket handshakes.
 */
import fs from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseTrustProxy } from '../config';
import { createApp, finishApp } from './app';
import { canonicalOrigin, contentSecurityPolicy, isAllowedOrigin, type SecurityOptions } from './security';

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** Raw request, so tests can set Host, Origin and X-Forwarded-* freely. */
function request(port: number, method: string, urlPath: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

let dir: string;
const servers: http.Server[] = [];

async function serve(security: SecurityOptions): Promise<number> {
  const { app, api } = createApp(security);
  api.post('/echo', (_req, res) => res.json({ ok: true }));
  finishApp(app, api, dir);
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

let prod: number;
let dev: number;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gir-sec-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Go in Row</title>');
  prod = await serve({ publicUrl: 'https://goinrow.example', production: true });
  dev = await serve({ publicUrl: '', production: false });
});

afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
  fs.rmSync(dir, { recursive: true, force: true });
});

const onSite = { host: 'goinrow.example', 'x-forwarded-proto': 'https' };

describe('security headers', () => {
  it('sends a strict policy with pages and API answers', async () => {
    for (const p of ['/', '/api/nope', '/health']) {
      const res = await request(prod, 'GET', p, { ...onSite, accept: 'text/html' });
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
      const csp = String(res.headers['content-security-policy']);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self';");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("connect-src 'self' wss://goinrow.example");
      expect(csp).toContain('upgrade-insecure-requests');
    }
  });

  it('sends HSTS in production over HTTPS only', async () => {
    const https = await request(prod, 'GET', '/', onSite);
    expect(https.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    const plain = await request(prod, 'GET', '/', { host: 'goinrow.example' });
    expect(plain.headers['strict-transport-security']).toBeUndefined();
    const devHttps = await request(dev, 'GET', '/', { host: 'localhost:8080', 'x-forwarded-proto': 'https' });
    expect(devHttps.headers['strict-transport-security']).toBeUndefined();
  });

  it('allows plain ws: and no upgrades for local HTTP, and ignores odd Host values', () => {
    const local = contentSecurityPolicy('localhost:8080', false);
    expect(local).toContain("connect-src 'self' ws://localhost:8080;");
    expect(local).not.toContain('upgrade-insecure-requests');
    expect(contentSecurityPolicy(null, true)).toContain("connect-src 'self';");
  });

  it('keeps headers on development servers too', async () => {
    const res = await request(dev, 'GET', '/', { host: 'localhost:5173', accept: 'text/html' });
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toContain("connect-src 'self' ws://localhost:5173");
  });
});

describe('canonical host', () => {
  it('redirects other host names to PUBLIC_URL, keeping path and query', async () => {
    const res = await request(prod, 'GET', '/game/abc?x=1', { host: 'go-i-rad.up.railway.app' });
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe('https://goinrow.example/game/abc?x=1');
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    const www = await request(prod, 'GET', '/', { host: 'www.goinrow.example' });
    expect(www.headers.location).toBe('https://goinrow.example/');
  });

  it('keeps the method for writes (308)', async () => {
    const res = await request(prod, 'POST', '/api/echo', { host: 'go-i-rad.up.railway.app' });
    expect(res.status).toBe(308);
    expect(res.headers.location).toBe('https://goinrow.example/api/echo');
  });

  it('never redirects off-site, whatever the path looks like', async () => {
    const res = await request(prod, 'GET', '//evil.example/x', { host: 'go-i-rad.up.railway.app' });
    expect(res.headers.location).toBe('https://goinrow.example//evil.example/x');
  });

  it('serves the canonical host (any case, any port) and /health on any host', async () => {
    expect((await request(prod, 'GET', '/', { host: 'GoInRow.Example:443', accept: 'text/html' })).status).toBe(200);
    expect((await request(prod, 'GET', '/health', { host: 'healthcheck.railway.app' })).status).toBe(200);
  });

  it('is off in development and without PUBLIC_URL', async () => {
    expect((await request(dev, 'GET', '/', { host: 'anything.example', accept: 'text/html' })).status).toBe(200);
    expect(canonicalOrigin('')).toBeNull();
    expect(canonicalOrigin('not a url')).toBeNull();
    expect(canonicalOrigin('ftp://goinrow.example')).toBeNull();
    expect(canonicalOrigin('https://GoInRow.example/')?.origin).toBe('https://goinrow.example');
  });
});

describe('same-origin API writes', () => {
  const post = (headers: Record<string, string>) => request(prod, 'POST', '/api/echo', { ...onSite, ...headers });

  it('accepts writes from the site itself and from non-browser clients', async () => {
    expect((await post({ origin: 'https://goinrow.example' })).status).toBe(200);
    expect((await post({})).status).toBe(200);
    expect((await post({ 'sec-fetch-site': 'same-origin' })).status).toBe(200);
  });

  it('refuses writes from other sites', async () => {
    const cases: Record<string, string>[] = [
      { origin: 'https://evil.example' },
      { origin: 'https://goinrow.example.evil.example' },
      { origin: 'null' },
      { origin: 'garbage' },
      { 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of cases) {
      const res = await post(headers);
      expect(res.status, JSON.stringify(headers)).toBe(403);
      expect(JSON.parse(res.body)).toEqual({ error: 'Cross-site request refused' });
    }
  });

  it('lets reads through (they change nothing) and is off in development', async () => {
    expect((await request(prod, 'GET', '/api/nope', { ...onSite, origin: 'https://evil.example' })).status).toBe(404);
    expect((await request(dev, 'POST', '/api/echo', { host: 'localhost:8080', origin: 'https://evil.example' })).status).toBe(200);
  });
});

describe('isAllowedOrigin (socket handshakes)', () => {
  const req = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;

  it('matches the Host header, a proxy-forwarded host or PUBLIC_URL', () => {
    expect(isAllowedOrigin(req({ host: 'go-i-rad.up.railway.app', origin: 'https://go-i-rad.up.railway.app' }), '')).toBe(true);
    expect(isAllowedOrigin(req({ host: 'internal:8080', 'x-forwarded-host': 'goinrow.example', origin: 'https://goinrow.example' }), '')).toBe(true);
    expect(isAllowedOrigin(req({ host: 'internal:8080', origin: 'https://goinrow.example' }), 'https://goinrow.example')).toBe(true);
    expect(isAllowedOrigin(req({ host: 'localhost:5173', origin: 'http://localhost:5173' }), '')).toBe(true);
  });

  it('refuses other origins', () => {
    expect(isAllowedOrigin(req({ host: 'goinrow.example', origin: 'https://evil.example' }), 'https://goinrow.example')).toBe(false);
    expect(isAllowedOrigin(req({ host: 'goinrow.example', origin: 'http://goinrow.example:8443' }), '')).toBe(false);
    expect(isAllowedOrigin(req({ host: 'goinrow.example', 'sec-fetch-site': 'cross-site' }), '')).toBe(false);
    expect(isAllowedOrigin(req({ host: 'goinrow.example' }), '')).toBe(true);
  });
});

describe('TRUST_PROXY', () => {
  it('defaults to one proxy (Railway) and accepts counts, booleans and address lists', () => {
    expect(parseTrustProxy(undefined)).toBe(1);
    expect(parseTrustProxy('')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
  });
});
