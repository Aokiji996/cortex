// A part of the page loaded on first use that is gone: the failure is known by its words, and a new build by the
// script its index names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtAnew, isLostPart, runningScript } from '../../src/parts.ts';

test('a module that could not be fetched is known in each browser\'s words', () => {
  assert.ok(isLostPart(new TypeError('Failed to fetch dynamically imported module: http://127.0.0.1:1/chunks/pdf-AB.js')));
  assert.ok(isLostPart(new TypeError('error loading dynamically imported module: http://127.0.0.1:1/chunks/pdf-AB.js')));
  assert.ok(isLostPart(new TypeError('Importing a module script failed.')));
  assert.ok(!isLostPart(new Error('Invalid PDF structure.')));
  assert.ok(!isLostPart(null));
});

test('an index that names another script than the tab runs is a new build', () => {
  const index = (s: string) => `<link rel="stylesheet" href="style-1.css">\n<script type="module" src="${s}"></script>`;
  assert.equal(builtAnew(index('app-NEW.js'), 'app-OLD.js'), true);
  assert.equal(builtAnew(index('app-OLD.js'), 'app-OLD.js'), false);
  assert.equal(builtAnew(index('./app-OLD.js'), 'app-OLD.js'), false);
  assert.equal(builtAnew('<p>no script</p>', 'app-OLD.js'), false, 'unknown is no new build');
  assert.equal(builtAnew(index('app-NEW.js'), ''), false);
});

test('the script the tab runs is read from its own page', () => {
  const doc = { querySelector: () => ({ getAttribute: () => 'app-T24UVO7A.js' }) } as unknown as Document;
  assert.equal(runningScript(doc), 'app-T24UVO7A.js');
  assert.equal(runningScript({ querySelector: () => null } as unknown as Document), '');
});
