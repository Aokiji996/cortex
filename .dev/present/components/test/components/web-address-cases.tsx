// The components whose file may be a web address (AF-11/4: "the video receives that address"),
// one case per kind, for the hosts' browser tests: each host's own test renders every case in
// its real host and expects a file at a web address loaded as written, never a blank or crashed
// slide or page (CC-10).
import type { ReactNode } from 'react';
import { Chart } from '../../src/components/Chart';
import { Html } from '../../src/components/Html';
import { PointCloud } from '../../src/components/PointCloud';
import { Splat } from '../../src/components/Splat';
import { Svg } from '../../src/components/Svg';
import { Video } from '../../src/components/Video';
import chartJson from './fixtures/chart.json?url&no-inline';
import clipShort from './fixtures/clip-short.mp4?url&no-inline';
import cloudPly from './fixtures/cloud.ply?url&no-inline';
import figureSvg from './fixtures/figure.svg?url&no-inline';
import splatFile from './fixtures/splat.splat?url&no-inline';
import widgetHtml from './fixtures/widget.html?url&no-inline';

/** One component kind: its call on a file address, and how its drawing shows. */
export interface WebAddressCase {
  kind: string;
  /** The fixture's path on the test server. */
  fixture: string;
  call(address: string): ReactNode;
  /** Whether the component drew the file at `address`, read from the page. */
  drawn(address: string): boolean;
  /** Whether it shows that the file at `address` cannot be had: its card, never a blank. */
  refused(address: string): boolean;
}

const content = () => document.querySelector<HTMLElement>('[data-pp-content]');
const state = () => content()?.dataset.ppState;
const card = () => document.querySelector('[role="note"]')?.textContent ?? '';

export const WEB_ADDRESS_CASES: WebAddressCase[] = [
  {
    kind: 'video',
    fixture: clipShort,
    call: (address) => <Video src={address} line={3} />,
    drawn: (address) => state() === 'ready' && document.querySelector('video')?.getAttribute('src') === address,
    // An address that does not answer is a file not found, not a format the browser cannot play.
    refused: (address) => state() === 'failed' && card() === `File not found: ${address}`,
  },
  {
    kind: 'svg',
    fixture: figureSvg,
    call: (address) => <Svg src={address} line={3} />,
    drawn: () => document.querySelector('figure svg') !== null,
    refused: (address) => card().includes(address),
  },
  {
    kind: 'html',
    fixture: widgetHtml,
    call: (address) => <Html src={address} height="200" line={3} />,
    // A frame shows what its address answers; the frame's own address is the promise.
    drawn: (address) => document.querySelector('iframe')?.getAttribute('src') === address,
    refused: (address) => document.querySelector('iframe')?.getAttribute('src') === address,
  },
  {
    kind: 'chart',
    fixture: chartJson,
    call: (address) => <Chart src={address} height="300" line={3} />,
    drawn: () => state() === 'ready' && document.querySelector('.main-svg') !== null,
    refused: (address) => state() === 'failed' && card().includes(address),
  },
  {
    kind: 'splat',
    fixture: splatFile,
    call: (address) => <Splat src={address} height="300" line={3} />,
    drawn: () => state() === 'ready',
    refused: (address) => state() === 'failed' && card().includes(address),
  },
  {
    kind: 'pointcloud',
    fixture: cloudPly,
    call: (address) => <PointCloud src={address} height="300" line={3} />,
    drawn: () => state() === 'ready',
    refused: (address) => state() === 'failed' && card().includes(address),
  },
];

/**
 * The web addresses of a fixture: `//host/…` and `http://host/…` naming the test server, which
 * answer, and an `https:` address of a server that is not there.
 */
export function webAddresses(fixture: string): { answering: string[]; unreachable: string } {
  const url = new URL(fixture, location.href);
  return {
    answering: [`//${url.host}${url.pathname}`, url.href],
    unreachable: `https://127.0.0.1:9${url.pathname}`,
  };
}
