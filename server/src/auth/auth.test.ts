import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sleep, startTestServer, type TestServer } from '../testing/harness';
import { AUTH_IP_LIMITS, resetLoginLimits } from './routes';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

describe('auth & sessions', () => {
  it('creates a guest session on first visit and keeps it', async () => {
    const c = await srv.client();
    expect(c.me.isGuest).toBe(true);
    expect(c.me.username).toMatch(/^guest-\d+$/);
    const again = await c.session();
    expect(again.id).toBe(c.me.id);
  });

  it('registers by upgrading the guest in place', async () => {
    const c = await srv.client();
    const guestId = c.me.id;
    const me = await c.register('Alice');
    expect(me.id).toBe(guestId);
    expect(me.isGuest).toBe(false);
    expect(me.username).toBe('Alice');
    expect(me.rating).toBe(1500);
    expect(me.provisional).toBe(true);
  });

  it('rejects duplicate, reserved and invalid usernames', async () => {
    const c = await srv.client();
    expect((await c.request('POST', '/api/auth/register', { username: 'alice', password: 'secret123' })).status).toBe(409);
    expect((await c.request('POST', '/api/auth/register', { username: 'guest-77', password: 'secret123' })).status).toBe(400);
    expect((await c.request('POST', '/api/auth/register', { username: 'x', password: 'secret123' })).status).toBe(400);
    expect((await c.request('POST', '/api/auth/register', { username: 'bobby', password: '123' })).status).toBe(400);
    const rude = await c.request<{ error: string }>('POST', '/api/auth/register', { username: 'Big_Ass', password: 'secret123' });
    expect(rude.status).toBe(400);
    expect(rude.data.error).toMatch(/isn’t allowed/);
  });

  it('logs in, logs out and gets a fresh guest afterwards', async () => {
    const c = await srv.client();
    expect((await c.request('POST', '/api/auth/login', { username: 'alice', password: 'nope' })).status).toBe(401);
    const me = await c.login('alice');
    expect(me.username).toBe('Alice');
    await c.post('/api/auth/logout');
    const after = await c.session();
    expect(after.isGuest).toBe(true);
  });

  it('authenticates sockets with the session cookie', async () => {
    const c = await srv.client();
    const s = await c.socket();
    expect(s.connected).toBe(true);
  });

  it('answers 409 (not 500) when two people register the same name at once', async () => {
    const clients = await Promise.all([1, 2, 3, 4].map(() => srv.client()));
    const results = await Promise.all(clients.map((c) => c.request('POST', '/api/auth/register', { username: 'Racer', password: 'secret123' })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    for (const r of results) if (r.status === 409) expect(r.data).toEqual({ error: 'That username is taken.' });
  });

  it('closes the sockets of a session when it signs out', async () => {
    const c = await srv.client();
    await c.register('Leaver');
    const s = await c.socket();
    const closed = new Promise<string>((resolve) => s.once('disconnect', (reason) => resolve(reason)));
    await c.post('/api/auth/logout');
    expect(await closed).toBe('io server disconnect');
  });

  it('closes the sockets of the other sessions after a password change', async () => {
    const here = await srv.client();
    await here.register('Changer');
    const hereSocket = await here.socket();
    const hereClosed = new Promise<string>((resolve) => hereSocket.once('disconnect', (reason) => resolve(reason)));
    const elsewhere = await srv.client();
    await elsewhere.login('Changer');
    const elsewhereSocket = await elsewhere.socket();
    const closed = new Promise<string>((resolve) => elsewhereSocket.once('disconnect', (reason) => resolve(reason)));
    const before = here.cookie;
    await here.post('/api/me/password', { currentPassword: 'secret123', newPassword: 'secret456' });
    expect(await closed).toBe('io server disconnect');
    // This browser stays signed in with a new token (copies of the old one end); its tab reconnects.
    expect(await hereClosed).toBe('io server disconnect');
    expect(here.cookie).not.toBe(before);
    expect((await here.session()).username).toBe('Changer');
    const again = await here.socket();
    await sleep(50);
    expect(again.connected).toBe(true);
    expect((await elsewhere.session()).isGuest).toBe(true);
  });

  it('limits new guest sessions and sign-ups per IP (local requests are exempt)', async () => {
    const fromIp = (ip: string, path: string, body?: unknown) =>
      fetch(`${srv.url}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    for (let i = 0; i < AUTH_IP_LIMITS.guestsPerHour; i++) expect((await fromIp('203.0.113.7', '/api/session')).status).toBe(200);
    expect((await fromIp('203.0.113.7', '/api/session')).status).toBe(429);
    expect((await fromIp('203.0.113.8', '/api/session')).status).toBe(200);
    expect((await srv.client()).me.isGuest).toBe(true); // localhost

    let last = 0;
    for (let i = 0; i <= AUTH_IP_LIMITS.registrationsPerHour; i++) {
      last = (await fromIp('198.51.100.9', '/api/auth/register', { username: `ipuser${i}`, password: 'secret123' })).status;
    }
    expect(last).toBe(429);
  }, 60_000);
  it('wrong logins are limited per address, bursts included; right ones don\u2019t count', async () => {
    resetLoginLimits();
    const c = await srv.client();
    await c.register('BurstTarget');
    const other = await srv.client();
    // Right passwords give their attempt back.
    for (let i = 0; i < 12; i++) await other.login('BurstTarget');
    const burst = await Promise.all(
      Array.from({ length: 25 }, (_, i) => other.request('POST', '/api/auth/login', { username: 'BurstTarget', password: `guess-${i}` })),
    );
    expect(burst.filter((r) => r.status === 401)).toHaveLength(10);
    expect(burst.filter((r) => r.status === 429)).toHaveLength(15);
    resetLoginLimits();
  });
});
