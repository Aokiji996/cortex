// Which viewer draws a file under review, by what it is.
//
// | The file | Viewer |
// |---|---|
// | markdown (.md, .markdown) | `doc.tsx`: the doc drawn |
// | markdown of another ending, a text (`text`) | `source.tsx`: the text as it is, with line numbers |
// | latex | `source.tsx` beside `pdf.tsx` |
// | pdf | `pdf.tsx` |
// | image | `picture.tsx` |
// | outer | `outer.tsx` |
// | a file the page does not draw (`other`) | `other.tsx` |
import type { OpenKind } from '../../store.ts';
import { isMd } from '../../text.ts';

export type Viewer = 'doc' | 'source' | 'latex' | 'pdf' | 'picture' | 'outer' | 'other';

export function viewerOf(kind: OpenKind, path: string): Viewer {
  switch (kind) {
    case 'markdown': return isMd(path) ? 'doc' : 'source';
    case 'text': return 'source';
    case 'latex': return 'latex';
    case 'pdf': return 'pdf';
    case 'image': return 'picture';
    case 'outer': return 'outer';
    default: return 'other';
  }
}
