// Where the hub is: as `hub mcp` finds it (.dev/contract/README.md, Finding the hub), with the
// setting first and the hub's own address last.

import fs from 'node:fs';
import path from 'node:path';
import { hubAddress, isLocalHub } from './client.ts';

export const DEFAULT_URL = 'http://127.0.0.1:46600';

export interface Sources {
  /** The setting hubReview.url. */
  setting?: string;
  /** HUB_URL of the extension host's environment. */
  env?: string;
  /** The setting hubReview.varDir: the hub's store folder. */
  varDir?: string;
  /** The store folder baked in at build time (.dev/var beside the plugin). */
  builtVar?: string;
}

/** An address on this machine, written as an origin; undefined for anything else. */
function local(url: string | undefined): string | undefined {
  if (!url?.trim()) return undefined;
  try {
    return isLocalHub(url) ? hubAddress(url) : undefined;
  } catch {
    return undefined;
  }
}

/** The `url` of `<dir>/engine.json`, which the hub writes at its start and removes at a clean stop. */
function fromStore(dir: string | undefined): string | undefined {
  if (!dir?.trim()) return undefined;
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'engine.json'), 'utf8'))?.url;
  } catch {
    return undefined;
  }
}

/**
 * The hub's address: the setting, HUB_URL, engine.json in the store folder, the default.
 * A setting that is no address on this machine is an error master is shown; a bad value of the
 * environment or the file is passed over.
 */
export function hubUrl(s: Sources): string {
  if (s.setting?.trim()) {
    const url = local(s.setting);
    if (!url) throw new Error(`The setting hubReview.url, "${s.setting}", is not the address of a hub on this machine, like ${DEFAULT_URL}`);
    return url;
  }
  return local(s.env) ?? local(fromStore(s.varDir?.trim() ? s.varDir : s.builtVar)) ?? DEFAULT_URL;
}
