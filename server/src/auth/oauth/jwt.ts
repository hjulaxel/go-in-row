/**
 * Just enough JWT for OpenID Connect sign-in, on node:crypto alone:
 *
 *  - `verifyIdToken`: checks an ID token from Google or Apple. RS256 only,
 *    signed by a key from the provider's published key set (JWKS), with the
 *    expected issuer, audience (our client id), nonce, and not expired.
 *  - `signEs256`: the client secret Apple wants, a short-lived JWT signed
 *    with the developer account's private key.
 */
import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';

export interface IdTokenClaims {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nonce?: string;
  azp?: string;
  [claim: string]: unknown;
}

/** An ID token that must not be trusted. The message is for the server log only. */
export class TokenError extends Error {}

const b64urlJson = (part: string): unknown => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const toB64url = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Clock difference tolerated between us and the provider. */
const CLOCK_SKEW_S = 120;

interface Jwk {
  kty?: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
}

/**
 * A provider's signing keys, fetched on first use and cached for an hour.
 * An unknown key id (the provider rotated its keys) refetches, at most once
 * a minute. When the provider's key endpoint fails, the keys already known
 * stay in use and it is not asked again for 30 seconds.
 */
export class JwksCache {
  private keys = new Map<string, KeyObject>();
  private fetchedAt = 0;
  private failedAt = 0;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly url: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async key(kid: string): Promise<KeyObject | null> {
    const now = Date.now();
    const age = now - this.fetchedAt;
    const due = !this.fetchedAt || age > 3600_000 || (!this.keys.has(kid) && age > 60_000);
    if (due && now - this.failedAt > 30_000) {
      try {
        await this.refresh();
      } catch (err) {
        this.failedAt = Date.now();
        if (!this.keys.has(kid)) throw err;
        console.warn(`[auth] ${(err as Error).message}; using the keys fetched before`);
      }
    }
    return this.keys.get(kid) ?? null;
  }

  private refresh(): Promise<void> {
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async load(): Promise<void> {
    const res = await this.fetchImpl(this.url, { signal: AbortSignal.timeout(10_000), redirect: 'error', headers: { accept: 'application/json' } });
    if (!res.ok) throw new TokenError(`JWKS ${this.url} answered ${res.status}`);
    const body = (await res.json()) as { keys?: Jwk[] };
    const keys = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) {
      if (jwk.kty !== 'RSA' || !jwk.kid || !jwk.n || !jwk.e || (jwk.use && jwk.use !== 'sig') || (jwk.alg && jwk.alg !== 'RS256')) continue;
      try {
        keys.set(jwk.kid, createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }));
      } catch {
        // A key we can't read is a key we won't trust.
      }
    }
    this.keys = keys;
    this.fetchedAt = Date.now();
  }
}

export interface VerifyOptions {
  jwks: JwksCache;
  /** Accepted `iss` values. */
  issuers: readonly string[];
  /** Our client id: must be the token's audience. */
  audience: string;
  /** The nonce sent with the authorization request. */
  nonce: string;
  /** Seconds since the epoch (tests). */
  now?: number;
}

export async function verifyIdToken(token: string, opts: VerifyOptions): Promise<IdTokenClaims> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]*$/.test(p))) throw new TokenError('not a JWS compact token');
  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: unknown; kid?: unknown; crit?: unknown };
  let claims: IdTokenClaims;
  try {
    header = b64urlJson(headerB64) as typeof header;
    claims = b64urlJson(payloadB64) as IdTokenClaims;
  } catch {
    throw new TokenError('unreadable header or payload');
  }
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object') throw new TokenError('unreadable header or payload');
  // Fixed algorithm: never let the token choose (no "none", no HS256 with a public key).
  if (header.alg !== 'RS256') throw new TokenError(`unexpected alg ${String(header.alg)}`);
  // Extensions we'd have to understand (RFC 7515 4.1.11): we understand none.
  if (header.crit !== undefined) throw new TokenError('unsupported crit header');
  if (typeof header.kid !== 'string' || !header.kid) throw new TokenError('no kid');
  const key = await opts.jwks.key(header.kid);
  if (!key) throw new TokenError(`unknown kid ${header.kid}`);
  const signed = Buffer.from(`${headerB64}.${payloadB64}`);
  if (!verify('RSA-SHA256', signed, key, Buffer.from(signatureB64, 'base64url'))) throw new TokenError('bad signature');

  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (typeof claims.iss !== 'string' || !opts.issuers.includes(claims.iss)) throw new TokenError(`unexpected iss ${String(claims.iss)}`);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(opts.audience)) throw new TokenError('unexpected aud');
  // With several audiences, the authorized party must be us (OpenID Connect Core 3.1.3.7).
  if (audiences.length > 1 && claims.azp !== opts.audience) throw new TokenError('unexpected azp');
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < now) throw new TokenError('expired');
  if (typeof claims.iat !== 'number' || claims.iat - CLOCK_SKEW_S > now) throw new TokenError('issued in the future');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw new TokenError('no sub');
  if (claims.nonce !== opts.nonce) throw new TokenError('nonce mismatch');
  return claims;
}

/** A compact JWT signed with ES256 (P-256 key, raw r||s signature as JOSE wants). */
export function signEs256(header: Record<string, unknown>, payload: Record<string, unknown>, privateKey: KeyObject): string {
  const data = `${toB64url({ ...header, alg: 'ES256' })}.${toB64url(payload)}`;
  const signature = sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${data}.${signature.toString('base64url')}`;
}
