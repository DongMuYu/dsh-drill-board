/**
 * Knowledge-graph persistence + serialization.
 *
 * Every queue/graph/budget read-modify-write runs inside `withKgLock`, a single
 * Promise chain, so the background tick, a manual run, an ingest POST and a
 * graph save can never interleave. Graph saves are revision-checked (409 with
 * the current graph), and deletions are recorded as Host-side tombstones in
 * deleted.json so automatic extraction cannot resurrect a removed concept.
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { DEFAULT_KG_CONFIG, KG_QUEUE_LIMIT, MAX_KG_GRAPH_BYTES } from './config.js';
import { guardConnection, readBody, sendJson } from './http.js';
import { kgNormalizeKey, kgToday, normalizeKgQueueItem } from './kg-extract.js';
import { stateDataDir } from './state.js';

const MAX_DELETED = 5000;

let kgLock = Promise.resolve();

/** Serialize every read-modify-write of queue / graph / budget / tombstones. */
export function withKgLock(fn) {
  const run = kgLock.then(fn, fn);
  kgLock = run.then(() => undefined, () => undefined);
  return run;
}

export function kgDataDir() {
  return path.join(path.dirname(stateDataDir()), 'knowledge-graph');
}

export function kgFile(name) {
  return path.join(kgDataDir(), name);
}

function byteSize(text) {
  return Buffer.byteLength(text, 'utf8');
}

export async function readJsonFile(file, maxBytes) {
  try {
    const raw = await fsp.readFile(file, 'utf8');
    if (byteSize(raw) > maxBytes) return undefined;
    return JSON.parse(raw);
  } catch (error) {
    return undefined;
  }
}

export async function writeJsonFile(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.tmp-' + String(process.pid) + '-' + String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8);
  await fsp.writeFile(temp, JSON.stringify(value), 'utf8');
  await fsp.rename(temp, file);
}

export function sanitizeKgConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const defaults = DEFAULT_KG_CONFIG;
  const model = source.model && typeof source.model === 'object' ? source.model : {};
  const budget = source.budget && typeof source.budget === 'object' ? source.budget : {};
  const schedule = source.schedule && typeof source.schedule === 'object' ? source.schedule : {};
  const scope = source.scope && typeof source.scope === 'object' ? source.scope : {};
  const provider = typeof model.provider === 'string' && model.provider.trim() !== ''
    ? model.provider.trim().slice(0, 120)
    : defaults.model.provider;
  const name = typeof model.name === 'string' && model.name.trim() !== ''
    ? model.name.trim().slice(0, 120)
    : defaults.model.name;
  const dailyCny = typeof budget.dailyCny === 'number' && Number.isFinite(budget.dailyCny)
    ? Math.min(50, Math.max(0.1, budget.dailyCny))
    : defaults.budget.dailyCny;
  const maxInputTokens = typeof budget.maxInputTokens === 'number' && Number.isFinite(budget.maxInputTokens)
    ? Math.min(2000000, Math.max(1000, Math.round(budget.maxInputTokens)))
    : defaults.budget.maxInputTokens;
  const maxOutputTokens = typeof budget.maxOutputTokens === 'number' && Number.isFinite(budget.maxOutputTokens)
    ? Math.min(500000, Math.max(100, Math.round(budget.maxOutputTokens)))
    : defaults.budget.maxOutputTokens;
  const time = typeof schedule.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time.trim())
    ? schedule.time.trim()
    : defaults.schedule.time;
  const exclusions = Array.isArray(scope.excludeSessionIds)
    ? scope.excludeSessionIds
      .filter((id) => typeof id === 'string' && id.trim() !== '')
      .slice(0, 100)
      .map((id) => id.trim().slice(0, 200))
    : defaults.scope.excludeSessionIds;
  const ingestRaw = source.ingest && typeof source.ingest === 'object' ? source.ingest : {};
  const numberIn = (value, fallback, min, max) => {
    const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
    return Math.min(max, Math.max(min, parsed));
  };
  const ingest = {
    enabled: ingestRaw.enabled !== false,
    minPending: numberIn(ingestRaw.minPending, defaults.ingest.minPending, 1, 50),
    intervalMinutes: numberIn(ingestRaw.intervalMinutes, defaults.ingest.intervalMinutes, 1, 240),
    maxPerRun: numberIn(ingestRaw.maxPerRun, defaults.ingest.maxPerRun, 1, 12),
  };
  return {
    version: 1,
    enabled: source.enabled === true,
    schedule: {
      time,
      timeZone: typeof schedule.timeZone === 'string' && schedule.timeZone.trim() !== ''
        ? schedule.timeZone.trim().slice(0, 40)
        : defaults.schedule.timeZone,
    },
    model: { provider, name },
    budget: { dailyCny, maxInputTokens, maxOutputTokens },
    scope: { allWorkspaces: scope.allWorkspaces !== false, excludeSessionIds: exclusions },
    ingest,
  };
}

export async function readKgConfig() {
  const stored = await readJsonFile(kgFile('config.json'), 256 * 1024);
  return sanitizeKgConfig(stored);
}

export async function handleKgConfig(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method === 'GET') {
    sendJson(res, 200, { ok: true, config: await readKgConfig() });
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'GET/POST 请求' });
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (error) {
    sendJson(res, 400, { ok: false, error: '请求内容无效' });
    return;
  }
  try {
    // when the client sends a partial patch, merge it into the stored
    // config instead of replacing the whole document (which dropped `ingest`).
    const stored = await readJsonFile(kgFile('config.json'), 256 * 1024);
    const patch = payload && payload.patch && typeof payload.patch === 'object'
      ? payload.patch
      : (payload && payload.config ? payload.config : payload);
    const base = stored && typeof stored === 'object' ? stored : {};
    const merged = patch && typeof patch === 'object' && stored && typeof stored === 'object'
      ? {
        ...base,
        ...patch,
        model: patch.model !== undefined ? patch.model : base.model,
        budget: patch.budget !== undefined ? patch.budget : base.budget,
        schedule: patch.schedule !== undefined ? patch.schedule : base.schedule,
        scope: patch.scope !== undefined ? patch.scope : base.scope,
        ingest: patch.ingest !== undefined ? patch.ingest : base.ingest,
      }
      : patch;
    const config = sanitizeKgConfig(merged);
    await writeJsonFile(kgFile('config.json'), config);
    sendJson(res, 200, { ok: true, config });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: '写入配置失败' });
  }
}

/* ------------------------------------------------------------------ *
 * Deletion tombstones.                                         *
 * ------------------------------------------------------------------ */

export function emptyKgDeleted() {
  return { version: 1, concepts: [], updatedAt: 0 };
}

export async function readKgDeleted() {
  const stored = await readJsonFile(kgFile('deleted.json'), 512 * 1024);
  const source = stored && typeof stored === 'object' && Array.isArray(stored.concepts) ? stored : emptyKgDeleted();
  const concepts = [];
  const keys = new Set();
  for (const item of source.concepts) {
    if (item === null || item === undefined || typeof item !== 'object') continue;
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    if (key === '' || keys.has(key)) continue;
    keys.add(key);
    concepts.push({ key, name: typeof item.name === 'string' ? item.name.slice(0, 120) : key, at: typeof item.at === 'number' ? item.at : 0 });
  }
  return { version: 1, concepts, keys };
}

/** Tombstone names/aliases under the lock; called by the delete handlers. */
export async function addKgDeletedLocked(names) {
  const current = await readJsonFile(kgFile('deleted.json'), 512 * 1024);
  const existing = current && typeof current === 'object' && Array.isArray(current.concepts) ? current.concepts : [];
  const byKey = new Map();
  for (const item of existing) {
    if (item && typeof item.key === 'string') byKey.set(item.key, item);
  }
  const now = Date.now();
  for (const raw of Array.isArray(names) ? names : []) {
    const key = typeof raw === 'string' ? kgNormalizeKey(raw) : '';
    if (key === '' || key.length > 120) continue;
    byKey.set(key, { key, name: String(raw).trim().slice(0, 120), at: now });
  }
  const concepts = [...byKey.values()].slice(-MAX_DELETED);
  await writeJsonFile(kgFile('deleted.json'), { version: 1, concepts, updatedAt: now });
  return { keys: new Set(concepts.map((item) => item.key)), concepts };
}

export function isKgNameDeleted(deletedKeys, name) {
  if (!(deletedKeys instanceof Set) || deletedKeys.size === 0) return false;
  return deletedKeys.has(kgNormalizeKey(name));
}

export function stripDeletedGraph(graph, deletedKeys) {
  const input = graph && typeof graph === 'object' ? graph : {};
  const concepts = Array.isArray(input.concepts) ? input.concepts : [];
  const kept = [];
  for (const concept of concepts) {
    if (concept === null || concept === undefined || typeof concept !== 'object') continue;
    if (isKgNameDeleted(deletedKeys, concept.name)) continue;
    const aliases = Array.isArray(concept.aliases) ? concept.aliases : [];
    if (aliases.some((alias) => isKgNameDeleted(deletedKeys, alias))) continue;
    kept.push(concept);
  }
  const keptIds = new Set(kept.map((concept) => concept.id));
  const edges = (Array.isArray(input.edges) ? input.edges : []).filter((edge) => edge && keptIds.has(edge.from) && keptIds.has(edge.to));
  const summaries = (Array.isArray(input.summaries) ? input.summaries : []).map((summary) => {
    if (!summary || typeof summary !== 'object') return summary;
    return {
      ...summary,
      threads: (Array.isArray(summary.threads) ? summary.threads : []).map((thread) => {
        if (!thread || typeof thread !== 'object') return thread;
        return {
          ...thread,
          conceptIds: (Array.isArray(thread.conceptIds) ? thread.conceptIds : []).filter((id) => keptIds.has(id)),
        };
      }),
    };
  });
  return { ...input, version: 1, concepts: kept, edges, summaries };
}

export function sanitizeRevision(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function kgEmptyGraph() {
  return { version: 1, revision: 0, groups: [], concepts: [], edges: [], summaries: [], updatedAt: 0 };
}

export async function readKgGraph() {
  const stored = await readJsonFile(kgFile('graph.json'), MAX_KG_GRAPH_BYTES);
  if (stored === null || stored === undefined || typeof stored !== 'object' || stored.version !== 1) return kgEmptyGraph();
  return {
    ...stored,
    revision: sanitizeRevision(stored.revision),
    summaries: Array.isArray(stored.summaries) ? stored.summaries : [],
  };
}

export async function handleKgState(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'POST 请求' });
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(req, MAX_KG_GRAPH_BYTES + 64 * 1024));
  } catch (error) {
    sendJson(res, error instanceof SyntaxError ? 400 : 413, { ok: false, error: '请求内容无效或过大' });
    return;
  }
  if (payload === null || typeof payload !== 'object') {
    sendJson(res, 400, { ok: false, error: '请求内容无效' });
    return;
  }
  if (payload.action === 'load') {
    const graph = await readKgGraph();
    const lastJob = await readJsonFile(kgFile('last-job.json'), 1024 * 1024);
    const lastDaily = await readKgLastDaily();
    sendJson(res, 200, {
      ok: true,
      graph,
      revision: graph.revision,
      lastJob: lastJob === undefined ? null : lastJob,
      lastDaily,
    });
    return;
  }
  try {
    if (payload.action === 'save') {
      const graph = payload.graph;
      if (graph === null || typeof graph !== 'object' || graph.version !== 1) {
        sendJson(res, 400, { ok: false, error: 'graph 无效' });
        return;
      }
      const result = await withKgLock(async () => {
        const current = await readKgGraph();
        const currentRevision = sanitizeRevision(current.revision);
        const hasBase = typeof payload.baseRevision === 'number' && Number.isFinite(payload.baseRevision);
        if (hasBase && sanitizeRevision(payload.baseRevision) !== currentRevision) {
          return { conflict: true, current };
        }
        const deleted = await readKgDeleted();
        const cleaned = stripDeletedGraph(graph, deleted.keys);
        let encoded;
        try {
          encoded = JSON.stringify(cleaned);
        } catch (error) {
          return { invalid: 'graph 无法序列化' };
        }
        if (byteSize(encoded) > MAX_KG_GRAPH_BYTES) return { tooLarge: true };
        const nextRevision = currentRevision + 1;
        const stored = { ...cleaned, version: 1, revision: nextRevision, updatedAt: Date.now() };
        await writeJsonFile(kgFile('graph.json'), stored);
        return { revision: nextRevision, graph: stored };
      });
      if (result.conflict === true) {
        sendJson(res, 409, { ok: false, conflict: true, revision: result.current.revision, graph: result.current });
        return;
      }
      if (result.tooLarge === true) {
        sendJson(res, 413, { ok: false, error: 'graph 过大' });
        return;
      }
      if (result.invalid !== undefined) {
        sendJson(res, 400, { ok: false, error: result.invalid });
        return;
      }
      sendJson(res, 200, { ok: true, revision: result.revision, graph: result.graph });
      return;
    }
    if (payload.action === 'deleteConcept' || payload.action === 'deleteGroup' || payload.action === 'clear') {
      const result = await withKgLock(async () => {
        const graph = await readKgGraph();
        const deleted = await readKgDeleted();
        const names = new Set();
        let concepts = Array.isArray(graph.concepts) ? graph.concepts : [];
        let groups = Array.isArray(graph.groups) ? graph.groups : [];
        if (payload.action === 'deleteConcept') {
          const conceptId = typeof payload.conceptId === 'string' ? payload.conceptId : '';
          const targetNames = Array.isArray(payload.names) ? payload.names : [];
          const target = concepts.find((concept) => concept && concept.id === conceptId);
          if (target !== null && target !== undefined) {
            names.add(target.name);
            for (const alias of Array.isArray(target.aliases) ? target.aliases : []) names.add(alias);
          }
          for (const name of targetNames) names.add(name);
          concepts = concepts.filter((concept) => !(concept && concept.id === conceptId));
        } else if (payload.action === 'deleteGroup') {
          const groupId = typeof payload.groupId === 'string' ? payload.groupId : '';
          const group = groups.find((item) => item && item.id === groupId);
          if (group !== null && group !== undefined) names.add(group.title);
          concepts = concepts.filter((concept) => !(concept && Array.isArray(concept.groupIds) && concept.groupIds.indexOf(groupId) !== -1));
          groups = groups.filter((item) => !(item && item.id === groupId));
        } else {
          for (const concept of concepts) {
            if (concept === null || concept === undefined) continue;
            names.add(concept.name);
            for (const alias of Array.isArray(concept.aliases) ? concept.aliases : []) names.add(alias);
          }
          concepts = [];
          groups = [];
        }
        // Only tombstone names that are actually being removed, and merge the
        // existing tombstone set so later saves stay filtered.
        const mergedTombstones = await addKgDeletedLocked([...names, ...deleted.keys]);
        const keptIds = new Set(concepts.map((concept) => concept.id));
        const edges = (Array.isArray(graph.edges) ? graph.edges : []).filter((edge) => edge && keptIds.has(edge.from) && keptIds.has(edge.to));
        const summaries = payload.action === 'clear'
          ? []
          : (Array.isArray(graph.summaries) ? graph.summaries : []).map((summary) => {
            if (!summary || typeof summary !== 'object') return summary;
            return {
              ...summary,
              threads: (Array.isArray(summary.threads) ? summary.threads : []).map((thread) => {
                if (!thread || typeof thread !== 'object') return thread;
                return {
                  ...thread,
                  conceptIds: (Array.isArray(thread.conceptIds) ? thread.conceptIds : []).filter((id) => keptIds.has(id)),
                };
              }),
            };
          });
        const nextRevision = sanitizeRevision(graph.revision) + 1;
        const stored = {
          ...graph,
          version: 1,
          revision: nextRevision,
          groups,
          concepts,
          edges,
          summaries,
          updatedAt: Date.now(),
        };
        await writeJsonFile(kgFile('graph.json'), stored);
        return { graph: stored, revision: nextRevision, tombstoned: mergedTombstones.concepts.length };
      });
      sendJson(res, 200, { ok: true, graph: result.graph, revision: result.revision, tombstoned: result.tombstoned });
      return;
    }
  } catch (error) {
    sendJson(res, 500, { ok: false, error: '写入失败' });
    return;
  }
  sendJson(res, 400, { ok: false, error: '未知 action' });
}

export async function readKgQueue() {
  const stored = await readJsonFile(kgFile('queue.json'), 4 * 1024 * 1024);
  if (!Array.isArray(stored)) return [];
  return stored.map(normalizeKgQueueItem).filter((item) => item !== null).slice(-KG_QUEUE_LIMIT);
}

export async function writeKgQueue(items) {
  await writeJsonFile(kgFile('queue.json'), Array.isArray(items) ? items.slice(-KG_QUEUE_LIMIT) : []);
}

export async function readKgBudget() {
  const stored = await readJsonFile(kgFile('budget.json'), 256 * 1024);
  const today = kgToday();
  const source = stored && typeof stored === 'object' ? stored : {};
  if (source.date !== today) return { date: today, inputTokens: 0, outputTokens: 0, cny: 0, runs: 0 };
  return {
    date: today,
    inputTokens: typeof source.inputTokens === 'number' ? source.inputTokens : 0,
    outputTokens: typeof source.outputTokens === 'number' ? source.outputTokens : 0,
    cny: typeof source.cny === 'number' ? source.cny : 0,
    runs: typeof source.runs === 'number' ? source.runs : 0,
  };
}

export async function readKgLastDaily() {
  const stored = await readJsonFile(kgFile('last-daily.json'), 64 * 1024);
  if (stored === null || stored === undefined || typeof stored !== 'object') return { day: '' };
  return {
    day: typeof stored.day === 'string' ? stored.day : '',
    at: typeof stored.at === 'number' ? stored.at : 0,
    status: typeof stored.status === 'string' ? stored.status : '',
    skipped: typeof stored.skipped === 'string' ? stored.skipped : null,
    pending: typeof stored.pending === 'number' ? stored.pending : null,
    itemsProcessed: typeof stored.itemsProcessed === 'number' ? stored.itemsProcessed : 0,
  };
}
