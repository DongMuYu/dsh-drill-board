import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeKbGraphs, deleteKbConcept, emptyKbGraph } from '../src/client/kb.js';

function concept(id, name) {
  return { id, name, aliases: [], definition: '', keyPoints: [], groupIds: [], status: 'candidate', confidence: 0.6, sourceRefs: [], revision: 1, createdAt: 1, updatedAt: 1 };
}

test('mergeKbGraphs unions concepts by id and keeps local wins', () => {
  const local = { ...emptyKbGraph(), revision: 4, concepts: [concept('c1', '本地')] };
  const remote = { ...emptyKbGraph(), revision: 5, concepts: [concept('c1', '远端'), concept('c2', '新增')] };
  const merged = mergeKbGraphs(local, remote);
  assert.deepEqual(merged.concepts.map((item) => item.id).sort(), ['c1', 'c2']);
  assert.equal(merged.concepts.find((item) => item.id === 'c1').name, '本地');
  assert.equal(merged.revision, 5);
});

test('mergeKbGraphs drops edges whose endpoints are gone', () => {
  const local = { ...emptyKbGraph(), concepts: [concept('c1', 'A')], edges: [{ id: 'e1', from: 'c1', to: 'missing', type: 'related' }] };
  const remote = { ...emptyKbGraph(), concepts: [concept('c1', 'A'), concept('c2', 'B')], edges: [{ id: 'e2', from: 'c1', to: 'c2', type: 'related' }] };
  const merged = mergeKbGraphs(local, remote);
  assert.deepEqual(merged.edges.map((edge) => edge.id).sort(), ['e2']);
});

test('deleteKbConcept removes the concept and its edges', () => {
  const graph = { ...emptyKbGraph(), concepts: [concept('c1', 'A'), concept('c2', 'B')], edges: [{ id: 'e1', from: 'c1', to: 'c2', type: 'related' }] };
  const next = deleteKbConcept(graph, 'c1');
  assert.deepEqual(next.concepts.map((item) => item.id), ['c2']);
  assert.deepEqual(next.edges, []);
});
