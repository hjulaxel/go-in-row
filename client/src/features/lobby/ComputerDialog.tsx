/**
 * "Play with the computer" dialog: pick one of the house bots (GET /api/bots),
 * a time control (unlimited by default) and a colour; the game starts at once
 * (POST /api/bots/:username/play).
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { BotInfo, ColorChoice, PlayComputerRequest } from '@gir/shared';
import { Modal } from '../../components/ui/Modal';
import { api, errorMessage } from '../../lib/api';
import { ratingLabel } from '../../lib/format';
import { useSession } from '../../state/session';
import { expectOwnGameStart, openGame } from '../notifications/ownGameStart';
import { ColorButtons, coerceTc, ModePicker, TimeControlPicker } from './GameSetup';
import { loadStored, sanitizeTc, saveStored, storedBool, storedString, toTimeControl, type TcKind, type TcSettings } from './settings';
import styles from './Dialogs.module.css';

const STORAGE_KEY = 'gir:computerGame';
const KINDS: readonly TcKind[] = ['unlimited', 'realtime'];
const COMPUTER_DEFAULT_TC: TcSettings = { kind: 'unlimited', minutes: 10, increment: 5, days: 3 };
const MAX_LEVEL = 8;

interface Stored {
  tc: TcSettings;
  rated: boolean;
  bot: string;
}

/** Bots rarely change: keep the list between dialog openings for an instant first paint. */
let botsCache: BotInfo[] | null = null;

export function ComputerDialog(props: {
  open: boolean;
  onClose: () => void;
  /** Username of the bot to preselect (from /?computer=<name>). */
  initialBot?: string;
}) {
  const { open, onClose, initialBot } = props;
  const { isGuest } = useSession();
  const navigate = useNavigate();
  const [stored] = useState(() =>
    loadStored<Stored>(STORAGE_KEY, (raw) => ({
      tc: sanitizeTc(raw && typeof raw === 'object' ? (raw as { tc?: unknown }).tc : null, COMPUTER_DEFAULT_TC),
      rated: storedBool(raw, 'rated', false),
      bot: storedString(raw, 'bot', ''),
    })),
  );
  const [bots, setBots] = useState<BotInfo[] | null>(botsCache);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>(initialBot ?? stored.bot);
  const [tcRaw, setTc] = useState(stored.tc);
  const [ratedRaw, setRated] = useState(stored.rated);
  const [busy, setBusy] = useState<ColorChoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<BotInfo[]>('/api/bots')
      .then((list) => {
        if (cancelled) return;
        const sorted = [...list].sort((a, b) => a.level - b.level);
        botsCache = sorted;
        setBots(sorted);
        setLoadError(null);
      })
      .catch((err) => {
        if (!cancelled && !botsCache) setLoadError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const tc = coerceTc(tcRaw, KINDS);
  const rated = ratedRaw && !isGuest;
  // Resolve the selection case-insensitively; fall back to the gentlest bot.
  const bot = bots?.find((b) => b.user.username.toLowerCase() === selected.toLowerCase()) ?? bots?.[0] ?? null;

  const submit = async (color: ColorChoice) => {
    if (busy || !bot) return;
    setBusy(color);
    setError(null);
    const req: PlayComputerRequest = { timeControl: toTimeControl(tc), color, rated };
    try {
      expectOwnGameStart();
      const r = await api.post<{ gameId: string }>(`/api/bots/${encodeURIComponent(bot.user.username)}/play`, req);
      saveStored(STORAGE_KEY, { tc, rated: ratedRaw, bot: bot.user.username } satisfies Stored);
      onClose();
      openGame(navigate, r.gameId);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Play with the computer" width={560}>
      <div className={styles.body}>
        {!bots && !loadError && (
          <div className="loading-block">
            <div className="spinner" />
          </div>
        )}
        {loadError && !bots && (
          <div className="alert alert-error" role="alert">
            Could not load the computer players: {loadError}
          </div>
        )}
        {bots && bots.length === 0 && <p className="muted">No computer players are available right now.</p>}
        {bots && bots.length > 0 && (
          <fieldset className={styles.bots}>
            <legend className="form-label">Opponent</legend>
            <div className={styles.botGrid}>
              {bots.map((b) => {
                const checked = bot?.user.id === b.user.id;
                return (
                  <label key={b.user.id} className={`${styles.botCard} ${checked ? styles.botChecked : ''}`} title={b.description}>
                    <input
                      type="radio"
                      name="bot"
                      className="visually-hidden"
                      checked={checked}
                      onChange={() => setSelected(b.user.username)}
                    />
                    <span className={styles.botName}>{b.user.username}</span>
                    <span className={styles.pips} aria-hidden="true">
                      {Array.from({ length: MAX_LEVEL }, (_, i) => (
                        <i key={i} className={i < b.level ? styles.pipOn : undefined} />
                      ))}
                    </span>
                    <span className={styles.botRating}>
                      Level {b.level} · {ratingLabel(b.user)}
                    </span>
                  </label>
                );
              })}
            </div>
            {bot && (
              <p className={styles.botAbout} aria-live="polite">
                <strong>{bot.user.username}</strong> — {bot.description}
                {bot.busy && <span className={styles.botBusy}> Playing another game right now, but happy to play you too.</span>}
              </p>
            )}
          </fieldset>
        )}

        <TimeControlPicker value={tc} onChange={setTc} kinds={KINDS} />
        <ModePicker rated={rated} onChange={setRated} disabledReason={isGuest ? 'Sign up to play rated games' : undefined} />
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <ColorButtons onPick={(c) => void submit(c)} busy={busy} disabled={!bot} />
      </div>
    </Modal>
  );
}
