/**
 * Recovery e-mail end to end, against a fake mailer: adding an address at
 * sign-up and in Settings, the link that confirms it, "Forgot password?" by
 * e-mail, and everything that must be refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthProvidersResponse, PasswordResetCheckResponse, SessionResponse, SignInMethods, VerifyEmailResponse } from '@gir/shared';
import { db } from '../../db';
import { configureMailer } from '../../mail/mailer';
import { startFakeMailer, type FakeMailer } from '../../testing/fakeMailer';
import { startTestServer, type TestClient, type TestServer } from '../../testing/harness';
import { EMAIL_LIMITS } from './routes';

let srv: TestServer;
let mail: FakeMailer;

beforeAll(async () => {
  mail = startFakeMailer();
  srv = await startTestServer();
});
afterAll(async () => {
  mail.stop();
  await srv.close();
});

const to = (address: string) => (m: { to: string }) => m.to === address;

/** A new account, made with a password and (optionally) a recovery e-mail. */
async function signUp(username: string, email?: string): Promise<TestClient> {
  const c = await srv.client();
  c.me = (await c.post<SessionResponse>('/api/auth/register', { username, password: 'secret123', ...(email ? { email } : {}) })).user;
  return c;
}

async function confirmWithPassword(c: TestClient, password = 'secret123'): Promise<void> {
  await c.post<SignInMethods>('/api/auth/confirm', { password });
}

async function verify(c: TestClient, address: string): Promise<VerifyEmailResponse> {
  const m = await mail.next(to(address));
  return c.post<VerifyEmailResponse>('/api/auth/email/verify', { token: mail.token(m) });
}

/** "Forgot password?" for `address`: the token from the reset mail. */
async function resetToken(c: TestClient, address: string): Promise<string> {
  expect(await c.post('/api/auth/password-reset/request', { email: address })).toEqual({ ok: true });
  const m = await mail.next((x) => x.to.toLowerCase() === address.toLowerCase() && /Reset your/.test(x.subject));
  return mail.token(m);
}

/** Pretend the account's address was confirmed `hours` ago. */
async function ageEmail(username: string, hours: number): Promise<void> {
  await db.query(`UPDATE users SET email_confirmed_at = now() - make_interval(hours => $2) WHERE username_lower = $1`, [username.toLowerCase(), hours]);
}

describe('recovery e-mail', () => {
  it('is on offer only while the server can send e-mail', async () => {
    const c = await srv.client();
    expect((await c.get<AuthProvidersResponse>('/api/auth/providers')).email).toBe(true);
    configureMailer(null);
    try {
      expect((await c.get<AuthProvidersResponse>('/api/auth/providers')).email).toBe(false);
      expect((await c.request('POST', '/api/auth/password-reset/request', { email: 'a@example.com' })).status).toBe(404);
      // Signing up with an address still works; the address is simply not kept.
      const r = await c.request<SessionResponse>('POST', '/api/auth/register', { username: 'NoMailer', password: 'secret123', email: 'nm@example.com' });
      expect(r.status).toBe(200);
    } finally {
      configureMailer(mail);
    }
    expect(await mail.settle(to('nm@example.com'))).toEqual([]);
  });

  it('given at sign-up, it is confirmed by its link and can reset the password at once', async () => {
    const c = await signUp('Mailer1', 'Mailer1@Example.com');
    let methods = await c.get<SignInMethods>('/api/auth/identities');
    expect(methods.email).toEqual({ address: null, confirmedAt: null, canReset: false, pending: 'Mailer1@Example.com' });

    const m = await mail.next(to('Mailer1@Example.com'));
    expect(m.subject).toMatch(/Confirm/);
    expect(m.text).toContain('Mailer1');
    expect(m.html).toContain('/verify-email#');
    // Opened on another device, not signed in.
    const phone = await srv.client();
    expect(await phone.post('/api/auth/email/verify', { token: mail.token(m) })).toEqual({ username: 'Mailer1', email: 'Mailer1@Example.com' });
    // Once only.
    expect((await phone.request('POST', '/api/auth/email/verify', { token: mail.token(m) })).status).toBe(410);

    methods = await c.get<SignInMethods>('/api/auth/identities');
    expect(methods.email.address).toBe('Mailer1@Example.com');
    expect(methods.email.pending).toBeNull();
    expect(methods.email.canReset).toBe(true);
  });

  it('refuses a malformed address at sign-up without making the account', async () => {
    const c = await srv.client();
    const r = await c.request('POST', '/api/auth/register', { username: 'BadMail', password: 'secret123', email: 'not an address' });
    expect(r.status).toBe(400);
    expect((await c.request('GET', '/api/users/BadMail')).status).toBe(404);
  });

  it('resets a forgotten password by e-mail, signing out every device', async () => {
    const owner = await signUp('Forgetful', 'forgetful@example.com');
    await verify(owner, 'forgetful@example.com');
    const ownerSocket = await owner.socket();
    const closed = new Promise<void>((resolve) => ownerSocket.on('disconnect', () => resolve()));

    // Any capitalization finds it.
    const stranger = await srv.client();
    const token = await resetToken(stranger, 'FORGETFUL@example.com');
    expect(await stranger.post<PasswordResetCheckResponse>('/api/auth/password-reset/check', { token })).toEqual({ username: 'Forgetful' });
    expect((await stranger.request('POST', '/api/auth/password-reset', { token, newPassword: '123' })).status).toBe(400);
    const r = await stranger.post<SessionResponse>('/api/auth/password-reset', { token, newPassword: 'brand-new-1' });
    expect(r.user.username).toBe('Forgetful');
    expect(r.user.isGuest).toBe(false);
    await closed;

    // The old browser is signed out; the old password no longer works, the new one does.
    expect((await owner.session()).isGuest).toBe(true);
    expect((await owner.request('POST', '/api/auth/login', { username: 'Forgetful', password: 'secret123' })).status).toBe(401);
    expect((await owner.login('Forgetful', 'brand-new-1')).username).toBe('Forgetful');
    // The link works once.
    expect((await stranger.request('POST', '/api/auth/password-reset/check', { token })).status).toBe(410);
    expect((await stranger.request('POST', '/api/auth/password-reset', { token, newPassword: 'again-new-2' })).status).toBe(410);
    // Resetting doesn't count as "Confirm it's you".
    expect((await stranger.get<SignInMethods>('/api/auth/identities')).verifiedWith).toBeNull();
  });

  it('answers the same for an address no account has, and sends nothing', async () => {
    const c = await srv.client();
    expect(await c.post('/api/auth/password-reset/request', { email: 'nobody@example.com' })).toEqual({ ok: true });
    expect(await mail.settle(to('nobody@example.com'))).toEqual([]);
    expect((await c.request('POST', '/api/auth/password-reset/request', { email: 'nope' })).status).toBe(400);
    expect((await c.request('POST', '/api/auth/password-reset/check', { token: 'made-up' })).status).toBe(410);
  });

  it('sends a link to every account with the address, a few per hour at most', async () => {
    for (const name of ['Twin1', 'Twin2']) {
      const c = await signUp(name, 'twins@example.com');
      await verify(c, 'twins@example.com');
    }
    const c = await srv.client();
    for (let i = 0; i < EMAIL_LIMITS.resetMailsPerAddressPerHour + 1; i++) {
      expect(await c.post('/api/auth/password-reset/request', { email: 'twins@example.com' })).toEqual({ ok: true });
    }
    const sent = await mail.settle(to('twins@example.com'), 400);
    expect(sent).toHaveLength(2 * EMAIL_LIMITS.resetMailsPerAddressPerHour);
    expect(sent.filter((m) => m.text.includes('Twin1'))).toHaveLength(EMAIL_LIMITS.resetMailsPerAddressPerHour);
  });

  it('adding one in Settings needs "Confirm it’s you", and it can reset only after a day', async () => {
    const c = await signUp('Settler');
    expect((await c.request('PUT', '/api/auth/email', { email: 'settler@example.com' })).status).toBe(403);
    await confirmWithPassword(c);
    let methods = await c.call<SignInMethods>('PUT', '/api/auth/email', { email: 'settler@example.com' });
    expect(methods.email.pending).toBe('settler@example.com');
    await verify(c, 'settler@example.com');
    methods = await c.get<SignInMethods>('/api/auth/identities');
    expect(methods.email.address).toBe('settler@example.com');
    expect(methods.email.canReset).toBe(false);

    // Asking now gets a note saying when, not a link.
    await c.post('/api/auth/password-reset/request', { email: 'settler@example.com' });
    const note = await mail.next(to('settler@example.com'));
    expect(note.subject).toMatch(/can’t be reset yet/);
    expect(note.text).not.toMatch(/reset-password#/);

    await ageEmail('Settler', 25);
    expect((await c.get<SignInMethods>('/api/auth/identities')).email.canReset).toBe(true);
    const token = await resetToken(c, 'settler@example.com');
    expect((await c.post<SessionResponse>('/api/auth/password-reset', { token, newPassword: 'settled-new' })).user.username).toBe('Settler');
  });

  it('a new address replaces the old one when confirmed; the old one is told and its links stop working', async () => {
    const c = await signUp('Mover', 'old@example.com');
    await verify(c, 'old@example.com');
    const oldLink = await resetToken(c, 'old@example.com');

    await confirmWithPassword(c);
    const methods = await c.call<SignInMethods>('PUT', '/api/auth/email', { email: 'new@example.com' });
    // The old one counts until the new one is confirmed.
    expect(methods.email).toMatchObject({ address: 'old@example.com', pending: 'new@example.com', canReset: true });
    await verify(c, 'new@example.com');
    const notice = await mail.next(to('old@example.com'));
    expect(notice.subject).toMatch(/changed/);
    expect(notice.text).toContain('n••••@example.com');
    expect(notice.text).not.toContain('new@example.com');

    expect((await c.request('POST', '/api/auth/password-reset', { token: oldLink, newPassword: 'via-old-link' })).status).toBe(410);
    // Changed in Settings, so not usable for a day.
    expect((await c.get<SignInMethods>('/api/auth/identities')).email.canReset).toBe(false);
  });

  it('only the latest link to confirm an address works', async () => {
    const c = await signUp('Twice');
    await confirmWithPassword(c);
    await c.call('PUT', '/api/auth/email', { email: 'first@example.com' });
    const first = await mail.next(to('first@example.com'));
    await c.call('PUT', '/api/auth/email', { email: 'second@example.com' });
    expect((await c.request('POST', '/api/auth/email/verify', { token: mail.token(first) })).status).toBe(410);
    await verify(c, 'second@example.com');
    expect((await c.get<SignInMethods>('/api/auth/identities')).email.address).toBe('second@example.com');
  });

  it('removing it needs "Confirm it’s you", tells the address, and ends its links', async () => {
    const c = await signUp('Remover', 'remover@example.com');
    await verify(c, 'remover@example.com');
    const link = await resetToken(c, 'remover@example.com');
    expect((await c.request('DELETE', '/api/auth/email')).status).toBe(403);
    await confirmWithPassword(c);
    const methods = await c.del<SignInMethods>('/api/auth/email');
    expect(methods.email).toEqual({ address: null, confirmedAt: null, canReset: false, pending: null });
    expect((await mail.next(to('remover@example.com'))).subject).toMatch(/removed/);
    expect((await c.request('POST', '/api/auth/password-reset/check', { token: link })).status).toBe(410);
    await c.post('/api/auth/password-reset/request', { email: 'remover@example.com' });
    expect(await mail.settle(to('remover@example.com'))).toEqual([]);
  });

  it('says so when the mail can’t be sent, and keeps nothing pending', async () => {
    const c = await signUp('Unlucky');
    await confirmWithPassword(c);
    mail.failing = true;
    try {
      expect((await c.request('PUT', '/api/auth/email', { email: 'unlucky@example.com' })).status).toBe(503);
    } finally {
      mail.failing = false;
    }
    expect((await c.get<SignInMethods>('/api/auth/identities')).email.pending).toBeNull();
  });

  it('guests have no recovery e-mail', async () => {
    const guest = await srv.client();
    expect((await guest.request('PUT', '/api/auth/email', { email: 'guest@example.com' })).status).toBe(403);
  });
});
