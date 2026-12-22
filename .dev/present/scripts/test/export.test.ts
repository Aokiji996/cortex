// The export's own rules, with stand-ins for the diagram step and the site's build: what is
// exported (the merged pages, never more), where it goes, what it refuses, and that a folder it
// did not make is never touched. The real export, end to end, is export-e2e.test.ts.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ExportError, MARK, exportProject, madeByExport, projectNameProblem, type ExportDeps } from '../src/export';
import { makeProgressProject, type ProgressProject } from './progress-fixture';

let p: ProgressProject;
beforeEach(() => {
  p = makeProgressProject();
  p.put('openspec/progress/demo/26-12-14.md', '# Week 50\n\n![a](media/a.png)\n');
  p.put('openspec/progress/demo/26-12-21.md', '# Week 51\n\n::chart{src="media/chart.json" caption="The loss by step"}\n\n![fig](fig.png)\n');
  p.copy('b.png', 'openspec/progress/demo/fig.png');
  p.put('openspec/progress/other/26-12-21.md', '# Another project\n');
  p.copy('a.png', 'media/demo/a.png');
  p.copy('chart.json', 'media/demo/chart.json');
  p.put('media/demo/notes.md', 'NOT FOR THE SITE');
  p.put('media/other/x.bin', 'ANOTHER PROJECT');
  p.commit();
});
afterEach(() => p.remove());

/** What the stand-in build was asked, and the pages it found staged. */
interface Seen {
  builds: { pages: string; title: string; baseUrl: string; staged: string[] }[];
}

/** Stand-ins: the site's build writes one file per staged page; the diagram step writes one picture. */
function deps(seen: Seen = { builds: [] }, fail: Partial<Record<'diagrams' | 'site', string>> = {}): ExportDeps {
  return {
    async buildPageDiagrams({ root, talk }) {
      if (fail.diagrams) return { problems: [fail.diagrams] };
      mkdirSync(join(root, '.cache', talk, 'diagrams'), { recursive: true });
      writeFileSync(join(root, '.cache', talk, 'diagrams', 'k-light.svg'), '<svg/>');
      return { problems: [] };
    },
    async buildSite({ pages, title, outDir, baseUrl }) {
      const staged = readdirSync(pages).sort();
      seen.builds.push({ pages, title, baseUrl, staged });
      if (fail.site) {
        writeFileSync(`${outDir}.log`, 'the whole output\n    at somewhere\n');
        throw new Error(`The site's build into ${outDir} failed:\n${fail.site}\nFull output: ${outDir}.log`);
      }
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'index.html'), `home of ${title}`);
      for (const file of staged.filter((f) => f.endsWith('.md'))) {
        mkdirSync(join(outDir, file.slice(0, -3)));
        writeFileSync(join(outDir, file.slice(0, -3), 'index.html'), readFileSync(join(pages, file), 'utf8'));
      }
      return outDir;
    },
  };
}

const options = (more: Partial<Parameters<typeof exportProject>[0]> = {}) => ({ project: 'demo', from: p.repo, to: p.release, work: p.work, ...more });

/** The lines an export that must fail reports. */
async function refused(run: Promise<unknown>): Promise<string[]> {
  const error = await run.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ExportError);
  return (error as ExportError).lines;
}

describe('what an export writes', () => {
  test('the site into <release>/<project>-progress, with the project\'s media and pictures, the server, the README and the mark', async () => {
    const seen: Seen = { builds: [] };
    const report = await exportProject(options(), deps(seen));
    const dir = join(p.release, 'demo-progress');
    expect(report.dir).toBe(dir);
    expect(report.pages).toEqual(['26-12-21', '26-12-14']);
    expect(report.commit).toBe(p.git('rev-parse', 'HEAD').trim());
    expect(readdirSync(dir).sort()).toEqual([MARK, '26-12-14', '26-12-21', 'README.txt', 'cache', 'index.html', 'serve.mjs', 'talks'].sort());
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('home of demo: progress');
    expect(readdirSync(join(dir, 'talks', 'demo')).sort()).toEqual(['fig.png', 'media']);
    expect(readdirSync(join(dir, 'talks', 'demo', 'media')).sort()).toEqual(['a.png', 'chart.json']);
    expect(readdirSync(join(dir, 'talks'))).toEqual(['demo']);
    expect(existsSync(join(dir, 'cache', 'demo', 'diagrams', 'k-light.svg'))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, MARK), 'utf8'))).toMatchObject({ project: 'demo', commit: report.commit, pages: ['26-12-21', '26-12-14'] });
    expect(readFileSync(join(dir, 'README.txt'), 'utf8')).toContain('node serve.mjs');
    expect(seen.builds).toHaveLength(1);
    expect(seen.builds[0]).toMatchObject({ title: 'demo: progress', baseUrl: '/', staged: ['26-12-14.md', '26-12-21.md', 'fig.png', 'media'] });
    // The working files are gone, and nothing else stands in the release folder.
    expect(readdirSync(p.work)).toEqual([]);
    expect(readdirSync(p.release)).toEqual(['demo-progress']);
  });

  test('only what is merged: not an uncommitted page, not an uncommitted edit, not a worktree\'s page', async () => {
    p.put('openspec/progress/demo/26-12-28.md', '# Not merged\n');
    p.put('openspec/progress/demo/26-12-21.md', '# EDITED AND NOT COMMITTED\n');
    p.git('worktree', 'add', '-q', '-b', 'next', join(p.top, 'next'));
    const report = await exportProject(options(), deps());
    expect(report.pages).toEqual(['26-12-21', '26-12-14']);
    expect(readFileSync(join(report.dir, '26-12-21', 'index.html'), 'utf8')).toContain('# Week 51');
    expect(existsSync(join(report.dir, '26-12-28'))).toBe(false);
    // The checkout itself is left as it was.
    expect(readFileSync(join(p.repo, 'openspec/progress/demo/26-12-21.md'), 'utf8')).toBe('# EDITED AND NOT COMMITTED\n');
    expect(await refused(exportProject(options({ from: join(p.top, 'next') }), deps()))).toEqual([expect.stringMatching(/is a worktree: the merged pages are those of the main checkout/)]);
  });

  test('a title and an address given are the site\'s', async () => {
    const seen: Seen = { builds: [] };
    await exportProject(options({ title: 'Demo, weekly', base: '/demo/' }), deps(seen));
    expect(seen.builds[0]).toMatchObject({ title: 'Demo, weekly', baseUrl: '/demo/' });
    expect(readFileSync(join(p.release, 'demo-progress', 'README.txt'), 'utf8')).toContain('served under /demo/');
  });

  test('exporting again replaces the folder it made before, whole', async () => {
    const first = await exportProject(options(), deps());
    writeFileSync(join(first.dir, 'left-over.txt'), 'from the export before');
    p.put('openspec/progress/demo/26-12-28.md', '# Week 52\n');
    p.commit('one more');
    const second = await exportProject(options(), deps());
    expect(second.dir).toBe(first.dir);
    expect(second.pages).toEqual(['26-12-28', '26-12-21', '26-12-14']);
    expect(existsSync(join(second.dir, 'left-over.txt'))).toBe(false);
    expect(existsSync(join(second.dir, '26-12-28', 'index.html'))).toBe(true);
    expect(readdirSync(p.release)).toEqual(['demo-progress']);
  });
});

describe('what an export refuses', () => {
  test('a folder in its place that it did not make: left exactly as it is', async () => {
    const dir = join(p.release, 'demo-progress');
    mkdirSync(dir);
    writeFileSync(join(dir, 'mine.txt'), 'not the export\'s');
    const lines = await refused(exportProject(options(), deps()));
    expect(lines[0]).toContain(dir);
    expect(lines[0]).toContain('was not made by this export');
    expect(readdirSync(dir)).toEqual(['mine.txt']);
    expect(readFileSync(join(dir, 'mine.txt'), 'utf8')).toBe('not the export\'s');
    expect(readdirSync(p.release)).toEqual(['demo-progress']);
  });

  test('an empty folder in its place, and one marked for another project, are not its own either', async () => {
    const dir = join(p.release, 'demo-progress');
    mkdirSync(dir);
    expect((await refused(exportProject(options(), deps())))[0]).toContain('was not made by this export');
    writeFileSync(join(dir, MARK), JSON.stringify({ project: 'other' }));
    expect((await refused(exportProject(options(), deps())))[0]).toContain('was not made by this export');
    expect(readdirSync(dir)).toEqual([MARK]);
    expect(madeByExport(dir, 'other')).toBe(true);
    expect(madeByExport(dir, 'demo')).toBe(false);
  });

  test('a folder it did not make where it puts the new site together', async () => {
    const fresh = join(p.release, '.demo-progress.new');
    mkdirSync(fresh);
    writeFileSync(join(fresh, 'mine.txt'), 'x');
    expect((await refused(exportProject(options(), deps())))[0]).toContain(fresh);
    expect(readdirSync(fresh)).toEqual(['mine.txt']);
    expect(existsSync(join(p.release, 'demo-progress'))).toBe(false);
  });

  test('a project with no merged page, a name that is none, a release folder that is not there', async () => {
    expect(await refused(exportProject(options({ project: 'nothing' }), deps()))).toEqual([expect.stringMatching(/^no merged page of "nothing": openspec\/progress\/nothing\/ holds no page at [0-9a-f]{12} of /)]);
    for (const project of ['', '../demo', 'a/b', '.hidden', 'a b', 'demo.md']) {
      expect(await refused(exportProject(options({ project }), deps())), project).toHaveLength(1);
      expect(projectNameProblem(project), project).toBeDefined();
    }
    expect(projectNameProblem('vggt_any-2')).toBeUndefined();
    expect((await refused(exportProject(options({ to: join(p.top, 'no-such-folder') }), deps())))[0]).toContain('does not exist');
    expect(existsSync(join(p.top, 'no-such-folder'))).toBe(false);
    expect((await refused(exportProject(options({ from: p.release }), deps())))[0]).toContain('is not a git repository');
    expect(readdirSync(p.release)).toEqual([]);
  });

  test('a page with a hole: each line said, nothing written, the site exported before left as it was', async () => {
    const before = await exportProject(options(), deps());
    p.put('openspec/progress/demo/26-12-28.md', '# Week 52\n\n::splat{src="media/gone.spz" caption="The garden"}\n\n![x](gone.png)\n');
    p.commit('a hole');
    const seen: Seen = { builds: [] };
    expect(await refused(exportProject(options(), deps(seen)))).toEqual([
      '26-12-28.md:3: media file "media/gone.spz" is not found: media/demo/gone.spz does not exist',
      '26-12-28.md:5: file "gone.png" does not exist',
    ]);
    expect(seen.builds).toEqual([]);
    expect(JSON.parse(readFileSync(join(before.dir, MARK), 'utf8')).pages).toEqual(['26-12-21', '26-12-14']);
    expect(readdirSync(p.release)).toEqual(['demo-progress']);
    expect(readdirSync(p.work)).toEqual([]);
  });

  test('a figure without a caption stops the export like any hole', async () => {
    p.put('openspec/progress/demo/26-12-28.md', '# Week 52\n\n::chart{src="media/chart.json"}\n');
    p.commit('no caption');
    const seen: Seen = { builds: [] };
    expect(await refused(exportProject(options(), deps(seen)))).toEqual([
      '26-12-28.md:3: chart has no caption: master comments on a figure by its caption, one sentence that says what it shows; write caption="<caption>" in the call',
    ]);
    expect(seen.builds).toEqual([]);
    expect(readdirSync(p.release)).toEqual([]);
  });

  test('a note of the reading rules stops nothing and is told', async () => {
    p.put('openspec/progress/demo/26-12-28.md', '# Week 52\n\n::chart{src="media/chart.json" colour="red" caption="The loss"}\n');
    p.commit('a note');
    const notes: string[] = [];
    const report = await exportProject(options({ note: (line) => notes.push(line) }), deps());
    expect(report.pages).toHaveLength(3);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^note: 26-12-28\.md:3: /);
  });

  test('a diagram that does not draw, and a build that fails: its plain lines and its log, kept; nothing written', async () => {
    expect(await refused(exportProject(options(), deps(undefined, { diagrams: '26-12-21.md line 4: the mermaid diagram did not draw: no' })))).toEqual([
      '26-12-21.md line 4: the mermaid diagram did not draw: no',
    ]);
    const lines = await refused(exportProject(options(), deps(undefined, { site: 'a plain problem' })));
    const log = join(p.work, 'export-demo.log');
    expect(lines).toEqual([expect.stringMatching(/^The site's build into .* failed:$/), 'a plain problem', `Full output: ${log}`]);
    expect(readFileSync(log, 'utf8')).toContain('the whole output');
    expect(readdirSync(p.release)).toEqual([]);
    expect(readdirSync(p.work)).toEqual(['export-demo.log']);
    // A later export that works removes the log.
    await exportProject(options(), deps());
    expect(readdirSync(p.work)).toEqual([]);
  });

  test('media kept in git under the pages\' folder is refused: the media are outside git', async () => {
    p.put('openspec/progress/demo/media/in-git.png', 'x');
    p.commit('media in git');
    expect((await refused(exportProject(options(), deps())))[0]).toContain('openspec/progress/demo/media is in git');
  });
});
