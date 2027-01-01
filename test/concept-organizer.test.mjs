import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyConceptOrganization,
  buildConceptOrganizerPrompt,
  conceptTreeSignature,
  parseConceptOrganization,
} from '../src/client/concept-organizer.js';
import { buildConceptTree, findConceptNodeByName, layoutConceptTree } from '../src/client/concept-global-tree.js';

function board() {
  return {
    id: 'board-organizer',
    entries: [
      { id: 'q-root', parentId: null, role: 'question', text: '根概念', quote: '', time: 1 },
      { id: 'a-root', parentId: 'q-root', role: 'answer', quote: '', time: 2, text: '根回答提到 {{概念|A}} 和 {{概念|B}}。' },
      { id: 'q-a', parentId: 'a-root', role: 'question', text: '解释「A」', quote: '', time: 3 },
      { id: 'a-a', parentId: 'q-a', role: 'answer', quote: '', time: 4, text: 'A 的解释提到 {{概念|C}}。' },
      { id: 'q-b', parentId: 'a-root', role: 'question', text: '解释「B」', quote: '', time: 5 },
      { id: 'a-b', parentId: 'q-b', role: 'answer', quote: '', time: 6, text: 'B 的解释也提到 {{概念|C}}。' },
      { id: 'q-c', parentId: 'a-a', role: 'question', text: '解释「C」', quote: '', time: 7 },
      { id: 'a-c', parentId: 'q-c', role: 'answer', quote: '', time: 8, text: 'C 的完整解释。' },
    ],
  };
}

test('organizer prompt lists existing concepts and only their mention sources', () => {
  const tree = buildConceptTree(board(), '根概念', 6, 'a-root', 'concept');
  const prompt = buildConceptOrganizerPrompt(tree);
  assert.match(prompt, /只输出严格 JSON/);
  assert.match(prompt, /"name":"A"/);
  assert.match(prompt, /"parents":\["根概念"\]/);
  const line = prompt.split('\n').find((item) => item.includes('"name":"C"'));
  assert.ok(line);
  assert.match(line, /"parents":\["A","B"\]/);
  assert.doesNotMatch(prompt, /"name":"根概念"/);
});

test('organizer JSON parser accepts fenced output and rejects unusable output', () => {
  const parsed = parseConceptOrganization('```json\n{"concepts":[{"name":"A","parent":"根概念","order":2},{"name":"B","parent":"根概念","order":1},{"name":"C","parent":"B","order":1}]}\n```');
  assert.equal(parsed.error, '');
  assert.deepEqual(parsed.concepts.map((item) => [item.name, item.parent, item.order]), [
    ['A', '根概念', 2],
    ['B', '根概念', 1],
    ['C', 'B', 1],
  ]);
  assert.equal(parseConceptOrganization('not json').error, 'invalid-json');
  assert.equal(parseConceptOrganization('{"concepts":[]}').error, 'empty-concepts');
});

test('organizer re-parents a concept and keeps the other mention as a reference leaf', () => {
  const tree = buildConceptTree(board(), '根概念', 6, 'a-root', 'concept');
  const result = applyConceptOrganization(tree, [
    { name: 'A', parent: '根概念', order: 2 },
    { name: 'B', parent: '根概念', order: 1 },
    { name: 'C', parent: 'B', order: 1 },
  ]);
  assert.equal(result.accepted, 3);
  assert.equal(result.ignored, 0);
  assert.equal(result.changed, 1);
  const a = findConceptNodeByName(result.tree, 'A');
  const b = findConceptNodeByName(result.tree, 'B');
  const c = findConceptNodeByName(result.tree, 'C');
  assert.deepEqual(result.tree.children.map((node) => node.name), ['B', 'A']);
  assert.deepEqual(b.children.map((node) => node.name), ['C']);
  assert.equal(c.parentId, b.id);
  assert.deepEqual(a.references.map((item) => ({ refId: item.refId, loop: item.loop })), [{ refId: c.id, loop: false }]);
  assert.deepEqual(c.incoming.map((item) => ({ from: item.fromName, kind: item.kind })), [
    { from: 'A', kind: 'shared' },
    { from: 'B', kind: 'primary' },
  ]);
  assert.equal(result.tree.edges.filter((edge) => edge.kind === 'primary').length, 3);
  assert.equal(result.tree.edges.filter((edge) => edge.kind === 'shared').length, 1);
  assert.deepEqual(result.tree.children.map((node) => node.name), ['B', 'A']);
  const layout = layoutConceptTree(result.tree);
  assert.equal(layout.nodes.filter((node) => node.kind === 'reference').length, 1);
});

test('organizer allows promoting a concept to root while retaining its sources', () => {
  const tree = buildConceptTree(board(), '根概念', 6, 'a-root', 'concept');
  const result = applyConceptOrganization(tree, [
    { name: 'A', parent: '根概念', order: 1 },
    { name: 'B', parent: '根概念', order: 2 },
    { name: 'C', parent: '根概念', order: 1 },
  ]);
  assert.equal(result.accepted, 3);
  assert.equal(result.ignored, 0);
  assert.equal(findConceptNodeByName(result.tree, 'C').parentId, 'root');
  assert.ok(result.tree.edges.some(e => e.from === 'root' && e.to === findConceptNodeByName(result.tree, 'C').id));
});

test('tree signature changes when the canonical concept set or explanation changes', () => {
  const tree = buildConceptTree(board(), '根概念', 6, 'a-root', 'concept');
  const signature = conceptTreeSignature(tree);
  assert.match(signature, /根概念/);
  const changed = JSON.parse(JSON.stringify(tree));
  findConceptNodeByName(changed, 'C').meaning += '补充说明';
  assert.notEqual(conceptTreeSignature(changed), signature);
});
