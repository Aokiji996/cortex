/**
 * The site's component map: Docusaurus's own page components with the library's added, so a
 * page calls a component without importing it; with them the site's file link (host/FileLink.tsx).
 * The page's `a` renders a pasted link the link step marked as leading to a served file as that
 * plain file link; every other `a` stays Docusaurus's. The page's `pre` keeps a pasted `<pre>` as
 * a preformatted block; a fenced code block stays Docusaurus's.
 */
import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react';
import MDXComponents from '@theme-original/MDXComponents';
import { COMPONENTS } from '@present/components';
import { mdxComponents } from '../host/components';
import { FileLink } from '../host/FileLink';
import { FILE_LINK_ATTRIBUTE, FILE_LINK_COMPONENT } from '../host/file-link-name';

// The site's own file link joins the library's components, under the same clash check.
const map = mdxComponents(MDXComponents, { ...COMPONENTS, [FILE_LINK_COMPONENT]: FileLink });
const SiteLink = map.a as (props: ComponentProps<'a'>) => ReactNode;
const SitePre = map.pre as (props: ComponentProps<'pre'>) => ReactNode;

/**
 * The page's `a`: a marked file link as a plain `<a>` with everything written on it but the
 * mark (as FileLink renders a Markdown one), any other through Docusaurus's link.
 */
function PageLink(props: ComponentProps<'a'> & { [FILE_LINK_ATTRIBUTE]?: unknown }): ReactNode {
  if (props[FILE_LINK_ATTRIBUTE] === undefined) return <SiteLink {...props} />;
  const { [FILE_LINK_ATTRIBUTE]: _marked, ...rest } = props;
  return <a {...rest} />;
}

/**
 * The page's `pre`: a fenced code block (one code element inside) through Docusaurus's, which
 * hands its code to the site's code block and drops the `pre` itself; any other, as pasted HTML
 * writes it, a plain `<pre>`, so its lines and spaces show as written.
 */
function PagePre(props: ComponentProps<'pre'>): ReactNode {
  const children = Children.toArray(props.children);
  if (children.length === 1 && isValidElement(children[0]) && children[0].type === map.code) return <SitePre {...props} />;
  return <pre {...props} />;
}

export default { ...map, a: PageLink, pre: PagePre };
