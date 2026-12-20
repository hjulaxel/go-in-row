/**
 * Every tutorial exercise is verified against the real rules engine:
 * the setup is a reachable position, the listed solutions reach the goal,
 * the listed wrong moves don't, and solving never hands the opponent an
 * immediate win.
 */
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fromCoord, opposite, winningPoints } from '@gir/shared';
import { attempt } from './goals';
import { exerciseKey, exerciseStart, LESSONS, TOTAL_EXERCISES } from './lessons';
import { buildPosition, parseCoords, setupProblems } from './setup';

describe('tutorial lessons', () => {
  it('has 8–10 lessons with unique ids and 1–3 exercises each', () => {
    expect(LESSONS.length).toBeGreaterThanOrEqual(8);
    expect(LESSONS.length).toBeLessThanOrEqual(10);
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
    const keys = LESSONS.flatMap((l) => l.exercises.map((e) => exerciseKey(l, e)));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe(TOTAL_EXERCISES);
    for (const l of LESSONS) {
      expect(l.exercises.length).toBeGreaterThanOrEqual(1);
      expect(l.exercises.length).toBeLessThanOrEqual(3);
      expect(l.id).toMatch(/^[a-z0-9-]+$/);
    }
  });

  for (const lesson of LESSONS) {
    describe(lesson.title, () => {
      for (const ex of lesson.exercises) {
        it(`${ex.id}: legal setup, solutions solve it, wrong moves don't`, () => {
          const size = ex.setup.size;
          // The raw setup (before any setup moves) is a position that can occur in a game.
          const raw = buildPosition({ ...ex.setup, moves: undefined });
          expect(setupProblems(raw.board, size)).toEqual([]);

          const start = exerciseStart(ex);
          expect(start.outcome).toBeNull();
          expect(setupProblems(start.board, size)).toEqual([]);
          const mover = start.toMove;
          const opp = opposite(mover);

          // No hidden shortcut: unless the task is to make five, the mover can't win at once.
          const isFiveGoal = ex.goals.some((g) => g.kind === 'five');
          if (!isFiveGoal) expect(winningPoints(start, mover)).toEqual([]);

          // Marks and goal coordinates are valid.
          for (const m of ex.marks ?? []) expect(() => parseCoords(m.points, size)).not.toThrow();

          expect(ex.solutions.length).toBeGreaterThan(0);
          for (const sol of ex.solutions) {
            const idx = fromCoord(sol, size);
            expect(idx, sol).not.toBeNull();
            const a = attempt(start, idx!, ex.goals);
            expect(a.result, `${sol} should solve ${lesson.id}/${ex.id}`).toBe('solved');
            if (a.result !== 'solved') continue;
            if (isFiveGoal) {
              expect(a.after.outcome?.winner).toBe(mover);
            } else {
              expect(a.wonOutright).toBe(false);
              // Solving must not hand the opponent an immediate five.
              expect(winningPoints(a.after, opp), `${sol} leaves ${opp} a win`).toEqual([]);
            }
          }

          for (const coord of Object.keys(ex.wrong ?? {})) {
            const idx = fromCoord(coord, size);
            expect(idx, coord).not.toBeNull();
            expect(ex.solutions).not.toContain(coord);
            const a = attempt(start, idx!, ex.goals);
            expect(a.result, `${coord} should not solve ${lesson.id}/${ex.id}`).not.toBe('solved');
          }
        });
      }
    });
  }

  it('the ko exercise starts with the recapture forbidden', () => {
    const lesson = LESSONS.find((l) => l.id === 'ko')!;
    const start = exerciseStart(lesson.exercises[0]);
    expect(start.ko).toBe(fromCoord('D5', 9));
    const a = attempt(start, fromCoord('D5', 9)!, lesson.exercises[0].goals);
    expect(a.result).toBe('illegal');
  });

  it('the suicide-five exercise really is a move without liberties', () => {
    const lesson = LESSONS.find((l) => l.id === 'five-beats-suicide')!;
    for (const ex of lesson.exercises) {
      const start = exerciseStart(ex);
      const idx = fromCoord(ex.solutions[0], 9)!;
      const a = attempt(start, idx, ex.goals);
      expect(a.result).toBe('solved');
      if (a.result !== 'solved') continue;
      expect(a.captured).toEqual([]);
      // Without the five, the stone's group would have no liberties at all.
      const size = start.size;
      const nb = [idx - size, idx + size, idx % size ? idx - 1 : -1, idx % size < size - 1 ? idx + 1 : -1].filter(
        (n) => n >= 0 && n < size * size,
      );
      expect(nb.every((n) => a.after.board[n] !== 0)).toBe(true);
    }
  });
});

describe('goal feedback', () => {
  it('explains a missed capture with the remaining liberty', () => {
    const lesson = LESSONS.find((l) => l.id === 'capturing')!;
    const start = exerciseStart(lesson.exercises[0]);
    const a = attempt(start, fromCoord('A1', 9)!, lesson.exercises[0].goals);
    expect(a.result).toBe('wrong');
    if (a.result === 'wrong') {
      expect(a.message).toContain('E6');
      expect(a.focus).toEqual([fromCoord('E6', 9)]);
    }
  });

  it('explains a failed block with the open winning point', () => {
    const lesson = LESSONS.find((l) => l.id === 'threats')!;
    const start = exerciseStart(lesson.exercises[0]);
    const a = attempt(start, fromCoord('A9', 9)!, lesson.exercises[0].goals);
    expect(a.result).toBe('wrong');
    if (a.result === 'wrong') expect(a.message).toContain('G3');
  });

  it('reports illegal moves with the engine reason', () => {
    const lesson = LESSONS.find((l) => l.id === 'suicide')!;
    const ex = lesson.exercises[1];
    const a = attempt(exerciseStart(ex), fromCoord('A1', 9)!, ex.goals);
    expect(a).toMatchObject({ result: 'illegal' });
    if (a.result === 'illegal') expect(a.message).toMatch(/suicide/i);
  });
});
