// A phone's window (`phone` in src/layout.ts): one view at a time. The menu, the comments of a review, what
// the open file says and offers (`PhoneFile`) and the text each fill the window; the button at the
// top left of each leads back to the text, at the place master left (the text stays drawn, out of
// sight). How they lie is styles/phone.css.
//
// The layout is chosen by the window's size alone, never by what the browser says of the pointer.
// Master reads the page on the phone in Orca's browser, which shows a tab of the desktop: that tab
// takes the phone's size and says it has a mouse. What reaches the page there is a click where
// master tapped, or, on a control, the control's own click() with no press before it and no place;
// no words can be selected and no two fingers are told. So whatever master does here is done by
// single taps on controls or on the text (ui/phone-tap.tsx), and no part of it stands on a press
// held, a drag, a hover or a key.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { holds, media } from '../layout.ts';
import { Icon, type IconName } from './icons.tsx';

/** Whether the window is a phone's now; followed as it changes (Orca gives a tab the phone's size while it is shown there). */
export function usePhone(): boolean {
  const [phone, set] = useState(() => holds('phone'));
  useEffect(() => {
    const m = window.matchMedia(media.phone), on = () => set(m.matches);
    m.addEventListener('change', on);
    on();
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

/** The head of a view that fills a phone's window: the button that leads back, its name, and a line under it. */
export function PhoneHead({ title, sub, icon = 'back', label = 'Back', onBack, children }: { title: string; sub?: string; icon?: IconName; label?: string; onBack(): void; children?: ComponentChildren }) {
  return <div class="ph-head">
    <button type="button" class="icon-btn ph-back" aria-label={label} title={label} onClick={onBack}><Icon n={icon} /></button>
    <div class="ph-title"><b>{title}</b>{sub && <span>{sub}</span>}</div>
    {children}
  </div>;
}
