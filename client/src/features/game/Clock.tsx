/**
 * Clocks for one side of a game.
 *
 * <Clock> — real-time Fischer clock. Counts down locally from the last
 * ClockState with the server-synchronised time and re-renders exactly when
 * the display changes (every second; every tenth under 10 s). Plays the
 * low-time beep once when the viewer's own clock crosses 10 s.
 *
 * <CorrespondenceClock> — time left until the per-move deadline for the side
 * to move ("2d 4h"); the other side shows its allowance per move.
 */
import { useEffect, useReducer, useRef } from 'react';
import { formatClock, type ClockState, type Color } from '@gir/shared';
import { serverNow } from '../../lib/socket';
import { playSound } from '../../lib/sound';
import { clockRemaining, colorName, compactCountdown, formatCountdown, msUntilNextTick } from './logic';
import { useServerNow } from './useServerNow';
import styles from './Clock.module.css';

const LOW_TIME_MS = 10_000;

export function Clock(props: { clock: ClockState; color: Color; mine: boolean }) {
  const { clock, color, mine } = props;
  const running = clock.running === color;
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!running) return;
    let timer = 0;
    const schedule = () => {
      const delay = msUntilNextTick(clockRemaining(clock, color, serverNow()));
      if (!Number.isFinite(delay)) {
        rerender();
        return;
      }
      timer = window.setTimeout(() => {
        rerender();
        schedule();
      }, delay);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [clock, color, running]);

  const ms = clockRemaining(clock, color, serverNow());
  const low = ms < LOW_TIME_MS;
  const wasLow = useRef(low);
  useEffect(() => {
    if (low && !wasLow.current && running && mine) playSound('lowTime');
    wasLow.current = low;
  }, [low, running, mine]);

  return (
    <div
      className={`${styles.clock} ${running ? styles.running : ''} ${low ? styles.low : ''}`}
      role="timer"
      aria-live="off"
      aria-atomic="true"
    >
      <span className="visually-hidden">{colorName(color)}’s clock: </span>
      <span className={styles.time}>{formatClock(ms)}</span>
    </div>
  );
}

export function CorrespondenceClock(props: { deadline: string | null; running: boolean; daysPerMove: number; color: Color }) {
  const { deadline, running, daysPerMove, color } = props;
  const target = deadline ? Date.parse(deadline) : NaN;
  const active = running && Number.isFinite(target);
  const now = useServerNow(active, 1000);

  if (!active) {
    return (
      <div className={`${styles.clock} ${styles.corr}`} title={`${daysPerMove === 1 ? '1 day' : `${daysPerMove} days`} per move`}>
        <span className="visually-hidden">{colorName(color)}’s time per move: </span>
        <span className={styles.time}>{daysPerMove}d</span>
      </div>
    );
  }
  const left = target - now;
  const urgency = left < 10 * 60_000 ? styles.low : left < 60 * 60_000 ? styles.warn : '';
  return (
    <div className={`${styles.clock} ${styles.corr} ${styles.running} ${urgency}`} role="timer" aria-live="off" title={`Must move within ${formatCountdown(left)}`}>
      <span className="visually-hidden">{colorName(color)} must move within: </span>
      <span className={styles.time}>{compactCountdown(left)}</span>
    </div>
  );
}
