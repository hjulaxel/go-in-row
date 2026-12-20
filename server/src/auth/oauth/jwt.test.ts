import { generateKeyPairSync, verify } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signRs256, startFakeProvider, type FakeProvider } from '../../testing/fakeOAuthProvider';
import { JwksCache, signEs256, verifyIdToken, type IdTokenClaims } from './jwt';
import { appleProvider, googleProvider, providersFromEnv } from './providers';

let idp: FakeProvider;
beforeAll(async () => {
  idp = await startFakeProvider();
});
afterAll(async () => {
  await idp.close();
});

const NOW = 1_800_000_000;
const claims = (extra: Partial<IdTokenClaims> = {}): IdTokenClaims => ({
  iss: 'https://issuer.example',
  aud: 'my-client',
  sub: 'user-1',
  nonce: 'n-1',
  iat: NOW - 10,
  exp: NOW + 600,
  ...extra,
});

describe('verifyIdToken', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  let fetches = 0;
  const jwks = () =>
    new JwksCache('https://issuer.example/jwks', (async () => {
      fetches++;
      return new Response(JSON.stringify({ keys: [jwk, { kty: 'EC', kid: 'ec' }, { kty: 'RSA', kid: 'enc', use: 'enc', n: jwk.n, e: jwk.e }] }));
    }) as typeof fetch);
  const opts = (cache = jwks()) => ({ jwks: cache, issuers: ['https://issuer.example'], audience: 'my-client', nonce: 'n-1', now: NOW });
  const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

  it('accepts a good token', async () => {
    expect((await verifyIdToken(signRs256(claims(), privateKey, 'k1'), opts())).sub).toBe('user-1');
  });

  it('allows a little clock skew', async () => {
    await expect(verifyIdToken(signRs256(claims({ exp: NOW - 60 }), privateKey, 'k1'), opts())).resolves.toBeTruthy();
    await expect(verifyIdToken(signRs256(claims({ exp: NOW - 600 }), privateKey, 'k1'), opts())).rejects.toThrow(/expired/);
    await expect(verifyIdToken(signRs256(claims({ iat: NOW + 600 }), privateKey, 'k1'), opts())).rejects.toThrow(/future/);
  });

  it('refuses tokens that choose their own algorithm, or need extensions', async () => {
    const payload = enc(claims());
    await expect(verifyIdToken(`${enc({ alg: 'none', kid: 'k1' })}.${payload}.`, opts())).rejects.toThrow(/alg/);
    await expect(verifyIdToken(`${enc({ alg: 'HS256', kid: 'k1' })}.${payload}.c2ln`, opts())).rejects.toThrow(/alg/);
    await expect(verifyIdToken(`${enc({ alg: 'RS256', kid: 'k1', crit: ['exp'] })}.${payload}.c2ln`, opts())).rejects.toThrow(/crit/);
  });

  it('refuses tampered, unsigned and malformed tokens', async () => {
    const good = signRs256(claims(), privateKey, 'k1');
    const [h, , s] = good.split('.');
    await expect(verifyIdToken(`${h}.${enc(claims({ sub: 'admin' }))}.${s}`, opts())).rejects.toThrow(/signature/);
    await expect(verifyIdToken('not.a.jwt!', opts())).rejects.toThrow();
    await expect(verifyIdToken('a.b', opts())).rejects.toThrow();
    await expect(verifyIdToken(`${enc({ alg: 'RS256' })}.${enc(claims())}.${s}`, opts())).rejects.toThrow(/kid/);
    // Keys for other uses or other types are not used.
    await expect(verifyIdToken(signRs256(claims(), privateKey, 'enc'), opts())).rejects.toThrow(/unknown kid/);
    await expect(verifyIdToken(signRs256(claims(), privateKey, 'ec'), opts())).rejects.toThrow(/unknown kid/);
  });

  it('checks issuer, audience, nonce and subject', async () => {
    const t = (c: Partial<IdTokenClaims>) => verifyIdToken(signRs256(claims(c), privateKey, 'k1'), opts());
    await expect(t({ iss: 'https://other.example' })).rejects.toThrow(/iss/);
    await expect(t({ aud: 'other-client' })).rejects.toThrow(/aud/);
    await expect(t({ aud: ['my-client', 'x'] })).rejects.toThrow(/azp/);
    await expect(t({ aud: ['my-client', 'x'], azp: 'my-client' })).resolves.toBeTruthy();
    await expect(t({ nonce: undefined })).rejects.toThrow(/nonce/);
    await expect(t({ sub: undefined as unknown as string })).rejects.toThrow(/sub/);
  });

  it('fetches the key set once, and again (rarely) for an unknown key id', async () => {
    fetches = 0;
    const cache = jwks();
    await verifyIdToken(signRs256(claims(), privateKey, 'k1'), opts(cache));
    await verifyIdToken(signRs256(claims(), privateKey, 'k1'), opts(cache));
    expect(fetches).toBe(1);
    await expect(verifyIdToken(signRs256(claims(), privateKey, 'rotated'), opts(cache))).rejects.toThrow(/unknown kid/);
    expect(fetches).toBe(1); // fetched less than a minute ago
  });

  it('skips keys published for another algorithm', async () => {
    const cache = new JwksCache('https://issuer.example/jwks', (async () =>
      new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'ps', alg: 'PS256' }, { ...jwk, kid: 'rs', alg: 'RS256' }] }))) as typeof fetch);
    expect(await cache.key('ps')).toBeNull();
    expect(await cache.key('rs')).not.toBeNull();
  });

  it('never follows redirects, and keeps the known keys when the provider is down', async () => {
    const inits: RequestInit[] = [];
    let down = false;
    const cache = new JwksCache('https://issuer.example/jwks', (async (_url: string, init: RequestInit) => {
      inits.push(init);
      if (down) return new Response('oops', { status: 503 });
      return new Response(JSON.stringify({ keys: [jwk] }));
    }) as unknown as typeof fetch);
    expect(await cache.key('k1')).not.toBeNull();
    expect(inits[0].redirect).toBe('error');
    // An hour later the provider's key endpoint fails: the keys fetched before still work…
    down = true;
    const realNow = Date.now;
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      Date.now = () => realNow() + 3700_000;
      expect(await cache.key('k1')).not.toBeNull();
      expect(inits).toHaveLength(2);
      // …and it isn't asked again at once.
      expect(await cache.key('k1')).not.toBeNull();
      expect(inits).toHaveLength(2);
      // An unknown key still fails.
      Date.now = () => realNow() + 3800_000;
      await expect(cache.key('unknown')).rejects.toThrow(/503/);
    } finally {
      Date.now = realNow;
      console.warn = warn;
    }
  });

  it('works against a real HTTP key set', async () => {
    const cache = new JwksCache(`${idp.url}/jwks`);
    expect(await cache.key('fake-key-1')).not.toBeNull();
    expect(await cache.key('fake-key-1')).not.toBeNull();
    expect(idp.jwksFetches).toBe(1);
  });
});

describe('providers from the environment', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

  it('offers nothing without settings', () => {
    expect(providersFromEnv({})).toEqual([]);
    expect(googleProvider({ GOOGLE_CLIENT_ID: 'x' })).toBeNull();
  });

  it('sets up Google', () => {
    const g = googleProvider({ GOOGLE_CLIENT_ID: 'gid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 's3cret' })!;
    expect(g.clientSecret()).toBe('s3cret');
    expect(g.authParams.scope).toBe('openid');
    expect(g.pkce).toBe(true);
  });

  it('signs the Apple client secret with the .p8 key, read with real or escaped newlines', () => {
    for (const key of [pem, pem.replace(/\n/g, '\\n')]) {
      const apple = appleProvider({ APPLE_CLIENT_ID: 'com.goinrow.web', APPLE_TEAM_ID: 'TEAM123456', APPLE_KEY_ID: 'KEY1234567', APPLE_PRIVATE_KEY: key })!;
      expect(apple).not.toBeNull();
      const jwt = apple.clientSecret();
      const [h, p, s] = jwt.split('.');
      expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ kid: 'KEY1234567', alg: 'ES256' });
      const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
      expect(payload).toMatchObject({ iss: 'TEAM123456', sub: 'com.goinrow.web', aud: 'https://appleid.apple.com' });
      expect(payload.exp - payload.iat).toBeLessThanOrEqual(15_777_000);
      const ok = verify('sha256', Buffer.from(`${h}.${p}`), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
      expect(ok).toBe(true);
    }
  });

  it('turns Apple off (with a log line) when the key is unusable', () => {
    const error = console.error;
    console.error = () => undefined;
    try {
      const base = { APPLE_CLIENT_ID: 'c', APPLE_TEAM_ID: 't', APPLE_KEY_ID: 'k' };
      expect(appleProvider({ ...base, APPLE_PRIVATE_KEY: 'garbage' })).toBeNull();
      const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
      expect(appleProvider({ ...base, APPLE_PRIVATE_KEY: rsa })).toBeNull();
      // Apple's keys are P-256; another curve would only fail later, at Apple.
      const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
      expect(appleProvider({ ...base, APPLE_PRIVATE_KEY: p384 })).toBeNull();
    } finally {
      console.error = error;
    }
  });

  it('signEs256 makes a JOSE signature (raw r||s, 64 bytes)', () => {
    const jwt = signEs256({ kid: 'x' }, { a: 1 }, ec.privateKey);
    expect(Buffer.from(jwt.split('.')[2], 'base64url')).toHaveLength(64);
  });
});
