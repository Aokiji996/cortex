// A folder of the machine as master reads it (65): the home part reads `~`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortPath, shortPaths } from '../../src/paths.ts';

test('the home part of a folder reads ~; any other path stays', () => {
  assert.equal(shortPath('/home/master/00-cortex/01-projects/vggt_any'), '~/00-cortex/01-projects/vggt_any');
  assert.equal(shortPath('/Users/me/x'), '~/x');
  assert.equal(shortPath('/root/a'), '~/a');
  assert.equal(shortPath('/home/master'), '~');
  assert.equal(shortPath('/tmp/hub-ui-test-1/ws'), '/tmp/hub-ui-test-1/ws');
  assert.equal(shortPath('relative/home/x'), 'relative/home/x');
});

test('folders in words read the same way', () => {
  assert.equal(shortPaths('open /home/master/00-cortex/01-projects/vggt_any/openspec: permission denied'), 'open ~/00-cortex/01-projects/vggt_any/openspec: permission denied');
  assert.equal(shortPaths('"/Users/me/a" and /tmp/b'), '"~/a" and /tmp/b');
  assert.equal(shortPaths('no path here'), 'no path here');
});
