/**
 * "Play with a friend" dialog: creates a direct challenge (to a username) or
 * an open challenge link (POST /api/challenges), then opens the challenge
 * page, which shows the shareable link and waits for the opponent.
 * Direct challenges, rated games and correspondence need an account.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { USERNAME_RE, type Challenge, type ColorChoice, type CreateChallengeRequest, type PublicUser } from '@gir/shared';
import { Modal } from '../../components/ui/Modal';
import { api, errorMessage } from '../../lib/api';
import { useSession } from '../../state/session';
import { ColorButtons, coerceTc, ModePicker, TimeControlPicker } from './GameSetup';
import { PlayerSearch } from './PlayerSearch';
import { loadStored, sanitizeTc, saveStored, storedBool, toTimeControl, type TcKind, type TcSettings } from './settings';
import styles from './Dialogs.module.css';

const STORAGE_KEY = 'gir:friendGame';
const KINDS: readonly TcKind[] = ['realtime', 'correspondence', 'unlimited'];
const FRIEND_DEFAULT_TC: TcSettings = { kind: 'realtime', minutes: 10, increment: 5, days: 3 };

interface Stored {
  tc: TcSettings;
  rated: boolean;
}

export function FriendGameDialog(props: {
  open: boolean;
  onClose: () => void;
  /** Prefill the opponent (from /?challenge=<username>). */
  initialUsername?: string;
  /** The chosen opponent is a computer player: switch to the computer dialog. */
  onPlayBot: (username: string) => void;
}) {
  const { open, onClose, initialUsername, onPlayBot } = props;
  const { me, isGuest } = useSession();
  const navigate = useNavigate();
  const [stored] = useState(() =>
    loadStored<Stored>(STORAGE_KEY, (raw) => ({
      tc: sanitizeTc(raw && typeof raw === 'object' ? (raw as { tc?: unknown }).tc : null, FRIEND_DEFAULT_TC),
      rated: storedBool(raw, 'rated', false),
    })),
  );
  const [tcRaw, setTc] = useState(stored.tc);
  const [ratedRaw, setRated] = useState(stored.rated);
  const [opponent, setOpponent] = useState(initialUsername ?? '');
  const [opponentUser, setOpponentUser] = useState<PublicUser | null>(null);
  const [busy, setBusy] = useState<ColorChoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  const disabledKinds = isGuest ? { correspondence: 'Sign up to play correspondence games' } : {};
  const tc = coerceTc(tcRaw, KINDS, disabledKinds);
  const rated = ratedRaw && !isGuest;
  const target = isGuest ? '' : opponent.trim();
  const targetIsSelf = !!me && target.toLowerCase() === me.username.toLowerCase();
  const targetIsBot = opponentUser?.isBot === true && opponentUser.username.toLowerCase() === target.toLowerCase();

  const submit = async (color: ColorChoice) => {
    if (busy) return;
    if (target && !USERNAME_RE.test(target)) {
      setError('That is not a valid username.');
      return;
    }
    if (targetIsSelf) {
      setError('You cannot challenge yourself — leave the name empty to get a link to share.');
      return;
    }
    setBusy(color);
    setError(null);
    const req: CreateChallengeRequest = { timeControl: toTimeControl(tc), rated, color, ...(target ? { to: target } : {}) };
    try {
      const challenge = await api.post<Challenge>('/api/challenges', req);
      saveStored(STORAGE_KEY, { tc, rated: ratedRaw } satisfies Stored);
      onClose();
      navigate(`/challenge/${challenge.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Play with a friend" width={460}>
      <div className={styles.body}>
        {isGuest ? (
          <p className={styles.lead}>
            You will get a link to send to your friend — the first person to open it plays you.{' '}
            <Link to="/login">Sign in</Link> to challenge {initialUsername ? initialUsername : 'a specific player'} directly.
          </p>
        ) : (
          <div className={styles.field}>
            <PlayerSearch
              label="Opponent (optional)"
              placeholder="Username — or leave empty for a link"
              value={opponent}
              excludeId={me?.id}
              autoFocus={!initialUsername}
              onChange={(text, user) => {
                setOpponent(text);
                setOpponentUser(user);
                setError(null);
              }}
            />
            <p className="form-help">
              {target ? `${target} gets a notification and can accept or decline.` : 'Leave empty to get a link anyone can use to join.'}
            </p>
          </div>
        )}

        {targetIsBot && opponentUser ? (
          <div className="alert alert-info">
            <strong>{opponentUser.username}</strong> is a computer player.{' '}
            <button type="button" className={styles.linkBtn} onClick={() => onPlayBot(opponentUser.username)}>
              Play {opponentUser.username} now
            </button>
          </div>
        ) : (
          <>
            <TimeControlPicker value={tc} onChange={setTc} kinds={KINDS} disabledKinds={disabledKinds} />
            <ModePicker rated={rated} onChange={setRated} disabledReason={isGuest ? 'Sign up to play rated games' : undefined} />
            {error && (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            )}
            <ColorButtons onPick={(c) => void submit(c)} busy={busy} />
          </>
        )}
      </div>
    </Modal>
  );
}
