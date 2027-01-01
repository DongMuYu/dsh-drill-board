import { today } from './spending.js';
import path from 'node:path';
import { guardConnection, readBody, sendJson } from './http.js';
import { readJsonFile, writeJsonFile } from './kg-store.js';
import { stateDataDir } from './state.js';

/* ------------------------------------------------------------------ *
 * Shared plugin settings (Host-persisted so a conversation model can  *
 * edit the drill board through the `drill_board_settings` tool).      *
 * ------------------------------------------------------------------ */


export function settingsFile() {
  return path.join(stateDataDir(), 'settings.json');
}

export function sanitizeDrillSettings(raw) {
  const source = raw !== null && raw !== undefined && typeof raw === 'object' ? raw : {};
  const prefs = source.prefs !== null && source.prefs !== undefined && typeof source.prefs === 'object' && !Array.isArray(source.prefs)
    ? source.prefs
    : null;
  let presets = null;
  if (Array.isArray(source.presets)) {
    presets = source.presets
      .filter((item) => typeof item === 'string' && item.trim() !== '')
      .slice(0, 12)
      .map((item) => item.trim().slice(0, 200));
  }
  const model = source.model !== null && source.model !== undefined && typeof source.model === 'object'
    && typeof source.model.provider === 'string' && typeof source.model.model === 'string'
    ? { provider: source.model.provider.slice(0, 120), model: source.model.model.slice(0, 200) }
    : null;
  const settings = { version: 1, prefs, presets, model, updatedAt: typeof source.updatedAt === 'number' ? source.updatedAt : Date.now() };
  try {
    if (JSON.stringify(settings).length > 64 * 1024) return { version: 1, prefs: null, presets: null, model: null, updatedAt: Date.now() };
  } catch (error) {
    return { version: 1, prefs: null, presets: null, model: null, updatedAt: Date.now() };
  }
  return settings;
}

export async function readDrillSettings() {
  const stored = await readJsonFile(settingsFile(), 256 * 1024);
  return sanitizeDrillSettings(stored);
}

export async function writeDrillSettings(settings) {
  await writeJsonFile(settingsFile(), sanitizeDrillSettings(settings));
}

export function mergeDrillSettings(current, patch) {
  const base = sanitizeDrillSettings(current);
  if (patch === null || patch === undefined || typeof patch !== 'object') return base;
  const next = sanitizeDrillSettings({
    prefs: patch.prefs !== undefined ? Object.assign({}, base.prefs !== null ? base.prefs : {}, patch.prefs) : base.prefs,
    presets: patch.presets !== undefined ? patch.presets : base.presets,
    model: patch.model !== undefined ? patch.model : base.model,
    updatedAt: Date.now(),
  });
  return next;
}

export async function handleDrillSettings(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method === 'GET') {
    sendJson(res, 200, { ok: true, settings: await readDrillSettings(), spending: await today() });
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'GET/POST 请求' });
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(req, 128 * 1024));
  } catch (error) {
    sendJson(res, 400, { ok: false, error: '请求内容无效' });
    return;
  }
  const incoming = payload !== null && payload !== undefined && payload.settings !== undefined ? payload.settings : payload;
  try {
    const current = await readDrillSettings();
    const next = incoming !== null && incoming !== undefined && incoming.patch !== undefined
      ? mergeDrillSettings(current, incoming.patch)
      : sanitizeDrillSettings(incoming);
    await writeDrillSettings(next);
    sendJson(res, 200, { ok: true, settings: next });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: '写入设置失败' });
  }
}
