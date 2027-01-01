import React from 'react';
import { makeFetcher } from './util.js';

export const WINDOW_SESSION = '/dsh-drill/window/session';
export const WINDOW_OPEN = '/dsh-drill/window/open';

const HELPER_ROUTES = {
  '/dsh-drill/stream': '/dsh-drill/window/stream',
  '/dsh-drill/ask': '/dsh-drill/window/ask',
  '/dsh-drill/models': '/dsh-drill/window/models',
  '/dsh-drill/state': '/dsh-drill/window/state',
  '/dsh-drill/settings': '/dsh-drill/window/settings',
  '/dsh-drill/resources': '/dsh-drill/window/resources',
  '/dsh-kg/ingest': '/dsh-drill/window/kg/ingest',
};

/**
 * In the separate helper/Edge window there is no DSH login cookie, so routes
 * that are cookie-authenticated in the DSH page must use the token-checked
 * helper proxies. The window token is set by mountDetached before rendering.
 */
export function helperRoute(route) {
  if (typeof window === 'undefined') return { url: route, headers: {} };
  const token = window.__drillSessionToken;
  const proxy = HELPER_ROUTES[route];
  if (typeof proxy !== 'string' || typeof token !== 'string' || token === '') return { url: route, headers: {} };
  return { url: proxy, headers: { 'x-drill-token': token } };
}

/**
 * Manual drag for the detached helper window. The transparent frameless
 * BrowserWindow cannot reliably rely on Chromium's native app-region drag on
 * Windows, so pointer moves are relayed to the helper main process, which
 * moves the window. This also lets a docked window shrink live during the drag
 * instead of waiting for release.
 */
export function startHelperDrag(event, corner) {
  if (!event || event.button !== 0) return false;
  if (typeof window === 'undefined') return false;
  const api = window.__drillWindow;
  if (!api || typeof api.dragStart !== 'function' || typeof api.dragMove !== 'function' || typeof api.dragEnd !== 'function') return false;
  const target = event.currentTarget && typeof event.currentTarget.setPointerCapture === 'function'
    ? event.currentTarget
    : (event.target && typeof event.target.setPointerCapture === 'function' ? event.target : null);
  const pointerId = event.pointerId;
  const pointerType = event.pointerType || 'mouse';
  event.preventDefault();
  try {
    if (target) target.setPointerCapture(pointerId);
  } catch (error) {
    /* synthetic pointers and unsupported targets are best effort */
  }
  api.dragStart({ corner, screenX: event.screenX, screenY: event.screenY });

  function cleanup() {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    try {
      if (target && typeof target.hasPointerCapture === 'function' && target.hasPointerCapture(pointerId)
        && typeof target.releasePointerCapture === 'function') {
        target.releasePointerCapture(pointerId);
      }
    } catch (error) {
      /* best effort */
    }
  }
  function onMove(moveEvent) {
    if (pointerId !== undefined && moveEvent.pointerId !== pointerId) return;
    if (pointerType === 'mouse' && moveEvent.buttons === 0) {
      onUp(moveEvent);
      return;
    }
    api.dragMove({ screenX: moveEvent.screenX, screenY: moveEvent.screenY });
  }
  function onUp(upEvent) {
    cleanup();
    api.dragEnd({ screenX: upEvent.screenX, screenY: upEvent.screenY });
  }
  function onCancel() {
    cleanup();
    if (typeof api.dragCancel === 'function') api.dragCancel();
  }
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  return true;
}

export async function windowAction(action, data = {}, keepalive = false) {
  const endpoint = action === 'open' ? WINDOW_OPEN : WINDOW_SESSION;
  const response = await makeFetcher()(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dsh-drill-window': '1' },
    body: JSON.stringify({ action, ...data }),
    keepalive,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || '无法连接独立追问板，请重新启动 DSH。'), { status: response.status });
  return result;
}

export function useDetachedWindow({ external, busy, readSnapshot, readBounds, restore, reportError }) {
  const [token, setToken] = React.useState('');
  const [handling, setHandling] = React.useState(false);
  const callbacks = React.useRef(null);
  callbacks.current = { busy, readSnapshot, readBounds, restore, reportError };
  const returning = React.useRef(false);
  const sequence = React.useRef(0);
  const supported = !external && typeof location !== 'undefined' && location.protocol === 'dsh-app:';

  function readHostRect() {
    if (external || typeof window === 'undefined') return undefined;
    const x = Number(window.screenX);
    const y = Number(window.screenY);
    const width = Number(window.innerWidth);
    const height = Number(window.innerHeight);
    if (![x, y, width, height].every((value) => Number.isFinite(value))) return undefined;
    if (width < 320 || height < 240) return undefined;
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  }

  async function open(position) {
    if (!supported || busy || token || handling) return;
    setHandling(true);
    try {
      const bounds = typeof callbacks.current.readBounds === 'function' ? callbacks.current.readBounds() : null;
      const hostRect = readHostRect();
      const result = await windowAction('open', {
        position,
        ...(bounds ? { rect: bounds } : {}),
        ...(hostRect ? { hostRect } : {}),
        snapshot: readSnapshot(),
      });
      setToken(result.token);
    } catch (error) { reportError(error.message); }
    finally { setHandling(false); }
  }

  async function requestReturn() {
    if (!token) return;
    try { await windowAction('request-return', { token }); }
    catch (error) { reportError(error.message); }
  }

  async function returnToDsh() {
    if (!external || returning.current) return;
    if (callbacks.current.busy) {
      reportError('回答生成后即可放回 DSH。');
      return;
    }
    returning.current = true;
    setHandling(true);
    try {
      await windowAction('return', {
        token: external.token, sequence: ++sequence.current, snapshot: callbacks.current.readSnapshot(),
      });
      window.close();
    } catch (error) {
      returning.current = false;
      setHandling(false);
      reportError(error.message);
    }
  }

  React.useEffect(() => {
    if (!token) return;
    let active = true;
    let timer;
    let failures = 0;
    async function check() {
      try {
        const hostRect = readHostRect();
        const result = await windowAction('status', { token, ...(hostRect ? { hostRect } : {}) });
        failures = 0;
        if (!active) return;
        if (result.returned) {
          callbacks.current.restore(result.snapshot);
          setToken('');
          if (result.timedOut) callbacks.current.reportError('独立窗口未能打开，已回到 DSH。');
          return;
        }
      } catch (error) {
        if (!active) return;
        if (error.status === 404 || ++failures >= 5) {
          setToken('');
          callbacks.current.reportError(error.message);
          return;
        }
      }
      if (active) timer = setTimeout(check, 750);
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, [token, external]);

  React.useEffect(() => {
    if (!external) return;
    let active = true;
    let timer;
    let sent;
    async function sync() {
      if (!active || returning.current) return;
      try {
        const snapshot = callbacks.current.readSnapshot();
        const changed = !sent || Object.keys(snapshot).some((key) => snapshot[key] !== sent[key]);
        const response = await windowAction('sync', { token: external.token, sequence: ++sequence.current, snapshot: changed ? snapshot : undefined });
        sent = snapshot;
        if (response.hostRect && typeof window !== 'undefined' && window.__drillWindow
          && typeof window.__drillWindow.reportHostRect === 'function') {
          window.__drillWindow.reportHostRect(response.hostRect);
        }
        if (response.returnRequested && !callbacks.current.busy) await returnToDsh();
      } catch (error) {
        if (error.status === 404 || error.status === 410) { window.close(); return; }
      }
      if (active && !returning.current) timer = setTimeout(sync, 800);
    }
    function onPageHide() {
      if (returning.current) return;
      const { state, draft, model, composition } = callbacks.current.readSnapshot();
      const snapshot = { state, draft, model, composition };
      // Fetch keepalive has a small shared quota during page shutdown.
      if (new TextEncoder().encode(JSON.stringify(snapshot)).length > 54000) delete snapshot.state;
      windowAction('return', { token: external.token, sequence: ++sequence.current, snapshot }, true).catch(() => {});
    }
    void sync();
    window.addEventListener('pagehide', onPageHide);
    return () => { active = false; clearTimeout(timer); window.removeEventListener('pagehide', onPageHide); };
  }, [external]);

  return { supported, token, handling, open, requestReturn, returnToDsh };
}
