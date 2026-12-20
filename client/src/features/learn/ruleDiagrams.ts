/**
 * Positions illustrated on the rules page. Kept as data so that
 * ruleDiagrams.test.ts can check each one against the rules engine — the
 * pictures must show exactly what shared/src/engine.ts does.
 *
 * Pure module: no React, no DOM.
 */
import type { SetupSpec } from './setup';

export type DiagramMarkKind = 'circle' | 'square' | 'triangle' | 'cross' | 'dot' | 'label';

export interface RuleDiagram {
  setup: SetupSpec;
  marks?: { points: string; kind: DiagramMarkKind; label?: string; color?: string }[];
  /** Cross out the stones removed by the last setup move. */
  showCaptured?: boolean;
}

const LIB = 'var(--accent)';
const BAD = 'var(--bad)';

export const RULE_DIAGRAMS = {
  coordinates: {
    setup: { size: 13, black: 'K10', white: 'C3' },
    marks: [
      { points: 'K10', kind: 'label', label: 'K10' },
      { points: 'C3', kind: 'label', label: 'C3' },
    ],
  },
  fiveAcross: {
    setup: { size: 7, black: 'B4 C4 D4 E4', white: 'C3 D5 E3 F5', moves: 'F4' },
  },
  fiveDiagonal: {
    setup: { size: 7, black: 'B5 C3 E2 D6', white: 'B6 C5 D4 E3', toMove: 'white', moves: 'F2' },
  },
  liberties: {
    setup: { size: 7, black: 'D4 D1 A7' },
    marks: [{ points: 'D5 D3 C4 E4 C1 E1 D2 A6 B7', kind: 'dot', color: LIB }],
  },
  groupLiberties: {
    setup: { size: 7, black: 'C4 D4 E2 F3' },
    marks: [{ points: 'C5 D5 C3 D3 B4 E4', kind: 'dot', color: LIB }],
  },
  captureBefore: {
    setup: { size: 7, black: 'D3 C4 E4', white: 'D4 B6' },
    marks: [{ points: 'D5', kind: 'circle', color: LIB }],
  },
  captureAfter: {
    setup: { size: 7, black: 'D3 C4 E4', white: 'D4 B6', moves: 'D5' },
    showCaptured: true,
  },
  groupBefore: {
    setup: { size: 7, black: 'C3 D3 B4 E4 B5 E5 C6', white: 'C4 D4 C5 D5 F2' },
    marks: [{ points: 'D6', kind: 'circle', color: LIB }],
  },
  groupAfter: {
    setup: { size: 7, black: 'C3 D3 B4 E4 B5 E5 C6', white: 'C4 D4 C5 D5 F2', moves: 'D6' },
    showCaptured: true,
  },
  edges: {
    setup: { size: 7, black: 'C1 E1 B7', white: 'D1 A7' },
    marks: [
      { points: 'D2', kind: 'label', label: 'a', color: LIB },
      { points: 'A6', kind: 'label', label: 'b', color: LIB },
    ],
  },
  suicide: {
    setup: { size: 7, black: 'B6 F2', white: 'D5 C4 E4 D3' },
    marks: [{ points: 'D4', kind: 'cross', color: BAD }],
  },
  suicideCaptures: {
    setup: { size: 7, black: 'B4 C5 C3 D6 E5 F4 E3 D2', white: 'C4 D5 E4 D3' },
    marks: [{ points: 'D4', kind: 'circle', color: LIB }],
  },
  fiveWithoutLiberties: {
    setup: { size: 9, black: 'B2 C3 D4 E5', white: 'A1 F5 F7 E6 G6', moves: 'F6' },
  },
  koBefore: {
    setup: { size: 7, black: 'E6 D5 F5 E4', white: 'D6 C5 D4', toMove: 'white' },
    marks: [{ points: 'E5', kind: 'circle', color: LIB }],
  },
  koAfter: {
    setup: { size: 7, black: 'E6 D5 F5 E4', white: 'D6 C5 D4', toMove: 'white', moves: 'E5' },
  },
  breakBefore: {
    setup: { size: 9, black: 'E4 E6 D5', white: 'C3 D4 E5 F6' },
    marks: [
      { points: 'B2 G7', kind: 'cross', color: BAD },
      { points: 'F5', kind: 'circle', color: LIB },
    ],
  },
  breakAfter: {
    setup: { size: 9, black: 'E4 E6 D5', white: 'C3 D4 E5 F6', moves: 'F5' },
    showCaptured: true,
  },
} satisfies Record<string, RuleDiagram>;

export type RuleDiagramName = keyof typeof RULE_DIAGRAMS;

/** A short complete game for the notation section (Black wins with a diagonal five). */
export const EXAMPLE_GAME = {
  tags: { Black: 'alice', White: 'bob', Result: 'B+F' },
  moves: ['G7', 'H7', 'H8', 'K10', 'F6', 'D4', 'J9', 'G8', 'E5'],
};
