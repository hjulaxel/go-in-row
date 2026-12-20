/**
 * The OpenID Connect providers people can sign in with, set up from the
 * environment (docs/HOSTING.md, "Sign in with Google and Apple"). A provider
 * whose variables are missing is simply not offered.
 *
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
 *   APPLE_CLIENT_ID (the Services ID), APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (.p8 contents)
 *
 * Both ask for nothing but the person's stable id at the provider: Google
 * with the bare `openid` scope, Apple with no scope at all (which also lets
 * Apple answer with a plain GET redirect instead of a cross-site POST).
 *
 * Tests replace the list with configureOAuth() (a fake provider).
 */
import { createPrivateKey, type KeyObject } from 'node:crypto';
import type { OAuthProvider } from '@gir/shared';
import { JwksCache, signEs256 } from './jwt';

export interface ProviderConfig {
  id: OAuthProvider;
  clientId: string;
  authorizeUrl: string;
  tokenUrl: string;
  issuers: readonly string[];
  jwks: JwksCache;
  /** Extra parameters for the authorization request (scope, prompt, response_mode). */
  authParams: Record<string, string>;
  /** Send a PKCE challenge (RFC 7636). */
  pkce: boolean;
  /** The client_secret for the token request. */
  clientSecret(): string;
}

type Env = Record<string, string | undefined>;

export function googleProvider(env: Env): ProviderConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const secret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !secret) return null;
  return {
    id: 'google',
    clientId,
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    jwks: new JwksCache('https://www.googleapis.com/oauth2/v3/certs'),
    // Always show the account chooser, so someone with several Google accounts picks one.
    authParams: { scope: 'openid', prompt: 'select_account' },
    pkce: true,
    clientSecret: () => secret,
  };
}

/** Railway and .env files often keep a PEM on one line with literal "\n". */
function readPrivateKey(raw: string): KeyObject {
  const pem = raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw;
  return createPrivateKey(pem.trim());
}

export function appleProvider(env: Env): ProviderConfig | null {
  const clientId = env.APPLE_CLIENT_ID?.trim();
  const teamId = env.APPLE_TEAM_ID?.trim();
  const keyId = env.APPLE_KEY_ID?.trim();
  const rawKey = env.APPLE_PRIVATE_KEY;
  if (!clientId || !teamId || !keyId || !rawKey?.trim()) return null;
  let key: KeyObject;
  try {
    key = readPrivateKey(rawKey);
  } catch (err) {
    console.error('[auth] APPLE_PRIVATE_KEY is not a readable private key; Sign in with Apple is off:', (err as Error).message);
    return null;
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    console.error('[auth] APPLE_PRIVATE_KEY must be the .p8 (EC P-256) key from Apple; Sign in with Apple is off');
    return null;
  }
  return {
    id: 'apple',
    clientId,
    authorizeUrl: 'https://appleid.apple.com/auth/authorize',
    tokenUrl: 'https://appleid.apple.com/auth/token',
    issuers: ['https://appleid.apple.com'],
    jwks: new JwksCache('https://appleid.apple.com/auth/keys'),
    // No scope: Apple then allows response_mode=query (a GET back to us).
    authParams: { response_mode: 'query' },
    pkce: false,
    clientSecret() {
      const iat = Math.floor(Date.now() / 1000);
      return signEs256({ kid: keyId }, { iss: teamId, iat, exp: iat + 300, aud: 'https://appleid.apple.com', sub: clientId }, key);
    },
  };
}

export function providersFromEnv(env: Env = process.env): ProviderConfig[] {
  return [googleProvider(env), appleProvider(env)].filter((p): p is ProviderConfig => p !== null);
}

let override: ProviderConfig[] | null = null;
let fromEnv: ProviderConfig[] | null = null;

/** The providers on offer, in display order. */
export function oauthProviders(): ProviderConfig[] {
  if (override) return override;
  fromEnv ??= providersFromEnv();
  return fromEnv;
}

export function findProvider(id: string): ProviderConfig | null {
  return oauthProviders().find((p) => p.id === id) ?? null;
}

/** Tests: use these providers instead of the environment's (null = back to the environment). */
export function configureOAuth(providers: ProviderConfig[] | null): void {
  override = providers;
}
