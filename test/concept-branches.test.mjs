import test from 'node:test';
import assert from 'node:assert/strict';
import { conceptMentionsOf, splitConceptBranches } from '../src/client/concept-branches.js';
import { collectConceptBranches } from '../src/client/concept-map-model.js';

test('splits a bounded concept-branch section from the prose', () => {
  const text = '这是正文。\n\n【概念分支】\n- 闭包 — 理解函数保存外部变量\n- 词法作用域 — 决定变量在哪里可见\n\n其它说明';
  const result = splitConceptBranches(text);
  assert.equal(result.body, '这是正文。');
  assert.deepEqual(result.concepts, [
    { name: '闭包', why: '理解函数保存外部变量' },
    { name: '词法作用域', why: '决定变量在哪里可见' },
  ]);
});

test('accepts bold headings and keeps every candidate', () => {
  const lines = ['一', '二', '三', '四', '五', '六'].map((name) => `- ${name} — 原因`);
  const result = splitConceptBranches('正文\n**概念分支**\n' + lines.join('\n'));
  assert.equal(result.body, '正文');
  assert.equal(result.concepts.length, 6);
});

test('leaves answers without a branch section untouched', () => {
  const text = '普通回答，没有概念分支。';
  assert.deepEqual(splitConceptBranches(text), { body: text, concepts: [] });
});

test('falls back to bold mentions and filters boilerplate', () => {
  const concepts = conceptMentionsOf('**闭包**是函数与词法作用域的**组合**。**注意**：这里还有 **CNN**。');
  assert.deepEqual(concepts.map((item) => item.name), ['闭包', '组合', 'CNN']);
});

test('accepts colon-inside-bold and heading forms', () => {
  assert.deepEqual(splitConceptBranches('正文\n**概念分支：**\n- A — a').concepts, [{ name: 'A', why: 'a' }]);
  assert.deepEqual(splitConceptBranches('正文\n### 概念分支\n- B — b').concepts, [{ name: 'B', why: 'b' }]);
});

test('keeps hyphenated concept names intact', () => {
  assert.deepEqual(splitConceptBranches('正文\n【概念分支】\n- chain-of-thought — 推理链\n- U-Net — 分割网络').concepts, [
    { name: 'chain-of-thought', why: '推理链' },
    { name: 'U-Net', why: '分割网络' },
  ]);
});

test('accepts ASCII hyphen separators and bold names', () => {
  assert.deepEqual(splitConceptBranches('正文\n【概念分支】\n- **闭包** - 保存变量').concepts, [
    { name: '闭包', why: '保存变量' },
  ]);
});

test('ignores a heading inside a code fence', () => {
  const text = '正文\n```\n【概念分支】\n- 假概念 — 不应解析\n```\n尾文';
  const result = splitConceptBranches(text);
  assert.equal(result.body, text);
  assert.deepEqual(result.concepts, []);
});

test('does not turn whole bold clauses into paid concept buttons', () => {
  const concepts = conceptMentionsOf('**这是一个完整的句子，不应该成为概念**，但 **CNN** 可以。');
  assert.deepEqual(concepts.map((item) => item.name), ['CNN']);
});

test('rejects question prose and strips markdown from concept labels', () => {
  const result = splitConceptBranches('正文\n【概念分支】\n- **频谱包络（spectral envelope）** — 音色轮廓\n- 它为何能解决你遇到的问题 — 这其实不是概念');
  assert.deepEqual(result.concepts, [{ name: '频谱包络（spectral envelope）', why: '音色轮廓' }]);
});

test('highlighted concept markers in the article are the only branch source', () => {
  const text = '{{2|先说结论}} 这里解释 {{概念|闭包}} 和 {{3|注意}} {{概念|词法作用域}}。\n\n'
    + '【概念分支】\n- 闭包 — 捕获外部变量\n- 词法作用域 — 决定变量可见性\n- 未标记概念 — 不在正文里高亮\n- 完全没出现 — 不应出现';
  assert.deepEqual(collectConceptBranches(text, []), [
    { name: '闭包', why: '捕获外部变量' },
    { name: '词法作用域', why: '决定变量可见性' },
  ]);
  assert.deepEqual(collectConceptBranches(text, ['闭包']), [
    { name: '词法作用域', why: '决定变量可见性' },
  ]);
});

test('legacy answers without concept markers keep explicit branches and mention fallback', () => {
  const text = '普通**闭包**说明。\n【概念分支】\n- 词法作用域 — 决定变量在哪里可见';
  assert.deepEqual(collectConceptBranches(text, []).map((item) => item.name), ['词法作用域', '闭包']);
});

test('splitConceptBranches cleans concept markers inside branch names', () => {
  const text = '正文 {{概念|闭包}}\n【概念分支】\n- {{概念|闭包}} — 保存外部变量';
  assert.deepEqual(splitConceptBranches(text).concepts, [{ name: '闭包', why: '保存外部变量' }]);
});

test('collectConceptBranches respects the configured maximum count', () => {
  const body = ['A', 'B', 'C', 'D', 'E'].map((name) => `{{概念|${name}}}`).join('、');
  const text = `${body}\n【概念分支】\n- A — a\n- B — b\n- C — c\n- D — d\n- E — e`;
  assert.deepEqual(collectConceptBranches(text, [], 6).map((item) => item.name), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(collectConceptBranches(text, [], 3).map((item) => item.name), ['A', 'B', 'C']);
});
