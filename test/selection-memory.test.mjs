import test from 'node:test';
import assert from 'node:assert/strict';
import { pickConceptMemory, pickReusableMemory, rankMemoryCandidates, termMatchScore } from '../src/client/selection-memory-score.js';
import { mergeMemoryRecords } from '../src/shared/memory-core.js';

test('matches Chinese prefix and containment, not generic terms', () => {
  assert.ok(termMatchScore('闭包函数', '闭包') >= 0.8);
  assert.ok(termMatchScore('词法作用域', '作用域') >= 0.8);
  assert.equal(termMatchScore('一句话', '闭包'), 0);
  assert.equal(termMatchScore('闭包', '闭包'), 1);
});

test('tolerates Latin affix and one typo', () => {
  assert.ok(termMatchScore('convolutional', 'convolution') >= 0.8);
  assert.ok(termMatchScore('closure', 'closur') >= 0.8);
  assert.ok(termMatchScore('CNN', 'RNN') < 0.5);
});

test('uses source and surrounding context to disambiguate the same term', () => {
  const records = [
    {
      quote: '乌合之众里说的群体特征',
      term: '特征',
      question: '这里的特征指什么？',
      answer: '社会心理学里的群体特征。',
      sessionId: 's1',
      boardId: 'b1',
      answerId: 'a1',
      at: Date.now(),
      source: { kind: 'document', address: 'book-a', page: 12 },
    },
    {
      quote: '机器学习模型的特征工程',
      term: '特征',
      question: '这里的特征指什么？',
      answer: '机器学习里的输入变量。',
      sessionId: 's1',
      boardId: 'b2',
      answerId: 'a2',
      at: Date.now(),
      source: { kind: 'document', address: 'book-b', page: 3 },
    },
  ];
  const result = rankMemoryCandidates(records, '特征', '特征', {
    contextText: '机器学习模型的特征工程',
    source: { kind: 'document', address: 'book-b', page: 3 },
    sessionId: 's1',
  })[0];
  assert.ok(result);
  assert.equal(result.boardId, 'b2');
  assert.ok(result.contextScore > 0.4);
});

test('does not match a different term only because the context matches', () => {
  const result = rankMemoryCandidates([{
    quote: '闭包会捕获词法作用域',
    term: '闭包',
    question: '闭包是什么？',
    answer: '闭包是函数和其词法环境的组合。',
    sessionId: 's1',
    boardId: 'b1',
    answerId: 'a1',
    at: Date.now(),
  }], '完全不同的词', '完全不同的词', {
    contextText: '闭包会捕获词法作用域',
    sessionId: 's1',
  });
  assert.equal(result.length, 0);
});

test('cross-Session concept reuse matches the exact name and prefers the newest explanation', () => {
  const records = [
    {
      kind: 'concept',
      term: '闭包',
      quote: '',
      question: '解释「闭包」',
      answer: '旧解释',
      sessionId: 'session-a',
      boardId: 'b1',
      answerId: 'a1',
      at: 10,
    },
    {
      kind: 'concept',
      term: '闭包',
      quote: '',
      question: '解释「闭包」',
      answer: '新解释',
      sessionId: 'session-b',
      boardId: 'b2',
      answerId: 'a2',
      at: 20,
    },
    {
      kind: 'qa',
      term: '闭包',
      quote: '闭包会捕获词法作用域',
      question: '闭包是什么？',
      answer: '普通问答，不是概念解释',
      sessionId: 'session-c',
      boardId: 'b3',
      answerId: 'a3',
      at: 30,
    },
  ];
  const picked = pickConceptMemory(records, '闭包');
  assert.equal(picked.answer, '新解释');
  assert.equal(picked.sessionId, 'session-b');
  assert.equal(pickConceptMemory(records, '作用域'), null);
  assert.equal(pickConceptMemory(records, ''), null);
});

test('same-name concept explanations are disambiguated by source and surrounding context', () => {
  const records = [
    {
      kind: 'concept',
      term: '特征',
      quote: '',
      question: '解释「特征」',
      answer: '机器学习里的输入变量。',
      context: '机器学习模型的特征工程',
      source: { kind: 'document', address: 'ml-book', page: 3 },
      sessionId: 'session-ml',
      boardId: 'b-ml',
      answerId: 'a-ml',
      at: 10,
    },
    {
      kind: 'concept',
      term: '特征',
      quote: '',
      question: '解释「特征」',
      answer: '社会心理学里的群体特征。',
      context: '乌合之众里说的群体特征',
      source: { kind: 'document', address: 'psych-book', page: 12 },
      sessionId: 'session-psych',
      boardId: 'b-psych',
      answerId: 'a-psych',
      at: 20,
    },
  ];
  const ml = pickConceptMemory(records, '特征', {
    contextText: '机器学习模型的特征工程',
    source: { kind: 'document', address: 'ml-book', page: 3 },
    sessionId: 'session-ml',
  });
  assert.equal(ml.answer, '机器学习里的输入变量。');
  const psych = pickConceptMemory(records, '特征', {
    contextText: '乌合之众里说的群体特征',
    source: { kind: 'document', address: 'psych-book', page: 12 },
    sessionId: 'session-psych',
  });
  assert.equal(psych.answer, '社会心理学里的群体特征。');
  const noContext = pickConceptMemory(records, '特征');
  assert.equal(noContext.answer, '社会心理学里的群体特征。');
});

test('automatic Q&A reuse requires both the term and the question to match', () => {
  const records = [
    {
      kind: 'qa',
      term: '闭包',
      quote: '闭包会捕获词法作用域',
      question: '闭包是什么？',
      answer: '闭包是函数和其词法环境的组合。',
      sessionId: 'session-a',
      boardId: 'b1',
      answerId: 'a1',
      at: Date.now(),
    },
  ];
  const same = pickReusableMemory(records, {
    question: '闭包是什么?',
    selection: '闭包会捕获词法作用域',
    term: '闭包',
    options: { sessionId: 'session-b' },
  });
  assert.equal(same.answer, '闭包是函数和其词法环境的组合。');
  const followUp = pickReusableMemory(records, {
    question: '举一个闭包的例子',
    selection: '闭包会捕获词法作用域',
    term: '闭包',
    options: { sessionId: 'session-b' },
  });
  assert.equal(followUp, null);
  const otherTerm = pickReusableMemory(records, {
    question: '闭包是什么？',
    selection: '闭包会捕获词法作用域',
    term: '作用域',
    options: { sessionId: 'session-b' },
  });
  assert.equal(otherTerm, null);
});

test('Host resource merge unions windows and keeps the newer answer for the same key', () => {
  const older = {
    kind: 'qa',
    term: '闭包',
    quote: '闭包会捕获词法作用域',
    question: '闭包是什么？',
    answer: '旧答案',
    sessionId: 'session-a',
    boardId: 'b1',
    answerId: 'a1',
    at: 100,
  };
  const newer = { ...older, answer: '新答案', sessionId: 'session-b', boardId: 'b2', answerId: 'a2', at: 200 };
  const other = {
    kind: 'concept',
    term: '词法作用域',
    quote: '',
    question: '解释「词法作用域」',
    answer: '作用域是名字绑定的可见范围。',
    sessionId: 'session-c',
    boardId: 'b3',
    answerId: 'a3',
    at: 150,
  };
  const merged = mergeMemoryRecords([older], [other, newer], 80);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((item) => item.term === '闭包').answer, '新答案');
  assert.equal(merged.find((item) => item.term === '闭包').sessionId, 'session-b');
  assert.ok(merged.find((item) => item.term === '词法作用域'));
});
