import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CSS } from '../src/client/styles.js';

test('drill concept links use a solid stroke, not a zero-height SVG gradient', () => {
  // Chromium does not paint an objectBoundingBox linearGradient on a path whose
  // bounding box is effectively horizontal (height ~0.02px), which made the
  // link to a centered sibling vanish even though its path geometry existed.
  assert.equal(CSS.includes('dshCgraphLinkGrad'), false);
  const linkRule = CSS.split('\n').find((line) => line.includes('.dsh-cgraph-link{'));
  assert.ok(linkRule);
  assert.match(linkRule, /stroke:color-mix\(/);
  assert.doesNotMatch(linkRule, /url\(#/);
});
