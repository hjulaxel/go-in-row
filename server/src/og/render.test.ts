/**
 * Link-preview pictures: the PNG encoder, the rasterizer's coverage, the
 * board drawing (checked pixel by pixel against the Wood theme's colours)
 * and the picture cache.
 */
import { describe, expect, it } from 'vitest';
import { fromCoord, replay } from '@gir/shared';
import { drawBoard, IMAGE_HEIGHT, IMAGE_WIDTH, pointCentre, renderBoardPng } from './board';
import { LruCache } from './cache';
import { SHOWCASE_MOVES } from './images';
import { crc32, encodePng } from './png';
import { Canvas, hex } from './raster';
import { decodePng, pixel, PNG_SIGNATURE, pngSize } from './testkit';

const pt = (c: string) => fromCoord(c)!;
const brightness = ([r, g, b]: number[]) => (r + g + b) / 3;
const near = (a: readonly number[], b: readonly number[], tol = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

describe('PNG encoder', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    expect(crc32(Buffer.from('IEND'))).toBe(0xae426082);
  });

  it('writes a valid 8-bit RGB PNG that decodes to the same pixels', () => {
    const w = 37;
    const h = 11;
    const rgb = new Uint8Array(w * h * 3).map((_, i) => (i * 37 + (i >> 5) * 11) & 0xff);
    const png = encodePng(w, h, rgb);
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(png.toString('latin1', 12, 16)).toBe('IHDR');
    expect(pngSize(png)).toEqual({ width: w, height: h });
    const img = decodePng(png);
    expect(img.chunks).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(Buffer.from(img.rgb).equals(Buffer.from(rgb))).toBe(true);
  });

  it('refuses pixel data of the wrong size', () => {
    expect(() => encodePng(2, 2, new Uint8Array(11))).toThrow();
    expect(() => encodePng(0, 2, new Uint8Array(0))).toThrow();
  });
});

describe('rasterizer', () => {
  it('covers a circle with about its area, anti-aliased at the edge', () => {
    const c = new Canvas(40, 40, [0, 0, 0]);
    c.circle(20.3, 19.7, 10, [255, 255, 255]);
    const rgb = c.toRgb8();
    let area = 0;
    let partial = 0;
    for (let i = 0; i < rgb.length; i += 3) {
      area += rgb[i] / 255;
      if (rgb[i] > 0 && rgb[i] < 255) partial++;
    }
    expect(area).toBeCloseTo(Math.PI * 100, -1);
    expect(partial).toBeGreaterThan(40);
  });

  it('gives axis-aligned rectangles their exact coverage', () => {
    const c = new Canvas(4, 1, [0, 0, 0]);
    c.rect(0.5, 0, 2.25, 1, [200, 200, 200]);
    expect([...c.toRgb8()].filter((_, i) => i % 3 === 0)).toEqual([100, 200, 50, 0]);
  });

  it('stamps sprites with their transparency', () => {
    const sprite = new Canvas(2, 1);
    sprite.blend(0, 0, [255, 0, 0], 1);
    sprite.blend(1, 0, [255, 0, 0], 0.5);
    const c = new Canvas(3, 1, [0, 0, 255]);
    c.draw(sprite, 1, 0);
    expect([...c.toRgb8()]).toEqual([0, 0, 255, 255, 0, 0, 128, 0, 128]);
  });
});

describe('board pictures', () => {
  const WOOD = hex('#dcb35c');

  it('draws an empty Wood board centred on the dark page', () => {
    const img = decodePng(renderBoardPng({ board: new Array(169).fill(0) }));
    expect([img.width, img.height]).toEqual([IMAGE_WIDTH, IMAGE_HEIGHT]);
    expect([IMAGE_WIDTH, IMAGE_HEIGHT]).toEqual([1200, 630]);
    const [x, y] = pointCentre(pt('B12'));
    expect(near(pixel(img, x + 22, y + 22), WOOD)).toBe(true); // middle of a square
    expect(brightness(pixel(img, x, y))).toBeLessThan(90); // a grid line crossing
    expect(brightness(pixel(img, 30, 30))).toBeLessThan(40); // the page around the board
    // The board is centred, with the same margin left and right.
    const row = Math.round(y + 22);
    const firstWood = [...Array(IMAGE_WIDTH).keys()].find((px) => near(pixel(img, px, row), WOOD, 10))!;
    const lastWood = [...Array(IMAGE_WIDTH).keys()].reverse().find((px) => near(pixel(img, px, row), WOOD, 10))!;
    expect(Math.abs(firstWood - (IMAGE_WIDTH - 1 - lastWood))).toBeLessThanOrEqual(1);
  });

  it('draws shaded stones, the last move and a winning five', () => {
    const { positions } = replay(['G7', 'G8', 'H7', 'H8', 'J7', 'J8', 'K7', 'K8', 'L7']);
    const pos = positions[positions.length - 1];
    expect(pos.outcome?.line).toHaveLength(5);
    const img = decodePng(renderBoardPng({ board: pos.board, lastMove: pos.lastMove, winLine: pos.outcome!.line }));

    // A white stone: light, brighter at its upper left than at its lower right (the gradient's light).
    const [wx, wy] = pointCentre(pt('H8'));
    expect(brightness(pixel(img, wx, wy))).toBeGreaterThan(200);
    expect(brightness(pixel(img, wx - 8, wy - 8))).toBeGreaterThan(brightness(pixel(img, wx + 14, wy + 12)));
    // A black stone off the winning line: dark.
    const [bx, by] = pointCentre(pt('G7'));
    expect(brightness(pixel(img, bx, by + 12))).toBeLessThan(60);
    // The winning line, in the site's accent (teal), between two of its stones.
    const [lx, ly] = pointCentre(pt('H7'));
    const [r, g, b] = pixel(img, lx + 22, ly);
    expect(g).toBeGreaterThan(r + 60);
    expect(b).toBeGreaterThan(r + 60);
    // The last move's ring: light on a black stone, 0.2 of a step from its centre.
    const [mx, my] = pointCentre(pt('L7'));
    expect(brightness(pixel(img, mx, my - 8.8))).toBeGreaterThan(200);
    // An empty point far away: plain wood.
    const [ex, ey] = pointCentre(pt('B2'));
    expect(near(pixel(img, ex + 22, ey + 22), WOOD)).toBe(true);
  });

  it('does not mark a last move that is no longer on the board', () => {
    const empty = new Array(169).fill(0);
    expect(Buffer.from(drawBoard({ board: empty, lastMove: 40 })).equals(Buffer.from(drawBoard({ board: empty })))).toBe(true);
  });

  it('only draws 13 × 13 boards', () => {
    expect(() => drawBoard({ board: new Array(81).fill(0) })).toThrow();
  });

  it('shows a won game on the site picture', () => {
    const { positions, error } = replay(SHOWCASE_MOVES);
    expect(error).toBeNull();
    const last = positions[positions.length - 1];
    expect(last.outcome).toMatchObject({ winner: 'black', reason: 'five' });
    expect(last.captures.black).toBe(1);
  });
});

describe('picture cache', () => {
  const buf = (n: number) => Buffer.alloc(n);

  it('evicts the least recently used entry past the count', () => {
    const c = new LruCache(2, 1000);
    c.set('a', buf(1));
    c.set('b', buf(1));
    c.get('a');
    c.set('c', buf(1));
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBeDefined();
    expect(c.get('c')).toBeDefined();
  });

  it('keeps the total size under its budget', () => {
    const c = new LruCache(100, 10);
    c.set('a', buf(4));
    c.set('b', buf(4));
    c.set('c', buf(4));
    expect(c.size).toBe(2);
    expect(c.bytes).toBe(8);
    expect(c.get('a')).toBeUndefined();
    c.set('huge', buf(11));
    expect(c.get('huge')).toBeUndefined();
    c.set('b', buf(1));
    expect(c.bytes).toBe(5);
  });
});
