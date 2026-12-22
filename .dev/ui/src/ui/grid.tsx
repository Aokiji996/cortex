// A folder's pictures as a grid (53), at `#/p/<id>/g/<worktree>:<folder>` (nothing before the colon:
// the merged docs): a thumbnail, a name and the mark of each picture in the folder and deeper, each
// leading to the picture (its review, or read only). A thumbnail is the picture's own bytes, read
// through `doc` when it comes in sight and handed to the browser as a Blob; one cut short or damaged
// says so in its place. Opened from the folder's "Pictures · 6" in a tree.
import { useEffect, useRef, useState } from 'preact/hooks';
import { docName, treeKey } from '../names.ts';
import { damageOf, picturesIn, pictureType, undrawnShort } from '../pictures.ts';
import type { State, Store } from '../store.ts';
import { plural, turnsNamed } from '../text.ts';
import { markOf } from '../tree.ts';
import type { Item } from '../types.ts';
import { Icon } from './icons.tsx';
import { Empty, href, Name, Words } from './parts.tsx';
import { ProjectProblems } from './problems.tsx';
import { keptBg } from './stage.tsx';

/** `name`: the picture as the page names it (src/names.ts); `path`: its path in its tree. */
function Thumb({ store, project, name, path, at }: { store: Store; project: string; name: string; path: string; at: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState<{ url: string; why: string } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let made = '', live = true;
    setSeen(null);
    const look = new IntersectionObserver((all) => {
      if (!all.some((e) => e.isIntersecting)) return;
      look.disconnect();
      void store.api.docBytes(project, name).then(async ({ bytes }) => {
        const b = new Uint8Array(bytes), damage = await damageOf(b);
        if (!live) return;
        if (damage) { setSeen({ url: '', why: undrawnShort(path, b, damage) }); return; }
        made = URL.createObjectURL(new Blob([bytes], { type: pictureType(path) }));
        setSeen({ url: made, why: '' });
      }).catch(() => { if (live) setSeen({ url: '', why: undrawnShort(path, null, null) }); });
    }, { root: el.closest('.grid-scroll'), rootMargin: '25% 0px' });
    look.observe(el);
    return () => { live = false; look.disconnect(); if (made) URL.revokeObjectURL(made); };
  }, [project, name, at]);
  return <span class="pg-thumb" ref={box} data-undrawn={seen?.why ? '' : undefined} data-drawn={seen?.url ? '' : undefined}>
    {seen?.why ? <span class="pic-off" role="note"><Icon n="alert" /><span>{seen.why}</span></span>
      : seen?.url ? <img src={seen.url} alt="" decoding="async" draggable={false} onError={() => setSeen({ url: '', why: undrawnShort(path, null, null) })} /> : <Icon n="image" />}
  </span>;
}

/** A picture's mark in the grid, in words: what its tree says of it. */
const markWords = (it: Item | undefined): string => (it?.gone ? 'deleted: waits for you' : markOf(it).words);

export function GridView({ project, worktree, folder, s, store }: { project: string; worktree: string; folder: string; s: State; store: Store }) {
  const key = treeKey(project, worktree), tree = s.trees[key], items = s.items[project] ?? [];
  const pics = tree ? picturesIn(tree.files, folder) : [], at = folder ? `${folder.replace(/\/$/, '')}/` : '';
  const whole = worktree ? `${worktree}'s openspec folder` : 'the merged docs';
  return <section class="view grid-view" aria-label={`Pictures of ${folder || whole}`} data-grid={folder} data-worktree={worktree}>
    <div class="titlerow">
      <div class="crumb"><a class="crumb-link" href={href({ view: 'project', project })}><Name text={project} /></a><span>/</span>
        {worktree ? <a class="crumb-link crumb-wt" href={href({ view: 'worktree', project, worktree })}><Name text={worktree} /></a> : <span class="crumb-wt" data-merged="">merged</span>}<span>/</span>
        <b><Name text={at || 'openspec'} /></b><ProjectProblems project={project} s={s} /></div>
      {tree && <span class="pill" data-count={pics.length}>{plural(pics.length, 'picture')}</span>}
    </div>
    <div class="pane-scroll grid-scroll">
      {!tree ? <p class="cap muted rv-loading" role="status">{s.treeFailed[key] ? `The folder could not be read: ${s.treeFailed[key]}` : 'Reading the folder…'}</p>
        : !pics.length ? <Empty icon="folder" title="No pictures in this folder" text={`${at || whole} holds no picture the page draws (png, jpg, gif, webp).`} />
        : <ul class="pgrid" aria-label={`Pictures in ${at || whole}`} data-bg={keptBg()}>
          {pics.map((f) => {
            const name = docName(worktree, f.path), it = items.find((x) => x.item === name), k = markOf(it), rel = f.path.slice(at.length);
            return <li key={f.path}><a class="pg-item" href={href({ view: 'item', project, item: name })} title={turnsNamed(`${f.path}: ${markWords(it)}`)} data-path={f.path} data-mark={k.mark}>
              <Thumb store={store} project={project} name={name} path={f.path} at={f.modified_at} />
              <span class="pg-name"><span class="nm"><Words text={rel} /></span><span class="pg-state cap">{markWords(it)}</span></span>
            </a></li>;
          })}
        </ul>}
    </div>
  </section>;
}
