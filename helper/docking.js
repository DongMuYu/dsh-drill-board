'use strict';

/**
 * Pure geometry for docking the standalone helper window against the DSH
 * window. The helper can only ask Electron for its own bounds, so the DSH
 * viewport rectangle is reported by the DSH page and validated here.
 */

const DOCK_GAP = 8;
// The default floating position sits 24 DIPs inside the DSH right edge, so a
// threshold below 16 avoids auto-docking on the first small drag while still
// making a deliberate drag to the edge snap.
const SNAP_DISTANCE = 12;

function validHostRect(value) {
  if (value === null || typeof value !== 'object') return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every((number) => typeof number === 'number' && Number.isFinite(number))) return null;
  if (width < 320 || height < 240 || width > 8000 || height > 8000) return null;
  if (Math.abs(x) >= 32000 || Math.abs(y) >= 32000) return null;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function validWindowBounds(value) {
  if (value === null || typeof value !== 'object') return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every((number) => typeof number === 'number' && Number.isFinite(number))) return null;
  if (width < 200 || height < 200) return null;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function dockBounds(windowBounds, hostRect, side) {
  if (side !== 'left' && side !== 'right') return null;
  const win = validWindowBounds(windowBounds);
  const host = validHostRect(hostRect);
  if (win === null || host === null) return null;
  // Docked mode is a full-height side panel. Width comes from the stable
  // floating rectangle supplied by the helper, never from a possibly
  // OS-resized current window, so repeated re-docks cannot grow the window.
  const width = Math.min(win.width, Math.max(240, host.width - DOCK_GAP * 2));
  const height = Math.max(200, host.height - DOCK_GAP * 2);
  const x = side === 'left'
    ? host.x + DOCK_GAP
    : host.x + host.width - width - DOCK_GAP;
  return { x: Math.round(x), y: Math.round(host.y + DOCK_GAP), width: Math.round(width), height: Math.round(height) };
}

function nearestDockSide(windowBounds, hostRect, threshold = SNAP_DISTANCE) {
  const win = validWindowBounds(windowBounds);
  const host = validHostRect(hostRect);
  if (win === null || host === null) return null;
  // Do not snap while the window is completely above/below the DSH window.
  if (win.y + win.height <= host.y || win.y >= host.y + host.height) return null;
  const left = Math.abs(win.x - (host.x + DOCK_GAP));
  const right = Math.abs((win.x + win.width) - (host.x + host.width - DOCK_GAP));
  const nearest = Math.min(left, right);
  if (nearest > threshold) return null;
  return left <= right ? 'left' : 'right';
}

// Clamp the moving edges only, keeping the opposite corner fixed.
function resizeBounds(rect, corner, dx, dy, area) {
  const west = corner.includes('w'), north = corner.includes('n');
  const right = rect.x + rect.width, bottom = rect.y + rect.height;
  const maxW = west ? right - area.x : area.x + area.width - rect.x;
  const maxH = north ? bottom - area.y : area.y + area.height - rect.y;
  const width = Math.min(maxW, Math.max(320, rect.width + (west ? -dx : dx)));
  const height = Math.min(maxH, Math.max(360, rect.height + (north ? -dy : dy)));
  return { x: west ? right - width : rect.x, y: north ? bottom - height : rect.y, width, height };
}

module.exports = {
  resizeBounds,
  DOCK_GAP,
  SNAP_DISTANCE,
  validHostRect,
  dockBounds,
  nearestDockSide,
};
