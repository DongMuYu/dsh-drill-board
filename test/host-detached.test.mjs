import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { registerDetachedWindow } from '../src/host/detached.js';

test('detached routes keep DSH auth for opening but allow the Edge window to load and join', () => {
  const routes = new Map();
  const ctx = {
    effect(fn) { fn(); },
    webServer: {
      register(route) { routes.set(route.path, route); return () => {}; },
    },
  };
  registerDetachedWindow(ctx, undefined, { prewarm: false });
  assert.equal(routes.get('/dsh-drill/window/open').auth, 'required');
  assert.equal(routes.get('/dsh-drill/window/session').auth, 'anonymous');
  assert.equal(routes.get('/dsh-drill/window').auth, 'anonymous');
  for (const name of ['react.js', 'react-dom.js', 'boot.js', 'client.js']) {
    assert.equal(routes.get('/dsh-drill/window/' + name).auth, 'anonymous', name + ' must load without the DSH cookie');
  }
  for (const name of ['stream', 'ask', 'models', 'state', 'settings', 'kg/ingest']) {
    assert.equal(routes.get('/dsh-drill/window/' + name).auth, 'anonymous', name + ' proxy is token-checked in the handler');
  }
});

function request(url, body) {
  return Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    url,
    method: 'POST',
    headers: { 'x-dsh-drill-window': '1' },
    socket: { remoteAddress: '127.0.0.1' },
  });
}

function response() {
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    destroyed: false,
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(chunk) {
      this.body += chunk === undefined ? '' : String(chunk);
      this.headersSent = true;
    },
  };
}

test('open waits for the launched window and carries the exact panel rectangle to the session', async () => {
  const routes = new Map();
  const launched = [];
  const ctx = {
    effect(fn) { fn(); },
    webServer: {
      getOrigin: () => 'http://127.0.0.1:65260',
      register(route) { routes.set(route.path, route); return () => {}; },
    },
  };
  registerDetachedWindow(ctx, async (url, position, meta) => {
    launched.push({ url, position, meta });
  }, { prewarm: false });
  const open = routes.get('/dsh-drill/window/open');
  const opened = response();
  const rect = { x: 320, y: 180, width: 470, height: 640 };
  const snapshot = { sessionId: 'session-test', state: { version: 3, boards: [] } };
  await open.handler(request('/dsh-drill/window/open', { action: 'open', position: [300, 200], rect, snapshot }), opened);
  assert.equal(opened.statusCode, 200);
  const { token } = JSON.parse(opened.body);
  assert.ok(token);
  assert.equal(launched.length, 1);
  assert.deepEqual(launched[0].meta.rect, rect);
  assert.match(launched[0].url, /^http:\/\/127\.0\.0\.1:65260\/dsh-drill\/window#/);

  const session = routes.get('/dsh-drill/window/session');
  const joined = response();
  await session.handler(request('/dsh-drill/window/session', { action: 'join', token }), joined);
  assert.equal(joined.statusCode, 200);
  assert.deepEqual(JSON.parse(joined.body).snapshot, snapshot);

  const painted = response();
  await session.handler(request('/dsh-drill/window/session', { action: 'painted', token }), painted);
  assert.equal(painted.statusCode, 200);

  const status = response();
  await session.handler(request('/dsh-drill/window/session', { action: 'status', token }), status);
  assert.deepEqual(JSON.parse(status.body), { joined: true, painted: true });
});

test('the DSH window rectangle reaches the helper and is refreshed with status polls', async () => {
  const routes = new Map();
  const launched = [];
  const ctx = {
    effect(fn) { fn(); },
    webServer: {
      getOrigin: () => 'http://127.0.0.1:65260',
      register(route) { routes.set(route.path, route); return () => {}; },
    },
  };
  registerDetachedWindow(ctx, async (url, position, meta) => {
    launched.push({ url, position, meta });
  }, { prewarm: false });
  const open = routes.get('/dsh-drill/window/open');
  const session = routes.get('/dsh-drill/window/session');
  const opened = response();
  const hostRect = { x: 100, y: 80, width: 1200, height: 800 };
  const snapshot = { sessionId: 'session-host-rect', state: { version: 3, boards: [] } };
  await open.handler(request('/dsh-drill/window/open', {
    action: 'open', rect: { x: 320, y: 180, width: 470, height: 640 }, snapshot, hostRect,
  }), opened);
  assert.equal(opened.statusCode, 200);
  const { token } = JSON.parse(opened.body);
  assert.deepEqual(launched[0].meta.hostRect, hostRect);

  const joined = response();
  await session.handler(request('/dsh-drill/window/session', { action: 'join', token }), joined);
  assert.deepEqual(JSON.parse(joined.body).hostRect, hostRect);

  const moved = { x: 160, y: 120, width: 1100, height: 760 };
  const status = response();
  await session.handler(request('/dsh-drill/window/session', { action: 'status', token, hostRect: moved }), status);
  assert.deepEqual(JSON.parse(status.body).hostRect, moved);

  const synced = response();
  await session.handler(request('/dsh-drill/window/session', {
    action: 'sync', token, sequence: 1, snapshot: { draft: 'kept' },
  }), synced);
  assert.deepEqual(JSON.parse(synced.body).hostRect, moved);
});

function tokenRequest(url, token) {
  return Object.assign(Readable.from([]), {
    url,
    method: 'GET',
    headers: { 'x-drill-token': token },
    socket: { remoteAddress: '127.0.0.1' },
  });
}

test('helper-only proxies require the window token and delegate to the model catalog', async () => {
  const routes = new Map();
  const ctx = {
    effect(fn) { fn(); },
    get(name) {
      if (name === 'modelController') {
        return { catalog: async () => ({ groups: [{ id: 'provider-a', models: [{ id: 'model-a' }] }], default: { provider: 'provider-a', model: 'model-a' } }) };
      }
      return undefined;
    },
    webServer: {
      getOrigin: () => 'http://127.0.0.1:65260',
      register(route) { routes.set(route.path, route); return () => {}; },
    },
  };
  registerDetachedWindow(ctx, async () => {}, { prewarm: false });
  const opened = response();
  await routes.get('/dsh-drill/window/open').handler(request('/dsh-drill/window/open', {
    action: 'open',
    rect: { x: 100, y: 100, width: 470, height: 700 },
    snapshot: { sessionId: 'proxy-session', state: { version: 3, boards: [] } },
  }), opened);
  const { token } = JSON.parse(opened.body);
  assert.ok(token);

  const denied = response();
  await routes.get('/dsh-drill/window/models').handler(tokenRequest('/dsh-drill/window/models', 'wrong'), denied);
  assert.equal(denied.statusCode, 403);

  const allowed = response();
  await routes.get('/dsh-drill/window/models').handler(tokenRequest('/dsh-drill/window/models', token), allowed);
  assert.equal(allowed.statusCode, 200);
  const body = JSON.parse(allowed.body);
  assert.equal(body.ok, true);
  assert.equal(body.groups[0].id, 'provider-a');
});
