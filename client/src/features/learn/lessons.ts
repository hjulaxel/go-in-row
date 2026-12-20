/**
 * The interactive tutorial: short lessons, each with one to three
 * "find the move" exercises on a 9×9 board. Every exercise is checked by
 * lessons.test.ts against the real rules engine (legal setup, the listed
 * solutions reach the goal, the listed wrong moves don't).
 *
 * Pure data + helpers: no React, no DOM.
 */
import type { Goal } from './goals';
import { buildPosition, type SetupSpec } from './setup';

export type LessonMarkKind = 'triangle' | 'circle' | 'square' | 'cross';

export interface Exercise {
  /** Unique within its lesson; the progress key is `${lesson.id}/${exercise.id}`. */
  id: string;
  /** What to do, shown next to the board. */
  prompt: string;
  setup: SetupSpec;
  /** All must hold after the move (a move that wins outright always counts). */
  goals: Goal[];
  /** Known correct answers; the first one is revealed by "Show solution". */
  solutions: string[];
  /** Tempting wrong moves (coordinate → tailored explanation). */
  wrong?: Record<string, string>;
  /** Shown once solved: why it works. */
  success: string;
  /** Optional marks drawn on the starting position. */
  marks?: { points: string; kind: LessonMarkKind }[];
}

export interface Lesson {
  /** URL slug: /learn/tutorial/<id> */
  id: string;
  title: string;
  /** One line for the lesson list. */
  summary: string;
  /** Short explanation shown above the exercises. */
  intro: string[];
  exercises: Exercise[];
}

const S = 9;

export const LESSONS: readonly Lesson[] = [
  {
    id: 'five-in-a-row',
    title: 'Five in a row',
    summary: 'The goal of the game: line up five stones.',
    intro: [
      'Two players, Black and White, take turns placing one stone on an empty point. Black moves first. Stones never move once placed.',
      'Make a line of five (or more) of your stones — across, up and down, or diagonally — and you win at once.',
    ],
    exercises: [
      {
        id: 'across',
        prompt: 'Black to play. You have four in a row — add the fifth stone to win.',
        setup: { size: S, black: 'C5 D5 E5 F5', white: 'C4 F4 D6 G6' },
        goals: [{ kind: 'five' }],
        solutions: ['B5', 'G5'],
        wrong: { E4: 'That stone is not on the line. Extend the row of four at either end.' },
        success: 'Five in a row — Black wins! Either end would have worked.',
      },
      {
        id: 'diagonal',
        prompt: 'Diagonals count too. White has blocked one end — win at the other.',
        setup: { size: S, black: 'C3 D4 E5 F6', white: 'B2 E3 G5 D6' },
        goals: [{ kind: 'five' }],
        solutions: ['G7'],
        success: 'A diagonal five wins just like a straight one.',
      },
      {
        id: 'gap',
        prompt: 'The fifth stone does not have to go at the end. Find the winning point.',
        setup: { size: S, black: 'E2 E3 E5 E6', white: 'E7 D4 F4 C6' },
        goals: [{ kind: 'five' }],
        solutions: ['E4'],
        wrong: { E1: 'That makes three plus two — the gap at E4 still splits the line.' },
        success: 'Filling the gap joins both halves into five.',
      },
    ],
  },
  {
    id: 'capturing',
    title: 'Liberties and capturing',
    summary: 'Take away the last liberty to capture a stone.',
    intro: [
      'The empty points directly next to a stone — up, down, left and right — are its liberties. Diagonal points don’t count.',
      'When you fill the last liberty of an opponent’s stone, it is captured and removed from the board.',
    ],
    exercises: [
      {
        id: 'single',
        prompt: 'The white stone on E5 has only one liberty left. Capture it.',
        setup: { size: S, black: 'E4 D5 F5', white: 'E5 G7' },
        goals: [{ kind: 'capture', stones: 'E5' }],
        solutions: ['E6'],
        marks: [{ points: 'E5', kind: 'triangle' }],
        success: 'Captured! The white stone is removed and counts as one capture for Black.',
      },
      {
        id: 'edge',
        prompt: 'On the edge a stone has only three liberties. Capture the white stone.',
        setup: { size: S, black: 'D1 F1', white: 'E1 C4' },
        goals: [{ kind: 'capture', stones: 'E1' }],
        solutions: ['E2'],
        success: 'Stones on the edge are easier to capture.',
      },
      {
        id: 'corner',
        prompt: 'In the corner a stone has just two liberties. Capture it.',
        setup: { size: S, black: 'H9', white: 'J9 F7' },
        goals: [{ kind: 'capture', stones: 'J9' }],
        solutions: ['J8'],
        success: 'Two black stones were enough to capture in the corner.',
      },
    ],
  },
  {
    id: 'groups',
    title: 'Capturing groups',
    summary: 'Connected stones share their liberties.',
    intro: [
      'Stones of the same color that touch along the lines form a group. A group shares its liberties and lives or dies together.',
      'To capture a group, fill every one of its liberties.',
    ],
    exercises: [
      {
        id: 'two',
        prompt: 'The two white stones have one liberty left. Capture both.',
        setup: { size: S, black: 'E4 D5 F5 D6 F6', white: 'E5 E6 B8' },
        goals: [{ kind: 'capture', stones: 'E5 E6' }],
        solutions: ['E7'],
        success: 'Both stones are captured with a single move.',
      },
      {
        id: 'edge-group',
        prompt: 'Capture the three white stones on the edge.',
        setup: { size: S, black: 'C1 D2 E2 F2', white: 'D1 E1 F1 G5' },
        goals: [{ kind: 'capture', stones: 'D1 E1 F1' }],
        solutions: ['G1'],
        success: 'Three stones in one go!',
      },
      {
        id: 'count',
        prompt: 'Only one of the two white groups can be captured right now. Count their liberties and capture it.',
        setup: { size: S, black: 'B2 C2 A3 B4 E6 F5 G5 F7 H6', white: 'B3 C3 F6 G6' },
        goals: [{ kind: 'capture', stones: 'F6 G6' }],
        solutions: ['G7'],
        wrong: {
          C4: 'The group on the left still has another liberty at D3, so nothing is captured. Count again.',
          D3: 'The group on the left still has another liberty at C4, so nothing is captured. Count again.',
        },
        success: 'The right-hand group had a single liberty at G7. The left one had two.',
      },
    ],
  },
  {
    id: 'atari',
    title: 'Escaping atari',
    summary: 'Save your stones when they are about to be captured.',
    intro: [
      'A stone or group with only one liberty left is in atari: the opponent can capture it on their next move.',
      'To save it, add a stone that gives it more liberties — or capture one of the stones that surround it.',
    ],
    exercises: [
      {
        id: 'extend',
        prompt: 'Your stone on E5 is in atari. Save it.',
        setup: { size: S, black: 'E5 C7', white: 'E4 D5 F5 G3' },
        goals: [{ kind: 'save', stones: 'E5' }],
        solutions: ['E6'],
        marks: [{ points: 'E5', kind: 'triangle' }],
        success: 'Now your two stones have three liberties together — safe for now.',
      },
      {
        id: 'counter-capture',
        prompt: 'In atari again — but this time running to E6 doesn’t help. Find another way to save E5.',
        setup: { size: S, black: 'E5 D4 F4', white: 'D5 F5 E4 D6 F6' },
        goals: [{ kind: 'save', stones: 'E5' }],
        solutions: ['E3'],
        wrong: { E6: 'After E6 your two stones still have just one liberty (E7). White captures them next move.' },
        marks: [{ points: 'E5', kind: 'triangle' }],
        success: 'Capturing E4 gives your stone a new liberty where the white stone was.',
      },
    ],
  },
  {
    id: 'suicide',
    title: 'No suicide',
    summary: 'You can’t play where your stone would have no liberties — unless it captures.',
    intro: [
      'You may not place a stone where it (and its group) would have no liberties. That would be suicide.',
      'There is an important exception: captures happen first. If your move takes the last liberty of enemy stones, they are removed and your stone gets liberties — so the move is legal.',
    ],
    exercises: [
      {
        id: 'capture-first',
        prompt: 'E5 is surrounded by white stones — yet Black can play there. Capture all four white stones.',
        setup: { size: S, black: 'C5 D4 D6 E3 F4 G5 F6 E7', white: 'D5 E4 F5 E6' },
        goals: [{ kind: 'capture', stones: 'D5 E4 F5 E6' }],
        solutions: ['E5'],
        success: 'Captures are resolved before liberties are checked, so E5 is legal and takes four stones.',
      },
      {
        id: 'outside-first',
        prompt: 'Put the white group in the corner in atari. Careful: one of its liberties is off-limits for now.',
        setup: { size: S, black: 'A3 B3 C2 F6', white: 'A2 B2 B1 E7' },
        goals: [{ kind: 'atari', stones: 'B2' }],
        solutions: ['C1'],
        wrong: { A1: 'A1 would have no liberties and captures nothing — that is suicide. Fill the outside liberty first.' },
        success: 'Now White’s only liberty is A1 — and White can’t fill it without committing suicide.',
      },
      {
        id: 'inside-last',
        prompt: 'White played elsewhere. Now finish the job: capture the three white stones.',
        setup: { size: S, black: 'A3 B3 C2 C1 F6', white: 'A2 B2 B1 E7 G4' },
        goals: [{ kind: 'capture', stones: 'A2 B2 B1' }],
        solutions: ['A1'],
        success: 'A1 takes White’s last liberty, so it captures instead of being suicide.',
      },
    ],
  },
  {
    id: 'five-beats-suicide',
    title: 'Five beats suicide',
    summary: 'A move that makes five wins even with no liberties.',
    intro: [
      'There is one more exception to the suicide rule: a move that completes five in a row is always legal and wins at once — even if the stone would have no liberties.',
    ],
    exercises: [
      {
        id: 'surrounded',
        prompt: 'F6 is completely surrounded by white stones. Play there anyway.',
        setup: { size: S, black: 'B2 C3 D4 E5', white: 'A1 F5 F7 E6 G6' },
        goals: [{ kind: 'five' }],
        solutions: ['F6'],
        marks: [{ points: 'F6', kind: 'circle' }],
        success: 'No liberties, nothing captured — but five in a row wins, so the move stands.',
      },
      {
        id: 'in-atari',
        prompt: 'Your row on the bottom edge is in atari: White threatens to capture five stones at A1. It’s your move.',
        setup: { size: S, black: 'B1 C1 D1 E1 C2', white: 'A2 B2 D2 E2 C3 F1 G6' },
        goals: [{ kind: 'five' }],
        solutions: ['A1'],
        success: 'A1 has no liberties — but it completes five and wins before White can capture.',
      },
    ],
  },
  {
    id: 'ko',
    title: 'Ko',
    summary: 'You can’t retake a single stone immediately.',
    intro: [
      'When a single stone captures a single stone, the opponent could take straight back — and the two players could repeat forever. So the immediate recapture is forbidden. This is called ko.',
      'You must play somewhere else first. A strong idea is a threat your opponent has to answer; then you may retake the ko.',
    ],
    exercises: [
      {
        id: 'threat',
        prompt: 'White just captured at E5. You can’t retake at D5 this turn (marked). Make a threat White must answer instead.',
        setup: { size: S, black: 'E6 D5 F5 E4 B8 C8 D8', white: 'D6 C5 D4 A8 G3', toMove: 'white', moves: 'E5' },
        goals: [{ kind: 'threat', count: 1 }],
        solutions: ['E8', 'F8'],
        wrong: { D5: 'Ko! You may not retake at once. Play a threat elsewhere first.' },
        success: 'Now Black threatens five on the top row. White has to block it…',
      },
      {
        id: 'retake',
        prompt: 'White blocked your four at F8. The ko is no longer forbidden — retake it.',
        setup: { size: S, black: 'E6 D5 F5 E4 B8 C8 D8', white: 'D6 C5 D4 A8 G3', toMove: 'white', moves: 'E5 E8 F8' },
        goals: [{ kind: 'capture', stones: 'E5' }],
        solutions: ['D5'],
        success: 'You retook the ko. Now it is White who must play elsewhere before taking back.',
      },
    ],
  },
  {
    id: 'threats',
    title: 'Threats and blocks',
    summary: 'Stop your opponent’s four — and make one they can’t stop.',
    intro: [
      'Four stones with an empty point that completes five is a threat: if it isn’t answered, it wins next move. Always check your opponent’s threats first.',
      'A four that is open at both ends threatens five in two places. One move can only block one of them.',
    ],
    exercises: [
      {
        id: 'block',
        prompt: 'White has four in a row. Stop it.',
        setup: { size: S, black: 'B3 D4 E5', white: 'C3 D3 E3 F3', toMove: 'black' },
        goals: [{ kind: 'block' }],
        solutions: ['G3'],
        success: 'Blocked. Both ends of White’s row are now covered.',
      },
      {
        id: 'block-gap',
        prompt: 'White’s diagonal has a gap. Find the only point that stops five.',
        setup: { size: S, black: 'D5 F3 B5', white: 'C2 D3 F5 G6' },
        goals: [{ kind: 'block' }],
        solutions: ['E4'],
        wrong: { H7: 'White can still fill the gap at E4: C2 D3 E4 F5 G6 is five.' },
        success: 'Filling the gap breaks the line for good.',
      },
      {
        id: 'open-four',
        prompt: 'Your turn to attack. Make a four that White can’t block with one move.',
        setup: { size: S, black: 'D5 E5 F5 C8', white: 'D4 E6 G3 B7' },
        goals: [{ kind: 'threat', count: 2 }],
        solutions: ['C5', 'G5'],
        success: 'An open four: Black threatens five at both ends and White can only block one.',
      },
    ],
  },
  {
    id: 'breaking-lines',
    title: 'Captures break lines',
    summary: 'The key idea of Go in Row: capture a stone to break a line.',
    intro: [
      'Here is what makes Go in Row different from ordinary five in a row: a captured stone leaves the board — and the line it belonged to is broken.',
      'Diagonal lines are especially fragile: their stones don’t touch along the lines, so each one can be captured on its own. Even an “unstoppable” open four can be defused.',
    ],
    exercises: [
      {
        id: 'defuse',
        prompt: 'White has an open four on the diagonal — blocking one end is not enough. Find the move that stops both threats.',
        setup: { size: S, black: 'E4 E6 D5', white: 'C3 D4 E5 F6' },
        goals: [{ kind: 'block' }],
        solutions: ['F5'],
        wrong: {
          B2: 'White still completes five at the other end, G7. Look for a stone you can capture.',
          G7: 'White still completes five at the other end, B2. Look for a stone you can capture.',
        },
        success: 'Capturing E5 breaks the line — and White can’t refill E5, it would be suicide.',
      },
      {
        id: 'right-stone',
        prompt: 'Two white stones are in atari. Capture the one that matters.',
        setup: { size: S, black: 'B3 C2 C4 G2 H3 G4', white: 'B2 C3 D4 E5 G3' },
        goals: [{ kind: 'block' }],
        solutions: ['D3'],
        wrong: { F3: 'That captures a stone, but not one from the line: White still makes five at A1 or F6.' },
        success: 'C3 was holding White’s line together. Without it, White has nothing.',
      },
    ],
  },
  {
    id: 'capture-to-win',
    title: 'Capture to win',
    summary: 'Clear the way for your own five.',
    intro: [
      'Captures help the attacker too. If a stone blocks your line and you can capture it, the point becomes empty again — and if it is surrounded by your stones, your opponent can’t play back there.',
    ],
    exercises: [
      {
        id: 'clear',
        prompt: 'White blocks both ends of your four, but the stone on G5 is in atari. Capture it.',
        setup: { size: S, black: 'C5 D5 E5 F5 G4 G6', white: 'B5 G5 D7 E3' },
        goals: [{ kind: 'capture', stones: 'G5' }],
        solutions: ['H5'],
        marks: [{ points: 'G5', kind: 'triangle' }],
        success: 'G5 is empty again and Black threatens five there. White can’t refill it: it would be suicide.',
      },
      {
        id: 'finish',
        prompt: 'White could not defend G5. Finish the game.',
        setup: { size: S, black: 'C5 D5 E5 F5 G4 G6', white: 'B5 G5 D7 E3', moves: 'H5 C7' },
        goals: [{ kind: 'five' }],
        solutions: ['G5'],
        success: 'Five in a row. You have learned the rules — time to play a real game!',
      },
    ],
  },
];

export function findLesson(id: string | undefined): Lesson | undefined {
  return LESSONS.find((l) => l.id === id);
}

/** Progress key of an exercise. */
export function exerciseKey(lesson: Lesson, exercise: Exercise): string {
  return `${lesson.id}/${exercise.id}`;
}

export const TOTAL_EXERCISES = LESSONS.reduce((n, l) => n + l.exercises.length, 0);

/** Starting position of an exercise. */
export function exerciseStart(ex: Exercise) {
  return buildPosition(ex.setup);
}
