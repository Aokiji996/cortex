/**
 * Converts the files a talk names into what the browser shows: splat scenes to SOG, videos the
 * browser cannot play to H.264 MP4.
 *
 * Node-only. Runs splat-transform on the graphics card and ffmpeg / ffprobe from the system.
 */
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** The video codecs the browser plays as they are (measured in the installed Chrome). */
export const PLAYABLE_CODECS: readonly string[] = ['h264', 'vp9', 'av1'];

/**
 * Returns the codec name of a video file's first video stream, as ffprobe names it (`h264`,
 * `hevc`, `vp9`, `av1`).
 *
 * @param file - The video's absolute path.
 * @throws Error with ffprobe's message when the file is not a video ffprobe can read.
 */
export async function videoCodec(file: string): Promise<string> {
  try {
    const { stdout } = await run('ffprobe', ffprobeArgs(file));
    return stdout.trim();
  } catch (error) {
    throw new Error(toolMessage(error, file));
  }
}

/**
 * Returns the codec name of a video file's first video stream, as videoCodec does, blocking.
 *
 * For `check`, which lists what is still to convert inline.
 *
 * @param file - The video's absolute path.
 * @throws Error with ffprobe's message when the file is not a video ffprobe can read.
 */
export function videoCodecSync(file: string): string {
  try {
    return execFileSync('ffprobe', ffprobeArgs(file), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    throw new Error(toolMessage(error, file));
  }
}

function ffprobeArgs(file: string): string[] {
  return ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file];
}

/**
 * Returns where the build product of an original goes, under `.cache/<talk>/shown/`.
 *
 * @param root - The code root.
 * @param talk - The talk being built.
 * @param original - The original's path relative to `talks/` (`t/media/garden.ply`).
 * @param ext - The product's extension (`.sog`, `.mp4`).
 * @returns The absolute path and the served path (`cache/<talk>/shown/t/media/garden.sog`).
 */
export function shownPath(
  root: string,
  talk: string,
  original: string,
  ext: string,
): { file: string; served: string } {
  const parsed = posix.parse(original);
  const product = posix.join(parsed.dir, parsed.name + ext);
  return {
    file: join(root, '.cache', talk, 'shown', ...product.split('/')),
    served: `cache/${talk}/shown/${product}`,
  };
}

/**
 * Converts a splat scene to SOG.
 *
 * @param src - The original's absolute path (PLY).
 * @param dst - The SOG's absolute path; its folder is created.
 * @throws Error with splat-transform's message on failure; no partial file is left at dst.
 */
export async function convertSplat(src: string, dst: string): Promise<void> {
  await intoPlace(src, dst, '.sog', (tmp) =>
    run(process.execPath, [splatTransformCli(), '-q', '-w', '-g', '0', src, tmp], { maxBuffer: 64 * 1024 * 1024 }),
  );
}

/**
 * Converts a video to H.264 MP4 the browser plays, keeping its frame rate and size.
 *
 * @param src - The original's absolute path.
 * @param dst - The MP4's absolute path; its folder is created.
 * @throws Error with ffmpeg's message on failure; no partial file is left at dst.
 */
export async function convertVideo(src: string, dst: string): Promise<void> {
  // faststart puts the index first, so seeking works before the end of the file arrives.
  await intoPlace(src, dst, '.mp4', (tmp) =>
    run(
      'ffmpeg',
      ['-v', 'error', '-y', '-i', src, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', tmp],
      { maxBuffer: 64 * 1024 * 1024 },
    ),
  );
}

/**
 * Runs a tool that writes a temporary file beside dst, then renames it onto dst, so an
 * interrupted run leaves no file a later run would take as done.
 */
async function intoPlace(
  src: string,
  dst: string,
  ext: string,
  write: (tmp: string) => Promise<unknown>,
): Promise<void> {
  mkdirSync(dirname(dst), { recursive: true });
  // The tools pick their output format from the extension, so the temporary name keeps it.
  const tmp = `${dst}.partial${ext}`;
  try {
    await write(tmp);
    renameSync(tmp, dst);
  } catch (error) {
    rmSync(tmp, { force: true, recursive: true });
    throw new Error(toolMessage(error, src));
  }
}

/** The splat-transform command-line script of the shared install. */
function splatTransformCli(): string {
  const entry = createRequire(import.meta.url).resolve('@playcanvas/splat-transform');
  return join(dirname(entry), '..', 'bin', 'cli.mjs');
}

/**
 * A tool's own one-line message, as master reads it: never its trace or the program's paths.
 *
 * @param error - What the tool's run threw; its stderr holds the tool's words.
 * @param file - The input the tool was given: ffmpeg's own error line is `<file>: <message>`,
 *   and the file is named by the problem already.
 */
function toolMessage(error: unknown, file: string): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  const text = typeof stderr === 'string' ? stderr : Buffer.isBuffer(stderr) ? stderr.toString('utf8') : '';
  const lines = (text || (error instanceof Error ? error.message : String(error)))
    .split('\n')
    .map((line) => line.trim())
    // Stack frames and splat-transform's closing "✗ failed in 0.007s" line say nothing to master.
    .filter((line) => line !== '' && !/^at\s/.test(line) && !/^✗ failed in\b/.test(line));
  const own = lines.find((line) => line.startsWith(`${file}:`));
  if (own) return own.slice(file.length + 1).trim();
  return (lines[0] ?? 'the tool stopped without a message')
    .replace(/^✗\s*/, '')
    .replace(/^Error:\s*/, '')
    .replace(/^\[[^\]]* @ 0x[0-9a-f]+\]\s*/, '');
}
