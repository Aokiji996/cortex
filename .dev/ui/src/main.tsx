// The page's entry. Inside a frame nothing is drawn: no other page may show this one and steer
// master's click (the hub also sends X-Frame-Options and frame-ancestors on the page's files).
if (window.top !== window.self) throw new Error('framed');

import { render } from 'preact';
import { startTab } from './composing.ts';
import { growAsTyped } from './grow.ts';
import { fitAsked, fitPhone, fitWide, followPress } from './layout.ts';
import { loadPrefs } from './prefs.ts';
import { Store } from './store.ts';
import { startTuned } from './tune.ts';
import { App } from './ui/app.tsx';

document.body.dataset.theme = loadPrefs().theme;       // before the first paint of the page itself
fitAsked(document);                                      // the width the address asks for (`cortex phone`)
fitPhone(document);                                      // a phone's window: one view at a time (styles/phone.css)
followPress();                                           // a finger's press or a mouse's (src/layout.ts)
startTuned();                                          // and the layout's numbers tried in this browser (src/tune.ts)
void startTab();                                       // this tab's name and its lock: the comment it writes is its own (47)
// Exported so that a test of the page can reach its one store by importing this script's own address again (the
// browser answers the module already run); nothing of the page imports it, and no global names it.
export const store = new Store();
render(<App store={store} />, document.getElementById('root')!);
store.start();
growAsTyped(document);
fitWide(document);                                       // text and controls grow on a window wider than 120em (80)
