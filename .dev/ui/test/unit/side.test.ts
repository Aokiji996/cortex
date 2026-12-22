// The side menu's width and what gives way (src/side.ts): the widths of the menu and of the comments column for a
// window, the reading column's least width, the room beside it, and the width the rows ask for or master set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARGIN_LEAST, SIDE_MOST, widths } from '../../src/side.ts';

const room = { column: 684, around: 64, least: 264, margin: 320, drawer: false };

test('the menu is as wide as its rows ask, from its least width up to 28% of the window and at most 480 px', () => {
  assert.equal(widths({ ...room, win: 1920, want: 200 }).side, 264);
  assert.equal(widths({ ...room, win: 1920, want: 400 }).side, 400);
  assert.equal(widths({ ...room, win: 1920, want: 900 }).side, SIDE_MOST);
  assert.equal(widths({ ...room, win: 1700, want: 900 }).side, 476, '28% of 1,700 px');
  assert.equal(widths({ ...room, win: 1920, want: 400 }).margin, 320, 'with room, the comments column keeps its width');
});

test('short of room, the comments column narrows first, to 240 px, then the menu\'s growth; the column keeps its least width', () => {
  const at = (win: number, want: number) => widths({ ...room, least: 248, margin: 300, win, want });
  assert.deepEqual(at(1280, 248), { side: 248, margin: 284, most: 292 }, 'the comments column gives way to the column');
  assert.deepEqual(at(1280, 400), { side: 292, margin: MARGIN_LEAST, most: 292 }, 'then the menu grows only into what is left');
  assert.equal(at(1100, 400).side, 248, 'at its least width when nothing is left');
});

test('a width set by hand goes up to the largest width whatever the column would keep; a drawer takes no room from the column', () => {
  assert.equal(widths({ ...room, least: 248, margin: 300, win: 1280, want: 400, hand: true }).side, 358, '28% of 1,280 px');
  assert.equal(widths({ ...room, least: 248, margin: 300, win: 1000, want: 270, drawer: true }).side, 270);
});
