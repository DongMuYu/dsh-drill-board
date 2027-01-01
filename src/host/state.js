/**
 * Durable board state: one JSON file per session under the profile's
 * plugin-data directory.
 *
 * the file carries a monotonic `revision`. A save must name the
 * `baseRevision` it started from; when the on-disk revision differs the Host
 * answers 409 with its current state instead of overwriting it. The previous
 * file is copied to `session-<id>.json.bak` before every successful write.
 *
 * the byte limit is measured in real UTF-8 bytes (not JS character
 * count) and raised to 8 MB; exceeding it answers 413 with byte/limit details
 * so the client can show an explicit warning instead of silently failing.
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { MAX_STATE_BYTES } from './config.js';
import { guardConnection, readBody, sendJson } from './http.js';

export function stateDataDir() {
  const profileDir = process.env.DSH_PROFILE_DIR;
  if (typeof profileDir === 'string' && profileDir !== '') return path.join(profileDir, 'plugin-data', 'drill-board');
  const home = process.env.DSH_HOME;
  if (typeof home === 'string' && home !== '') return path.join(home, 'plugin-data', 'drill-board');
  return path.join(os.homedir(), '.dsh', 'plugin-data', 'drill-board');
}

/**
 * Pre-profile-location for drill-board data. Older DSH launches did not set
 * DSH_PROFILE_DIR, so the plugin stored states under DSH_HOME. Keep this path
 * as a read fallback: a new Host with DSH_PROFILE_DIR must still see sessions
 * written by an older launch instead of treating them as revision 0 and
 * rejecting the client's next save as an unmergeable conflict.
 */
export function legacyStateDataDir() {
  const home = process.env.DSH_HOME;
  if (typeof home === 'string' && home !== '') return path.join(home, 'plugin-data', 'drill-board');
  return path.join(os.homedir(), '.dsh', 'plugin-data', 'drill-board');
}

function sessionFileName(sessionId) {
  const safe = String(sessionId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'unknown';
  return 'session-' + safe + '.json';
}

export function stateFileFor(sessionId) {
  return path.join(stateDataDir(), sessionFileName(sessionId));
}

export function legacyStateFileFor(sessionId) {
  return path.join(legacyStateDataDir(), sessionFileName(sessionId));
}

export function backupFileFor(sessionId) {
  return stateFileFor(sessionId) + '.bak';
}

export function sanitizeRevision(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function byteSize(text) {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * Read the persisted record. `reason` distinguishes the cases the old module
 * collapsed into `null`: 'missing' | 'corrupt' | 'version' | 'too-large'.
 */
export async function readSessionStateRecord(sessionId) {
  const primaryFile = stateFileFor(sessionId);
  const primary = await readSessionStateFile(primaryFile);
  const legacyFile = legacyStateFileFor(sessionId);
  if (legacyFile === primaryFile) return primary;
  const legacy = await readSessionStateFile(legacyFile);
  // The Host may switch between the profile location and the legacy home
  // location across DSH launches. When both are readable, the newer revision
  // wins; a missing primary falls back to legacy, while a corrupt primary is
  // still reported as corrupt instead of being silently hidden.
  if (primary.reason === 'ok' && legacy.reason === 'ok') {
    return legacy.revision > primary.revision ? legacy : primary;
  }
  return primary.reason === 'missing' ? legacy : primary;
}

async function readSessionStateFile(file) {
  let raw;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') return { state: null, revision: 0, reason: 'unreadable' };
    return { state: null, revision: 0, reason: 'missing' };
  }
  if (byteSize(raw) > MAX_STATE_BYTES) return { state: null, revision: 0, reason: 'too-large' };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { state: null, revision: 0, reason: 'corrupt' };
  }
  if (parsed === null || typeof parsed !== 'object' || parsed.version !== 3) {
    return { state: null, revision: 0, reason: 'version' };
  }
  return { state: parsed, revision: sanitizeRevision(parsed.revision), reason: 'ok' };
}

export async function readSessionState(sessionId) {
  const record = await readSessionStateRecord(sessionId);
  return record.state;
}

/**
 * Persist one session state with an explicit revision decision.
 *
 * `baseRevision` is optional only for legacy clients: when omitted the write is
 * still allowed (an older client cannot handle 409) but it is never silent on
 * disk — a `.bak` copy of the previous file is kept.
 */
export async function saveSessionState(sessionId, state, baseRevision) {
  const file = stateFileFor(sessionId);
  const previous = await readSessionStateRecord(sessionId);
  const currentRevision = previous.revision;
  const hasBase = typeof baseRevision === 'number' && Number.isFinite(baseRevision);
  if (hasBase && sanitizeRevision(baseRevision) !== currentRevision) {
    return { ok: false, conflict: true, revision: currentRevision, state: previous.state };
  }
  const nextRevision = currentRevision + 1;
  const stored = Object.assign({}, state, { revision: nextRevision });
  let encoded;
  try {
    encoded = JSON.stringify(stored);
  } catch (error) {
    return { ok: false, invalid: '无法序列化' };
  }
  const bytes = byteSize(encoded);
  if (bytes > MAX_STATE_BYTES) {
    return { ok: false, tooLarge: true, bytes, limit: MAX_STATE_BYTES };
  }
  await fsp.mkdir(stateDataDir(), { recursive: true });
  let backedUp = false;
  if (previous.state !== null) {
    try {
      await fsp.copyFile(file, backupFileFor(sessionId));
      backedUp = true;
    } catch (error) {
      /* the backup is best effort; the save itself still has the new revision */
    }
  }
  const temp = file + '.tmp-' + String(process.pid) + '-' + String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8);
  await fsp.writeFile(temp, encoded, 'utf8');
  await fsp.rename(temp, file);
  return { ok: true, revision: nextRevision, bytes, backedUp };
}

export async function writeSessionState(sessionId, state) {
  const record = await readSessionStateRecord(sessionId);
  return saveSessionState(sessionId, state, record.revision);
}

export async function handleState(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'POST 请求' });
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(req, MAX_STATE_BYTES + 64 * 1024));
  } catch (error) {
    sendJson(res, error instanceof SyntaxError ? 400 : 413, { ok: false, error: '请求内容无效或过大' });
    return;
  }
  if (payload === null || typeof payload !== 'object') {
    sendJson(res, 400, { ok: false, error: '请求内容无效' });
    return;
  }
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : '';
  if (sessionId === '' || sessionId.length > 200) {
    sendJson(res, 400, { ok: false, error: '缺少 sessionId' });
    return;
  }
  if (payload.action === 'load') {
    const record = await readSessionStateRecord(sessionId);
    sendJson(res, 200, {
      ok: true,
      state: record.state,
      revision: record.revision,
      reason: record.reason,
    });
    return;
  }
  if (payload.action === 'save') {
    const state = payload.state;
    if (state === null || typeof state !== 'object' || state.version !== 3) {
      sendJson(res, 400, { ok: false, error: 'state 无效' });
      return;
    }
    try {
      const result = await saveSessionState(sessionId, state, payload.baseRevision);
      if (result.ok !== true) {
        if (result.conflict === true) {
          sendJson(res, 409, {
            ok: false,
            error: 'state revision conflict',
            conflict: true,
            revision: result.revision,
            state: result.state,
          });
          return;
        }
        if (result.tooLarge === true) {
          sendJson(res, 413, {
            ok: false,
            error: 'state 过大',
            code: 'state-too-large',
            bytes: result.bytes,
            limit: result.limit,
          });
          return;
        }
        sendJson(res, 400, { ok: false, error: result.invalid || 'state 无效' });
        return;
      }
      sendJson(res, 200, { ok: true, revision: result.revision, backedUp: result.backedUp === true });
    } catch (error) {
      sendJson(res, 500, { ok: false, error: '写入失败' });
    }
    return;
  }
  sendJson(res, 400, { ok: false, error: '未知 action' });
}
