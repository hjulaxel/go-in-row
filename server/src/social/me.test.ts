import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BIO_MAX_LENGTH, DEFAULT_PREFERENCES, type SessionResponse, type UserProfile } from '@gir/shared';
import { db } from '../db';
import { startTestServer, TestClient, type TestServer } from '../testing/harness';

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer();
});
afterAll(async () => {
  await srv.close();
});

async function account(username: string): Promise<TestClient> {
  const c = await srv.client();
  await c.register(username);
  return c;
}

describe('PATCH /api/me/preferences', () => {
  it('lets guests change preferences and merges with defaults', async () => {
    const guest = await srv.client();
    expect(guest.me.preferences).toEqual(DEFAULT_PREFERENCES);
    const res = await guest.patch<SessionResponse>('/api/me/preferences', { sound: false, boardTheme: 'midnight' });
    expect(res.user.id).toBe(guest.me.id);
    expect(res.user.preferences).toEqual({ ...DEFAULT_PREFERENCES, sound: false, boardTheme: 'midnight' });

    // A second patch keeps the first one's values.
    const res2 = await guest.patch<SessionResponse>('/api/me/preferences', { confirmMoves: 'always' });
    expect(res2.user.preferences).toEqual({ ...DEFAULT_PREFERENCES, sound: false, boardTheme: 'midnight', confirmMoves: 'always' });

    // And they persist on the session.
    const session = await guest.session();
    expect(session.preferences.boardTheme).toBe('midnight');
    expect(session.preferences.confirmMoves).toBe('always');
  });

  it('keeps preferences when a guest registers', async () => {
    const c = await srv.client();
    await c.patch('/api/me/preferences', { coordinates: false });
    const me = await c.register('PrefKeeper');
    expect(me.preferences.coordinates).toBe(false);
  });

  it('applies concurrent patches without losing either', async () => {
    const c = await srv.client();
    await Promise.all([
      c.patch('/api/me/preferences', { sound: false }),
      c.patch('/api/me/preferences', { highlightLastMove: false }),
      c.patch('/api/me/preferences', { browserNotifications: false }),
    ]);
    const me = await c.session();
    expect(me.preferences).toMatchObject({ sound: false, highlightLastMove: false, browserNotifications: false });
  });

  it('returns the unchanged user for an empty patch', async () => {
    const c = await srv.client();
    const res = await c.patch<SessionResponse>('/api/me/preferences', {});
    expect(res.user.preferences).toEqual(DEFAULT_PREFERENCES);
  });

  it('rejects invalid values and unknown keys', async () => {
    const c = await srv.client();
    for (const body of [{ boardTheme: 'pink' }, { boardTheme: 'slate' }, { sound: 'yes' }, { confirmMoves: 'sometimes' }, { colour: 'red' }, [1, 2]]) {
      const res = await c.request<{ error: string }>('PATCH', '/api/me/preferences', body);
      expect(res.status).toBe(400);
      expect(res.data.error).toBeTruthy();
    }
    // Nothing was applied.
    expect((await c.session()).preferences).toEqual(DEFAULT_PREFERENCES);
  });

  it('shows a retired board theme as the default one', async () => {
    const c = await srv.client();
    await c.patch('/api/me/preferences', { sound: false });
    await db.query(`UPDATE users SET preferences = preferences || '{"boardTheme":"green"}'::jsonb WHERE id = $1`, [c.me.id]);
    expect((await c.session()).preferences).toEqual({ ...DEFAULT_PREFERENCES, sound: false });
  });

  it('reads premoves as on for rows stored before the setting existed, and saves it', async () => {
    const c = await srv.client();
    // A row written by an older server: some preferences, no premoves key.
    await db.query(`UPDATE users SET preferences = '{"sound":false,"confirmMoves":"always"}'::jsonb WHERE id = $1`, [c.me.id]);
    expect((await c.session()).preferences).toEqual({ ...DEFAULT_PREFERENCES, sound: false, confirmMoves: 'always', premoves: true });
    const res = await c.patch<SessionResponse>('/api/me/preferences', { premoves: false });
    expect(res.user.preferences.premoves).toBe(false);
    expect((await c.session()).preferences).toMatchObject({ sound: false, confirmMoves: 'always', premoves: false });
  });

  it('reads chat as on for rows stored before the setting existed, and saves it', async () => {
    const c = await srv.client();
    await db.query(`UPDATE users SET preferences = '{"premoves":false}'::jsonb WHERE id = $1`, [c.me.id]);
    expect((await c.session()).preferences).toEqual({ ...DEFAULT_PREFERENCES, premoves: false, chat: true });
    const res = await c.patch<SessionResponse>('/api/me/preferences', { chat: false });
    expect(res.user.preferences.chat).toBe(false);
    expect((await c.session()).preferences).toMatchObject({ premoves: false, chat: false });
    expect((await c.request('PATCH', '/api/me/preferences', { chat: 'off' })).status).toBe(400);
  });

  it('requires a session', async () => {
    const anon = new TestClient(srv.url);
    expect((await anon.request('PATCH', '/api/me/preferences', { sound: false })).status).toBe(401);
  });
});

describe('PATCH /api/me/profile', () => {
  it('updates the bio (trimmed) and returns the own profile', async () => {
    const c = await account('BioWriter');
    const profile = await c.patch<UserProfile>('/api/me/profile', { bio: '  I like long ladders.\r\n\r\n\r\n\r\nAnd ko.  ' });
    expect(profile.bio).toBe('I like long ladders.\n\nAnd ko.');
    expect(profile.user.username).toBe('BioWriter');
    expect(profile.friendship).toBe('self');

    const fetched = await (await srv.client()).get<UserProfile>('/api/users/biowriter');
    expect(fetched.bio).toBe('I like long ladders.\n\nAnd ko.');
  });

  it('can clear the bio and ignores a patch without bio', async () => {
    const c = await account('BioClearer');
    await c.patch('/api/me/profile', { bio: 'temporary' });
    expect((await c.patch<UserProfile>('/api/me/profile', {})).bio).toBe('temporary');
    expect((await c.patch<UserProfile>('/api/me/profile', { bio: '   ' })).bio).toBe('');
  });

  it('rejects bios that are too long or not text', async () => {
    const c = await account('BioLimit');
    expect((await c.request('PATCH', '/api/me/profile', { bio: 'x'.repeat(BIO_MAX_LENGTH + 1) })).status).toBe(400);
    expect((await c.request('PATCH', '/api/me/profile', { bio: 12 })).status).toBe(400);
    expect((await c.patch<UserProfile>('/api/me/profile', { bio: 'y'.repeat(BIO_MAX_LENGTH) })).bio).toHaveLength(BIO_MAX_LENGTH);
  });

  it('rejects bios with a rude word and keeps the old one', async () => {
    const c = await account('BioRude');
    await c.patch('/api/me/profile', { bio: 'Gå i rad since 2020.' });
    const res = await c.request<{ error: string }>('PATCH', '/api/me/profile', { bio: 'I play like shit' });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/isn’t allowed/);
    expect((await (await srv.client()).get<UserProfile>('/api/users/BioRude')).bio).toBe('Gå i rad since 2020.');
  });

  it('is forbidden for guests', async () => {
    const guest = await srv.client();
    const res = await guest.request<{ error: string }>('PATCH', '/api/me/profile', { bio: 'hi' });
    expect(res.status).toBe(403);
    expect(res.data.error).toMatch(/account/i);
  });
});

describe('POST /api/me/password', () => {
  it('changes the password and signs out other sessions only', async () => {
    const laptop = await account('PwChanger');
    const phone = await srv.client();
    await phone.login('PwChanger');
    expect((await phone.session()).username).toBe('PwChanger');

    await laptop.post('/api/me/password', { currentPassword: 'secret123', newPassword: 'better-secret' });

    // This browser stays signed in…
    expect((await laptop.session()).username).toBe('PwChanger');
    // …the other one is signed out (and gets a fresh guest).
    const phoneMe = await phone.session();
    expect(phoneMe.isGuest).toBe(true);

    // Old password no longer works, the new one does.
    const other = await srv.client();
    expect((await other.request('POST', '/api/auth/login', { username: 'PwChanger', password: 'secret123' })).status).toBe(401);
    expect((await other.login('PwChanger', 'better-secret')).username).toBe('PwChanger');
  });

  it('rejects a wrong current password and weak or unchanged new passwords', async () => {
    const c = await account('PwChecker');
    const wrong = await c.request<{ error: string }>('POST', '/api/me/password', { currentPassword: 'nope', newPassword: 'whatever1' });
    expect(wrong.status).toBe(400);
    expect(wrong.data.error).toMatch(/current password/i);
    expect((await c.request('POST', '/api/me/password', { currentPassword: 'secret123', newPassword: '123' })).status).toBe(400);
    expect((await c.request('POST', '/api/me/password', { currentPassword: 'secret123', newPassword: 'secret123' })).status).toBe(400);
    expect((await c.request('POST', '/api/me/password', { currentPassword: 'secret123' })).status).toBe(400);
    expect((await c.request('POST', '/api/me/password', { currentPassword: 1, newPassword: 'abcdefgh' })).status).toBe(400);
    // Still the old password.
    expect((await (await srv.client()).login('PwChecker')).username).toBe('PwChecker');
  });

  it('throttles repeated wrong guesses', async () => {
    const c = await account('PwGuesser');
    for (let i = 0; i < 5; i++) {
      expect((await c.request('POST', '/api/me/password', { currentPassword: `bad${i}`, newPassword: 'abcdefgh' })).status).toBe(400);
    }
    const limited = await c.request('POST', '/api/me/password', { currentPassword: 'secret123', newPassword: 'abcdefgh' });
    expect(limited.status).toBe(429);
  });

  it('is forbidden for guests', async () => {
    const guest = await srv.client();
    expect((await guest.request('POST', '/api/me/password', { currentPassword: 'a', newPassword: 'abcdefgh' })).status).toBe(403);
  });
});
