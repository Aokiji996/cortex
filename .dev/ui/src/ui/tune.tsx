// The gear's Layout part: the table's width tried live, as a share of the text's width (50% to 100%, in steps of 5),
// and whether a narrow table keeps to its content's width; kept in this browser, Reset gives the built-in values back
// (src/tune.ts, styles/layout.css).
import { useState } from 'preact/hooks';
import { builtIn, keepTuned, keptTuned, SHARE_LEAST, SHARE_MOST, SHARE_STEP, shareOf, type Tuned } from '../tune.ts';
import { Icon } from './icons.tsx';

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function LayoutRow() {
  const [tuned, setTuned] = useState<Tuned>(keptTuned());
  const base = builtIn(), share = tuned.tableShare ?? base.tableShare, fit = tuned.tableFit ?? base.tableFit;
  const set = (t: Tuned) => {
    const next: Tuned = {};                              // a value equal to the built-in one is not kept
    if (t.tableShare !== undefined && t.tableShare !== base.tableShare) next.tableShare = t.tableShare;
    if (t.tableFit && t.tableFit !== base.tableFit) next.tableFit = t.tableFit;
    keepTuned(next);
    setTuned(next);
  };
  const tried = tuned.tableShare !== undefined || !!tuned.tableFit;
  return <>
    <div class="pop-row tune-row" role="group" aria-labelledby="tuneLbl">
      <Icon n="grid" />
      <span class="lbl" id="tuneLbl"><b>Layout</b><span class="cap muted">Tables, tried in this browser</span></span>
      <button type="button" class="btn-link tune-reset" data-act="tune-reset" disabled={!tried}
        title={`Back to the built-in values: ${pct(base.tableShare)}, ${base.tableFit === 'content' ? 'a narrow table keeps to its content' : 'every table at that width'}`}
        onClick={() => set({})}>Reset</button>
      <div class="tune-body">
        <label class="tune-line" for="tuneShare"><span>Table width</span>
          <input id="tuneShare" type="range" min={SHARE_LEAST * 100} max={SHARE_MOST * 100} step={SHARE_STEP * 100} value={Math.round(share * 100)}
            aria-valuetext={`${pct(share)} of the text's width`}
            onInput={(e) => set({ ...tuned, tableShare: shareOf(Number((e.target as HTMLInputElement).value) / 100) })} />
          <output for="tuneShare" class="tune-val">{pct(share)}</output></label>
        <label class="tune-line tune-fit"><input type="checkbox" id="tuneFit" checked={fit === 'content'}
          onChange={(e) => set({ ...tuned, tableFit: (e.target as HTMLInputElement).checked ? 'content' : 'stretch' })} /><span>A narrow table keeps to its content</span></label>
      </div>
    </div>
    <div class="pop-sep" />
  </>;
}
