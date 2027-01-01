import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractConceptMarkers,
  parseHighlightMarkerAt,
  stripHighlightMarkers,
} from '../src/client/concept-markup.js';

test('parses three attention levels plus the concept marker', () => {
  assert.deepEqual(parseHighlightMarkerAt('{{1|核心区别}}', 0), {
    isConcept: false, level: 'strong', text: '核心区别', length: '{{1|核心区别}}'.length,
  });
  assert.equal(parseHighlightMarkerAt('{{2|机制}}', 0).level, 'medium');
  assert.equal(parseHighlightMarkerAt('{{3|提醒}}', 0).level, 'light');
  const concept = parseHighlightMarkerAt('x {{概念|回归测试}}', 2);
  assert.equal(concept.isConcept, true);
  assert.equal(concept.level, 'concept');
  assert.equal(concept.text, '回归测试');
  assert.equal(parseHighlightMarkerAt('普通文字', 0), null);
});

test('extracts concept markers in article order, deduped and outside code', () => {
  const text = '先出现 {{概念|闭包}}，再出现 {{2|重点}} 和 {{概念|词法作用域}}，又提到 {{概念|闭包}}。'
    + '\n`{{概念|代码里的假概念}}`\n```\n{{概念|围栏里的假概念}}\n```';
  assert.deepEqual(extractConceptMarkers(text), ['闭包', '词法作用域']);
  assert.deepEqual(extractConceptMarkers('只有 {{1|高亮}}，没有概念标记'), []);
});

test('strips markers for plain text, previews and title memory', () => {
  assert.equal(
    stripHighlightMarkers('{{1|先看}} {{概念|回归测试}}，再看 {{3|这里}}。'),
    '先看 回归测试，再看 这里。'
  );
});

test('handles nested concept markers and LaTeX braces inside a highlight', () => {
  const sentence = '{{1|链式法则：\\frac{dy}{dx}=\\frac{dy}{du}\\cdot\\frac{du}{dx}}}';
  const outer = parseHighlightMarkerAt(sentence, 0);
  assert.equal(outer.isConcept, false);
  assert.equal(outer.level, 'strong');
  assert.match(outer.text, /\\frac\{dy\}\{dx\}/);
  assert.equal(outer.length, sentence.length);

  const nested = '{{2|推广到多层 {{概念|复合函数}} 时，改用 {{概念|偏导数}}。}}';
  const nestedOuter = parseHighlightMarkerAt(nested, 0);
  assert.equal(nestedOuter.level, 'medium');
  assert.equal(nestedOuter.length, nested.length);
  assert.equal(nestedOuter.text, '推广到多层 {{概念|复合函数}} 时，改用 {{概念|偏导数}}。');
  assert.deepEqual(extractConceptMarkers(nested), ['复合函数', '偏导数']);
  assert.equal(stripHighlightMarkers(nested), '推广到多层 复合函数 时，改用 偏导数。');
});

test('incomplete or malformed markers remain literal instead of swallowing the line', () => {
  assert.equal(parseHighlightMarkerAt('{{1|还没有闭合', 0), null);
  assert.equal(parseHighlightMarkerAt('普通 {{2|内容}}', 0), null);
});
