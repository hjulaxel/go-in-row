import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../testing/harness';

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
});
