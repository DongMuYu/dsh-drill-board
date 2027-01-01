import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  sanitizeKgConfig,
  stripDeletedGraph,
} = await import('../src/host/kg-store.js');
const { kgCandidates, kgNormalizeKey, mergeKgExtraction } = await import('../src/host/kg-extract.js');

test('sanitizeKgConfig keeps custom choices and falls back for an empty model name', () => {
  const fallback = sanitizeKgConfig({ model: { provider: 'deepseek-account', name: '   ' } });
  assert.equal(fallback.model.name, 'deepseek-flash');
  const custom = sanitizeKgConfig({ model: { provider: 'deepseek-account', name: 'my-model' } });
  assert.equal(custom.model.name, 'my-model');
});

test('sanitizeKgConfig preserves ingest limits sent by the page', () => {
  const config = sanitizeKgConfig({ ingest: { enabled: false, minPending: 7, intervalMinutes: 33, maxPerRun: 4 } });
  assert.deepEqual(config.ingest, { enabled: false, minPending: 7, intervalMinutes: 33, maxPerRun: 4 });
});

test('kgCandidates keeps an explicit choice first and includes the default route', () => {
  const candidates = kgCandidates({ get: () => undefined }, { provider: 'deepseek-account', name: 'my-model' });
  assert.deepEqual(candidates[0], { provider: 'deepseek-account', model: 'my-model' });
  assert.equal(candidates.some((route) => route.model === 'deepseek-flash'), true);
});

test('mergeKgExtraction filters tombstoned names', async () => {
  const graph = {
    version: 1,
    revision: 3,
    groups: [],
    concepts: [{ id: 'c_old', name: '旧概念', aliases: ['别名'], definition: '', keyPoints: [], groupIds: [], sourceRefs: [], revision: 1 }],
    edges: [],
    updatedAt: 1,
  };
  const extraction = { concepts: [{ name: '旧概念', definition: 'x' }, { name: '新概念', definition: 'y' }] };
  const group = { id: 'g1', kind: 'auto', title: 't', sessionId: null, boardId: null, date: '2026-01-01' };
  const merged = await mergeKgExtraction(graph, extraction, [], group, new Set([kgNormalizeKey('旧概念'), kgNormalizeKey('别名')]));
  const names = merged.concepts.map((concept) => concept.name);
  assert.equal(names.includes('旧概念'), false);
  assert.equal(names.includes('新概念'), true);
});

test('mergeKgExtraction preserves client summaries while adding concepts', async () => {
  const graph = {
    version: 1,
    revision: 4,
    groups: [],
    concepts: [],
    edges: [],
    summaries: [{ id: 'sum1', day: '2026-11-15', text: '今日脉络', threads: [] }],
    updatedAt: 1,
  };
  const group = { id: 'g1', kind: 'auto', title: 't', sessionId: null, boardId: null, date: '2026-11-15' };
  const merged = await mergeKgExtraction(graph, { concepts: [{ name: '新概念', definition: 'x' }] }, [], group, new Set());
  assert.equal(merged.summaries.length, 1);
  assert.equal(merged.summaries[0].text, '今日脉络');
  assert.equal(merged.concepts.length, 1);
});

test('stripDeletedGraph also drops dangling edges and prunes summary ids', () => {
  const graph = {
    version: 1,
    concepts: [{ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }],
    edges: [{ id: 'e1', from: 'c1', to: 'c2' }],
    groups: [],
    summaries: [{ id: 'sum1', threads: [{ title: 't', conceptIds: ['c1', 'c2'] }] }],
  };
  const stripped = stripDeletedGraph(graph, new Set([kgNormalizeKey('B')]));
  assert.deepEqual(stripped.concepts.map((concept) => concept.id), ['c1']);
  assert.deepEqual(stripped.edges, []);
  assert.deepEqual(stripped.summaries[0].threads[0].conceptIds, ['c1']);
});
