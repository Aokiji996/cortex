// Pictures the tests put in review: PNGs written here, whole, cut short, or of one flat colour.
import { crc32, deflateSync } from 'node:zlib';

const chunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  len.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
};

/** A PNG of `w` by `h` pixels (RGBA, 8 bits), each pixel's colour from `at`. */
export function pngOf(w: number, h: number, at: (x: number, y: number) => [number, number, number, number?]): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4);
  head[8] = 8; head[9] = 6; head[10] = 0; head[11] = 0; head[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = at(x, y), i = y * (1 + w * 4) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A chart-like picture: a light ground, a blue bar of height `bar` (0..1), a red dot at `dot`. */
export const chart = (bar: number, dot: [number, number] = [0.7, 0.3], w = 320, h = 200): Buffer =>
  pngOf(w, h, (x, y) => {
    if (Math.hypot(x - dot[0] * w, y - dot[1] * h) < 8) return [220, 40, 40];
    if (x > w * 0.2 && x < w * 0.35 && y > h * (1 - bar)) return [40, 90, 200];
    return [245, 245, 240];
  });

/** A PNG cut short: its first `keep` share of bytes, no end chunk. */
export const cut = (png: Buffer, keep = 0.6): Buffer => png.subarray(0, Math.floor(png.length * keep));

/** A PNG of one flat colour. */
export const flatPng = (w = 120, h = 80): Buffer => pngOf(w, h, () => [200, 200, 200]);
