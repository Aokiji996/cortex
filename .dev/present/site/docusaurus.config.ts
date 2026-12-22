/**
 * The site's Docusaurus configuration: the options buildSite hands over through the environment.
 */
import type { Config } from '@docusaurus/types';
import { optionsFromEnv, siteConfig } from './src/config';

const config: Config = siteConfig(optionsFromEnv(process.env));

export default config;
