// A scene of a million splats, for CC-15/18: written as a PLY in the INRIA layout and, for the
// browser test, turned into the SOG the build shows by the build's own conversion. Node-only;
// the browser test reaches it through the commands the test runner's config registers.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { BrowserCommand } from 'vitest/node';
// With its extension, as the test runner's config loads this file.
import { convertSplat } from '../src/build/convert.ts';

/** Where the browser test's SOG is written, from the code root; ignored by git. */
export const MILLION_SOG = 'components/test/components/fixtures/generated/million.sog';

/**
 * Writes a PLY splat scene of 1,000,000 Gaussians in the INRIA layout (band 0 only, 68 MB), the
 * same layout as the fixture maker's splat.ply, on a sphere of radius 1.
 */
export function writeMillionSplatPly(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  const n = 1_000_000;
  const props = ['x', 'y', 'z', 'nx', 'ny', 'nz', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity',
    'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
  const header = ['ply', 'format binary_little_endian 1.0', `element vertex ${n}`,
    ...props.map((p) => `property float ${p}`), 'end_header', ''].join('\n');
  const body = Buffer.alloc(n * props.length * 4);
  let seed = 17;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < n; i++) {
    const u = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    const v = [r * Math.cos(a), r * Math.sin(a), u, 0, 0, 0, 1.5 * u, 1.5 * Math.cos(a), 1.5 * Math.sin(a), 4, -5, -5, -5, 1, 0, 0, 0];
    v.forEach((x, j) => body.writeFloatLE(x, (i * props.length + j) * 4));
  }
  writeFileSync(file, Buffer.concat([Buffer.from(header, 'ascii'), body]));
}

/**
 * Browser command: writes the million-splat PLY in a temporary folder, converts it to MILLION_SOG
 * with the build's conversion, removes the PLY, and returns the address the test page loads the
 * SOG from.
 */
export const makeMillionSplatScene: BrowserCommand<[], string> = async ({ project }) => {
  const dir = mkdtempSync(join(tmpdir(), 'present-million-'));
  try {
    const ply = join(dir, 'million.ply');
    writeMillionSplatPly(ply);
    await convertSplat(ply, resolve(project.config.root, MILLION_SOG));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return `/${MILLION_SOG}`;
};

/** Browser command: removes MILLION_SOG, if it is there. */
export const removeMillionSplatScene: BrowserCommand<[], void> = ({ project }) => {
  rmSync(resolve(project.config.root, MILLION_SOG), { force: true });
};

declare module 'vitest/browser' {
  interface BrowserCommands {
    makeMillionSplatScene: () => Promise<string>;
    removeMillionSplatScene: () => Promise<void>;
  }
}
