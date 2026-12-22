/**
 * Draws Mermaid and D2 diagrams to SVG pictures when a talk is built.
 *
 * Node-only. D2 is drawn by its official wasm package in Node; Mermaid in the installed Chrome
 * through mermaid-isomorphic, because a Mermaid diagram drawn in a hidden slide comes out empty.
 * Each theme is drawn as its own picture: neither tool's dark mode is used, since both follow
 * the computer's setting while the docs site follows its own switch.
 */
import { D2 } from '@d2lang/d2';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createMermaidRenderer, type MermaidRenderer } from 'mermaid-isomorphic';

/** The graphics-card flags every hidden Chrome of the build steps is launched with. */
export const CHROME_ARGS: readonly string[] = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'];

/** The Chrome the build steps use when none is given: `PRESENT_CHROME`, else the installed one. */
export function defaultChrome(): string {
  return process.env.PRESENT_CHROME ?? '/usr/bin/google-chrome';
}

/** D2's theme per picture: Neutral default for light, Dark Mauve for dark. */
const D2_THEMES = { light: 0, dark: 200 } as const;

/** Mermaid's theme per picture. */
const MERMAID_THEMES = { light: 'default', dark: 'dark' } as const;

/** What one diagram drawing needs besides its text. */
export interface DiagramDrawOptions {
  /** The Chrome Mermaid is drawn in; `PRESENT_CHROME` or `/usr/bin/google-chrome` by default. */
  chrome?: string;
}

/** A drawer kept open across the diagrams of one build, so Chrome launches once. */
export interface DiagramDrawer {
  /**
   * Draws one diagram in one theme.
   *
   * @param lang - `mermaid` or `d2`.
   * @param code - The block's text, exactly as written.
   * @param theme - The picture's theme.
   * @returns The SVG text, with no `prefers-color-scheme` rule in it; its outer `<svg>` states the
   *   drawn width and height, so the picture is shown at that size.
   * @throws Error with the drawing tool's own message when the text does not draw.
   */
  draw(lang: 'mermaid' | 'd2', code: string, theme: 'light' | 'dark'): Promise<string>;
  /** Closes Chrome and frees the D2 engine. */
  close(): Promise<void>;
}

/**
 * Opens a diagram drawer.
 *
 * @param options - Where Chrome is.
 */
export async function openDiagramDrawer(options: DiagramDrawOptions = {}): Promise<DiagramDrawer> {
  const d2 = new D2();
  const chrome = options.chrome ?? defaultChrome();
  let mermaid: MermaidRenderer | undefined;
  const fontFamily = themeBodyFont();

  async function drawD2(code: string, theme: 'light' | 'dark'): Promise<string> {
    const { diagram, renderOptions } = await d2.compile(code);
    // darkThemeID is never set, so no media query on the computer's setting lands in the SVG.
    const { darkThemeID: _ignored, ...rest } = renderOptions;
    return d2.render(diagram, { ...rest, themeID: D2_THEMES[theme] });
  }

  async function drawMermaid(code: string, theme: 'light' | 'dark'): Promise<string> {
    // Launched on the first Mermaid diagram only, so a talk without one never starts Chrome.
    mermaid ??= createMermaidRenderer({ launchOptions: { executablePath: chrome, args: [...CHROME_ARGS] } });
    const [result] = await mermaid([code], {
      mermaidConfig: { theme: MERMAID_THEMES[theme], fontFamily },
    });
    if (result.status === 'rejected') throw new Error(messageOf(result.reason));
    return result.value.svg;
  }

  return {
    async draw(lang, code, theme) {
      try {
        return withDrawnSize(lang === 'd2' ? await drawD2(code, theme) : await drawMermaid(code, theme));
      } catch (error) {
        throw new Error(messageOf(error));
      }
    },
    async close() {
      // mermaid-isomorphic closes its browser itself once no diagram is being drawn.
      await d2.dispose();
    },
  };
}

/**
 * Gives the picture's outer `<svg>` its drawn width and height, taken from its viewBox. D2 writes
 * none and Mermaid writes width="100%", and a picture with no size of its own is stretched to
 * the column it sits in.
 */
function withDrawnSize(svg: string): string {
  return svg.replace(/<svg\b[^>]*>/, (open) => {
    const box = open.match(/viewBox="[^"]*?([\d.]+)\s+([\d.]+)"/);
    if (!box) return open;
    const rest = open.slice(4).replace(/\s(?:width|height)="[^"]*"/g, '');
    return `<svg width="${box[1]}" height="${box[2]}"${rest}`;
  });
}

/** The theme's body font, as theme.css sets it for light, so diagrams match the text. */
function themeBodyFont(): string {
  const css = readFileSync(fileURLToPath(new URL('../theme.css', import.meta.url)), 'utf8');
  return css.match(/--pp-font-body:\s*([^;]+);/)?.[1].trim() ?? 'sans-serif';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
