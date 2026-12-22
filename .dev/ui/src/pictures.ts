// Pictures as the page knows them: which files are pictures and as what type their bytes are handed
// to the browser, which folders hold them (a folder's grid), and what is wrong with a picture's
// bytes: cut short or damaged (its structure, then its picture data), drawn as one flat colour, too
// large for a browser. Pure: no DOM. A picture's region is anchor.ts's.
import type { TreeFile } from './types.ts';

const ext = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1), dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** The type the browser is told a picture's bytes are, by the file's name: the page hands the bytes it read to the
 *  browser itself, as a Blob of this type, so that what is drawn is what master decides on. */
export const PICTURE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
};

/** A file the hub reviews as a picture (`image`): its ending is one of these and its first bytes agree. */
export const isPicture = (path: string): boolean => ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext(path));
/** The type of a picture's bytes, by its name. */
export const pictureType = (path: string): string => PICTURE_TYPES[ext(path)] ?? 'application/octet-stream';
/** A file of the tree that is a picture: the hub says so (`type: image`), or, from a hub that names no type, its
 *  ending. */
export const isPictureFile = (f: TreeFile): boolean => (f.type ? f.type === 'image' : isPicture(f.path));

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** The pictures inside a folder of the docs tree ('' its top), in it or deeper, in order of their paths. */
export function picturesIn(files: readonly TreeFile[], folder: string): TreeFile[] {
  const at = folder ? folder.replace(/\/$/, '') + '/' : '';
  return files.filter((f) => f.path.startsWith(at) && isPictureFile(f)).sort((a, b) => byName(a.path, b.path) || (a.path < b.path ? -1 : 1));
}

/** How many pictures each folder of a tree holds, in it or deeper: a folder with one or more has a grid. */
export function picturedFolders(files: readonly TreeFile[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of files) {
    if (!isPictureFile(f)) continue;
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); out.set(d, (out.get(d) ?? 0) + 1); }
  }
  return out;
}

// ---- a picture the browser cannot draw ----
/** The size a picture's header gives, read from its first bytes without drawing it (png, gif, bmp, jpeg, webp, avif);
 *  null when the bytes do not begin as such a picture, or end before its size. */
export function headerSize(b: Uint8Array): { w: number; h: number } | null {
  const at = (i: number, n: number) => i >= 0 && i + n <= b.length;
  const be16 = (i: number) => (b[i]! << 8) | b[i + 1]!, le16 = (i: number) => b[i]! | (b[i + 1]! << 8);
  const be32 = (i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
  const le32 = (i: number) => (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;
  const le24 = (i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
  const ascii = (i: number, s: string) => at(i, s.length) && [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  const size = (w: number, h: number) => (w > 0 && h > 0 ? { w, h } : null);
  if (ascii(0, '\x89PNG\r\n\x1a\n')) return ascii(12, 'IHDR') && at(16, 8) ? size(be32(16), be32(20)) : null;
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return at(6, 4) ? size(le16(6), le16(8)) : null;
  if (ascii(0, 'BM')) return at(18, 8) ? size(Math.abs(le32(18) | 0), Math.abs(le32(22) | 0)) : null;
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
    if (ascii(12, 'VP8 ')) return ascii(23, '\x9d\x01\x2a') && at(26, 4) ? size(le16(26) & 0x3fff, le16(28) & 0x3fff) : null;
    if (ascii(12, 'VP8L')) { if (b[20] !== 0x2f || !at(21, 4)) return null; const v = le32(21); return size((v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1); }
    if (ascii(12, 'VP8X')) return at(24, 6) ? size(le24(24) + 1, le24(27) + 1) : null;
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {                // a jpeg: its segments, up to the frame that says the size
    for (let i = 2; at(i, 4) && b[i] === 0xff;) {
      const m = b[i + 1]!;
      if (m === 0xff) { i++; continue; }              // a fill byte
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return at(i + 5, 4) ? size(be16(i + 7), be16(i + 5)) : null;
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + be16(i + 2);
    }
    return null;
  }
  if (ascii(4, 'ftyp')) {                              // an avif: the box that says the picture's size
    for (let i = 8; i + 16 <= Math.min(b.length, 1 << 16); i++) if (ascii(i, 'ispe')) return size(be32(i + 8), be32(i + 12));
    return null;
  }
  return null;
}

// A browser draws a picture cut short or damaged in part (its lower part blank), or as an empty area, and says nothing:
// only a picture whose drawing failed outright is told. So the page reads the bytes' own structure, which says for sure
// whether the file is whole: each chunk of a PNG fits the file; a JPEG ends with its end marker after its scan; each block
// of a GIF fits; a WebP's RIFF size is the file's and each of its chunks fits. Bytes after that end are left alone (some
// programs write them, and browsers draw such files whole). A file can end properly and still hold too little picture: so
// the picture data of a PNG is unpacked and counted against its size, and the scan of a sequential JPEG is followed block
// by block to its last row (`damageOf`). A PNG without its end chunk, or a GIF without its trailer byte, whose picture data
// is whole is drawn whole by a browser, and is taken as whole.
const CUT = 'it is cut short';

const be32at = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;

/** A PNG's chunks walked: what is wrong with them, and where its picture data (its IDAT chunks) lies. */
function pngWalk(b: Uint8Array): { damage: string | null; data: Uint8Array[] } {
  let i = 8, last = 'its signature';
  const data: Uint8Array[] = [], said = (damage: string | null) => ({ damage, data });
  for (;;) {
    if (i >= b.length) return said(data.length ? null : `it ends after ${last}, with no end chunk (IEND): ${CUT}`);      // whole, if its picture data is
    if (i + 8 > b.length) return said(`it ends inside the chunk after ${last}, with no end chunk (IEND): ${CUT}`);
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!), len = be32at(b, i);
    if (!/^[A-Za-z]{4}$/.test(type)) return said(`after ${last} come bytes that are no PNG chunk: it is damaged`);
    if (i + 12 + len > b.length) return said(type === 'IDAT' ? `it ends inside its picture data, with no end chunk (IEND): ${CUT}` : `its ${type} chunk runs past the end of the file: ${CUT}`);
    if (type === 'IDAT') data.push(b.subarray(i + 8, i + 8 + len));
    if (type === 'IEND') return said(data.length ? null : 'it holds no picture data (no IDAT chunk): it is damaged');
    last = `its ${type} chunk`; i += 12 + len;
  }
}

/** The bytes a PNG's picture data unpacks to when it is whole: a filter byte and the row's bytes for each row, of each of
 *  the seven passes when it is interlaced; and the bytes of one row (not interlaced). 0 when the header is not one the
 *  page knows. */
function pngNeeds(b: Uint8Array): { need: number; row: number; rows: number; interlaced: boolean } {
  const w = be32at(b, 16), h = be32at(b, 20), depth = b[24]!, channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[b[25]!], interlaced = b[28] === 1;
  const none = { need: 0, row: 0, rows: h, interlaced };
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || !w || !h) return none;
  const bytes = (cols: number) => 1 + Math.ceil((cols * channels * depth) / 8);
  if (!interlaced) return { need: h * bytes(w), row: bytes(w), rows: h, interlaced };
  let need = 0;
  for (const [x, y, dx, dy] of [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const) {
    const cols = Math.ceil((w - x) / dx), rows = Math.ceil((h - y) / dy);
    if (cols > 0 && rows > 0) need += rows * bytes(cols);
  }
  return { need, row: 0, rows: h, interlaced };
}

/** How many bytes zlib data unpacks to, up to `need` (it stops there), and whether it broke off with an error. Fed in
 *  small slices, each unpacked in a task of its own, so that the page answers meanwhile. */
async function unpacked(parts: Uint8Array[], need: number): Promise<{ n: number; broken: boolean }> {
  if (typeof DecompressionStream === 'undefined') return { n: need, broken: false };      // cannot tell: taken as whole
  const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(), r = ds.readable.getReader();
  const feed = (async () => {
    try { for (const p of parts) for (let i = 0; i < p.length; i += 8192) await w.write(p.slice(i, i + 8192)); await w.close(); } catch { /* the reading side says */ }
  })();
  let n = 0, broken = false;
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      n += value.byteLength;
      if (n >= need) { await r.cancel().catch(() => undefined); break; }
    }
  } catch { broken = true; }
  await feed;
  return { n, broken };
}

/** What is wrong with a PNG's picture data, whole by its chunks: it unpacks to fewer bytes than its size needs (top drawn,
 *  bottom blank), or it cannot be unpacked. A picture too large to draw is not unpacked (it is not drawn anyway). */
async function pngData(b: Uint8Array, data: Uint8Array[]): Promise<string | null> {
  const s = headerSize(b), want = pngNeeds(b);
  if (!s || !want.need || s.w * s.h > TOO_MANY_PIXELS) return null;
  const { n, broken } = await unpacked(data, want.need);
  if (n >= want.need) return null;
  const rows = want.interlaced ? '' : `${num(Math.floor(n / want.row))} of its ${num(want.rows)} rows`;
  if (broken) return rows ? `its picture data cannot be read past ${rows}: it is damaged` : `its picture data cannot be read past ${num(n)} of the ${num(want.need)} bytes its size needs: it is damaged`;
  return rows ? `its picture data stops after ${rows}: ${CUT}` : `its picture data stops at ${num(n)} of the ${num(want.need)} bytes its size needs: ${CUT}`;
}

function jpegDamage(b: Uint8Array): string | null {
  let i = 2, scan = false;
  for (;;) {
    if (i >= b.length) return scan ? `it ends after its picture data, with no end marker (EOI): ${CUT}` : `it ends before its picture data: ${CUT}`;
    if (b[i] !== 0xff) return 'bytes between its segments are no JPEG segment: it is damaged';
    if (i + 1 >= b.length) return `it ends inside a marker: ${CUT}`;
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }                 // a fill byte
    if (m === 0xd9) return scan ? null : 'it ends (EOI) before any picture data: it is damaged';
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (i + 4 > b.length) return `it ends inside a segment's header: ${CUT}`;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (i + 2 + len > b.length) return m === 0xda ? `it ends at the start of its picture data: ${CUT}` : `a segment runs past the end of the file: ${CUT}`;
    i += 2 + len;
    if (m !== 0xda) continue;
    scan = true;                                       // the picture data: up to the next marker (0xff 0x00 is a 0xff in it, 0xff 0xd0-d7 a restart)
    for (;;) {
      i = b.indexOf(0xff, i);
      if (i < 0 || i + 1 >= b.length) return `it ends inside its picture data, with no end marker (EOI): ${CUT}`;
      const n = b[i + 1]!;
      if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { i += 2; continue; }
      if (n === 0xff) { i++; continue; }
      break;
    }
  }
}

/** A Huffman table of a JPEG, in the canonical form its segment gives: per code length the largest code, the first code
 *  and where its symbols begin. */
interface Huff { max: Int32Array; min: Int32Array; at: Int32Array; vals: Uint8Array }
function huffOf(counts: Uint8Array, vals: Uint8Array): Huff {
  const max = new Int32Array(18).fill(-1), min = new Int32Array(17), at = new Int32Array(17);
  for (let l = 1, code = 0, k = 0; l <= 16; l++) {
    at[l] = k; min[l] = code;
    const n = counts[l - 1]!;
    code += n; k += n;
    if (n) max[l] = code - 1;
    code <<= 1;
  }
  return { max, min, at, vals };
}

/** A pause for the page, when the work has held it this long: a long check runs in turns. */
const turns = () => {
  let since = performance.now();
  return async () => { if (performance.now() - since < 8) return; await new Promise((r) => setTimeout(r, 0)); since = performance.now(); };
};

/** What is wrong with the scans of a sequential JPEG (baseline or extended, Huffman coded), whole by its segments: a scan
 *  whose data ends before its last row (a JPEG cut and given its end marker back: its lower part grey), or that holds a
 *  code its tables do not have. Each block's codes are followed (no picture is made); the restart markers must come where
 *  the restart interval says. A progressive, lossless or arithmetic-coded JPEG, or one whose size is said later, is not
 *  followed. */
async function jpegData(b: Uint8Array): Promise<string | null> {
  const be16 = (i: number) => (b[i]! << 8) | b[i + 1]!, pause = turns();
  const dc: (Huff | undefined)[] = [], ac: (Huff | undefined)[] = [];
  let frame: { w: number; h: number; hmax: number; vmax: number; comps: Map<number, { h: number; v: number }> } | null = null, ri = 0;
  for (let i = 2; ;) {
    if (i + 4 > b.length || b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }
    if (m === 0xd9) return null;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const at = i + 4, end = i + 2 + be16(i + 2);
    if (end > b.length) return null;
    if (m === 0xc0 || m === 0xc1) {                    // the frame: its size and its components' sampling
      const h = be16(at + 1), w = be16(at + 3), n = b[at + 5]!, comps = new Map<number, { h: number; v: number }>();
      for (let k = 0; k < n; k++) comps.set(b[at + 6 + 3 * k]!, { h: b[at + 7 + 3 * k]! >> 4, v: b[at + 7 + 3 * k]! & 15 });
      const all = [...comps.values()];
      if (!h || !w || !all.length || all.some((c) => c.h < 1 || c.h > 4 || c.v < 1 || c.v > 4)) return null;
      frame = { w, h, comps, hmax: Math.max(...all.map((c) => c.h)), vmax: Math.max(...all.map((c) => c.v)) };
    } else if (m >= 0xc2 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return null;      // progressive, lossless, arithmetic
    else if (m === 0xc4) {                             // Huffman tables
      for (let k = at; k + 17 <= end;) {
        const counts = b.subarray(k + 1, k + 17), n = counts.reduce((x, y) => x + y, 0);
        if (k + 17 + n > end) return null;
        (b[k]! >> 4 ? ac : dc)[b[k]! & 15] = huffOf(counts, b.subarray(k + 17, k + 17 + n));
        k += 17 + n;
      }
    } else if (m === 0xdd) ri = be16(at);
    else if (m === 0xda) {                             // a scan: its blocks followed to its last row
      if (!frame) return null;
      const f = frame, n = b[at]!, comps: { h: number; v: number; dc: Huff; ac: Huff }[] = [];
      for (let k = 0; k < n; k++) {
        const c = f.comps.get(b[at + 1 + 2 * k]!), t = b[at + 2 + 2 * k]!, d = dc[t >> 4], a = ac[t & 15];
        if (!c || !d || !a) return null;
        comps.push({ ...c, dc: d, ac: a });
      }
      // an interleaved scan is in units of every component's blocks; a scan of one component is in its own blocks
      const one = comps.length === 1, c0 = comps[0]!;
      const across = one ? Math.ceil(Math.ceil((f.w * c0.h) / f.hmax) / 8) : Math.ceil(f.w / (8 * f.hmax));
      const down = one ? Math.ceil(Math.ceil((f.h * c0.v) / f.vmax) / 8) : Math.ceil(f.h / (8 * f.vmax));
      const unit = one ? [c0] : comps.flatMap((c) => Array<typeof c>(c.h * c.v).fill(c));
      let pos = end, cur = 0, left = 0;
      /** The next bit of the scan's data; -1 where its data ends (a marker). */
      const bit = (): number => {
        if (!left) {
          if (pos >= b.length) return -1;
          if (b[pos] === 0xff) { if (b[pos + 1] !== 0x00) return -1; cur = 0xff; pos += 2; }
          else cur = b[pos++]!;
          left = 8;
        }
        return (cur >> --left) & 1;
      };
      /** The next symbol by a table: -1 where the data ends, -2 for a code the table does not have. */
      const sym = (t: Huff): number => {
        let code = bit();
        if (code < 0) return -1;
        for (let l = 1; l <= 16; l++) {
          if (code <= t.max[l]!) return t.vals[t.at[l]! + code - t.min[l]!] ?? -2;
          const x = bit();
          if (x < 0) return -1;
          code = (code << 1) | x;
        }
        return -2;
      };
      const skip = (k: number): boolean => { for (; k > 0; k--) if (bit() < 0) return false; return true; };
      /** One block: -1 where the data ends, -2 for a bad code, 0 when whole. */
      const block = (d: Huff, a: Huff): number => {
        const t = sym(d);
        if (t < 0) return t;
        if (t > 16) return -2;
        if (!skip(t)) return -1;
        for (let k = 1; k < 64;) {
          const rs = sym(a);
          if (rs < 0) return rs;
          const run = rs >> 4, size = rs & 15;
          if (!size) { if (run === 15) { k += 16; continue; } break; }
          k += run + 1;
          if (!skip(size)) return -1;
        }
        return 0;
      };
      const total = across * down;
      let done = 0, why = 0;
      for (; done < total; done++) {
        if (ri && done && done % ri === 0) {           // a restart marker comes here: the bits before it fill out a byte
          left = 0;
          if (b[pos] === 0xff && b[pos + 1]! >= 0xd0 && b[pos + 1]! <= 0xd7) pos += 2;
          else { why = -1; break; }
        }
        for (const c of unit) { why = block(c.dc, c.ac); if (why) break; }
        if (why) break;
        if (done % 256 === 255) await pause();
      }
      if (done < total) {
        const per = one ? (8 * f.vmax) / c0.v : 8 * f.vmax, rows = `${num(Math.min(f.h, Math.floor(done / across) * per))} of its ${num(f.h)} rows`;
        return why === -2 ? `its picture data cannot be read past ${rows}: it is damaged` : `its picture data stops after ${rows}: ${CUT}`;
      }
      for (i = pos; i + 1 < b.length; i++) {           // on to the marker after the scan
        if (b[i] !== 0xff) continue;
        const x = b[i + 1]!;
        if (x === 0x00 || (x >= 0xd0 && x <= 0xd7) || x === 0xff) { i++; continue; }
        break;
      }
      continue;
    }
    i = end;
  }
}

/** A GIF's blocks walked: what is wrong with them (null when nothing), and how many frames it holds up to there. */
function gifWalk(b: Uint8Array): { damage: string | null; frames: number } {
  let frames = 0;
  const said = (damage: string | null) => ({ damage, frames });
  if (b.length < 13) return said(`it ends inside its header: ${CUT}`);
  const table = (flags: number) => (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  const blocks = (i: number) => { while (i < b.length) { const n = b[i]!; i += 1 + n; if (n === 0) return i; } return -1; };
  let i = 13 + table(b[10]!);
  if (i > b.length) return said(`it ends inside its colour table: ${CUT}`);
  const ord = (k: number) => `${k}${k % 10 === 1 && k % 100 !== 11 ? 'st' : k % 10 === 2 && k % 100 !== 12 ? 'nd' : k % 10 === 3 && k % 100 !== 13 ? 'rd' : 'th'}`;
  for (;;) {
    if (i >= b.length) return said(frames ? null : `it ends before its first frame: ${CUT}`);      // its frames whole, the trailer alone missing: drawn whole
    const c = b[i]!;
    if (c === 0x3b) return said(frames ? null : 'it holds no frame: it is damaged');
    if (c === 0x21) {                                  // an extension: its label, then its blocks
      i = i + 2 > b.length ? -1 : blocks(i + 2);
      if (i < 0) return said(`it ends inside a block ${frames ? `after its ${ord(frames)} frame` : 'before its first frame'}: ${CUT}`);
    } else if (c === 0x2c) {                           // a frame: its place and size, its colours, then its picture data in blocks
      frames++;
      i = i + 11 > b.length ? -1 : i + 10 + table(b[i + 9]!);
      i = i < 0 || i + 1 > b.length ? -1 : blocks(i + 1);
      if (i < 0) return said(`it ends inside its ${ord(frames)} frame, with no trailer: ${CUT}`);
    } else return said(`after ${frames ? `its ${ord(frames)} frame` : 'its header'} come bytes that are no GIF block: it is damaged`);
  }
}

function webpDamage(b: Uint8Array): string | null {
  const le32 = (i: number) => (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;
  const end = le32(4) + 8, n = (v: number) => v.toLocaleString('en');
  if (end > b.length) return `its RIFF header says ${n(end)} bytes, and the file holds ${n(b.length)}: ${CUT}`;
  let i = 12, image = false;
  while (i + 8 <= end) {
    const type = String.fromCharCode(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!), size = le32(i + 4);
    if (i + 8 + size > end) return `its ${type.trim()} chunk runs past the end of the file: ${CUT}`;
    if (type === 'VP8 ' || type === 'VP8L' || type === 'ANMF') image = true;
    i += 8 + size + (size & 1);
  }
  if (i < end) return `it ends inside a chunk's header: ${CUT}`;
  return image ? null : 'it holds no picture data (no VP8 or VP8L chunk): it is damaged';
}

/** What is wrong with a picture's bytes as their own structure tells, read at once without drawing them: null when their
 *  structure is whole (`damageOf` reads their picture data too), or they are of another kind (which is not read so). */
export function structureDamage(b: Uint8Array): string | null {
  const ascii = (i: number, s: string) => i + s.length <= b.length && [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (ascii(0, '\x89PNG\r\n\x1a\n')) return pngWalk(b).damage;
  if (b[0] === 0xff && b[1] === 0xd8) return jpegDamage(b);
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return gifWalk(b).damage;
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return webpDamage(b);
  return null;
}

async function damageNowOf(b: Uint8Array): Promise<string | null> {
  const first = structureDamage(b);
  if (first) return first;
  if (b[0] === 0x89 && b[1] === 0x50) return pngData(b, pngWalk(b).data);
  if (b[0] === 0xff && b[1] === 0xd8) return jpegData(b);
  return null;
}

/** The answers given so far, by the bytes they are on (the same bytes are read by the file's view and its title row). */
const asked = new WeakMap<object, Promise<string | null>>(), answered = new WeakMap<object, string | null>();
const keyOf = (b: Uint8Array): object | null => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : null);

/** What is wrong with a picture's bytes: null when they hold a whole PNG, JPEG, GIF or WebP, or are of another kind;
 *  else a few words, such as "it ends inside its picture data, with no end chunk (IEND): it is cut short", or "its
 *  picture data stops after 60 of its 120 rows: it is cut short". Their structure first; then the picture data of a PNG
 *  unpacked and counted, and the scan of a sequential JPEG followed, in turns so that the page answers meanwhile. Read
 *  once for the same bytes. */
export function damageOf(b: Uint8Array): Promise<string | null> {
  const key = keyOf(b), known = key && asked.get(key);
  if (known) return known;
  const p = damageNowOf(b).catch(() => null);
  if (key) { asked.set(key, p); void p.then((d) => answered.set(key, d)); }
  return p;
}

/** The same, at once where it is known: what the structure tells, or the full answer once given; undefined while the
 *  picture data is still being read. */
export function damageKnown(b: Uint8Array): string | null | undefined {
  const key = keyOf(b);
  if (key && answered.has(key)) return answered.get(key)!;
  const first = structureDamage(b);
  if (first) return first;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e, jpeg = b[0] === 0xff && b[1] === 0xd8;
  return png || jpeg ? undefined : null;
}

/** A picture that moves (a GIF of more than one frame, an animated PNG of more than one frame or an animated WebP): the
 *  browser shows one frame of it at a time, so one frame of one colour says nothing of the picture. */
export function animated(b: Uint8Array): boolean {
  const ascii = (i: number, s: string) => i + s.length <= b.length && [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return gifWalk(b).frames > 1;
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return ascii(12, 'VP8X') && b.length > 20 && (b[20]! & 0x02) !== 0;
  if (ascii(0, '\x89PNG\r\n\x1a\n')) {               // an animated PNG says so in a chunk before its picture data
    for (let i = 8; i + 8 <= b.length;) {
      const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
      if (type === 'acTL') return i + 12 <= b.length && be32at(b, i + 8) > 1;      // of one frame: a still picture
      if (type === 'IDAT' || type === 'IEND') return false;
      i += 12 + (((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0);
    }
  }
  return false;
}

/** The one colour every pixel of a drawing has, from its RGBA pixels: '#rrggbb', with its opacity when it has one
 *  ('#rrggbb at 50% opacity'), or 'transparent' when no pixel shows; null when the pixels differ (or there are none). */
export function flatColour(px: ArrayLike<number>): string | null {
  if (px.length < 4) return null;
  const r = px[0]!, g = px[1]!, b = px[2]!, a = px[3]!;
  if (a === 0) { for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) return null; return 'transparent'; }
  for (let i = 4; i < px.length; i += 4) if (px[i] !== r || px[i + 1] !== g || px[i + 2] !== b || px[i + 3] !== a) return null;
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  return a === 255 ? hex : `${hex} at ${Math.round((a / 255) * 100)}% opacity`;
}

/** More pixels than this, and a browser that could not draw a picture most likely gave up on its size (Chrome draws a
 *  picture of 20,000 by 20,000 pixels and refuses one of 30,000 by 30,000). */
export const TOO_MANY_PIXELS = 2 ** 28;

const KIND: Readonly<Record<string, string>> = { png: 'a PNG', jpg: 'a JPEG', jpeg: 'a JPEG', gif: 'a GIF', webp: 'a WebP', svg: 'an SVG', bmp: 'a BMP', avif: 'an AVIF' };
const num = (v: number) => v.toLocaleString('en');

/** Why the browser could not draw a picture, or could not draw it whole, as far as its bytes tell (`damage`, what
 *  `damageOf` found): the browser itself says nothing but that it failed, and of a picture it drew in part not even that. */
export function undrawnWhy(path: string, bytes: Uint8Array, damage: string | null): string {
  const s = ext(path) === 'svg' ? null : headerSize(bytes);
  if (!s) return `The browser could not draw ${path}: it is not ${KIND[ext(path)] ?? 'a'} picture the browser can read, or it is damaged.`;
  if (damage) return `${path} is not whole: its header says ${num(s.w)} × ${num(s.h)} px, but ${damage}. A browser draws such a file in part, or as an empty area, or not at all.`;
  const said = `The browser could not draw ${path}. Its header says ${num(s.w)} × ${num(s.h)} px`;
  return s.w * s.h > TOO_MANY_PIXELS ? `${said} (${num(Math.round((s.w * s.h) / 1e6))} million pixels): too large for a browser to draw.`
    : `${said}, but the picture in it could not be read: the file may be damaged or cut short.`;
}

/** The same in a few words, for a picture inside a doc or in a grid, where it stands in the picture's place. Without
 *  its bytes (they could not be read), only that it could not be drawn. */
export function undrawnShort(path: string, bytes: Uint8Array | null, damage: string | null): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const s = bytes && ext(path) !== 'svg' ? headerSize(bytes) : null;
  if (s && damage) return `${name} could not be drawn whole: ${damage}.`;
  if (s && s.w * s.h > TOO_MANY_PIXELS) return `${name} could not be drawn: at ${num(s.w)} × ${num(s.h)} px it is too large for a browser.`;
  if (s) return `${name} could not be drawn: the picture in it could not be read (damaged or cut short).`;
  if (bytes) return `${name} could not be drawn: it is not ${KIND[ext(path)] ?? 'a'} picture the browser can read, or it is damaged.`;
  return `${name} could not be drawn.`;
}

/** What the page says of a picture the browser drew as one flat colour: such a picture may be one colour indeed, or one
 *  the browser could not read, and the page cannot tell which. */
export function flatWhy(path: string, colour: string, size: { w: number; h: number }): string {
  return `${path} is drawn as one flat colour: all its ${num(size.w)} × ${num(size.h)} px are ${colour === 'transparent' ? 'fully transparent' : colour}. `
    + 'A picture of one colour is drawn so, and so is one the browser could not read; the page cannot tell which. If it should hold more, look at it outside the page.';
}
