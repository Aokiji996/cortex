// A file of the `openspec` folder the page does not draw (the tree's type `other`: a checkpoint, an
// archive, any binary that is no picture or PDF): listed, named with its size, never drawn. The
// hub serves no such file, so there is nothing to open in a new tab either.
import { size as sizeOf } from '../../text.ts';
import { Empty } from '../parts.tsx';

/** `href` is taken for the viewers' table and not used: the hub does not serve such a file. */
export function OtherView({ name, size }: { name: string; size: number; href?: string }) {
  const base = name.slice(name.lastIndexOf('/') + 1);
  return <div class="other-file" data-other=""><Empty icon="file" title={name} text={`${base} is not a text, a PDF or a picture: the page does not draw it. It is ${sizeOf(size)}.`} /></div>;
}
