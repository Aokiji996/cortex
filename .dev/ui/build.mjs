// Builds the page into dist/: index.html, one script, one stylesheet, and what they load later.
// Plain static files; the hub serves the folder (`hub serve --ui dist`), and nothing here
// runs after the build. The build is written into dist.next/ and then put in the place of dist/,
// so a page being served is never half built.
// Besides: pdf.js, the PDF viewer's library, as a part loaded only when a PDF is opened
// (chunks/), and what it reads beside it under pdfjs/ (its worker, the standard fonts, the
// character maps), all served from the page's own folder as the page's policy wants; and assets/
// (the VS Code icon) as it is. And the worker that looks for one flat colour in a picture
// (src/flat-worker.ts), built apart under a hashed name the page is told (`__FLAT_WORKER__`).
// And the component library's components, which a progress page's calls are drawn with: built apart by
// .dev/present/part.sh and copied here (below).
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// `--out <folder>` builds into another folder than dist/ (the tests' own build, test/built.mjs): dist/, the folder the
// hub serves to master, is written by `npm run build` alone.
const at = process.argv.indexOf('--out');
if (at >= 0 && !process.argv[at + 1]) throw new Error('--out names a folder');
const dist = at >= 0 ? resolve(process.argv[at + 1]) : join(here, 'dist'), next = dist + '.next', old = dist + '.old';
rmSync(next, { recursive: true, force: true });
rmSync(old, { recursive: true, force: true });
mkdirSync(next, { recursive: true });

/** KaTeX's stylesheet names each font in three formats; every browser the page is built for reads the first (woff2),
 *  so only that one is shipped. */
const mathFonts = {
  name: 'math-fonts',
  setup(b) {
    b.onLoad({ filter: /katex[\\/]dist[\\/]katex\.css$/ }, (args) => ({
      contents: readFileSync(args.path, 'utf8').replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\([^)]*\)/g, ''),
      loader: 'css',
      resolveDir: dirname(args.path),
    }));
  },
};

// The picture's worker first: its file's name goes into the page's script.
const worker = await build({
  absWorkingDir: here,
  entryPoints: { 'flat-worker': 'src/flat-worker.ts' },
  outdir: next,
  entryNames: 'chunks/[name]-[hash]',
  bundle: true,
  format: 'iife',
  target: ['chrome120', 'firefox121', 'safari17'],
  minify: true,
  metafile: true,
  logLevel: 'warning',
});
const flatWorker = Object.keys(worker.metafile.outputs).map((p) => p.slice(p.indexOf('chunks/'))).find((f) => /^chunks\/flat-worker-.*\.js$/.test(f));

// The component library as a part of the page (.dev/present/part, built by .dev/present/part.sh with a React of its
// own): its script, its stylesheet and what that script loads later are copied beside the page's parts as they stand,
// and the page is told the first two (`__PRESENT_PART__`).
const presentDist = join(here, '..', 'present', 'part', 'dist');
if (!existsSync(join(presentDist, 'manifest.json'))) {
  rmSync(next, { recursive: true, force: true });
  console.error('no built component part in .dev/present/part/dist: run .dev/present/part.sh (or .dev/service/build.sh page) first');
  process.exit(1);
}
const present = JSON.parse(readFileSync(join(presentDist, 'manifest.json'), 'utf8'));
mkdirSync(join(next, 'chunks'), { recursive: true });
for (const f of present.files) cpSync(join(presentDist, f), join(next, 'chunks', f));
const presentPart = { js: `chunks/${present.js}`, css: `chunks/${present.css}` };

const result = await build({
  absWorkingDir: here,
  entryPoints: { app: 'src/main.tsx', style: 'src/styles/app.css' },
  outdir: next,
  entryNames: '[name]-[hash]',                      // a new build is a new name: no stale copy from the browser's cache
  splitting: true,                                  // pdf.js and each kind of diagram are loaded on first use, not with the page
  chunkNames: 'chunks/[name]-[hash]',
  assetNames: 'fonts/[name]-[hash]',                // the fonts formulas are set in, shipped with the page
  loader: { '.woff2': 'file' },
  plugins: [mathFonts],
  bundle: true,
  // pele is a link into its submodule (.dev/vendor/pele, package.json's "file:"). It is read by the path of
  // the link, as a package of node_modules like every other, and not by the folder the link leads to.
  preserveSymlinks: true,
  format: 'esm',
  target: ['chrome120', 'firefox121', 'safari17'],
  minify: true,
  sourcemap: true,
  jsx: 'automatic',
  jsxImportSource: 'preact',
  define: { __FLAT_WORKER__: JSON.stringify(flatWorker), __PRESENT_PART__: JSON.stringify(presentPart) },
  metafile: true,
  logLevel: 'warning',
});

// pdf.js reads its worker and, when a PDF needs them, fonts and character maps from these addresses. The worker's name
// carries pdf.js's version, so a new version is a new name. WebAssembly is off (the policy has no 'wasm-unsafe-eval'):
// of its folder only the two plain-script stand-ins for the picture decoders are shipped.
const pdfjs = join(here, 'node_modules', 'pdfjs-dist'), version = JSON.parse(readFileSync(join(pdfjs, 'package.json'), 'utf8')).version;
mkdirSync(join(next, 'pdfjs', 'wasm'), { recursive: true });
cpSync(join(pdfjs, 'build', 'pdf.worker.min.mjs'), join(next, 'pdfjs', `pdf.worker-${version}.js`));
for (const d of ['standard_fonts', 'cmaps']) cpSync(join(pdfjs, d), join(next, 'pdfjs', d), { recursive: true });
for (const f of ['openjpeg_nowasm_fallback.js', 'jbig2_nowasm_fallback.js', 'LICENSE_OPENJPEG', 'LICENSE_JBIG2', 'LICENSE_PDFJS_OPENJPEG', 'LICENSE_PDFJS_JBIG2']) cpSync(join(pdfjs, 'wasm', f), join(next, 'pdfjs', 'wasm', f));
cpSync(join(pdfjs, 'LICENSE'), join(next, 'pdfjs', 'LICENSE'));
cpSync(join(here, 'assets'), join(next, 'assets'), { recursive: true });

const out = Object.keys(result.metafile.outputs).map((p) => basename(p));
const script = out.find((f) => /^app-.*\.js$/.test(f));
const style = out.find((f) => /^style-.*\.css$/.test(f));
writeFileSync(join(next, 'index.html'), readFileSync(join(here, 'index.html'), 'utf8').replace('{{SCRIPT}}', script).replace('{{STYLE}}', style));

// The parts loaded on first use (chunks/, fonts/) have hashed names that change with the build. A tab left open still
// asks for the last build's ones, so those are kept beside the new ones: parts.json names this build's own, and only
// those of the build before are copied, so the folder holds two builds' parts at most. A tab left open across two
// builds is told to reload (src/parts.ts).
const own = (d) => ['chunks', 'fonts'].flatMap((top) => existsSync(join(d, top)) ? readdirSync(join(d, top)).map((f) => `${top}/${f}`) : []);
writeFileSync(join(next, 'parts.json'), JSON.stringify({ parts: own(next) }, null, 1) + '\n');
let kept = 0;
try {
  const before = JSON.parse(readFileSync(join(dist, 'parts.json'), 'utf8')).parts;
  for (const f of Array.isArray(before) ? before : []) {
    if (typeof f !== 'string' || !/^(chunks|fonts)\/[^/]+$/.test(f) || existsSync(join(next, f)) || !existsSync(join(dist, f))) continue;
    cpSync(join(dist, f), join(next, f));
    kept++;
  }
} catch { /* no build before, or one without parts.json */ }

// The swap: two renames, so dist/ is either the whole old build or the whole new one.
if (existsSync(dist)) renameSync(dist, old);
renameSync(next, dist);
rmSync(old, { recursive: true, force: true });

const kb = (f) => (readFileSync(join(dist, f)).length / 1024).toFixed(1) + ' kB';
console.log(`${at >= 0 ? dist : 'dist'}/index.html  ${script} ${kb(script)}  ${style} ${kb(style)}${kept ? `  (${kept} ${kept === 1 ? 'part' : 'parts'} of the last build kept)` : ''}`);
