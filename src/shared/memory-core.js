/**
 * Shared selection-memory record normalization and merge rules used by both
 * the Host resource store and browser localStorage. Kept free of React and DOM
 * so it can be unit-tested and imported from either half.
 */

export const MAX_SHARED_MEMORY_RECORDS = 80;

export function normalizeMemoryText(text) {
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

export function memoryRecordKey(record) {
  const term = typeof record.term === 'string' && record.term.trim() !== ''
    ? record.term
    : (typeof record.quote === 'string' ? record.quote : '');
  return normalizeMemoryText(term) + '|' + String(record.question === undefined || record.question === null ? '' : record.question);
}

function clipped(value, limit) {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

export function sanitizeMemoryRecord(record) {
  if (record === null || record === undefined || typeof record !== 'object') return null;
  const quote = clipped(typeof record.quote === 'string' ? record.quote.trim() : '', 4000);
  const termInput = typeof record.term === 'string' ? record.term.trim() : '';
  const term = (termInput !== '' ? termInput : quote.slice(0, 240)).slice(0, 240);
  const normalized = normalizeMemoryText(term);
  const answer = clipped(record.answer, 6000);
  if (normalized === '' || answer.trim() === '') return null;
  const at = typeof record.at === 'number' && Number.isFinite(record.at) ? record.at : Date.now();
  return {
    quote,
    term,
    normalized,
    kind: record.kind === 'concept' ? 'concept' : 'qa',
    aliases: Array.isArray(record.aliases)
      ? record.aliases.filter((item) => typeof item === 'string' && item.trim() !== '').slice(0, 8)
      : [],
    context: clipped(typeof record.context === 'string' ? record.context : '', 2000),
    source: record.source && typeof record.source === 'object' ? record.source : null,
    question: clipped(typeof record.question === 'string' ? record.question : '', 2000),
    answer,
    sessionId: typeof record.sessionId === 'string' ? record.sessionId.slice(0, 240) : null,
    boardId: typeof record.boardId === 'string' ? record.boardId.slice(0, 240) : null,
    answerId: typeof record.answerId === 'string' ? record.answerId.slice(0, 240) : null,
    at,
  };
}

/**
 * Union two resource lists by (normalized term, question); the newer `at`
 * wins for the same key. Returns chronological order with the newest capped.
 */
export function mergeMemoryRecords(left, right, max = MAX_SHARED_MEMORY_RECORDS) {
  const map = new Map();
  for (const list of [left, right]) {
    for (const item of Array.isArray(list) ? list : []) {
      const record = sanitizeMemoryRecord(item);
      if (record === null) continue;
      const key = memoryRecordKey(record);
      const existing = map.get(key);
      if (existing === undefined || record.at >= existing.at) map.set(key, record);
    }
  }
  return [...map.values()].sort((a, b) => a.at - b.at).slice(-Math.max(1, max));
}
