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
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  OAUTH_PROVIDERS,
  type AuthProvidersResponse,
  type OAuthOutcome,
  type OAuthProvider,
  type OAuthStartRequest,
  type OAuthStartResponse,
  type SignInMethods,
} from '@gir/shared';
import { api } from '../../lib/api';

export const PROVIDER_LABEL: Record<OAuthProvider, string> = { google: 'Google', apple: 'Apple' };

const isProvider = (v: string | null): v is OAuthProvider => !!v && (OAUTH_PROVIDERS as readonly string[]).includes(v);

let optionsRequest: Promise<AuthProvidersResponse> | null = null;

/** What the server offers for signing in and recovering accounts (loaded once per page load); null while loading. */
export function useAuthOptions(): AuthProvidersResponse | null {
  const [options, setOptions] = useState<AuthProvidersResponse | null>(null);
  useEffect(() => {
    let cancelled = false;
    optionsRequest ??= api
      .get<AuthProvidersResponse>('/api/auth/providers')
      .then((r) => ({ providers: r.providers.filter(isProvider), email: r.email === true }))
      .catch(() => {
        optionsRequest = null; // try again next time
        return { providers: [], email: false };
      });
    void optionsRequest.then((o) => !cancelled && setOptions(o));
    return () => {
      cancelled = true;
    };
  }, []);
  return options;
}

/** The providers the server is set up for (loaded once per page load); null while loading. */
export function useAuthProviders(): OAuthProvider[] | null {
  return useAuthOptions()?.providers ?? null;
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

const OUTCOMES: readonly OAuthOutcome[] = ['connected', 'confirmed', 'wrong-account', 'not-connected', 'cancelled', 'expired', 'failed', 'in-use'];

/**
 * The `?oauth=` result the server put on this page, read once; the
 * parameters are then taken out of the address so a reload doesn't repeat it.
 */
export function useOAuthResult(): OAuthResult | null {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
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
    // Keeps the #part (/settings?oauth=…#password).
    navigate({ search: rest.size ? `?${rest}` : '', hash }, { replace: true });
  }, [params, hash, navigate]);
  return result;
}

/** What to tell the person. */
export function oauthResultMessage({ outcome, provider }: OAuthResult): { kind: 'error' | 'info' | 'success'; text: string } {
  const name = provider ? PROVIDER_LABEL[provider] : 'the provider';
  switch (outcome) {
    case 'connected':
      return { kind: 'success', text: `You can now sign in with ${name}.` };
    case 'confirmed':
      return { kind: 'success', text: `Confirmed with ${name}. For the next few minutes you can change how you sign in.` };
    case 'wrong-account':
      return { kind: 'error', text: `That’s not the ${name} account connected to your Go in Row account.` };
    case 'not-connected':
      return {
        kind: 'error',
        text: `That ${name} account isn’t connected to any Go in Row account, so it can’t reset a password. Try another account, or sign in with your password.`,
      };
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

/**
 * Whether this browser proved recently enough that it's the owner to change
 * sign-in methods (SignInMethods.verifiedSecondsLeft, counted from when
 * `methods` arrived, so this device's clock doesn't matter). Turns false by
 * itself when the time is up. Only a guess for the page: the server decides.
 */
export function useRecentlyVerified(methods: Pick<SignInMethods, 'verifiedSecondsLeft'>): boolean {
  const { verifiedSecondsLeft } = methods;
  // A few seconds of margin, so a click right at the end doesn't fail on the server.
  // Keyed on `methods`: each fresh answer from the server restarts the count.
  const deadline = useMemo(() => (verifiedSecondsLeft ? Date.now() + (verifiedSecondsLeft - 5) * 1000 : 0), [methods]);
  const [, expire] = useState(0);
  useEffect(() => {
    const left = deadline - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => expire((n) => n + 1), Math.min(left + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [deadline]);
  return deadline > Date.now();
}
