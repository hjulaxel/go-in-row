/**
 * Sign in with Google / Apple, client side. The server runs the OpenID
 * Connect flow (server/src/auth/oauth/routes.ts); the client only starts it
 * and shows how it ended:
 *
 *   startOAuth('google', 'login', next)   → the browser leaves for Google
 *   … Google sends it back to the server, which redirects to:
 *       next                              signed in
 *       /signup/finish?next=…             first time: choose a username
 *       /login?oauth=<outcome>&provider=… (login) or /settings?oauth=…&provider=… (link)
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { OAUTH_PROVIDERS, type AuthProvidersResponse, type OAuthOutcome, type OAuthProvider, type OAuthStartRequest, type OAuthStartResponse } from '@gir/shared';
import { api } from '../../lib/api';

export const PROVIDER_LABEL: Record<OAuthProvider, string> = { google: 'Google', apple: 'Apple' };

const isProvider = (v: string | null): v is OAuthProvider => !!v && (OAUTH_PROVIDERS as readonly string[]).includes(v);

let providersRequest: Promise<OAuthProvider[]> | null = null;

/** The providers the server is set up for (loaded once per page load); null while loading. */
export function useAuthProviders(): OAuthProvider[] | null {
  const [providers, setProviders] = useState<OAuthProvider[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    providersRequest ??= api
      .get<AuthProvidersResponse>('/api/auth/providers')
      .then((r) => r.providers.filter(isProvider))
      .catch(() => {
        providersRequest = null; // try again next time
        return [];
      });
    void providersRequest.then((p) => !cancelled && setProviders(p));
    return () => {
      cancelled = true;
    };
  }, []);
  return providers;
}

/** Leave for the provider's sign-in page. Resolves only if it fails (throws ApiError). */
export async function startOAuth(provider: OAuthProvider, intent: OAuthStartRequest['intent'], next?: string): Promise<void> {
  const body: OAuthStartRequest = { intent, next };
  const { url } = await api.post<OAuthStartResponse>(`/api/auth/oauth/${provider}/start`, body);
  window.location.assign(url);
  // Keep the button busy while the browser navigates away.
  await new Promise(() => undefined);
}

export interface OAuthResult {
  outcome: OAuthOutcome;
  provider: OAuthProvider | null;
}

const OUTCOMES: readonly OAuthOutcome[] = ['connected', 'cancelled', 'expired', 'failed', 'in-use'];

/**
 * The `?oauth=` result the server put on this page, read once; the
 * parameters are then taken out of the address so a reload doesn't repeat it.
 */
export function useOAuthResult(): OAuthResult | null {
  const [params, setParams] = useSearchParams();
  const raw = params.get('oauth');
  const providerParam = params.get('provider');
  const [result] = useState<OAuthResult | null>(() =>
    raw && (OUTCOMES as readonly string[]).includes(raw)
      ? { outcome: raw as OAuthOutcome, provider: isProvider(providerParam) ? providerParam : null }
      : null,
  );
  useEffect(() => {
    if (!params.has('oauth') && !params.has('provider')) return;
    const rest = new URLSearchParams(params);
    rest.delete('oauth');
    rest.delete('provider');
    setParams(rest, { replace: true });
  }, [params, setParams]);
  return result;
}

/** What to tell the person. */
export function oauthResultMessage({ outcome, provider }: OAuthResult): { kind: 'error' | 'info' | 'success'; text: string } {
  const name = provider ? PROVIDER_LABEL[provider] : 'the provider';
  switch (outcome) {
    case 'connected':
      return { kind: 'success', text: `You can now sign in with ${name}.` };
    case 'cancelled':
      return { kind: 'info', text: `Signing in with ${name} was cancelled.` };
    case 'expired':
      return { kind: 'error', text: `That sign-in with ${name} took too long or was started in another tab. Please try again.` };
    case 'in-use':
      return { kind: 'error', text: `That ${name} account already signs in to another Go in Row account.` };
    case 'failed':
    default:
      return { kind: 'error', text: `Signing in with ${name} didn’t work. Please try again.` };
  }
}
