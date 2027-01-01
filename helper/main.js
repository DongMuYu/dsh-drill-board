'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { app, BrowserWindow, screen, ipcMain } = require('electron');
const { resizeBounds, validHostRect, dockBounds, nearestDockSide } = require('./docking.js');

const STANDBY = process.env.DRILL_HELPER_STANDBY === '1';
const TEST = process.env.DRILL_HELPER_TEST === '1';
const DEBUG = process.env.DRILL_HELPER_DEBUG === '1';

function out(line) {
  try {
    process.stdout.write(String(line) + '\n');
  } catch (error) {
    /* the host may have closed the pipe */
  }
}

function debug(line) {
  if (DEBUG) out('DBG ' + line);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

function sameBounds(a, b) {
  return Boolean(a) && Boolean(b)
    && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function validRect(value) {
  if (value === null || typeof value !== 'object') return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every((number) => typeof number === 'number' && Number.isFinite(number))) return null;
  if (width < 240 || height < 240) return null;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function readRect() {
  try {
    return validRect(JSON.parse(process.env.DRILL_HELPER_RECT || ''));
  } catch (error) {
    return null;
  }
}

function readSavedPosition() {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'drill-board-window.json'), 'utf8'));
    if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
    const visible = screen.getAllDisplays().some((display) => {
      const area = display.workArea;
      return value.x >= area.x - 80 && value.y >= area.y - 80
        && value.x < area.x + area.width - 80 && value.y < area.y + area.height - 80;
    });
    return visible ? {
      x: Math.round(value.x),
      y: Math.round(value.y),
      dockSide: value.dockSide === 'left' || value.dockSide === 'right' ? value.dockSide : 'none',
    } : null;
  } catch (error) {
    return null;
  }
}

function writeSavedState(x, y, dockSide = 'none') {
  if (TEST) return;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(path.join(app.getPath('userData'), 'drill-board-window.json'), JSON.stringify({
      x: Math.round(x),
      y: Math.round(y),
      dockSide: dockSide === 'left' || dockSide === 'right' ? dockSide : 'none',
    }));
  } catch (error) {
    /* position memory is best effort */
  }
}

function savePosition(win, dockSide = 'none') {
  if (TEST || !win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  writeSavedState(bounds.x, bounds.y, dockSide);
}

async function windowState(origin, token) {
  const response = await fetch(origin + '/dsh-drill/window/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dsh-drill-window': '1' },
    body: JSON.stringify({ action: 'status', token }),
  });
  if (!response.ok) return null;
  return response.json().catch(() => null);
}

async function waitForFirstPaint(origin, token) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const state = await windowState(origin, token);
      if (state && state.returned === true) return false;
      if (state && state.painted === true) return true;
    } catch (error) {
      /* the host may still be starting the page; keep polling */
    }
    await sleep(35);
  }
  return false;
}

const liveWindows = new Map();
ipcMain.on('drill-dock-request', (event, side) => {
  const live = liveWindows.get(event.sender.id);
  if (live) live.dock(side);
});
ipcMain.on('drill-host-rect', (event, rect) => {
  const live = liveWindows.get(event.sender.id);
  if (live) live.setHostRect(rect);
});
ipcMain.on('drill-drag-start', (event, point) => {
  const live = liveWindows.get(event.sender.id);
  if (live) live.dragStart(point);
});
ipcMain.on('drill-drag-move', (event, point) => {
  const live = liveWindows.get(event.sender.id);
  if (live) live.dragMove(point);
});
ipcMain.on('drill-drag-end', (event, point) => {
  const live = liveWindows.get(event.sender.id);
  if (live) live.dragEnd(point);
});
ipcMain.on('drill-drag-cancel', (event) => {
  const live = liveWindows.get(event.sender.id);
  if (live) live.dragCancel();
});
ipcMain.on('drill-concept-view', (event, active) => {
  const live = liveWindows.get(event.sender.id);
  if (live) live.setConceptView(active);
});

async function createBoardWindow(args = {}) {
  const rect = validRect(args.rect);
  const url = typeof args.url === 'string' ? args.url : '';
  const token = typeof args.token === 'string' ? args.token : '';
  let origin = '';
  try {
    origin = new URL(url).origin;
  } catch (error) {
    origin = '';
  }
  if (rect === null || origin === '' || token === '' || !url.startsWith(origin + '/dsh-drill/window')) {
    throw new Error('invalid helper arguments');
  }
  debug('create ' + JSON.stringify({ rect, origin }));

  const saved = readSavedPosition();
  const savedDock = saved && (saved.dockSide === 'left' || saved.dockSide === 'right') ? saved.dockSide : null;
  const win = new BrowserWindow({
    x: saved ? saved.x : rect.x,
    y: saved ? saved.y : rect.y,
    width: rect.width,
    height: rect.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    // Let CSS own the rounded transparent silhouette. WS_THICKFRAME otherwise
    // adds a native resize border/shadow and interferes with top-edge drags.
    roundedCorners: false,
    thickFrame: false,
    alwaysOnTop: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  const contentsId = win.webContents.id;
  let hostRect = validHostRect(args.hostRect);
  let dockSide = 'none';
  let pendingDock = TEST ? null : savedDock;
  let floatBounds = win.getBounds();
  let saveTimer = null;
  let dragState = null;
  let conceptView = false;
  let conceptSaved = null;
  let boundsAnimation = null;

  function rememberFloating(bounds) {
    floatBounds = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  }
  function clampToDisplay(bounds) {
    const display = screen.getDisplayMatching(bounds);
    const area = display.workArea;
    const width = Math.min(Math.round(bounds.width), Math.round(area.width));
    const height = Math.min(Math.round(bounds.height), Math.round(area.height));
    return {
      x: Math.round(clamp(bounds.x, area.x, area.x + area.width - width)),
      y: Math.round(clamp(bounds.y, area.y, area.y + area.height - height)),
      width,
      height,
    };
  }
  function notifyDock() {
    if (!win.isDestroyed()) win.webContents.send('drill-dock-state', dockSide);
  }
  function setDockSide(next) {
    const normalized = next === 'left' || next === 'right' ? next : 'none';
    if (normalized === dockSide) return;
    dockSide = normalized;
    notifyDock();
  }
  function applyBounds(target) {
    if (target === null || win.isDestroyed()) return;
    const normalized = {
      x: Math.round(target.x),
      y: Math.round(target.y),
      width: Math.round(target.width),
      height: Math.round(target.height),
    };
    if (sameBounds(win.getBounds(), normalized)) return;
    win.setBounds(normalized, false);
  }
  function stopBoundsAnimation() {
    if (boundsAnimation !== null) {
      clearInterval(boundsAnimation.timer);
      boundsAnimation = null;
    }
  }
  function animateBounds(target, duration, done) {
    stopBoundsAnimation();
    if (win.isDestroyed()) return;
    const from = win.getBounds();
    const to = {
      x: Math.round(target.x),
      y: Math.round(target.y),
      width: Math.round(target.width),
      height: Math.round(target.height),
    };
    if (duration <= 0 || sameBounds(from, to)) {
      applyBounds(to);
      if (typeof done === 'function') done();
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => {
      if (win.isDestroyed()) {
        clearInterval(timer);
        boundsAnimation = null;
        return;
      }
      const progress = Math.min(1, (Date.now() - started) / duration);
      const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
      applyBounds({
        x: from.x + (to.x - from.x) * eased,
        y: from.y + (to.y - from.y) * eased,
        width: from.width + (to.width - from.width) * eased,
        height: from.height + (to.height - from.height) * eased,
      });
      if (progress >= 1) {
        clearInterval(timer);
        boundsAnimation = null;
        if (typeof done === 'function') done();
      }
    }, 16);
    boundsAnimation = { timer };
  }
  function dockTargetFor(side) {
    if (hostRect === null) return null;
    const base = floatBounds || win.getBounds();
    // The stable floating width prevents OS-snap/DPI-induced width growth from
    // feeding back into the dock target on every hostRect refresh.
    return dockBounds({ x: 0, y: 0, width: base.width, height: base.height }, hostRect, side);
  }
  function dockTo(side) {
    if (hostRect === null || (side !== 'left' && side !== 'right')) return false;
    stopBoundsAnimation();
    if (dockSide === 'none') rememberFloating(win.getBounds());
    pendingDock = null;
    const target = dockTargetFor(side);
    if (target === null) return false;
    setDockSide(side);
    applyBounds(target);
    return true;
  }
  function validPoint(point) {
    if (point === null || typeof point !== 'object') return null;
    const screenX = Number(point.screenX);
    const screenY = Number(point.screenY);
    if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return null;
    if (Math.abs(screenX) > 100000 || Math.abs(screenY) > 100000) return null;
    return { screenX, screenY };
  }
  function dragStart(point) {
    const p = validPoint(point);
    if (p === null || win.isDestroyed()) return;
    stopBoundsAnimation();
    const bounds = win.getBounds();
    if (dockSide === 'none') rememberFloating(bounds);
    dragState = {
      corner: /^(nw|ne|sw|se)$/.test(point.corner) ? point.corner : null,
      area: TEST ? { x: bounds.x - 500, y: bounds.y - 500, width: 2400, height: 2000 }
        : screen.getDisplayMatching(bounds).workArea,
      startScreen: p,
      startBounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      startDockSide: dockSide,
      detached: dockSide === 'none',
      floatWidth: (floatBounds || bounds).width,
      floatHeight: (floatBounds || bounds).height,
    };
    debug('drag start ' + JSON.stringify({ bounds, dockSide }));
  }
  function moveDragged(point) {
    if (dragState === null) return;
    const p = validPoint(point);
    if (p === null) return;
    const dx = p.screenX - dragState.startScreen.screenX;
    const dy = p.screenY - dragState.startScreen.screenY;
    if (!dragState.detached) {
      // A docked window detaches and shrinks as soon as the drag actually
      // starts, not after the pointer is released.
      if (Math.abs(dx) <= 5 && Math.abs(dy) <= 5) return;
      dragState.detached = true;
      setDockSide('none');
    }
    if (dragState.corner) {
      floatBounds = resizeBounds(dragState.startBounds, dragState.corner, dx, dy, dragState.area);
      applyBounds(floatBounds);
      return;
    }
    const target = {
      x: dragState.startBounds.x + dx,
      y: dragState.startBounds.y + dy,
      width: dragState.floatWidth,
      height: dragState.floatHeight,
    };
    floatBounds = target;
    applyBounds(target);
  }
  function dragMove(point) {
    moveDragged(point);
  }
  function dragEnd(point) {
    if (dragState === null) return;
    const state = dragState;
    if (point) moveDragged(point);
    dragState = null;
    const bounds = win.getBounds();
    if (!state.detached) {
      if (state.startDockSide === 'left' || state.startDockSide === 'right') {
        const target = dockTargetFor(state.startDockSide);
        if (target !== null) applyBounds(target);
      }
      scheduleSave();
      return;
    }
    if (state.corner) {
      rememberFloating(bounds);
      scheduleSave();
      return;
    }
    const side = nearestDockSide(bounds, hostRect);
    // A drag out of a docked side must not immediately snap back to the same
    // side. Drag to the other side, or dock a floating window to either side.
    const canDock = !conceptView && side !== null && state.startDockSide !== side;
    if (canDock) {
      dockTo(side);
    } else {
      setDockSide('none');
      let final = { x: bounds.x, y: bounds.y, width: state.floatWidth, height: state.floatHeight };
      if (!TEST) final = clampToDisplay(final);
      floatBounds = final;
      applyBounds(final);
    }
    scheduleSave();
    debug('drag end ' + JSON.stringify({ side, bounds: win.getBounds(), dockSide }));
  }
  function dragCancel() {
    dragEnd(null);
  }
  function setConceptView(active) {
    const want = active === true;
    if (want === conceptView || win.isDestroyed() || dragState !== null) return;
    if (want) {
      const current = conceptSaved?.bounds || win.getBounds();
      const area = hostRect || screen.getDisplayMatching(current).workArea;
      const margin = hostRect ? 8 : 0;
      const width = Math.round(Math.min(1120, Math.max(current.width, area.width - margin * 2)));
      const previousDock = conceptSaved?.dockSide || dockSide;
      let x;
      if (previousDock === 'left') x = area.x + margin;
      else if (previousDock === 'right') x = area.x + area.width - margin - width;
      else if (current.x + current.width / 2 >= area.x + area.width / 2) x = current.x + current.width - width;
      else x = current.x;
      const minX = area.x + margin;
      const maxX = area.x + area.width - margin - width;
      x = maxX >= minX ? clamp(x, minX, maxX) : area.x;
      conceptSaved ??= {
        bounds: { x: current.x, y: current.y, width: current.width, height: current.height },
        dockSide: previousDock,
        floatBounds: { ...floatBounds },
      };
      conceptView = true;
      setDockSide('none');
      const target = { x: Math.round(x), y: current.y, width, height: current.height };
      floatBounds = target;
      animateBounds(target, 640, () => {
        if (!win.isDestroyed()) win.webContents.send('drill-concept-view-settled', true);
      });
      debug('concept view on ' + JSON.stringify({ target, previousDock }));
    } else {
      const saved = conceptSaved;
      if (saved !== null) {
        floatBounds = saved.floatBounds;
        let target = saved.bounds;
        if (saved.dockSide === 'left' || saved.dockSide === 'right') {
          target = dockTargetFor(saved.dockSide) || saved.bounds;
        }
        conceptView = false;
        animateBounds(target, 640, () => {
          conceptSaved = null;
          setDockSide(saved.dockSide);
          applyBounds(target);
          scheduleSave();
          if (!win.isDestroyed()) win.webContents.send('drill-concept-view-settled', false);
          debug('concept view off');
        });
        return;
      }
      conceptView = false;
      conceptSaved = null;
      stopBoundsAnimation();
      if (!win.isDestroyed()) win.webContents.send('drill-concept-view-settled', false);
      debug('concept view off');
    }
  }
  function scheduleSave() {
    if (TEST || conceptSaved) return;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; savePosition(win, dockSide); }, 350);
  }

  liveWindows.set(contentsId, {
    dock: (side) => { dockTo(side); },
    dragStart: (point) => { dragStart(point); },
    dragMove: (point) => { dragMove(point); },
    dragEnd: (point) => { dragEnd(point); },
    dragCancel: () => { dragCancel(); },
    setConceptView: (active) => { setConceptView(active); },
    setHostRect: (value) => {
      const next = validHostRect(value);
      if (next === null) return;
      const unchanged = sameBounds(hostRect, next);
      hostRect = next;
      if (conceptSaved || dragState !== null) return;
      if (pendingDock !== null && dockSide === 'none') {
        const wanted = pendingDock;
        pendingDock = null;
        rememberFloating(win.getBounds());
        const target = dockTargetFor(wanted);
        if (target !== null) {
          setDockSide(wanted);
          applyBounds(target);
        }
        return;
      }
      if (unchanged) return;
      if (dockSide === 'left' || dockSide === 'right') {
        const target = dockTargetFor(dockSide);
        if (target !== null) applyBounds(target);
      }
    },
  });

  win.setMenuBarVisibility(false);
  win.on('close', () => {
    stopBoundsAnimation();
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (conceptSaved !== null) {
      writeSavedState(conceptSaved.bounds.x, conceptSaved.bounds.y, conceptSaved.dockSide);
    } else {
      savePosition(win, dockSide);
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, target) => {
    if (!String(target).startsWith(origin + '/dsh-drill/window')) event.preventDefault();
  });
  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    const details = event && typeof event === 'object' && typeof event.message === 'string' ? event : null;
    debug('console ' + (details ? details.message : String(message || ''))
      + ' @' + (details ? details.sourceId : String(sourceId || ''))
      + ':' + String(details ? details.lineNumber : line));
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    debug('renderer gone ' + JSON.stringify(details));
  });
  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) win.webContents.send('drill-dock-state', dockSide);
  });
  win.on('closed', () => {
    liveWindows.delete(contentsId);
    if (!STANDBY) app.quit();
  });

  try {
    await win.loadURL(url);
  } catch (error) {
    throw new Error('load ' + (error && error.message ? error.message : String(error)));
  }
  debug('loaded');

  const painted = await waitForFirstPaint(origin, token);
  if (!painted) {
    if (!win.isDestroyed()) win.destroy();
    throw new Error('no paint');
  }
  debug('painted');

  // The page was rendered at this exact DIP rectangle while hidden. Show the
  // transparent window without stealing focus first, then let the DSH copy
  // disappear before activating the helper window.
  if (TEST) {
    win.setPosition(-32000, -32000, false);
    win.showInactive();
    await sleep(450);
    rememberFloating(win.getBounds());
    if (process.env.DRILL_HELPER_TEST_DOCK) {
      dockTo(process.env.DRILL_HELPER_TEST_DOCK);
      await sleep(350);
    }
    if (process.env.DRILL_HELPER_TEST_CLICK) {
      const selector = process.env.DRILL_HELPER_TEST_CLICK;
      const clicked = await win.webContents.executeJavaScript(
        '(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return false; el.click(); return true; })()',
        true
      ).catch(() => false);
      out('CLICKED ' + selector + ' ' + clicked);
      await sleep(700);
    }
    if (process.env.DRILL_HELPER_TEST_SCRIPT) {
      const result = await win.webContents.executeJavaScript(process.env.DRILL_HELPER_TEST_SCRIPT, true).catch((error) => 'ERROR ' + String(error));
      out('SCRIPT ' + JSON.stringify(result));
      await sleep(450);
    }
    const image = await win.webContents.capturePage();
    fs.writeFileSync(process.env.DRILL_HELPER_SCREENSHOT || 'drill-helper-test.png', image.toPNG());
    out('CAPTURED ' + JSON.stringify(win.getBounds()));
    return win;
  }

  win.setBounds(rect, false);
  if (saved) win.setPosition(saved.x, saved.y, false);
  rememberFloating(win.getBounds());
  if (savedDock !== null && hostRect !== null) {
    pendingDock = null;
    setDockSide(savedDock);
    const target = dockTargetFor(savedDock);
    if (target !== null) applyBounds(target);
  }
  win.setAlwaysOnTop(true, 'floating');
  win.showInactive();
  if (dockSide === 'none') {
    if (pendingDock === null) rememberFloating(win.getBounds());
  } else {
    // Windows can rescale a freshly shown window once it lands on a monitor;
    // re-assert the full-height dock target after it is actually visible.
    const target = dockTargetFor(dockSide);
    if (target !== null) applyBounds(target);
  }
  out('SHOWN');
  setTimeout(() => {
    if (!win.isDestroyed()) win.focus();
  }, 140);
  return win;
}

function standby() {
  let queue = Promise.resolve();
  const control = process.env.DRILL_HELPER_CONTROL_TOKEN || '';
  const server = http.createServer((req, res) => {
    const send = (status, body) => {
      if (res.writableEnded) return;
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST' || (req.url || '') !== '/open' || control === '' || req.headers['x-drill-control'] !== control) {
      send(403, { ok: false, error: 'forbidden' });
      return;
    }
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      debug('command ' + raw.slice(0, 120));
      queue = queue.then(async () => {
        try {
          await createBoardWindow(JSON.parse(raw || '{}'));
          send(200, { ok: true });
        } catch (error) {
          send(500, { ok: false, error: error && error.message ? error.message : String(error) });
        }
      });
    });
  });
  server.on('error', (error) => {
    out('ERROR ' + (error && error.message ? error.message : String(error)));
    app.exit(2);
  });
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    out('READY ' + String(address && address.port ? address.port : ''));
  });
}

app.whenReady().then(async () => {
  if (STANDBY) {
    standby();
    return;
  }
  try {
    await createBoardWindow({
      url: process.env.DRILL_HELPER_URL || '',
      token: process.env.DRILL_HELPER_TOKEN || '',
      rect: readRect(),
    });
    if (TEST) app.exit(0);
  } catch (error) {
    out('ERROR ' + (error && error.message ? error.message : String(error)));
    app.exit(TEST ? 0 : 2);
  }
});

app.on('window-all-closed', () => {
  if (!STANDBY) app.quit();
});
