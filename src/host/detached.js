import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardConnection, readBody, sendJson } from './http.js';
import { handleAsk, handleModels, handleStream } from './llm.js';
import { handleState } from './state.js';
import { handleResources } from './resources.js';
import { handleKgIngest } from './kg-extract.js';
import { handleDrillSettings } from './settings.js';

const root = '/dsh-drill/window';
const assets = {
  'react.js': '../../dist/vendor/react.production.min.js',
  'react-dom.js': '../../dist/vendor/react-dom.production.min.js',
  'client.js': '../../dist/client.js',
  'boot.js': '../client/detached-boot.js',
};
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DSH · 追问板</title></head><body><main id="drill-window">正在打开追问板…</main><script src="${root}/react.js" defer></script><script src="${root}/react-dom.js" defer></script><script src="${root}/boot.js" defer></script><script src="${root}/client.js" defer></script></body></html>`;

async function openEdgeWindow(url, position) {
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean).map((dir) => join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(existsSync);
  if (process.platform !== 'win32' || !edge) throw new Error('找不到可用于打开独立窗口的 Microsoft Edge。');
  const args = [`--app=${url}`, '--window-size=530,730'];
  if (Array.isArray(position) && position.length === 2 && position.every((n) => Number.isInteger(n) && Math.abs(n) < 32000)) {
    args.push(`--window-position=${position.join(',')}`);
  }
  await new Promise((resolve, reject) => {
    const child = spawn(edge, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

const helperDir = fileURLToPath(new URL('../../helper/', import.meta.url));

function helperExecutable() {
  if (process.platform !== 'win32') return null;
  const candidate = join(helperDir, 'node_modules', 'electron', 'dist', 'electron.exe');
  return existsSync(candidate) ? candidate : null;
}

let helperProcess = null;

function spawnWarmHelper() {
  const executable = helperExecutable();
  if (executable === null) return null;
  const controlToken = randomBytes(16).toString('hex');
  const helperEnv = {
    ...process.env,
    DRILL_HELPER_STANDBY: '1',
    DRILL_HELPER_CONTROL_TOKEN: controlToken,
  };
  delete helperEnv.ELECTRON_RUN_AS_NODE;
  delete helperEnv.DRILL_HELPER_URL;
  delete helperEnv.DRILL_HELPER_TOKEN;
  delete helperEnv.DRILL_HELPER_RECT;
  const child = spawn(executable, [helperDir], {
    env: helperEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  const state = {
    child,
    ready: false,
    exited: false,
    buffer: '',
    stderr: '',
    waiters: [],
    controlToken,
    port: 0,
  };
  child.stdout.on('data', (chunk) => {
    state.buffer += chunk.toString('utf8');
    let index = state.buffer.indexOf('\n');
    while (index >= 0) {
      const line = state.buffer.slice(0, index).trim();
      state.buffer = state.buffer.slice(index + 1);
      if (line.startsWith('READY')) {
        const port = Number(line.slice(5).trim());
        if (!Number.isInteger(port) || port <= 0) continue;
        state.port = port;
        state.ready = true;
        for (const waiter of state.waiters.splice(0)) waiter.resolve();
      } else if (line.startsWith('ERROR')) {
        const error = new Error(line.slice(5).trim() || '独立窗口启动失败');
        for (const waiter of state.waiters.splice(0)) waiter.reject(error);
      }
      index = state.buffer.indexOf('\n');
    }
  });
  child.stderr.on('data', (chunk) => {
    state.stderr = (state.stderr + chunk.toString('utf8')).slice(-2000);
  });
  const fail = (error) => {
    if (state.exited) return;
    state.exited = true;
    if (helperProcess === state) helperProcess = null;
    for (const waiter of state.waiters.splice(0)) waiter.reject(error);
  };
  child.once('error', (error) => fail(error));
  child.once('exit', (code) => {
    const detail = state.stderr.trim() === '' ? '' : '：' + state.stderr.trim().slice(-300);
    fail(new Error('独立窗口助手已退出' + detail + '（退出码 ' + String(code) + '）'));
  });
  return state;
}

function ensureHelperProcess() {
  if (helperProcess !== null && !helperProcess.exited) return helperProcess;
  helperProcess = spawnWarmHelper();
  return helperProcess;
}

function whenHelperReady(state) {
  if (state.ready) return Promise.resolve();
  if (state.exited) return Promise.reject(new Error('独立窗口助手已退出'));
  return new Promise((resolve, reject) => {
    state.waiters.push({ resolve, reject });
  });
}

function openHelperWindow(url, position, meta) {
  const executable = helperExecutable();
  if (executable === null) return openEdgeWindow(url, position);
  const rect = meta && meta.rect ? meta.rect : null;
  const token = meta && typeof meta.token === 'string' ? meta.token : '';
  if (rect === null || token === '') return openEdgeWindow(url, position);
  const state = ensureHelperProcess();
  if (state === null) return openEdgeWindow(url, position);
  return whenHelperReady(state).then(async () => {
    if (state.exited) throw new Error('独立窗口助手已退出');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 24000);
    try {
      const response = await fetch('http://127.0.0.1:' + String(state.port) + '/open', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-drill-control': state.controlToken,
        },
        body: JSON.stringify({
          url,
          token,
          rect,
          ...(meta && meta.hostRect ? { hostRect: meta.hostRect } : {}),
        }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result === null || result.ok !== true) {
        throw new Error(result && typeof result.error === 'string' && result.error !== '' ? result.error : '独立窗口启动失败');
      }
    } catch (error) {
      if (error && error.name === 'AbortError') throw new Error('独立窗口首帧超时');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });
}

function openWindow(url, position, meta) {
  return openHelperWindow(url, position, meta);
}

function sanitizeRect(value, position) {
  const number = (candidate) => typeof candidate === 'number' && Number.isFinite(candidate);
  if (value !== null && typeof value === 'object' && number(value.x) && number(value.y) && number(value.width) && number(value.height)
    && value.width >= 240 && value.height >= 240 && value.width <= 4000 && value.height <= 4000
    && Math.abs(value.x) < 32000 && Math.abs(value.y) < 32000) {
    return { x: Math.round(value.x), y: Math.round(value.y), width: Math.round(value.width), height: Math.round(value.height) };
  }
  if (Array.isArray(position) && position.length === 2 && position.every((entry) => number(entry) && Math.abs(entry) < 32000)) {
    return { x: Math.round(position[0]), y: Math.round(position[1]), width: 470, height: 640 };
  }
  return { x: 100, y: 100, width: 470, height: 640 };
}

function sanitizeHostRect(value) {
  if (value === null || typeof value !== 'object') return null;
  const number = (candidate) => typeof candidate === 'number' && Number.isFinite(candidate);
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(number)) return null;
  if (width < 320 || height < 240 || width > 8000 || height > 8000) return null;
  if (Math.abs(x) >= 32000 || Math.abs(y) >= 32000) return null;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

export function registerDetachedWindow(ctx, launch = openWindow, options = {}) {
  let windowState;
  const openPath = `${root}/open`;
  if (options.prewarm !== false) {
    // Keep one hidden Electron helper ready so the first standalone open pays
    // only for page load/paint, not for the Electron process cold start.
    ctx.effect(() => {
      const timer = setTimeout(() => {
        if (helperExecutable() !== null) ensureHelperProcess();
      }, 1200);
      return () => {
        clearTimeout(timer);
        const state = helperProcess;
        helperProcess = null;
        if (state !== null) {
          try {
            if (process.platform === 'win32' && state.child.pid) {
              // Electron may run the main process below a launcher process;
              // kill the whole tree so a plugin reload leaves no cache lock.
              spawn('taskkill', ['/PID', String(state.child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).unref();
            } else {
              state.child.kill();
            }
          } catch (ignored) { /* ignore */ }
        }
      };
    }, 'drill-board: warm detached helper');
  }
  /* DSH 0.4 routes default to cookie-authenticated. The pop-out is a separate
   * Edge app window (no DSH cookie), so its static assets and its token-based
   * session channel opt into anonymous auth explicitly. Opening the window is
   * kept on its own authenticated route so a foreign local page cannot make
   * DSH launch an app window. */
  const register = (kind, path, handler, auth) => ctx.effect(() => ctx.webServer.register({
    kind,
    path,
    handler,
    ...(auth === undefined ? {} : { auth }),
  }), 'drill-board: ' + path);
  async function handleSession(req, res) {
    if (!guardConnection(ctx, req, res)) return;
    if (req.method !== 'POST' || req.headers['x-dsh-drill-window'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site') {
      sendJson(res, 403, { error: '仅允许追问板窗口调用。' });
      return;
    }
    try {
      const body = JSON.parse(await readBody(req, 2 * 1024 * 1024));
      const { action, token, snapshot, sequence } = body;
      if (action === 'open') {
        const pathname = new URL(req.url || '/', 'http://localhost').pathname;
        if (pathname !== openPath) {
          sendJson(res, 403, { error: '请从 DSH 页面打开独立窗口。' });
          return;
        }
        if (windowState && !windowState.returned && windowState.deadline > Date.now()) {
          sendJson(res, 409, { error: '追问板已在独立窗口中。' });
          return;
        }
        if (!snapshot || typeof snapshot.sessionId !== 'string' || !snapshot.sessionId || typeof snapshot.state !== 'object') {
          sendJson(res, 400, { error: '追问板状态无效。' });
          return;
        }
        const origin = new URL(ctx.webServer.getOrigin());
        if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
          sendJson(res, 403, { error: '独立窗口需要本机 DSH 服务。' });
          return;
        }
        const rect = sanitizeRect(body.rect, body.position);
        const hostRect = sanitizeHostRect(body.hostRect);
        const next = { token: randomBytes(24).toString('hex'), snapshot, rect, hostRect, joined: false, painted: false, deadline: Date.now() + 30000 };
        windowState = next;
        try {
          await launch(new URL(`${root}#${next.token}`, origin).href, body.position, {
            token: next.token,
            rect,
            ...(hostRect ? { hostRect } : {}),
          });
        }
        catch (error) { if (windowState === next) windowState = undefined; throw error; }
        sendJson(res, 200, { token: next.token });
        return;
      }
      const current = windowState;
      if (new URL(req.url || '/', 'http://localhost').pathname === openPath) {
        sendJson(res, 400, { error: '独立窗口操作无效。' });
        return;
      }
      if (!current || token !== current.token) {
        sendJson(res, 404, { error: '独立窗口已关闭。' });
        return;
      }
      if (action === 'status') {
        const reported = sanitizeHostRect(body.hostRect);
        if (reported !== null) current.hostRect = reported;
        if (current.deadline <= Date.now()) current.returned = true;
        sendJson(res, 200, current.returned
          ? {
            returned: true,
            snapshot: current.snapshot,
            timedOut: !current.joined && !current.returnRequested,
            ...(current.hostRect ? { hostRect: current.hostRect } : {}),
          }
          : {
            joined: Boolean(current.joined),
            painted: Boolean(current.painted),
            ...(current.hostRect ? { hostRect: current.hostRect } : {}),
          });
        return;
      }
      if (action === 'request-return') {
        current.returnRequested = true;
        if (!current.joined) current.returned = true;
        sendJson(res, 200, {});
        return;
      }
      if (action === 'painted') {
        if (!current.joined) {
          sendJson(res, 400, { error: '独立窗口尚未连接。' });
          return;
        }
        current.painted = true;
        current.deadline = Date.now() + 90000;
        sendJson(res, 200, { ok: true });
        return;
      }
      if (current.returned || current.deadline <= Date.now()) {
        sendJson(res, 410, { error: '独立窗口已返回 DSH。' });
        return;
      }
      if (action === 'join' && !current.joined) {
        current.joined = true;
        current.deadline = Date.now() + 90000;
        sendJson(res, 200, {
          snapshot: current.snapshot,
          ...(current.hostRect ? { hostRect: current.hostRect } : {}),
        });
        return;
      }
      if (current.joined && (action === 'sync' || action === 'return')) {
        if (snapshot && typeof snapshot === 'object' && Number.isSafeInteger(sequence) && sequence > (current.sequence || 0)) {
          current.sequence = sequence;
          Object.assign(current.snapshot, snapshot, { sessionId: current.snapshot.sessionId });
        }
        current.deadline = Date.now() + 90000;
        current.returned = action === 'return';
        sendJson(res, 200, {
          returnRequested: Boolean(current.returnRequested),
          ...(current.hostRect ? { hostRect: current.hostRect } : {}),
        });
        return;
      }
      sendJson(res, 400, { error: '独立窗口操作无效。' });
    } catch (error) {
      if (!res.headersSent && !res.destroyed) sendJson(res, 400, { error: error.message });
    }
  }
  register('exact', openPath, handleSession, 'required');
  register('exact', `${root}/session`, handleSession, 'anonymous');
  /* The helper/Edge window is a separate browser session without DSH's login
   * cookie. Its static page and window-session channel are anonymous; model
   * requests from that page must go through these token-checked proxies
   * instead of the cookie-authenticated `/dsh-drill/*` routes. The token is
   * the same random window token, supplied by the page in x-drill-token. */
  const proxyAllowed = (req) => {
    const current = windowState;
    const token = req.headers['x-drill-token'];
    return Boolean(current) && typeof token === 'string' && token === current.token
      && !current.returned && current.deadline > Date.now();
  };
  const proxy = (handler) => async (req, res) => {
    if (!guardConnection(ctx, req, res)) return;
    if (!proxyAllowed(req)) {
      sendJson(res, 403, { error: '独立窗口会话无效。' });
      return;
    }
    await handler(ctx, req, res);
  };
  register('exact', `${root}/stream`, proxy(handleStream), 'anonymous');
  register('exact', `${root}/ask`, proxy(handleAsk), 'anonymous');
  register('exact', `${root}/models`, proxy(handleModels), 'anonymous');
  register('exact', `${root}/state`, proxy(handleState), 'anonymous');
  register('exact', `${root}/resources`, proxy(handleResources), 'anonymous');
  register('exact', `${root}/settings`, proxy(handleDrillSettings), 'anonymous');
  register('exact', `${root}/kg/ingest`, proxy(handleKgIngest), 'anonymous');
  const serve = async (req, res) => {
    if (!guardConnection(ctx, req, res)) return;
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const asset = assets[pathname.slice(root.length + 1)];
    if (req.method !== 'GET' || (pathname !== root && typeof asset !== 'string')) {
      sendJson(res, 404, { error: '页面不存在。' });
      return;
    }
    try {
      const content = asset ? await readFile(new URL(asset, import.meta.url)) : html;
      res.setHeader('content-type', asset ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'no-referrer');
      res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
      res.end(content);
    } catch { sendJson(res, 503, { error: '独立窗口文件未安装。' }); }
  };
  register('exact', root, serve, 'anonymous');
  for (const name of Object.keys(assets)) register('exact', `${root}/${name}`, serve, 'anonymous');
}
