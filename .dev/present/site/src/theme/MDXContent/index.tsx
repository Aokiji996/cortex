/**
 * Docusaurus's MDXContent, wrapped: every page's content renders inside the site's host.
 *
 * Here, unlike the site's Root, the colour-mode switch is readable: Root sits above the provider
 * that holds it.
 */
import type { ReactNode } from 'react';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useColorMode } from '@docusaurus/theme-common';
import MDXContent from '@theme-original/MDXContent';
import { DocsHost } from '../../host/DocsHost';

/** Props Docusaurus passes to MDXContent. */
export interface MDXContentProps {
  children?: ReactNode;
}

/**
 * Renders the original MDXContent inside DocsHost.
 *
 * @param props - Docusaurus's props, passed through unchanged.
 */
export default function MDXContentWrapper(props: MDXContentProps): ReactNode {
  const { colorMode } = useColorMode();
  const { customFields } = useDocusaurusContext().siteConfig;
  return (
    <DocsHost theme={colorMode} assetBase={String(customFields?.assetBase ?? '/')}>
      <MDXContent {...props} />
    </DocsHost>
  );
}
