/**
 * Sign in with Google or Apple: OpenID Connect, authorization code flow.
 *
 *   GET    /api/auth/providers                 → AuthProvidersResponse
 *   POST   /api/auth/oauth/:provider/start     OAuthStartRequest → OAuthStartResponse { url }
 *   GET    /api/auth/oauth/:provider/callback  (the provider sends the browser here) → 303 to a page
 *   GET    /api/auth/oauth/pending             → OAuthPendingResponse (404 when nothing waits)
 *   POST   /api/auth/oauth/complete            OAuthCompleteRequest → SessionResponse
 *   GET    /api/auth/identities                → SignInMethods (account)
 *   DELETE /api/auth/identities/:provider      → SignInMethods (account)
 *   POST   /api/auth/confirm                   ConfirmPasswordRequest → SignInMethods (account)
 *   POST   /api/auth/sign-out-others           → SignOutOthersResponse (account)
 *
 * How a sign-in goes:
 *  1. `start` stores the flow (state, nonce, PKCE verifier, where to return)
 *     in oauth_flows under the hash of a random token, puts that token in the
 *     gir_oauth cookie (HttpOnly, SameSite=Lax, path /api/auth/oauth, 10 min)
 *     and answers the provider's URL. The client navigates there. It is a
 *     POST (from fetch) so the same-origin check guards it, and the redirect
 *     happens by navigation, outside the CSP's form-action.
 *  2. The provider sends the browser to `callback` with a code. The flow is
 *     taken out of the table (single use), the state compared with it, the
 *     code exchanged at the provider's token endpoint (server to server, with
 *     our client secret and the PKCE verifier) and the ID token checked
 *     (signature, issuer, audience, expiry, nonce: jwt.ts).
 *  3. The provider's user id (`sub`) then signs in the account it belongs to,
 *     or, the first time, waits (as an oauth_flows row with intent 'signup',
 *     15 min, for this session only) for the person to choose a username at
 *     /signup/finish, which calls `complete`: the guest is upgraded in place,
 *     like a password sign-up, and the identity linked to it.
 *     With intent 'link' (Settings) it is added to the signed-in account;
 *     with intent 'confirm' it must be the one already connected, and the
 *     session counts as confirmed (session.ts: rotateSession gives the
 *     browser a new token with the confirmation). Intent
 *     'recover' ("Forgot password?") signs in like 'login' and also counts
 *     as confirmed; it never makes an account.
 *
 * "Confirm it's you" (password or a connected provider, in the last
 * RECENT_SIGN_IN_MINUTES) is needed to connect or disconnect a provider, and
 * a provider confirmation to set a new password without the old one (a
 * forgotten password; social/me.ts). Signing in alone doesn't count, and a
 * provider connected to an existing account can't confirm for
 * NEW_PROVIDER_HOURS: a stolen session cookie can't add the thief's own
 * Google and then reset the password or remove the owner's sign-in methods
 * with it.
 *
 * Only the provider's user id is stored, no e-mail address or name.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import { parseCookie } from 'cookie';
import {
  NEW_PROVIDER_HOURS,
  OAUTH_PROVIDERS,
  type AuthProvidersResponse,
  type OAuthOutcome,
  type OAuthPendingResponse,
  type OAuthProvider,
  type OAuthStartResponse,
  type SessionResponse,
  type SignInMethods,
  type SignOutOthersResponse,
} from '@gir/shared';
import { config } from '../../config';
import { db } from '../../db';
import { canonicalOrigin } from '../../http/security';
import { badRequest, conflict, HttpError, notFound, route, str } from '../../lib/http';
import { newToken } from '../../lib/ids';
import { disconnectSessionsAfter } from '../../realtime/io';
import { RateLimiter } from '../../social/rateLimit';
import { findUserById, findUserByUsername, isUniqueViolation, toMe } from '../../users/repo';
import { openAccount } from '../accounts';
import { emailReady, recoveryEmail } from '../email/store';
import { checkAccountPassword, spendIpAllowance } from '../limits';
import {
  createSession,
  destroySession,
  identityCanConfirm,
  recentVerification,
  requireAccount,
  requireRecentVerification,
  rotateSession,
} from '../session';
import { validateNewUsername } from '../validation';
import { TokenError, verifyIdToken, type IdTokenClaims } from './jwt';
import { findProvider, oauthProviders, type ProviderConfig } from './providers';

export const OAUTH_COOKIE = 'gir_oauth';
const COOKIE_PATH = '/api/auth/oauth';
/** Time to get through the provider's pages. */
const FLOW_MINUTES = 10;
/** Time to choose a username after the provider said yes. */
const SIGNUP_MINUTES = 15;

export const PROVIDER_LABEL: Record<OAuthProvider, string> = { google: 'Google', apple: 'Apple' };

const EXPIRED_MESSAGE = 'That sign-in has expired. Start again.';

interface FlowRow {
  id: string;
  provider: OAuthProvider;
  intent: 'login' | 'recover' | 'link' | 'confirm' | 'signup';
  user_id: string | null;
  state: string;
  nonce: string;
  verifier: string;
  redirect_uri: string;
  next_path: string;
  subject: string | null;
  expires_at: Date;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const isProvider = (id: string): id is OAuthProvider => (OAUTH_PROVIDERS as readonly string[]).includes(id);

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * The in-app path to return to: a path on this site, never another site
 * (open redirect), never back to the sign-in pages. Mirrors the client's
 * safeNextPath (client/src/features/account/validation.ts).
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || next.length > 1000) return '/';
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return '/';
  // No empty or dot segments in the path ("/.//evil.example" would resolve to "//evil.example").
  const path = next.split(/[?#]/, 1)[0].replace(/%2e/gi, '.');
  if (path.includes('//') || /(^|\/)\.\.?(\/|$)/.test(path)) return '/';
  if (/^\/(login|signup)(?:[/?#]|$)/i.test(next)) return '/';
  return next;
}

/**
 * Whether sign-in with providers can run here: in production only with
 * PUBLIC_URL set, so the address the provider returns to never comes from a
 * request's Host header.
 */
function oauthReady(): boolean {
  return !config.isProduction || !!canonicalOrigin(config.publicUrl);
}

/** Where the provider sends people back: PUBLIC_URL when set, else (development) this request's own address. */
function callbackUrl(req: Request, provider: OAuthProvider): string | null {
  const canonical = canonicalOrigin(config.publicUrl);
  let base: string;
  if (canonical) base = canonical.origin;
  else if (config.isProduction) return null;
  else {
    const host = req.get('host')?.trim().toLowerCase();
    if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/.test(host)) return null;
    base = `${req.protocol}://${host}`;
  }
  return `${base}/api/auth/oauth/${provider}/callback`;
}

function flowToken(req: Request): string | null {
  const raw = req.headers.cookie ? parseCookie(req.headers.cookie)[OAUTH_COOKIE] : undefined;
  return raw && raw.length <= 100 ? raw : null;
}

function setFlowCookie(res: Response, token: string, minutes: number): void {
  res.cookie(OAUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: minutes * 60_000,
    path: COOKIE_PATH,
  });
}

function clearFlowCookie(res: Response): void {
  res.clearCookie(OAUTH_COOKIE, { httpOnly: true, sameSite: 'lax', secure: config.isProduction, path: COOKIE_PATH });
}

/**
 * Signing out: drop this session's sign-ins in progress (a first sign-in
 * waiting for its username included). By session: the flow cookie's path
 * keeps it from reaching /auth/logout.
 */
export async function forgetOAuthFlows(req: Request, res: Response): Promise<void> {
  const token = flowToken(req);
  if (token) await db.query('DELETE FROM oauth_flows WHERE id = $1', [sha256(token)]);
  if (req.sessionId) await db.query('DELETE FROM oauth_flows WHERE session_id = $1', [req.sessionId]);
  if (token) clearFlowCookie(res);
}

/** The page a finished callback lands on. */
function landingUrl(intent: FlowRow['intent'] | null, provider: OAuthProvider | null, outcome: OAuthOutcome, next = '/'): string {
  if (intent === 'link' || intent === 'confirm') {
    // Back to Settings, to the part it was started from (#password: "Forgot your password?").
    const part = /^\/settings(#[a-z-]{1,30})$/.exec(next)?.[1] ?? '';
    return `/settings?oauth=${outcome}${provider ? `&provider=${provider}` : ''}${part}`;
  }
  const q = new URLSearchParams({ oauth: outcome });
  if (provider) q.set('provider', provider);
  if (next !== '/') q.set('next', next);
  return `/login?${q}`;
}

/** Trade the code for an ID token at the provider and check it. */
async function exchangeCode(provider: ProviderConfig, flow: FlowRow, code: string): Promise<IdTokenClaims> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: flow.redirect_uri,
    client_id: provider.clientId,
    client_secret: provider.clientSecret(),
  });
  if (provider.pkce) body.set('code_verifier', flow.verifier);
  const res = await fetch(provider.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
    // Never re-send the client secret somewhere else.
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => null)) as { id_token?: unknown; error?: unknown } | null;
  if (!res.ok || typeof data?.id_token !== 'string') {
    throw new TokenError(`token endpoint answered ${res.status}${data?.error ? ` (${String(data.error)})` : ''}`);
  }
  return verifyIdToken(data.id_token, { jwks: provider.jwks, issuers: provider.issuers, audience: provider.clientId, nonce: flow.nonce });
}

/** The account's ways to sign in and recover it, as its owner sees them (GET /api/auth/identities). */
export async function signInMethods(req: Request): Promise<SignInMethods> {
  const userId = requireAccount(req).id;
  const user = await db.one<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = $1', [userId]);
  const rows = await db.query<{ provider: OAuthProvider; created_at: Date; can_confirm: boolean }>(
    `SELECT i.provider, i.created_at, ${identityCanConfirm('now()')} AS can_confirm FROM user_identities i WHERE i.user_id = $1 ORDER BY i.created_at`,
    [userId],
  );
  const verified = await recentVerification(req);
  return {
    hasPassword: !!user?.password_hash,
    identities: rows.map((r) => ({ provider: r.provider, linkedAt: r.created_at.toISOString(), canConfirm: r.can_confirm })),
    verifiedWith: verified?.by ?? null,
    verifiedSecondsLeft: verified?.secondsLeft ?? null,
    email: await recoveryEmail(userId),
  };
}

export function oauthRoutes(r: Router, deps: { spendRegistration(ip: string | undefined): void }): void {
  /** Sign-in attempts started per IP (each leaves a row until it expires). */
  const starts = new RateLimiter(60, 10 * 60_000);
  /** "Sign out other devices" per account (each is a transaction with the account locked). */
  const signOutsOthers = new RateLimiter(10, 10 * 60_000);

  r.get(
    '/auth/providers',
    route((): AuthProvidersResponse => ({ providers: oauthReady() ? oauthProviders().map((p) => p.id) : [], email: emailReady() })),
  );

  r.post(
    '/auth/oauth/:provider/start',
    route(async (req, res): Promise<OAuthStartResponse> => {
      const provider = oauthReady() ? findProvider(req.params.provider) : null;
      if (!provider) throw notFound('That way of signing in is not available.');
      const body = (req.body ?? {}) as { intent?: unknown };
      const intents = ['login', 'recover', 'link', 'confirm'] as const;
      if (body.intent !== undefined && !intents.includes(body.intent as never)) throw badRequest('Unknown intent');
      const intent: (typeof intents)[number] = (body.intent as (typeof intents)[number] | undefined) ?? 'login';
      const next = safeNextPath(str(req.body, 'next', { optional: true, max: 1000 }));
      let userId: string | null = null;
      const label = PROVIDER_LABEL[provider.id];
      if (intent === 'link' || intent === 'confirm') {
        userId = requireAccount(req).id;
        const linked = await db.one<{ can_confirm: boolean }>(
          `SELECT ${identityCanConfirm('now()')} AS can_confirm FROM user_identities i WHERE i.user_id = $1 AND i.provider = $2`,
          [userId, provider.id],
        );
        if (intent === 'link') {
          if (linked) throw conflict(`Your account already signs in with ${label}.`);
          await requireRecentVerification(req);
        } else if (!linked) {
          throw conflict(`${label} isn’t connected to your account.`);
        } else if (!linked.can_confirm) {
          throw conflict(`${label} was connected less than ${NEW_PROVIDER_HOURS} hours ago, so it can’t confirm it’s you yet.`);
        }
      }
      spendIpAllowance(starts, req.ip, 'Too many sign-in attempts from your network. Try again in a few minutes.');
      const redirectUri = callbackUrl(req, provider.id);
      if (!redirectUri) throw badRequest('Unknown host');

      const token = newToken();
      const state = newToken(24);
      const nonce = newToken(24);
      const verifier = provider.pkce ? newToken(32) : '';
      const previous = flowToken(req);
      await db.query('DELETE FROM oauth_flows WHERE expires_at < now() OR id = $1', [previous ? sha256(previous) : '']);
      await db.query(
        `INSERT INTO oauth_flows (id, provider, intent, user_id, state, nonce, verifier, redirect_uri, next_path, session_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + make_interval(mins => $11))`,
        [sha256(token), provider.id, intent, userId, state, nonce, verifier, redirectUri, next, req.sessionId, FLOW_MINUTES],
      );
      setFlowCookie(res, token, FLOW_MINUTES);

      const params = new URLSearchParams({
        client_id: provider.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        state,
        nonce,
        ...provider.authParams,
      });
      if (provider.pkce) {
        params.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
        params.set('code_challenge_method', 'S256');
      }
      return { url: `${provider.authorizeUrl}?${params}` };
    }),
  );

  /**
   * The provider's answer. Always ends in a redirect to a page of the app:
   * this is a browser navigation, not an API call.
   */
  r.get('/auth/oauth/:provider/callback', async (req, res, next) => {
    const named = isProvider(req.params.provider) ? req.params.provider : null;
    let flow: FlowRow | null = null;
    let pendingToken: string | null = null;
    const land = (url: string) => {
      // A callback that matched no flow (a replay, a double load) leaves the
      // cookie alone: it may hold this browser's pending sign-up.
      if (pendingToken) setFlowCookie(res, pendingToken, SIGNUP_MINUTES);
      else if (flow) clearFlowCookie(res);
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(303, url);
    };
    try {
      const query = (key: string) => (typeof req.query[key] === 'string' ? (req.query[key] as string) : '');
      const token = flowToken(req);
      // Taken out only with the right state: a forged callback can't cancel a sign-in in progress.
      flow =
        token && query('state')
          ? await db.one<FlowRow>(`DELETE FROM oauth_flows WHERE id = $1 AND intent <> 'signup' AND state = $2 RETURNING *`, [
              sha256(token),
              query('state'),
            ])
          : null;
      const provider = named ? findProvider(named) : null;
      const fail = (outcome: OAuthOutcome) => land(landingUrl(flow?.intent ?? null, named, outcome, flow?.next_path));

      if (!flow || !provider || flow.provider !== provider.id || flow.expires_at.getTime() < Date.now()) return fail('expired');
      if (!sameSecret(query('state'), flow.state)) return fail('expired');
      const error = query('error');
      if (error) return fail(error === 'access_denied' || error === 'user_cancelled_authorize' ? 'cancelled' : 'failed');
      const code = query('code');
      if (!code || code.length > 4096) return fail('failed');

      let subject: string;
      try {
        subject = (await exchangeCode(provider, flow, code)).sub;
      } catch (err) {
        console.warn(`[auth] sign-in with ${provider.id} failed:`, (err as Error).message);
        return fail('failed');
      }

      if (flow.intent === 'confirm') {
        if (!req.user || req.user.is_guest || req.user.id !== flow.user_id) return fail('expired');
        const owner = await db.one<{ user_id: string }>('SELECT user_id FROM user_identities WHERE provider = $1 AND subject = $2', [
          provider.id,
          subject,
        ]);
        if (owner?.user_id !== req.user.id) return fail('wrong-account');
        await db.query('UPDATE user_identities SET last_used_at = now() WHERE provider = $1 AND subject = $2', [provider.id, subject]);
        // A new token: a copy of this browser's cookie doesn't get the confirmation.
        disconnectSessionsAfter(
          res,
          await rotateSession(req, res, req.user.id, { confirmedWith: provider.id, whileIdentity: { provider: provider.id, subject } }),
        );
        return land(landingUrl('confirm', provider.id, 'confirmed', flow.next_path));
      }

      if (flow.intent === 'link') {
        // The account that asked must still be the one signed in here.
        if (!req.user || req.user.is_guest || req.user.id !== flow.user_id) return fail('expired');
        const added = await db.one(
          `INSERT INTO user_identities (provider, subject, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING user_id`,
          [provider.id, subject, req.user.id],
        );
        if (added) return land(landingUrl('link', provider.id, 'connected'));
        const owner = await db.one<{ user_id: string }>('SELECT user_id FROM user_identities WHERE provider = $1 AND subject = $2', [
          provider.id,
          subject,
        ]);
        if (owner?.user_id === req.user.id) return land(landingUrl('link', provider.id, 'connected'));
        // Someone else's, or this account linked another account of the provider meanwhile.
        return fail(owner ? 'in-use' : 'failed');
      }

      const linked = await db.one<{ user_id: string }>(
        'UPDATE user_identities SET last_used_at = now() WHERE provider = $1 AND subject = $2 RETURNING user_id',
        [provider.id, subject],
      );
      const user = linked ? await findUserById(linked.user_id) : null;
      // "Forgot password?": the sign-in also confirms it's you (session.ts recentVerification still checks the provider may confirm).
      const recover = flow.intent === 'recover';
      if (user) {
        if (req.user?.id !== user.id) {
          // The other account's session here ends, sockets included.
          if (req.user) disconnectSessionsAfter(res, [await destroySession(req, res)]);
          const signedIn = await createSession(req, res, user.id, {
            confirmedWith: recover ? provider.id : undefined,
            whileIdentity: { provider: provider.id, subject },
          });
          if (!signedIn) return fail('failed');
        } else if (recover) {
          disconnectSessionsAfter(
            res,
            await rotateSession(req, res, user.id, { confirmedWith: provider.id, whileIdentity: { provider: provider.id, subject } }),
          );
        }
        return land(flow.next_path);
      }
      if (recover) return fail('not-connected');

      // First sign-in with this provider account: choose a username next (in this session only).
      pendingToken = newToken();
      await db.query(
        `INSERT INTO oauth_flows (id, provider, intent, subject, next_path, session_id, expires_at)
         VALUES ($1, $2, 'signup', $3, $4, $5, now() + make_interval(mins => $6))`,
        [sha256(pendingToken), provider.id, subject, flow.next_path, req.sessionId, SIGNUP_MINUTES],
      );
      const q = flow.next_path !== '/' ? `?next=${encodeURIComponent(flow.next_path)}` : '';
      return land(`/signup/finish${q}`);
    } catch (err) {
      if (res.headersSent) return next(err);
      console.error('[auth] sign-in callback failed:', err);
      pendingToken = null;
      return land(landingUrl(flow?.intent ?? null, named, 'failed', flow?.next_path));
    }
  });

  r.get(
    '/auth/oauth/pending',
    route(async (req): Promise<OAuthPendingResponse> => {
      const token = flowToken(req);
      const flow = token
        ? await db.one<{ provider: OAuthProvider }>(
            `SELECT provider FROM oauth_flows
             WHERE id = $1 AND intent = 'signup' AND expires_at > now() AND session_id IS NOT DISTINCT FROM $2`,
            [sha256(token), req.sessionId],
          )
        : null;
      if (!flow) throw notFound(EXPIRED_MESSAGE);
      return { provider: flow.provider };
    }),
  );

  r.post(
    '/auth/oauth/complete',
    route(async (req, res): Promise<SessionResponse> => {
      const username = str(req.body, 'username', { max: 40 }).trim();
      validateNewUsername(username);
      const token = flowToken(req);
      if (!token) throw new HttpError(410, EXPIRED_MESSAGE);
      if (await findUserByUsername(username)) throw conflict('That username is taken.');
      deps.spendRegistration(req.ip);

      let opened: Awaited<ReturnType<typeof openAccount>>;
      let provider: OAuthProvider | null = null;
      try {
        opened = await db.tx(async (q) => {
          // Taken out in the transaction: it comes back if the name turns out to be taken.
          // Only in the session that ran the sign-in (not after signing out, or in another's).
          const flow = await q.one<FlowRow>(
            `DELETE FROM oauth_flows
             WHERE id = $1 AND intent = 'signup' AND expires_at > now() AND session_id IS NOT DISTINCT FROM $2 RETURNING *`,
            [sha256(token), req.sessionId],
          );
          if (!flow?.subject) throw new HttpError(410, EXPIRED_MESSAGE);
          provider = flow.provider;
          const label = PROVIDER_LABEL[flow.provider];
          const taken = await q.one('SELECT 1 FROM user_identities WHERE provider = $1 AND subject = $2', [flow.provider, flow.subject]);
          if (taken) throw conflict(`That ${label} account already has a Go in Row account. Sign in with ${label} instead.`);
          const result = await openAccount(q, req.user, username, null);
          const linked = await q.one(
            `INSERT INTO user_identities (provider, subject, user_id, from_signup) VALUES ($1, $2, $3, TRUE)
             ON CONFLICT DO NOTHING RETURNING user_id`,
            [flow.provider, flow.subject, result.user.id],
          );
          if (!linked) throw conflict(`That ${label} account already has a Go in Row account. Sign in with ${label} instead.`);
          return result;
        });
      } catch (err) {
        // The only other unique constraint in play: someone took the name a moment ago.
        if (isUniqueViolation(err)) throw conflict('That username is taken.');
        throw err;
      }
      clearFlowCookie(res);
      if (opened.upgraded) {
        // The guest's session (perhaps copied) doesn't carry over: a new one.
        disconnectSessionsAfter(res, await rotateSession(req, res, opened.user.id, { endOthers: true, currentMayBeGone: true }));
      } else {
        if (req.user) disconnectSessionsAfter(res, [await destroySession(req, res)]);
        await createSession(req, res, opened.user.id);
      }
      return { user: toMe(opened.user) };
    }),
  );

  r.get(
    '/auth/identities',
    route(async (req): Promise<SignInMethods> => signInMethods(req)),
  );

  r.delete(
    '/auth/identities/:provider',
    route(async (req, res): Promise<SignInMethods> => {
      const user = requireAccount(req);
      const provider = req.params.provider;
      if (!isProvider(provider)) throw notFound('Unknown sign-in method');
      await requireRecentVerification(req);
      const linked = await db.one('SELECT 1 FROM user_identities WHERE user_id = $1 AND provider = $2', [user.id, provider]);
      if (!linked) return signInMethods(req);
      // Browsers it signed in (perhaps not the owner's) are signed out; this one gets a new token. All
      // with the account locked, so two removals at once can't take away the last way in.
      const ended = await rotateSession(req, res, user.id, {
        endOthers: true,
        keepConfirmation: true,
        alsoDo: async (q) => {
          const methods = await q.query<{ provider: OAuthProvider }>('SELECT provider FROM user_identities WHERE user_id = $1', [user.id]);
          const row = await q.one<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = $1', [user.id]);
          if (!methods.some((m) => m.provider === provider)) throw conflict(`${PROVIDER_LABEL[provider]} was disconnected meanwhile.`);
          if (!row?.password_hash && methods.length <= 1) {
            throw conflict(`${PROVIDER_LABEL[provider]} is the only way to sign in to your account, so it can’t be disconnected.`);
          }
          await q.query('DELETE FROM user_identities WHERE user_id = $1 AND provider = $2', [user.id, provider]);
        },
      });
      disconnectSessionsAfter(res, ended);
      return signInMethods(req);
    }),
  );

  /** Confirm with the password that it's really the owner (before changing sign-in methods). */
  r.post(
    '/auth/confirm',
    route(async (req, res): Promise<SignInMethods> => {
      const user = requireAccount(req);
      const password = str(req.body, 'password', { max: 300 });
      if (!user.password_hash) throw badRequest('Your account has no password: confirm with Google or Apple instead.');
      if (!(await checkAccountPassword(req, user.id, password, user.password_hash))) {
        throw badRequest('That password is not correct.');
      }
      // A new token: a copy of this browser's cookie doesn't get the confirmation. Only if the
      // password checked is still the account's (not changed while it was being checked).
      disconnectSessionsAfter(res, await rotateSession(req, res, user.id, { confirmedWith: 'password', whilePasswordIs: user.password_hash }));
      return signInMethods(req);
    }),
  );

  /**
   * "Sign out other devices": every other session of the account ends, and
   * its sockets close. This browser gets a new token, so copies of its cookie
   * end too. Needs "Confirm it's you": a copied cookie could otherwise keep
   * signing the owner out.
   */
  r.post(
    '/auth/sign-out-others',
    route(async (req, res): Promise<SignOutOthersResponse> => {
      const user = requireAccount(req);
      await requireRecentVerification(req);
      if (!signOutsOthers.take(user.id)) throw new HttpError(429, 'You just did that. Try again in a few minutes.');
      const before = req.sessionId;
      const ended = await rotateSession(req, res, user.id, { endOthers: true, keepConfirmation: true });
      disconnectSessionsAfter(res, ended);
      return { signedOut: ended.filter((id) => id !== before).length };
    }),
  );
}
