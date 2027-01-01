import { normalizeCitationSource } from './citations.js';
import { MAX_ANCHOR_CHARS, MAX_BOARDS_PER_SESSION, MAX_BOARD_HISTORY, MAX_ENTRIES_PER_BOARD, MAX_ENTRY_CHARS } from './shared.js';
import { randomId, truncate } from './util.js';

    /* ------------------------------------------------------------------ *
     * Board model (v3): a session has boards; a board has one anchor and  *
     * a tree of question/answer entries. Threads are the root questions.  *
     * ------------------------------------------------------------------ */

    export function newLocalId(prefix) {
      return prefix + '-' + randomId();
    }

export function emptyBoard() {
      const now = Date.now();
      return {
        id: newLocalId('board'),
        anchor: { kind: 'none', messageId: null, quote: '', text: '', source: null, at: 0 },
        entries: [],
        createdAt: now,
        updatedAt: now,
      };
    }

export function emptySessionState() {
      const board = emptyBoard();
      return { version: 3, revision: 0, boards: [board], activeBoardId: board.id, boardHistory: [], savedAt: Date.now() };
    }

export function activeBoardOf(state) {
      if (!state || !Array.isArray(state.boards) || state.boards.length === 0) return null;
      const found = state.boards.find((board) => board.id === state.activeBoardId);
      return found || state.boards[0] || null;
    }

export function boardTitleOf(board) {
      const anchor = board && board.anchor ? board.anchor : null;
      const source = anchor && anchor.quote ? anchor.quote : anchor && anchor.text ? anchor.text : '';
      const firstLine = String(source).split('\n').map((line) => line.trim()).find((line) => line !== '') || '';
      const cleaned = firstLine.replace(/[#>*_`\[\]()]/g, ' ').replace(/\s+/g, ' ').trim();
      return cleaned === '' ? '' : truncate(cleaned, 20);
    }

export function boardStats(board) {
      let threads = 0;
      let answers = 0;
      if (board && Array.isArray(board.entries)) {
        for (const entry of board.entries) {
          if (entry.role === 'question' && entry.parentId === null) threads += 1;
          if (entry.role === 'answer') answers += 1;
        }
      }
      return { threads, answers };
    }

export function lastAnswerIdOf(board) {
      if (!board || !Array.isArray(board.entries)) return null;
      for (let index = board.entries.length - 1; index >= 0; index -= 1) {
        if (board.entries[index].role === 'answer') return board.entries[index].id;
      }
      return null;
    }

export function entriesByParent(entries) {
      const map = new Map();
      for (const entry of Array.isArray(entries) ? entries : []) {
        const key = entry.parentId || '';
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(entry);
      }
      return map;
    }

export function entryPath(entries, entryId) {
      const byId = new Map((Array.isArray(entries) ? entries : []).map((entry) => [entry.id, entry]));
      const path = [];
      let current = byId.get(entryId);
      let guard = 0;
      while (current && guard < 64) {
        path.unshift(current);
        current = current.parentId ? byId.get(current.parentId) : null;
        guard += 1;
      }
      return path;
    }

export function pruneEntries(entries) {
      const list = Array.isArray(entries) ? entries : [];
      if (list.length <= MAX_ENTRIES_PER_BOARD) return list;
      const byParent = entriesByParent(list);
      const roots = (byParent.get('') || []).slice();
      const kept = new Set();
      function collect(entry) {
        const ids = [entry.id];
        for (const child of (byParent.get(entry.id) || [])) ids.push.apply(ids, collect(child));
        return ids;
      }
      for (let index = roots.length - 1; index >= 0; index -= 1) {
        const ids = collect(roots[index]);
        if (kept.size > 0 && kept.size + ids.length > MAX_ENTRIES_PER_BOARD) break;
        for (const id of ids) kept.add(id);
      }
      if (kept.size === 0) return list.slice(-MAX_ENTRIES_PER_BOARD);
      return list.filter((entry) => kept.has(entry.id));
    }

export function normalizeEntry(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const role = raw.role === 'answer' ? 'answer' : 'question';
      const text = typeof raw.text === 'string' ? raw.text.slice(0, MAX_ENTRY_CHARS) : '';
      if (text.trim() === '') return null;
      return {
        id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : newLocalId(role === 'answer' ? 'a' : 'q'),
        parentId: typeof raw.parentId === 'string' && raw.parentId !== '' ? raw.parentId : null,
        role,
        text,
        quote: typeof raw.quote === 'string' ? raw.quote.slice(0, 4000) : '',
        time: typeof raw.time === 'number' && Number.isFinite(raw.time) ? raw.time : Date.now(),
        aborted: raw.aborted === true,
        truncated: raw.truncated === true,
        ...(role === 'answer' && ['focus','explore'].includes(raw.studyMode) ? { studyMode: raw.studyMode } : {}),
        ...(role === 'answer' && Array.isArray(raw.versions) ? {
          versions: raw.versions.filter(v => ['focus','explore'].includes(v?.studyMode) && typeof v.text === 'string' && v.text.trim())
            .map(v => ({ studyMode: v.studyMode, text: v.text.slice(0, MAX_ENTRY_CHARS), explicitConcepts: true })),
        } : {}),
        ...(raw.explicitConcepts ? { explicitConcepts: true } : {}),
        prompt: typeof raw.prompt === 'string' ? raw.prompt.slice(0, MAX_ENTRY_CHARS) : '',
      };
    }

function normalizeConceptOrganization(raw) {
      if (!raw || typeof raw !== 'object' || raw.version !== 1) return null;
      const signature = typeof raw.signature === 'string' ? raw.signature.slice(0, 12000) : '';
      if (signature === '') return null;
      const assignments = Array.isArray(raw.assignments)
        ? raw.assignments.slice(0, 120).map((item) => {
          if (!item || typeof item !== 'object') return null;
          const name = typeof item.name === 'string' ? item.name.trim().slice(0, 240) : '';
          const parent = typeof item.parent === 'string' ? item.parent.trim().slice(0, 240) : '';
          if (name === '' || parent === '') return null;
          const order = typeof item.order === 'number' && Number.isFinite(item.order) ? item.order : null;
          const group = typeof item.group === 'string' ? item.group.trim().slice(0, 36) : '';
          const aliasOf = typeof item.aliasOf === 'string' ? item.aliasOf.trim().slice(0, 240) : '';
          return { name, parent, order, group, aliasOf };
        }).filter(Boolean)
        : [];
      if (assignments.length === 0) return null;
      return {
        version: 1,
        signature,
        assignments,
        at: typeof raw.at === 'number' && Number.isFinite(raw.at) ? raw.at : 0,
      };
    }

export function normalizeBoard(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const anchorRaw = raw.anchor && typeof raw.anchor === 'object' ? raw.anchor : {};
      const anchorKind = anchorRaw.kind === 'answer' || anchorRaw.kind === 'quote' ? anchorRaw.kind : 'none';
      const entries = Array.isArray(raw.entries) ? raw.entries.map(normalizeEntry).filter(Boolean).slice(-MAX_ENTRIES_PER_BOARD) : [];
      const ids = new Set(entries.map((entry) => entry.id));
      for (const entry of entries) {
        if (entry.parentId !== null && !ids.has(entry.parentId)) entry.parentId = null;
      }
      const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
      return {
        id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : newLocalId('board'),
        anchor: {
          kind: anchorKind,
          messageId: typeof anchorRaw.messageId === 'string' ? anchorRaw.messageId : null,
          quote: typeof anchorRaw.quote === 'string' ? anchorRaw.quote.slice(0, 4000) : '',
          term: typeof anchorRaw.term === 'string' ? anchorRaw.term.slice(0, 240) : '',
          text: typeof anchorRaw.text === 'string' ? anchorRaw.text.slice(0, MAX_ANCHOR_CHARS) : '',
          source: normalizeCitationSource(anchorRaw.source),
          at: typeof anchorRaw.at === 'number' && Number.isFinite(anchorRaw.at) ? anchorRaw.at : 0,
        },
        entries,
        ...(typeof raw.topic === 'string' && raw.topicRoot === entries.find(e => e.role === 'question' && !e.parentId)?.id
          ? { topic: raw.topic.slice(0, 24), topicRoot: raw.topicRoot } : {}),
        conceptOrganization: normalizeConceptOrganization(raw.conceptOrganization),
        createdAt,
        updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt,
      };
    }

export function normalizeSessionState(raw) {
      if (!raw || typeof raw !== 'object' || raw.version !== 3 || !Array.isArray(raw.boards)) return null;
      const boards = raw.boards.map(normalizeBoard).filter(Boolean).slice(0, MAX_BOARDS_PER_SESSION);
      if (boards.length === 0) return emptySessionState();
      const ids = new Set(boards.map((board) => board.id));
      const history = Array.isArray(raw.boardHistory) ? raw.boardHistory.filter((id) => ids.has(id)).slice(0, MAX_BOARD_HISTORY) : [];
      return {
        version: 3,
        boards,
        activeBoardId: ids.has(raw.activeBoardId) ? raw.activeBoardId : boards[0].id,
        boardHistory: history,
        savedAt: typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : 0,
        revision: typeof raw.revision === 'number' && Number.isFinite(raw.revision) && raw.revision > 0 ? Math.floor(raw.revision) : 0,
      };
    }

export function migrateLegacySession(saved) {
      const state = emptySessionState();
      const board = state.boards[0];
      const pinned = saved && typeof saved.pinned === 'string' ? saved.pinned : '';
      if (pinned !== '') {
        board.anchor = {
          kind: 'answer',
          messageId: null,
          quote: '',
          text: pinned.slice(0, MAX_ANCHOR_CHARS),
          at: typeof saved.pinnedAt === 'number' ? saved.pinnedAt : Date.now(),
        };
      }
      const legacyQa = saved && Array.isArray(saved.qa) ? saved.qa : [];
      let time = Date.now() - legacyQa.length * 2;
      for (const item of legacyQa) {
        if (!item || typeof item.question !== 'string' || typeof item.answer !== 'string') continue;
        const quote = typeof item.quote === 'string' ? item.quote.slice(0, 4000) : '';
        const question = normalizeEntry({ role: 'question', text: item.question, quote, time: time++ });
        const answer = normalizeEntry({ role: 'answer', parentId: question ? question.id : null, text: item.answer, time: time++, aborted: item.aborted === true });
        if (question) board.entries.push(question);
        if (answer) board.entries.push(answer);
      }
      if (board.entries.length > 0) board.updatedAt = Date.now();
      state.savedAt = Date.now();
      return state;
    }
