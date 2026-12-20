import { describe, expect, it } from 'vitest';
import { glicko2, rateGame, RD_MAX, RD_MIN, VOL_MAX } from './rating';

describe('Glicko-2', () => {
  it("reproduces Glickman's reference example", () => {
    // "Example of the Glicko-2 system" (2013): 1500/200/0.06 vs three opponents, tau 0.5.
    const next = glicko2(
      { rating: 1500, rd: 200, vol: 0.06 },
      [
        { opponent: { rating: 1400, rd: 30 }, score: 1 },
        { opponent: { rating: 1550, rd: 100 }, score: 0 },
        { opponent: { rating: 1700, rd: 300 }, score: 0 },
      ],
      { bounded: false },
    );
    expect(next.rating).toBeCloseTo(1464.06, 1);
    expect(next.rd).toBeCloseTo(151.52, 1);
    expect(next.vol).toBeCloseTo(0.05999, 4);
  });

  it('moves the winner up and the loser down by the same amount for equal players', () => {
    const p = { rating: 1500, rd: 350, vol: 0.06 };
    const { black, white } = rateGame(p, p, 1);
    expect(black.rating).toBeGreaterThan(1500);
    expect(white.rating).toBeLessThan(1500);
    expect(black.rating - 1500).toBeCloseTo(1500 - white.rating, 6);
    expect(black.rd).toBeLessThan(350);
  });

  it('a draw between equals changes nothing but the deviation', () => {
    const p = { rating: 1600, rd: 80, vol: 0.06 };
    const { black, white } = rateGame(p, p, 0.5);
    expect(black.rating).toBeCloseTo(1600, 6);
    expect(white.rating).toBeCloseTo(1600, 6);
    expect(black.rd).toBeLessThan(80);
  });

  it('beating a much stronger player gains more than beating a weaker one', () => {
    const me = { rating: 1500, rd: 100, vol: 0.06 };
    const upset = glicko2(me, [{ opponent: { rating: 1900, rd: 60 }, score: 1 }]);
    const expected = glicko2(me, [{ opponent: { rating: 1100, rd: 60 }, score: 1 }]);
    expect(upset.rating - 1500).toBeGreaterThan(expected.rating - 1500);
  });

  it('keeps the deviation within [45, 350] and the volatility capped', () => {
    let p = { rating: 1500, rd: 350, vol: 0.06 };
    for (let i = 0; i < 300; i++) p = glicko2(p, [{ opponent: { rating: 1500, rd: 45 }, score: i % 2 }]);
    expect(p.rd).toBeGreaterThanOrEqual(RD_MIN);
    expect(p.rd).toBeLessThan(70);
    const settled = glicko2({ rating: 1500, rd: 45, vol: 0.0001 }, [{ opponent: { rating: 1500, rd: 45 }, score: 1 }]);
    expect(settled.rd).toBeCloseTo(RD_MIN, 6);
    const fresh = glicko2({ rating: 1500, rd: 500, vol: 0.5 }, [{ opponent: { rating: 1500, rd: 350 }, score: 1 }]);
    expect(fresh.rd).toBeLessThanOrEqual(RD_MAX);
    expect(fresh.vol).toBeLessThanOrEqual(VOL_MAX);
  });

  it('only widens the deviation in a period without games', () => {
    const p = glicko2({ rating: 1500, rd: 50, vol: 0.06 }, []);
    expect(p.rating).toBe(1500);
    expect(p.rd).toBeGreaterThan(50);
  });
});
