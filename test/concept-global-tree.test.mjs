import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConceptTree,
  findConceptNode,
  findConceptNodeByName,
  findConceptPath,
  layoutConceptTree,
} from '../src/client/concept-global-tree.js';

function fixture() {
  const now = 1000;
  return {
    id: 'board',
    anchor: { kind: 'quote', quote: '来源', text: '', source: null },
    entries: [
      { id: 'q-root', parentId: null, role: 'question', text: '根问题', quote: '', time: now },
      {
        id: 'a-root', parentId: 'q-root', role: 'answer', quote: '', time: now + 1,
        text: '**根概念** 是整张图的起点。\n\n【概念分支】\n\n- 概念B — 第一个分支\n- 概念C — 第二个分支\n- 概念B — 重复项',
      },
      { id: 'q-b', parentId: 'a-root', role: 'question', text: '解释「概念B」', quote: '', time: now + 2 },
      {
        id: 'a-b', parentId: 'q-b', role: 'answer', quote: '', time: now + 3,
        text: '**概念B** 的完整含义。\n\n【概念分支】\n\n- 子概念1 — 更深一层\n- 子概念2 — 另一分支\n- 根概念 — 自环应被忽略',
      },
      { id: 'q-c', parentId: 'a-b', role: 'question', text: '解释「子概念1」', quote: '', time: now + 4 },
      {
        id: 'a-c', parentId: 'q-c', role: 'answer', quote: '', time: now + 5,
        text: '**子概念1** 的第三层含义。\n\n【概念分支】\n\n- 深层概念 — 已解释的更深层概念\n- 未展开深层 — 没有解释',
      },
      { id: 'q-deep', parentId: 'a-c', role: 'question', text: '解释「深层概念」', quote: '', time: now + 5.5 },
      {
        id: 'a-deep', parentId: 'q-deep', role: 'answer', quote: '', time: now + 5.6,
        text: '**深层概念** 的含义。\n\n【概念分支】\n\n- 更深但未展开 — 仍然是未展开节点',
      },
      { id: 'q-d', parentId: 'a-b', role: 'question', text: '解释「概念B」', quote: '', time: now + 6 },
      {
        id: 'a-d', parentId: 'q-d', role: 'answer', quote: '', time: now + 7,
        text: '**概念B** 的更新含义。\n\n【概念分支】\n\n- 新子概念 — 来自最新解释\n- 未展开子概念 — 还没有解释',
      },
      { id: 'q-new', parentId: 'a-d', role: 'question', text: '解释「新子概念」', quote: '', time: now + 8 },
      {
        id: 'a-new', parentId: 'q-new', role: 'answer', quote: '', time: now + 9,
        text: '**新子概念** 的含义。\n\n【概念分支】\n\n- 深层概念 — 已解释\n- 未展开深层 — 没有解释',
      },
    ],
  };
}

test('global concept tree reuses explanations, dedupes names and avoids cycles', () => {
  const tree = buildConceptTree(fixture(), '根概念');
  assert.equal(tree.name, '根概念');
  assert.match(tree.meaning, /整张图的起点/);
  // 概念C was never expanded, so it stays out of the global view.
  assert.deepEqual(tree.children.map((child) => child.name), ['概念B']);

  const b = findConceptNodeByName(tree, '概念B');
  assert.ok(b);
  assert.equal(b.parentAnswerId, 'a-root');
  // The latest explanation for 概念B wins in the global view.
  assert.match(b.meaning, /更新含义/);
  assert.deepEqual(b.children.map((child) => child.name), ['新子概念']);
  // The older 子概念1 explanation is not attached to the newest 概念B answer.
  assert.equal(findConceptNodeByName(tree, '概念B').children.some((child) => child.name === '子概念1'), false);
  const deep = findConceptNodeByName(tree, '深层概念');
  assert.ok(deep);
  assert.match(deep.meaning, /深层概念/);
  assert.deepEqual(deep.children, []);
});

test('older explanation branches still work when the latest one has none', () => {
  const board = fixture();
  // Strip the newest explanation's branch content; the global lookup falls back
  // to the latest *answered* explanation and its tree.
  board.entries = board.entries.filter((entry) => entry.id !== 'a-d' && entry.id !== 'q-d');
  const tree = buildConceptTree(board, '根概念');
  const b = findConceptNodeByName(tree, '概念B');
  assert.match(b.meaning, /完整含义/);
  assert.deepEqual(b.children.map((child) => child.name), ['子概念1']);
  const deep = findConceptNodeByName(tree, '子概念1');
  assert.ok(deep);
  assert.equal(deep.meaning.includes('第三层含义'), true);
  assert.deepEqual(deep.children.map((child) => child.name), ['深层概念']);
  assert.equal(findConceptNode(tree, deep.id).children[0].children.length, 0);
  // 根概念 was excluded by the ancestor list even though it appears in the answer.
  assert.equal(findConceptNodeByName(tree, '根概念').children.length, 1);
});

test('global concept tree hides unexpanded root branches entirely', () => {
  const board = fixture();
  board.entries = board.entries.filter((entry) => entry.id === 'q-root' || entry.id === 'a-root');
  const tree = buildConceptTree(board, '根概念');
  assert.deepEqual(tree.children, []);
  const layout = layoutConceptTree(tree);
  assert.equal(layout.nodes.length, 1);
  assert.equal(layout.edges.length, 0);
});

test('tidy tree layout places parents left of children and keeps subtree heights stable', () => {
  const board = fixture();
  board.entries.push(
    { id: 'q-c2', parentId: 'a-root', role: 'question', text: '解释「概念C」', quote: '', time: 100 },
    { id: 'a-c2', parentId: 'q-c2', role: 'answer', quote: '', time: 101, text: '**概念C** 的含义。' },
  );
  const tree = buildConceptTree(board, '根概念');
  const layout = layoutConceptTree(tree, { nodeWidth: 196, nodeHeight: 56, columnGap: 68, rowGap: 16, padding: 28 });
  assert.equal(layout.nodes.length, 5); // root, 概念B, 新子概念, 深层概念, 概念C
  assert.equal(layout.edges.length, layout.nodes.length - 1);
  const node = (name) => layout.nodes.find((item) => item.name === name);
  const root = layout.nodes.find((item) => item.id === 'root');
  const b = node('概念B');
  const c = node('概念C');
  const leaf = node('新子概念');
  assert.ok(root && b && c && leaf);
  assert.ok(b.x > root.x && leaf.x > b.x, 'depth increases left to right');
  assert.ok(c.x === b.x, 'siblings share a column');
  assert.ok(c.y > b.y, 'siblings do not overlap vertically');
  assert.ok(leaf.y > b.y - 1 && leaf.y < c.y, 'only-child leaf centers under its parent');
  for (const node of layout.nodes) {
    assert.ok(node.x >= 0 && node.y >= 0);
    assert.ok(node.x + node.width <= layout.width);
    assert.ok(node.y + node.height <= layout.height);
  }
  assert.deepEqual(layout, layoutConceptTree(tree, { nodeWidth: 196, nodeHeight: 56, columnGap: 68, rowGap: 16, padding: 28 }));
});

function sharedConceptBoard() {
  return {
    id: 'board-shared',
    entries: [
      { id: 'q-root', parentId: null, role: 'question', text: '主题问题', quote: '', time: 1 },
      {
        id: 'a-root', parentId: 'q-root', role: 'answer', quote: '', time: 2,
        text: '主题回答，提到 {{概念|A}} 和 {{概念|B}}。\n\n【概念分支】\n- A — 路线A\n- B — 路线B',
      },
      { id: 'q-a', parentId: 'a-root', role: 'question', text: '解释「A」', quote: '', time: 3 },
      { id: 'a-a', parentId: 'q-a', role: 'answer', quote: '', time: 4, text: 'A 的解释，提到 {{概念|C}}。\n【概念分支】\n- C — 共享概念' },
      { id: 'q-b', parentId: 'a-root', role: 'question', text: '解释「B」', quote: '', time: 5 },
      { id: 'a-b', parentId: 'q-b', role: 'answer', quote: '', time: 6, text: 'B 的解释，也提到 {{概念|C}}。\n【概念分支】\n- C — 另一条路径' },
      { id: 'q-c', parentId: 'a-a', role: 'question', text: '解释「C」', quote: '', time: 7 },
      { id: 'a-c', parentId: 'q-c', role: 'answer', quote: '', time: 8, text: 'C 的完整解释。' },
    ],
  };
}

test('shared concepts stay one node and become reference leaves', () => {
  const tree = buildConceptTree(sharedConceptBoard(), '主题问题', 6, 'a-root', 'question');
  assert.deepEqual(tree.children.map((child) => child.name), ['A', 'B']);
  const a = findConceptNodeByName(tree, 'A');
  const b = findConceptNodeByName(tree, 'B');
  const c = findConceptNodeByName(tree, 'C');
  assert.ok(a && b && c);
  assert.equal(tree.children[0], a);
  assert.deepEqual(a.children.map((child) => child.name), ['C']);
  assert.deepEqual(b.children, []);
  assert.equal(b.references.length, 1);
  assert.equal(b.references[0].refId, c.id);
  assert.equal(b.references[0].loop, false);
  assert.deepEqual(c.incoming.map((edge) => ({ from: edge.fromName, kind: edge.kind })), [
    { from: 'A', kind: 'primary' },
    { from: 'B', kind: 'shared' },
  ]);
  const edges = tree.edges;
  assert.equal(edges.filter((edge) => edge.kind === 'shared').length, 1);
  assert.equal(edges.filter((edge) => edge.kind === 'primary').length, 3);
  const layout = layoutConceptTree(tree);
  assert.equal(layout.nodes.length, 5);
  assert.equal(layout.edges.filter((edge) => edge.kind === 'reference').length, 1);
  assert.equal(layout.edges.length, 4);
  assert.equal(layout.nodes.find((node) => node.name === 'B').childCount, 0);
  assert.equal(layout.nodes.find((node) => node.name === 'C' && node.kind === 'concept').referenceCount, 1);
  const reference = layout.nodes.find((node) => node.kind === 'reference');
  assert.equal(reference.refId, c.id);
  assert.equal(reference.loop, false);
  const collapsed = layoutConceptTree(tree, { includeReferences: false });
  assert.equal(collapsed.nodes.length, 4);
  assert.equal(collapsed.edges.length, 3);
  assert.equal(collapsed.nodes.some((node) => node.kind === 'reference'), false);
});

test('a repeated ancestor becomes a loop reference leaf without a cycle edge', () => {
  const board = {
    id: 'board-loop',
    entries: [
      { id: 'q-root', parentId: null, role: 'question', text: '根概念', quote: '', time: 1 },
      { id: 'a-root', parentId: 'q-root', role: 'answer', quote: '', time: 2, text: '根回答提到 {{概念|A}}。' },
      { id: 'q-a', parentId: 'a-root', role: 'question', text: '解释「A」', quote: '', time: 3 },
      { id: 'a-a', parentId: 'q-a', role: 'answer', quote: '', time: 4, text: 'A 解释提到 {{概念|B}}。' },
      { id: 'q-b', parentId: 'a-a', role: 'question', text: '解释「B」', quote: '', time: 5 },
      { id: 'a-b', parentId: 'q-b', role: 'answer', quote: '', time: 6, text: 'B 解释回指 {{概念|A}}，并提到 {{概念|C}}。' },
      { id: 'q-c', parentId: 'a-b', role: 'question', text: '解释「C」', quote: '', time: 7 },
      { id: 'a-c', parentId: 'q-c', role: 'answer', quote: '', time: 8, text: 'C 的完整解释。' },
    ],
  };
  const tree = buildConceptTree(board, '根概念', 6, 'a-root', 'concept');
  const a = findConceptNodeByName(tree, 'A');
  const b = findConceptNodeByName(tree, 'B');
  assert.ok(a && b);
  assert.deepEqual(b.references.map((reference) => ({ refId: reference.refId, loop: reference.loop })), [
    { refId: a.id, loop: true },
  ]);
  assert.equal(a.referenceCount, 1);
  const layout = layoutConceptTree(tree);
  const loop = layout.nodes.find((node) => node.kind === 'reference');
  assert.ok(loop);
  assert.equal(loop.loop, true);
  assert.equal(loop.refId, a.id);
  assert.equal(layout.edges.some((edge) => edge.kind === 'shared'), false);
  const loopEdge = layout.edges.find((edge) => edge.kind === 'reference');
  assert.equal(loopEdge.loop, true);
  assert.equal(loopEdge.refId, a.id);
});

test('question-root answers use only concept markers and include ordinary follow-up answers', () => {
  const board = {
    id: 'board-question',
    entries: [
      { id: 'q-root', parentId: null, role: 'question', text: '为什么梯度会消失？', quote: '', time: 1 },
      {
        id: 'a-root', parentId: 'q-root', role: 'answer', quote: '', time: 2,
        text: '这里会出现 **算得快、梯度好传** 这类非概念粗体，但没有概念标记。',
      },
      { id: 'q-follow', parentId: 'a-root', role: 'question', text: '再推导一下', quote: '', time: 3 },
      { id: 'a-follow', parentId: 'q-follow', role: 'answer', quote: '', time: 4, text: '推导中出现 {{概念|梯度}} 和 {{概念|雅可比矩阵}}。' },
      { id: 'q-grad', parentId: 'a-follow', role: 'question', text: '解释「梯度」', quote: '', time: 5 },
      { id: 'a-grad', parentId: 'q-grad', role: 'answer', quote: '', time: 6, text: '梯度是多元函数的方向导数向量。' },
      { id: 'q-jac', parentId: 'a-follow', role: 'question', text: '解释「雅可比矩阵」', quote: '', time: 7 },
      { id: 'a-jac', parentId: 'q-jac', role: 'answer', quote: '', time: 8, text: '雅可比矩阵是偏导数矩阵。' },
    ],
  };
  const tree = buildConceptTree(board, '为什么梯度会消失？', 6, 'a-root', 'question');
  assert.equal(tree.kind, 'question');
  assert.deepEqual(tree.children.map((child) => child.name), ['梯度', '雅可比矩阵']);
  const legacyOnly = {
    id: 'board-legacy-question',
    entries: [
      { id: 'q-root', parentId: null, role: 'question', text: '解释一段话', quote: '', time: 1 },
      { id: 'a-root', parentId: 'q-root', role: 'answer', quote: '', time: 2, text: '这里有 **粗体词组**。\n【概念分支】\n- 假概念 — 不应进入问题根' },
    ],
  };
  const empty = buildConceptTree(legacyOnly, '解释一段话', 6, 'a-root', 'question');
  assert.deepEqual(empty.children, []);
});

test('findConceptPath returns the canonical root-to-node chain for entering a node', () => {
  const tree = buildConceptTree(fixture(), '根概念');
  const deep = findConceptNodeByName(tree, '深层概念');
  assert.ok(deep);
  const path = findConceptPath(tree, deep.id);
  assert.deepEqual(path.map((node) => node.name), ['根概念', '概念B', '新子概念', '深层概念']);
  assert.deepEqual(findConceptPath(tree, 'root').map((node) => node.name), ['根概念']);
  assert.equal(findConceptPath(tree, 'missing-node'), null);
  assert.equal(findConceptPath(tree, ''), null);
});
