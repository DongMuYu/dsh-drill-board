import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONCEPT_FONT_DEFAULT,
  CONCEPT_FONT_MAX,
  CONCEPT_FONT_MIN,
  CONCEPT_MAX_COUNT_DEFAULT,
  CONCEPT_MIN_COUNT_DEFAULT,
  CONCEPT_STYLE_RULES,
  ANSWER_CONCEPT_MARKUP_RULES,
  EXAMPLE_ANSWER_REQUEST,
  FOLLOWUP_ANSWER_REQUEST,
  DEFAULT_CONCEPT_METHOD,
  DEFAULT_CONCEPT_PROMPT,
  conceptRequestFor,
  normalizeConceptCounts,
  normalizeConceptFontSize,
  renderConceptPrompt,
  splitTopic,
} from '../src/client/concept-generation.js';

test('concept prompt defaults and templates fill the concept name', () => {
  assert.match(DEFAULT_CONCEPT_PROMPT, /\{name\}/);
  assert.match(DEFAULT_CONCEPT_PROMPT, /尽可能简短/);
  assert.match(DEFAULT_CONCEPT_PROMPT, /\{\{概念\|/);
  assert.match(DEFAULT_CONCEPT_PROMPT, /\{minConcepts\}/);
  assert.match(DEFAULT_CONCEPT_PROMPT, /\{maxConcepts\}/);
  assert.match(DEFAULT_CONCEPT_METHOD, /\{\{1\|/);
  assert.match(DEFAULT_CONCEPT_METHOD, /\{\{概念\|/);
  assert.match(DEFAULT_CONCEPT_METHOD, /首次出现/);
  assert.match(CONCEPT_STYLE_RULES, /不输出思考过程/);
  assert.match(renderConceptPrompt('', '回归测试'), /回归测试/);
  assert.doesNotMatch(renderConceptPrompt('', '回归测试'), /\{name\}/);
  const custom = renderConceptPrompt('请用相反视角解释「{{name}}」，再说明 {concept} 的限制。', '回归测试');
  assert.equal(custom, '请用相反视角解释「回归测试」，再说明 回归测试 的限制。');
});

test('a prompt without a placeholder still names the concept instead of drifting', () => {
  const prompt = renderConceptPrompt('解释这个概念，先定义再给例子。', '金丝雀发布');
  assert.match(prompt, /需要解释的概念：金丝雀发布$/);
});

test('concept generation method is configurable while defaults remain available', () => {
  const fallback = '默认回答方法';
  assert.equal(conceptRequestFor('回归测试', {}, fallback).method, fallback);
  const custom = conceptRequestFor('回归测试', {
    conceptPrompt: '只解释「{name}」。',
    conceptMethod: '先用一句话定义，再给一个最小例子。',
  }, fallback);
  assert.equal(custom.prompt, '只解释「回归测试」。');
  assert.equal(custom.method, '先用一句话定义，再给一个最小例子。');
});

test('concept count placeholders use configurable min/max bounds', () => {
  assert.equal(CONCEPT_MIN_COUNT_DEFAULT, 0);
  assert.equal(CONCEPT_MAX_COUNT_DEFAULT, 6);
  const defaults = conceptRequestFor('回归测试', {}, DEFAULT_CONCEPT_METHOD);
  assert.match(defaults.prompt, /0 到 6 个之间/);
  assert.equal(defaults.minConcepts, 0);
  const custom = conceptRequestFor('回归测试', { focusMin: 4, focusMax: 8 }, '从 {minConcepts} 到 {maxConcepts}');
  assert.equal(custom.minConcepts, 4);
  assert.equal(custom.maxConcepts, 8);
  assert.equal(custom.method, '从 4 到 8');
  assert.deepEqual(normalizeConceptCounts(7, 5), { min: 7, max: 7 });
  assert.deepEqual(normalizeConceptCounts(0, 99), { min: 0, max: 12 });
});

test('concept font size is clamped and defaults to the enlarged size', () => {
  assert.equal(CONCEPT_FONT_DEFAULT, 18);
  assert.equal(normalizeConceptFontSize(undefined), 18);
  assert.equal(normalizeConceptFontSize('20'), 20);
  assert.equal(normalizeConceptFontSize(3), CONCEPT_FONT_MIN);
  assert.equal(normalizeConceptFontSize(100), CONCEPT_FONT_MAX);
  assert.equal(normalizeConceptFontSize(17.6), 18);
});

test('topic metadata is separate from explanation text', () => {
  assert.deepEqual(splitTopic('定义。\n【主题】稳态误差与终值定理'), { text: '定义。', title: '稳态误差与终值定理' });
  assert.deepEqual(splitTopic('正常解释'), { text: '正常解释', title: '' });
});

test('ordinary answer prompts hand concepts to markup rules without the legacy section', () => {
  assert.match(ANSWER_CONCEPT_MARKUP_RULES, /\{\{1\|/);
  assert.match(ANSWER_CONCEPT_MARKUP_RULES, /\{\{概念\|/);
  assert.match(ANSWER_CONCEPT_MARKUP_RULES, /没有就省略/);
  assert.match(ANSWER_CONCEPT_MARKUP_RULES, /不要为了凑数/);
  assert.match(FOLLOWUP_ANSWER_REQUEST, /正文标记规则/);
  assert.doesNotMatch(FOLLOWUP_ANSWER_REQUEST, /【概念分支】/);
  assert.doesNotMatch(FOLLOWUP_ANSWER_REQUEST, /关键词可用 \*\*加粗\*\*/);
  assert.match(EXAMPLE_ANSWER_REQUEST, /正文标记规则/);
  assert.doesNotMatch(EXAMPLE_ANSWER_REQUEST, /\*\*加粗\*\*/);
});
