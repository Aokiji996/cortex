// The first topic of Learn at five moments, as the browser and unit tests of Learn stand on it: Spherical Harmonics at
// its aim, at its outline, at every chapter's points, with one chapter's text, and with one answer to an Ask in that
// chapter. The aim, the outline, the chapter "Bands" at its points, the paragraph under its third point and the answer
// are the samples of the old read space's skill `learn`, word for word. The four other chapters are written in the
// same form: three points each, every one with its source line. Every path is from the library project's `openspec`
// folder.
import type { Read } from '../../src/read/learn-outline.ts';
import type { DocsTree } from '../../src/read/types.ts';

export const LEARN = 'learn';
export const TOPIC = 'spherical-harmonics';
/** The topic's folder from the `openspec` folder. */
export const AT = `${LEARN}/${TOPIC}`;
export const MATH = '3D Gaussian Splatting';

/** The learn folder's `index.md`: the topic's line, which links the outline also while that is not written. */
export const ROOT_INDEX = '- [ ] [Spherical Harmonics](spherical-harmonics/index.md)\n';

/** Level 1, `goal.md` (the skill's sample). */
export const AIM = String.raw`# Spherical Harmonics

## Aim
Read the view-dependent colour part of a splatting paper and say what the 16 numbers per colour
channel of a Gaussian do.

You have it when you can:
- say why degree 3 means 16 numbers per colour channel, and 48 for RGB;
- compute a Gaussian's colour at degree 1 by hand, from four coefficients and a view direction;
- say what a low degree keeps and what it loses.

## Rests on
- Vectors and unit directions: taken as known.
- Orthonormal bases: no lesson yet; the one fact needed is taught here.

## Sources
- [[3D Gaussian Splatting#View-dependent color with spherical harmonics]], your math chapter:
  its sections "Real spherical harmonics" and "Color of a Gaussian".

## Left out
- Rotating the coefficients: not needed to read a colour.
`;

/** Level 2, `index.md` (the skill's sample). */
export const OUTLINE = String.raw`# Spherical Harmonics

Aim: [goal.md](goal.md)

- [ ] [Sum of basis functions](01-sum-of-basis-functions.md): a function on the sphere is a weighted sum of fixed basis functions.
- [ ] [Bands](02-bands.md): band l has 2l+1 of them, so bands 0 to 3 hold 16.
- [ ] [Orthonormal](03-orthonormal.md): they are orthonormal, so a coefficient is one integral.
- [ ] [Cutting at a low band](04-band-limit.md): cutting at a low band keeps the smooth part and loses sharp highlights.
- [ ] [Colour of a Gaussian](05-colour-of-a-gaussian.md): a Gaussian's colour is that sum at the view direction, plus 0.5, clamped at 0.
`;

/** Level 3, the chapter "Bands" at its points (the skill's sample). */
export const BANDS_POINTS = String.raw`---
level: points
---
# Bands

## Band $l$ is the $2l+1$ harmonic polynomials of degree $l$ in $x, y, z$, kept on the unit sphere
From: [[3D Gaussian Splatting#Real spherical harmonics]], "Band $l$ consists of the $2l+1$ harmonic homogeneous polynomials"

## Bands 0 to $L$ together hold $(L+1)^2$ functions: 1, 4, 9, 16
From: [[3D Gaussian Splatting#Real spherical harmonics]], "Bands $0..L$ contain $(L+1)^2$ functions"

## Band 0 is one constant, 0.2821; band 1 is three: $-0.4886\,y$, $0.4886\,z$, $-0.4886\,x$
From: [[3D Gaussian Splatting#Real spherical harmonics]], the table's rows 0 to 3

## 3DGS stops at band 3: 16 numbers per colour channel of a Gaussian, 48 for RGB
From: [[3D Gaussian Splatting#Color of a Gaussian]] ($L = 3$); worked here: 3 × 16 = 48
`;

/** The paragraph the skill's sample writes under the third point of "Bands". */
export const BANDS_PARAGRAPH = String.raw`Take the direction straight along $y$: $(x, y, z) = (0, 1, 0)$. The three band-1 functions give
$-0.4886$, $0$ and $0$: only the first one answers. So band 1 is three numbers that say how much
the function leans along each axis.
`;

/** The answer to an Ask on the third point's heading (the skill's sample). */
export const BANDS_ANSWER = String.raw`> [!question] Why the minus on y and x, and none on z?
> The signs are a convention, the Condon–Shortley phase, which the reference code's constants carry.
> They change no picture: the coefficients are learnt, so one learnt against $-y$ comes out with the other sign.
>
> From: [[3D Gaussian Splatting#Real spherical harmonics]], "The signs carry the Condon–Shortley phase" and "It learns the coefficients directly by gradient descent"; worked here: $k\cdot(-0.4886\,y) = (-k)\cdot 0.4886\,y$
`;

/** The heading of the third point of "Bands", the one master asks on, and the line it stands on in the file. */
export const ASKED_POINT = String.raw`## Band 0 is one constant, 0.2821; band 1 is three: $-0.4886\,y$, $0.4886\,z$, $-0.4886\,x$`;
export const ASKED_LINE = 12;
export const ASKED_FORMULA = String.raw`-0.4886\,y`;
export const QUESTION = 'Why the minus on y and x, and none on z?';

const point = (words: string, from: string): string => `## ${words}\nFrom: [[${MATH}#${from}\n`;
const chapter = (title: string, points: readonly [string, string][]): string => `---\nlevel: points\n---\n# ${title}\n\n${points.map(([w, f]) => point(w, f)).join('\n')}`;

/** The five chapters of the outline, by file name, each at its points. */
export const CHAPTERS: Readonly<Record<string, string>> = {
  '01-sum-of-basis-functions.md': chapter('Sum of basis functions', [
    ['A function on the sphere is written as a weighted sum of fixed basis functions', 'Real spherical harmonics]], "a function on the sphere is expanded in the basis"'],
    ['The basis functions are the same for every Gaussian; only the weights differ', 'Color of a Gaussian]], "each Gaussian stores its own coefficients"'],
    ['A weight is one number per basis function and colour channel', 'Color of a Gaussian]], the coefficients $c_{lm}$'],
  ]),
  '02-bands.md': BANDS_POINTS,
  '03-orthonormal.md': chapter('Orthonormal', [
    ['Two different basis functions multiply to zero when integrated over the sphere', 'Real spherical harmonics]], "the basis is orthonormal"'],
    ['A basis function integrated against itself gives one', 'Real spherical harmonics]], "the basis is orthonormal"'],
    ['So a coefficient is one integral of the function against its basis function', 'Real spherical harmonics]], the projection formula'],
  ]),
  '04-band-limit.md': chapter('Cutting at a low band', [
    ['A low band changes slowly over the sphere, a high band quickly', 'Real spherical harmonics]], "higher bands carry finer angular detail"'],
    ['Cutting the sum at band 3 keeps the smooth part of the colour', 'Color of a Gaussian]] ($L = 3$)'],
    ['What is cut is the sharp part: a mirror-like highlight is lost', 'Color of a Gaussian]], "sharp highlights are not represented"'],
  ]),
  '05-colour-of-a-gaussian.md': chapter('Colour of a Gaussian', [
    ['The colour of a Gaussian is its sum of basis functions at the view direction', 'Color of a Gaussian]], the colour formula'],
    ['Then 0.5 is added and the result is clamped at 0', 'Color of a Gaussian]], "plus 0.5, clamped at 0"'],
    ['The view direction is the unit vector from the camera to the Gaussian', 'Color of a Gaussian]], "the normalised direction"'],
  ]),
};

const TEXTS: readonly string[] = [
  'Degree $l$ polynomials that solve Laplace\'s equation come in a family of exactly $2l+1$ independent ones.\nOn the unit sphere only their direction matters, so each is a function of where you look.',
  'Add the families up: $1 + 3 + 5 + 7 = 16$. Stopping one band earlier leaves $9$.',
  BANDS_PARAGRAPH.trimEnd(),
  'Each Gaussian carries 16 weights for red, 16 for green and 16 for blue.\nThat is most of what a Gaussian stores.',
];

/** A chapter at its points with a paragraph added under each point after its source line: nothing else moves. */
function withText(points: string, texts: readonly string[], after: Readonly<Record<number, string>> = {}): string {
  const [head, ...rest] = points.replace('level: points', 'level: text').split('\n## ');
  return [head, ...rest.map((p, i) => {
    const [heading, from] = p.trimEnd().split('\n');
    return `${heading}\n${from}\n\n${after[i] ? `${after[i]!.trimEnd()}\n\n` : ''}${texts[i] ?? ''}\n`;
  })].join('\n## ');
}

/** Level 4, "Bands" at its text: the same points and source lines, a paragraph under each. */
export const BANDS_TEXT = withText(BANDS_POINTS, TEXTS);
/** "Bands" at its text with the answer to master's Ask, right after the `From:` line of the point asked on. */
export const BANDS_ANSWERED = withText(BANDS_POINTS, TEXTS, { 2: BANDS_ANSWER });

export type Moment = 'aim' | 'outline' | 'points' | 'text' | 'answer';
export const MOMENTS: readonly Moment[] = ['aim', 'outline', 'points', 'text', 'answer'];

/** The files of the learn folder at one moment, by their path from the `openspec` folder. */
export function lessonAt(moment: Moment): Record<string, string> {
  const files: Record<string, string> = { [`${LEARN}/index.md`]: ROOT_INDEX, [`${AT}/goal.md`]: AIM };
  if (moment === 'aim') return files;
  files[`${AT}/index.md`] = OUTLINE;
  if (moment === 'outline') return files;
  for (const [name, text] of Object.entries(CHAPTERS)) files[`${AT}/${name}`] = text;
  if (moment === 'points') return files;
  files[`${AT}/02-bands.md`] = moment === 'text' ? BANDS_TEXT : BANDS_ANSWERED;
  return files;
}

/** A learn folder's tree as the page makes it of the hub's `tree`, from files and their texts, with how the outline reads them. */
export function treeOf(files: Readonly<Record<string, string>>): { tree: DocsTree; read: (p: string) => Read | undefined } {
  const dirs = new Map<string, string>();
  for (const f of Object.keys(files)) {
    const parts = f.split('/');
    for (let i = 2; i < parts.length; i++) dirs.set(parts.slice(0, i).join('/'), parts.slice(0, i - 1).join('/'));
  }
  const tree: DocsTree = {
    root: LEARN, exists: true, truncated: false, all: Object.keys(files).sort(),
    dirs: [...dirs].sort().map(([path, parent]) => ({ path, parent })),
    files: Object.keys(files).sort().map((path) => ({ path, size: new TextEncoder().encode(files[path]!).length, modified_at: '2026-12-08T10:00:00Z' })),
  };
  return { tree, read: (p) => (p in files ? { text: files[p]! } : undefined) };
}
