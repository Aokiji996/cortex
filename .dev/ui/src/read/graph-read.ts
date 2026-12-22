// What the graph of Math and Learn reads besides their lists: the vault's math and learn folders, the texts of the
// chapters and lessons (each again only when its size or time moved), master's topics and the Library's papers. A part
// that cannot be read is left out: the graph shows what is there.
import { useRef } from 'preact/hooks';
import type { State, Store } from '../store.ts';
import type { TreeFile } from '../types.ts';
import type { ReadApi } from './api.ts';
import { readApi, useDocsChanged, useEngineEvent, useLoad, type Loaded } from './common.tsx';
import { LIBRARY, MATH_ROOT } from './data.ts';
import { mathFiles, parseTopics, VAULT_LEARN, VAULT_MATH, type ChapterFile, type LessonSource, type Study } from './graph-data.ts';
import { buildOutline, LEARN_ROOT, outlineFiles } from './learn-outline.ts';
import type { DocsTree, Paper } from './types.ts';

type Texts = Map<string, { stamp: string; text: string }>;
const none = <T,>(value: T) => (): T => value;

const vaultFiles = async (store: Store, root: string): Promise<{ files: TreeFile[]; dirs: { path: string; parent: string }[] }> => {
  try { return await store.api.vaultTree(root); } catch { return { files: [], dirs: [] }; }
};
const vaultText = async (store: Store, path: string): Promise<string> => new TextDecoder().decode((await store.api.vaultBytes(path)).bytes);
const docsTree = (api: ReadApi, root: string): Promise<DocsTree> => api.docsTree(LIBRARY, root).catch(none<DocsTree>({ root, exists: false, truncated: false, all: [], dirs: [], files: [] }));

/** The text at `key`, read with `read` unless it was read at this `stamp`; '' for one that cannot be read. */
async function text(texts: Texts, key: string, stamp: string, read: () => Promise<string>): Promise<string> {
  const had = texts.get(key);
  if (had?.stamp === stamp) return had.text;
  try { const got = await read(); texts.set(key, { stamp, text: got }); return got; } catch { return ''; }
}
const stampOf = (f: TreeFile): string => `${f.size}/${f.modified_at}`;

/** What the graph of Math and Learn holds; read again when the project's docs or the vault change. The papers' own stream is not
 *  followed for it: a browser holds six connections to one address, and a paper's title seldom changes. */
export function useStudy(store: Store, conn: State['conn']): Loaded<Study> {
  const texts = useRef<Texts>(new Map()), api = readApi(store), projectText = async (path: string) => (await api.docText(LIBRARY, path)).text;
  const lessons = async (place: string, tree: DocsTree, read: (path: string) => Promise<string>): Promise<LessonSource> => {
    const want = new Set(outlineFiles(tree)), held = new Map<string, string>();
    await Promise.all(tree.files.filter((f) => want.has(f.path)).map(async (f) => { held.set(f.path, await text(texts.current, `${place}:${f.path}`, stampOf(f), () => read(f.path))); }));
    return { view: buildOutline(tree, (p) => (held.has(p) ? { text: held.get(p)! } : undefined)), text: (p) => held.get(p) ?? '' };
  };
  const got = useLoad<Study>(conn, 'study', async () => {
    const [math, vaultMath, learn, vaultLearn, papers] = await Promise.all([docsTree(api, MATH_ROOT), vaultFiles(store, VAULT_MATH), docsTree(api, LEARN_ROOT), vaultFiles(store, VAULT_LEARN), api.items().catch(none<Paper[]>([]))]);
    // the vault's lessons stand under the same paths as the project's, so one lesson is one node
    const here = (p: string) => (p === VAULT_LEARN || p.startsWith(`${VAULT_LEARN}/`) ? LEARN_ROOT + p.slice(VAULT_LEARN.length) : p), files = vaultLearn.files.map((f) => ({ ...f, path: here(f.path) }));
    const mine: DocsTree = { root: LEARN_ROOT, exists: files.length > 0, truncated: false, all: files.map((f) => f.path), files, dirs: vaultLearn.dirs.map((d) => ({ path: here(d.path), parent: here(d.parent) })) };
    const list = vaultMath.files.find((f) => f.path.toLowerCase() === `${VAULT_MATH}/topics.md`);
    const [topics, project, vault, chapters] = await Promise.all([
      list ? text(texts.current, `vault:${list.path}`, stampOf(list), () => vaultText(store, list.path)) : '',
      lessons('project', learn, projectText), lessons('vault', mine, (p) => vaultText(store, VAULT_LEARN + p.slice(LEARN_ROOT.length))),
      Promise.all(mathFiles(math.files, vaultMath.files).map(async (f): Promise<ChapterFile> => ({ path: f.path, vault: f.vault,
        text: await text(texts.current, `${f.vault}:${f.at}`, f.stamp, () => (f.vault ? vaultText(store, f.at) : projectText(f.at))) }))),
    ]);
    return { chapters, topics: parseTopics(topics), project, vault, papers };
  });
  useDocsChanged(store, got.reload);
  useEngineEvent(store, 'vault.changed', () => true, got.reload);
  return got;
}
