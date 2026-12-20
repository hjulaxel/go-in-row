/**
 * Saves preference changes immediately, one request at a time.
 *
 * Changes made while a save is in flight are merged and sent once it
 * finishes, so quick successive toggles can't land out of order. Until the
 * server confirms, the pending values are overlaid on the session's
 * preferences, so the UI always shows what the user picked. A failed save
 * resyncs from the server and reports the error.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_PREFERENCES, type Preferences, type PreferencesPatch } from '@gir/shared';
import { errorMessage } from '../../lib/api';
import { setSoundEnabled } from '../../lib/sound';
import { useSession } from '../../state/session';

export type SaveStatus = { state: 'idle' } | { state: 'saving' } | { state: 'saved' } | { state: 'error'; message: string };

export function usePreferenceSaver(): { prefs: Preferences; save: (patch: PreferencesPatch) => void; status: SaveStatus } {
  const { me, updatePreferences, refresh } = useSession();
  const [overlay, setOverlay] = useState<PreferencesPatch>({});
  const [status, setStatus] = useState<SaveStatus>({ state: 'idle' });

  const queued = useRef<PreferencesPatch | null>(null);
  const inFlight = useRef(false);
  const savedTimer = useRef<number | null>(null);
  const update = useRef(updatePreferences);
  update.current = updatePreferences;
  const resync = useRef(refresh);
  resync.current = refresh;

  useEffect(
    () => () => {
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    },
    [],
  );

  const flush = useCallback(async function run(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setStatus({ state: 'saving' });
    try {
      while (queued.current) {
        const patch = queued.current;
        queued.current = null;
        await update.current(patch);
      }
      setOverlay({});
      setStatus({ state: 'saved' });
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setStatus((s) => (s.state === 'saved' ? { state: 'idle' } : s)), 2200);
    } catch (err) {
      queued.current = null;
      setOverlay({});
      setStatus({ state: 'error', message: errorMessage(err) });
      await resync.current().catch(() => undefined);
    } finally {
      inFlight.current = false;
    }
    // A change made while we were resyncing after an error still needs saving.
    if (queued.current) await run();
  }, []);

  const save = useCallback(
    (patch: PreferencesPatch) => {
      queued.current = { ...queued.current, ...patch };
      setOverlay((o) => ({ ...o, ...patch }));
      // Apply the sound switch at once so "Test sound" reflects it.
      if (patch.sound !== undefined) setSoundEnabled(patch.sound);
      void flush();
    },
    [flush],
  );

  const prefs: Preferences = { ...(me?.preferences ?? DEFAULT_PREFERENCES), ...overlay };
  return { prefs, save, status };
}
