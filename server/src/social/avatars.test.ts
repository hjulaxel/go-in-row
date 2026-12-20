import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AVATAR_MAX_BYTES, type SessionResponse, type UserProfile } from '@gir/shared';
import { startTestServer, type TestClient, type TestServer } from '../testing/harness';
import { sampleImage } from '../testing/sampleImages';
import { createUser } from '../users/repo';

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

const put = (c: TestClient, bytes: Uint8Array, type = 'image/png') => c.upload<SessionResponse & { error?: string }>('PUT', '/api/me/avatar', bytes, type);

describe('profile pictures', () => {
  it('starts without a picture (the client draws the generated avatar)', async () => {
    const c = await account('Plain');
    expect(c.me.avatarUrl).toBeNull();
    expect((await c.get<UserProfile>('/api/users/Plain')).user.avatarUrl).toBeNull();
  });

  it('stores an upload, serves it, and shows it wherever the player appears', async () => {
    const c = await account('Painter');
    const res = await put(c, sampleImage('png'));
    expect(res.status).toBe(200);
    const url = res.data.user.avatarUrl;
    expect(url).toMatch(/^\/api\/avatars\/[0-9A-Za-z]{16}$/);

    const img = await fetch(srv.url + url);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(img.headers.get('cache-control')).toContain('immutable');
    expect(img.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await img.arrayBuffer())).toEqual(sampleImage('png'));

    // On the session, the profile and to other players.
    expect((await c.session()).avatarUrl).toBe(url);
    const other = await srv.client();
    expect((await other.get<UserProfile>('/api/users/Painter')).user.avatarUrl).toBe(url);
  });

  it('takes JPEG and WebP and types them by their bytes, not the header the client sent', async () => {
    const c = await account('Typist');
    const jpeg = await put(c, sampleImage('jpeg'), 'image/webp');
    expect(jpeg.status).toBe(200);
    expect((await fetch(srv.url + jpeg.data.user.avatarUrl)).headers.get('content-type')).toBe('image/jpeg');
    const webp = await put(c, sampleImage('webpLossless'), 'image/webp');
    expect(webp.status).toBe(200);
    expect((await fetch(srv.url + webp.data.user.avatarUrl)).headers.get('content-type')).toBe('image/webp');
  });

  it('replaces the old picture with a new URL, and removing it goes back to the generated one', async () => {
    const c = await account('Changer');
    const first = (await put(c, sampleImage('png'))).data.user.avatarUrl!;
    const second = (await put(c, sampleImage('webpLossy'), 'image/webp')).data.user.avatarUrl!;
    expect(second).not.toBe(first);
    expect((await fetch(srv.url + first)).status).toBe(404);
    expect((await fetch(srv.url + second)).status).toBe(200);

    const removed = await c.del<SessionResponse>('/api/me/avatar');
    expect(removed.user.avatarUrl).toBeNull();
    expect((await fetch(srv.url + second)).status).toBe(404);
  });

  it('refuses files that are not pictures, are too big, or come from guests and bots', async () => {
    const c = await account('Careful');
    const svg = await put(c, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/png');
    expect(svg.status).toBe(400);
    expect(svg.data.error).toMatch(/PNG, JPEG or WebP/);

    const json = await c.request<{ error: string }>('PUT', '/api/me/avatar', { picture: 'x' });
    expect(json.status).toBe(400);

    const huge = Buffer.from(sampleImage('png'));
    huge.writeUInt32BE(5000, 16);
    huge.writeUInt32BE(5000, 20);
    expect((await put(c, huge)).status).toBe(400);

    const heavy = Buffer.concat([sampleImage('png'), Buffer.alloc(AVATAR_MAX_BYTES)]);
    const tooHeavy = await put(c, heavy);
    expect(tooHeavy.status).toBe(413);
    expect(tooHeavy.data.error).toMatch(/too big/);

    expect((await c.session()).avatarUrl).toBeNull();

    const guest = await srv.client();
    await guest.session();
    expect((await put(guest, sampleImage('png'))).status).toBe(403);
    expect((await guest.request('DELETE', '/api/me/avatar')).status).toBe(403);

    const bot = await createUser({ username: 'PictureBot', isBot: true, botLevel: 1 });
    expect(bot.avatar_id).toBeNull();
  });

  it('answers 404 for unknown or malformed picture ids', async () => {
    expect((await fetch(`${srv.url}/api/avatars/AAAAAAAAAAAAAAAA`)).status).toBe(404);
    expect((await fetch(`${srv.url}/api/avatars/..%2F..%2Fetc`)).status).toBe(404);
  });
});
