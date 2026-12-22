import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_URL, hubUrl } from '../src/hub/locate.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-locate-'));
const store = (name: string, content: string | undefined): string => {
  const d = path.join(dir, name);
  fs.mkdirSync(d, { recursive: true });
  if (content !== undefined) fs.writeFileSync(path.join(d, 'engine.json'), content);
  return d;
};
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('hubUrl', () => {
  const good = store('good', JSON.stringify({ url: 'http://127.0.0.1:40001', pid: 1, version: '0.1.0', started_at: '' }));
  const built = store('built', JSON.stringify({ url: 'http://127.0.0.1:40002' }));

  it('takes the setting, then HUB_URL, then engine.json, then the default', () => {
    expect(hubUrl({ setting: 'http://127.0.0.1:1', env: 'http://127.0.0.1:2', varDir: good })).toBe('http://127.0.0.1:1');
    expect(hubUrl({ setting: ' ', env: 'http://127.0.0.1:2/', varDir: good })).toBe('http://127.0.0.1:2');
    expect(hubUrl({ varDir: good, builtVar: built })).toBe('http://127.0.0.1:40001');
    expect(hubUrl({ builtVar: built })).toBe('http://127.0.0.1:40002');
    expect(hubUrl({})).toBe(DEFAULT_URL);
  });

  it('refuses a setting that is not on this machine', () => {
    expect(() => hubUrl({ setting: 'http://10.0.0.1:46600' })).toThrow(/hubReview.url/);
    expect(() => hubUrl({ setting: 'not an address' })).toThrow(/hubReview.url/);
  });

  it('passes over a bad value of the environment or the file', () => {
    expect(hubUrl({ env: 'http://example.com:1', varDir: good })).toBe('http://127.0.0.1:40001');
    expect(hubUrl({ varDir: store('foreign', JSON.stringify({ url: 'http://example.com:1' })) })).toBe(DEFAULT_URL);
    expect(hubUrl({ varDir: store('broken', '{not json') })).toBe(DEFAULT_URL);
    expect(hubUrl({ varDir: store('empty', undefined) })).toBe(DEFAULT_URL);
    expect(hubUrl({ varDir: path.join(dir, 'not-there') })).toBe(DEFAULT_URL);
  });

  it('reads the varDir setting before the folder baked in', () => {
    expect(hubUrl({ varDir: store('empty2', undefined), builtVar: built })).toBe(DEFAULT_URL);
  });
});
