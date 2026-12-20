import { describe, expect, it } from 'vitest';
import type { AppNotification, PublicUser } from '@gir/shared';
import { notificationTarget, plainName } from './describe';
import { expectOwnGameStart, isOwnGameStart } from './ownGameStart';

const alice: PublicUser = { id: 'u1', username: 'alice', rating: 1500, provisional: false, isBot: false, isGuest: false };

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
