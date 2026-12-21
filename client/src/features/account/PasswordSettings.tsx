/**
 * Settings → Account → password. Three cases:
 *  - confirmed with Google or Apple in the last few minutes ("Forgot
 *    password?" on the sign-in page, or "Continue with …" here): set a new
 *    password without the current one (a forgotten one, or a first one);
 *  - has a password: change it (current one needed), with "Forgot it?"
 *    leading to a confirmation with a connected provider;
 *  - no password yet (account made with Google/Apple): confirm with the
 *    provider to add one.
 * Providers connected less than a day ago can't confirm yet (newProvider.ts).
 */
import { useState } from 'react';
import type { OAuthProvider, SignInMethods } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/api';
import { ChangePasswordForm } from './ChangePasswordForm';
import { notYetConfirmingNote } from './newProvider';
import { ProviderButton } from './OAuthButtons';
import { PROVIDER_LABEL, startOAuth, useAuthOptions, useRecentlyVerified } from './oauth';
import oauthStyles from './OAuth.module.css';
import styles from './Settings.module.css';

export function PasswordSettings({ username, methods, onChanged }: { username: string; methods: SignInMethods; onChanged(): void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<OAuthProvider | null>(null);
  const verified = useRecentlyVerified(methods);
  const viaProvider = verified && methods.verifiedWith !== null && methods.verifiedWith !== 'password' ? methods.verifiedWith : null;
  const confirming = methods.identities.filter((i) => i.canConfirm);
  const waitNote = notYetConfirmingNote(methods);
  const emailOn = !!useAuthOptions()?.email;

  const confirmWith = async (provider: OAuthProvider) => {
    setBusy(provider);
    try {
      await startOAuth(provider, 'confirm', '/settings#password');
    } catch (err) {
      toast({ title: `Couldn’t open ${PROVIDER_LABEL[provider]}`, body: errorMessage(err), kind: 'error' });
      setBusy(null);
    }
  };
  const providerButtons = confirming.length > 0 && (
    <div className={oauthStyles.inlineButtons}>
      {confirming.map(({ provider }) => (
        <ProviderButton key={provider} provider={provider} small busy={busy === provider} disabled={busy !== null} onClick={() => void confirmWith(provider)}>
          {busy === provider ? `Opening ${PROVIDER_LABEL[provider]}…` : `Continue with ${PROVIDER_LABEL[provider]}`}
        </ProviderButton>
      ))}
    </div>
  );
  const wait = waitNote && <p className={`${oauthStyles.passwordNote} ${oauthStyles.forgotNote}`}>{waitNote}</p>;

  if (viaProvider) {
    return (
      <>
        <h3 className={styles.subTitle}>{methods.hasPassword ? 'Set a new password' : 'Add a password'}</h3>
        <p className={oauthStyles.passwordNote}>
          You confirmed it’s you with {PROVIDER_LABEL[viaProvider]} a moment ago, so{' '}
          {methods.hasPassword ? 'your current password isn’t needed' : 'you can add one now'}. Saving signs out your other devices.
        </p>
        <ChangePasswordForm username={username} withoutCurrent onDone={onChanged} />
      </>
    );
  }

  if (methods.hasPassword) {
    return (
      <>
        <h3 className={styles.subTitle}>Change password</h3>
        <ChangePasswordForm username={username} />
        <p className={`${oauthStyles.passwordNote} ${oauthStyles.forgotNote}`}>
          {confirming.length > 0
            ? 'Forgot your password? Continue with a connected account, then choose a new one here.'
            : methods.email.canReset
              ? 'Forgot your password? Sign out and choose “Forgot password?”: we’ll send a link to your recovery e-mail.'
              : methods.identities.length > 0
                ? 'Forgot your password? A connected Google or Apple account can reset it.'
                : emailOn
                  ? 'A forgotten password can be reset with a recovery e-mail or a connected Google or Apple account (above).'
                  : 'Forgot passwords can’t be reset without an e-mail address. Connect Google or Apple above, and you can reset it with them.'}
        </p>
        {providerButtons}
        {wait}
      </>
    );
  }

  return (
    <>
      <h3 className={styles.subTitle}>Add a password</h3>
      <p className={oauthStyles.passwordNote}>
        You sign in with {methods.identities.map((i) => PROVIDER_LABEL[i.provider]).join(' or ')}. To add a password as well, confirm it’s you
        first.
      </p>
      {providerButtons}
      {wait}
    </>
  );
}
