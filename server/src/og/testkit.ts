/**
 * Test helpers (not used by production code): read back the PNGs that
 * png.ts writes (8-bit RGB, any filter), checking every chunk's CRC.
 */
import { inflateSync } from 'node:zlib';
import { crc32 } from './png';

export interface DecodedPng {
  width: number;
  height: number;
  rgb: Uint8Array;
  chunks: string[];
}

export const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function decodePng(buf: Uint8Array): DecodedPng {
  const b = Buffer.from(buf);
  if (!PNG_SIGNATURE.every((v, i) => b[i] === v)) throw new Error('Not a PNG');
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  const chunks: string[] = [];
  while (at < b.length) {
    const len = b.readUInt32BE(at);
    const type = b.toString('latin1', at + 4, at + 8);
    const data = b.subarray(at + 8, at + 8 + len);
    if (crc32(b.subarray(at + 4, at + 8 + len)) !== b.readUInt32BE(at + 8 + len)) throw new Error(`Bad CRC in ${type}`);
    chunks.push(type);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 2 || data[12] !== 0) throw new Error('Not 8-bit RGB');
    } else if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 3;
  const rgb = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? rgb[y * stride + i - 3] : 0;
      const up = y > 0 ? rgb[(y - 1) * stride + i] : 0;
      const c = y > 0 && i >= 3 ? rgb[(y - 1) * stride + i - 3] : 0;
      let pred = 0;
      if (type === 1) pred = a;
      else if (type === 2) pred = up;
      else if (type === 3) pred = (a + up) >> 1;
      else if (type === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      rgb[y * stride + i] = (row[i] + pred) & 0xff;
    }
  }
  return { width, height, rgb, chunks };
}

/** The [r, g, b] of pixel (x, y). */
export function pixel(img: DecodedPng, x: number, y: number): [number, number, number] {
  const k = (Math.floor(y) * img.width + Math.floor(x)) * 3;
  return [img.rgb[k], img.rgb[k + 1], img.rgb[k + 2]];
}

/** Width and height from a PNG's IHDR, without decoding. */
export function pngSize(buf: Uint8Array): { width: number; height: number } {
  const b = Buffer.from(buf);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
