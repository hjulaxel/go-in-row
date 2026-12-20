/**
 * A fake OpenID Connect provider for tests: a local HTTP server with a token
 * endpoint and a key set, signing ID tokens with its own RSA key.
 *
 *   const idp = await startFakeProvider();
 *   configureOAuth([idp.provider('google'), idp.provider('apple')]);
 *   const { url } = <POST /api/auth/oauth/google/start>;
 *   const callback = idp.approve(url, 'google-user-1');   // "the person said yes"
 *   <GET callback with the browser's cookies>
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type { OAuthProvider } from '@gir/shared';
import { JwksCache, type IdTokenClaims } from '../auth/oauth/jwt';
import type { ProviderConfig } from '../auth/oauth/providers';

export const FAKE_CLIENT_SECRET = 'fake-client-secret';

export interface FakeProvider {
  url: string;
  provider(id: OAuthProvider): ProviderConfig;
  /** The person approves at the provider: returns the callback URL with a fresh code. */
  approve(authorizeUrl: string, sub: string): string;
  /** The person cancels at the provider. */
  deny(authorizeUrl: string, error?: string): string;
  /** Change the next ID tokens' claims (bad nonce, other audience…); null = normal. */
  tamper: ((claims: IdTokenClaims) => IdTokenClaims) | null;
  /** Sign with a key that is not in the key set. */
  signWithStrangerKey: boolean;
  /** Browser tests: the user id the sign-in page approves as at once (null = no page). */
  autoApprove: string | null;
  /** Bodies of the token requests received. */
  tokenRequests: URLSearchParams[];
  /** Key set downloads. */
  jwksFetches: number;
  close(): Promise<void>;
}

interface IssuedCode {
  sub: string;
  nonce: string;
  challenge: string | null;
  redirectUri: string;
  clientId: string;
}

export function signRs256(claims: object, key: KeyObject, kid: string): string {
  const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const data = `${enc({ alg: 'RS256', typ: 'JWT', kid })}.${enc(claims)}`;
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`;
}

export async function startFakeProvider(): Promise<FakeProvider> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fake-key-1', use: 'sig', alg: 'RS256' };
  const codes = new Map<string, IssuedCode>();

  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    // A browser at the provider's sign-in page: says yes at once as `autoApprove` (browser tests).
    if (req.method === 'GET' && req.url?.startsWith('/authorize/')) {
      if (!fake.autoApprove) return send(400, { error: 'no autoApprove user set' });
      res.writeHead(302, { location: fake.approve(`${fake.url}${req.url}`, fake.autoApprove) });
      res.end();
      return;
    }
    if (req.method === 'GET' && req.url === '/jwks') {
      fake.jwksFetches++;
      return send(200, { keys: [jwk] });
    }
    if (req.method === 'POST' && req.url === '/token') {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const form = new URLSearchParams(raw);
        fake.tokenRequests.push(form);
        const issued = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        if (!issued || form.get('grant_type') !== 'authorization_code') return send(400, { error: 'invalid_grant' });
        if (form.get('client_id') !== issued.clientId || form.get('client_secret') !== FAKE_CLIENT_SECRET) {
          return send(401, { error: 'invalid_client' });
        }
        if (form.get('redirect_uri') !== issued.redirectUri) return send(400, { error: 'invalid_grant' });
        if (issued.challenge !== null) {
          const verifier = form.get('code_verifier') ?? '';
          if (createHash('sha256').update(verifier).digest('base64url') !== issued.challenge) return send(400, { error: 'invalid_grant' });
        }
        const now = Math.floor(Date.now() / 1000);
        let claims: IdTokenClaims = { iss: fake.url, aud: issued.clientId, sub: issued.sub, nonce: issued.nonce, iat: now, exp: now + 600 };
        if (fake.tamper) claims = fake.tamper(claims);
        const idToken = signRs256(claims, fake.signWithStrangerKey ? stranger : privateKey, jwk.kid);
        send(200, { access_token: 'unused', token_type: 'Bearer', expires_in: 3600, id_token: idToken });
      });
      return;
    }
    send(404, { error: 'not_found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const params = (authorizeUrl: string) => new URL(authorizeUrl).searchParams;
  const fake: FakeProvider = {
    url,
    tamper: null,
    signWithStrangerKey: false,
    autoApprove: null,
    tokenRequests: [],
    jwksFetches: 0,
    provider(id) {
      return {
        id,
        clientId: `client-${id}`,
        authorizeUrl: `${url}/authorize/${id}`,
        tokenUrl: `${url}/token`,
        issuers: [url],
        jwks: new JwksCache(`${url}/jwks`),
        authParams: id === 'google' ? { scope: 'openid', prompt: 'select_account' } : ({ response_mode: 'query' } as Record<string, string>),
        pkce: id === 'google',
        clientSecret: () => FAKE_CLIENT_SECRET,
      };
    },
    approve(authorizeUrl, sub) {
      const p = params(authorizeUrl);
      const code = randomBytes(18).toString('base64url');
      codes.set(code, {
        sub,
        nonce: p.get('nonce') ?? '',
        challenge: p.get('code_challenge_method') === 'S256' ? p.get('code_challenge') : null,
        redirectUri: p.get('redirect_uri') ?? '',
        clientId: p.get('client_id') ?? '',
      });
      return `${p.get('redirect_uri')}?${new URLSearchParams({ code, state: p.get('state') ?? '' })}`;
    },
    deny(authorizeUrl, error = 'access_denied') {
      const p = params(authorizeUrl);
      return `${p.get('redirect_uri')}?${new URLSearchParams({ error, state: p.get('state') ?? '' })}`;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  return fake;
}
