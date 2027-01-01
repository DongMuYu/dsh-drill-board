import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conceptLinkOpacity, drillCameraTarget } from '../src/client/concept-map-engine.js';

test('drilling pins the selected node left edge to the viewport margin', () => {
  const metrics = { margin: 10, centerY: 326 };
  const pan = { x: 80, y: 326 };
  // A 208px wide anchor node in the previous column. Its measured left edge is
  // well inside the stage before the drill; the old anchorX target moved it
  // about 51px outside the left edge.
  const rect = { left: 210, right: 418, centerY: 400 };
  const target = drillCameraTarget(metrics, rect, pan);
  const newLeft = (rect.left - pan.x) + target.x;
  const newRight = (rect.right - pan.x) + target.x;
  const newCenterY = (rect.centerY - pan.y) + target.y;
  assert.equal(newLeft, metrics.margin);
  assert.equal(newCenterY, metrics.centerY);
  assert.ok(newRight <= 470 - metrics.margin, 'a wide anchor node must stay inside the helper window');
});

test('narrow nodes still anchor on the left rather than being centered', () => {
  const metrics = { margin: 10, centerY: 300 };
  const target = drillCameraTarget(metrics, { left: 180, right: 280, centerY: 310 }, { x: 70, y: 300 });
  assert.equal((180 - 70) + target.x, 10);
  assert.equal((310 - 300) + target.y, 300);
});

test('visible peripheral concept nodes keep a visible link', () => {
  // At t=0.9 the node is still readable (its own opacity is about 0.24); the
  // old edgeFade made its line fully transparent long before the node faded.
  assert.ok(conceptLinkOpacity(0.9, true) >= 0.58);
  assert.ok(conceptLinkOpacity(0.5, true) > 0.7);
  assert.equal(conceptLinkOpacity(0, true), 0.95);
  assert.equal(conceptLinkOpacity(1, true), 0);
  assert.equal(conceptLinkOpacity(0.5, false), 0);
});
