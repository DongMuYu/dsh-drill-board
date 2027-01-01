/**
 * Split an answer into its prose body and the optional 「概念分支」 list.
 *
 * The model is asked to put suggested follow-up concepts in one bounded
 * section instead of recursively explaining them. Keeping the parser here
 * (rather than in the renderer) makes the exact markdown contract testable and
 * lets the thread view and the concept side panel share one interpretation.
 */
import { stripHighlightMarkers } from './concept-markup.js';

const HEADING = /(^|\n)[ \t]*(?:【(?:概念分支|探索拓展)】[ \t]*[:：]?|\*\*概念分支[\s:：]*\*\*|#{1,6}[ \t]*概念分支[ \t]*[:：]?)[ \t]*(?=\n|$)/g;
const LIST_MARKER = /^\s*(?:[-*+·]|\d+[.)、])\s*/;
const MAX_CONCEPTS = 200;
const MAX_NAME = 40;
const MAX_WHY = 160;
const META_NAMES = new Set([
  '一句话', '一句话直觉', '一句话总结', '一句话定义', '直觉', '总结', '定义', '含义',
  '由来', '作用', '功能', '特点', '关系', '结论', '概念', '解释', '说明', '背景',
  '例子', '注意', '主要内容', '核心观点', '通俗解释',
]);
const NON_CONCEPT_PATTERN = /(?:为什么|为何|如何|怎样|是什么|什么|是否|能否|可以|能够|需要|应该|可能|问题|方法|过程|内容|部分|方面|时候|解决|遇到)/;

function isRealConceptName(name) {
  const value = String(name || '').trim();
  if (value === '' || META_NAMES.has(value)) return false;
  if (value.length > MAX_NAME) return false;
  if (/一句话|一句话直觉|一句话总结|一句话定义/.test(value)) return false;
  if (/[：:，,。；;！？!?]/.test(value)) return false;
  if (NON_CONCEPT_PATTERN.test(value)) return false;
  return true;
}

function insideCodeFence(text, index) {
  return (text.slice(0, index).match(/```/g) || []).length % 2 === 1;
}

function headingMatch(raw) {
  HEADING.lastIndex = 0;
  let match;
  while ((match = HEADING.exec(raw)) !== null) {
    if (!insideCodeFence(raw, match.index)) return match;
  }
  return null;
}

function cleanLine(line) {
  return stripHighlightMarkers(String(line || ''))
    .replace(LIST_MARKER, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^[「『"“]+|[」』"”]+$/g, '')
    .trim();
}

function splitConcept(line) {
  const text = cleanLine(line);
  if (text === '') return null;
  const match = /^(.+?)\s*(?:—|——|：|:|\s-\s)\s*(.*)$/.exec(text);
  const trailing = /^(.+?)\s*(?:—|——)\s*$/.exec(text);
    const name = match ? match[1].trim().slice(0, MAX_NAME) : (trailing ? trailing[1] : text).trim().slice(0, MAX_NAME);
    const why = (match ? match[2] : '').trim().slice(0, MAX_WHY);
  if (name === '') return null;
  if (isRealConceptName(name) !== true) return null;
  return { name, why };
}

export function splitConceptBranches(text) {
  const raw = String(text === undefined || text === null ? '' : text);
  const match = headingMatch(raw);
  if (match === null) return { body: raw, concepts: [] };
  const body = raw.slice(0, match.index).trimEnd();
  const tail = raw.slice(match.index + match[0].length);
  const concepts = [];
  for (const line of tail.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    if (/^(?:【[^】]+】|#{1,6}\s)/.test(trimmed)) break;
    const marked = LIST_MARKER.test(trimmed);
    const separated = /(?:—|——|：|:|\s-\s)/.test(trimmed);
    if (!marked && !separated) break;
    const concept = splitConcept(trimmed);
    if (concept === null) continue;
    if (concepts.some((item) => item.name === concept.name)) continue;
    concepts.push(concept);
    if (concepts.length >= MAX_CONCEPTS) break;
  }
  return match[0].includes('探索拓展') ? { body, concepts, expanded: true } : { body, concepts };
}

const MENTION_STOP = new Set([
  '注意', '例如', '也就是', '因此', '所以', '但是', '不过', '这里', '这个', '那个',
  '回答', '问题', '概念', '定义', '作用', '功能', '关系', '结论', '总结', '简单来说',
]);

/**
 * Fallback annotation for answers whose model output used **bold** terms but
 * omitted (or truncated) the explicit branch section. Branch entries always win
 * over mentions; this only fills the gap so the panel still has clickable
 * concept words. Keep it conservative: body prose or a whole clause in bold is
 * not a concept and must never trigger a paid explanation request.
 */
export function conceptMentionsOf(text) {
  const raw = String(text === undefined || text === null ? '' : text);
  const found = [];
  const expression = /\*\*([^*\n]{2,40})\*\*/g;
  let match;
  while ((match = expression.exec(raw)) !== null) {
    const name = match[1].trim().replace(/[：:，,。；;、！？!?]+$/g, '');
    if (name.length < 2 || name.length > 24) continue;
    if (isRealConceptName(name) !== true) continue;
    if (MENTION_STOP.has(name)) continue;
    if (/\s/.test(name) || /[。！？!?；;，,]/.test(name)) continue;
    if (!/[\p{L}]/u.test(name)) continue;
    if (found.some((item) => item.name === name)) continue;
    found.push({ name, why: '' });
    if (found.length >= MAX_CONCEPTS) break;
  }
  return found;
}
