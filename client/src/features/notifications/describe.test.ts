import { describe, expect, it } from 'vitest';
import type { AppNotification, PublicUser } from '@gir/shared';
import { challengeIdOfPath, gameStartToastTitle, notificationAlerts, notificationTarget, plainName } from './describe';
import { expectOwnGameStart, isOwnGameStart } from './ownGameStart';

const alice: PublicUser = { id: 'u1', username: 'alice', rating: 1500, provisional: false, isBot: false, isGuest: false, isFounder: false, avatarUrl: null };

const note = (patch: Partial<AppNotification>): AppNotification => ({
  id: 'n1',
  kind: 'yourTurn',
  read: false,
  createdAt: '2026-12-20T10:00:00Z',
  actor: alice,
  gameId: null,
  challengeId: null,
  text: 'text',
  ...patch,
});

describe('notificationTarget', () => {
  it('sends friend notifications to the friends page or the new friend', () => {
    expect(notificationTarget(note({ kind: 'friendRequest' }))).toBe('/friends');
    expect(notificationTarget(note({ kind: 'friendAccepted' }))).toBe('/@/alice');
    expect(notificationTarget(note({ kind: 'friendAccepted', actor: null }))).toBe('/friends');
  });

  it('sends challenges to the challenge page, falling back to the game', () => {
    expect(notificationTarget(note({ kind: 'challenge', challengeId: 'c1', gameId: 'g1' }))).toBe('/challenge/c1');
    expect(notificationTarget(note({ kind: 'challengeDeclined', challengeId: null, gameId: 'g1' }))).toBe('/game/g1');
  });

  it('sends game notifications to the game, or nowhere without one', () => {
    expect(notificationTarget(note({ kind: 'yourTurn', gameId: 'g9' }))).toBe('/game/g9');
    expect(notificationTarget(note({ kind: 'gameOver', gameId: 'g9' }))).toBe('/game/g9');
    expect(notificationTarget(note({ kind: 'gameStarted', gameId: null }))).toBeNull();
  });
});

describe('plainName', () => {
  it('names guests, bots and missing actors for plain-text notifications', () => {
    expect(plainName(alice)).toBe('alice');
    expect(plainName({ ...alice, isGuest: true })).toBe('Anonymous');
    expect(plainName({ ...alice, isBot: true, username: 'Kestrel' })).toBe('Kestrel (bot)');
    expect(plainName(null)).toBe('Someone');
  });
});

describe('own game starts', () => {
  it('remembers for a short while that the user started a game here', () => {
    expect(isOwnGameStart()).toBe(false);
    expectOwnGameStart();
    expect(isOwnGameStart()).toBe(true);
  });
});

describe('notificationAlerts', () => {
  it('toasts elsewhere, and adds a desktop notification and a blinking title when hidden', () => {
    expect(notificationAlerts(note({ kind: 'yourTurn', gameId: 'g1' }), { path: '/', hidden: false })).toEqual({ toast: true, desktop: false, flash: null });
    expect(notificationAlerts(note({ kind: 'yourTurn', gameId: 'g1' }), { path: '/', hidden: true })).toEqual({ toast: true, desktop: true, flash: 'Your turn' });
    expect(notificationAlerts(note({ kind: 'friendRequest' }), { path: '/', hidden: true })).toEqual({ toast: true, desktop: true, flash: null });
  });

  it('skips the toast for the game on screen, but still alerts a hidden tab', () => {
    const turn = note({ kind: 'yourTurn', gameId: 'g1' });
    expect(notificationAlerts(turn, { path: '/game/g1', hidden: false })).toEqual({ toast: false, desktop: false, flash: null });
    expect(notificationAlerts(turn, { path: '/game/g1', hidden: true })).toEqual({ toast: false, desktop: true, flash: 'Your turn' });
    expect(notificationAlerts(note({ kind: 'gameOver', gameId: 'g1' }), { path: '/game/g1', hidden: true })).toEqual({ toast: false, desktop: true, flash: null });
    // Another game's turn still toasts.
    expect(notificationAlerts(turn, { path: '/game/g2', hidden: false }).toast).toBe(true);
  });

  it('leaves challenges and game starts to their own listeners', () => {
    for (const kind of ['challenge', 'challengeDeclined', 'gameStarted'] as const) {
      expect(notificationAlerts(note({ kind, gameId: 'g1' }), { path: '/', hidden: true })).toEqual({ toast: false, desktop: false, flash: null });
    }
  });
});

describe('gameStartToastTitle', () => {
  const bob: PublicUser = { ...alice, id: 'u2', username: 'bob' };
  it('says who joined a game the user did not start here', () => {
    expect(gameStartToastTitle({ opponent: bob, source: 'lobby' }, { own: false, opensDirectly: true })).toBe('bob joined your game');
    expect(gameStartToastTitle({ opponent: bob, source: 'challenge' }, { own: false, opensDirectly: true })).toBe('bob accepted your challenge');
    expect(gameStartToastTitle({ opponent: { ...bob, isBot: true, username: 'Kestrel' }, source: 'lobby' }, { own: false, opensDirectly: true })).toBe(
      'Kestrel (bot) joined your game',
    );
  });

  it('stays quiet for own games and rematches; correspondence that does not open gets the Open toast', () => {
    expect(gameStartToastTitle({ opponent: bob, source: 'lobby' }, { own: true, opensDirectly: true })).toBeNull();
    expect(gameStartToastTitle({ opponent: bob, source: 'rematch' }, { own: false, opensDirectly: true })).toBeNull();
    expect(gameStartToastTitle({ opponent: bob, source: 'lobby' }, { own: false, opensDirectly: false })).toBe('Your correspondence game has started');
  });
});

describe('challengeIdOfPath', () => {
  it('extracts the id of a challenge page', () => {
    expect(challengeIdOfPath('/challenge/abc123')).toBe('abc123');
    expect(challengeIdOfPath('/challenge/abc123/')).toBe('abc123');
    expect(challengeIdOfPath('/challenge/')).toBeNull();
    expect(challengeIdOfPath('/game/abc123')).toBeNull();
  });
});
