/**
 * "Create a game" dialog: posts a seek to the lobby (socket 'seek:create').
 * Remembers the last-used settings. Guests may only post casual real-time or
 * unlimited seeks.
 */
import { useState } from 'react';
import type { ColorChoice, CreateSeekRequest, Seek } from '@gir/shared';
import { Modal } from '../../components/ui/Modal';
import { emitAck } from '../../lib/socket';
import { useSession } from '../../state/session';
import { addOptimisticSeek, offlineError } from './lobbyStore';
import { ColorButtons, coerceTc, ModePicker, TimeControlPicker } from './GameSetup';
import { DEFAULT_TC, loadStored, sanitizeTc, saveStored, storedBool, toTimeControl, type TcKind, type TcSettings } from './settings';
import styles from './Dialogs.module.css';

const STORAGE_KEY = 'gir:createGame';
const KINDS: readonly TcKind[] = ['realtime', 'correspondence', 'unlimited'];

interface Stored {
  tc: TcSettings;
  rated: boolean;
  allowBots: boolean;
}

function load(): Stored {
  return loadStored<Stored>(STORAGE_KEY, (raw) => ({
    tc: sanitizeTc(raw && typeof raw === 'object' ? (raw as { tc?: unknown }).tc : null, DEFAULT_TC),
    rated: storedBool(raw, 'rated', true),
    allowBots: storedBool(raw, 'allowBots', true),
  }));
}

export function CreateGameDialog(props: { open: boolean; onClose: () => void; onCreated: (seek: Seek) => void }) {
  const { open, onClose, onCreated } = props;
  const { me, isGuest } = useSession();
  const [stored] = useState(load);
  const [tcRaw, setTc] = useState(stored.tc);
  const [ratedRaw, setRated] = useState(stored.rated);
  const [allowBots, setAllowBots] = useState(stored.allowBots);
  const [busy, setBusy] = useState<ColorChoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  const disabledKinds = isGuest ? { correspondence: 'Sign up to play correspondence games' } : {};
  const tc = coerceTc(tcRaw, KINDS, disabledKinds);
  const rated = ratedRaw && !isGuest;

  const submit = async (color: ColorChoice) => {
    if (busy || !me) return;
    const offline = offlineError();
    if (offline) {
      setError(offline);
      return;
    }
    setBusy(color);
    setError(null);
    const req: CreateSeekRequest = { timeControl: toTimeControl(tc), rated, color, allowBots };
    const r = await emitAck('seek:create', req);
    setBusy(null);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    saveStored(STORAGE_KEY, { tc, rated: ratedRaw, allowBots } satisfies Stored);
    const seek: Seek = {
      id: r.seekId,
      user: { id: me.id, username: me.username, rating: me.rating, provisional: me.provisional, isBot: me.isBot, isGuest: me.isGuest, isFounder: me.isFounder, avatarUrl: me.avatarUrl },
      timeControl: req.timeControl,
      rated,
      color,
      createdAt: new Date().toISOString(),
    };
    addOptimisticSeek(seek, allowBots);
    onCreated(seek);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="Create a game" width={460}>
      <div className={styles.body}>
        <TimeControlPicker value={tc} onChange={setTc} kinds={KINDS} disabledKinds={disabledKinds} />
        <ModePicker rated={rated} onChange={setRated} disabledReason={isGuest ? 'Sign up to play rated games' : undefined} />
        <label className={styles.check}>
          <input type="checkbox" checked={allowBots} onChange={(e) => setAllowBots(e.target.checked)} />
          <span>
            Let a computer accept if no one joins within a minute
            <small>A house bot of similar strength takes the game (shown with a BOT tag).</small>
          </span>
        </label>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <ColorButtons onPick={(c) => void submit(c)} busy={busy} disabled={!me} />
      </div>
    </Modal>
  );
}
