import { entriesByParent, normalizeSessionState } from './board-model.js';
import { pickConceptMemory, pickReusableMemory, rankMemoryCandidates } from './selection-memory-score.js';
import { RESOURCES_ROUTE, STORAGE_SESSION_V3 } from './shared.js';
import { readJson, writeJson, makeFetcher } from './util.js';
import { stripHighlightMarkers } from './concept-markup.js';
import { helperRoute } from './detached-window.js';
import { mergeMemoryRecords } from '../shared/memory-core.js';

    /* Remember each rendered assistant message so a text selection can be
     * mapped back to its message id without reading another plugin's DOM. */
    export const knownMessageTexts = new Map();

export function rememberMessageText(messageId, text) {
      if (messageId === undefined || messageId === null) return () => {};
      const key = String(messageId);
      knownMessageTexts.set(key, text);
      return () => {
        if (knownMessageTexts.get(key) === text) knownMessageTexts.delete(key);
      };
    }

export function plainMarkdownText(text) {
      return stripHighlightMarkers(String(text === undefined || text === null ? '' : text))
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .replace(/^\s{0,3}>\s?/gm, '')
        .replace(/[#>*_~|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

export function findMessageAnchor(selection) {
      const needle = plainMarkdownText(selection);
      if (needle === '') return null;
      let best = null;
      for (const [messageId, text] of knownMessageTexts.entries()) {
        const haystack = plainMarkdownText(text);
        if (haystack === '' || haystack.indexOf(needle) === -1) continue;
        if (best === null || text.length < best.text.length) best = { messageId, text };
      }
      return best;
    }

    /* ------------------------------------------------------------------ *
     * Selection memory: when a selection-anchored question is answered,   *
     * remember the passage + Q/A so a later selection of a similar phrase *
     * can open the old explanation instead of asking again.               *
     * ------------------------------------------------------------------ */

    export const STORAGE_MEMORY = 'dsh.drill-board.v3.memory';

export const MAX_MEMORY_RECORDS = 80;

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

    /** Expand a selection to the surrounding identifier/term when possible. */
    export function expandSelectionTerm(range, fallback) {
      const raw = typeof fallback === 'string' ? fallback : '';
      try {
        if (!range || range.startContainer !== range.endContainer) return raw;
        const node = range.startContainer;
        if (!node || node.nodeType !== 3 || typeof node.data !== 'string') return raw;
        const data = node.data;
        let start = range.startOffset;
        let end = range.endOffset;
        const ident = (character) => /[A-Za-z0-9_\-.:#+/@]/.test(character);
        // A Chinese selection already has explicit user-selected boundaries.
        if (/[\u3400-\u9fff]/u.test(raw)) return raw;
        while (start > 0 && ident(data[start - 1]) && (end - start) < 80) {
          start -= 1;
        }
        while (end < data.length && ident(data[end]) && (end - start) < 80) {
          end += 1;
        }
        const expanded = data.slice(start, end).trim();
        return expanded !== '' ? expanded : raw;
      } catch (error) {
        return raw;
      }
    }

export let memoryRevision = 0;

function saveMemory(records) {
  if (writeJson(STORAGE_MEMORY, records)) memoryRevision++;
}

export function readSelectionMemory() {
      const saved = readJson(STORAGE_MEMORY, []);
      if (!Array.isArray(saved)) return [];
      return saved
        .filter((item) => item && typeof item.quote === 'string' && typeof item.answer === 'string' && item.answer.trim() !== '')
        .slice(-MAX_MEMORY_RECORDS)
        .map(item => {
          // Older imports used the board's root term for every child.
          const name = item.kind === 'concept' && /^解释「([^」]+)」$/.exec(item.question)?.[1];
          return name && name !== item.term
            ? { ...item, term: name, quote: name, normalized: normalizeSelectionText(name) }
            : item;
        });
    }

export function writeSelectionMemory(records) {
      saveMemory(records.slice(-MAX_MEMORY_RECORDS));
      scheduleHostMemorySync();
    }

    let hostSyncTimer = null;
    let hostSyncInFlight = null;
    let hostSyncAgain = false;

    /** Debounced Host write; localStorage stays the fast synchronous copy. */
    export function scheduleHostMemorySync() {
      if (typeof window === 'undefined') return;
      if (hostSyncTimer !== null) return;
      hostSyncTimer = setTimeout(() => {
        hostSyncTimer = null;
        void pushSelectionMemoryToHost();
      }, 200);
    }

    async function pushSelectionMemoryToHost() {
      if (hostSyncInFlight !== null) {
        hostSyncAgain = true;
        return hostSyncInFlight;
      }
      const fetcher = makeFetcher();
      if (typeof fetcher !== 'function') return undefined;
      const target = helperRoute(RESOURCES_ROUTE);
      const request = (async () => {
        try {
          const response = await fetcher(target.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...target.headers },
            body: JSON.stringify({ records: readSelectionMemory() }),
          });
          if (!response.ok) return;
          const data = await response.json();
          if (!data || data.ok !== true || !Array.isArray(data.records)) return;
          const current = readSelectionMemory();
          const merged = mergeMemoryRecords(current, data.records, MAX_MEMORY_RECORDS);
          if (JSON.stringify(merged) !== JSON.stringify(current)) saveMemory(merged);
        } catch (error) {
          /* Host unavailable: keep the local copy and retry on the next write. */
        }
      })();
      hostSyncInFlight = request;
      try {
        await request;
      } finally {
        hostSyncInFlight = null;
        if (hostSyncAgain) {
          hostSyncAgain = false;
          scheduleHostMemorySync();
        }
      }
      return request;
    }

    /** Pull resources written by other windows/devices and merge into local. */
    export async function hydrateSelectionMemoryFromHost(syncLocal = true) {
      if (typeof window === 'undefined') return;
      const fetcher = makeFetcher();
      if (typeof fetcher !== 'function') return;
      const target = helperRoute(RESOURCES_ROUTE);
      try {
        const response = await fetcher(target.url, { method: 'GET', headers: { ...target.headers } });
        if (!response.ok) return;
        const data = await response.json();
        if (!data || data.ok !== true || !Array.isArray(data.records)) return;
        const local = readSelectionMemory();
        const merged = mergeMemoryRecords(local, data.records, MAX_MEMORY_RECORDS);
        if (JSON.stringify(merged) !== JSON.stringify(local)) saveMemory(merged);
        if (syncLocal && merged.length > 0) scheduleHostMemorySync();
      } catch (error) {
        /* local-only fallback when the Host route is unavailable */
      }
    }

export function recordSelectionMemory(record) {
      try {
        const quote = typeof record.quote === 'string' ? record.quote.trim() : '';
        const term = typeof record.term === 'string' && record.term.trim() !== '' ? record.term.trim().slice(0, 240) : quote.slice(0, 240);
        const normalized = normalizeSelectionText(term !== '' ? term : quote);
        if (normalized === '' || typeof record.answer !== 'string' || record.answer.trim() === '') return;
        const previous = readSelectionMemory();
        const question = typeof record.question === 'string' ? record.question.slice(0, 2000) : '';
        const kept = previous.filter((item) => {
          const itemTerm = typeof item.term === 'string' && item.term !== '' ? item.term : item.quote;
          return normalizeSelectionText(itemTerm) !== normalized || item.question !== question;
        });
        kept.push({
          quote: quote.slice(0, 4000),
          term,
          normalized,
          kind: record.kind === 'concept' ? 'concept' : 'qa',
          aliases: Array.isArray(record.aliases)
            ? record.aliases.filter((item) => typeof item === 'string' && item.trim() !== '').slice(0, 8)
            : [],
          context: typeof record.context === 'string' ? record.context.slice(0, 2000) : '',
          source: record.source && typeof record.source === 'object' ? record.source : null,
          question,
          answer: record.answer.slice(0, 6000),
          sessionId: typeof record.sessionId === 'string' ? record.sessionId : null,
          boardId: typeof record.boardId === 'string' ? record.boardId : null,
          answerId: typeof record.answerId === 'string' ? record.answerId : null,
          at: Date.now(),
        });
        writeSelectionMemory(kept);
      } catch (error) {
        /* memory is best effort */
      }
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

export function isLatinTerm(value) {
      return /[A-Za-z]/.test(value) && !/[\u3400-\u9fff]/.test(value);
    }

    /**
     * Strict term equality. Different words that merely share fragments must
     * never reuse another concept's explanation: exact normalized matches only,
     * plus safe Latin-identifier tolerance (affix/one typo).
     */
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

    const GENERIC_TERMS = new Set([
      '一句话', '一句话直觉', '一句话总结', '直觉', '定义', '总结', '概念', '含义',
      '作用', '功能', '关系', '结论', '内容', '问题', '回答', '这个', '那个',
      '注意', '例子', '背景', '说明', '解释', '主要', '简单来说',
    ]);

    function isGenericTerm(value) {
      const text = String(value || '');
      return GENERIC_TERMS.has(text) || /一句话|一句话直觉|一句话总结/.test(text);
    }

    /** Remove punctuation and whitespace so Chinese phrases can be compared. */
    export function matchKey(value) {
      return String(value === undefined || value === null ? '' : value)
        .replace(/[`*_~>#|]/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, '')
        .toLowerCase();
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

    function bigramDice(left, right) {
      const a = bigrams(left);
      const b = bigrams(right);
      if (a.size === 0 || b.size === 0) return 0;
      let overlap = 0;
      for (const item of a) if (b.has(item)) overlap += 1;
      return (2 * overlap) / (a.size + b.size);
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

    function contextScore(record, options) {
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
          if (queryKey.indexOf(matchKey(record.term || record.quote)) !== -1) score += 0.08;
          score += 0.28 * bigramDice(queryKey, hayKey);
          if (queryKey.length >= 4 && hayKey.indexOf(queryKey) !== -1) score += 0.12;
        }
      }
      return Math.max(0, Math.min(1, score));
    }

    export function findSelectionMemoryCandidates(selection, term, options) {
      return rankMemoryCandidates(readSelectionMemory(), selection, term, options);
    }

export function findSelectionMemory(selection, term, options) {
      const records = readSelectionMemory();
      const raw = rankMemoryCandidates(records, selection, selection, options);
      const exact = raw.find(item => item.termScore >= 0.95);
      if (exact) return exact;
      const [best] = term && term !== selection ? rankMemoryCandidates(records, selection, term, options) : raw;
      return best?.score >= 0.78 ? best : null;
    }

/**
 * Global concept material keyed by the concept name alone. Only exact
 * normalized names (or the safe Latin affix tolerance) qualify, so two
 * different concepts never share an explanation just because a sentence is
 * similar. Newest record wins when the same name was explained twice.
 */
export function findConceptMemory(term, options) {
      return pickConceptMemory(readSelectionMemory(), term, options);
    }

/**
 * Reuse a previously answered question only when both the term and the
 * question text match; follow-up questions about the same term still ask the
 * model. The toolbar's explicit "last answer" action remains the way to reuse
 * a different question's answer on purpose.
 */
export function findReusableSelectionMemory(input) {
      return pickReusableMemory(readSelectionMemory(), input);
    }

export function formatMemoryTime(at) {
      const time = typeof at === 'number' && Number.isFinite(at) ? at : Date.now();
      const date = new Date(time);
      function pad(value) { return value < 10 ? '0' + String(value) : String(value); }
      return String(date.getMonth() + 1) + '/' + String(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

export function collectMemoryFromBoards(entries) {
      for (const item of entries) {
        const state = item.state;
        if (state === null || !Array.isArray(state.boards)) continue;
        for (const board of state.boards) {
          if (!board.anchor) continue;
          const anchorQuote = board.anchor.kind === 'quote' && typeof board.anchor.quote === 'string'
            ? board.anchor.quote.trim()
            : '';
          const byParent = entriesByParent(board.entries);
          for (const question of board.entries) {
            if (question.role !== 'question') continue;
            const questionText = String(question.text === undefined || question.text === null ? '' : question.text);
            const conceptMatch = /^解释[「“"](.+?)[」”"]\s*$/.exec(questionText.trim());
            const term = conceptMatch ? conceptMatch[1] : String(board.anchor.term || anchorQuote);
            if (term.trim() === '') continue;
            const answers = (byParent.get(question.id) || []).filter((child) => child.role === 'answer');
            for (const answer of answers) {
              recordSelectionMemory({
                quote: conceptMatch ? conceptMatch[1] : anchorQuote,
                term,
                kind: conceptMatch ? 'concept' : 'qa',
                question: questionText,
                answer: answer.text,
                sessionId: String(item.sessionId),
                boardId: board.id,
                answerId: answer.id,
              });
            }
          }
        }
      }
    }

    /** Recover memory from boards saved before memory recording existed. */
    export function backfillSelectionMemory() {
      try {
        if (typeof localStorage === 'undefined') return;
        const states = [];
        let scanned = 0;
        for (let index = 0; index < localStorage.length && scanned < 40; index += 1) {
          const key = localStorage.key(index);
          if (typeof key !== 'string' || key.indexOf(STORAGE_SESSION_V3) !== 0) continue;
          const raw = localStorage.getItem(key);
          if (raw === null) continue;
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch (error) {
            continue;
          }
          const state = normalizeSessionState(parsed);
          if (state === null) continue;
          states.push({ sessionId: key.slice(STORAGE_SESSION_V3.length), state });
          scanned += 1;
        }
        collectMemoryFromBoards(states);
      } catch (error) {
        /* best effort */
      }
    }
