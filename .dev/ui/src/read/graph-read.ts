// What the study graph of Math and Learn reads besides their lists: the vault's math, learn and wiki folders, the texts
// of the chapters, the lessons and the wiki's pages (each again only when its size or time moved), and master's topics.
// A part that cannot be read is left out: the graph shows what is there. It reads nothing of the papers service.
import { useRef } from 'preact/hooks';
import type { State, Store } from '../store.ts';
import type { TreeFile } from '../types.ts';
import type { ReadApi } from './api.ts';
import { readApi, useDocsChanged, useEngineEvent, useLoad, type Loaded } from './common.tsx';
import { LIBRARY, MATH_ROOT } from './data.ts';
import { mathFiles, parseTopics, VAULT_LEARN, VAULT_MATH, VAULT_WIKI, wikiFiles, type ChapterFile, type LessonSource, type Study, type WikiPage } from './graph-data.ts';
import { buildOutline, LEARN_ROOT, outlineFiles } from './learn-outline.ts';
import type { DocsTree } from './types.ts';

type Texts = Map<string, { stamp: string; text: string }>;
const none = <T,>(value: T) => (): T => value;

const vaultFiles = async (store: Store, root: string): Promise<{ files: TreeFile[]; dirs: { path: string; parent: string }[] }> => {
  try { return await store.api.vaultTree(root); } catch { return { files: [], dirs: [] }; }
};
const vaultText = async (store: Store, path: string): Promise<string> => new TextDecoder().decode((await store.api.vaultBytes(path)).bytes);
const noTree = (root: string): DocsTree => ({ root, exists: false, truncated: false, all: [], dirs: [], files: [] });
const docsTree = (api: ReadApi, root: string, there: boolean | null): Promise<DocsTree> => (there ? api.docsTree(LIBRARY, root).catch(none(noTree(root))) : Promise.resolve(noTree(root)));

/** The text at `key`, read with `read` unless it was read at this `stamp`; '' for one that cannot be read. */
async function text(texts: Texts, key: string, stamp: string, read: () => Promise<string>): Promise<string> {
  const had = texts.get(key);
  if (had?.stamp === stamp) return had.text;
  try { const got = await read(); texts.set(key, { stamp, text: got }); return got; } catch { return ''; }
}
const stampOf = (f: TreeFile): string => `${f.size}/${f.modified_at}`;

/** What the study graph holds; read again when the project's docs or the vault change. `there`: whether the hub lists the
 *  project `library` (null until the projects were read, and nothing is read meanwhile); while it does not, only the
 *  vault is read, and the graph shows what the vault holds. */
export function useStudy(store: Store, conn: State['conn'], there: boolean | null): Loaded<Study> {
  const texts = useRef<Texts>(new Map()), api = readApi(store), projectText = async (path: string) => (await api.docText(LIBRARY, path)).text;
  const lessons = async (place: string, tree: DocsTree, read: (path: string) => Promise<string>): Promise<LessonSource> => {
    const want = new Set(outlineFiles(tree)), held = new Map<string, string>();
    await Promise.all(tree.files.filter((f) => want.has(f.path)).map(async (f) => { held.set(f.path, await text(texts.current, `${place}:${f.path}`, stampOf(f), () => read(f.path))); }));
    return { view: buildOutline(tree, (p) => (held.has(p) ? { text: held.get(p)! } : undefined)), text: (p) => held.get(p) ?? '' };
  };
  const got = useLoad<Study>(conn, there === null ? '' : there ? 'study' : 'study:vault', async () => {
    const [math, vaultMath, learn, vaultLearn, vaultWiki] = await Promise.all([docsTree(api, MATH_ROOT, there), vaultFiles(store, VAULT_MATH), docsTree(api, LEARN_ROOT, there), vaultFiles(store, VAULT_LEARN), vaultFiles(store, VAULT_WIKI)]);
    // the vault's lessons stand under the same paths as the project's, so one lesson is one node
    const here = (p: string) => (p === VAULT_LEARN || p.startsWith(`${VAULT_LEARN}/`) ? LEARN_ROOT + p.slice(VAULT_LEARN.length) : p), files = vaultLearn.files.map((f) => ({ ...f, path: here(f.path) }));
    const mine: DocsTree = { root: LEARN_ROOT, exists: files.length > 0, truncated: false, all: files.map((f) => f.path), files, dirs: vaultLearn.dirs.map((d) => ({ path: here(d.path), parent: here(d.parent) })) };
    const list = vaultMath.files.find((f) => f.path.toLowerCase() === `${VAULT_MATH}/topics.md`);
    const [topics, project, vault, chapters, wiki] = await Promise.all([
      list ? text(texts.current, `vault:${list.path}`, stampOf(list), () => vaultText(store, list.path)) : '',
      lessons('project', learn, projectText), lessons('vault', mine, (p) => vaultText(store, VAULT_LEARN + p.slice(LEARN_ROOT.length))),
      Promise.all(mathFiles(math.files, vaultMath.files).map(async (f): Promise<ChapterFile> => ({ path: f.path, vault: f.vault,
        text: await text(texts.current, `${f.vault}:${f.at}`, f.stamp, () => (f.vault ? vaultText(store, f.at) : projectText(f.at))) }))),
      Promise.all(wikiFiles(vaultWiki.files).map(async (f): Promise<WikiPage> => ({ path: f.path, text: await text(texts.current, `vault:${f.at}`, f.stamp, () => vaultText(store, f.at)) }))),
    ]);
    return { chapters, topics: parseTopics(topics), project, vault, wiki };
  });
  useDocsChanged(store, got.reload);
  useEngineEvent(store, 'vault.changed', () => true, got.reload);
  return got;
}
