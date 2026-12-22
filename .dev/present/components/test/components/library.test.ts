// CC-9 the library rules: safe on the server, heavy libraries late, scoped styles, one look.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { COMPONENTS } from '../../src/components';
import { HostContext, type Host } from '../../src/host/context';

const SRC = join(__dirname, '..', '..', 'src');

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p, ext) : ext.test(name) ? [p] : [];
  });
}

// The text with every comment and every regular-expression literal blanked to spaces, so that
// offsets still match: a `//` or `/* */` outside a string, wherever it sits on its line, and a
// regex, whose quotes or brackets would otherwise read as code. Strings and template literals
// are kept as written.
function blankComments(text: string): string {
  const out = text.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  // A `/` starts a regex after one of these, or at the start, or after one of the words below.
  const BEFORE_REGEX = '(,=:[!&|?{};+-*%<>~^';
  const WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await']);
  let last = ''; // the last significant character, or the last word
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
      last = c;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      let j = i;
      while (j < text.length && text[j] !== '\n') j++;
      blank(i, j);
      i = j - 1;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const j = text.indexOf('*/', i + 2);
      const to = j < 0 ? text.length : j + 2;
      blank(i, to);
      i = to - 1;
      continue;
    }
    if (c === '/' && (last === '' || BEFORE_REGEX.includes(last) || WORDS.has(last))) {
      let j = i + 1;
      let inClass = false;
      for (; j < text.length && text[j] !== '\n'; j++) {
        if (text[j] === '\\') j++;
        else if (text[j] === '[') inClass = true;
        else if (text[j] === ']') inClass = false;
        else if (text[j] === '/' && !inClass) break;
      }
      blank(i + 1, j);
      i = j;
      last = '/';
      continue;
    }
    if (/\s/.test(c)) continue;
    if (/[\w$]/.test(c)) {
      let j = i;
      while (j < text.length && /[\w$]/.test(text[j])) j++;
      last = text.slice(i, j);
      i = j - 1;
      continue;
    }
    last = c;
  }
  return out.join('');
}

// Whether the code at `index` runs only when a function is called: inside a function's block
// (`function f(): T {`, a method, `=> {`) or an arrow's expression body (`=> import(…)`). A block of
// `if`, `for`, `while`, `switch` or `catch`, a class body or an object literal is not a function.
// A return type may hold an object type (`): Promise<A & { n: number }> {`): a `{` met in a
// signature after `:`, `&`, `|`, `<` or `,` opens a type, and the signature goes on after it.
// The text comes with its comments blanked (blankComments); strings and template literals are
// skipped whole.
function insideFunction(text: string, index: number): boolean {
  const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);
  const TYPE_BEFORE = new Set([':', '&', '|', '<', ',']);
  // Each open bracket and whether it is a function's body; '=>' frames are arrow expression
  // bodies; a type frame is an object type inside a signature.
  const frames: { ch: string; fn: boolean; word?: string; type?: boolean }[] = [];
  let prev = ''; // the last significant token
  // After a parameter list `name(…)`, until its `{` (a return type may sit between).
  let signature = false;
  const inType = () => frames.some((f) => f.type);
  const popArrows = () => {
    while (frames.length && frames[frames.length - 1].ch === '=>') frames.pop();
  };
  for (let i = 0; i < index; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < index && text[i] !== c; i++) if (text[i] === '\\') i++;
      prev = 'str';
      continue;
    }
    if (/\s/.test(c)) continue;
    if (c === '=' && text[i + 1] === '>') {
      i++;
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      // An arrow inside a type (`{ f: () => void }`) is a function type, never a body.
      if (!inType() && text[j] !== '{') frames.push({ ch: '=>', fn: true });
      prev = '=>';
      if (!inType()) signature = false;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < text.length && /[\w$]/.test(text[j])) j++;
      prev = text.slice(i, j);
      i = j - 1;
      continue;
    }
    if (c === '(' || c === '[') frames.push({ ch: c, fn: false, word: prev });
    else if (c === '{') {
      if ((signature || inType()) && TYPE_BEFORE.has(prev)) frames.push({ ch: c, fn: false, type: true });
      else {
        frames.push({ ch: c, fn: prev === '=>' || signature });
        signature = false;
      }
    } else if (c === ')' || c === ']' || c === '}') {
      popArrows();
      const f = frames.pop();
      if (c === ')') signature = !CONTROL.has(f?.word ?? '');
      // A closed object type leaves the signature open: its body's `{` is still to come.
      if (c === '}') signature = !!f?.type;
    } else if (c === ',' || c === ';') {
      popArrows();
      if (c === ';' && !inType()) signature = false;
    } else if (c === '=' && !inType()) signature = false;
    prev = c;
  }
  return frames.some((f) => f.fn);
}

// Whether a class expression can only yield the module's own classes: `styles.a`,
// `on ? styles.on : ''`, `on && styles.on`. What is tested (before `?` or `&&`) may be anything; what
// is yielded is a `styles` member or an empty string. A bare `on && styles.on` yields `false` when
// off, which a template literal writes as the class "false", so it counts only as
// `(on && styles.on) || ''`.
function scopedOnly(expr: string): boolean {
  const CLASS = String.raw`(?:styles(?:\.[\w$]+|\[\s*['"][^'"]+['"]\s*\])|''|"")`;
  const e = expr.trim();
  return [
    new RegExp(`^${CLASS}$`),
    new RegExp(`^[^?:]+\\?\\s*${CLASS}\\s*:\\s*${CLASS}$`),
    new RegExp(`^\\(\\s*[^()]+&&\\s*${CLASS}\\s*\\)\\s*\\|\\|\\s*${CLASS}$`),
  ].some((r) => r.test(e));
}

const HOST: Host = {
  target: 'docs',
  exporting: false,
  theme: 'light',
  scale: () => 1,
  assetUrl: (p) => `/${p}`,
  requestLive: () => () => {},
};

// Props as the reading rules give each component: attributes as text, a still path, a line.
const STILL = 'cache/t/stills/0123456789abcdef.png';
const SAMPLES: Record<string, Record<string, unknown>> = {
  Chart: { src: 'talks/t/rmse.json', height: '420', still: STILL, line: '3' },
  Svg: { src: 'talks/t/figure.svg', line: '3' },
  Html: { src: 'talks/t/widget.html', height: '480', line: '3' },
  Splat: { src: 'talks/t/media/s.ply', height: '540', still: STILL, line: '3' },
  PointCloud: { src: 'talks/t/media/c.pcd', points: '2000000', height: '540', still: STILL, line: '3' },
  Video: { src: 'talks/t/media/v.mp4', start: '0', autoplay: 'false', loop: 'false', still: STILL, line: '3' },
  Compare: {
    position: '50', start: '0', still: STILL, line: '3',
    children: [
      createElement('span', { key: 'a', src: 'talks/t/a.mp4', alt: 'A' }),
      createElement('span', { key: 'b', src: 'talks/t/b.mp4', alt: 'B' }),
    ],
  },
  Diagram: { lang: 'mermaid', light: 'cache/t/diagrams/x.light.svg', dark: 'cache/t/diagrams/x.dark.svg', line: '3' },
  Math: { tex: 'x^2' },
  Image: { src: 'talks/t/plot.png', alt: 'plot', title: 'A plot', line: '3' },
};

describe('CC-9 the library rules', () => {
  test('CC-9/1 every component renders on the server, with no 3D surface', () => {
    expect(Object.keys(COMPONENTS).sort()).toEqual(Object.keys(SAMPLES).sort());
    for (const [name, props] of Object.entries(SAMPLES)) {
      const html = renderToString(createElement(HostContext.Provider, { value: HOST }, createElement(COMPONENTS[name], props)));
      expect(html.length, name).toBeGreaterThan(0);
      expect(html, name).not.toContain('<canvas');
    }
  });

  test('CC-9/2 three.js, Spark and Plotly load only by a dynamic import', () => {
    // The scan itself first, on shapes the library has or may have: a correct late import passes,
    // one that runs at load fails.
    const late = (code: string) => {
      const text = blankComments(code);
      return insideFunction(text, text.indexOf('import('));
    };
    const LATE = [
      // loadPointCloud's signature: a return type holding an object type.
      "export async function loadPointCloud(\n  viewer: Viewer,\n  url: string,\n  options: CloudOptions,\n): Promise<LoadedScene & { drawn: number }> {\n  const m = await import('three/examples/jsm/loaders/PLYLoader.js');\n}",
      "function f(a: { n: number; m: string }, b = 1): { k: () => void } | null {\n  void import('three');\n}",
      "const a = 1; // the viewer's size\nasync function g() {\n  await import('three');\n}",
      "const r = /['\"{]/;\nconst h = async () => import('three');",
      "class C {\n  async m(): Promise<void> {\n    await import('three');\n  }\n}",
    ];
    const AT_LOAD = [
      "const x: { n: number } = { n: 1 };\nconst m = import('three');",
      "if (ready) {\n  import('three');\n}",
      "const a = 1; // the viewer's size\nimport('three');",
      "export const loader = { scene: import('three') };",
    ];
    for (const code of LATE) expect(late(code), `late: ${code}`).toBe(true);
    for (const code of AT_LOAD) expect(late(code), `at load: ${code}`).toBe(false);

    const heavy = /^(three|three\/.*|@sparkjsdev\/spark|plotly\.js-dist-min)$/;
    const dynamic = new Set<string>();
    // The env probe is environment tooling, not a component; comments do not import.
    for (const file of files(SRC, /\.(ts|tsx)$/).filter((f) => !relative(SRC, f).startsWith('env'))) {
      const text = blankComments(readFileSync(file, 'utf8'));
      const at = (what: string) => `${relative(SRC, file)} ${what} at load`;
      // Static imports and re-exports, with or without names.
      for (const m of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"]([^'"]+)['"]/gm))
        expect(heavy.test(m[1]), at(`imports ${m[1]}`)).toBe(false);
      for (const m of text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm))
        expect(heavy.test(m[1]), at(`imports ${m[1]}`)).toBe(false);
      for (const m of text.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g))
        expect(heavy.test(m[1]), at(`requires ${m[1]}`)).toBe(false);
      // A dynamic import counts as late only inside a function: anywhere else it runs when the
      // module loads.
      for (const m of text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        if (!heavy.test(m[1])) continue;
        expect(insideFunction(text, m.index!), at(`imports ${m[1]} dynamically`)).toBe(true);
        dynamic.add(m[1].split('/')[0] === 'three' ? 'three' : m[1]);
      }
    }
    expect([...dynamic].sort()).toEqual(['@sparkjsdev/spark', 'plotly.js-dist-min', 'three']);
  });

  test('CC-9/3 every stylesheet but the theme is a CSS module scoped by its classes', () => {
    // The class check itself first: conditional scoped classes pass, a named class fails.
    for (const e of ['styles.root', "styles['on']", "on ? styles.on : ''", 'a > 1 ? styles.big : styles.small', "(on && styles.on) || ''"])
      expect(scopedOnly(e), `scoped: ${e}`).toBe(true);
    for (const e of ["on ? 'active' : ''", 'on && styles.on', 'name', "styles.a + ' x'"])
      expect(scopedOnly(e), `global: ${e}`).toBe(false);
    const sheets = files(SRC, /\.css$/).filter((f) => !f.endsWith('theme.css'));
    expect(sheets.length, 'the components have stylesheets').toBeGreaterThan(0);
    for (const sheet of sheets) {
      expect(sheet, 'a CSS module').toMatch(/\.module\.css$/);
      const text = readFileSync(sheet, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(text, `${relative(SRC, sheet)} escapes its scope with :global`).not.toMatch(/:global\b/);
      for (const m of text.matchAll(/([^{}]+)\{/g)) {
        const selectors = m[1].trim();
        if (selectors.startsWith('@') || /^(from|to|\d+%)/.test(selectors)) continue;
        for (const s of selectors.split(',')) expect(s, `${relative(SRC, sheet)}: ${s.trim()}`).toMatch(/\.[A-Za-z_][\w-]*/);
      }
    }
    for (const file of files(SRC, /\.(ts|tsx)$/)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/import\s+[^'"]*['"]([^'"]+\.css)['"]/g))
        expect(m[1], `${relative(SRC, file)} imports a global stylesheet`).toMatch(/\.module\.css$/);
      // No style reaches the page another way: no <style> element, none made, no rule inserted,
      // and no class named by hand, which would be a global class.
      expect(text, `${relative(SRC, file)} writes a <style>`).not.toMatch(/<style[\s>]|createElement\(\s*['"]style['"]|\binsertRule\(|\badoptedStyleSheets\b/);
      expect(text, `${relative(SRC, file)} names a global class`).not.toMatch(/className=(["']|\{\s*["'])/);
      // A template literal may only join the module's own classes, plainly or by a condition:
      // `${styles.a} ${on ? styles.on : ''}`. An expression may test any value, but every class it
      // can yield is a `styles` member or an empty string.
      for (const m of text.matchAll(/className=\{\s*`([^`]*)`/g)) {
        const rest = m[1].replace(/\$\{([^}]*)\}/g, (whole, expr: string) => (scopedOnly(expr) ? '' : whole));
        expect(
          rest.trim(),
          `${relative(SRC, file)}: each \${…} must be \`styles.x\`, \`styles['x']\`, \`c ? A : B\` with A and B those or '', or \`(c && styles.x) || ''\`. A computed \`styles[k]\` or a bare \`x && styles.y\` is refused, and no class is written outside \${…}: ${m[0]}`,
        ).toBe('');
      }
    }
  });

  test('CC-9/4 the theme sets every token for light and dark, the highlight orange', () => {
    const text = readFileSync(join(SRC, 'theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocks = [...text.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
    const tokens = ['bg', 'fg', 'muted', 'accent', 'highlight', 'border', 'font-body', 'font-heading', 'font-mono', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'];
    for (const theme of ['light', 'dark']) {
      // The mark may be quoted either way or not at all: [data-theme="dark"], ='dark', =dark.
      const mark = new RegExp(`\\[data-theme=(['"]?)${theme}\\1\\]`);
      const block = blocks.find((b) => mark.test(b.selector));
      expect(block, theme).toBeDefined();
      const decls = Object.fromEntries([...block!.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
      expect(Object.keys(decls).sort(), theme).toEqual(tokens.map((t) => `--pp-${t}`).sort());
      for (const [k, v] of Object.entries(decls)) expect(v, `${theme} ${k}`).not.toBe('initial');
      const hex = decls['--pp-highlight'].match(/^#([0-9a-f]{6})$/i);
      expect(hex, `${theme} highlight as #rrggbb`).not.toBeNull();
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex![1].slice(i, i + 2), 16) / 255);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const hue = max === r ? (60 * ((g - b) / (max - min)) + 360) % 360 : NaN;
      expect(hue, `${theme} highlight hue`).toBeGreaterThanOrEqual(15);
      expect(hue, `${theme} highlight hue`).toBeLessThanOrEqual(45);
      expect((max - min) / max, `${theme} highlight saturation`).toBeGreaterThanOrEqual(0.5);
    }
    for (const b of blocks) for (const m of b.body.matchAll(/([\w-]+)\s*:/g)) expect(m[1], 'the theme only sets tokens').toMatch(/^--pp-/);
  });
});
