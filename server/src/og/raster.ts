/**
 * A tiny anti-aliased rasterizer for the link-preview pictures: rectangles,
 * rounded rectangles, circles, rings, thick lines with round ends and soft
 * shadows, painted "source over" (sRGB values, as browsers blend).
 *
 * Edges are anti-aliased from each shape's signed distance at the pixel
 * centre (coverage = ½ − distance, clamped), which matches a one-pixel box
 * filter on straight and gently curved edges. Axis-aligned rectangles get
 * their exact pixel coverage instead, so thin grid lines stay crisp.
 *
 * Pixels are stored premultiplied (RGBA), so a canvas can also be a
 * transparent sprite that is stamped onto another one (`draw`).
 */

/** Red, green, blue, 0–255. */
export type Rgb = readonly [number, number, number];
/** A flat colour, or a colour per point (gradients). */
export type Paint = Rgb | ((x: number, y: number) => Rgb);

/** `#rrggbb` → Rgb. */
export function hex(color: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) throw new Error(`Bad colour ${color}`);
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Length of the overlap of [a0, a1] and [b0, b1]. */
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

export class Canvas {
  /** width × height × RGBA, premultiplied, 0–255 (not rounded until toRgb8). */
  readonly data: Float32Array;

  /** Without a background the canvas starts transparent (a sprite). */
  constructor(
    readonly width: number,
    readonly height: number,
    background?: Rgb,
  ) {
    this.data = new Float32Array(width * height * 4);
    if (background) {
      for (let k = 0; k < this.data.length; k += 4) {
        this.data[k] = background[0];
        this.data[k + 1] = background[1];
        this.data[k + 2] = background[2];
        this.data[k + 3] = 255;
      }
    }
  }

  /** A copy of this canvas. */
  clone(): Canvas {
    const c = new Canvas(this.width, this.height);
    c.data.set(this.data);
    return c;
  }

  /** Paint pixel (px, py) with `color` at `alpha` (0–1), source over. */
  blend(px: number, py: number, color: Rgb, alpha: number): void {
    if (alpha <= 0) return;
    const k = (py * this.width + px) * 4;
    const d = this.data;
    const keep = 1 - alpha;
    d[k] = color[0] * alpha + d[k] * keep;
    d[k + 1] = color[1] * alpha + d[k + 1] * keep;
    d[k + 2] = color[2] * alpha + d[k + 2] * keep;
    d[k + 3] = 255 * alpha + d[k + 3] * keep;
  }

  /** Stamp `sprite` with its top-left corner at pixel (x, y), source over. */
  draw(sprite: Canvas, x: number, y: number): void {
    const s = sprite.data;
    const d = this.data;
    for (let sy = 0; sy < sprite.height; sy++) {
      const py = y + sy;
      if (py < 0 || py >= this.height) continue;
      for (let sx = 0; sx < sprite.width; sx++) {
        const px = x + sx;
        if (px < 0 || px >= this.width) continue;
        const j = (sy * sprite.width + sx) * 4;
        const a = s[j + 3];
        if (a <= 0) continue;
        const k = (py * this.width + px) * 4;
        const keep = 1 - a / 255;
        d[k] = s[j] + d[k] * keep;
        d[k + 1] = s[j + 1] + d[k + 1] * keep;
        d[k + 2] = s[j + 2] + d[k + 2] * keep;
        d[k + 3] = a + d[k + 3] * keep;
      }
    }
  }

  /** Every pixel of the box (clipped to the canvas), with its centre. */
  private each(x0: number, y0: number, x1: number, y1: number, fn: (px: number, py: number, cx: number, cy: number) => void): void {
    const ax = Math.max(0, Math.floor(x0));
    const ay = Math.max(0, Math.floor(y0));
    const bx = Math.min(this.width, Math.ceil(x1));
    const by = Math.min(this.height, Math.ceil(y1));
    for (let py = ay; py < by; py++) {
      for (let px = ax; px < bx; px++) fn(px, py, px + 0.5, py + 0.5);
    }
  }

  /** Fill a shape given by its signed distance (pixels, negative inside) within a bounding box. */
  private fillShape(x0: number, y0: number, x1: number, y1: number, distance: (x: number, y: number) => number, paint: Paint, alpha: number): void {
    this.each(x0 - 1, y0 - 1, x1 + 1, y1 + 1, (px, py, cx, cy) => {
      const cover = clamp01(0.5 - distance(cx, cy));
      if (cover <= 0) return;
      this.blend(px, py, typeof paint === 'function' ? paint(cx, cy) : paint, cover * alpha);
    });
  }

  /** Axis-aligned rectangle [x0, x1] × [y0, y1] with exact edge coverage. */
  rect(x0: number, y0: number, x1: number, y1: number, color: Rgb, alpha = 1): void {
    this.each(x0, y0, x1, y1, (px, py) => {
      const cover = overlap(px, px + 1, x0, x1) * overlap(py, py + 1, y0, y1);
      this.blend(px, py, color, cover * alpha);
    });
  }

  /** Rectangle with rounded corners of `radius`. */
  roundRect(x0: number, y0: number, x1: number, y1: number, radius: number, paint: Paint, alpha = 1): void {
    this.fillShape(x0, y0, x1, y1, roundRectDistance(x0, y0, x1, y1, radius), paint, alpha);
  }

  /** A soft shadow of a rounded rectangle, fading out over `blur` pixels past its edge. */
  shadow(x0: number, y0: number, x1: number, y1: number, radius: number, blur: number, color: Rgb, alpha: number): void {
    const distance = roundRectDistance(x0, y0, x1, y1, radius);
    this.each(x0 - blur, y0 - blur, x1 + blur, y1 + blur, (px, py, cx, cy) => {
      // Smoothstep from full strength half a blur inside the edge to nothing a blur outside: close to a Gaussian's look.
      const t = clamp01((distance(cx, cy) + blur / 2) / (1.5 * blur));
      this.blend(px, py, color, alpha * (1 - t * t * (3 - 2 * t)));
    });
  }

  circle(cx: number, cy: number, r: number, paint: Paint, alpha = 1): void {
    this.fillShape(cx - r, cy - r, cx + r, cy + r, (x, y) => Math.hypot(x - cx, y - cy) - r, paint, alpha);
  }

  /** Circle outline: `width` wide, centred on radius `r`. */
  ring(cx: number, cy: number, r: number, width: number, color: Rgb, alpha = 1): void {
    const outer = r + width / 2;
    this.fillShape(cx - outer, cy - outer, cx + outer, cy + outer, (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - width / 2, color, alpha);
  }

  /** Line from (x1, y1) to (x2, y2), `width` wide, with round ends. */
  segment(x1: number, y1: number, x2: number, y2: number, width: number, color: Rgb, alpha = 1): void {
    const h = width / 2;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    const distance = (x: number, y: number) => {
      const t = clamp01(((x - x1) * dx + (y - y1) * dy) / len2);
      return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) - h;
    };
    this.fillShape(Math.min(x1, x2) - h, Math.min(y1, y2) - h, Math.max(x1, x2) + h, Math.max(y1, y2) + h, distance, color, alpha);
  }

  /** The finished picture as 8-bit RGB (an opaque canvas: alpha is dropped). */
  toRgb8(): Uint8Array {
    const n = this.width * this.height;
    const out = new Uint8Array(n * 3);
    const d = this.data;
    for (let i = 0, k = 0, j = 0; i < n; i++, k += 4, j += 3) {
      out[j] = d[k] + 0.5; // Uint8Array truncates, so +0.5 rounds; values stay within 0–255
      out[j + 1] = d[k + 1] + 0.5;
      out[j + 2] = d[k + 2] + 0.5;
    }
    return out;
  }
}

function roundRectDistance(x0: number, y0: number, x1: number, y1: number, radius: number): (x: number, y: number) => number {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const hx = (x1 - x0) / 2 - radius;
  const hy = (y1 - y0) / 2 - radius;
  return (x, y) => {
    const qx = Math.abs(x - cx) - hx;
    const qy = Math.abs(y - cy) - hy;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  };
}

/**
 * An SVG-style radial gradient: colour stops [offset 0–1, colour] from the
 * centre (cx, cy) out to radius r, flat beyond the last stop.
 */
export function radialGradient(cx: number, cy: number, r: number, stops: ReadonlyArray<readonly [number, Rgb]>): (x: number, y: number) => Rgb {
  return (x, y) => {
    const t = Math.hypot(x - cx, y - cy) / r;
    if (t <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      const [o1, c1] = stops[i];
      if (t <= o1) {
        const [o0, c0] = stops[i - 1];
        const f = (t - o0) / (o1 - o0 || 1);
        return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
      }
    }
    return stops[stops.length - 1][1];
  };
}
