/**
 * Challenge page (/challenge/:id). The sender waits here (with a shareable
 * link for open challenges); the recipient — or anyone, for open links —
 * accepts or declines. Live via 'user:challenge', with a polling fallback for
 * viewers who are not part of the challenge. Accepted → straight to the game.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatDuration, type Challenge as ChallengeData, type ColorChoice } from '@gir/shared';
import { UserLink } from '../components/ui/UserLink';
import { api, ApiError, errorMessage } from '../lib/api';
import { timeControlLabel } from '../lib/format';
import { serverNow, useOnConnect, useSocketEvent } from '../lib/socket';
import { useSession } from '../state/session';
import { expectOwnGameStart, openGame } from '../features/notifications/ownGameStart';
import styles from '../features/lobby/Challenge.module.css';

const POLL_MS = 10_000;

type Busy = 'accept' | 'decline' | 'cancel' | null;

export default function ChallengePage() {
  const { id = '' } = useParams();
  const { me } = useSession();
  const navigate = useNavigate();
  const [challenge, setChallenge] = useState<ChallengeData | null>(null);
  const [loadError, setLoadError] = useState<{ notFound: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!id) return;
    const mine = ++seq.current;
    try {
      const c = await api.get<ChallengeData>(`/api/challenges/${encodeURIComponent(id)}`);
      if (mine !== seq.current) return;
      setChallenge(c);
      setLoadError(null);
    } catch (err) {
      if (mine !== seq.current) return;
      setLoadError({ notFound: err instanceof ApiError && err.status === 404, message: errorMessage(err) });
    }
  }, [id]);

  useEffect(() => {
    setChallenge(null);
    setLoadError(null);
    setActionError(null);
    void load();
  }, [load]);
  useOnConnect(() => void load(), [load]);

  useSocketEvent('user:challenge', (c) => {
    if (c.id !== id) return;
    seq.current++; // the pushed state is newer than any request in flight
    setChallenge(c);
    setLoadError(null);
  });

  const pending = challenge?.status === 'pending';
  const isSender = !!me && challenge?.from.id === me.id;
  const isRecipient = !!me && !!challenge?.to && challenge.to.id === me.id;
  const isParticipant = isSender || isRecipient;

  // Fallback polling while pending; refresh the expiry countdown too.
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(() => {
      setTick((n) => n + 1);
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => window.clearInterval(t);
  }, [pending, load]);

  // A participant whose challenge was accepted goes straight to the game.
  useEffect(() => {
    if (challenge?.status === 'accepted' && challenge.gameId && isParticipant) openGame(navigate, challenge.gameId, { replace: true });
  }, [challenge, isParticipant, navigate]);

  useEffect(() => {
    const prev = document.title;
    document.title = 'Challenge · Go in Row';
    return () => {
      document.title = prev;
    };
  }, []);

  const act = async (action: Exclude<Busy, null>) => {
    if (busy || !challenge) return;
    setBusy(action);
    setActionError(null);
    try {
      if (action === 'accept') {
        expectOwnGameStart();
        const r = await api.post<{ gameId: string }>(`/api/challenges/${encodeURIComponent(challenge.id)}/accept`);
        openGame(navigate, r.gameId, { replace: true });
        return;
      }
      await api.post(`/api/challenges/${encodeURIComponent(challenge.id)}/${action}`);
      setChallenge((c) => (c ? { ...c, status: action === 'decline' ? 'declined' : 'canceled' } : c));
    } catch (err) {
      setActionError(errorMessage(err));
      void load();
    } finally {
      setBusy(null);
    }
  };

  if (loadError && !challenge) {
    return (
      <div className="page-narrow">
        <div className={`box box-pad ${styles.card}`}>
          <h1>{loadError.notFound ? 'Challenge not found' : 'Could not load the challenge'}</h1>
          <p className="muted">
            {loadError.notFound ? 'The link may be wrong, or the challenge was removed.' : loadError.message}
          </p>
          <div className="row-wrap">
            {!loadError.notFound && (
              <button type="button" className="btn btn-ghost" onClick={() => void load()}>
                Try again
              </button>
            )}
            <Link to="/" className="btn btn-primary">
              Back to the lobby
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!challenge || !me) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }

  const c = challenge;
  const guestBlocked = me.isGuest && (c.rated || c.timeControl.kind === 'correspondence');
  const canAccept = pending && !isSender && (isRecipient || c.to === null);
  const title = pending
    ? isSender
      ? c.to
        ? `Challenge to ${c.to.username}`
        : 'Play with a friend'
      : isRecipient
        ? `${displayName(c.from)} challenges you`
        : c.to
          ? 'Challenge'
          : `${displayName(c.from)} invites you to play`
    : 'Challenge';

  return (
    <div className="page-narrow">
      <div className={`box ${styles.card}`}>
        <div className={styles.head}>
          <h1>{title}</h1>
          <StatusBadge status={c.status} />
        </div>

        <div className={styles.matchup}>
          <PlayerSide label={colorLabel(c.color, 'from')} color={sideColor(c.color, 'from')}>
            <UserLink user={c.from} rating />
            {isSender && <span className={styles.you}>you</span>}
          </PlayerSide>
          <span className={styles.vs} aria-hidden="true">
            vs
          </span>
          <PlayerSide label={colorLabel(c.color, 'to')} color={sideColor(c.color, 'to')}>
            {c.to ? (
              <>
                <UserLink user={c.to} rating />
                {isRecipient && <span className={styles.you}>you</span>}
              </>
            ) : canAccept ? (
              <span className={styles.open}>You</span>
            ) : (
              <span className={styles.open}>Anyone with the link</span>
            )}
          </PlayerSide>
        </div>

        <dl className={styles.facts}>
          <div>
            <dt>Time control</dt>
            <dd>{timeControlLabel(c.timeControl)}</dd>
          </div>
          <div>
            <dt>Mode</dt>
            <dd className={c.rated ? styles.rated : undefined}>{c.rated ? 'Rated' : 'Casual'}</dd>
          </div>
        </dl>

        <div className={styles.body}>
          {actionError && (
            <div className="alert alert-error" role="alert">
              {actionError}
            </div>
          )}

          {pending && isSender && (
            <SenderWaiting challenge={c} busy={busy} onCancel={() => void act('cancel')} />
          )}

          {canAccept && (
            <>
              {guestBlocked ? (
                <div className="alert alert-info">
                  {c.rated ? 'Rated' : 'Correspondence'} games need an account. <Link to="/signup">Sign up</Link> or{' '}
                  <Link to="/login">sign in</Link> to accept this challenge.
                </div>
              ) : (
                <p className={styles.lead}>
                  {c.timeControl.kind === 'correspondence'
                    ? 'This is a correspondence game: you get days for every move and are notified when it is your turn.'
                    : 'The game starts as soon as you accept.'}
                </p>
              )}
              <div className={styles.actions}>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={busy !== null || guestBlocked}
                  aria-busy={busy === 'accept'}
                  onClick={() => void act('accept')}
                >
                  {busy === 'accept' ? 'Starting…' : 'Accept'}
                </button>
                {isRecipient && (
                  <button type="button" className="btn btn-ghost btn-lg" disabled={busy !== null} onClick={() => void act('decline')}>
                    Decline
                  </button>
                )}
              </div>
              <Expiry challenge={c} />
            </>
          )}

          {pending && !isParticipant && !canAccept && (
            <p className={styles.lead}>
              This challenge is for {c.to ? displayName(c.to) : 'someone else'}. <Link to="/">Find a game in the lobby</Link>.
            </p>
          )}

          {c.status === 'accepted' &&
            (isParticipant && c.gameId ? (
              <div className={styles.waiting}>
                <span className="spinner" aria-hidden="true" />
                <span>Starting the game…</span>
              </div>
            ) : (
              <p className={styles.lead}>
                This challenge was accepted.{' '}
                {c.gameId && <Link to={`/game/${c.gameId}`}>Watch the game</Link>}
              </p>
            ))}

          {c.status === 'declined' && (
            <Ended
              text={isSender && c.to ? `${displayName(c.to)} declined your challenge.` : 'This challenge was declined.'}
              retry={isSender && c.to ? `/?challenge=${encodeURIComponent(c.to.username)}` : null}
            />
          )}
          {c.status === 'canceled' && <Ended text="This challenge was canceled." retry={isSender ? '/?friend=1' : null} />}
          {c.status === 'expired' && (
            <Ended
              text="This challenge has expired."
              retry={isSender ? (c.to ? `/?challenge=${encodeURIComponent(c.to.username)}` : '/?friend=1') : null}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function displayName(u: { username: string; isGuest: boolean }): string {
  return u.isGuest ? 'Anonymous' : u.username;
}

/** The color each side gets; null = decided at random. */
function sideColor(choice: ColorChoice, side: 'from' | 'to'): 'black' | 'white' | 'random' {
  if (choice === 'random') return 'random';
  if (side === 'from') return choice;
  return choice === 'black' ? 'white' : 'black';
}

function colorLabel(choice: ColorChoice, side: 'from' | 'to'): string {
  const c = sideColor(choice, side);
  return c === 'random' ? 'Random color' : c === 'black' ? 'Black' : 'White';
}

function PlayerSide(props: { label: string; color: 'black' | 'white' | 'random'; children: ReactNode }) {
  return (
    <div className={styles.side}>
      <span className={`stone-icon ${props.color} ${styles.stone}`} aria-hidden="true" />
      <div className={styles.sideText}>
        <div className={styles.sideName}>{props.children}</div>
        <div className={styles.sideColor}>{props.label}</div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: ChallengeData['status'] }) {
  if (status === 'pending') return null;
  const label = { accepted: 'Accepted', declined: 'Declined', canceled: 'Canceled', expired: 'Expired' }[status];
  return <span className={`${styles.status} ${status === 'accepted' ? styles.statusGood : ''}`}>{label}</span>;
}

/** The sender's view while waiting: share link (open challenge) or "waiting for <name>". */
function SenderWaiting(props: { challenge: ChallengeData; busy: Busy; onCancel: () => void }) {
  const { challenge: c, busy, onCancel } = props;
  return (
    <>
      {!c.to && <ShareLink id={c.id} />}
      <div className={styles.waiting} role="status">
        <span className="spinner" aria-hidden="true" />
        <span>{c.to ? `Waiting for ${displayName(c.to)}…` : 'Waiting for your friend…'}</span>
      </div>
      <p className={styles.note}>
        {c.to
          ? c.timeControl.kind === 'correspondence'
            ? `${displayName(c.to)} has been notified. You will be notified too when they answer — no need to wait here.`
            : `${displayName(c.to)} has been notified. The game opens here as soon as they accept.`
          : 'The first person to open the link plays you. The game opens here as soon as they accept.'}
      </p>
      <div className={styles.actions}>
        <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={onCancel}>
          {busy === 'cancel' ? 'Canceling…' : 'Cancel challenge'}
        </button>
      </div>
      <Expiry challenge={c} />
    </>
  );
}

function ShareLink({ id }: { id: string }) {
  const url = `${window.location.origin}/challenge/${id}`;
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      // Older browsers / insecure origins: select the text and fall back to execCommand.
      input.current?.select();
      ok = document.execCommand?.('copy') ?? false;
    }
    if (ok) {
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } else {
      input.current?.select();
    }
  };

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return (
    <div className={styles.share}>
      <label className="form-label" htmlFor="challenge-link">
        Send this link to your friend
      </label>
      <div className={styles.shareRow}>
        <input
          ref={input}
          id="challenge-link"
          className={`form-control ${styles.shareInput}`}
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" className="btn btn-accent" onClick={() => void copy()} aria-live="polite">
          {copied ? 'Copied!' : 'Copy'}
        </button>
        {canShare && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void navigator.share({ title: 'Play Go in Row with me', url }).catch(() => undefined)}
          >
            Share
          </button>
        )}
      </div>
    </div>
  );
}

function Expiry({ challenge }: { challenge: ChallengeData }) {
  if (!challenge.expiresAt) return null;
  const left = Date.parse(challenge.expiresAt) - serverNow();
  if (!Number.isFinite(left) || left <= 0) return null;
  return <p className={styles.expiry}>Expires in {formatDuration(left)}.</p>;
}

function Ended(props: { text: string; retry: string | null }) {
  return (
    <>
      <p className={styles.lead}>{props.text}</p>
      <div className={styles.actions}>
        {props.retry && (
          <Link to={props.retry} className="btn btn-primary">
            New challenge
          </Link>
        )}
        <Link to="/" className="btn btn-ghost">
          Back to the lobby
        </Link>
      </div>
    </>
  );
}
