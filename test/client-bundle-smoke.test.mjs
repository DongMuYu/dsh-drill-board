/**
 * Load the built bundle in a VM with a minimal browser/React stub and run
 * `createClient` + `apply` + every effect disposer. This catches missing
 * imports/module-eval errors in the split without a real browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const bundlePath = new URL('../dist/client.js', import.meta.url);
const hasBundle = existsSync(bundlePath);

test('built bundle loads createClient and apply() without runtime errors', () => {
  if (!hasBundle) assert.fail('dist/client.js not built; run npm run build');
  const bundle = readFileSync(bundlePath, 'utf8');
  const localStore = new Map();
  const localStorage = {
    getItem: (key) => (localStore.has(key) ? localStore.get(key) : null),
    setItem: (key, value) => localStore.set(key, String(value)),
    removeItem: (key) => localStore.delete(key),
  };
  const noop = () => {};
  const element = () => ({
    dataset: {}, style: {}, textContent: '', className: '', appendChild: noop, remove: noop,
    setAttribute: noop, getAttribute: () => null, addEventListener: noop, removeEventListener: noop,
    querySelector: () => null, querySelectorAll: () => [], closest: () => null,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }),
    focus: noop, contains: () => false,
  });
  const documentStub = {
    compatMode: "CSS1Compat",
    createElement: element,
    createTextNode: () => ({}),
    createRange: () => ({ selectNodeContents: noop, setStart: noop, setEnd: noop, getBoundingClientRect: element().getBoundingClientRect }),
    head: element(), body: element(), documentElement: element(),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener: noop, removeEventListener: noop,
    createTreeWalker: () => ({ nextNode: () => null, root: null }),
    execCommand: () => true,
  };
  class ObserverStub { observe() {} disconnect() {} unobserve() {} takeRecords() { return []; } }
  const windowStub = {
    addEventListener: noop, removeEventListener: noop, dispatchEvent: () => true,
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    getSelection: () => null,
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: clearTimeout,
    localStorage, document: documentStub,
    location: { origin: 'http://127.0.0.1:60628', href: 'http://127.0.0.1:60628/' },
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'node' },
    MutationObserver: ObserverStub, ResizeObserver: ObserverStub, performance,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    fetch: async () => ({ ok: false, status: 404, json: async () => null, text: async () => '' }),
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
  };
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {}, useLayoutEffect: () => {},
    useMemo: (fn) => fn(), useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
    useReducer: (reducer, initial) => [initial, () => {}],
    useContext: () => null,
    createContext: () => ({ Provider: null }),
    memo: (component) => component,
    forwardRef: (component) => component,
  };
  let loaded = null;
  const moduleLoader = { load: (definition) => { loaded = definition; } };
  windowStub.__ModuleLoader__ = moduleLoader;
  const sandbox = {
    window: windowStub, document: documentStub, localStorage, console,
    setTimeout, clearTimeout, setInterval, clearInterval, performance,
    MutationObserver: ObserverStub, ResizeObserver: ObserverStub, IntersectionObserver: ObserverStub,
    fetch: windowStub.fetch, CustomEvent: windowStub.CustomEvent,
    requestAnimationFrame: windowStub.requestAnimationFrame, cancelAnimationFrame: windowStub.cancelAnimationFrame,
    TextEncoder, TextDecoder, AbortController, URL, Blob, Intl, JSON, Math, Date, Map, Set, Promise,
    __ModuleLoader__: moduleLoader,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'dist/client.js' });
  assert.ok(loaded, 'bundle must register through window.__ModuleLoader__.load');
  const client = loaded.factory((name) => {
    if (name === 'react') return React;
    throw new Error('unexpected require: ' + name);
  });
  assert.equal(typeof client.apply, 'function');
  assert.ok(Array.isArray(client.inject));
  const disposers = [];
  const effects = new Set();
  const ctx = {
    effect(fn, label) { effects.add(label); const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose; },
    locale: { register: noop, bind: () => (key) => key },
    slots: { inject: (_name, fn) => fn(), register: (_slot, component) => component },
    get: () => undefined,
    inject: (_deps, fn) => fn({ effect: (inner) => { const dispose = inner(); if (typeof dispose === 'function') disposers.push(dispose); }, tools: { register: () => () => {} } }),
    webServer: { register: () => () => {} },
  };
  const originalError = console.error;
  try {
    client.apply(ctx);
    assert.equal(console.error, originalError);
    for (const label of ['styles', 'asked-term highlight', 'shared settings sync']) {
      assert.ok(effects.has('drill-board: ' + label), 'missing effect: ' + label);
    }
  } finally {
    for (const dispose of disposers.reverse()) dispose();
  }
});
