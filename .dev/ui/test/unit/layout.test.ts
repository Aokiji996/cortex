// The window's widths (78, 80): the growth above 120em, and the build's check of a newer page (68).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askedWidth, media, wideZoom } from '../../src/layout.ts';
import { builtAnew, scriptOf } from '../../src/parts.ts';

test('text and controls grow by 0.3% of the width beyond 120em, up to 137.5%', () => {
  assert.equal(wideZoom(1440), 1);
  assert.equal(wideZoom(1920), 1);
  assert.ok(Math.abs(wideZoom(2400) - (1 + 480 * 0.003 / 16)) < 1e-9);
  assert.equal(wideZoom(20000), 1.375);
  assert.equal(wideZoom(3840, 20), 1 + (3840 - 2400) * 0.003 / 20);
});

test('the drawers\' widths: the side menu under 1,100 px, the comments under 900 px', () => {
  assert.equal(media['side-drawer'], '(max-width:68.75em)');
  assert.equal(media['cards-drawer'], '(max-width:56.25em)');
});

test('the width an address asks for: a phone\'s, in whole px, and nothing else', () => {
  assert.equal(askedWidth('?phone=380'), 380);
  assert.equal(askedWidth('?x=1&phone=640'), 640);
  for (const s of ['', '?phone', '?phone=', '?phone=279', '?phone=641', '?phone=38', '?phone=0380', '?phone=380px', '?phone=-380', '?phone=3.8']) assert.equal(askedWidth(s), 0, s);
});

test('a newer page: the script the index names, and whether it is another than the tab runs', () => {
  const index = '<!doctype html><script type="module" src="./app-NEW.js"></script>';
  assert.equal(scriptOf(index), 'app-NEW.js');
  assert.equal(builtAnew(index, 'app-OLD.js'), true);
  assert.equal(builtAnew(index, 'app-NEW.js'), false);
  assert.equal(scriptOf('<html></html>'), '');
});
