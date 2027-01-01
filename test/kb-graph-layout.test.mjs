import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKbGraphView,
  kbNodeWidth,
  layoutKbGraph,
} from '../src/client/kb-graph-layout.js';

function makeGraph(count = 130) {
  const groups = [
    { id: 'g_a', title: '镜头', kind: 'board', date: '2026-11-15' },
    { id: 'g_b', title: '文档', kind: 'document', date: '2026-11-15' },
    { id: 'g_c', title: '自动沉淀', kind: 'auto', date: '2026-11-15' },
  ];
  const concepts = [];
  const edges = [];
  for (let index = 0; index < count; index += 1) {
    concepts.push({
      id: 'c_' + index,
      name: '概念' + String(index).padStart(3, '0'),
      definition: index % 3 === 0 ? '定义包含时间域' : '一般定义',
      aliases: [],
      groupIds: [groups[index % groups.length].id],
      status: index % 4 === 0 ? 'confirmed' : 'candidate',
      sourceRefs: [],
    });
    if (index > 0) {
      const types = ['related', 'prerequisite', 'contrast', 'partOf', 'appliedIn', 'causal'];
      edges.push({
        id: 'e_' + index,
        from: 'c_' + (index - 1),
        to: 'c_' + index,
        type: types[index % types.length],
        confidence: 0.35 + (index % 5) * 0.13,
      });
    }
    if (index > 12) {
      edges.push({ id: 'ex_' + index, from: 'c_' + index, to: 'c_' + (index - 11), type: 'related', confidence: 0.9 });
    }
  }
  return { version: 1, groups, concepts, edges };
}

test('buildKbGraphView limits 120 nodes and filters edges/group/search', () => {
  const graph = makeGraph(130);
  const view = buildKbGraphView(graph);
  assert.equal(view.scopedCount, 130);
  assert.equal(view.visibleCount, 120);
  assert.equal(view.hiddenCount, 10);
  assert.equal(view.nodes.length, 120);
  assert.ok(view.edges.length > 0);
  for (const edge of view.edges) {
    assert.ok(view.nodes.some((node) => node.id === edge.from));
    assert.ok(view.nodes.some((node) => node.id === edge.to));
  }
  const filtered = buildKbGraphView(graph, { activeGroupId: 'g_b' });
  assert.ok(filtered.nodes.every((node) => node.groupIds.includes('g_b')));
  const searched = buildKbGraphView(graph, { query: '时间域' });
  assert.equal(searched.hasSearch, true);
  assert.ok(searched.matchedIds.size > 0);
  assert.equal(buildKbGraphView(graph, { query: '不存在的词' }).hasMatch, false);
});

test('layoutKbGraph is deterministic, bounded and relation-aware', () => {
  const graph = makeGraph(60);
  const view = buildKbGraphView(graph);
  const first = layoutKbGraph(view, 900, 560);
  const second = layoutKbGraph(view, 900, 560);
  assert.deepEqual(first.nodes.map((node) => [node.id, node.x, node.y]), second.nodes.map((node) => [node.id, node.x, node.y]));
  assert.equal(first.nodes.length, 60);
  assert.ok(first.edges.length > 0);
  for (const node of first.nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
    assert.ok(node.x >= 0 && node.x <= 900, node.id + ' x ' + node.x);
    assert.ok(node.y >= 0 && node.y <= 560, node.id + ' y ' + node.y);
    assert.ok(node.width >= 100 && node.width <= 188);
  }
  for (const edge of first.edges) {
    assert.match(edge.d, /^M[\d.]+ [\d.]+ Q/);
    assert.ok(Number.isFinite(edge.x2) && Number.isFinite(edge.y2));
    assert.equal(edge.fromNode.id, edge.from);
    assert.equal(edge.toNode.id, edge.to);
  }
  const groupCounts = new Map();
  for (const node of first.nodes) groupCounts.set(node.groupId, (groupCounts.get(node.groupId) || 0) + 1);
  assert.ok(groupCounts.size >= 2);
  assert.ok(first.groupCenters.length >= 2);
});

test('layout keeps node boxes inside a narrow graph viewport', () => {
  const view = buildKbGraphView(makeGraph(30));
  const layout = layoutKbGraph(view, 360, 390);
  for (const node of layout.nodes) {
    assert.ok(node.x - node.width / 2 >= 0, node.id + ' left ' + (node.x - node.width / 2));
    assert.ok(node.x + node.width / 2 <= 360, node.id + ' right ' + (node.x + node.width / 2));
    assert.ok(node.y - node.height / 2 >= 0);
    assert.ok(node.y + node.height / 2 <= 390);
  }
});

test('empty view and node width are safe', () => {
  const empty = buildKbGraphView({ version: 1, groups: [], concepts: [], edges: [] });
  assert.equal(empty.nodes.length, 0);
  const layout = layoutKbGraph(empty, 800, 500);
  assert.deepEqual(layout.nodes, []);
  assert.ok(kbNodeWidth('短') >= 100);
  assert.ok(kbNodeWidth('一个很长的概念名称用于测试节点宽度上限') <= 188);
});
