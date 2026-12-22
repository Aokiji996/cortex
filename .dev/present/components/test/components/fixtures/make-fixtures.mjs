// Writes the test fixtures beside this file: small real files of every kind a talk shows.
// Run once with `node make-fixtures.mjs`; the outputs are committed, so tests never need ffmpeg
// to start. Deterministic: the same files on every run.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = (name) => join(here, name);

// A seeded generator, so the clouds and splats are the same on every run.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function ffmpeg(...args) {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
}

// Two pictures that differ everywhere, for the image slider.
ffmpeg('-f', 'lavfi', '-i', 'color=c=0xd33682:s=320x180', '-frames:v', '1', out('a.png'));
ffmpeg('-f', 'lavfi', '-i', 'color=c=0x268bd2:s=320x180', '-frames:v', '1', out('b.png'));
ffmpeg('-f', 'lavfi', '-i', 'color=c=0x859900:s=320x180', '-frames:v', '1', out('c.png'));
ffmpeg('-f', 'lavfi', '-i', 'color=c=0xb58900:s=320x180', '-frames:v', '1', out('d.png'));

// Videos: a 3 s and a 2 s H.264 clip at 30 fps, and an HEVC clip the browser does not play.
const clip = (seconds, src, name, codec) =>
  ffmpeg('-f', 'lavfi', '-i', `${src}=size=160x90:rate=30:duration=${seconds}`,
    '-c:v', codec, '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    ...(codec === 'libx265' ? ['-tag:v', 'hvc1', '-x265-params', 'log-level=error'] : []),
    out(name));
clip(3, 'testsrc', 'clip-long.mp4', 'libx264');
clip(2, 'testsrc2', 'clip-short.mp4', 'libx264');
clip(1, 'testsrc', 'clip-hevc.mp4', 'libx265');

// A splat scene in the INRIA PLY layout (spherical harmonics band 0 only): 2000 Gaussians on a
// sphere of radius 1 around the origin.
function splatPly(name, n) {
  const props = ['x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity',
    'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
  const header = ['ply', 'format binary_little_endian 1.0', `element vertex ${n}`,
    ...props.map((p) => `property float ${p}`), 'end_header', ''].join('\n');
  const body = Buffer.alloc(n * props.length * 4);
  const r = rng(7);
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1;
    const t = r() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const v = [s * Math.cos(t), s * Math.sin(t), u, 0, 0, 0,
      1.5 * u, 1.5 * Math.cos(t), 1.5 * Math.sin(t), 4, -3.5, -3.5, -3.5, 1, 0, 0, 0];
    v.forEach((x, j) => body.writeFloatLE(x, (i * props.length + j) * 4));
  }
  writeFileSync(out(name), Buffer.concat([Buffer.from(header, 'ascii'), body]));
}
splatPly('splat.ply', 2000);

// The same kind of scene in the .splat layout: per splat 3 float position, 3 float scale,
// 4 byte colour, 4 byte rotation.
function splatSplat(name, n) {
  const body = Buffer.alloc(n * 32);
  const r = rng(11);
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1;
    const t = r() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const o = i * 32;
    [s * Math.cos(t), s * Math.sin(t), u, 0.03, 0.03, 0.03].forEach((x, j) => body.writeFloatLE(x, o + j * 4));
    body.writeUInt8(220, o + 24);
    body.writeUInt8(Math.round(127 + 127 * u), o + 25);
    body.writeUInt8(60, o + 26);
    body.writeUInt8(255, o + 27);
    [255, 128, 128, 128].forEach((x, j) => body.writeUInt8(x, o + 28 + j));
  }
  writeFileSync(out(name), body);
}
splatSplat('splat.splat', 2000);

// Point clouds in a box of side 2 centred on (10, 20, 30): an ASCII PCD without colours, a binary
// PLY with colours, and a binary PLY of 50,000 points for the cap.
function cloudPoints(n, seed) {
  const r = rng(seed);
  return Array.from({ length: n }, () => [10 + r() * 2 - 1, 20 + r() * 2 - 1, 30 + r() * 2 - 1]);
}
{
  const pts = cloudPoints(5000, 3);
  const header = ['# .PCD v0.7', 'VERSION 0.7', 'FIELDS x y z', 'SIZE 4 4 4', 'TYPE F F F',
    'COUNT 1 1 1', `WIDTH ${pts.length}`, 'HEIGHT 1', 'VIEWPOINT 0 0 0 1 0 0 0',
    `POINTS ${pts.length}`, 'DATA ascii'];
  writeFileSync(out('cloud.pcd'), [...header, ...pts.map((p) => p.map((x) => x.toFixed(5)).join(' '))].join('\n') + '\n');
}
function cloudPly(name, n, seed, colours) {
  const pts = cloudPoints(n, seed);
  const header = ['ply', 'format binary_little_endian 1.0', `element vertex ${n}`,
    'property float x', 'property float y', 'property float z',
    ...(colours ? ['property uchar red', 'property uchar green', 'property uchar blue'] : []),
    'end_header', ''].join('\n');
  const stride = colours ? 15 : 12;
  const body = Buffer.alloc(n * stride);
  pts.forEach((p, i) => {
    p.forEach((x, j) => body.writeFloatLE(x, i * stride + j * 4));
    if (colours) [230, 120, 30].forEach((c, j) => body.writeUInt8(c, i * stride + 12 + j));
  });
  writeFileSync(out(name), Buffer.concat([Buffer.from(header, 'ascii'), body]));
}
cloudPly('cloud.ply', 5000, 5, true);
cloudPly('cloud-big.ply', 50000, 9, false);

// A viewpoint file for the clouds, in the file's own coordinates.
writeFileSync(out('view.json'), JSON.stringify({
  position: [10, 23, 36], target: [10, 20, 30], up: [0, 1, 0], fov: 50,
}, null, 2) + '\n');

// A Plotly figure of two bar traces with no colours, and a file that is not JSON.
writeFileSync(out('chart.json'), JSON.stringify({
  data: [
    { type: 'bar', name: 'baseline', x: ['a', 'b', 'c'], y: [3, 5, 4] },
    { type: 'bar', name: 'ours', x: ['a', 'b', 'c'], y: [2, 3, 2] },
  ],
  layout: { title: { text: 'RMSE' } },
}, null, 2) + '\n');
writeFileSync(out('chart-bad.json'), 'this is not a figure {\n');

// An SVG with an internal name used by a reference, drawn in currentColor.
writeFileSync(out('figure.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" width="200" height="80">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,0 L10,5 L0,10 z" fill="currentColor"/>
    </marker>
  </defs>
  <line class="shaft" x1="5" y1="20" x2="90" y2="20" stroke="currentColor" stroke-width="3" marker-end="url(#arrow)"/>
</svg>
`);

// An HTML file whose script reports that it ran, and whose style would paint a page red.
writeFileSync(out('widget.html'), `<!doctype html>
<html><head><style>body { background: rgb(255, 0, 0); }</style></head>
<body><p id="w">widget</p>
<script>parent.postMessage('pp-widget-ran', '*');</script>
</body></html>
`);
