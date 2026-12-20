import { describe, expect, it } from 'vitest';
import { initialPosition, isLegal, play, positionFromSetup, type Color, type Position } from '../engine';
import { fromCoord, toCoord } from '../notation';
import { analyze, chooseMove, formatScore, forcedWinIn, MATE_BOUND, MAX_LEVEL, MIN_LEVEL, suggestedThinkTime, WIN_SCORE, winChance } from './index';
import { seededRandom } from './random';

const at = (c: string) => fromCoord(c, 13)!;
const setup = (black: string[], white: string[], toMove: Color = 'black'): Position =>
  positionFromSetup({ black: black.map(at), white: white.map(at), toMove });
const coord = (m: number | null) => (m === null ? null : toCoord(m, 13));

function mustPlay(pos: Position, m: number): Position {
  const r = play(pos, m);
  if (!r.ok) throw new Error(`illegal ${toCoord(m)}: ${r.reason}`);
  return r.position;
}

describe('tactics', () => {
  it('wins in one', () => {
    const pos = setup(['G7', 'H7', 'J7', 'K7', 'C3'], ['G8', 'H8', 'J8', 'C10', 'L2']);
    expect(['F7', 'L7']).toContain(coord(chooseMove(pos, MAX_LEVEL, { timeMs: 200 })));
    const r = analyze(pos, { timeMs: 200 });
    expect(['F7', 'L7']).toContain(coord(r.best));
    expect(r.score).toBe(WIN_SCORE - 1);
    expect(forcedWinIn(r.score)).toBe(1);
  });

  it('usually takes a win in one even at level 1', () => {
    const pos = setup(['G7', 'H7', 'J7', 'K7', 'C3'], ['G8', 'H8', 'J8', 'C10', 'L2']);
    const rnd = seededRandom(5);
    let wins = 0;
    for (let i = 0; i < 40; i++) {
      const m = chooseMove(pos, MIN_LEVEL, { timeMs: 50, random: rnd });
      if (['F7', 'L7'].includes(coord(m)!)) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(30);
  });

  it('blocks a four', () => {
    // White G7–K7 with F7 already blocked: the five point is L7.
    const pos = setup(['F7', 'C3', 'D10', 'L11'], ['G7', 'H7', 'J7', 'K7']);
    for (const level of [5, 6, 8]) {
      expect(coord(chooseMove(pos, level, { timeMs: 150, random: seededRandom(level) }))).toBe('L7');
    }
  });

  it('blocks an open three at an adjacent end', () => {
    const pos = setup(['C11', 'L3', 'B2'], ['G7', 'H7', 'J7', 'M12']);
    for (const level of [6, 8]) {
      expect(['F7', 'K7']).toContain(coord(chooseMove(pos, level, { timeMs: 300, random: seededRandom(level) })));
    }
  });

  it('captures a stone of an open four when blocking cannot work', () => {
    // White diagonal open four E5–H8 (five points D4 and J9); F6 is in atari at F7.
    const pos = setup(['F5', 'E6', 'G6', 'B12', 'M2'], ['E5', 'F6', 'G7', 'H8']);
    expect(coord(chooseMove(pos, MAX_LEVEL, { timeMs: 200 }))).toBe('F7');
    expect(coord(analyze(pos, { timeMs: 200 }).best)).toBe('F7');
  });

  it('plays the suicide-exception five', () => {
    // Black E7–H7 is surrounded; J7 has no liberties but completes five.
    const black = ['E7', 'F7', 'G7', 'H7'];
    const white = ['D7', 'E8', 'F8', 'G8', 'H8', 'E6', 'F6', 'G6', 'H6', 'J8', 'J6', 'K7'];
    const pos = setup(black, white);
    expect(isLegal(pos, at('J7'))).toBe(true);
    expect(coord(chooseMove(pos, MAX_LEVEL, { timeMs: 200 }))).toBe('J7');
    expect(analyze(pos, { timeMs: 200 }).score).toBe(WIN_SCORE - 1);
  });

  it('recognises a lost position (open four, nothing to capture)', () => {
    const pos = setup(['C3', 'C11', 'L11'], ['G7', 'H7', 'J7', 'K7']);
    const r = analyze(pos, { timeMs: 300 });
    expect(r.score).toBeLessThanOrEqual(-MATE_BOUND);
    expect(forcedWinIn(r.score)).toBe(-1);
    // It still resists by blocking one end.
    expect(['F7', 'L7']).toContain(coord(r.best));
    expect(['F7', 'L7']).toContain(coord(chooseMove(pos, MAX_LEVEL, { timeMs: 100 })));
  });

  it('finds a forced win through a double four', () => {
    // H7 turns two closed threes (E7–G7 and H4–H6) into two fours at once.
    const pos = setup(['E7', 'F7', 'G7', 'H4', 'H5', 'H6'], ['D7', 'H3', 'A13', 'N13', 'N1', 'A1']);
    const r = analyze(pos, { timeMs: 800 });
    expect(coord(r.best)).toBe('H7');
    expect(r.score).toBeGreaterThanOrEqual(MATE_BOUND);
    expect(forcedWinIn(r.score)).toBe(2);
    expect(coord(chooseMove(pos, MAX_LEVEL, { timeMs: 300 }))).toBe('H7');
  });

  it('never plays the ko point or a suicide point', () => {
    let pos = setup(['G7', 'F8', 'G9'], ['H7', 'H9', 'J8']);
    pos = mustPlay(pos, at('H8'));
    pos = mustPlay(pos, at('A1'));
    pos = mustPlay(pos, at('A3'));
    pos = mustPlay(pos, at('G8')); // white captures H8: ko for black at H8
    expect(pos.ko).toBe(at('H8'));
    for (let level = MIN_LEVEL; level <= MAX_LEVEL; level++) {
      for (let seed = 0; seed < 3; seed++) {
        const m = chooseMove(pos, level, { timeMs: 40, random: seededRandom(seed * 10 + level) });
        expect(m).not.toBeNull();
        expect(isLegal(pos, m!)).toBe(true);
      }
    }
    const r = analyze(pos, { timeMs: 100 });
    expect(r.best).not.toBe(at('H8'));
    for (const c of r.candidates) expect(isLegal(pos, c.move)).toBe(true);
  });
});

describe('analysis output', () => {
  it('returns scored candidates and a legal principal variation', () => {
    let pos = initialPosition();
    for (const c of ['G7', 'H8', 'H7', 'F7', 'G8', 'G6']) pos = mustPlay(pos, at(c));
    const r = analyze(pos, { timeMs: 400, multiPv: 3 });
    expect(r.best).not.toBeNull();
    expect(r.depth).toBeGreaterThanOrEqual(3);
    expect(r.candidates.length).toBe(3);
    expect(r.candidates[0].move).toBe(r.best);
    for (let i = 1; i < r.candidates.length; i++) expect(r.candidates[i].score).toBeLessThanOrEqual(r.candidates[i - 1].score);
    let p = pos;
    for (const m of r.pv) p = mustPlay(p, m);
    expect(r.pv[0]).toBe(r.best);
  });

  it('opens in the centre and handles finished games', () => {
    expect(coord(analyze(initialPosition(), { timeMs: 100 }).best)).toBe('G7');
    let pos = setup(['G7', 'H7', 'J7', 'K7'], ['G8', 'H8', 'J8', 'K8']);
    pos = mustPlay(pos, at('L7'));
    expect(pos.outcome?.winner).toBe('black');
    expect(analyze(pos).best).toBeNull();
    expect(chooseMove(pos, 5)).toBeNull();
  });

  it('honours shouldStop', () => {
    let pos = initialPosition();
    for (const c of ['G7', 'H8', 'H7', 'F7', 'G8', 'G6', 'J6', 'F9']) pos = mustPlay(pos, at(c));
    const started = Date.now();
    let polls = 0;
    const r = analyze(pos, { timeMs: 10_000, shouldStop: () => ++polls > 20 });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.best).not.toBeNull();
    expect(isLegal(pos, r.best!)).toBe(true);
  });

  it('formats scores', () => {
    expect(formatScore(150)).toBe('+1.5');
    expect(formatScore(-40)).toBe('-0.4');
    expect(formatScore(WIN_SCORE - 5)).toBe('#3');
    expect(formatScore(-(WIN_SCORE - 2))).toBe('#-1');
    expect(winChance(0)).toBeCloseTo(0.5);
    expect(winChance(WIN_SCORE - 1)).toBe(1);
  });

  it('suggests sensible think times', () => {
    expect(suggestedThinkTime(8, null, 0)).toBeGreaterThan(suggestedThinkTime(1, null, 0));
    expect(suggestedThinkTime(8, 3000, 0)).toBeLessThanOrEqual(150);
    expect(suggestedThinkTime(8, 600_000, 5000)).toBeLessThanOrEqual(2200);
    expect(suggestedThinkTime(3, 0, 0)).toBeGreaterThan(0);
  });
});

describe('legality fuzz', () => {
  it('always returns a legal move on random positions', () => {
    const rnd = seededRandom(99);
    for (let game = 0; game < 24; game++) {
      let pos = initialPosition();
      const plies = 4 + Math.floor(rnd() * 70);
      for (let i = 0; i < plies && !pos.outcome; i++) {
        // Random play clustered around the centre, so groups touch and fight.
        const x = Math.min(12, Math.max(0, 6 + Math.round((rnd() - 0.5) * 9)));
        const y = Math.min(12, Math.max(0, 6 + Math.round((rnd() - 0.5) * 9)));
        const r = play(pos, y * 13 + x);
        if (r.ok) pos = r.position;
      }
      if (pos.outcome) continue;
      const level = 1 + (game % 8);
      const m = chooseMove(pos, level, { timeMs: 30, random: rnd });
      expect(m).not.toBeNull();
      expect(isLegal(pos, m!)).toBe(true);
    }
  });
});

describe('strength levels', () => {
  function playGame(blackLevel: number, whiteLevel: number, seed: number, timeMs: number): Color | null {
    const rnd = seededRandom(seed);
    let pos = initialPosition();
    while (!pos.outcome && pos.ply < 120) {
      const level = pos.toMove === 'black' ? blackLevel : whiteLevel;
      const m = chooseMove(pos, level, { timeMs, random: rnd });
      if (m === null) return null;
      pos = mustPlay(pos, m);
    }
    return pos.outcome?.winner ?? null;
  }

  it('level 8 beats level 1', () => {
    let strong = 0;
    for (let g = 0; g < 4; g++) {
      const strongIsBlack = g % 2 === 0;
      const winner = playGame(strongIsBlack ? 8 : 1, strongIsBlack ? 1 : 8, 100 + g, 60);
      if (winner === (strongIsBlack ? 'black' : 'white')) strong++;
    }
    expect(strong).toBeGreaterThanOrEqual(3);
  });

  it('level 6 beats level 2', () => {
    let strong = 0;
    for (let g = 0; g < 4; g++) {
      const strongIsBlack = g % 2 === 1;
      const winner = playGame(strongIsBlack ? 6 : 2, strongIsBlack ? 2 : 6, 200 + g, 60);
      if (winner === (strongIsBlack ? 'black' : 'white')) strong++;
    }
    expect(strong).toBeGreaterThanOrEqual(3);
  });
});
