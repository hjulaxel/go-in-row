/**
 * Sign in with Google / Apple, end to end against a fake provider: the
 * authorization request, the callback, choosing a username, linking from
 * Settings, and everything that must be refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthProvidersResponse, OAuthProvider, SessionResponse, SignInMethods } from '@gir/shared';
import { db } from '../../db';
import { startFakeProvider, type FakeProvider } from '../../testing/fakeOAuthProvider';
import { startTestServer, type TestClient, type TestServer } from '../../testing/harness';
import { configureOAuth } from './providers';
import { safeNextPath } from './routes';

let srv: TestServer;
let idp: FakeProvider;

beforeAll(async () => {
  idp = await startFakeProvider();
  configureOAuth([idp.provider('google'), idp.provider('apple')]);
  srv = await startTestServer();
});
afterAll(async () => {
  configureOAuth(null);
  await srv.close();
  await idp.close();
});

/** The gir_oauth cookie of each test browser (TestClient keeps only gir_sid). */
const flowCookies = new WeakMap<TestClient, string>();

interface Answer<T = any> {
  status: number;
  location: string | null;
  setCookies: string[];
  data: T;
}

/** A request from `c`'s browser: both cookies, redirects not followed. */
async function browse<T = any>(c: TestClient, method: string, url: string, body?: unknown): Promise<Answer<T>> {
  const cookie = [c.cookie, flowCookies.get(c)].filter(Boolean).join('; ');
  const res = await fetch(url.startsWith('http') ? url : srv.url + url, {
    method,
    redirect: 'manual',
    headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookies = res.headers.getSetCookie();
  for (const line of setCookies) {
    const [pair] = line.split(';');
    const name = pair.slice(0, pair.indexOf('='));
    const value = pair.slice(pair.indexOf('=') + 1);
    if (name === 'gir_sid') c.cookie = value ? pair : '';
    if (name === 'gir_oauth') {
      if (value) flowCookies.set(c, pair);
      else flowCookies.delete(c);
    }
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, location: res.headers.get('location'), setCookies, data: data as T };
}

async function start(c: TestClient, provider: OAuthProvider, body: object = {}): Promise<string> {
  const r = await browse<{ url: string }>(c, 'POST', `/api/auth/oauth/${provider}/start`, body);
  expect(r.status, JSON.stringify(r.data)).toBe(200);
  return r.data.url;
}

/** Start, approve at the provider as `sub`, come back: the callback's answer. */
async function signInWith(c: TestClient, provider: OAuthProvider, sub: string, body: object = {}): Promise<Answer> {
  return browse(c, 'GET', idp.approve(await start(c, provider, body), sub));
}

async function newAccount(c: TestClient, provider: OAuthProvider, sub: string, username: string) {
  const back = await signInWith(c, provider, sub);
  expect(back.location).toBe('/signup/finish');
  const done = await browse<SessionResponse>(c, 'POST', '/api/auth/oauth/complete', { username });
  expect(done.status, JSON.stringify(done.data)).toBe(200);
  c.me = done.data.user;
  return done.data.user;
}

async function signOut(c: TestClient) {
  await c.post('/api/auth/logout');
  await c.session();
}

describe('sign in with Google / Apple', () => {
  it('lists the providers that are set up', async () => {
    const c = await srv.client();
    expect(await c.get<AuthProvidersResponse>('/api/auth/providers')).toEqual({ providers: ['google', 'apple'] });
  });

  it('sends a complete authorization request and binds it to the browser', async () => {
    const c = await srv.client();
    const r = await browse<{ url: string }>(c, 'POST', '/api/auth/oauth/google/start', { intent: 'login' });
    const url = new URL(r.data.url);
    expect(url.origin + url.pathname).toBe(`${idp.url}/authorize/google`);
    const p = url.searchParams;
    expect(p.get('client_id')).toBe('client-google');
    expect(p.get('redirect_uri')).toBe(`${srv.url}/api/auth/oauth/google/callback`);
    expect(p.get('response_type')).toBe('code');
    expect(p.get('scope')).toBe('openid');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get('state')!.length).toBeGreaterThanOrEqual(32);
    expect(p.get('nonce')!.length).toBeGreaterThanOrEqual(32);
    const cookie = r.setCookies.find((l) => l.startsWith('gir_oauth='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/auth\/oauth/);
    // Only a hash of the cookie is stored.
    const token = cookie.split(';')[0].split('=')[1];
    expect(await db.one('SELECT 1 FROM oauth_flows WHERE id = $1', [token])).toBeNull();

    const apple = new URL(await start(c, 'apple')).searchParams;
    expect(apple.get('response_mode')).toBe('query');
    expect(apple.get('scope')).toBeNull();
    expect(apple.get('code_challenge')).toBeNull();
  });

  it('first sign-in: choose a username; the guest is upgraded in place', async () => {
    const c = await srv.client();
    const guestId = c.me.id;
    const back = await signInWith(c, 'google', 'g-first');
    expect(back.status).toBe(303);
    expect(back.location).toBe('/signup/finish');
    expect((await browse(c, 'GET', '/api/auth/oauth/pending')).data).toEqual({ provider: 'google' });
    // Still a guest until the name is chosen.
    expect((await c.session()).isGuest).toBe(true);

    const done = await browse<SessionResponse>(c, 'POST', '/api/auth/oauth/complete', { username: 'Gina' });
    expect(done.status).toBe(200);
    expect(done.data.user).toMatchObject({ id: guestId, username: 'Gina', isGuest: false, rating: 1500 });
    expect(flowCookies.has(c)).toBe(false);
    expect((await browse(c, 'GET', '/api/auth/oauth/pending')).status).toBe(404);
    expect(await c.get<SignInMethods>('/api/auth/identities')).toMatchObject({ hasPassword: false, identities: [{ provider: 'google' }] });

    // Next time: straight in.
    await signOut(c);
    const again = await signInWith(c, 'google', 'g-first');
    expect(again.location).toBe('/');
    expect(await c.session()).toMatchObject({ id: guestId, username: 'Gina' });
  });

  it('keeps where to go back to, but only paths on this site', async () => {
    const c = await srv.client();
    await newAccount(c, 'apple', 'a-next', 'Nextor');
    await signOut(c);
    expect((await signInWith(c, 'apple', 'a-next', { next: '/friends?tab=online' })).location).toBe('/friends?tab=online');
    await signOut(c);
    expect((await signInWith(c, 'apple', 'a-next', { next: 'https://evil.example/' })).location).toBe('/');
    await signOut(c);
    expect((await signInWith(c, 'apple', 'a-next', { next: '//evil.example' })).location).toBe('/');

    const fresh = await srv.client();
    expect((await signInWith(fresh, 'google', 'g-next', { next: '/watch' })).location).toBe('/signup/finish?next=%2Fwatch');

    expect(safeNextPath('/game/abc?x=1#y')).toBe('/game/abc?x=1#y');
    for (const bad of [null, '', 'https://evil.example', '//evil', '/\\evil', '/\r\nLocation: x', '/login', '/signup/finish', 'javascript:alert(1)']) {
      expect(safeNextPath(bad)).toBe('/');
    }
  });

  it('refuses callbacks that do not belong to this browser or are replayed', async () => {
    const c = await srv.client();
    const callback = idp.approve(await start(c, 'google'), 'g-replay');

    // Another browser (no flow cookie) brings the code back: login CSRF.
    const other = await srv.client();
    const stolen = await browse(other, 'GET', callback);
    expect(stolen.location).toBe('/login?oauth=expired&provider=google');

    // A wrong state.
    const wrongState = callback.replace(/state=[^&]+/, 'state=forged');
    expect((await browse(c, 'GET', wrongState)).location).toBe('/login?oauth=expired&provider=google');
    // That used up the flow: the real answer now comes too late as well.
    expect((await browse(c, 'GET', callback)).location).toBe('/login?oauth=expired&provider=google');

    // A good one works once.
    const good = idp.approve(await start(c, 'google'), 'g-replay');
    expect((await browse(c, 'GET', good)).location).toBe('/signup/finish');
    expect((await browse(c, 'GET', good)).location).toMatch(/oauth=expired/);
    // …and the pending sign-up was not disturbed by the replay.
    expect((await browse(c, 'GET', '/api/auth/oauth/pending')).data).toEqual({ provider: 'google' });
  });

  it('a callback for another provider than the one started is refused', async () => {
    const c = await srv.client();
    const callback = idp.approve(await start(c, 'google'), 'g-mixup');
    expect((await browse(c, 'GET', callback.replace('/google/', '/apple/'))).location).toBe('/login?oauth=expired&provider=apple');
  });

  it('reports a cancelled sign-in', async () => {
    const c = await srv.client();
    const back = await browse(c, 'GET', idp.deny(await start(c, 'apple', { next: '/watch' }), 'user_cancelled_authorize'));
    expect(back.location).toBe('/login?oauth=cancelled&provider=apple&next=%2Fwatch');
    expect(flowCookies.has(c)).toBe(false);
  });

  it('refuses ID tokens that fail any check', async () => {
    const c = await srv.client();
    const cases: [string, FakeProvider['tamper'], boolean?][] = [
      ['nonce', (claims) => ({ ...claims, nonce: 'other' })],
      ['audience', (claims) => ({ ...claims, aud: 'someone-else' })],
      ['several audiences without azp', (claims) => ({ ...claims, aud: ['client-google', 'someone-else'] })],
      ['issuer', (claims) => ({ ...claims, iss: 'https://evil.example' })],
      ['expired', (claims) => ({ ...claims, exp: claims.iat - 3600 })],
      ['no subject', (claims) => ({ ...claims, sub: '' })],
      ['unknown signing key', null, true],
    ];
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      for (const [name, tamper, stranger] of cases) {
        idp.tamper = tamper;
        idp.signWithStrangerKey = !!stranger;
        const back = await signInWith(c, 'google', `g-bad-${name}`);
        expect(back.location, name).toBe('/login?oauth=failed&provider=google');
      }
    } finally {
      console.warn = warn;
      idp.tamper = null;
      idp.signWithStrangerKey = false;
    }
    // A valid audience among several, with azp = us, is fine.
    idp.tamper = (claims) => ({ ...claims, aud: ['client-google', 'other'], azp: 'client-google' });
    try {
      expect((await signInWith(c, 'google', 'g-azp')).location).toBe('/signup/finish');
    } finally {
      idp.tamper = null;
    }
  });

  it('sends the PKCE verifier and client secret to the token endpoint', async () => {
    const c = await srv.client();
    idp.tokenRequests.length = 0;
    await signInWith(c, 'google', 'g-pkce');
    await signInWith(c, 'apple', 'a-pkce');
    const [google, apple] = idp.tokenRequests;
    expect(google.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(google.get('redirect_uri')).toBe(`${srv.url}/api/auth/oauth/google/callback`);
    expect(apple.get('code_verifier')).toBeNull();
    expect(apple.get('client_id')).toBe('client-apple');
  });

  it('choosing the username: taken, reserved and expired', async () => {
    await (await srv.client()).register('Taken1');
    const c = await srv.client();
    await signInWith(c, 'google', 'g-names');
    expect((await browse(c, 'POST', '/api/auth/oauth/complete', { username: 'taken1' })).status).toBe(409);
    expect((await browse(c, 'POST', '/api/auth/oauth/complete', { username: 'admin-joe' })).status).toBe(400);
    expect((await browse(c, 'POST', '/api/auth/oauth/complete', { username: 'x' })).status).toBe(400);
    // The pending sign-in survives those mistakes.
    const ok = await browse<SessionResponse>(c, 'POST', '/api/auth/oauth/complete', { username: 'Namer' });
    expect(ok.status).toBe(200);
    // Used up.
    expect((await browse(c, 'POST', '/api/auth/oauth/complete', { username: 'Namer2' })).status).toBe(410);

    const nobody = await srv.client();
    expect((await browse(nobody, 'POST', '/api/auth/oauth/complete', { username: 'Nobody' })).status).toBe(410);
    expect((await browse(nobody, 'GET', '/api/auth/oauth/pending')).status).toBe(404);
  });

  it('expired pending sign-ups are refused', async () => {
    const c = await srv.client();
    await signInWith(c, 'apple', 'a-slow');
    await db.query(`UPDATE oauth_flows SET expires_at = now() - interval '1 minute' WHERE subject = 'a-slow'`);
    expect((await browse(c, 'GET', '/api/auth/oauth/pending')).status).toBe(404);
    expect((await browse(c, 'POST', '/api/auth/oauth/complete', { username: 'Slowpoke' })).status).toBe(410);
  });

  it('two browsers finishing the same provider account: one account only', async () => {
    const a = await srv.client();
    const b = await srv.client();
    await signInWith(a, 'google', 'g-twice');
    await signInWith(b, 'google', 'g-twice');
    expect((await browse(a, 'POST', '/api/auth/oauth/complete', { username: 'TwiceA' })).status).toBe(200);
    const second = await browse<{ error: string }>(b, 'POST', '/api/auth/oauth/complete', { username: 'TwiceB' });
    expect(second.status).toBe(409);
    expect(second.data.error).toMatch(/Sign in with Google instead/);
    expect((await b.request('GET', '/api/users/TwiceB')).status).toBe(404);
  });

  it('switches from one signed-in account to another', async () => {
    const c = await srv.client();
    await newAccount(c, 'google', 'g-switch-1', 'SwitchOne');
    const other = await srv.client();
    await newAccount(other, 'google', 'g-switch-2', 'SwitchTwo');
    const back = await signInWith(c, 'google', 'g-switch-2');
    expect(back.location).toBe('/');
    expect((await c.session()).username).toBe('SwitchTwo');
  });

  it('an account without a password: no password sign-in, no password change', async () => {
    const c = await srv.client();
    await newAccount(c, 'apple', 'a-nopass', 'Nopass');
    const login = await (await srv.client()).request('POST', '/api/auth/login', { username: 'Nopass', password: '' });
    expect(login.status).toBe(401);
    const change = await c.request<{ error: string }>('POST', '/api/me/password', { currentPassword: 'x', newPassword: 'abcdefgh' });
    expect(change.status).toBe(400);
    expect(change.data.error).toMatch(/no password/);
  });

  it('links Google or Apple to an existing account from Settings', async () => {
    const c = await srv.client();
    await c.register('Paula');
    expect(await c.get<SignInMethods>('/api/auth/identities')).toEqual({ hasPassword: true, identities: [] });

    const back = await signInWith(c, 'apple', 'a-paula', { intent: 'link' });
    expect(back.location).toBe('/settings?oauth=connected&provider=apple');
    const methods = await c.get<SignInMethods>('/api/auth/identities');
    expect(methods.identities.map((i) => i.provider)).toEqual(['apple']);
    expect(Date.parse(methods.identities[0].linkedAt)).not.toBeNaN();

    // Linking again is refused up front.
    expect((await browse(c, 'POST', '/api/auth/oauth/apple/start', { intent: 'link' })).status).toBe(409);

    // Now Apple signs in to Paula.
    await signOut(c);
    expect((await signInWith(c, 'apple', 'a-paula')).location).toBe('/');
    expect((await c.session()).username).toBe('Paula');
  });

  it('refuses to link a provider account that belongs to someone else, and guests cannot link', async () => {
    const owner = await srv.client();
    await newAccount(owner, 'google', 'g-owned', 'Owner');
    const c = await srv.client();
    await c.register('Grabber');
    expect((await signInWith(c, 'google', 'g-owned', { intent: 'link' })).location).toBe('/settings?oauth=in-use&provider=google');
    expect((await c.get<SignInMethods>('/api/auth/identities')).identities).toEqual([]);

    const guest = await srv.client();
    expect((await browse(guest, 'POST', '/api/auth/oauth/google/start', { intent: 'link' })).status).toBe(403);
  });

  it('a link finished by another account than the one that started it is refused', async () => {
    const c = await srv.client();
    await c.register('Starter');
    const callback = idp.approve(await start(c, 'google', { intent: 'link' }), 'g-swap');
    await c.post('/api/auth/logout');
    await c.session();
    expect((await browse(c, 'GET', callback)).location).toBe('/settings?oauth=expired&provider=google');
    await c.login('Starter');
    expect((await c.get<SignInMethods>('/api/auth/identities')).identities).toEqual([]);
  });

  it('disconnects a provider, but never the last way to sign in', async () => {
    const c = await srv.client();
    await newAccount(c, 'google', 'g-only', 'OnlyGoogle');
    const last = await c.request<{ error: string }>('DELETE', '/api/auth/identities/google');
    expect(last.status).toBe(409);
    expect(last.data.error).toMatch(/only way to sign in/);

    await signInWith(c, 'apple', 'a-second', { intent: 'link' });
    const after = await c.del<SignInMethods>('/api/auth/identities/google');
    expect(after.identities.map((i) => i.provider)).toEqual(['apple']);
    expect((await c.request('DELETE', '/api/auth/identities/apple')).status).toBe(409);
    // Not linked: nothing to do.
    expect((await c.request('DELETE', '/api/auth/identities/google')).status).toBe(200);
    expect((await c.request('DELETE', '/api/auth/identities/facebook')).status).toBe(404);

    // Two removals at once can't both win.
    await signInWith(c, 'google', 'g-only', { intent: 'link' });
    const results = await Promise.all([c.request('DELETE', '/api/auth/identities/google'), c.request('DELETE', '/api/auth/identities/apple')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await c.get<SignInMethods>('/api/auth/identities')).identities).toHaveLength(1);

    // With a password, the last provider can go.
    const p = await srv.client();
    await p.register('HasPass');
    await signInWith(p, 'google', 'g-haspass', { intent: 'link' });
    expect((await p.del<SignInMethods>('/api/auth/identities/google')).identities).toEqual([]);
  });

  it('unknown providers are not offered', async () => {
    const c = await srv.client();
    expect((await browse(c, 'POST', '/api/auth/oauth/facebook/start', {})).status).toBe(404);
    expect((await browse(c, 'POST', '/api/auth/oauth/google/start', { intent: 'steal' })).status).toBe(400);
    expect((await browse(c, 'GET', '/api/auth/oauth/facebook/callback?code=x&state=y')).location).toBe('/login?oauth=expired');
  });
});
