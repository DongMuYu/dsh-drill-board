/**
 * Host-shared selection-memory resources.
 *
 * One JSON file under the profile's plugin-data directory holds the reusable
 * answers/concept explanations from every window and device. Writes merge by
 * (normalized term, question) with the newest `at` winning, so two windows
 * posting concurrently do not drop each other's newer material.
 */

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { stateDataDir } from './state.js';
import { guardConnection, readBody, sendJson } from './http.js';
import { writeJsonFile } from './kg-store.js';
import { MAX_SHARED_MEMORY_RECORDS, mergeMemoryRecords } from '../shared/memory-core.js';

export const RESOURCE_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
export const RESOURCE_FILE_LIMIT_BYTES = 4 * 1024 * 1024;

export function resourcesFile() {
  return path.join(stateDataDir(), 'resources.json');
}

let writeChain = Promise.resolve();

function withResourceLock(operation) {
  const run = writeChain.then(operation, operation);
  writeChain = run.then(() => undefined, () => undefined);
  return run;
}

async function readResourceStore() {
  const file = resourcesFile();
  let raw;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: 1, revision: 0, updatedAt: 0, records: [] };
    throw error;
  }
  if (Buffer.byteLength(raw, 'utf8') > RESOURCE_FILE_LIMIT_BYTES) {
    throw new Error('resources.json 超过大小上限，拒绝读取');
  }
  const parsed = JSON.parse(raw);
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.records)) {
    throw new Error('resources.json 格式无效');
  }
  return {
    version: 1,
    revision: Number.isFinite(parsed.revision) && parsed.revision > 0 ? Math.floor(parsed.revision) : 0,
    updatedAt: Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    records: mergeMemoryRecords([], parsed.records, MAX_SHARED_MEMORY_RECORDS),
  };
}

export async function handleResources(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  const method = String(req.method || 'GET').toUpperCase();
  try {
    if (method === 'GET') {
      const store = await readResourceStore();
      const query = new URL(req.url || '/', 'http://localhost').searchParams;
      const sessionId = query.get('sessionId');
      const kind = query.get('kind');
      if (sessionId === '' || (kind !== null && !['qa', 'concept'].includes(kind))) {
        return sendJson(res, 400, { ok: false, error: '请提供有效会话或资料类型' });
      }
      if (sessionId || kind) {
        store.records = store.records.filter(record =>
          (!sessionId || record.sessionId === sessionId) && (!kind || record.kind === kind));
      }
      sendJson(res, 200, { ok: true, ...store });
      return;
    }
    if (method !== 'POST') {
      res.setHeader('allow', 'GET, POST');
      sendJson(res, 405, { ok: false, error: '仅支持 GET/POST' });
      return;
    }
    const text = await readBody(req, RESOURCE_BODY_LIMIT_BYTES);
    let body;
    try {
      body = text.trim() === '' ? {} : JSON.parse(text);
    } catch {
      sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON' });
      return;
    }
    if (body === null || typeof body !== 'object' || !Array.isArray(body.records)) {
      sendJson(res, 400, { ok: false, error: 'records 必须是数组' });
      return;
    }
    const next = await withResourceLock(async () => {
      const current = await readResourceStore();
      const merged = mergeMemoryRecords(current.records, body.records, MAX_SHARED_MEMORY_RECORDS);
      const record = {
        version: 1,
        revision: current.revision + 1,
        updatedAt: Date.now(),
        records: merged,
      };
      await writeJsonFile(resourcesFile(), record);
      return record;
    });
    sendJson(res, 200, { ok: true, ...next });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
  }
}
