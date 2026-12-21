/** Analysis share links, read strictly for previews. */
import { describe, expect, it } from 'vitest';
import { fromCoord } from '@gir/shared';
import { parseSharedPosition } from './position';

const pt = (c: string) => fromCoord(c)!;

describe('parseSharedPosition', () => {
  it('reads a line and opens it at ply', () => {
    const r = parseSharedPosition('moves=G7,H8,G8&ply=2')!;
    expect(r).toMatchObject({ ply: 2, total: 3, setup: false, query: 'moves=G7,H8,G8&ply=2' });
    expect(r.position.board[pt('G7')]).toBe(1);
    expect(r.position.board[pt('H8')]).toBe(2);
    expect(r.position.board[pt('G8')]).toBe(0);
    expect(r.position.lastMove).toBe(pt('H8'));
  });

  it('opens at the end without ply and writes the canonical form', () => {
    const r = parseSharedPosition('moves=g7%20h8;g8&utm_source=x')!;
    expect(r).toMatchObject({ ply: 3, total: 3, query: 'moves=G7,H8,G8' });
  });

  it('shows the winning line of a finished line', () => {
    const r = parseSharedPosition('moves=G7,G8,H7,H8,J7,J8,K7,K8,L7')!;
    expect(r.position.outcome).toMatchObject({ winner: 'black', reason: 'five' });
  });

  it('reads set-up positions (stones listed in board order, as the board writes them)', () => {
    const r = parseSharedPosition('black=C3,D4&white=E5&turn=w&moves=F6')!;
    expect(r).toMatchObject({ setup: true, ply: 1, total: 1, query: 'black=D4,C3&white=E5&turn=w&moves=F6' });
    expect(r.position.board[pt('F6')]).toBe(2);
    expect(parseSharedPosition('turn=w')).toMatchObject({ setup: true, query: 'turn=w' });
    expect(parseSharedPosition('turn=b')).toMatchObject({ setup: false, query: '' });
  });

  it('gives the plain empty board for no query', () => {
    expect(parseSharedPosition('')).toMatchObject({ ply: 0, total: 0, query: '' });
  });

  it.each([
    ['a point off the board', 'moves=G7,Z99'],
    ['an I column', 'moves=I5'],
    ['an illegal move', 'moves=G7,G7'],
    ['a move after the game ended', 'moves=G7,G8,H7,H8,J7,J8,K7,K8,L7,A1'],
    ['a ply past the end', 'moves=G7,H8&ply=3'],
    ['a ply that is not a number', 'moves=G7&ply=1x'],
    ['a negative ply', 'moves=G7&ply=-1'],
    ['two stones on one point', 'black=C3&white=C3'],
    ['an unknown side to move', 'black=C3&turn=red'],
    ['a set-up stone without liberties', 'black=A1&white=A2,B1'],
    ['a set-up five', 'black=A1,B1,C1,D1,E1'],
    ['script in the moves', 'moves=<script>'],
    ['too many moves', `moves=${Array(601).fill('A1').join(',')}`],
    ['a huge query', `x=${'a'.repeat(5000)}`],
  ])('rejects %s', (_, query) => {
    expect(parseSharedPosition(query)).toBeNull();
  });
});
