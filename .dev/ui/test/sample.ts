// What the tests put in review: a PDF pdf.js reads and the hub takes, a doc with a formula, a
// diagram, a table and a picture, and a small LaTeX section.

/** A PDF with real text, one list of lines per page (Helvetica, letter size), as a build tool would write it. `link`:
 *  a link to that address over the first line of the first page. `boxes[i]`: filled rectangles drawn on page i, each
 *  [x, y, w, h, grey] in points from the lower left with grey from 0 (black) to 1, a change of the picture alone. */
export function pdfOf(pages: string[][], link?: string, boxes: [number, number, number, number, number][][] = []): Buffer {
  return drawnPdf(pages.map((lines, i) => `${(boxes[i] ?? []).map(([x, y, w, h, g]) => `${g} g ${x} ${y} ${w} ${h} re f `).join('')}0 g BT /F1 12 Tf 72 720 Td 18 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`), link);
}

/** A page of two columns, as a paper has them: the lines of the left one, then the right one's, 8 points apart where the
 *  left one's are 230 points wide. */
export const twoColumns = (left: string[], right: string[]): Buffer => {
  const column = (x: number, lines: string[]) => `BT /F1 10 Tf ${x} 700 Td 12 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
  return drawnPdf([`0 g ${column(72, left)} ${column(310, right)}`]);
};

const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
/** A PDF of what draws each of its pages. */
function drawnPdf(pages: string[], link?: string): Buffer {
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' '), annot = 4 + pages.length * 2;
  objs.push('<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (const [i, text] of pages.entries()) {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R${link && i === 0 ? ` /Annots [${annot} 0 R]` : ''} >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  if (link) objs.push(`<< /Type /Annot /Subtype /Link /Rect [66 710 420 736] /Border [0 0 0] /A << /S /URI /URI (${esc(link)}) >> >>`);
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  for (const [i, o] of objs.entries()) { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A markdown doc with a heading, a formula, a mermaid diagram, a table and a picture link. */
export const SAMPLE_DOC = `# Depth proposal

We compare two losses on the indoor split. The scale-invariant loss is
$$L = \\frac{1}{n}\\sum_i d_i^2 - \\frac{1}{n^2}\\Big(\\sum_i d_i\\Big)^2$$

\`\`\`mermaid
graph LR
  A[images] --> B[encoder] --> C[depth]
\`\`\`

| Loss | AbsRel |
|---|---|
| L1 | 0.112 |
| SI | 0.098 |

![loss curve](figures/loss.png)

The plan is to run both for 20 epochs.
`;

/** A small LaTeX section. */
export const SAMPLE_TEX = `\\section{Method}
% the method in one paragraph
We train a depth network on the indoor split
with the scale-invariant loss~\\cite{eigen2014}.
The encoder is \\emph{frozen} for the first five epochs.

\\begin{equation}
L = \\frac{1}{n}\\sum_i d_i^2
\\end{equation}
`;

/** A small PNG (40 × 20, one colour): the picture SAMPLE_DOC links to, figures/loss.png. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAIAAABwJOjsAAAAJElEQVR4nGM4URE1IIhh1OJRi0ctHrV41OJRi0ctHrV45FgMAKyqAYxsf10IAAAAAElFTkSuQmCC', 'base64');
