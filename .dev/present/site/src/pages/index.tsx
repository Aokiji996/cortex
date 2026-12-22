/**
 * The site's home page: a link to every page, the newest first.
 */
import type { ReactNode } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { pageLabel, type PageEntry } from '../label';

/** Renders the list of pages. */
export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const pages = (siteConfig.customFields?.pages ?? []) as PageEntry[];
  return (
    <Layout title={siteConfig.title}>
      <main style={{ padding: '2rem' }}>
        <h1>{siteConfig.title}</h1>
        {pages.length === 0 ? (
          <p>No pages yet.</p>
        ) : (
          <ul>
            {pages.map(({ name, title }) => (
              <li key={name}>
                <Link to={`/${encodeURIComponent(name)}`}>{pageLabel(name, title)}</Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </Layout>
  );
}
