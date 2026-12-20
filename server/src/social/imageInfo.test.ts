import { describe, expect, it } from 'vitest';
import { sampleImage } from '../testing/sampleImages';
import { imageInfo } from './imageInfo';

describe('imageInfo', () => {
  it('reads the type and size of PNG, JPEG and every kind of WebP', () => {
    expect(imageInfo(sampleImage('png'))).toEqual({ mime: 'image/png', width: 40, height: 30 });
    expect(imageInfo(sampleImage('jpeg'))).toEqual({ mime: 'image/jpeg', width: 40, height: 30 });
    expect(imageInfo(sampleImage('webpLossy'))).toEqual({ mime: 'image/webp', width: 40, height: 30 });
    expect(imageInfo(sampleImage('webpLossless'))).toEqual({ mime: 'image/webp', width: 40, height: 30 });
    expect(imageInfo(sampleImage('webpExtended'))).toEqual({ mime: 'image/webp', width: 40, height: 30 });
  });

  it('rejects other files and broken headers', () => {
    expect(imageInfo(Buffer.from('GIF89a\x28\x00\x1e\x00', 'latin1'))).toBeNull();
    expect(imageInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(imageInfo(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(imageInfo(Buffer.alloc(0))).toBeNull();
    // Cut short: a PNG signature without its header chunk, a JPEG without a frame header.
    expect(imageInfo(sampleImage('png').subarray(0, 12))).toBeNull();
    expect(imageInfo(sampleImage('jpeg').subarray(0, 20))).toBeNull();
    expect(imageInfo(sampleImage('webpLossy').subarray(0, 24))).toBeNull();
  });

  it('reports the size a header claims, so huge pictures can be refused', () => {
    const png = Buffer.from(sampleImage('png'));
    png.writeUInt32BE(20000, 16);
    png.writeUInt32BE(20000, 20);
    expect(imageInfo(png)).toEqual({ mime: 'image/png', width: 20000, height: 20000 });
  });
});
