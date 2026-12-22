// A folder of the machine as master reads it (65): the home part of the path reads `~`
// (`/home/<user>/…`, `/Users/<user>/…`, `/root/…`); the whole path stays in the title.

/** `~/ws/01-projects/vggt_any` for `/home/master/ws/01-projects/vggt_any`. Any other path
 *  stays as it is. */
export function shortPath(path: string): string {
  const m = /^\/(?:home|Users)\/[^/]+(\/.*)?$/.exec(path) ?? /^\/root(\/.*)?$/.exec(path);
  if (!m) return path;
  return `~${m[1] ?? ''}`;
}

/** Every folder of the machine in some words, read as `shortPath` reads it. */
export function shortPaths(words: string): string {
  return words.replace(/(^|[\s'"(`])((?:\/home|\/Users)\/[^/\s'"`)]+|\/root)(?=\/|[\s'"`):,.]|$)/g, (_m, before: string) => `${before}~`);
}
