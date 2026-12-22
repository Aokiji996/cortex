// A run of Candidates and its rows. A run's head sticks to the top while its rows scroll: its fold, the task that
// filed it (a link to the Console), how many rows it holds, a tick for all its shown rows, and "…", which shows the
// run's details again once they scrolled away. The details stand under the head: when it ran, its rows by state, what
// its agent gave, its queries. A row is a paper: its tick, its title (a link to the
// Library once the library holds it, else to the address its run gave, its DOI or its arXiv page), its state or the
// import that holds it, its authors, year, venue and identifier, why it was found, its sources and relevance, and,
// folded, its other identities, the later runs that found it again and its abstract.
//
// The ticks are kept outside the rows' own drawing (`CandidateTicks`), so ticking one row of a thousand draws one row.
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { clock, plural } from '../text.ts';
import { watchRunHead } from './candidate-sticky.tsx';
import { ReadProblem, ReadStatus } from './common.tsx';
import type { Candidate, CandidateBatch } from './types.ts';
import { arxivLink, batchCounts, CANDIDATE_STATES, candidateTitleLink, consoleHref, doiLink } from './work-data.ts';
import { useReadTabStop } from './work-list.tsx';
import { memo, TickBox, WorkExcerpt, WorkLink } from './work-ui.tsx';

/** Which rows are ticked, told to each row that listens: a row is drawn again only when its own tick changes. */
export class CandidateTicks {
  private checked = new Set<number>();
  private listeners = new Map<number, (checked: boolean) => void>();

  has(id: number): boolean { return this.checked.has(id); }

  listen(id: number, change: (checked: boolean) => void): () => void {
    this.listeners.set(id, change);
    change(this.has(id));
    return () => { this.listeners.delete(id); };
  }

  update(checked: Set<number>): void {
    const previous = this.checked;
    this.checked = checked;
    for (const id of previous) if (!checked.has(id)) this.listeners.get(id)?.(false);
    for (const id of checked) if (!previous.has(id)) this.listeners.get(id)?.(true);
  }
}

export type Tick = (batch: number, id: number, checked: boolean, range: boolean) => void;

function CandidateTick({ row, batch, ticks, tick }: { row: Candidate; batch: number; ticks: CandidateTicks; tick: Tick }) {
  const [checked, check] = useState(() => ticks.has(row.id));
  useLayoutEffect(() => ticks.listen(row.id, check), [ticks, row.id]);
  return <TickBox row label={`Tick ${row.title}`} checked={checked} disabled={row.import_job !== null}
    onTick={(value, range) => tick(batch, row.id, value, range)} />;
}

function SourceLabels({ sources }: { sources: readonly string[] }) {
  return sources.length ? <ul class="work-sources" aria-label="Sources">{sources.map((source, i) => <li class="pill" key={i}>{source}</li>)}</ul> : null;
}

const CandidateFacts = memo(function CandidateFacts({ row, refused }: { row: Candidate; refused: boolean }) {
  const id = row.arxiv_id || row.doi, idLink = row.arxiv_id ? arxivLink(row.arxiv_id) : doiLink(row.doi);
  const names = row.authors ?? [], variants = row.variants ?? [], also = row.also ?? [];
  const authors = names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
  const details = [row.year, row.venue].filter(Boolean).join(' · ');
  return <div class="work-candidate-facts">
    {(authors || details || id) && <p class="muted">
      {authors && <span title={names.join(', ')}>{authors}</span>}{authors && (details || id) && ' · '}{details}
      {details && id && ' · '}{id && <WorkLink row href={idLink}>{id}</WorkLink>}
    </p>}
    {row.why && <WorkExcerpt row text={row.why} />}
    <div class="work-actions"><SourceLabels sources={row.sources ?? []} />
      {row.relevance !== null && row.relevance !== undefined && <small>Relevance {row.relevance.toFixed(2)}</small>}
      {refused && <small class="work-refused">Refused by the papers service</small>}
    </div>
    {!!variants.length && <details><summary data-row-control="" tabIndex={-1}>also given as</summary>
      <ul>{variants.map((variant, i) => <li key={i}>{[variant.title, variant.arxiv_id, variant.doi].filter(Boolean).join(' · ')}</li>)}</ul>
    </details>}
    {!!also.length && <details><summary data-row-control="" tabIndex={-1}>found again in {plural(also.length, 'later run')}</summary>
      <ul>{also.map((again, i) => <li key={i}>
        <time dateTime={again.at}>{clock(again.at)}</time>
        {again.why && <p>{again.why}</p>}
        <SourceLabels sources={again.sources ?? []} />
      </li>)}</ul>
    </details>}
    {row.abstract && <details><summary data-row-control="" tabIndex={-1}>Abstract</summary><p>{row.abstract}</p></details>}
  </div>;
});

const CandidateRow = memo(function CandidateRow({ row, batch, refused, ticks, tick }: {
  row: Candidate; batch: number; refused: boolean; ticks: CandidateTicks; tick: Tick;
}) {
  const href = candidateTitleLink(row), inPage = href.startsWith('#/');
  return <li class="work-candidate" data-read-row={row.id} data-candidate={row.id} data-batch={batch} tabIndex={-1}
    aria-label={row.title} data-refused={refused ? '' : undefined}>
    <div class="work-candidate-head">
      <CandidateTick row={row} batch={batch} ticks={ticks} tick={tick} />
      <strong class="work-candidate-title" title={row.title}>{href
        ? <a data-read-open="" data-row-control="" tabIndex={-1} href={href} target={inPage ? undefined : '_blank'} rel={inPage ? undefined : 'noopener noreferrer'}>{row.title}</a>
        : row.title}</strong>
      <span class="work-candidate-state">{row.import_job !== null
        ? <WorkLink row href={consoleHref(row.import_job)}><span class="pill work-state" data-state="running">importing</span></WorkLink>
        : <span class="pill work-state" data-state={row.state}>{CANDIDATE_STATES[row.state] ?? row.state}</span>}</span>
    </div>
    <CandidateFacts row={row} refused={refused} />
  </li>;
});

function RunDetails({ batch }: { batch: CandidateBatch }) {
  const counts = batchCounts(batch), queries = batch.queries ?? [];
  return <>
    <time class="cap muted" dateTime={batch.at}>{clock(batch.at)}</time>
    <p>{counts.rows}{batch.counts.importing > 0 && ` · ${batch.counts.importing} importing`}</p>
    <p class="cap muted">{counts.given}</p>
    {batch.partial && <p>The run failed or was stopped: this is what it filed before.</p>}
    {!batch.filed && <p>The run is still filing.</p>}
    {!!queries.length && <details><summary>{plural(queries.length, 'query').replace('querys', 'queries')}</summary>
      <ul>{queries.map((query) => <li key={query}>{query}</li>)}</ul>
    </details>}
  </>;
}

const CandidateRows = memo(function CandidateRows({ rows, batch, refused, ticks, tick, remembered }: {
  rows: readonly Candidate[]; batch: number; refused: ReadonlySet<number>; ticks: CandidateTicks; tick: Tick;
  remembered: { current: string | undefined };
}) {
  const tabStop = useReadTabStop<HTMLUListElement>({ remembered });
  return <ul class="work-candidate-rows" data-read-group="" ref={tabStop.ref} onFocusIn={tabStop.onFocusIn}>
    {rows.map((row) => <CandidateRow key={row.id} row={row} batch={batch} refused={refused.has(row.id)} ticks={ticks} tick={tick} />)}
  </ul>;
});

/** One run. `rows`: its rows as the filters show them; `ready`: they were read; `count`: how many of them are ticked;
 *  `refused`: the rows the service's last refusal named. */
export const CandidateRun = memo(function CandidateRun({ batch, title, rows, open, ready, error, count, refused, toggle, retry, ticks, tick, tickAll }: {
  batch: CandidateBatch; title: string; rows: readonly Candidate[]; open: boolean; ready: boolean; error?: string | undefined;
  count: number; refused: ReadonlySet<number>; toggle(batch: number): void; retry(batch: number): void;
  ticks: CandidateTicks; tick: Tick; tickAll(batch: number, checked: boolean): void;
}) {
  const run = useRef<HTMLElement>(null), head = useRef<HTMLElement>(null);
  const remembered = useRef<string | undefined>(undefined);
  const [details, showDetails] = useState(false);
  useLayoutEffect(() => (head.current ? watchRunHead(head.current) : undefined), []);
  const available = useMemo(() => rows.filter((row) => row.import_job === null).length, [rows]);
  return <section ref={run} class="work-run" data-run={batch.id} aria-label={`${title}, run ${batch.id}`}>
    <header ref={head} class="work-run-head">
      <div class="work-run-title">
        <button class="work-fold" type="button" aria-label={`${open ? 'Fold' : 'Open'} run ${batch.id}`}
          aria-expanded={open} aria-controls={`candidate-run-${batch.id}`} onClick={() => toggle(batch.id)}><span aria-hidden="true">{open ? '▾' : '▸'}</span></button>
        <b><WorkLink href={consoleHref(batch.job)}>{title}</WorkLink></b>
        <small>{plural(batch.counts.rows, 'row')}</small>
        {open && ready && available > 0 && <TickBox label={`Tick all shown rows in run ${batch.id}`}
          checked={count === available} mixed={count > 0 && count < available} onTick={(value) => tickAll(batch.id, value)} />}
        <details class="work-run-disclosure" onToggle={(e) => showDetails(e.currentTarget.open)} onFocusOut={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.open = false;
        }} onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.isComposing || !e.currentTarget.open) return;
          e.preventDefault(); e.stopPropagation();
          e.currentTarget.open = false;
          e.currentTarget.querySelector('summary')?.focus();
        }}>
          <summary aria-label="Run details">…</summary>
          {details && <div class="work-run-pop"><RunDetails batch={batch} /></div>}
        </details>
      </div>
    </header>
    <div class="work-run-details"><RunDetails batch={batch} /></div>
    {open && <div id={`candidate-run-${batch.id}`}>
      {error && <ReadProblem>This run's rows could not be read: {error.replace(/\.$/, '')}.{' '}
        <button type="button" class="btn-link" onClick={() => { run.current?.querySelector<HTMLButtonElement>('.work-fold')?.focus(); retry(batch.id); }}>Try again</button>
      </ReadProblem>}
      {!ready && !error && <ReadStatus>Reading this run…</ReadStatus>}
      {ready && !rows.length && <ReadStatus>This run filed no new rows. Its papers were already filed by earlier runs.</ReadStatus>}
      {!!rows.length && <CandidateRows rows={rows} batch={batch.id} refused={refused} ticks={ticks} tick={tick} remembered={remembered} />}
    </div>}
  </section>;
});
