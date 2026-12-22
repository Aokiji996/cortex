/**
 * A page's link to a file beside it, as a plain `<a href>` at the file's served address.
 *
 * Not Docusaurus's link: that one would put the site's address in front of the served one and
 * check the address as a page of the site. The link step (markdown-links.ts) places it.
 */
import type { ReactNode } from 'react';

/** Props of a file link. */
export interface FileLinkProps {
  /** The file's served address, as the link step computed it. */
  href: string;
  title?: string;
  children?: ReactNode;
}

/** Renders the link. */
export function FileLink({ href, title, children }: FileLinkProps): ReactNode {
  return (
    <a href={href} title={title}>
      {children}
    </a>
  );
}
