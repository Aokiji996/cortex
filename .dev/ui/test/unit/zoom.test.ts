// The zoom maths of a picture's stage (src/zoom.ts), ported from the old page's tests: fit, zoom
// about a point, the bounds, pan, two pictures locked together, the wheel, the preferred height.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actual, boxHeight, clampView, FIT, fitScale, MAX_SCALE, MIN_K, panBy, pannable, percent, placement, toPicture, wheelFactor, zoomAt } from '../../src/zoom.ts';

const near = (a: number, b: number, why = '') => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b} ${why}`);
const pic = { w: 1600, h: 900 }, port = { w: 800, h: 600 };

test('a picture fits its box, and a small one is not blown up', () => {
  near(fitScale(pic, port), 0.5);                                   // the width decides: 800 / 1600
  near(fitScale({ w: 900, h: 1600 }, port), 600 / 1600);            // a tall one: the height decides
  near(fitScale({ w: 40, h: 30 }, port), 1, 'a small picture stays at its own pixels');
  near(fitScale({ w: 0, h: 0 }, port), 1, 'a size not known yet');
  const p = placement(FIT, pic, port);
  near(p.scale, 0.5); near(p.x, 0); near(p.y, (600 - 450) / 2, 'centred along the side it is smaller on');
  assert.equal(percent(FIT, pic, port), 50);
  assert.equal(percent(FIT, { w: 40, h: 30 }, port), 100);
});

test('zooming about a point keeps the point of the picture under it', () => {
  const at = { x: 600, y: 200 }, before = toPicture(at, FIT, pic, port);
  const v = zoomAt(FIT, 2, pic, port, at), after = toPicture(at, v, pic, port);
  near(v.k, 2); near(after.fx, before.fx); near(after.fy, before.fy);
  const back = zoomAt(v, 0.5, pic, port, at);
  near(back.k, 1); near(back.cx, 0.5); near(back.cy, 0.5, 'back at the fit the picture is centred again');
  const centre = zoomAt(FIT, STEP_IN, pic, port);                   // the buttons and keys zoom about the centre
  near(centre.cx, 0.5); near(centre.cy, 0.5);
});
const STEP_IN = 1.25;

test('the zoom stays between its bounds, and 100% is the picture\'s own pixels', () => {
  near(clampView({ k: 0.01, cx: 0.5, cy: 0.5 }, pic, port).k, MIN_K);
  near(placement(clampView({ k: 1e6, cx: 0.5, cy: 0.5 }, pic, port), pic, port).scale, MAX_SCALE);
  const one = actual(FIT, pic, port);
  near(placement(one, pic, port).scale, 1); assert.equal(percent(one, pic, port), 100);
});

test('panning moves the picture with the drag and never past its edges', () => {
  assert.equal(pannable(FIT, pic, port), false, 'the whole picture is in sight: nothing to pan');
  const v = { k: 4, cx: 0.5, cy: 0.5 };
  assert.equal(pannable(v, pic, port), true);
  const moved = panBy(v, 100, 0, pic, port), s = placement(v, pic, port).scale;
  near(placement(moved, pic, port).x - placement(v, pic, port).x, 100, 'the picture follows the drag');
  near(s, 2);
  const far = panBy(v, 1e6, 1e6, pic, port), p = placement(far, pic, port);
  near(p.x, 0); near(p.y, 0, 'its upper left corner stops at the box\'s');
  const other = panBy(v, -1e6, -1e6, pic, port), q = placement(other, pic, port);
  near(q.x + pic.w * q.scale, port.w); near(q.y + pic.h * q.scale, port.h);
  near(panBy(FIT, 50, 50, pic, port).cx, 0.5, 'a fitted picture does not move');
});

test('two pictures of different sizes that share one view show the same part of each', () => {
  const small = { w: 800, h: 450 }, v = zoomAt(FIT, 3, pic, port, { x: 200, y: 150 });
  const a = toPicture({ x: 400, y: 300 }, v, pic, port), b = toPicture({ x: 400, y: 300 }, v, small, port);
  near(a.fx, b.fx); near(a.fy, b.fy);
});

test('the wheel zooms in on a turn away, out on a turn back, and a big turn is held', () => {
  assert.ok(wheelFactor(-100) > 1 && wheelFactor(100) < 1);
  near(wheelFactor(-100) * wheelFactor(100), 1);
  near(wheelFactor(-1e6), wheelFactor(-300));
  assert.ok(wheelFactor(-3, 1) > wheelFactor(-3, 0), 'a line counts as more than a pixel');
});

test('a picture\'s preferred height fits its width and preserves its aspect ratio', () => {
  assert.equal(boxHeight(pic, 800), 450);
  assert.equal(boxHeight(pic, 0), undefined);
  assert.equal(boxHeight({ w: 900, h: 4000 }, 800), 3556);
  assert.equal(boxHeight({ w: 300, h: 200 }, 800), 200, 'a small picture is not blown up');
});
