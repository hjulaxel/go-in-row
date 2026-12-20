/**
 * App-wide realtime listeners, mounted once by the layout.
 *
 * - 'user:gameStart': sound; real-time/unlimited games (and games the user
 *   started here or was waiting for on a challenge page) open immediately,
 *   Lichess style, with a short "bob joined your game" toast when someone
 *   else started it; other correspondence games get a toast with an Open
 *   button. When the tab is hidden: desktop notification (if enabled) and a
 *   blinking title — people often wait in the lobby in another tab.
 * - 'user:challenge': incoming challenges get a sticky toast with Accept /
 *   Decline / View, removed when the challenge stops being pending or its
 *   page is opened; the sender hears about declines.
 * - 'user:notification': toast + sound (except for things another listener or
 *   the current page already shows), desktop notification and (for turns) a
 *   blinking title when hidden — also for the game open in a hidden tab.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { AppNotification, Challenge, GameStartPayload } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/api';
import { timeControlLabel } from '../../lib/format';
import { flashTitle, showDesktopNotification } from '../../lib/notify';
import { useSocketEvent } from '../../lib/socket';
import { playSound } from '../../lib/sound';
import { usePreferences, useSession } from '../../state/session';
import { challengeIdOfPath, gameStartToastTitle, NOTIFICATION_TITLES, notificationAlerts, notificationTarget, plainName } from './describe';
import { expectOwnGameStart, isOwnGameStart, openGame } from './ownGameStart';

export function GlobalListeners() {
  const { me } = useSession();
  const prefs = usePreferences();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;
  /** Dismiss functions of the sticky toasts of pending incoming challenges. */
  const challengeToasts = useRef(new Map<string, () => void>());

  const desktop = (title: string, body: string, tag: string, onClick: () => void) => {
    if (prefs.browserNotifications) showDesktopNotification(title, body, { tag, onClick });
  };

  useSocketEvent('user:gameStart', (p: GameStartPayload) => {
    playSound('start');
    const path = `/game/${p.gameId}`;
    const summary = `vs ${plainName(p.opponent)} · ${timeControlLabel(p.timeControl)}`;
    // Someone waiting on a challenge page is expecting exactly this game.
    const waitingOnChallenge = pathRef.current.startsWith('/challenge/');
    const own = isOwnGameStart();
    const opensDirectly = p.timeControl.kind !== 'correspondence' || own || waitingOnChallenge;
    const toastTitle = gameStartToastTitle(p, { own, opensDirectly });
    if (opensDirectly) {
      openGame(navigate, p.gameId);
      // Say who joined: the page change alone is easy to miss (and the sound may be blocked).
      if (toastTitle) toast({ title: toastTitle, body: timeControlLabel(p.timeControl), kind: 'game', duration: 8000 });
    } else if (toastTitle && pathRef.current !== path) {
      toast({
        title: toastTitle,
        body: summary,
        kind: 'game',
        duration: 15_000,
        actions: [{ label: 'Open', primary: true, onClick: () => openGame(navigate, p.gameId) }],
      });
    }
    if (document.hidden) {
      desktop('Your game is starting', summary, `game-${p.gameId}`, () => openGame(navigate, p.gameId));
      flashTitle('Your game started');
    }
  });

  // Opening a challenge's page (from the bell, a link…) replaces its sticky toast:
  // the page has the same Accept / Decline buttons.
  useEffect(() => {
    const id = challengeIdOfPath(location.pathname);
    const dismiss = id ? challengeToasts.current.get(id) : undefined;
    if (id && dismiss) {
      dismiss();
      challengeToasts.current.delete(id);
    }
  }, [location.pathname]);

  const respond = async (c: Challenge, action: 'accept' | 'decline') => {
    challengeToasts.current.delete(c.id);
    try {
      if (action === 'accept') {
        expectOwnGameStart();
        const r = await api.post<{ gameId: string }>(`/api/challenges/${encodeURIComponent(c.id)}/accept`);
        openGame(navigate, r.gameId);
      } else {
        await api.post(`/api/challenges/${encodeURIComponent(c.id)}/decline`);
      }
    } catch (err) {
      playSound('error');
      toast({ title: action === 'accept' ? 'Could not accept the challenge' : 'Could not decline the challenge', body: errorMessage(err), kind: 'error' });
    }
  };

  useSocketEvent('user:challenge', (c: Challenge) => {
    if (!me) return;
    const page = `/challenge/${c.id}`;

    if (c.status !== 'pending') {
      challengeToasts.current.get(c.id)?.();
      challengeToasts.current.delete(c.id);
      if (c.from.id === me.id && c.status === 'declined' && c.to && pathRef.current !== page) {
        toast({ title: `${plainName(c.to)} declined your challenge`, actions: [{ label: 'View', onClick: () => navigate(page) }] });
      }
      return;
    }

    const incoming = !!c.to && c.to.id === me.id;
    if (!incoming || challengeToasts.current.has(c.id)) return;
    playSound('challenge');
    const summary = `${timeControlLabel(c.timeControl)} · ${c.rated ? 'Rated' : 'Casual'}`;
    if (document.hidden) {
      desktop(`${plainName(c.from)} challenges you`, summary, `challenge-${c.id}`, () => navigate(page));
      flashTitle('New challenge');
    }
    if (pathRef.current === page) return; // the challenge page shows it already
    const dismiss = toast({
      title: `${plainName(c.from)} challenges you`,
      body: summary,
      kind: 'game',
      duration: 0,
      actions: [
        { label: 'Accept', primary: true, onClick: () => void respond(c, 'accept') },
        { label: 'Decline', onClick: () => void respond(c, 'decline') },
        {
          label: 'View',
          onClick: () => {
            challengeToasts.current.delete(c.id);
            navigate(page);
          },
        },
      ],
    });
    challengeToasts.current.set(c.id, dismiss);
  });

  useSocketEvent('user:notification', (n: AppNotification) => {
    const alerts = notificationAlerts(n, { path: pathRef.current, hidden: document.hidden });
    const target = notificationTarget(n);
    const title = NOTIFICATION_TITLES[n.kind];
    if (alerts.toast) {
      playSound('notify');
      toast({
        title,
        body: n.text,
        kind: n.kind === 'yourTurn' ? 'game' : 'info',
        actions: target && target !== pathRef.current ? [{ label: 'Open', primary: true, onClick: () => navigate(target) }] : undefined,
      });
    }
    if (alerts.desktop) desktop(title, n.text, `notification-${n.id}`, () => target && navigate(target));
    if (alerts.flash) flashTitle(alerts.flash);
  });

  return null;
}
