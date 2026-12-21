/**
 * Sign in with Google / Apple, end to end against a fake provider: the
 * authorization request, the callback, choosing a username, linking from
 * Settings, and everything that must be refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Request, Response } from 'express';
import type { AuthProvidersResponse, OAuthProvider, SessionResponse, SignInMethods } from '@gir/shared';
import { db } from '../../db';
import { migrations } from '../../db/migrations';
import { runHousekeeping } from '../../social/housekeeping';
import { startFakeProvider, type FakeProvider } from '../../testing/fakeOAuthProvider';
import { startTestServer, TestClient, type TestServer } from '../../testing/harness';
import { createSession, forgetRotations, rotateSession } from '../session';
import { ACCOUNT_PASSWORD_LIMITS } from '../limits';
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
    expect(await c.get<AuthProvidersResponse>('/api/auth/providers')).toEqual({ providers: ['google', 'apple'], email: false });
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
    expect(safeNextPath('/settings#password')).toBe('/settings#password');
    expect(safeNextPath('/watch?next=//x')).toBe('/watch?next=//x');
    for (const bad of [
      null,
      '',
      'https://evil.example',
      '//evil',
      '/\\evil',
      '/\r\nLocation: x',
      '/login',
      '/signup/finish',
      'javascript:alert(1)',
      // Resolve to "//evil.example".
      '/.//evil.example',
      '/%2e//evil.example',
      '/a/..//evil.example',
      '/a/../b',
      '/a//b',
    ]) {
      expect(safeNextPath(bad), String(bad)).toBe('/');
    }
  });

  it('refuses callbacks that do not belong to this browser or are replayed', async () => {
    const c = await srv.client();
    const callback = idp.approve(await start(c, 'google'), 'g-replay');

    // Another browser (no flow cookie) brings the code back: login CSRF.
    const other = await srv.client();
    const stolen = await browse(other, 'GET', callback);
    expect(stolen.location).toBe('/login?oauth=expired&provider=google');

    // A wrong state (a page that sends this browser to the callback): refused,
    // without cancelling the real sign-in in progress.
    const wrongState = callback.replace(/state=[^&]+/, 'state=forged');
    expect((await browse(c, 'GET', wrongState)).location).toBe('/login?oauth=expired&provider=google');
    expect((await browse(c, 'GET', callback.replace(/state=[^&]+&?/, ''))).location).toBe('/login?oauth=expired&provider=google');

    // The real answer works, once.
    expect((await browse(c, 'GET', callback)).location).toBe('/signup/finish');
    expect((await browse(c, 'GET', callback)).location).toMatch(/oauth=expired/);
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

  it('links Google or Apple to an existing account from Settings, after "Confirm it\u2019s you"', async () => {
    const c = await srv.client();
    await c.register('Paula');
    // Signing up (or in) is not a confirmation.
    expect(await c.get<SignInMethods>('/api/auth/identities')).toEqual({
      hasPassword: true,
      identities: [],
      verifiedWith: null,
      verifiedSecondsLeft: null,
      email: { address: null, confirmedAt: null, canReset: false, pending: null },
    });
    expect((await browse(c, 'POST', '/api/auth/oauth/apple/start', { intent: 'link' })).status).toBe(403);
    await confirmPassword(c);

    const back = await signInWith(c, 'apple', 'a-paula', { intent: 'link' });
    expect(back.location).toBe('/settings?oauth=connected&provider=apple');
    const methods = await c.get<SignInMethods>('/api/auth/identities');
    expect(methods.identities).toEqual([{ provider: 'apple', linkedAt: expect.any(String), canConfirm: false }]);
    expect(Date.parse(methods.identities[0].linkedAt)).not.toBeNaN();
    // Connecting doesn't confirm anything: still the password.
    expect(methods.verifiedWith).toBe('password');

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
    await confirmPassword(c);
    expect((await signInWith(c, 'google', 'g-owned', { intent: 'link' })).location).toBe('/settings?oauth=in-use&provider=google');
    expect((await c.get<SignInMethods>('/api/auth/identities')).identities).toEqual([]);

    const guest = await srv.client();
    expect((await browse(guest, 'POST', '/api/auth/oauth/google/start', { intent: 'link' })).status).toBe(403);
  });

  it('a link finished by another account than the one that started it is refused', async () => {
    const c = await srv.client();
    await c.register('Starter');
    await confirmPassword(c);
    const callback = idp.approve(await start(c, 'google', { intent: 'link' }), 'g-swap');
    await c.post('/api/auth/logout');
    await c.session();
    // Signing out dropped it.
    expect((await browse(c, 'GET', callback)).location).toBe('/login?oauth=expired&provider=google');
    await c.login('Starter');
    expect((await c.get<SignInMethods>('/api/auth/identities')).identities).toEqual([]);
  });

  it('disconnects a provider, but never the last way to sign in', async () => {
    const c = await srv.client();
    await newAccount(c, 'google', 'g-only', 'OnlyGoogle');
    expect((await c.request('DELETE', '/api/auth/identities/google')).status).toBe(403);
    await confirmWith(c, 'google', 'g-only');
    const last = await c.request<{ error: string }>('DELETE', '/api/auth/identities/google');
    expect(last.status).toBe(409);
    expect(last.data.error).toMatch(/only way to sign in/);

    await signInWith(c, 'apple', 'a-second', { intent: 'link' });
    const after = await c.del<SignInMethods>('/api/auth/identities/google');
    expect(after.identities.map((i) => i.provider)).toEqual(['apple']);
    // Google confirmed it was the owner; with Google gone, that no longer counts.
    expect(after.verifiedWith).toBeNull();
    expect((await c.request('DELETE', '/api/auth/identities/apple')).status).toBe(403);
    // Apple was connected just now: it can't confirm for a day.
    expect((await browse(c, 'POST', '/api/auth/oauth/apple/start', { intent: 'confirm' })).status).toBe(409);
    await ageIdentities('OnlyGoogle');
    await confirmWith(c, 'apple', 'a-second');
    expect((await c.request('DELETE', '/api/auth/identities/apple')).status).toBe(409);
    // Not linked: nothing to do.
    expect((await c.request('DELETE', '/api/auth/identities/google')).status).toBe(200);
    expect((await c.request('DELETE', '/api/auth/identities/facebook')).status).toBe(404);

    // Two removals at once can't both win.
    await signInWith(c, 'google', 'g-only', { intent: 'link' });
    const results = await Promise.all([c.request('DELETE', '/api/auth/identities/google'), c.request('DELETE', '/api/auth/identities/apple')]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await c.get<SignInMethods>('/api/auth/identities')).identities).toHaveLength(1);

    // With a password, the last provider can go.
    const p = await srv.client();
    await p.register('HasPass');
    await confirmPassword(p);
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

/** "Confirm it's you" with the password (secret123, the harness default). */
async function confirmPassword(c: TestClient) {
  expect((await c.post<SignInMethods>('/api/auth/confirm', { password: 'secret123' })).verifiedWith).toBe('password');
}

/** "Confirm it's you" with a connected provider account. */
async function confirmWith(c: TestClient, provider: OAuthProvider, sub: string) {
  expect((await signInWith(c, provider, sub, { intent: 'confirm' })).location).toBe(`/settings?oauth=confirmed&provider=${provider}`);
}

/** Make every confirmation of `username`'s sessions older than the window. */
async function expireConfirmations(username: string) {
  await db.query(`UPDATE sessions SET verified_at = now() - interval '11 minutes' WHERE user_id = (SELECT id FROM users WHERE username = $1)`, [
    username,
  ]);
}

/** Make `username`'s connected providers more than a day old (they may then confirm). */
async function ageIdentities(username: string) {
  await db.query(
    `UPDATE user_identities SET created_at = now() - interval '25 hours' WHERE user_id = (SELECT id FROM users WHERE username = $1)`,
    [username],
  );
}

/** A second browser holding a copy of `c`'s session cookie (a thief). */
function copyOf(c: TestClient): TestClient {
  const copy = new TestClient(srv.url);
  copy.cookie = c.cookie;
  return copy;
}

describe('"Confirm it\u2019s you": resetting a password, changing sign-in methods', () => {
  it('"Forgot password?": a connected provider signs in, confirms, and sets a new password', async () => {
    const c = await srv.client();
    await c.register('Forgetful');
    await confirmPassword(c);
    expect((await signInWith(c, 'google', 'g-forget', { intent: 'link' })).location).toBe('/settings?oauth=connected&provider=google');
    const laptop = await srv.client();
    await laptop.login('Forgetful');
    const laptopSocket = await laptop.socket();
    const closed = new Promise<string>((resolve) => laptopSocket.once('disconnect', (reason) => resolve(reason)));

    // Google was connected a moment ago: it signs in, but can't reset the password yet.
    const b = await srv.client();
    expect((await signInWith(b, 'google', 'g-forget', { intent: 'recover', next: '/settings#password' })).location).toBe('/settings#password');
    expect((await b.session()).username).toBe('Forgetful');
    expect(await b.get<SignInMethods>('/api/auth/identities')).toMatchObject({ verifiedWith: null, identities: [{ canConfirm: false }] });
    expect((await b.request('POST', '/api/me/password', { newPassword: 'too-soon-1' })).status).toBe(403);

    // A day later it can.
    await ageIdentities('Forgetful');
    const d = await srv.client();
    expect((await signInWith(d, 'google', 'g-forget', { intent: 'recover', next: '/settings#password' })).location).toBe('/settings#password');
    const methods = await d.get<SignInMethods>('/api/auth/identities');
    expect(methods).toMatchObject({ verifiedWith: 'google', identities: [{ canConfirm: true }] });
    expect(methods.verifiedSecondsLeft).toBeGreaterThan(9 * 60);
    await d.post('/api/me/password', { newPassword: 'brand-new-1' });

    expect(await closed).toBe('io server disconnect');
    const fresh = await srv.client();
    expect((await fresh.request('POST', '/api/auth/login', { username: 'Forgetful', password: 'secret123' })).status).toBe(401);
    expect((await fresh.login('Forgetful', 'brand-new-1')).username).toBe('Forgetful');
  });

  it('"Forgot password?" with a provider account that signs in to nobody makes no account', async () => {
    const c = await srv.client();
    const back = await signInWith(c, 'apple', 'a-stranger', { intent: 'recover', next: '/settings#password' });
    expect(back.location).toBe('/login?oauth=not-connected&provider=apple&next=%2Fsettings%23password');
    expect((await browse(c, 'GET', '/api/auth/oauth/pending')).status).toBe(404);
    expect((await c.session()).isGuest).toBe(true);
  });

  it('signing in alone confirms nothing: no new password without the old one, no changes', async () => {
    const c = await srv.client();
    await c.register('Linker');
    const r = await c.request<{ error: string }>('POST', '/api/me/password', { newPassword: 'abcdefgh' });
    expect(r.status).toBe(403);
    expect(r.data.error).toMatch(/continue with Google or Apple/);
    expect((await browse(c, 'POST', '/api/auth/oauth/google/start', { intent: 'link' })).status).toBe(403);

    // Signing in with the Google an account was made with: the same.
    const g = await srv.client();
    await newAccount(g, 'google', 'g-signs-in', 'SignsIn');
    await signOut(g);
    expect((await signInWith(g, 'google', 'g-signs-in')).location).toBe('/');
    expect((await g.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBeNull();
    expect((await g.request('POST', '/api/me/password', { newPassword: 'abcdefgh' })).status).toBe(403);
    // A password confirmation doesn't allow skipping the current password either.
    await confirmPassword(c);
    expect((await c.request('POST', '/api/me/password', { newPassword: 'abcdefgh' })).status).toBe(403);
  });

  it('an account made with Google can add a password after confirming with it', async () => {
    const c = await srv.client();
    await newAccount(c, 'google', 'g-adds', 'AddsPass');
    expect((await c.request('POST', '/api/me/password', { newPassword: 'first-pass' })).status).toBe(403);
    await confirmWith(c, 'google', 'g-adds');
    await c.post('/api/me/password', { newPassword: 'first-pass' });
    expect((await c.get<SignInMethods>('/api/auth/identities')).hasPassword).toBe(true);
    expect((await (await srv.client()).login('AddsPass', 'first-pass')).username).toBe('AddsPass');
  });

  it('the confirmation runs out', async () => {
    const c = await srv.client();
    await newAccount(c, 'apple', 'a-late', 'LateOne');
    await confirmWith(c, 'apple', 'a-late');
    await expireConfirmations('LateOne');
    expect(await c.get<SignInMethods>('/api/auth/identities')).toMatchObject({ verifiedWith: null, verifiedSecondsLeft: null });
    expect((await c.request('POST', '/api/me/password', { newPassword: 'abcdefgh' })).status).toBe(403);
    expect((await browse(c, 'POST', '/api/auth/oauth/google/start', { intent: 'link' })).status).toBe(403);
    expect((await c.request('DELETE', '/api/auth/identities/apple')).status).toBe(403);
  });

  it('confirms with the password; wrong guesses are limited per session, bursts included', async () => {
    const c = await srv.client();
    await c.register('Confirmer');
    expect((await c.request('POST', '/api/auth/confirm', { password: 'wrong-one' })).status).toBe(400);
    const ok = await c.post<SignInMethods>('/api/auth/confirm', { password: 'secret123' });
    expect(ok.verifiedWith).toBe('password');
    expect((await signInWith(c, 'google', 'g-confirmer', { intent: 'link' })).location).toBe('/settings?oauth=connected&provider=google');

    const guest = await srv.client();
    expect((await guest.request('POST', '/api/auth/confirm', { password: 'x' })).status).toBe(403);
    const googleOnly = await srv.client();
    await newAccount(googleOnly, 'google', 'g-nopass-confirm', 'NoPassConf');
    expect((await googleOnly.request('POST', '/api/auth/confirm', { password: 'x' })).status).toBe(400);

    // 5 wrong guesses per session per 10 minutes, for "Confirm it's you" and "Change password" together.
    const p = await srv.client();
    await p.register('Guessed');
    for (let i = 0; i < 3; i++) expect((await p.request('POST', '/api/auth/confirm', { password: `bad${i}` })).status).toBe(400);
    for (let i = 0; i < 2; i++) {
      expect((await p.request('POST', '/api/me/password', { currentPassword: `bad-current${i}`, newPassword: 'whatever-1' })).status).toBe(400);
    }
    expect((await p.request('POST', '/api/auth/confirm', { password: 'secret123' })).status).toBe(429);
    expect((await p.request('POST', '/api/me/password', { currentPassword: 'secret123', newPassword: 'whatever-1' })).status).toBe(429);

    // Many guesses at once: still only 5 get checked.
    const q = await srv.client();
    await q.register('Burst');
    const burst = await Promise.all(Array.from({ length: 20 }, (_, i) => q.request('POST', '/api/auth/confirm', { password: `guess${i}` })));
    expect(burst.filter((r) => r.status === 400)).toHaveLength(5);
    expect(burst.filter((r) => r.status === 429)).toHaveLength(15);
  });

  it('confirms with a connected provider, only with the connected account, and not with one connected today', async () => {
    const c = await srv.client();
    await newAccount(c, 'google', 'g-conf', 'ConfGoogle');
    expect((await browse(c, 'POST', '/api/auth/oauth/apple/start', { intent: 'confirm' })).status).toBe(409);
    // Another Google account than the connected one.
    expect((await signInWith(c, 'google', 'g-someone-else', { intent: 'confirm' })).location).toBe('/settings?oauth=wrong-account&provider=google');
    expect((await c.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBeNull();
    // The connected one (the account was made with it: it may confirm at once).
    await confirmWith(c, 'google', 'g-conf');
    expect((await c.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBe('google');
    await c.post('/api/me/password', { newPassword: 'after-confirm' });
    // Started from Settings → password ("Forgot your password?"): back to that part; any other path: Settings.
    expect((await signInWith(c, 'google', 'g-conf', { intent: 'confirm', next: '/settings#password' })).location).toBe(
      '/settings?oauth=confirmed&provider=google#password',
    );
    expect((await signInWith(c, 'google', 'g-conf', { intent: 'confirm', next: '/play/abc#password' })).location).toBe(
      '/settings?oauth=confirmed&provider=google',
    );
    // Apple, connected just now, can't confirm yet.
    await signInWith(c, 'apple', 'a-conf', { intent: 'link' });
    const refused = await browse<{ error: string }>(c, 'POST', '/api/auth/oauth/apple/start', { intent: 'confirm' });
    expect(refused.status).toBe(409);
    expect(refused.data.error).toMatch(/less than 24 hours ago/);

    const guest = await srv.client();
    expect((await browse(guest, 'POST', '/api/auth/oauth/google/start', { intent: 'confirm' })).status).toBe(403);
  });
});

describe('a provider connected less than a day ago', () => {
  it('a confirmation it made before it could confirm doesn\u2019t start counting once it can', async () => {
    const owner = await srv.client();
    await owner.register('Early');
    await confirmPassword(owner);
    expect((await signInWith(owner, 'google', 'g-early', { intent: 'link' })).location).toBe('/settings?oauth=connected&provider=google');
    await expireConfirmations('Early');
    await db.query(`UPDATE user_identities SET created_at = now() - interval '23 hours 57 minutes' WHERE subject = 'g-early'`);
    // "Forgot password?" three minutes too early: signed in, not confirmed.
    expect((await signInWith(owner, 'google', 'g-early', { intent: 'recover' })).location).toBe('/');
    expect((await owner.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBeNull();
    // Four minutes later the provider may confirm, but that sign-in still doesn't count.
    await db.query(`UPDATE user_identities SET created_at = created_at - interval '4 minutes' WHERE subject = 'g-early'`);
    await db.query(`UPDATE sessions SET verified_at = verified_at - interval '4 minutes' WHERE verified_by = 'google'
                    AND user_id = (SELECT id FROM users WHERE username = 'Early')`);
    expect((await owner.get<SignInMethods>('/api/auth/identities')).identities[0].canConfirm).toBe(true);
    expect((await owner.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBeNull();
    expect((await owner.request('POST', '/api/me/password', { newPassword: 'too-early-1' })).status).toBe(403);
    await confirmWith(owner, 'google', 'g-early');
    expect((await owner.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBe('google');
  });
});

describe('a stolen or copied session cookie', () => {
  it('signing up gives the browser a new session: a copy of the guest cookie stays behind', async () => {
    // Password sign-up.
    const c = await srv.client();
    const guestId = c.me.id;
    const copy = copyOf(c);
    const copySocket = await copy.socket();
    const closed = new Promise<string>((resolve) => copySocket.once('disconnect', (reason) => resolve(reason)));
    const before = c.cookie;
    await c.register('Fixated');
    expect(c.cookie).not.toBe(before);
    expect((await c.session()).id).toBe(guestId);
    expect(await closed).toBe('io server disconnect');
    // For a minute the old token gets "try again" (another tab of this browser retries with the new cookie)...
    expect((await copy.request('GET', '/api/session')).status).toBe(409);
    // ...then it is just an unknown token: a new guest.
    forgetRotations();
    const copied = await copy.session();
    expect(copied.isGuest).toBe(true);
    expect(copied.id).not.toBe(guestId);

    // Google sign-up.
    const g = await srv.client();
    const gCopy = copyOf(g);
    await newAccount(g, 'google', 'g-fixated', 'FixatedG');
    expect((await gCopy.request('GET', '/api/auth/identities')).status).toBe(401);
    expect((await g.session()).username).toBe('FixatedG');
  });

  it('a thief can\u2019t connect their own Google and use it to reset the password or remove the owner\u2019s', async () => {
    const owner = await srv.client();
    await owner.register('Victim');
    const copy = copyOf(owner);
    // Right after the owner signed in: no confirmation, no connecting.
    expect((await browse(copy, 'POST', '/api/auth/oauth/google/start', { intent: 'link' })).status).toBe(403);
    expect((await copy.request('DELETE', '/api/auth/identities/google')).status).toBe(403);

    // The owner confirms: the browser gets a new token, so the copy is signed out (sockets too) and gets nothing.
    const copySocket = await copy.socket();
    const closed = new Promise<string>((resolve) => copySocket.once('disconnect', (reason) => resolve(reason)));
    await confirmPassword(owner);
    expect(await closed).toBe('io server disconnect');
    expect((await copy.request('GET', '/api/auth/identities')).status).toBe(401);
    expect((await copy.request('POST', '/api/me/password', { newPassword: 'stolen-pass' })).status).toBe(401);

    // At the owner's own browser in the minutes after (the worst case), the thief's own Google is no use yet.
    const thief = owner;
    expect((await signInWith(thief, 'google', 'g-thief', { intent: 'link' })).location).toBe('/settings?oauth=connected&provider=google');
    const thiefLaptop = await srv.client();
    expect((await signInWith(thiefLaptop, 'google', 'g-thief', { intent: 'recover' })).location).toBe('/');
    expect((await thiefLaptop.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBeNull();
    expect((await thiefLaptop.request('POST', '/api/me/password', { newPassword: 'stolen-pass' })).status).toBe(403);
    expect((await browse(thiefLaptop, 'POST', '/api/auth/oauth/google/start', { intent: 'confirm' })).status).toBe(409);

    // The owner sees it and disconnects it: the thief's browsers are signed out (the owner's stays).
    await expireConfirmations('Victim');
    await confirmPassword(owner);
    await owner.del<SignInMethods>('/api/auth/identities/google');
    expect((await thiefLaptop.session()).isGuest).toBe(true);
    expect((await owner.session()).username).toBe('Victim');
    expect((await (await srv.client()).login('Victim')).username).toBe('Victim');
  });

  it('"Sign out other devices" ends every other session, closes their sockets, keeps this one', async () => {
    const c = await srv.client();
    await c.register('ManyDevices');
    const phone = await srv.client();
    await phone.login('ManyDevices');
    const tablet = await srv.client();
    await tablet.login('ManyDevices');
    const phoneSocket = await phone.socket();
    const closed = new Promise<string>((resolve) => phoneSocket.once('disconnect', (reason) => resolve(reason)));
    // Only after "Confirm it's you": a copied cookie could otherwise keep signing the owner out.
    expect((await c.request('POST', '/api/auth/sign-out-others')).status).toBe(403);
    await confirmPassword(c);
    expect(await c.post('/api/auth/sign-out-others')).toEqual({ signedOut: 2 });
    expect(await closed).toBe('io server disconnect');
    expect((await phone.session()).isGuest).toBe(true);
    expect((await tablet.session()).isGuest).toBe(true);
    expect((await c.session()).username).toBe('ManyDevices');
    expect(await c.post('/api/auth/sign-out-others')).toEqual({ signedOut: 0 });
    expect((await (await srv.client()).request('POST', '/api/auth/sign-out-others')).status).toBe(403);
  });

  it('a first Google/Apple sign-in waiting for its username belongs to the session that ran it', async () => {
    // Signing out drops it (a shared computer: the next person can't finish it).
    const c = await srv.client();
    expect((await signInWith(c, 'google', 'g-unfinished')).location).toBe('/signup/finish');
    await c.post('/api/auth/logout');
    await c.session();
    expect((await browse(c, 'GET', '/api/auth/oauth/pending')).status).toBe(404);
    expect((await browse(c, 'POST', '/api/auth/oauth/complete', { username: 'NextPerson' })).status).toBe(410);

    // Another session with the same flow cookie (signed in to someone else meanwhile, or a planted cookie): no.
    const d = await srv.client();
    expect((await signInWith(d, 'apple', 'a-unfinished')).location).toBe('/signup/finish');
    const planted = await srv.client();
    flowCookies.set(planted, flowCookies.get(d)!);
    expect((await browse(planted, 'GET', '/api/auth/oauth/pending')).status).toBe(404);
    expect((await browse(planted, 'POST', '/api/auth/oauth/complete', { username: 'Planted' })).status).toBe(410);
    // The browser that ran it still can.
    expect((await browse(d, 'POST', '/api/auth/oauth/complete', { username: 'Unfinished' })).status).toBe(200);
  });

  it('a password sign-in that raced a password change is refused', async () => {
    const c = await srv.client();
    await c.register('Racer');
    const user = (await db.one<{ id: string; password_hash: string }>(`SELECT id, password_hash FROM users WHERE username = 'Racer'`))!;
    const req = {} as Request;
    const res = { cookie: () => undefined } as unknown as Response;
    // The hash checked is no longer the account's: no session.
    await db.query(`UPDATE users SET password_hash = 'scrypt$changed$meanwhile' WHERE id = $1`, [user.id]);
    expect(await createSession(req, res, user.id, { whilePasswordIs: user.password_hash })).toBe(false);
    expect(await createSession(req, res, user.id, { whilePasswordIs: 'scrypt$changed$meanwhile' })).toBe(true);
  });

  it('a Google/Apple sign-in that raced the provider\u2019s disconnection is refused', async () => {
    const c = await srv.client();
    const user = await newAccount(c, 'google', 'g-racer', 'RacerG');
    const req = {} as Request;
    const res = { cookie: () => undefined } as unknown as Response;
    const whileIdentity = { provider: 'google' as const, subject: 'g-racer' };
    expect(await createSession(req, res, user.id, { whileIdentity })).toBe(true);
    await db.query(`DELETE FROM user_identities WHERE subject = 'g-racer'`);
    expect(await createSession(req, res, user.id, { whileIdentity })).toBe(false);
  });

  it('confirming, a password change, disconnecting or "Sign out other devices" in a browser ends copies of its cookie', async () => {
    const owner = await srv.client();
    await newAccount(owner, 'google', 'g-copied', 'Copied');
    const gone = async (copy: TestClient) => expect((await copy.request('GET', '/api/auth/identities')).status).toBe(401);

    // Confirming with Google.
    let copy = copyOf(owner);
    await confirmWith(owner, 'google', 'g-copied');
    await gone(copy);
    // "Forgot password?" while already signed in here.
    copy = copyOf(owner);
    expect((await signInWith(owner, 'google', 'g-copied', { intent: 'recover' })).location).toBe('/');
    await gone(copy);
    // Setting a password without the old one (after that confirmation).
    copy = copyOf(owner);
    expect(await owner.post('/api/me/password', { newPassword: 'owner-pass-1' })).toEqual({ ok: true });
    await gone(copy);
    // Changing it with the current one.
    copy = copyOf(owner);
    expect(await owner.post('/api/me/password', { currentPassword: 'owner-pass-1', newPassword: 'owner-pass-2' })).toEqual({ ok: true });
    await gone(copy);
    // "Sign out other devices" (a copy shares this browser's session, so it isn't counted).
    copy = copyOf(owner);
    expect(await owner.post('/api/auth/sign-out-others')).toEqual({ signedOut: 0 });
    await gone(copy);
    // Disconnecting a provider.
    expect((await signInWith(owner, 'apple', 'a-copied', { intent: 'link' })).location).toBe('/settings?oauth=connected&provider=apple');
    copy = copyOf(owner);
    await owner.del<SignInMethods>('/api/auth/identities/apple');
    await gone(copy);
    // The owner's browser stayed signed in and confirmed throughout.
    expect((await owner.session()).username).toBe('Copied');
    expect((await owner.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBe('google');
  });

  it('a copied cookie guessing passwords doesn\u2019t lock the owner out on their other devices', async () => {
    const owner = await srv.client();
    await owner.register('GuessedAt');
    const thief = copyOf(owner);
    for (let i = 0; i < 5; i++) expect((await thief.request('POST', '/api/auth/confirm', { password: `guess-${i}` })).status).toBe(400);
    expect((await thief.request('POST', '/api/auth/confirm', { password: 'secret123' })).status).toBe(429);
    const laptop = await srv.client();
    await laptop.login('GuessedAt');
    expect(await laptop.post('/api/me/password', { currentPassword: 'secret123', newPassword: 'new-secret-1' })).toEqual({ ok: true });
    // ...which signed the copy out.
    expect((await thief.request('POST', '/api/auth/confirm', { password: 'new-secret-1' })).status).toBe(401);
  });

  it('a copied cookie can\u2019t keep signing the owner out', async () => {
    const owner = await srv.client();
    await owner.register('NotLockedOut');
    const thief = copyOf(owner);
    expect((await thief.request('POST', '/api/auth/sign-out-others')).status).toBe(403);
    // The owner's other device changes the password: the copy ends, the owner stays.
    const laptop = await srv.client();
    await laptop.login('NotLockedOut');
    expect(await laptop.post('/api/me/password', { currentPassword: 'secret123', newPassword: 'locked-out-1' })).toEqual({ ok: true });
    expect((await thief.request('GET', '/api/auth/identities')).status).toBe(401);
    expect((await laptop.session()).username).toBe('NotLockedOut');
  });

  it('a request that started before its session ended doesn\u2019t bring it back', async () => {
    const owner = await srv.client();
    await owner.register('Revived');
    const user = (await db.one<{ id: string; password_hash: string }>(`SELECT id, password_hash FROM users WHERE username = 'Revived'`))!;
    const copy = copyOf(owner);
    // The copy's request has loaded its session (as loadUser does)...
    const copyId = (await db.one<{ id: string }>('SELECT id FROM sessions WHERE user_id = $1', [user.id]))!.id;
    const res = () => ({ cookie: () => undefined }) as unknown as Response;
    // ...then the owner's other device changes the password, ending it.
    const laptop = await srv.client();
    await laptop.login('Revived');
    await laptop.post('/api/me/password', { currentPassword: 'secret123', newPassword: 'revived-pass-1' });
    for (const opts of [{ endOthers: true }, { confirmedWith: 'password' as const }, {}]) {
      await expect(rotateSession({ sessionId: copyId } as Request, res(), user.id, opts)).rejects.toMatchObject({ status: 401 });
    }
    expect((await laptop.session()).username).toBe('Revived');
    expect((await copy.request('GET', '/api/auth/identities')).status).toBe(401);

    // A check against a password that changed meanwhile doesn't count (confirm, or change it: no lost update).
    const laptopId = (await db.one<{ id: string }>('SELECT id FROM sessions WHERE user_id = $1', [user.id]))!.id;
    await expect(
      rotateSession({ sessionId: laptopId } as Request, res(), user.id, { confirmedWith: 'password', whilePasswordIs: user.password_hash }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      rotateSession({ sessionId: laptopId } as Request, res(), user.id, {
        whilePasswordIs: user.password_hash,
        alsoDo: (q) => q.query(`UPDATE users SET password_hash = 'scrypt$lost$update' WHERE id = $1`, [user.id]),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await laptop.session()).username).toBe('Revived');
    expect((await (await srv.client()).login('Revived', 'revived-pass-1')).username).toBe('Revived');

    // A Google confirmation racing Google's disconnection doesn't count either.
    const g = await srv.client();
    const gUser = await newAccount(g, 'google', 'g-revived', 'RevivedG');
    const gId = (await db.one<{ id: string }>('SELECT id FROM sessions WHERE user_id = $1', [gUser.id]))!.id;
    await db.query(`DELETE FROM user_identities WHERE subject = 'g-revived'`);
    await expect(
      rotateSession({ sessionId: gId } as Request, res(), gUser.id, {
        confirmedWith: 'google',
        whileIdentity: { provider: 'google', subject: 'g-revived' },
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('password checks are capped per address, not just per session', async () => {
    const fromIp = async (c: TestClient, ip: string, password: string) => {
      const r = await fetch(`${srv.url}/api/auth/confirm`, {
        method: 'POST',
        headers: { cookie: c.cookie, 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({ password }),
      });
      // A right one gives the browser a new token.
      const sid = r.headers.getSetCookie().find((line) => line.startsWith('gir_sid='));
      if (sid) c.cookie = sid.split(';')[0];
      return r.status;
    };
    // Wrong guesses at one account from many of its sessions, all from one network.
    const victim = await srv.client();
    await victim.register('ManyGuesses');
    const statuses: number[] = [];
    for (let i = 0; i <= ACCOUNT_PASSWORD_LIMITS.wrongPerAddress / ACCOUNT_PASSWORD_LIMITS.wrongPerSession; i++) {
      const device = await srv.client();
      await device.login('ManyGuesses');
      for (let j = 0; j < ACCOUNT_PASSWORD_LIMITS.wrongPerSession; j++) statuses.push(await fromIp(device, '198.51.100.70', `wrong-${i}-${j}`));
    }
    expect(statuses.filter((s) => s === 400)).toHaveLength(ACCOUNT_PASSWORD_LIMITS.wrongPerAddress);
    expect(statuses.at(-1)).toBe(429);
    // Another address isn't affected, nor someone else's account behind the same one (an office, a phone network).
    expect(await fromIp(victim, '198.51.100.71', 'secret123')).toBe(200);
    const neighbour = await srv.client();
    await neighbour.register('Neighbour');
    expect(await fromIp(neighbour, '198.51.100.70', 'secret123')).toBe(200);

    // 4 wrong and 1 right, over and over (a right one starts the session's count over): still cut off.
    const own = await srv.client();
    await own.register('SelfDoS');
    let wrong = 0;
    let last = 0;
    for (let n = 0; last !== 429 && n < 100; n++) {
      last = await fromIp(own, '198.51.100.72', n % 5 === 4 ? 'secret123' : `nope-${n}`);
      if (last === 400) wrong++;
    }
    expect(last).toBe(429);
    expect(wrong).toBe(ACCOUNT_PASSWORD_LIMITS.wrongPerAddress);
  }, 60_000);

  it('two clicks at once in one browser: the second is told to try again, not that it was signed out', async () => {
    const c = await srv.client();
    await c.register('DoubleClick');
    const user = (await db.one<{ id: string }>(`SELECT id FROM users WHERE username = 'DoubleClick'`))!;
    const oldId = (await db.one<{ id: string }>('SELECT id FROM sessions WHERE user_id = $1', [user.id]))!.id;
    await confirmPassword(c);
    const res = { cookie: () => undefined } as unknown as Response;
    await expect(rotateSession({ sessionId: oldId } as Request, res, user.id, { endOthers: true })).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/another tab/),
    });
    expect((await c.session()).username).toBe('DoubleClick');
  });

  it('signing in to another account in a browser closes the old session\u2019s sockets (a copy\u2019s too)', async () => {
    const owner = await srv.client();
    await owner.register('SwitchFrom');
    await (await srv.client()).register('SwitchTo');
    const copy = copyOf(owner);
    const copySocket = await copy.socket();
    const closed = new Promise<string>((resolve) => copySocket.once('disconnect', (reason) => resolve(reason)));
    await owner.login('SwitchTo');
    expect(await closed).toBe('io server disconnect');
  });

  it('signing in or out drops the sign-ins this browser had started', async () => {
    // A shared computer: a guest starts "Forgot password?" with Google, gives up, signs in with a password, signs out.
    const c = await srv.client();
    await (await srv.client()).register('SharedPC');
    const url = await start(c, 'google', { intent: 'recover' });
    await c.login('SharedPC');
    await signOut(c);
    expect((await browse(c, 'GET', idp.approve(url, 'g-shared'))).location).toBe('/login?oauth=expired&provider=google');
    // A new token for the session (confirming) keeps them; signing out after it still drops them.
    const d = await srv.client();
    await d.register('SharedPC2');
    const url2 = await start(d, 'google');
    await confirmPassword(d);
    expect(await db.one('SELECT 1 FROM oauth_flows WHERE session_id IS NOT NULL')).toBeTruthy();
    await signOut(d);
    expect((await browse(d, 'GET', idp.approve(url2, 'g-shared2'))).location).toBe('/login?oauth=expired&provider=google');
  });

  it('the upgrade marks the identity each password-less account was made with', async () => {
    await db.query(`INSERT INTO users (id, username, username_lower) VALUES ('u-mig-a', 'MigA', 'miga'), ('u-mig-b', 'MigB', 'migb')`);
    await db.query(`UPDATE users SET password_hash = 'scrypt$x$y' WHERE id = 'u-mig-b'`);
    await db.query(
      `INSERT INTO user_identities (provider, subject, user_id, created_at) VALUES
       ('google', 'g-mig-a', 'u-mig-a', now() - interval '2 hours'), ('apple', 'a-mig-a', 'u-mig-a', now() - interval '1 hour'),
       ('google', 'g-mig-b', 'u-mig-b', now() - interval '2 hours')`,
    );
    const backfill = migrations
      .find((m) => m.id === '006_session_verified')!
      .sql.split(/;\s*\n/)
      .find((stmt) => stmt.includes('UPDATE user_identities'))!;
    await db.query(backfill);
    const rows = await db.query<{ subject: string; from_signup: boolean }>(
      `SELECT subject, from_signup FROM user_identities WHERE user_id IN ('u-mig-a', 'u-mig-b') ORDER BY subject`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.subject, r.from_signup]))).toEqual({ 'a-mig-a': false, 'g-mig-a': true, 'g-mig-b': false });
  });

  it('signing out drops sign-ins still at the provider', async () => {
    const c = await srv.client();
    const url = await start(c, 'google');
    await c.post('/api/auth/logout');
    await c.session();
    expect((await browse(c, 'GET', idp.approve(url, 'g-after-logout'))).location).toBe('/login?oauth=expired&provider=google');
  });

  it('expired sign-ins in progress are cleaned up', async () => {
    const c = await srv.client();
    await start(c, 'google');
    await db.query(`UPDATE oauth_flows SET expires_at = now() - interval '1 minute'`);
    await runHousekeeping();
    expect(await db.query('SELECT 1 FROM oauth_flows')).toEqual([]);
  });
});
