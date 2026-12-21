/**
 * PUCT MCTS + immediate tactical win check driven by GoRowNet neural evaluations.
 * Uses `@gir/shared`'s authoritative `play()` / `legalMoves()` so every move
 * follows the server rules exactly.
 */
import { BOARD_SIZE, isLegal, legalMoves, play, stoneOf, type Position } from '@gir/shared';
import { CELL_COUNT, extractFeatures, FEATURE_PLANES, formsWinAt } from './gorownetFeatures';

export interface NetEval {
  policyLogits: Float32Array;
  wdlLogits: Float32Array;
}

export type BoardEvaluator = (planes: Float32Array) => Promise<NetEval>;

export interface MctsOptions {
  maxSims: number;
  timeMs: number;
  secondLastMove?: number | null;
  cPuct?: number;
  shouldStop?: () => boolean;
}

interface MctsNode {
  prior: number;
  visits: number;
  valueSum: number;
  expanded: boolean;
  children: Map<number, MctsNode>;
}

function makeNode(prior: number): MctsNode {
  return { prior, visits: 0, valueSum: 0, expanded: false, children: new Map() };
}

function softmaxMasked(logits: Float32Array, legal: number[]): Float32Array {
  const probs = new Float32Array(CELL_COUNT);
  if (legal.length === 0) return probs;
  let max = -Infinity;
  for (const a of legal) {
    const v = logits[a]!;
    if (v > max) max = v;
  }
  let sum = 0;
  for (const a of legal) {
    const e = Math.exp(logits[a]! - max);
    probs[a] = e;
    sum += e;
  }
  if (sum > 0 && Number.isFinite(sum)) {
    for (const a of legal) probs[a] = probs[a]! / sum;
  } else {
    const u = 1 / legal.length;
    for (const a of legal) probs[a] = u;
  }
  return probs;
}

function wdlValue(wdlLogits: Float32Array): number {
  const w0 = wdlLogits[0]!;
  const w1 = wdlLogits[1]!;
  const w2 = wdlLogits[2]!;
  const m = Math.max(w0, w1, w2);
  const e0 = Math.exp(w0 - m);
  const e1 = Math.exp(w1 - m);
  const e2 = Math.exp(w2 - m);
  const sum = e0 + e1 + e2;
  return sum > 0 ? (e0 - e2) / sum : 0;
}

/** Immediate winning move (5+ in a row), if any. */
function findImmediateWin(pos: Position, legal: number[]): number | null {
  const me = stoneOf(pos.toMove);
  for (const idx of legal) {
    const r = (idx / BOARD_SIZE) | 0;
    const c = idx - r * BOARD_SIZE;
    if (formsWinAt(pos.board, r, c, me)) return idx;
  }
  return null;
}

/**
 * Choose a legal move for `pos` using GoRowNet + PUCT MCTS within `opts.timeMs`.
 * Returns `null` only if the position is terminal or has no legal moves.
 */
export async function searchGorownetMove(
  pos: Position,
  evaluate: BoardEvaluator,
  opts: MctsOptions,
): Promise<number | null> {
  if (pos.outcome || pos.size !== BOARD_SIZE) return null;
  const legal = legalMoves(pos);
  if (legal.length === 0) return null;
  if (legal.length === 1) return legal[0]!;

  // Instant win-in-1 shortcut (<0.1 ms)
  const winNow = findImmediateWin(pos, legal);
  if (winNow !== null) return winNow;

  const started = Date.now();
  const deadline = started + Math.max(10, opts.timeMs);
  const cPuct = opts.cPuct ?? 1.5;
  const planeBuf = new Float32Array(FEATURE_PLANES * CELL_COUNT);

  const rootEval = await evaluate(extractFeatures(pos, opts.secondLastMove ?? null, planeBuf));
  const rootProbs = softmaxMasked(rootEval.policyLogits, legal);

  if (opts.maxSims <= 0 || opts.shouldStop?.() || Date.now() >= deadline) {
    let best = legal[0]!;
    let bestP = -1;
    for (const a of legal) {
      if (rootProbs[a]! > bestP) {
        bestP = rootProbs[a]!;
        best = a;
      }
    }
    return best;
  }

  const root = makeNode(1);
  for (const a of legal) root.children.set(a, makeNode(rootProbs[a]!));
  root.expanded = true;

  for (let sim = 0; sim < opts.maxSims; sim++) {
    if (opts.shouldStop?.()) break;
    if (sim > 0 && (sim & 3) === 0 && Date.now() >= deadline) break;

    let curPos = pos;
    let prevMove = opts.secondLastMove ?? null;
    let node = root;
    const path: MctsNode[] = [root];

    while (node.expanded && node.children.size > 0 && !curPos.outcome) {
      const sqrtN = Math.sqrt(node.visits + 1);
      let bestAction = -1;
      let bestScore = -Infinity;
      for (const [action, child] of node.children) {
        const q = child.visits > 0 ? -(child.valueSum / child.visits) : 0;
        const u = (cPuct * child.prior * sqrtN) / (1 + child.visits);
        const score = q + u;
        if (score > bestScore) {
          bestScore = score;
          bestAction = action;
        }
      }
      if (bestAction < 0) break;
      const res = play(curPos, bestAction);
      if (!res.ok) {
        node.children.delete(bestAction);
        continue;
      }
      prevMove = curPos.lastMove;
      curPos = res.position;
      node = node.children.get(bestAction)!;
      path.push(node);
    }

    let leafVal: number;
    if (curPos.outcome) {
      if (curPos.outcome.winner === null) {
        leafVal = 0;
      } else {
        leafVal = curPos.outcome.winner === curPos.toMove ? 1 : -1;
      }
    } else {
      const leafLegal = legalMoves(curPos);
      if (leafLegal.length === 0) {
        leafVal = 0;
      } else {
        const net = await evaluate(extractFeatures(curPos, prevMove, planeBuf));
        const probs = softmaxMasked(net.policyLogits, leafLegal);
        for (const a of leafLegal) node.children.set(a, makeNode(probs[a]!));
        node.expanded = true;
        leafVal = wdlValue(net.wdlLogits);
      }
    }

    let v = leafVal;
    for (let i = path.length - 1; i >= 0; i--) {
      const nd = path[i]!;
      nd.visits += 1;
      nd.valueSum += v;
      v = -v;
    }
  }

  let bestMove = legal[0]!;
  let bestVisits = -1;
  let bestPrior = -1;
  for (const [action, child] of root.children) {
    if (!isLegal(pos, action)) continue;
    if (child.visits > bestVisits || (child.visits === bestVisits && child.prior > bestPrior)) {
      bestVisits = child.visits;
      bestPrior = child.prior;
      bestMove = action;
    }
  }
  return bestMove;
}
