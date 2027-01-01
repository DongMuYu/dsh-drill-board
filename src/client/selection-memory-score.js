import { conceptKey } from './concept-study.js';
/**
 * Pure fuzzy/context scoring for selection memory.
 *
 * Kept free of React and storage so it can be unit-tested in Node and reused
 * by the selection toolbar. Records are plain objects; this module never
 * mutates them.
 */

const GENERIC_TERMS = new Set([
  '一句话', '一句话直觉', '一句话总结', '直觉', '定义', '总结', '概念', '含义',
  '作用', '功能', '关系', '结论', '内容', '问题', '回答', '这个', '那个',
  '注意', '例子', '背景', '说明', '解释', '主要', '简单来说',
]);

export function isGenericTerm(value) {
  const text = String(value || '');
  return GENERIC_TERMS.has(text) || /一句话|一句话直觉|一句话总结/.test(text);
}

export function normalizeSelectionText(text) {
  let value = String(text === undefined || text === null ? '' : text);
  value = value.replace(/[`*_~>#|]/g, ' ');
  value = value.replace(/\s+/g, ' ').trim().toLowerCase();
  let previous = '';
  while (previous !== value) {
    previous = value;
    value = value
      .replace(/^[\s"'“”‘’（）()【】\[\]{}<>《》「」…，。；、,.!?;:·？！：！？]+/u, '')
      .replace(/[\s"'“”‘’（）()【】\[\]{}<>《》「」…，。；、,.!?;:·？！：！？]+$/u, '');
  }
  return value;
}

export function matchKey(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[`*_~>#|]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase();
}

export function levenshteinDistance(left, right) {
  if (left === right) return 0;
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;
  let previous = new Array(right.length + 1);
  for (let column = 0; column <= right.length; column += 1) previous[column] = column;
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      const substitution = previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1);
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, substitution);
    }
    previous = current;
  }
  return previous[right.length];
}

function bigrams(value) {
  const text = String(value || '');
  if (text.length < 2) return new Set();
  const result = new Set();
  for (let index = 0; index < text.length - 1; index += 1) {
    result.add(text.slice(index, index + 2));
  }
  return result;
}

export function bigramDice(left, right) {
  const a = bigrams(left);
  const b = bigrams(right);
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const item of a) if (b.has(item)) overlap += 1;
  return (2 * overlap) / (a.size + b.size);
}

export function termMatchScore(needle, stored) {
  const left = String(needle === undefined || needle === null ? '' : needle);
  const right = String(stored === undefined || stored === null ? '' : stored);
  if (left === '' || right === '') return 0;
  const normalizedLeft = normalizeSelectionText(left);
  const normalizedRight = normalizeSelectionText(right);
  if (normalizedLeft === normalizedRight) return 1;
  const a = matchKey(normalizedLeft);
  const b = matchKey(normalizedRight);
  if (a === '' || b === '') return 0;
  if (a === b) return 0.97;
  if (isGenericTerm(a) || isGenericTerm(b)) return 0;
  if (/[\u3400-\u9fff]/u.test(a) || /[\u3400-\u9fff]/u.test(b)) {
    if (a.length >= 2 && b.length >= 2 && (a.indexOf(b) !== -1 || b.indexOf(a) !== -1)) {
      return 0.86;
    }
    return 0.5 + 0.35 * bigramDice(a, b);
  }
  if (a.length >= 3 && b.length >= 3 && (a.indexOf(b) === 0 || b.indexOf(a) === 0)) {
    const difference = Math.abs(a.length - b.length);
    if (difference <= 3) return 0.85;
  }
  const maxLength = Math.max(a.length, b.length);
  if (maxLength >= 5 && Math.abs(a.length - b.length) <= 2) {
    const distance = levenshteinDistance(a, b);
    if (distance === 1) return 0.9;
    if (distance === 2 && maxLength >= 8) return 0.72;
  }
  if (a.length >= 3 && b.length >= 3 && (a.endsWith('s') || b.endsWith('s'))) {
    const leftStem = a.replace(/s$/u, '');
    const rightStem = b.replace(/s$/u, '');
    if (leftStem === rightStem) return 0.92;
  }
  return 0;
}

function recencyScore(at) {
  const time = typeof at === 'number' && Number.isFinite(at) ? at : 0;
  if (time <= 0) return 0;
  const days = Math.max(0, (Date.now() - time) / 86400000);
  return 1 / (1 + days / 30);
}

function sourceFingerprint(source) {
  if (source === null || source === undefined || typeof source !== 'object') return '';
  return [source.kind || '', source.address || source.path || '', source.page || '', source.turn || '', source.messageId || ''].join('|');
}

export function contextScore(record, options) {
  const opts = options && typeof options === 'object' ? options : {};
  let score = 0;
  if (opts.sessionId && record.sessionId && String(opts.sessionId) === String(record.sessionId)) score += 0.18;
  if (opts.boardId && record.boardId && String(opts.boardId) === String(record.boardId)) score += 0.16;
  const querySource = sourceFingerprint(opts.source);
  const recordSource = sourceFingerprint(record.source);
  if (querySource !== '' && recordSource !== '' && querySource === recordSource) score += 0.28;
  if (querySource !== '' && recordSource !== '' && querySource !== recordSource && opts.source && record.source
    && opts.source.kind === record.source.kind && opts.source.kind === 'document'
    && opts.source.address && record.source.address && opts.source.address !== record.source.address) {
    score -= 0.18;
  }
  const queryText = String(opts.contextText || opts.selectionText || '').trim();
  const haystack = [record.context, record.quote, record.question, record.answer].filter(Boolean).join(' ');
  if (queryText !== '' && haystack !== '') {
    const queryKey = matchKey(queryText);
    const hayKey = matchKey(haystack);
    if (queryKey !== '' && hayKey !== '') {
      const recordKey = matchKey(record.term || record.quote);
      if (recordKey !== '' && queryKey.indexOf(recordKey) !== -1) score += 0.08;
      score += 0.28 * bigramDice(queryKey, hayKey);
      if (queryKey.length >= 4 && hayKey.indexOf(queryKey) !== -1) score += 0.12;
    }
  }
  return Math.max(0, Math.min(1, score));
}

export function rankMemoryCandidates(records, selection, term, options) {
  const source = typeof term === 'string' && term.trim() !== '' ? term : selection;
  const needle = normalizeSelectionText(source);
  if (needle === '' || needle.length < 2 || isGenericTerm(matchKey(needle))) return [];
  const scored = [];
  for (const record of Array.isArray(records) ? records : []) {
    if (record === null || record === undefined) continue;
    const aliases = Array.isArray(record.aliases) ? record.aliases : [];
    let termScore = termMatchScore(needle, record.term || record.quote);
    for (const alias of aliases) termScore = Math.max(termScore, termMatchScore(needle, alias));
    if (termScore < 0.6) continue;
    const context = contextScore(record, options);
    let score = termScore * 0.68 + context * 0.27 + recencyScore(record.at) * 0.05;
    if (termScore >= 0.95) score = Math.max(score, 0.85);
    if (termScore >= 0.84 && context >= 0.15) score = Math.max(score, 0.79);
    if (termScore < 0.7 && context < 0.35) continue;
    scored.push(Object.assign({}, record, { score, termScore, contextScore: context }));
  }
  scored.sort((left, right) => right.score - left.score);
  const seen = new Set();
  const out = [];
  for (const item of scored) {
    const key = String(item.answerId || item.boardId || item.normalized) + '|' + String(item.term || item.quote);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Pick the best exact-name concept explanation. Term equality is required;
 * among equal names, the current context/source/session breaks ties, and
 * recency is only the final fallback. This prevents a same-spelled concept in
 * another document from winning merely because it was saved later.
 */
export function pickConceptMemory(records, term, options) {
  const needle = String(term === undefined || term === null ? '' : term).trim();
  if (needle === '') return null;
  const opts = options && typeof options === 'object' ? options : {};
  let best = null;
  let bestScore = -1;
  for (const record of Array.isArray(records) ? records : []) {
    if (record === null || record === undefined) continue;
    const isConcept = record.kind === 'concept'
      || (typeof record.question === 'string' && /^解释[「“"]/.test(record.question.trim()));
    if (!isConcept) continue;
    if (conceptKey(needle) !== conceptKey(record.term || record.quote)) continue;
    const score = 1;
    const context = contextScore(record, opts);
    const total = score * 0.62 + context * 0.31 + recencyScore(record.at) * 0.07;
    const at = typeof record.at === 'number' ? record.at : 0;
    if (best === null || total > bestScore || (total === bestScore && at > best.at)) {
      best = record;
      bestScore = total;
    }
  }
  return best;
}

/**
 * Reuse a previously answered question only when both the term and the
 * question text match; follow-up questions about the same term still ask the
 * model. Explicit toolbar reuse remains the way to reuse across questions.
 */
export function pickReusableMemory(records, input) {
  const data = input && typeof input === 'object' ? input : {};
  const wanted = normalizeSelectionText(typeof data.question === 'string' ? data.question : '');
  if (wanted === '') return null;
  const candidates = rankMemoryCandidates(records, data.selection || '', data.term || '', data.options || {});
  for (const candidate of candidates) {
    if (candidate.kind === 'concept') continue;
    if (candidate.termScore < 0.95) continue;
    if (normalizeSelectionText(candidate.question || '') !== wanted) continue;
    return candidate;
  }
  return null;
}
