/**
 * Sign up (/signup). Registering upgrades the current guest in place, so the
 * games played as a guest stay with the new account. Validates as you type
 * (after a field was first left) and checks whether the username is free.
 */
import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PASSWORD_MIN_LENGTH, type PublicUser } from '@gir/shared';
import { useToast } from '../components/ui/Toast';
import { api, ApiError, errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { useDebouncedValue, useDocumentTitle } from '../features/account/hooks';
import { PasswordInput } from '../features/account/PasswordInput';
import { SignedInNotice } from '../features/account/SignedInNotice';
import { confirmPasswordError, newPasswordError, safeNextPath, usernameError, USERNAME_MAX_LENGTH } from '../features/account/validation';
import styles from '../features/account/Auth.module.css';

type Field = 'username' | 'password' | 'confirm';
type Availability = 'unknown' | 'checking' | 'available' | 'taken';

export default function Signup() {
  useDocumentTitle('Sign up');
  const { me, register } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState<Record<Field, boolean>>({ username: false, password: false, confirm: false });
  const [serverFieldError, setServerFieldError] = useState<{ field: Field; value: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const refs = { username: useRef<HTMLInputElement>(null), password: useRef<HTMLInputElement>(null), confirm: useRef<HTMLInputElement>(null) };
  const registering = useRef(false);

  const name = username.trim();
  const availability = useUsernameAvailability(usernameError(name) ? '' : name);

  const takenMessage =
    availability === 'taken'
      ? 'That username is taken.'
      : serverFieldError?.field === 'username' && serverFieldError.value === name
        ? serverFieldError.message
        : null;
  const errors: Record<Field, string | null> = {
    username: usernameError(name) ?? takenMessage,
    password: newPasswordError(password, name),
    confirm: confirmPasswordError(password, confirm),
  };
  // Format problems wait until the field was left once; "taken" shows right away.
  const shown = (f: Field) => (touched[f] ? errors[f] : f === 'username' ? takenMessage : null);

  if (me && !me.isGuest && !registering.current) {
    return <SignedInNotice me={me} next={next} switchLabel="Sign out to create another account" />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setTouched({ username: true, password: true, confirm: true });
    const firstBad = (['username', 'password', 'confirm'] as const).find((f) => errors[f]);
    if (firstBad) {
      refs[firstBad].current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    registering.current = true;
    try {
      await register(name, password);
      toast({
        title: `Welcome to Go in Row, ${name}!`,
        body: 'Rated games, correspondence, friends and challenges are unlocked.',
        kind: 'success',
      });
      navigate(next, { replace: true });
    } catch (err) {
      registering.current = false;
      const message = errorMessage(err);
      if (err instanceof ApiError && (err.status === 409 || /username/i.test(message))) {
        setServerFieldError({ field: 'username', value: name, message });
        refs.username.current?.focus();
      } else if (err instanceof ApiError && err.status === 400 && /password/i.test(message)) {
        setServerFieldError({ field: 'password', value: password, message });
        refs.password.current?.focus();
      } else {
        setError(message);
      }
      setSubmitting(false);
    }
  };

  const passwordServerError = serverFieldError?.field === 'password' && serverFieldError.value === password ? serverFieldError.message : null;
  const loginHref = next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
  /**
   * Check a field once it is left — but not when focus moves to the submit
   * button: the error appearing would shift the button under the pointer and
   * swallow the click. Submitting checks everything anyway.
   */
  const touchOnBlur = (f: Field) => (e: FocusEvent<HTMLInputElement>) => {
    if ((e.relatedTarget as HTMLElement | null)?.getAttribute('type') === 'submit') return;
    if (e.currentTarget.value) setTouched((t) => ({ ...t, [f]: true }));
  };

  return (
    <div className={styles.pageWide}>
      <div className={`box ${styles.signup}`}>
        <div className={styles.signupForm}>
          <h1 className={styles.title}>Create an account</h1>
          <form onSubmit={onSubmit} noValidate>
            {error && (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            )}
            <div className={styles.field}>
              <label htmlFor="signup-username" className="form-label">
                Username
              </label>
              <input
                ref={refs.username}
                id="signup-username"
                name="username"
                className="form-control"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                maxLength={USERNAME_MAX_LENGTH + 10}
                value={username}
                aria-invalid={!!shown('username') || undefined}
                aria-describedby="signup-username-msg"
                onChange={(e) => setUsername(e.target.value)}
                onBlur={touchOnBlur('username')}
              />
              <FieldMessage id="signup-username-msg" error={shown('username')} ok={availability === 'available' ? `${name} is available` : null}>
                {availability === 'checking' ? 'Checking availability…' : '3–20 letters, digits, “_” or “-”.'}
              </FieldMessage>
            </div>

            <div className={styles.field}>
              <label htmlFor="signup-password" className="form-label">
                Password
              </label>
              <PasswordInput
                ref={refs.password}
                id="signup-password"
                name="new-password"
                autoComplete="new-password"
                value={password}
                aria-invalid={!!(shown('password') || passwordServerError) || undefined}
                aria-describedby="signup-password-msg"
                onChange={(e) => setPassword(e.target.value)}
                onBlur={touchOnBlur('password')}
              />
              <FieldMessage id="signup-password-msg" error={shown('password') ?? passwordServerError}>
                At least {PASSWORD_MIN_LENGTH} characters.
              </FieldMessage>
            </div>

            <div className={styles.field}>
              <label htmlFor="signup-confirm" className="form-label">
                Confirm password
              </label>
              <PasswordInput
                ref={refs.confirm}
                id="signup-confirm"
                name="confirm-password"
                autoComplete="new-password"
                value={confirm}
                aria-invalid={!!shown('confirm') || undefined}
                aria-describedby="signup-confirm-msg"
                onChange={(e) => setConfirm(e.target.value)}
                onBlur={touchOnBlur('confirm')}
              />
              <FieldMessage id="signup-confirm-msg" error={shown('confirm')} ok={confirm && confirm === password ? 'Passwords match' : null} />
            </div>

            <p className={styles.note}>
              We don’t ask for an email address, so there is no password reset. Pick a password you’ll remember.
            </p>

            <button type="submit" className={`btn btn-primary btn-lg btn-block ${styles.submit}`} disabled={submitting}>
              {submitting ? 'Creating account…' : 'Create account'}
            </button>
          </form>
          <div className={styles.footer}>
            Already have an account? <Link to={loginHref}>Sign in</Link>
          </div>
        </div>

        <aside className={styles.perks} aria-labelledby="signup-perks">
          <h2 id="signup-perks">Why sign up?</h2>
          <ul className={styles.perkList}>
            <Perk stone="black" title="Keep your games">
              The games you played as a guest move to your new account.
            </Perk>
            <Perk stone="white" title="Rated games">
              Get a rating and climb the leaderboard.
            </Perk>
            <Perk stone="black" title="Correspondence">
              Slow games over days — a move whenever it suits you.
            </Perk>
            <Perk stone="white" title="Friends & challenges">
              See when friends are online and challenge anyone directly.
            </Perk>
            <Perk stone="black" title="Notifications">
              Know when it’s your turn or someone wants a game.
            </Perk>
          </ul>
          <p className={styles.perksFoot}>Free, no email needed. Guests can keep playing casual games.</p>
        </aside>
      </div>
    </div>
  );
}

function Perk(props: { stone: 'black' | 'white'; title: string; children: string }) {
  return (
    <li>
      <span className={`stone-icon ${props.stone}`} aria-hidden="true" />
      <div>
        <strong>{props.title}</strong>
        <span>{props.children}</span>
      </div>
    </li>
  );
}

/**
 * The line under a field: an error, a success note or help text. Always
 * rendered (fixed height) so messages never shift the form under the pointer.
 */
function FieldMessage(props: { id: string; error?: string | null; ok?: string | null; children?: ReactNode }) {
  const { id, error, ok, children } = props;
  const cls = error ? styles.msgError : ok ? styles.msgOk : styles.msgHelp;
  return (
    <div id={id} className={`${styles.fieldMsg} ${cls}`} aria-live="polite">
      {error ?? ok ?? children}
    </div>
  );
}

/**
 * Is `name` free? Asks the player search (exact matches come first) after
 * the user paused typing. '' = nothing to check. Errors leave it 'unknown';
 * the server checks again on submit anyway.
 */
function useUsernameAvailability(name: string): Availability {
  const debounced = useDebouncedValue(name, 400);
  const [result, setResult] = useState<{ name: string; availability: Availability }>({ name: '', availability: 'unknown' });

  useEffect(() => {
    if (!debounced) return;
    let cancelled = false;
    setResult({ name: debounced, availability: 'checking' });
    api
      .get<PublicUser[]>(`/api/users?search=${encodeURIComponent(debounced)}`)
      .then((users) => {
        if (cancelled) return;
        const taken = users.some((u) => u.username.toLowerCase() === debounced.toLowerCase());
        setResult({ name: debounced, availability: taken ? 'taken' : 'available' });
      })
      .catch(() => !cancelled && setResult({ name: debounced, availability: 'unknown' }));
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  if (!name) return 'unknown';
  if (name.toLowerCase() !== result.name.toLowerCase()) return 'unknown';
  return name === debounced || result.availability !== 'checking' ? result.availability : 'unknown';
}
