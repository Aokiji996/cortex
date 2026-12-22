/**
 * The one table of component names: what a talk may call, with which attributes.
 *
 * Plain data, safe to import in Node and in the browser: the reading rules, `check`, both builds
 * and the generated syntax reference all read this table, so a name cannot be known to one of
 * them and unknown to another.
 */

/**
 * How an attribute's text is read. Every directive attribute arrives as text.
 *
 * `path` is a file relative to the talk, handed to the component as its served path. `data` is
 * a file relative to the talk whose parsed content the build packs into the deck or page; the
 * component receives the content (or, outside a build, the served path to fetch).
 */
export type AttributeType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'path'
  | 'data'
  | { oneOf: readonly string[] };

/** One attribute a component accepts. */
export interface AttributeSpec {
  /** The attribute name as master types it (`src`, `view`, `mode`). */
  name: string;
  type: AttributeType;
  required?: boolean;
  /** The value used when master writes nothing, as text. */
  default?: string;
  /** One line for the syntax reference. */
  description: string;
}

/** One callable component. */
export interface ComponentSpec {
  /** The directive name master types: `chart` in `::chart{…}`. */
  name: string;
  /** `leaf` is written `::name{…}` on its own line; `container` is `:::name … :::`. */
  form: 'leaf' | 'container';
  /** The React component's export name in the components index (`Chart`). */
  component: string;
  attributes: readonly AttributeSpec[];
  /**
   * True when the build takes a still picture of every call: the component runs live and shows
   * the picture whenever it is not live. The reading rules give such a call `still`, the served
   * path of its picture (stillServedPath in cache.ts), whose file name is the call's still key.
   */
  still: boolean;
  /**
   * True when the component draws 3D (splat, pointcloud): the browser half of `check` confirms
   * each such call draws on the graphics card.
   */
  webgl?: boolean;
  /** One line for the syntax reference. */
  description: string;
}

/**
 * Every component a talk can call.
 *
 * The table, in this order (attributes with their type, default in brackets, `!` required;
 * every leaf also takes `caption` string):
 *
 *   chart       leaf       src data!, height number (420)                          still
 *   svg         leaf       src path!                                               no still
 *   html        leaf       src path!, height number (480)                          no still
 *   splat       leaf       src path!, view path, height number (540)               still
 *   pointcloud  leaf       src path!, view path, points number (2000000),
 *                          size number, color string, height number (540)          still
 *   video       leaf       src path!, start number (0), autoplay boolean (false),
 *                          loop boolean (false)                                    still
 *   compare     container  mode oneOf slider|wipe|side|grid, position number (50),
 *                          start number (0), sync boolean (true), link boolean (true),
 *                          columns number, height number, caption string             still
 *
 * Components: Chart, Svg, Html, Splat, PointCloud, Video, Compare. `webgl` is true for splat and
 * pointcloud only. `compare` holds two or more items, each an image line (a picture, or a video
 * by its file's ending) or a call of chart, svg, html, splat, pointcloud or video, its label in
 * brackets (`::chart[Ours]{src=…}`). Its mode has no default text: the divider (slider) for two
 * pictures or two videos, the grid for anything else (decided by the component, compareLayout).
 * `slider` and `wipe` name the one divider layout, for two pictures or two videos; `side` is one
 * row, `grid` rows of `columns`. `sync` false plays each video on its own, outside the divider
 * (compareSyncProblem). `link` false frees the items' views from one another.
 */
export const REGISTRY: readonly ComponentSpec[] = [
  {
    name: 'chart',
    form: 'leaf',
    component: 'Chart',
    still: true,
    description: 'A Plotly chart drawn from a figure file.',
    attributes: [
      { name: 'src', type: 'data', required: true, description: 'The Plotly figure: a JSON file with data and layout.' },
      { name: 'height', type: 'number', default: '420', description: 'The chart height in pixels.' },
      caption(),
    ],
  },
  {
    name: 'svg',
    form: 'leaf',
    component: 'Svg',
    still: false,
    description: 'An SVG drawn inside the page, so it follows light and dark.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The SVG file.' },
      caption(),
    ],
  },
  {
    name: 'html',
    form: 'leaf',
    component: 'Html',
    still: false,
    description: 'An HTML file run in an isolated frame.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The HTML file.' },
      { name: 'height', type: 'number', default: '480', description: 'The frame height in pixels.' },
      caption(),
    ],
  },
  {
    name: 'splat',
    form: 'leaf',
    component: 'Splat',
    still: true,
    webgl: true,
    description: 'A Gaussian splat scene viewed in 3D.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The scene: PLY, SOG, SPLAT, SPZ or KSPLAT.' },
      { name: 'view', type: 'path', description: 'A viewpoint file the viewer starts from.' },
      { name: 'height', type: 'number', default: '540', description: 'The viewer height in pixels.' },
      caption(),
    ],
  },
  {
    name: 'pointcloud',
    form: 'leaf',
    component: 'PointCloud',
    still: true,
    webgl: true,
    description: 'A point cloud viewed in 3D.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The cloud: PCD or PLY.' },
      { name: 'view', type: 'path', description: 'A viewpoint file the viewer starts from.' },
      { name: 'points', type: 'number', default: '2000000', description: 'The most points drawn.' },
      { name: 'size', type: 'number', description: 'The point size; automatic when absent.' },
      { name: 'color', type: 'string', description: "The colour of points the file gives none; the theme's accent when absent." },
      { name: 'height', type: 'number', default: '540', description: 'The viewer height in pixels.' },
      caption(),
    ],
  },
  {
    name: 'video',
    form: 'leaf',
    component: 'Video',
    still: true,
    description: 'A video.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The video file.' },
      { name: 'start', type: 'number', default: '0', description: 'Where playback starts, in seconds.' },
      { name: 'autoplay', type: 'boolean', default: 'false', description: 'Plays by itself when shown.' },
      { name: 'loop', type: 'boolean', default: 'false', description: 'Starts again at the end.' },
      caption(),
    ],
  },
  {
    name: 'compare',
    form: 'container',
    component: 'Compare',
    still: true,
    description: 'A block comparing two or more pictures, videos, charts, SVGs, HTML files or 3D scenes.',
    attributes: [
      {
        name: 'mode',
        type: { oneOf: ['slider', 'wipe', 'side', 'grid'] },
        description: 'The layout: slider or wipe (a divider, two pictures or two videos), side (one row) or grid.',
      },
      { name: 'position', type: 'number', default: '50', description: 'Where the divider starts, in percent.' },
      { name: 'start', type: 'number', default: '0', description: "The videos' start, in seconds." },
      {
        name: 'sync',
        type: 'boolean',
        default: 'true',
        description: 'Keeps the videos on one time under one control bar; false plays each on its own (not under the divider).',
      },
      {
        name: 'link',
        type: 'boolean',
        default: 'true',
        description: "Links the items' views: one zoom and place for the pictures, one range and hover for the charts, one camera for the scenes; false frees them.",
      },
      { name: 'columns', type: 'number', description: 'The number of columns of the grid; by the number of items and the width when absent.' },
      {
        name: 'height',
        type: 'number',
        description: "The height of a cell in pixels, for items without a size of their own (a chart, an HTML file, a scene; 360 when absent); pictures and videos take their own proportions.",
      },
      caption(),
    ],
  },
];

function caption(): AttributeSpec {
  return { name: 'caption', type: 'string', description: 'The text shown under it.' };
}

/** The video file extensions; any other file inside a comparison is an image. */
export const VIDEO_EXTENSIONS: readonly string[] = ['.mp4', '.m4v', '.mov', '.webm', '.mkv'];

/** What one item of a comparison is: a picture or a video by its image line, or the call it is written as. */
export type CompareKind = 'image' | 'video' | 'chart' | 'svg' | 'html' | 'splat' | 'pointcloud';

/** The calls a comparison takes as items, written inside it as `::name[label]{…}`. */
export const COMPARE_CALLS: readonly CompareKind[] = ['chart', 'svg', 'html', 'splat', 'pointcloud', 'video'];

/** The 3D kinds: drawn together in one canvas, behind one Enable. */
export const SCENE_KINDS: readonly CompareKind[] = ['splat', 'pointcloud'];

/**
 * The layout a comparison takes.
 *
 * @param kinds - Its items' kinds, in order.
 * @param mode - The written `mode`, if any.
 * @returns `divider` for `slider` and `wipe`, and when no mode is written for two pictures or two
 *   videos (two pictures whose proportions differ are put in a grid by the component once it
 *   knows them); `side` for `side`; `grid` otherwise.
 */
export function compareLayout(kinds: readonly CompareKind[], mode?: string): 'divider' | 'side' | 'grid' {
  if (mode === 'slider' || mode === 'wipe') return 'divider';
  if (mode === 'side') return 'side';
  if (mode === 'grid') return 'grid';
  const two = kinds.length === 2 && kinds[0] === kinds[1] && (kinds[0] === 'image' || kinds[0] === 'video');
  return two ? 'divider' : 'grid';
}

/**
 * The columns of a comparison's grid when `columns` is not written: two for two to four items
 * (as a grid of videos always had), three for five to nine, four beyond; never more than the
 * width holds at `minCell` pixels a cell, and at least one.
 *
 * @param n - The number of items.
 * @param width - The comparison's width in pixels; no bound when absent.
 * @param minCell - The narrowest cell, in pixels.
 */
export function autoColumns(n: number, width?: number, minCell = 220): number {
  const wanted = n <= 4 ? Math.min(Math.max(n, 1), 2) : n <= 9 ? 3 : 4;
  if (width === undefined || width <= 0) return wanted;
  return Math.max(1, Math.min(wanted, Math.floor(width / minCell)));
}

/**
 * Returns why a comparison's `sync=false` cannot hold, or undefined when it can (or sync is on).
 *
 * `sync` applies to videos only: on a comparison without a video, `sync=false` changes nothing
 * and is reported so. Videos on separate times are not compared under the divider, where two
 * moments would share one picture: there the comparison stays synced.
 *
 * @param sync - The `sync` value read (true when not written).
 * @param mode - The written `mode`, if any.
 * @param kinds - The kinds of the comparison's items, in order; with none known, the layout alone judges.
 */
export function compareSyncProblem(sync: boolean, mode: string | undefined, kinds: readonly CompareKind[]): string | undefined {
  if (sync) return undefined;
  if (kinds.length > 0 && !kinds.includes('video')) return 'sync applies to videos only: this comparison holds none, so sync=false changes nothing';
  const layout = kinds.length > 0 ? compareLayout(kinds, mode) : mode === 'slider' || mode === 'wipe' || mode === undefined ? 'divider' : 'grid';
  if (layout !== 'divider') return undefined;
  return 'sync=false needs the videos side by side or in a grid (mode=side or mode=grid); under the divider the videos stay synced';
}

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** A count in words up to ten, in digits beyond. */
function inWords(n: number): string {
  return NUMBERS[n] ?? String(n);
}

/**
 * Checks a comparison's items against its mode. The comparison shows this as its `items` card,
 * and the reading rules report it on the block's line, so check says what the card would.
 *
 * @param items - The items, each with its kind.
 * @param mode - The written `mode`, if any.
 * @param columns - The written `columns`, if any.
 * @returns undefined when they fit, else the `items` card's text, the first that applies:
 *   "A comparison needs two items or more; this one has one." / "A divider compares two pictures
 *   or two videos; …" (`slider` or `wipe` on anything else) / "\"columns\" is a whole number from
 *   1 up; …". No number of items is too many, and items of different kinds share a grid.
 */
export function checkItems(
  items: readonly { kind: CompareKind }[],
  mode?: 'slider' | 'wipe' | 'side' | 'grid',
  columns?: number,
): string | undefined {
  const n = items.length;
  if (n < 2) return `A comparison needs two items or more; this one has ${inWords(n)}.`;
  if (mode === 'slider' || mode === 'wipe') {
    const kinds = new Set(items.map((i) => i.kind));
    const fits = n === 2 && kinds.size === 1 && (kinds.has('image') || kinds.has('video'));
    if (!fits) return `A divider compares two pictures or two videos; this one has ${describe(items)}. Write mode=grid, or leave the mode out.`;
  }
  if (columns !== undefined && !(Number.isInteger(columns) && columns >= 1)) return `"columns" is a whole number from 1 up; this one is ${columns}.`;
  return undefined;
}

/** A comparison's items in words: "three pictures", "a picture and a chart", "two charts and a splat". */
function describe(items: readonly { kind: CompareKind }[]): string {
  const names: Record<CompareKind, [string, string]> = {
    image: ['picture', 'pictures'],
    video: ['video', 'videos'],
    chart: ['chart', 'charts'],
    svg: ['SVG', 'SVGs'],
    html: ['HTML file', 'HTML files'],
    splat: ['splat', 'splats'],
    pointcloud: ['point cloud', 'point clouds'],
  };
  const counts = new Map<CompareKind, number>();
  for (const i of items) counts.set(i.kind, (counts.get(i.kind) ?? 0) + 1);
  const parts = [...counts].map(([k, c]) => (c === 1 ? `${/^[AEIOUH]|^SVG/.test(names[k][0]) ? 'an' : 'a'} ${names[k][0]}` : `${inWords(c)} ${names[k][1]}`));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!;
}

/**
 * The card's words for a comparison holding an item it does not draw: an image line naming a web
 * address or a file outside `talks/`, a call of a component a comparison does not take (a
 * comparison, a diagram), pasted HTML.
 */
export const PASTED_ITEMS =
  "A comparison draws pictures, videos, charts, SVGs, HTML files, splats and point clouds of the talk's own files: write each item as an image line, ![label](file), or as a call, ::chart[label]{src=…}, its file under talks/, not as a web address, another component or pasted HTML.";

/** Whether a path names a video, by VIDEO_EXTENSIONS, its query or fragment set aside. */
export function isVideoPath(path: string): boolean {
  const file = path.split(/[?#]/)[0].toLowerCase();
  return VIDEO_EXTENSIONS.some((ext) => file.endsWith(ext));
}

/**
 * Returns the component a directive name calls.
 *
 * @param name - The directive name as written, without colons.
 * @returns The component's spec, or undefined when no component has that name.
 */
export function findComponent(name: string): ComponentSpec | undefined {
  return REGISTRY.find((spec) => spec.name === name);
}

/** One call's attributes read to their types. Paths, data files and strings stay as written. */
export type AttributeValues = Record<string, unknown>;

/** One problem of one attribute, in plain words; `check` adds the file and the line. */
export interface AttributeProblem {
  /** The attribute's name as written (`scr`), or the missing one's (`src`). */
  attribute: string;
  /** Names the attribute in quotes: `"height" must be a number`. */
  message: string;
}

/** What reading one call's attributes gives. */
export interface ReadAttributes {
  /** Every attribute written without a problem, plus the default of every one not written. */
  values: AttributeValues;
  /** The problems, in the order the attributes were written, then the missing ones. */
  problems: AttributeProblem[];
}

/**
 * Reads one call's attributes as the component's table row says.
 *
 * Never throws. An attribute with a problem is left out of the values, so its default (if any)
 * stands in its place.
 *
 * @param spec - The component called.
 * @param attributes - The call's attributes as written; a bare attribute (`{autoplay}`) is ''.
 * @returns The typed values and the problems.
 */
export function readAttributes(
  spec: ComponentSpec,
  attributes: Readonly<Record<string, string>>,
): ReadAttributes {
  const values: AttributeValues = {};
  const problems: AttributeProblem[] = [];
  for (const [name, text] of Object.entries(attributes)) {
    const attribute = spec.attributes.find((a) => a.name === name);
    if (!attribute) {
      problems.push({ attribute: name, message: `${spec.name} has no attribute "${name}"` });
      continue;
    }
    const read = readValue(attribute, text);
    if ('problem' in read) problems.push({ attribute: name, message: read.problem });
    else values[name] = read.value;
  }
  for (const attribute of spec.attributes) {
    if (attribute.required && !Object.hasOwn(attributes, attribute.name)) {
      problems.push({ attribute: attribute.name, message: `"${attribute.name}" is required` });
    }
  }
  // Defaults also stand in for a written attribute whose text had a problem.
  for (const attribute of spec.attributes) {
    if (Object.hasOwn(values, attribute.name) || attribute.default === undefined) continue;
    const read = readValue(attribute, attribute.default);
    if ('value' in read) values[attribute.name] = read.value;
  }
  return { values, problems };
}

/** Reads one attribute's text to its type, or says in plain words why it cannot. */
function readValue(attribute: AttributeSpec, text: string): { value: unknown } | { problem: string } {
  const { name, type } = attribute;
  if (type === 'number') {
    const value = Number(text);
    if (text.trim() === '' || !Number.isFinite(value)) return { problem: `"${name}" must be a number` };
    return { value };
  }
  if (type === 'boolean') {
    if (text === '' || text === 'true') return { value: true };
    if (text === 'false') return { value: false };
    return { problem: `"${name}" must be yes or no: written bare, true or false` };
  }
  if (typeof type === 'object') {
    if (type.oneOf.includes(text)) return { value: text };
    return { problem: `"${name}" must be one of ${type.oneOf.join(', ')}` };
  }
  return { value: text };
}

/**
 * Reads the props a component received, by its table row: the attributes as the reading rules
 * pass them (text, defaults filled as text) or as a caller passes them (already typed).
 *
 * Every component calls this once per render, so a talk's `height="300"` and a test's
 * `height={300}` mean the same. Props that are not attributes (`still`, `line`, `children`)
 * are left out; a `data` prop that is already parsed content is kept as is.
 *
 * @param name - The component's directive name (`chart`).
 * @param props - The props received.
 * @returns The typed values, defaults filled; a value with a problem falls back to its default.
 * @throws Error when the table has no component of that name (a bug, never master's typo).
 */
export function readProps(
  name: string,
  props: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const spec = findComponent(name);
  if (!spec) throw new Error(`no component "${name}" in the table`);
  const texts: Record<string, string> = {};
  const packed: Record<string, unknown> = {};
  for (const attribute of spec.attributes) {
    const value = props[attribute.name];
    if (value === undefined) continue;
    if (attribute.type === 'data' && typeof value !== 'string') packed[attribute.name] = value;
    else texts[attribute.name] = String(value);
  }
  const { values } = readAttributes(spec, texts);
  return { ...values, ...packed };
}
