/**
 * The link-preview picture: a board position on the site's default Wood
 * board, 1200 × 630 (the size Open Graph and X large cards expect), the
 * board centred so square crops (WhatsApp) keep all of it. No text: the
 * page's title and description carry the words.
 *
 * Colours and proportions follow client/src/components/board/Board.tsx and
 * Board.module.css (Wood theme, without coordinates), scaled so one grid
 * step is 44 px with the lines on pixel centres. Every point then sits at
 * the same sub-pixel offset, so the empty board and one sprite per stone
 * colour are drawn once and reused: a picture is a copy plus a stamp per
 * stone.
 */
import { BOARD_SIZE, type Stone } from '@gir/shared';
import { encodePng } from './png';
import { Canvas, hex, radialGradient, type Rgb } from './raster';

export const IMAGE_WIDTH = 1200;
export const IMAGE_HEIGHT = 630;

const SIZE = BOARD_SIZE;
/** One grid step in pixels (the board's unit in Board.tsx). */
const UNIT = 44;
/** Board margin outside the outer lines, without coordinates (Board.tsx `m`). */
const MARGIN = 0.6;

const PAGE_BG = hex('#0b1416'); // --bg (dark scheme, the default)
/** A little light behind the board, the colour of the page's top glow (--page-glow). */
const PAGE_GLOW = hex('#0e272c');
const WOOD = hex('#dcb35c');
const INK = hex('#2b2116');
const LINE_OPACITY = 0.85;
/** Board.module.css draws lines 0.035 wide; a little heavier here, as previews are shown small. */
const LINE_WIDTH = 0.04;
const STONE_R = 0.47;
const WIN = hex('#5cc3d6'); // --board-win: --accent (dark scheme)
const BLACK_STOPS = [
  [0, hex('#6e6e6e')],
  [0.45, hex('#262626')],
  [1, hex('#060606')],
] as const;
const WHITE_STOPS = [
  [0, hex('#ffffff')],
  [0.5, hex('#efece3')],
  [1, hex('#bcb6a4')],
] as const;
const ON_BLACK = hex('#f4f4f4');
const ON_WHITE = hex('#1a1a1a');
const SHADOW: Rgb = [0, 0, 0];

/** Grid origin: the top-left point's centre (a pixel centre). */
const GX = Math.round(IMAGE_WIDTH / 2 - ((SIZE - 1) * UNIT) / 2) + 0.5;
const GY = Math.round(IMAGE_HEIGHT / 2 - ((SIZE - 1) * UNIT) / 2) + 0.5;

/** Pixel centre of board point `i` in the picture. */
export function pointCentre(i: number): [number, number] {
  const x = i % SIZE;
  return [GX + x * UNIT, GY + ((i - x) / SIZE) * UNIT];
}

export interface BoardPicture {
  /** SIZE × SIZE points (13 × 13): 0 empty, 1 black, 2 white. */
  board: readonly Stone[];
  /** Marked with a small ring, like the site's last-move marker. */
  lastMove?: number | null;
  /** Winning row, cells in order along the line. */
  winLine?: readonly number[] | null;
}

function hoshi(): number[] {
  const pts = [3, SIZE - 4];
  return [...pts.flatMap((y) => pts.map((x) => y * SIZE + x)), ((SIZE - 1) / 2) * SIZE + (SIZE - 1) / 2];
}

/** The page background and the empty board. */
function drawEmpty(): Canvas {
  const c = new Canvas(IMAGE_WIDTH, IMAGE_HEIGHT, PAGE_BG);
  const cx = IMAGE_WIDTH / 2;
  const cy = IMAGE_HEIGHT / 2;
  const glow = IMAGE_WIDTH * 0.62;
  c.circle(cx, cy, glow, radialGradient(cx, cy, glow, [
    [0, PAGE_GLOW],
    [1, PAGE_BG],
  ]));

  const edge = MARGIN * UNIT;
  const far = (SIZE - 1) * UNIT;
  const [x0, y0, x1, y1] = [GX - edge, GY - edge, GX + far + edge, GY + far + edge];
  const corner = 3; // border-radius: 3px on the board's box
  c.shadow(x0, y0 + 3, x1, y1 + 3, corner, 14, SHADOW, 0.55); // box-shadow: 0 3px 14px rgba(0,0,0,.55)
  c.roundRect(x0, y0, x1, y1, corner, WOOD);

  const half = (LINE_WIDTH * UNIT) / 2;
  for (let i = 0; i < SIZE; i++) {
    c.rect(GX - half, GY + i * UNIT - half, GX + far + half, GY + i * UNIT + half, INK, LINE_OPACITY);
    c.rect(GX + i * UNIT - half, GY - half, GX + i * UNIT + half, GY + far + half, INK, LINE_OPACITY);
  }
  for (const i of hoshi()) {
    const [x, y] = pointCentre(i);
    c.circle(x, y, 0.1 * UNIT, INK);
  }
  return c;
}

/** A stone with its shadow, as a sprite; `offset` = where the point's pixel goes. */
interface StoneSprite {
  canvas: Canvas;
  offset: number;
}

function drawStone(stone: 1 | 2): StoneSprite {
  const r = STONE_R * UNIT;
  const offset = Math.ceil(r) + 1;
  const side = 2 * offset + 4; // room for the shadow below and to the right
  const c = new Canvas(side, side);
  // The point's centre in sprite pixels: same sub-pixel position as on the board (.5).
  const x = offset + 0.5;
  const y = offset + 0.5;
  c.circle(x + 0.05 * UNIT, y + 0.07 * UNIT, r, SHADOW, 0.32);
  // radialGradient cx=35% cy=30% r=75% of the stone's bounding box (Board.tsx)
  c.circle(x, y, r, radialGradient(x - 0.3 * r, y - 0.4 * r, 1.5 * r, stone === 1 ? BLACK_STOPS : WHITE_STOPS));
  return { canvas: c, offset };
}

let parts: { empty: Canvas; stones: Record<1 | 2, StoneSprite> } | null = null;

/** The reusable parts, drawn on first use. */
function boardParts() {
  parts ??= { empty: drawEmpty(), stones: { 1: drawStone(1), 2: drawStone(2) } };
  return parts;
}

/** Draw the position; returns the RGB pixels (IMAGE_WIDTH × IMAGE_HEIGHT × 3). */
export function drawBoard(pic: BoardPicture): Uint8Array {
  if (pic.board.length !== SIZE * SIZE) throw new Error('Board pictures are 13 × 13');
  const { empty, stones } = boardParts();
  const c = empty.clone();

  // In board order, each stone after its shadow, as the SVG draws them.
  pic.board.forEach((s, i) => {
    if (s !== 1 && s !== 2) return;
    const sprite = stones[s];
    const [x, y] = pointCentre(i);
    c.draw(sprite.canvas, Math.floor(x) - sprite.offset, Math.floor(y) - sprite.offset);
  });

  const line = pic.winLine;
  if (line && line.length > 1) {
    const [x1, y1] = pointCentre(line[0]);
    const [x2, y2] = pointCentre(line[line.length - 1]);
    c.segment(x1, y1, x2, y2, 0.16 * UNIT, WIN, 0.85);
  }

  const last = pic.lastMove ?? null;
  if (last !== null && pic.board[last]) {
    const [x, y] = pointCentre(last);
    c.ring(x, y, 0.2 * UNIT, 0.075 * UNIT, pic.board[last] === 1 ? ON_BLACK : ON_WHITE);
  }
  return c.toRgb8();
}

/** The position as a PNG file. */
export function renderBoardPng(pic: BoardPicture): Buffer {
  return encodePng(IMAGE_WIDTH, IMAGE_HEIGHT, drawBoard(pic));
}
