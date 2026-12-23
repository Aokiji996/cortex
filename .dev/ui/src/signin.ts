// The end of a sign-in to Tailscale. A phone or tablet that opens the page over `cortex direct` is let in while
// the computer and the device are both signed in there. In the last two weeks of either, `cortex direct` says so
// with the hub's health (`X-Cortex-Sign-In: computer=<time> device=<time>`), and the inbox shows it.

/** The sign-ins that end soon, each with its day; at the computer itself there are none. */
export interface SignIn { computer?: Date; device?: Date }

export function readSignIn(header: string | null): SignIn | null {
  const ends: SignIn = {};
  for (const part of (header ?? '').split(' ')) {
    const i = part.indexOf('='), whose = part.slice(0, i), at = new Date(part.slice(i + 1));
    if ((whose === 'computer' || whose === 'device') && !Number.isNaN(at.getTime())) ends[whose] = at;
  }
  return ends.computer || ends.device ? ends : null;
}

const day = (at: Date): string => at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export function signInWords({ computer, device }: SignIn): string {
  if (computer && device) {
    const same = day(computer) === day(device);
    return `Tailscale's sign-ins of your computer and of this device end ${same ? `on ${day(computer)}` : `soon: your computer's on ${day(computer)}, this device's on ${day(device)}`}. Sign in again on both before then, or this page no longer opens here.`;
  }
  if (computer) return `Your computer's sign-in to Tailscale ends on ${day(computer)}. Sign in again on the computer before then, or this page no longer opens here.`;
  return device ? `This device's sign-in to Tailscale ends on ${day(device)}. Sign in again in its Tailscale app before then, or this page no longer opens here.` : '';
}
