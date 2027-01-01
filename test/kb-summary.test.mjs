import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyKbTopLevelRelations,
  attachKbSummaryConceptIds,
  buildKbSummaryContent,
  buildKbSummaryRecord,
  fingerprintKbQuestions,
  latestKbSummary,
  normalizeKbSummaryObject,
  parseKbSummaryResponse,
  removeConceptFromSummaries,
  saveKbSummary,
} from '../src/client/kb-summary.js';
import { emptyKbGraph, mergeKbGraphs } from '../src/client/kb.js';

const valid = {
  summary: '今天的追问从镜头连续性走到世界坐标，再到连线几何与虚线分级。',
  threads: [
    { title: '镜头到锚点', why: '连续性是锚点位置的结果', concepts: ['镜头连续性', '世界坐标'] },
    { title: '曲线与虚线', why: '控制点和分级共同决定读图', concepts: ['连线几何', '贝塞尔控制'] },
  ],
  concepts: [
    {
      name: '镜头连续性',
      definition: '相机在层间移动时保持视觉锚点连续。',
      aliases: ['连续性'],
      relations: [{ to: '世界坐标', type: 'prerequisite', confidence: 0.8 }],
    },
    { name: '世界坐标', definition: '不随相机平移变化的节点坐标系。' },
    { name: '连线几何', definition: '用真实 DOM 矩形计算 SVG 端点。' },
    { name: '贝塞尔控制', definition: '控制曲线方向的中间点。' },
  ],
  relations: [
    { from: '镜头连续性', to: '世界坐标', type: 'prerequisite', confidence: 0.9 },
    { from: '贝塞尔控制', to: '连线几何', type: 'partOf', confidence: 0.7 },
  ],
};

test('parseKbSummaryResponse accepts strict summary/threads/concepts/relations', () => {
  const outcome = parseKbSummaryResponse(JSON.stringify(valid));
  assert.equal(outcome.error, '');
  assert.equal(outcome.value.complete, true);
  assert.equal(outcome.value.summary, valid.summary);
  assert.equal(outcome.value.threads.length, 2);
  assert.equal(outcome.value.concepts.length, 4);
  assert.equal(outcome.value.relations.length, 2);
});

test('parseKbSummaryResponse accepts 脉络 as threads aliases', () => {
  const localized = { summary: valid.summary, 脉络: valid.threads, concepts: valid.concepts, relations: valid.relations };
  const outcome = parseKbSummaryResponse(JSON.stringify(localized));
  assert.equal(outcome.error, '');
  assert.equal(outcome.value.threads.length, 2);
});

test('parseKbSummaryResponse does not treat old concepts-only output as success', () => {
  const outcome = parseKbSummaryResponse(JSON.stringify({ concepts: valid.concepts }));
  assert.equal(outcome.error, 'legacy');
  assert.equal(outcome.value.concepts.length, 4);
  assert.equal(outcome.value.complete, false);
});

test('parseKbSummaryResponse surfaces empty/truncated/invalid output', () => {
  const empty = parseKbSummaryResponse(JSON.stringify({ summary: '', threads: [], concepts: [], relations: [] }));
  assert.equal(empty.error, 'empty');
  const truncatedText = '{"summary":"今天的学习从镜头连续性开始，接着进入世界坐标", "threads":[{"title":"镜头';
  const truncated = parseKbSummaryResponse(truncatedText);
  assert.equal(truncated.error, 'truncated');
  assert.match(truncated.value.summary, /今天的学习/);
  assert.equal(truncated.value.complete, false);
  const invalid = parseKbSummaryResponse('not json at all');
  assert.equal(invalid.error, 'empty');
});

test('normalizeKbSummaryObject keeps usable fields and caps arrays', () => {
  const raw = {
    summary: 's',
    threads: Array.from({ length: 12 }, (_, index) => ({ title: 't' + index, why: 'w', concepts: ['镜头连续性'] })),
    concepts: Array.from({ length: 20 }, (_, index) => ({ name: '概念' + index })),
    relations: Array.from({ length: 30 }, (_, index) => ({ from: '镜头连续性', to: '世界坐标', type: 'related', confidence: 2 })),
  };
  const value = normalizeKbSummaryObject(raw);
  assert.equal(value.threads.length, 8);
  assert.equal(value.concepts.length, 12);
  assert.equal(value.relations.length, 24);
  assert.equal(value.relations[0].confidence, 1);
});

test('fingerprint and summary records are stable and attached to real concepts', () => {
  const questions = [
    { sessionId: 's1', boardId: 'b1', entryId: 'q1', text: '解释镜头连续性', answer: '它保证锚点稳定', groupTitle: '板 · 11-15' },
    { sessionId: 's1', boardId: 'b1', entryId: 'q2', text: '世界坐标是什么', answer: '不随相机平移', groupTitle: '板 · 11-15' },
  ];
  assert.equal(fingerprintKbQuestions(questions), fingerprintKbQuestions(questions));
  const changed = questions.map((item) => ({ ...item }));
  changed[0].answer = '补充了新的答案';
  assert.notEqual(fingerprintKbQuestions(questions), fingerprintKbQuestions(changed));

  const content = buildKbSummaryContent(questions, { concepts: [{ id: 'c1', name: '镜头连续性', aliases: [] }], edges: [] }, { maxChars: 5000 });
  assert.match(content, /解释镜头连续性/);
  assert.match(content, /它保证锚点稳定/);
  assert.match(content, /已有图谱概念/);

  const record = buildKbSummaryRecord(parseKbSummaryResponse(JSON.stringify(valid)).value, {
    day: '2026-11-15',
    at: 1000,
    questionCount: 2,
    fingerprint: 'fp',
    model: { provider: 'deepseek-account', name: 'deepseek-flash' },
  });
  const graph = emptyKbGraph();
  graph.concepts = valid.concepts.map((concept, index) => ({
    ...concept,
    id: 'c' + index,
    aliases: [],
    groupIds: [],
    sourceRefs: [],
    status: 'candidate',
  }));
  graph.edges = [];
  attachKbSummaryConceptIds(graph, record);
  assert.deepEqual(record.threads[0].conceptIds, ['c0', 'c1']);
  assert.equal(latestKbSummary(saveKbSummary(graph, record)).text, valid.summary);
});

test('top-level relations create typed edges and preserve summaries on graph merge', () => {
  const graph = emptyKbGraph();
  graph.concepts = [
    { id: 'c1', name: 'A', aliases: [] },
    { id: 'c2', name: 'B', aliases: [] },
  ];
  const next = applyKbTopLevelRelations(graph, [{ from: 'A', to: 'B', type: 'causal', confidence: 0.8 }]);
  assert.equal(next.edges.length, 1);
  assert.equal(next.edges[0].type, 'causal');
  const local = { ...emptyKbGraph(), summaries: [{ id: 'sum_local', day: '2026-11-15', at: 5, threads: [{ conceptIds: ['c1'] }] }] };
  const remote = { ...emptyKbGraph(), summaries: [{ id: 'sum_remote', day: '2026-11-14', at: 4 }, { id: 'sum_local', day: '2026-11-15', at: 3, threads: [] }] };
  const merged = mergeKbGraphs(local, remote);
  assert.equal(merged.summaries.length, 2);
  assert.equal(merged.summaries.find((item) => item.id === 'sum_local').at, 5);
  const sameDayLocal = { ...emptyKbGraph(), summaries: [{ id: 'sum_new', day: '2026-11-15', at: 9, threads: [] }] };
  const sameDayRemote = { ...emptyKbGraph(), summaries: [{ id: 'sum_old', day: '2026-11-15', at: 3, threads: [] }] };
  const sameDay = mergeKbGraphs(sameDayLocal, sameDayRemote);
  assert.equal(sameDay.summaries.length, 1);
  assert.equal(sameDay.summaries[0].id, 'sum_new');
  const cleaned = removeConceptFromSummaries(merged, 'c1');
  assert.deepEqual(cleaned.summaries.find((item) => item.id === 'sum_local').threads[0].conceptIds, []);
});
