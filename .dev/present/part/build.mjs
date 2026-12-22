// Builds the component library as a part of the hub's page, into dist/: one script the page
// loads the first time a progress page holds a component call, one stylesheet, and the parts that
// script loads later, each only where a page uses it (Plotly for a chart, three.js and Spark for
// a 3D scene). manifest.json names the script, the stylesheet and every file; the page's own
// build (.dev/ui/build.mjs) copies them beside its parts. Run by ../part.sh.
import { build } from 'esbuild';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const library = resolve(here, '..', 'components');
const dist = join(here, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const result = await build({
  absWorkingDir: here,
  entryPoints: { present: 'src/index.tsx' },
  outdir: dist,
  entryNames: '[name]-[hash]',
  chunkNames: 'present-part-[hash]',
  splitting: true,
  bundle: true,
  format: 'esm',
  target: ['chrome120', 'firefox121', 'safari17'],
  minify: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      // Every package is taken from this folder's own install, whatever lies above the library:
      // the export side's install (../node_modules), when it is there, holds a React of its own,
      // and two Reacts in one part draw nothing.
      name: 'own-packages',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => {
          if (args.pluginData?.own || args.kind === 'entry-point') return undefined;
          return b.resolve(args.path, { resolveDir: here, kind: args.kind, pluginData: { own: true } });
        });
      },
    },
    {
      // esbuild finds a file's name without regard to case, and the library holds Math.tsx beside
      // math.ts: the library's own files are found by their exact names.
      name: 'exact-case',
      setup(b) {
        b.onResolve({ filter: /^\.\.?\// }, (args) => {
          if (!args.resolveDir.startsWith(library)) return undefined;
          for (const ext of ['', '.ts', '.tsx', '/index.ts']) {
            const file = resolve(args.resolveDir, args.path + ext);
            const dir = dirname(file);
            if (existsSync(dir) && readdirSync(dir).includes(basename(file)) && statSync(file).isFile()) return { path: file };
          }
          return undefined;
        });
      },
    },
  ],
  metafile: true,
  logLevel: 'warning',
});

const files = Object.keys(result.metafile.outputs).map((p) => basename(p)).sort();
const js = files.find((f) => /^present-[A-Z0-9]+\.js$/.test(f));
const css = files.find((f) => /^present-[A-Z0-9]+\.css$/.test(f));
if (!js || !css) throw new Error(`the build wrote no script or no stylesheet: ${files.join(', ')}`);
writeFileSync(join(dist, 'manifest.json'), `${JSON.stringify({ js, css, files }, null, 1)}\n`);
const kb = (f) => `${(statSync(join(dist, f)).size / 1024).toFixed(0)} kB`;
console.log(files.map((f) => `${f} ${kb(f)}`).join('  '));
