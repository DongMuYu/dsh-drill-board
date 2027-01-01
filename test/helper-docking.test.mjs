import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validHostRect, dockBounds, nearestDockSide, resizeBounds } = require('../helper/docking.js');

const HOST = { x: 100, y: 80, width: 1200, height: 800 };
const WINDOW = { x: 300, y: 200, width: 470, height: 640 };

test('dockBounds aligns the helper window to the DSH side and expands it to the DSH height', () => {
  assert.deepEqual(dockBounds(WINDOW, HOST, 'left'), { x: 108, y: 88, width: 470, height: 784 });
  assert.deepEqual(dockBounds(WINDOW, HOST, 'right'), { x: 822, y: 88, width: 470, height: 784 });
  // A window dragged low still docks with its top at the DSH top inset.
  assert.deepEqual(dockBounds({ x: 300, y: 700, width: 470, height: 640 }, HOST, 'left'), {
    x: 108, y: 88, width: 470, height: 784,
  });
  // Repeated computations from the same stable floating width are identical;
  // the helper never feeds a docked/OS-resized height back into this geometry.
  for (let count = 0; count < 4; count += 1) {
    assert.deepEqual(dockBounds(WINDOW, HOST, 'right'), { x: 822, y: 88, width: 470, height: 784 });
  }
  // A narrow DSH window shrinks the docked width to remain inside the gap.
  assert.deepEqual(dockBounds(WINDOW, { x: 100, y: 80, width: 400, height: 800 }, 'right'), {
    x: 108, y: 88, width: 384, height: 784,
  });
});

test('nearestDockSide snaps only when a window edge is close to the DSH side and vertically overlapping', () => {
  assert.equal(nearestDockSide(WINDOW, HOST), null);
  // The default floating position is 24 DIPs inside the DSH right edge; it
  // must not count as a dock gesture on its own.
  assert.equal(nearestDockSide({ x: HOST.x + HOST.width - 470 - 24, y: 200, width: 470, height: 640 }, HOST), null);
  assert.equal(nearestDockSide({ x: HOST.x + HOST.width - 470 - 12, y: 200, width: 470, height: 640 }, HOST), 'right');
  assert.equal(nearestDockSide({ x: 110, y: 200, width: 470, height: 640 }, HOST), 'left');
  assert.equal(nearestDockSide({ x: 100, y: 200, width: 470, height: 640 }, HOST), 'left');
  assert.equal(nearestDockSide({ x: HOST.x + HOST.width - 470 - 10, y: 200, width: 470, height: 640 }, HOST), 'right');
  assert.equal(nearestDockSide({ x: 110, y: HOST.y + HOST.height + 4, width: 470, height: 640 }, HOST), null);
  assert.equal(nearestDockSide({ x: -30000, y: 200, width: 470, height: 640 }, HOST), null);
});

test('validHostRect rejects malformed or implausible DSH rectangles', () => {
  assert.deepEqual(validHostRect({ x: '1', y: 2, width: 1000, height: 700 }), null);
  assert.equal(validHostRect({ x: 0, y: 0, width: 100, height: 700 }), null);
  assert.equal(validHostRect(null), null);
  assert.deepEqual(validHostRect(HOST), HOST);
});

test('resizing keeps the opposite corner fixed and stays on the display', () => {
  const area = { x: -900, y: 0, width: 900, height: 800 };
  const rect = { x: -700, y: 100, width: 460, height: 520 };
  for (const corner of ['nw', 'ne', 'sw', 'se']) {
    for (const delta of [-1000, 1000]) {
      const result = resizeBounds(rect, corner, delta, delta, area);
      assert.equal(
        corner.includes('w') ? result.x + result.width : result.x,
        corner.includes('w') ? -240 : -700,
      );
      assert.equal(corner.includes('n') ? result.y + result.height : result.y, corner.includes('n') ? 620 : 100);
      assert.ok(
        result.x >= -900 && result.x + result.width <= 0
          && result.y >= 0 && result.y + result.height <= 800
          && result.width >= 320 && result.height >= 360,
      );
    }
  }
});
