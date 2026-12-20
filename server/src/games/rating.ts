/**
 * Glicko-2 rating system (Mark Glickman, "Example of the Glicko-2 system",
 * 2013). Each rated game is treated as its own rating period, as Lichess
 * does: after a game both players are updated from their pre-game values.
 *
 * Public scale: rating (default 1500), deviation RD (default 350) and
 * volatility (default 0.06). Ratings are stored unrounded; the UI rounds.
 */

export interface Glicko {
  rating: number;
  rd: number;
  vol: number;
}

export interface GlickoResult {
  /** Opponent's pre-game rating and deviation. */
  opponent: Pick<Glicko, 'rating' | 'rd'>;
  /** 1 = win, 0.5 = draw, 0 = loss. */
  score: number;
}

/** System constant: how much volatility may change per period. */
export const TAU = 0.5;
/** Deviation bounds: never fully certain, never more uncertain than a newcomer. */
export const RD_MIN = 45;
export const RD_MAX = 350;
/** Volatility cap (same as Lichess) — guards against runaway swings. */
export const VOL_MAX = 0.1;
/** Rating bounds. */
export const RATING_MIN = 400;
export const RATING_MAX = 4000;

const SCALE = 173.7178;
const CONVERGENCE = 1e-6;

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const expected = (mu: number, muJ: number, phiJ: number) => 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * One Glicko-2 rating period for `player` against `results`. With no results
 * only the deviation grows (step 6 of the algorithm).
 *
 * `bounded` (default true) applies the RD floor/cap, the volatility cap and the
 * rating bounds; pass false to reproduce the reference example exactly.
 */
export function glicko2(player: Glicko, results: GlickoResult[], opts: { tau?: number; bounded?: boolean } = {}): Glicko {
  const tau = opts.tau ?? TAU;
  const bounded = opts.bounded ?? true;
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;

  if (!results.length) {
    const rd = Math.sqrt(phi * phi + sigma * sigma) * SCALE;
    return { rating: player.rating, rd: bounded ? clamp(rd, RD_MIN, RD_MAX) : rd, vol: sigma };
  }

  // Step 3–4: estimated variance and improvement.
  let vInv = 0;
  let deltaSum = 0;
  for (const r of results) {
    const muJ = (r.opponent.rating - 1500) / SCALE;
    const phiJ = r.opponent.rd / SCALE;
    const gJ = g(phiJ);
    const e = expected(mu, muJ, phiJ);
    vInv += gJ * gJ * e * (1 - e);
    deltaSum += gJ * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Step 5: new volatility (Illinois algorithm).
  const a = Math.log(sigma * sigma);
  const phi2 = phi * phi;
  const f = (x: number) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi2 - v - ex)) / (2 * (phi2 + v + ex) ** 2) - (x - a) / (tau * tau);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi2 + v) {
    B = Math.log(delta * delta - phi2 - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; Math.abs(B - A) > CONVERGENCE && i < 100; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  let newSigma = Math.exp(A / 2);
  if (bounded) newSigma = Math.min(newSigma, VOL_MAX);

  // Steps 6–8: new deviation and rating.
  const phiStar = Math.sqrt(phi2 + newSigma * newSigma);
  let newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  if (bounded) newPhi = clamp(newPhi, RD_MIN / SCALE, RD_MAX / SCALE);
  const newMu = mu + newPhi * newPhi * deltaSum;

  const rating = SCALE * newMu + 1500;
  return {
    rating: bounded ? clamp(rating, RATING_MIN, RATING_MAX) : rating,
    rd: SCALE * newPhi,
    vol: newSigma,
  };
}

/**
 * Both players' new ratings after one game. `blackScore` is 1 (Black won),
 * 0.5 (draw) or 0 (White won).
 */
export function rateGame(black: Glicko, white: Glicko, blackScore: number): { black: Glicko; white: Glicko } {
  return {
    black: glicko2(black, [{ opponent: white, score: blackScore }]),
    white: glicko2(white, [{ opponent: black, score: 1 - blackScore }]),
  };
}
