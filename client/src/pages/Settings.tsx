/**
 * Settings (/settings): board & sounds, gameplay, notifications and account.
 * Preferences save as soon as they change (guests too); a floating pill
 * reports "Saved" or the error.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { ConfirmMoves, Me, SignInMethods, SignOutOthersResponse, UserProfile } from '@gir/shared';
import { useToast } from '../components/ui/Toast';
import { api, ApiError, errorMessage } from '../lib/api';
import { playSound } from '../lib/sound';
import { useSession } from '../state/session';
import { AvatarEditor } from '../features/account/AvatarEditor';
import { BioEditor } from '../features/account/BioEditor';
import { GuestPrompt } from '../features/account/GuestPrompt';
import { useApiResource, useDocumentTitle } from '../features/account/hooks';
import { NotificationSettings } from '../features/account/NotificationSettings';
import { ConfirmIdentityModal } from '../features/account/ConfirmIdentityModal';
import { oauthResultMessage, useOAuthResult, useRecentlyVerified } from '../features/account/oauth';
import { PasswordSettings } from '../features/account/PasswordSettings';
import { RecoveryEmailSettings } from '../features/account/RecoveryEmailSettings';
import { SignInMethodsSettings } from '../features/account/SignInMethodsSettings';
import { BoardPreview, SaveIndicator, SettingRow, Switch, ThemePicker } from '../features/account/SettingsControls';
import { usePreferenceSaver } from '../features/account/usePreferenceSaver';
import styles from '../features/account/Settings.module.css';

const CONFIRM_OPTIONS: { value: ConfirmMoves; label: string; help: string }[] = [
  { value: 'never', label: 'Never', help: 'Moves are sent as soon as you click.' },
  { value: 'correspondence', label: 'Correspondence', help: 'Confirm moves in correspondence games, where there’s no hurry.' },
  { value: 'always', label: 'Always', help: 'Every move needs a second click — no more misclicks.' },
];

export default function Settings() {
  useDocumentTitle('Settings');
  const { me } = useSession();
  const { prefs, save, status } = usePreferenceSaver();

  if (!me) {
    return (
      <div className="page-narrow">
        <div className="loading-block">
          <div className="spinner" role="status" aria-label="Loading settings" />
        </div>
      </div>
    );
  }

  const confirmHelp = CONFIRM_OPTIONS.find((o) => o.value === prefs.confirmMoves)?.help;

  return (
    <div className={`page-narrow ${styles.page}`}>
      <header className={styles.pageHead}>
        <h1>Settings</h1>
        <p className="muted">Changes are saved straight away{me.isGuest ? ' for this browser' : ' to your account'}.</p>
      </header>

      <section className={`box ${styles.section}`} aria-labelledby="settings-board">
        <h2 id="settings-board" className={styles.sectionTitle}>
          Board &amp; sounds
        </h2>
        <div className={styles.boardGrid}>
          <div className={styles.rows}>
            <SettingRow id="pref-theme" label="Board" control="group" wide>
              <ThemePicker labelledBy="pref-theme-label" value={prefs.boardTheme} onChange={(boardTheme) => save({ boardTheme })} />
            </SettingRow>
            <SettingRow id="pref-coordinates" label="Coordinates" help="Letters and numbers around the board (A–N, 1–13). The Paper, Legacy 2023 and Legacy 2026 boards never have them.">
              <Switch
                id="pref-coordinates"
                checked={prefs.coordinates}
                describedBy="pref-coordinates-help"
                onChange={(coordinates) => save({ coordinates })}
              />
            </SettingRow>
            <SettingRow id="pref-last-move" label="Highlight last move" help="A ring on the stone that was played last.">
              <Switch
                id="pref-last-move"
                checked={prefs.highlightLastMove}
                describedBy="pref-last-move-help"
                onChange={(highlightLastMove) => save({ highlightLastMove })}
              />
            </SettingRow>
            <SettingRow id="pref-sound" label="Sound" help="Stone clicks, captures, game start and end, notifications.">
              <div className="row">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={!prefs.sound}
                  title={prefs.sound ? 'Play a test sound' : 'Turn sound on to test it'}
                  onClick={() => {
                    playSound('move');
                    window.setTimeout(() => playSound('notify'), 450);
                  }}
                >
                  Test
                </button>
                <Switch id="pref-sound" checked={prefs.sound} describedBy="pref-sound-help" onChange={(sound) => save({ sound })} />
              </div>
            </SettingRow>
          </div>
          <BoardPreview prefs={prefs} />
        </div>
      </section>

      <section className={`box ${styles.section}`} aria-labelledby="settings-gameplay">
        <h2 id="settings-gameplay" className={styles.sectionTitle}>
          Gameplay
        </h2>
        <div className={styles.rows}>
          <SettingRow id="pref-confirm" label="Confirm moves" control="group" help={confirmHelp} wide>
            <div className="segmented" role="group" aria-labelledby="pref-confirm-label" aria-describedby="pref-confirm-help">
              {CONFIRM_OPTIONS.map((o) => (
                <button key={o.value} type="button" aria-pressed={prefs.confirmMoves === o.value} onClick={() => save({ confirmMoves: o.value })}>
                  {o.label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            id="pref-premoves"
            label="Premoves"
            help="In real-time games, pick your next move while your opponent is thinking. It’s played as soon as they move, if it’s still legal."
          >
            <Switch id="pref-premoves" checked={prefs.premoves} describedBy="pref-premoves-help" onChange={(premoves) => save({ premoves })} />
          </SettingRow>
          <SettingRow
            id="pref-chat"
            label="Chat in games"
            help="Show the chat with your opponent. When it’s off, their messages are hidden and you can’t send any. You can also switch it in the chat box during a game."
          >
            <Switch id="pref-chat" checked={prefs.chat} describedBy="pref-chat-help" onChange={(chat) => save({ chat })} />
          </SettingRow>
        </div>
      </section>

      <section className={`box ${styles.section}`} aria-labelledby="settings-notifications">
        <h2 id="settings-notifications" className={styles.sectionTitle}>
          Notifications
        </h2>
        <div className={styles.rows}>
          <NotificationSettings enabled={prefs.browserNotifications} onChange={(browserNotifications) => save({ browserNotifications })} />
        </div>
      </section>

      <section className={`box ${styles.section}`} aria-labelledby="settings-account">
        <h2 id="settings-account" className={styles.sectionTitle}>
          Account
        </h2>
        {me.isGuest ? (
          <GuestPrompt title="You’re playing as a guest" compact>
            <p>
              Sign up to keep your games, get a rating and play rated and correspondence games with friends. Your guest games and these settings
              come with you.
            </p>
          </GuestPrompt>
        ) : (
          <AccountSettings me={me} />
        )}
      </section>

      <SaveIndicator status={status} />
    </div>
  );
}

function AccountSettings({ me }: { me: Me }) {
  const { logout } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const profile = useApiResource<UserProfile>(`/api/users/${encodeURIComponent(me.username)}`);
  const methods = useApiResource<SignInMethods>('/api/auth/identities');
  const [signingOut, setSigningOut] = useState(false);
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  /** "Sign out other devices" waits for "Confirm it's you" (a copied cookie could otherwise keep signing the owner out). */
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const verified = useRecentlyVerified(methods.data ?? NOT_VERIFIED);

  const { hash } = useLocation();

  // /settings#profile-picture (from the profile page) scrolls to the picture.
  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start' });
  }, [hash]);

  // Back from connecting or confirming with Google or Apple (/settings?oauth=…).
  // Good news only when the account says so too: anyone can link to /settings?oauth=connected.
  const oauthResult = useOAuthResult();
  const shownResult = useRef(false);
  useEffect(() => {
    if (!oauthResult || shownResult.current || !methods.data) return;
    shownResult.current = true;
    const { outcome, provider } = oauthResult;
    if (outcome === 'connected' && !methods.data.identities.some((i) => i.provider === provider)) return;
    if (outcome === 'confirmed' && methods.data.verifiedWith !== provider) return;
    const { kind, text } = oauthResultMessage(oauthResult);
    const confirming = outcome === 'confirmed' || outcome === 'wrong-account';
    const title = kind === 'success' ? (confirming ? 'Confirmed' : 'Connected') : confirming ? 'Not confirmed' : 'Not connected';
    toast({ title, body: text, kind });
  }, [oauthResult, methods.data, toast]);

  const signOutOthers = async () => {
    setSigningOutOthers(true);
    try {
      const { signedOut } = await api.post<SignOutOthersResponse>('/api/auth/sign-out-others');
      toast({
        title: signedOut ? `Signed out ${signedOut === 1 ? '1 other device' : `${signedOut} other devices`}` : 'No other devices were signed in',
        kind: 'success',
      });
    } catch (err) {
      // The server's clock decides: the confirmation ran out first.
      if (err instanceof ApiError && err.status === 403 && methods.data) return setConfirmSignOut(true);
      toast({ title: 'Couldn’t sign out other devices', body: errorMessage(err), kind: 'error' });
    } finally {
      setSigningOutOthers(false);
    }
  };

  // /settings#password (after "Forgot password?"): show that part once it's there.
  const scrolled = useRef(false);
  useEffect(() => {
    if (hash !== '#password' || !methods.data || scrolled.current) return;
    scrolled.current = true;
    document.getElementById('password')?.scrollIntoView({ block: 'start' });
  }, [hash, methods.data]);

  return (
    <div className={styles.account}>
      <div className={styles.accountLine}>
        Signed in as <Link to={`/@/${encodeURIComponent(me.username)}`}>{me.username}</Link>
        <span className="muted"> · member since {new Date(me.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
      </div>

      <div className={styles.subsection}>
        <h3 className={styles.subTitle}>Profile</h3>
        <AvatarEditor me={me} />
        {profile.data ? (
          <BioEditor initial={profile.data.bio} onSaved={(p) => profile.setData(p)} />
        ) : profile.loading ? (
          <div className="spinner" role="status" aria-label="Loading profile" />
        ) : (
          <div className="form-error">
            Couldn’t load your profile: {errorMessage(profile.error)}{' '}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void profile.reload()}>
              Try again
            </button>
          </div>
        )}
      </div>

      <div className={styles.subsection}>
        <h3 className={styles.subTitle}>Sign-in methods</h3>
        {methods.data ? (
          <SignInMethodsSettings username={me.username} methods={methods.data} onChange={(m) => methods.setData(m)} />
        ) : methods.loading ? (
          <div className="spinner" role="status" aria-label="Loading sign-in methods" />
        ) : (
          <div className="form-error">
            Couldn’t load your sign-in methods: {errorMessage(methods.error)}{' '}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void methods.reload()}>
              Try again
            </button>
          </div>
        )}
      </div>

      {methods.data && <RecoveryEmailSettings username={me.username} methods={methods.data} onChange={(m) => methods.setData(m)} />}

      {methods.data && (
        <div className={styles.subsection} id="password">
          <PasswordSettings username={me.username} methods={methods.data} onChanged={() => void methods.reload({ silent: true })} />
        </div>
      )}

      <div className={`${styles.subsection} ${styles.signOutRow}`}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={signingOutOthers}
          title="Ends every other browser’s sign-in to your account. This one stays signed in."
          onClick={() => (verified || !methods.data ? void signOutOthers() : setConfirmSignOut(true))}
        >
          {signingOutOthers ? 'Signing out…' : 'Sign out other devices'}
        </button>
        <button
          type="button"
          className="btn btn-danger btn-sm"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true);
            try {
              await logout();
              navigate('/');
            } catch (err) {
              toast({ title: 'Couldn’t sign out', body: errorMessage(err), kind: 'error' });
              setSigningOut(false);
            }
          }}
        >
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
      {methods.data && (
        <ConfirmIdentityModal
          open={confirmSignOut}
          methods={methods.data}
          username={me.username}
          onConfirmed={(confirmed) => {
            methods.setData(confirmed);
            setConfirmSignOut(false);
            void signOutOthers();
          }}
          onClose={() => setConfirmSignOut(false)}
        />
      )}
    </div>
  );
}

const NOT_VERIFIED: Pick<SignInMethods, 'verifiedSecondsLeft'> = { verifiedSecondsLeft: null };
