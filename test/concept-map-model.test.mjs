import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectConceptBranches,
  collectThreadConceptBranches,
  conceptsFromAnswer,
  findAnyConceptExplanation,
  findConceptExplanation,
  rootAnswerOf,
  rootConceptNameOf,
} from '../src/client/concept-map-model.js';

function answer(id, parentId, text) {
  return { id, parentId, role: 'answer', text, time: 1 };
}
function question(id, parentId, text) {
  return { id, parentId, role: 'question', text, time: 1 };
}

function branchAnswer(id, parentId, names) {
  return answer(id, parentId, '正文。\n\n【概念分支】\n' + names.map((name) => '- ' + name + ' — 原因').join('\n'));
}

test('root concept follows anchor.term -> first answer branch -> root question', () => {
  const first = branchAnswer('a1', 'q1', ['镜头连续性', '连线几何']);
  const board = {
    anchor: { term: '', text: '', quote: '' },
    entries: [question('q1', null, '如何做概念图？'), first],
  };
  assert.equal(rootConceptNameOf(board), '镜头连续性');
  assert.equal(rootAnswerOf(board).id, 'a1');

  board.anchor.term = '追问板';
  assert.equal(rootConceptNameOf(board), '追问板');

  board.anchor.term = '';
  board.entries = [question('q1', null, '一个没有回答的根问题')];
  assert.equal(rootConceptNameOf(board), '一个没有回答的根问题');
});

test('collectConceptBranches keeps every branch instead of the first five', () => {
  const names = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const answerText = '正文。\n\n【概念分支】\n' + names.map((name) => `- ${name} — 原因`).join('\n');
  const concepts = collectConceptBranches(answerText, ['根概念']);
  assert.equal(concepts.length, 9);
  assert.deepEqual(concepts.map((item) => item.name), names);
});

test('collectConceptBranches dedupes, filters ancestors and falls back to bold mentions', () => {
  const text = '**闭包** 是重点。\n\n【概念分支】\n- 闭包 — 重复\n- 词法作用域 — 可见性\n- 根概念 — 不应出现';
  const concepts = collectConceptBranches(text, ['根概念']);
  assert.deepEqual(concepts.map((item) => item.name), ['闭包', '词法作用域']);
});

test('markers-only extraction ignores legacy bold terms and concept-branch lists', () => {
  const text = '这里有 **粗体词组** 和 **算得快、梯度好传**。\n\n【概念分支】\n- 假概念 — 不应出现';
  assert.deepEqual(collectConceptBranches(text, [], 6, { markersOnly: true }), []);
  assert.deepEqual(collectConceptBranches(text, [], 6).map((item) => item.name), ['假概念', '粗体词组', '算得快、梯度好传']);
  assert.deepEqual(
    collectConceptBranches('正文提到 {{概念|闭包}}，粗体 **假概念** 应被忽略。\n【概念分支】\n- 假概念 — x', [], 6, { markersOnly: true }).map((item) => item.name),
    ['闭包']
  );
});

test('thread extraction includes ordinary follow-ups, skips concept drills and caps the result', () => {
  const board = {
    entries: [
      question('q-root', null, '为什么梯度会消失？'),
      answer('a-root', 'q-root', '这里有 **粗体词组**。\n【概念分支】\n- 假概念 — 旧格式'),
      question('q-follow', 'a-root', '再推导一下'),
      answer('a-follow', 'q-follow', '推导提到 {{概念|甲}} 和 **伪概念**。'),
      question('q-more', 'a-follow', '还有呢？'),
      answer('a-more', 'q-more', '继续提到 {{概念|乙}} 和 {{概念|甲}}。'),
      question('q-concept', 'a-follow', '解释「甲」'),
      answer('a-concept', 'q-concept', '甲的概念解释会提到 {{概念|丙}}。'),
    ],
  };
  assert.deepEqual(
    collectThreadConceptBranches(board, 'a-root', [], 6, { allowLegacyFallback: false }).map((item) => item.name),
    ['甲', '乙']
  );
  assert.deepEqual(
    collectThreadConceptBranches(board, 'a-root', [], 6, { allowLegacyFallback: true }).map((item) => item.name),
    ['假概念', '粗体词组', '甲', '乙']
  );
  assert.deepEqual(collectThreadConceptBranches(board, 'a-root', [], 1, { allowLegacyFallback: false }), [{ name: '甲', why: '' }]);
  assert.deepEqual(collectThreadConceptBranches(board, 'missing', [], 6, { allowLegacyFallback: false }), []);
});

test('findConceptExplanation reuses the explanation under the same parent answer only', () => {
  const entries = [
    question('q1', null, '根问题'),
    answer('a1', 'q1', '根回答'),
    question('q2', 'a1', '解释「闭包」'),
    answer('a2', 'q2', '闭包解释'),
    question('q3', 'other', '解释「闭包」'),
    answer('a3', 'q3', '别的父回答'),
  ];
  const board = { entries };
  const found = findConceptExplanation(board, '闭包', 'a1');
  assert.equal(found.question.id, 'q2');
  assert.equal(found.answer.id, 'a2');
  assert.equal(findConceptExplanation(board, '闭包', 'missing'), null);
  assert.equal(findConceptExplanation(board, '词法作用域', 'a1'), null);
});

test('findAnyConceptExplanation reuses an existing concept explanation across parent paths', () => {
  const entries = [
    question('q1', null, '根问题'),
    answer('a1', 'q1', '根回答'),
    question('q2', 'a1', '解释「闭包」'),
    answer('a2', 'q2', '闭包解释'),
    question('q3', 'other', '解释「闭包」'),
    answer('a3', 'q3', ''),
    question('q4', 'a2', '解释「词法作用域」'),
    answer('a4', 'q4', '词法作用域解释'),
  ];
  const board = { entries };
  assert.equal(findConceptExplanation(board, '闭包', 'missing'), null);
  assert.equal(findAnyConceptExplanation(board, '闭包').answer.id, 'a2');
  assert.equal(findAnyConceptExplanation(board, ' 闭包 ').answer.id, 'a2');
  assert.equal(findAnyConceptExplanation(board, '不存在的概念'), null);
});

test('conceptsFromAnswer creates idle children with the parent answer id', () => {
  const board = {
    entries: [
      question('q1', null, '根问题'),
      branchAnswer('a1', 'q1', ['闭包', '词法作用域']),
    ],
  };
  const answerEntry = board.entries[1];
  const concepts = conceptsFromAnswer(board, answerEntry, []);
  assert.deepEqual(concepts.map((item) => item.name), ['闭包', '词法作用域']);
  assert.ok(concepts.every((item) => item.answerId === null && item.parentAnswerId === 'a1' && item.status === 'idle'));
});
