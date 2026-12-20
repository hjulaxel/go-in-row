/**
 * Settings → Account → "Sign-in methods": the password and the Google /
 * Apple accounts that sign in to this account. Connect sends the browser to
 * the provider (it comes back to /settings?oauth=…); Disconnect asks first,
 * and the last way to sign in can't be removed (the server refuses too).
 */
import { useState } from 'react';
import { OAUTH_PROVIDERS, type OAuthProvider, type SignInMethods } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/api';
import { ConfirmModal } from './ConfirmModal';
import { ProviderButton } from './OAuthButtons';
import { PROVIDER_LABEL, startOAuth, useAuthProviders } from './oauth';
import { ProviderLogo } from './ProviderLogo';
import styles from './OAuth.module.css';

const since = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export function SignInMethodsSettings({ methods, onChange }: { methods: SignInMethods; onChange(methods: SignInMethods): void }) {
  const configured = useAuthProviders();
  const toast = useToast();
  const [connecting, setConnecting] = useState<OAuthProvider | null>(null);
  const [confirm, setConfirm] = useState<OAuthProvider | null>(null);
  const [removing, setRemoving] = useState(false);

  const linked = new Map(methods.identities.map((i) => [i.provider, i]));
  // Providers on offer, plus any still linked from before.
  const shown = OAUTH_PROVIDERS.filter((p) => configured?.includes(p) || linked.has(p));
  const ways = methods.identities.length + (methods.hasPassword ? 1 : 0);

  const connect = async (provider: OAuthProvider) => {
    setConnecting(provider);
    try {
      await startOAuth(provider, 'link', '/settings');
    } catch (err) {
      toast({ title: `Couldn’t connect ${PROVIDER_LABEL[provider]}`, body: errorMessage(err), kind: 'error' });
      setConnecting(null);
    }
  };

  const disconnect = async (provider: OAuthProvider) => {
    setRemoving(true);
    try {
      onChange(await api.del<SignInMethods>(`/api/auth/identities/${provider}`));
      toast({ title: `${PROVIDER_LABEL[provider]} disconnected`, kind: 'success' });
      setConfirm(null);
    } catch (err) {
      toast({ title: `Couldn’t disconnect ${PROVIDER_LABEL[provider]}`, body: errorMessage(err), kind: 'error' });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <ul className={styles.methods}>
        <li className={styles.method}>
          <span className={styles.methodIcon} aria-hidden="true">
            <KeyIcon />
          </span>
          <span className={styles.methodText}>
            <span className={styles.methodName}>Password</span>
            <span className={`${styles.methodState} ${methods.hasPassword ? styles.methodOn : ''}`}>
              {methods.hasPassword ? 'Set' : 'None: you sign in with ' + methods.identities.map((i) => PROVIDER_LABEL[i.provider]).join(' or ')}
            </span>
          </span>
        </li>
        {shown.map((p) => {
          const identity = linked.get(p);
          const onlyWay = !!identity && ways <= 1;
          return (
            <li key={p} className={styles.method}>
              <span className={styles.methodIcon} aria-hidden="true">
                <ProviderLogo provider={p} size={16} />
              </span>
              <span className={styles.methodText}>
                <span className={styles.methodName}>{PROVIDER_LABEL[p]}</span>
                <span className={`${styles.methodState} ${identity ? styles.methodOn : ''}`}>
                  {identity ? `Connected on ${since(identity.linkedAt)}` : 'Not connected'}
                </span>
              </span>
              {identity ? (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={onlyWay}
                  title={onlyWay ? `${PROVIDER_LABEL[p]} is the only way to sign in to your account` : undefined}
                  aria-label={`Disconnect ${PROVIDER_LABEL[p]}`}
                  onClick={() => setConfirm(p)}
                >
                  Disconnect
                </button>
              ) : configured?.includes(p) ? (
                <ProviderButton
                  provider={p}
                  small
                  label={`Connect ${PROVIDER_LABEL[p]}`}
                  busy={connecting === p}
                  disabled={connecting !== null}
                  onClick={() => void connect(p)}
                >
                  {connecting === p ? 'Opening…' : 'Connect'}
                </ProviderButton>
              ) : null}
            </li>
          );
        })}
      </ul>
      {configured !== null && shown.length === 0 && <p className="small muted">Signing in with Google or Apple isn’t available on this server.</p>}
      <ConfirmModal
        open={confirm !== null}
        title={confirm ? `Disconnect ${PROVIDER_LABEL[confirm]}?` : ''}
        confirmLabel="Disconnect"
        danger
        busy={removing}
        onConfirm={() => confirm && void disconnect(confirm)}
        onClose={() => setConfirm(null)}
      >
        {confirm && <p>You won’t be able to sign in with {PROVIDER_LABEL[confirm]} any more. You can connect it again later.</p>}
      </ConfirmModal>
    </>
  );
}

function KeyIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <circle cx="7.5" cy="15.5" r="4.5" />
      <path d="M10.7 12.3 21 2M16 7l3 3M14 9l2 2" />
    </svg>
  );
}
