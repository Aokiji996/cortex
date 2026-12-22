// Pictures (src/pictures.ts), ported from the old page's tests: which files are pictures and as what
// type, a folder's pictures and the folders that have a grid, the size a header gives, whether the
// bytes are whole (cut short or damaged, their picture data too short), a picture that moves, one
// flat colour, and why a picture could not be drawn, in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { animated, damageKnown, damageOf, flatColour, flatWhy, headerSize, isPicture, isPictureFile, pictureType, TOO_MANY_PIXELS, undrawnShort, undrawnWhy, picturedFolders, picturesIn } from '../../src/pictures.ts';
import type { TreeFile } from '../../src/types.ts';

test('the five pictures the hub reviews; the type their bytes are handed over as; the tree\'s type comes first', () => {
  for (const p of ['a.png', 'b.JPG', 'c.jpeg', 'd.gif', 'e.webp']) assert.equal(isPicture(p), true, p);
  for (const p of ['a.pdf', 'png', 'notes.png.md', '.png', 'x.tiff', 'f.svg', 'g.bmp']) assert.equal(isPicture(p), false, p);
  assert.equal(pictureType('x.jpg'), 'image/jpeg');
  assert.equal(pictureType('figures/plot.svg'), 'image/svg+xml');
  assert.equal(pictureType('x.pt'), 'application/octet-stream');
  assert.equal(isPictureFile({ path: 'a.png', size: 1, modified_at: '', type: 'other' }), false, 'the hub said it is no picture (its bytes are none)');
  assert.equal(isPictureFile({ path: 'a.png', size: 1, modified_at: '' }), true, 'a hub that names no type: by its ending');
});

const file = (path: string, over: Partial<TreeFile> = {}): TreeFile => ({ path, size: 10, modified_at: '2026-12-08T10:00:00.000Z', type: /\.(png|jpe?g|gif|webp)$/.test(path) ? 'image' : 'text', ...over });

test('a folder\'s pictures: in it and deeper, by name with numbers in order; the folders that have a grid, with how many', () => {
  const files = [file('figures/b10.png'), file('figures/b2.png'), file('figures/run/x.gif'), file('figures/notes.md'), file('figures2/y.png'), file('top.png'), file('figures/fake.png', { type: 'other' })];
  assert.deepEqual(picturesIn(files, 'figures').map((f) => f.path), ['figures/b2.png', 'figures/b10.png', 'figures/run/x.gif']);
  assert.deepEqual(picturesIn(files, 'figures/').map((f) => f.path), ['figures/b2.png', 'figures/b10.png', 'figures/run/x.gif']);
  assert.deepEqual(picturesIn(files, '').map((f) => f.path), ['figures/b2.png', 'figures/b10.png', 'figures/run/x.gif', 'figures2/y.png', 'top.png']);
  assert.deepEqual([...picturedFolders(files)].sort(), [['figures', 3], ['figures/run', 1], ['figures2', 1]]);
});

const u8 = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const be32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], le16 = (n: number) => [n & 255, n >>> 8], le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
const PNG = (w: number, h: number) => u8([137, 80, 78, 71, 13, 10, 26, 10], be32(13), 'IHDR', be32(w), be32(h), [8, 6, 0, 0, 0]);

test('the size a picture\'s header gives is read without drawing it: png, gif, bmp, jpeg, webp (three kinds), avif', () => {
  assert.deepEqual(headerSize(PNG(30000, 30000)), { w: 30000, h: 30000 });
  assert.deepEqual(headerSize(u8('GIF89a', le16(640), le16(480), [0, 0, 0])), { w: 640, h: 480 });
  assert.deepEqual(headerSize(u8('BM', le32(0), le32(0), le32(54), le32(40), le32(64), le32(-48 >>> 0), [1, 0, 24, 0])), { w: 64, h: 48 }, 'a top-down bmp has a negative height');
  assert.deepEqual(headerSize(u8([0xff, 0xd8, 0xff, 0xe0], [0, 4, 0, 0], [0xff, 0xc0, 0, 17, 8], [0x0b, 0xb8], [0x0f, 0xa0], [3])), { w: 4000, h: 3000 }, 'a jpeg: the frame after the other segments');
  const riff = (chunk: string, body: number[]) => u8('RIFF', le32(0), 'WEBP', chunk, le32(body.length), body);
  assert.deepEqual(headerSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(800), ...le16(600)])), { w: 800, h: 600 });
  const lw = 1023, lh = 767, bits = (lw - 1) | ((lh - 1) << 14);
  assert.deepEqual(headerSize(riff('VP8L', [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255])), { w: 1023, h: 767 });
  assert.deepEqual(headerSize(riff('VP8X', [0, 0, 0, 0, 0x1f, 0x4e, 0, 0x0f, 0x27, 0])), { w: 20000, h: 10000 });
  assert.deepEqual(headerSize(u8(be32(24), 'ftypavif', be32(0), 'avifmif1', be32(20), 'ispe', be32(0), be32(1920), be32(1080))), { w: 1920, h: 1080 });
  assert.equal(headerSize(u8('not really an avif, only named so')), null);
  assert.equal(headerSize(u8([137, 80, 78, 71])), null, 'cut short before the size');
  assert.equal(headerSize(new Uint8Array(0)), null);
});

// whole pictures of each kind the page reads for damage, made from their structure and their picture data
const chunk = (type: string, data: number[] | Uint8Array) => [...be32(data.length), ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
/** A PNG of w by h pixels, RGBA, of zeros; `rows` of them in its picture data (all by default), `head` its header's last
 *  three bytes (compression, filter, interlace). A picture too large to draw holds data that is not unpacked. */
const pngOf = (w: number, h: number, o: { rows?: number; bytes?: number; interlace?: boolean; before?: number[] } = {}) => {
  const data = w * h > 1e6 ? [120, 156, 1, 2, 3, 4, 5, 6, 7, 8] : deflateSync(Buffer.alloc(o.bytes ?? (o.rows ?? h) * (1 + 4 * w)));
  return u8([137, 80, 78, 71, 13, 10, 26, 10], chunk('IHDR', [...be32(w), ...be32(h), 8, 6, 0, 0, o.interlace ? 1 : 0]), o.before ?? [], chunk('IDAT', data), chunk('IEND', []));
};
const WHOLE_PNG = (w: number, h: number) => pngOf(w, h);
const be16 = (n: number) => [n >>> 8, n & 255];
const seg = (m: number, body: number[]) => [0xff, m, ...be16(body.length + 2), ...body];
const JPEG_HEAD = [0xff, 0xd8, ...seg(0xe0, [...'JFIF'].map((c) => c.charCodeAt(0)).concat([0, 1, 1, 0, 0, 1, 0, 1, 0, 0])), ...seg(0xdb, Array(65).fill(1)),
  ...seg(0xc0, [8, ...be16(120), ...be16(200), 1, 1, 0x11, 0]), ...seg(0xc4, [0, ...Array(16).fill(0)])];
const SCAN = [...seg(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a];
/** A grey JPEG of w by h pixels (multiples of 8), one component, baseline, whose every block is the code 0 of its DC table
 *  (no change) and the code 0 of its AC table (end of block): two bits a block. `blocks`: how many of them its scan holds;
 *  `restart`: a restart marker after every so many blocks. */
const jpegOf = (w: number, h: number, o: { blocks?: number; restart?: number; sof?: number } = {}) => {
  const all = (w / 8) * (h / 8), n = o.blocks ?? all, data: number[] = [];
  let acc = 0, bits = 0, rst = 0;
  const flush = () => { if (bits) { data.push((acc << (8 - bits)) | ((1 << (8 - bits)) - 1)); acc = 0; bits = 0; } };
  for (let k = 0; k < n; k++) {
    if (o.restart && k && k % o.restart === 0) { flush(); data.push(0xff, 0xd0 + (rst++ % 8)); }
    acc = (acc << 2); bits += 2;
    if (bits === 8) { data.push(acc); acc = 0; bits = 0; }
  }
  flush();
  return u8([0xff, 0xd8], seg(0xdb, Array(65).fill(1)), seg(o.sof ?? 0xc0, [8, ...be16(h), ...be16(w), 1, 1, 0x11, 0]),
    seg(0xc4, [0x00, 1, ...Array(15).fill(0), 0]), seg(0xc4, [0x10, 1, ...Array(15).fill(0), 0]), o.restart ? seg(0xdd, be16(o.restart)) : [],
    seg(0xda, [1, 1, 0x00, 0, 63, 0]), data, [0xff, 0xd9]);
};
const WHOLE_JPEG = jpegOf(64, 64);
const frame = (data: number[]) => [0x2c, ...le16(0), ...le16(0), ...le16(4), ...le16(4), 0, 2, data.length, ...data, 0];
const GIF_HEAD = u8('GIF89a', le16(4), le16(4), [0x80, 0, 0], [0, 0, 0, 255, 255, 255], [0x21, 0xf9, 4, 0, 10, 0, 0, 0]);
const gif = (...parts: number[][]) => u8([...GIF_HEAD], ...parts);
const riff = (...chunks: number[][]) => { const body = chunks.flat(); return u8('RIFF', le32(body.length + 4), 'WEBP', body); };
const wchunk = (type: string, data: number[]) => [...[...type].map((c) => c.charCodeAt(0)), ...le32(data.length), ...data, ...(data.length & 1 ? [0] : [])];
const VP8 = wchunk('VP8 ', [0x50, 0x02, 0, 0x9d, 0x01, 0x2a, ...le16(200), ...le16(120), 1, 2, 3, 4, 5]);
const cut = (b: Uint8Array, at: number) => b.subarray(0, at);

test('a whole picture of each kind reads as whole: png, jpeg (with restarts, and progressive, which is not followed), gif, webp; bytes after the end are left alone', async () => {
  assert.equal(await damageOf(WHOLE_PNG(200, 120)), null);
  assert.equal(await damageOf(u8([...WHOLE_PNG(200, 120)], 'more bytes a program left after the end')), null);
  assert.equal(await damageOf(pngOf(5, 3, { interlace: true, bytes: 67 })), null, 'interlaced: the rows of its seven passes');
  assert.equal(await damageOf(pngOf(20, 10, { rows: 12 })), null, 'more picture data than its size needs is drawn whole');
  assert.equal(await damageOf(WHOLE_JPEG), null);
  assert.equal(await damageOf(jpegOf(64, 64, { restart: 8 })), null, 'restart markers where the interval says');
  assert.equal(await damageOf(u8(JPEG_HEAD.slice(0, -34), seg(0xc2, [8, ...be16(120), ...be16(200), 1, 1, 0x11, 0]), seg(0xc4, [0, ...Array(16).fill(0)]), SCAN, seg(0xc4, [1, ...Array(16).fill(0)]), SCAN, [0xff, 0xd9])), null, 'a progressive jpeg: scans with segments between them, not followed');
  assert.equal(await damageOf(u8([...WHOLE_JPEG], [0, 0, 0])), null);
  assert.equal(await damageOf(gif(frame([0x84, 0x1d]), [0x3b])), null);
  assert.equal(await damageOf(gif(frame([0x84, 0x1d]), [0x21, 0xf9, 4, 0, 10, 0, 0, 0], frame([0x84, 0x1d]), [0x3b])), null, 'an animation of two frames');
  assert.equal(await damageOf(riff(VP8)), null);
  assert.equal(await damageOf(riff(wchunk('VP8X', Array(10).fill(0)), wchunk('ICCP', [1, 2, 3]), VP8)), null, 'an extended webp, a chunk of odd size padded');
  assert.equal(await damageOf(u8('BM', le32(0))), null, 'a kind not read for damage');
  assert.equal(await damageOf(new Uint8Array(0)), null);
});

test('a PNG without its end chunk and a GIF without its trailer byte, whose picture data is whole, are whole: a browser draws them whole', async () => {
  const png = WHOLE_PNG(200, 120);
  assert.equal(await damageOf(cut(png, png.length - 12)), null, 'no IEND');
  const whole = gif(frame([0x84, 0x1d, 0x81, 0x7a]), [0x3b]);
  assert.equal(await damageOf(cut(whole, whole.length - 1)), null, 'no trailer, its frame ended by its block terminator');
  assert.equal(await damageOf(cut(pngOf(200, 120, { rows: 60 }), pngOf(200, 120, { rows: 60 }).length - 12)), 'its picture data stops after 60 of its 120 rows: it is cut short', 'but not one whose data stops short');
});

test('a picture whose bytes end properly but hold too little picture says so: a PNG whose data stops short or cannot be unpacked, a JPEG whose scan ends before its last row', async () => {
  assert.equal(await damageOf(pngOf(200, 120, { rows: 60 })), 'its picture data stops after 60 of its 120 rows: it is cut short');
  assert.equal(await damageOf(pngOf(200, 120, { rows: 60, bytes: 60 * 801 + 400 })), 'its picture data stops after 60 of its 120 rows: it is cut short', 'a row begun counts as not there');
  assert.equal(await damageOf(pngOf(5, 3, { interlace: true, bytes: 66 })), 'its picture data stops at 66 of the 67 bytes its size needs: it is cut short');
  const z = deflateSync(Buffer.alloc(120 * 801)), half = u8([137, 80, 78, 71, 13, 10, 26, 10], chunk('IHDR', [...be32(200), ...be32(120), 8, 6, 0, 0, 0]), chunk('IDAT', z.subarray(0, z.length >> 1)), chunk('IEND', []));
  assert.match((await damageOf(half))!, /^its picture data cannot be read past \d+ of its 120 rows: it is damaged$/, 'its data stream broken off in the middle');
  const junk = u8([137, 80, 78, 71, 13, 10, 26, 10], chunk('IHDR', [...be32(200), ...be32(120), 8, 6, 0, 0, 0]), chunk('IDAT', u8('garbage where the pixels were')), chunk('IEND', []));
  assert.equal(await damageOf(junk), 'its picture data cannot be read past 0 of its 120 rows: it is damaged');
  assert.equal(await damageOf(jpegOf(64, 64, { blocks: 32 })), 'its picture data stops after 32 of its 64 rows: it is cut short', 'a JPEG cut in half and given its end marker back');
  assert.equal(await damageOf(jpegOf(64, 64, { blocks: 36 })), 'its picture data stops after 32 of its 64 rows: it is cut short', 'a row begun counts as not there');
  assert.equal(await damageOf(jpegOf(64, 64, { blocks: 40, restart: 8 })), 'its picture data stops after 40 of its 64 rows: it is cut short', 'with restart markers');
  const bad = jpegOf(64, 64), at = bad.length - 10;
  bad[at] = 0xfe;                                       // codes the tables do not have
  assert.match((await damageOf(bad))!, /^its picture data cannot be read past \d+ of its 64 rows: it is damaged$/);
});

test('what is known of a picture at once, and what only once its picture data was read', async () => {
  const png = new Uint8Array(pngOf(20, 10, { rows: 5 })), copy = new Uint8Array(png);
  assert.equal(damageKnown(png), undefined, 'a PNG whose structure is whole: its data is still to be read');
  assert.equal(await damageOf(png), 'its picture data stops after 5 of its 10 rows: it is cut short');
  assert.equal(damageKnown(png), 'its picture data stops after 5 of its 10 rows: it is cut short', 'then known');
  assert.equal(damageKnown(copy), undefined, 'per bytes read');
  assert.equal(damageKnown(cut(WHOLE_PNG(200, 120), 50)), 'it ends inside its picture data, with no end chunk (IEND): it is cut short', 'what the structure tells is known at once');
  assert.equal(damageKnown(gif(frame([0x84]), [0x3b])), null, 'a GIF needs nothing more');
});

test('a picture cut short or damaged says so from its bytes: a PNG, a JPEG, a GIF and a WebP each cut, and broken where they can be', async () => {
  const png = WHOLE_PNG(200, 120);
  assert.equal(await damageOf(cut(png, png.length - 20)), 'it ends inside its picture data, with no end chunk (IEND): it is cut short');
  assert.equal(await damageOf(cut(png, 20)), 'its IHDR chunk runs past the end of the file: it is cut short');
  assert.equal(await damageOf(cut(png, 33)), 'it ends after its IHDR chunk, with no end chunk (IEND): it is cut short', 'no picture data at all');
  assert.equal(await damageOf(u8([...cut(png, 33)], 'garbage where the pixels were')), 'after its IHDR chunk come bytes that are no PNG chunk: it is damaged');
  assert.equal(await damageOf(u8([...cut(png, 33)], chunk('IEND', []))), 'it holds no picture data (no IDAT chunk): it is damaged');

  const jpeg = u8(JPEG_HEAD, SCAN, [0xff, 0xd9]);
  assert.equal(await damageOf(cut(jpeg, jpeg.length - 2)), 'it ends inside its picture data, with no end marker (EOI): it is cut short');
  assert.equal(await damageOf(cut(jpeg, jpeg.length - 6)), 'it ends inside its picture data, with no end marker (EOI): it is cut short', 'cut inside a restart');
  assert.equal(await damageOf(u8(JPEG_HEAD)), 'it ends before its picture data: it is cut short');
  assert.equal(await damageOf(cut(jpeg, 30)), 'a segment runs past the end of the file: it is cut short');
  assert.equal(await damageOf(u8(JPEG_HEAD, [1, 2, 3])), 'bytes between its segments are no JPEG segment: it is damaged');

  const whole = gif(frame([0x84, 0x1d, 0x81, 0x7a]), [0x3b]);
  assert.equal(await damageOf(cut(whole, whole.length - 4)), 'it ends inside its 1st frame, with no trailer: it is cut short');
  assert.equal(await damageOf(gif(frame([0x84]), frame([0x84, 0x1d]).slice(0, 14))), 'it ends inside its 2nd frame, with no trailer: it is cut short');
  assert.equal(await damageOf(gif(frame([0x84]), [0x99, 0x3b])), 'after its 1st frame come bytes that are no GIF block: it is damaged');
  assert.equal(await damageOf(gif([0x3b])), 'it holds no frame: it is damaged');

  const webp = riff(VP8);
  assert.equal(await damageOf(cut(webp, webp.length - 5)), `its RIFF header says ${webp.length} bytes, and the file holds ${webp.length - 5}: it is cut short`);
  const fat = riff(VP8); fat[16] = 200;                // the VP8 chunk says it is larger than the file around it
  assert.equal(await damageOf(fat), 'its VP8 chunk runs past the end of the file: it is cut short');
  assert.equal(await damageOf(riff(wchunk('VP8X', Array(10).fill(0)))), 'it holds no picture data (no VP8 or VP8L chunk): it is damaged');
});

test('a picture that moves is known from its bytes (a GIF of two frames, an animated PNG of two frames, an animated WebP), so that one frame of one colour is not taken for the picture; an animated PNG of one frame is still', () => {
  assert.equal(animated(gif(frame([0x84]), [0x3b])), false);
  assert.equal(animated(gif(frame([0x84]), [0x21, 0xf9, 4, 0, 10, 0, 0, 0], frame([0x84]), [0x3b])), true);
  assert.equal(animated(WHOLE_PNG(20, 10)), false);
  assert.equal(animated(pngOf(20, 10, { before: chunk('acTL', [...be32(2), ...be32(0)]) })), true);
  assert.equal(animated(pngOf(20, 10, { before: chunk('acTL', [...be32(1), ...be32(0)]) })), false, 'one frame: what is drawn is the picture');
  assert.equal(animated(riff(VP8)), false);
  assert.equal(animated(riff(wchunk('VP8X', [0x02, ...Array(9).fill(0)]), wchunk('ANIM', Array(6).fill(0)))), true);
  assert.equal(animated(u8('BM')), false);
});

test('a drawing of one colour is told from one of many: its colour, its opacity, or transparent', () => {
  const px = (...c: number[][]) => c.flat();
  assert.equal(flatColour(px([255, 255, 255, 255], [255, 255, 255, 255])), '#ffffff');
  assert.equal(flatColour(px([0, 0, 0, 0], [9, 9, 9, 0])), 'transparent', 'nothing shows, whatever the hidden colour');
  assert.equal(flatColour(px([16, 32, 48, 128], [16, 32, 48, 128])), '#102030 at 50% opacity');
  assert.equal(flatColour(px([255, 255, 255, 255], [255, 255, 254, 255])), null, 'one pixel off is a picture');
  assert.equal(flatColour(px([0, 0, 0, 0], [0, 0, 0, 1])), null);
  assert.equal(flatColour([]), null);
  assert.equal(flatWhy('figs/blank.webp', 'transparent', { w: 800, h: 600 }),
    'figs/blank.webp is drawn as one flat colour: all its 800 × 600 px are fully transparent. A picture of one colour is drawn so, and so is one the browser could not read; the page cannot tell which. If it should hold more, look at it outside the page.');
});

test('a picture the browser could not draw is said in words: too large to draw, cut short or damaged, unreadable behind a good header, or not a picture of its kind', async () => {
  const huge = WHOLE_PNG(30000, 30000), half = cut(WHOLE_PNG(320, 200), 50);
  assert.equal(await damageOf(huge), null, 'a picture too large to draw: its data is not unpacked');
  assert.equal(undrawnWhy('figs/huge.png', huge, null),
    'The browser could not draw figs/huge.png. Its header says 30,000 × 30,000 px (900 million pixels): too large for a browser to draw.');
  assert.equal(undrawnWhy('bad.png', WHOLE_PNG(320, 200), null),
    'The browser could not draw bad.png. Its header says 320 × 200 px, but the picture in it could not be read: the file may be damaged or cut short.');
  assert.equal(undrawnWhy('half.png', half, await damageOf(half)),
    'half.png is not whole: its header says 320 × 200 px, but it ends inside its picture data, with no end chunk (IEND): it is cut short. A browser draws such a file in part, or as an empty area, or not at all.');
  assert.equal(undrawnWhy('short.png', pngOf(320, 200, { rows: 50 }), await damageOf(pngOf(320, 200, { rows: 50 }))),
    'short.png is not whole: its header says 320 × 200 px, but its picture data stops after 50 of its 200 rows: it is cut short. A browser draws such a file in part, or as an empty area, or not at all.');
  assert.ok(TOO_MANY_PIXELS > 20000 * 20000 / 2 && TOO_MANY_PIXELS <= 20000 * 20000, 'a picture Chrome draws (20,000 px square) is near the bound, never far under it');
  // in a few words, where it stands in a doc or a grid
  assert.equal(undrawnShort('figs/half.png', half, await damageOf(half)), 'half.png could not be drawn whole: it ends inside its picture data, with no end chunk (IEND): it is cut short.');
  assert.equal(undrawnShort('figs/huge.png', huge, null), 'huge.png could not be drawn: at 30,000 × 30,000 px it is too large for a browser.');
  assert.equal(undrawnShort('bad.png', WHOLE_PNG(320, 200), null), 'bad.png could not be drawn: the picture in it could not be read (damaged or cut short).');
  assert.equal(undrawnShort('text.jpg', u8('hello'), null), 'text.jpg could not be drawn: it is not a JPEG picture the browser can read, or it is damaged.');
  assert.equal(undrawnShort('gone.webp', null, null), 'gone.webp could not be drawn.');
});
