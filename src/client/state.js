import { activeBoardOf, emptyBoard, emptySessionState, entriesByParent, migrateLegacySession, normalizeEntry, normalizeSessionState, pruneEntries } from './board-model.js';
import { normalizeCitationSource } from './citations.js';
import { normalizePrefs } from './prefs.js';
import { MAX_ANCHOR_CHARS, MAX_BOARDS_PER_SESSION, MAX_BOARD_HISTORY, MAX_CLIENT_STATE_BYTES, MAX_ENTRY_CHARS, STATE_ROUTE, STORAGE_SESSION, STORAGE_SESSION_V3, STORAGE_UI } from './shared.js';
import { backfillSelectionMemory, hydrateSelectionMemoryFromHost } from './selection-memory.js';
import { mergeSessionStates, normalizeRevision, stateByteSize, trimStateToBudget } from './state-sync-core.js';
import { makeFetcher, readJson, writeJson } from './util.js';
import { helperRoute } from './detached-window.js';

    /* Host persistence: v3 state is mirrored to the Host half when the newer
     * Host bundle is running; older Hosts 404 and we stay local-only.
     *
     * Multi-window safety: every persisted state carries a monotonic
     * `revision`; saves send `baseRevision` and the Host answers 409 with its
     * current state on mismatch. Saves are serialized per session and a 409 is
     * merged by entry id (never silently overwritten) before one retry. */
    export let hostStateAvailability = null;

export const hostSyncTimers = new Map();

export const hydrateStarted = new Set();

/* One in-flight save chain per session id. */
const hostSyncQueues = new Map();

/* Throttle identical persistence notices so a full disk cannot spam renders. */
let lastPersistNoticeAt = 0;
let lastPersistNoticeCode = '';

export function hasBoardContent(state) {
      if (!state || !Array.isArray(state.boards)) return false;
      return state.boards.some((board) => board.anchor.kind !== 'none' || (Array.isArray(board.entries) && board.entries.length > 0));
    }

export function reportPersistIssue(issue) {
      const at = Date.now();
      const code = issue && typeof issue.code === 'string' ? issue.code : 'error';
      if (code === lastPersistNoticeCode && at - lastPersistNoticeAt < 3000) return;
      lastPersistNoticeCode = code;
      lastPersistNoticeAt = at;
      try {
        store.setPersist(Object.assign({ at, level: 'error' }, issue || {}));
      } catch (error) {
        /* a notice must never break persistence */
      }
    }

export function scheduleHostSync(sessionId, state) {
      if (hostStateAvailability === false) return;
      const key = String(sessionId);
      const existing = hostSyncTimers.get(key);
      if (existing !== undefined) clearTimeout(existing);
      const timer = setTimeout(() => {
        hostSyncTimers.delete(key);
        enqueueHostPush(key, state).catch(() => {});
      }, 700);
      hostSyncTimers.set(key, timer);
    }

/** Serialize saves for one session: A then B, never A and B at once. */
export function enqueueHostPush(sessionId, state) {
      const key = String(sessionId);
      const previous = hostSyncQueues.get(key) || Promise.resolve();
      const run = previous.then(
        () => hostPushState(key, state),
        () => hostPushState(key, state),
      );
      hostSyncQueues.set(key, run.then(() => {}, () => {}));
      return run;
    }

export async function hostFetchState(sessionId) {
      const fetcher = makeFetcher();
      if (fetcher === undefined) {
        hostStateAvailability = false;
        return undefined;
      }
      let response;
      try {
        const target = helperRoute(STATE_ROUTE);
        response = await fetcher(target.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...target.headers },
          body: JSON.stringify({ sessionId: String(sessionId), action: 'load' }),
        });
      } catch (error) {
        return undefined;
      }
      if (!response.ok) {
        if (response.status === 404 || response.status === 405) hostStateAvailability = false;
        return undefined;
      }
      let data = null;
      try {
        data = await response.json();
      } catch (error) {
        return undefined;
      }
      if (!data || data.ok !== true) return undefined;
      hostStateAvailability = true;
      return { state: data.state || null, revision: normalizeRevision(data.revision) };
    }

export async function hostPushState(sessionId, state, options) {
      if (hostStateAvailability === false) return false;
      const fetcher = makeFetcher();
      if (fetcher === undefined) return false;
      const key = String(sessionId);
      const attempt = options !== null && options !== undefined && typeof options.attempt === 'number' ? options.attempt : 0;
      const sentRevision = normalizeRevision(state.revision);
      let response;
      try {
        const target = helperRoute(STATE_ROUTE);
        response = await fetcher(target.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...target.headers },
          body: JSON.stringify({ sessionId: key, action: 'save', state, baseRevision: sentRevision }),
        });
      } catch (error) {
        return false;
      }
      if (response.status === 404 || response.status === 405) {
        hostStateAvailability = false;
        return false;
      }
      hostStateAvailability = true;
      if (response.status === 409) {
        const data = await response.json().catch(() => null);
        const remote = data !== null && data !== undefined && data.state !== undefined ? normalizeSessionState(data.state) : null;
        if (remote === null) {
          reportPersistIssue({ code: 'conflict-unmergeable', message: '另一个窗口已更新本会话，无法自动合并；请刷新后再试。' });
          return false;
        }
        remote.revision = normalizeRevision(data && data.revision !== undefined ? data.revision : remote.revision);
        const current = store.session(key);
        const merged = normalizeSessionState(mergeSessionStates(current, remote));
        if (merged === null) {
          reportPersistIssue({ code: 'conflict-unmergeable', message: '另一个窗口已更新本会话，合并失败；请刷新后再试。' });
          return false;
        }
        merged.revision = remote.revision;
        store.adopt(key, merged);
        if (attempt >= 2) {
          reportPersistIssue({ code: 'conflict-retry', message: '保存冲突重试仍未通过，已保留双方问答；请稍后重试。' });
          return false;
        }
        return hostPushState(key, merged, { attempt: attempt + 1 });
      }
      if (response.status === 413) {
        const data = await response.json().catch(() => null);
        reportPersistIssue({
          code: 'state-too-large',
          message: '本会话状态超过服务器上限，最新的问答没有保存到磁盘。请导出备份并清理旧会话。',
          bytes: data && typeof data.bytes === 'number' ? data.bytes : 0,
          limit: data && typeof data.limit === 'number' ? data.limit : 0,
        });
        return false;
      }
      if (!response.ok) return false;
      const data = await response.json().catch(() => null);
      const revision = data !== null && data !== undefined ? normalizeRevision(data.revision) : 0;
      if (revision > 0) store.applyHostRevision(key, revision);
      return true;
    }

export function hydrateSession(sessionId) {
      const key = String(sessionId);
      if (hydrateStarted.has(key)) return;
      hydrateStarted.add(key);
      mergeContinuationTurns(key);
      const local = store.session(key);
      hostFetchState(key).then((remote) => {
        if (remote === undefined) return;
        if (remote === null) {
          if (hasBoardContent(local)) enqueueHostPush(key, local).catch(() => {});
          return;
        }
        const remoteState = normalizeSessionState(remote.state);
        if (remoteState === null) return;
        remoteState.revision = normalizeRevision(remote.revision);
        const current = store.session(key);
        const currentRevision = normalizeRevision(current.revision);
        if (remoteState.revision === currentRevision && JSON.stringify(current) === JSON.stringify(remoteState)) return;
        // Either side may hold entries the other has not seen (a failed push, a
        // second window, or a retried save). Union by entry id, then persist and
        // push against the Host revision so nothing is dropped in either direction.
        const merged = normalizeSessionState(mergeSessionStates(current, remoteState));
        if (merged === null) return;
        merged.revision = Math.max(currentRevision, remoteState.revision);
        store.adopt(key, merged);
        if (hasBoardContent(merged)) enqueueHostPush(key, merged).catch(() => {});
      }).catch(() => {});
    }

export function pushBoardHistory(state, boardId) {
      if (boardId === null || boardId === undefined) return;
      const history = Array.isArray(state.boardHistory) ? state.boardHistory.filter((id) => id !== boardId) : [];
      history.unshift(boardId);
      state.boardHistory = history.slice(0, MAX_BOARD_HISTORY);
    }

export function attachAnchor(sessionId, anchor) {
      if (!anchor || typeof anchor !== 'object') return null;
      const kind = anchor.kind === 'quote' ? 'quote' : 'answer';
      const quote = typeof anchor.quote === 'string' ? anchor.quote.slice(0, 4000) : '';
      const text = typeof anchor.text === 'string' ? anchor.text.slice(0, MAX_ANCHOR_CHARS) : '';
      if (kind === 'quote' && quote.trim() === '') return null;
      if (kind === 'answer' && text.trim() === '') return null;
      const normalized = {
        kind,
        messageId: typeof anchor.messageId === 'string' ? anchor.messageId : null,
        quote,
        term: typeof anchor.term === 'string' ? anchor.term.slice(0, 240) : '',
        text,
        source: normalizeCitationSource(anchor.source),
        at: Date.now(),
      };
      let boardId = null;
      store.mutate(sessionId, (state) => {
        let board = activeBoardOf(state);
        const reusable = board !== null && board.anchor.kind === 'none' && board.entries.length === 0;
        if (!reusable) {
          pushBoardHistory(state, state.activeBoardId);
          board = emptyBoard();
          state.boards.unshift(board);
          if (state.boards.length > MAX_BOARDS_PER_SESSION) state.boards = state.boards.slice(0, MAX_BOARDS_PER_SESSION);
          state.activeBoardId = board.id;
        }
        board.anchor = normalized;
        board.updatedAt = Date.now();
        state.savedAt = Date.now();
        boardId = board.id;
        return state;
      });
      return boardId;
    }

export function createBoard(sessionId) {
      let boardId = null;
      store.mutate(sessionId, (state) => {
        pushBoardHistory(state, state.activeBoardId);
        const board = emptyBoard();
        state.boards.unshift(board);
        if (state.boards.length > MAX_BOARDS_PER_SESSION) state.boards = state.boards.slice(0, MAX_BOARDS_PER_SESSION);
        state.activeBoardId = board.id;
        state.savedAt = Date.now();
        boardId = board.id;
        return state;
      });
      return boardId;
    }

export function activateBoard(sessionId, boardId) {
      store.mutate(sessionId, (state) => {
        if (state.activeBoardId === boardId) return state;
        if (!state.boards.some((board) => board.id === boardId)) return state;
        pushBoardHistory(state, state.activeBoardId);
        state.activeBoardId = boardId;
        state.savedAt = Date.now();
        return state;
      });
    }

export function goBackBoard(sessionId) {
      store.mutate(sessionId, (state) => {
        const history = Array.isArray(state.boardHistory) ? state.boardHistory.slice() : [];
        let target = null;
        while (history.length > 0) {
          const candidate = history.shift();
          if (candidate !== state.activeBoardId && state.boards.some((board) => board.id === candidate)) {
            target = candidate;
            break;
          }
        }
        if (target === null) {
          state.boardHistory = [];
          return state;
        }
        state.boardHistory = history;
        state.activeBoardId = target;
        state.savedAt = Date.now();
        return state;
      });
    }

export function deleteBoard(sessionId, boardId) {
      store.mutate(sessionId, (state) => {
        state.boards = state.boards.filter((board) => board.id !== boardId);
        state.boardHistory = (state.boardHistory || []).filter((id) => id !== boardId);
        if (state.boards.length === 0) {
          const board = emptyBoard();
          state.boards = [board];
          state.activeBoardId = board.id;
        } else if (state.activeBoardId === boardId) {
          state.activeBoardId = state.boards[0].id;
        }
        state.savedAt = Date.now();
        return state;
      });
    }

export function saveBoardOrganization(sessionId, boardId, organization) {
      if (organization !== null && typeof organization !== 'object') return false;
      let saved = false;
      store.mutate(sessionId, (state) => {
        const board = state.boards.find((item) => item.id === boardId);
        if (!board) return state;
        board.conceptOrganization = organization;
        board.updatedAt = Date.now();
        state.savedAt = Date.now();
        saved = true;
        return state;
      });
      return saved;
    }

export function appendQAPair(sessionId, question, quote, replyToAnswerId, answer, aborted, targetBoardId, truncated, rawPrompt, topic, explicitConcepts, studyMode) {
      let answerId = null;
      store.mutate(sessionId, (state) => {
        const board = typeof targetBoardId === 'string'
          ? state.boards.find((item) => item.id === targetBoardId)
          : activeBoardOf(state);
        if (!board) return state;
        const parentId = typeof replyToAnswerId === 'string' && board.entries.some((entry) => entry.id === replyToAnswerId && entry.role === 'answer')
          ? replyToAnswerId
          : null;
        const questionEntry = normalizeEntry({ role: 'question', text: question, quote, parentId, prompt: typeof rawPrompt === 'string' ? rawPrompt : '' });
        if (questionEntry === null) return state;
        const answerEntry = normalizeEntry({ role: 'answer', studyMode, explicitConcepts, text: answer, parentId: questionEntry.id, aborted: aborted === true, truncated: truncated === true });
        if (answerEntry === null) return state;
        board.entries.push(questionEntry, answerEntry);
        if (topic && !board.topic) {
          board.topic = topic;
          board.topicRoot = board.entries.find(e => e.role === 'question' && !e.parentId)?.id;
        }
        board.entries = pruneEntries(board.entries);
        board.updatedAt = Date.now();
        state.savedAt = Date.now();
        answerId = answerEntry.id;
        return state;
      });
      return answerId;
    }

export function appendExplanationVersion(sessionId, boardId, answerId, studyMode, text) {
  const state = store.session(sessionId);
  const board = state.boards.find(item => item.id === boardId);
  const answer = board?.entries.find(entry => entry.id === answerId && entry.role === 'answer');
  if (!answer || !text.trim() || text.length > MAX_ENTRY_CHARS) return false;
  const version = { studyMode, text, explicitConcepts: true };
  // Extra versions must never evict the original thread to make space.
  if (stateByteSize(state) + stateByteSize(version) + 128 > MAX_CLIENT_STATE_BYTES) return false;
  store.mutate(sessionId, current => {
    answer.versions = [...(answer.versions || []), version];
    board.updatedAt = current.savedAt = Date.now();
    return current;
  });
  return answer.versions.length;
}

export function appendToAnswer(sessionId, answerId, extraText, truncated) {
      let result = null;
      store.mutate(sessionId, (state) => {
        const board = activeBoardOf(state);
        if (!board) return state;
        const entry = board.entries.find((item) => item.id === answerId && item.role === 'answer');
        if (!entry) return state;
        const extra = String(extraText === undefined || extraText === null ? '' : extraText).trim();
        if (extra === '') return state;
        entry.text = (entry.text + '\n\n' + extra).slice(0, MAX_ENTRY_CHARS);
        entry.truncated = truncated === true;
        entry.time = Date.now();
        board.updatedAt = Date.now();
        state.savedAt = Date.now();
        result = entry.id;
        return state;
      });
      return result;
    }

export const CONTINUATION_PREFIXES = ['请接着上面的回答继续写', 'Continue the previous answer'];

    /** Older builds stored "continue" as a mechanical question/answer turn.
     *  Merge those leftovers into the answer they continue, keeping one card. */
    export function mergeContinuationTurns(sessionId) {
      let changed = false;
      store.mutate(sessionId, (state) => {
        for (const board of state.boards) {
          const remove = new Set();
          for (const entry of board.entries) {
            if (entry.role !== 'question') continue;
            const text = entry.text.trim();
            if (!CONTINUATION_PREFIXES.some((prefix) => text.indexOf(prefix) === 0)) continue;
            const answers = board.entries.filter((item) => item.role === 'answer' && item.parentId === entry.id);
            if (answers.length === 0) continue;
            const target = board.entries.find((item) => item.id === entry.parentId && item.role === 'answer');
            if (!target) continue;
            for (const answer of answers) {
              target.text = (target.text + '\n\n' + answer.text).slice(0, MAX_ENTRY_CHARS);
              remove.add(answer.id);
            }
            target.truncated = false;
            target.time = Date.now();
            remove.add(entry.id);
            changed = true;
          }
          if (remove.size > 0) board.entries = board.entries.filter((item) => !remove.has(item.id));
        }
        if (changed) state.savedAt = Date.now();
        return state;
      });
      return changed;
    }

export function deleteTurn(sessionId, questionId) {
      store.mutate(sessionId, (state) => {
        const board = activeBoardOf(state);
        if (!board) return state;
        const byParent = entriesByParent(board.entries);
        const remove = new Set();
        const visit = (entryId) => {
          if (remove.has(entryId)) return;
          remove.add(entryId);
          for (const child of (byParent.get(entryId) || [])) visit(child.id);
        };
        visit(questionId);
        board.entries = board.entries.filter((entry) => !remove.has(entry.id));
        board.updatedAt = Date.now();
        state.savedAt = Date.now();
        return state;
      });
    }

export function createStore() {
      const sessions = new Map();
      const listeners = new Set();
      let revision = 0;
      let contextText = '';
      const savedUi = readJson(STORAGE_UI, {});
      let ui = {
        open: false,
        mode: savedUi.mode === 'left' || savedUi.mode === 'right' ? savedUi.mode : 'float',
        width: Number(savedUi.width) || null,
        height: Number(savedUi.height) || null,
        zoom: Number(savedUi.zoom) || 100,
        x: typeof savedUi.x === 'number' ? savedUi.x : null,
        y: typeof savedUi.y === 'number' ? savedUi.y : null,
        prefs: normalizePrefs(savedUi.prefs),
        activeSessionId: null,
        fillRequest: null,
        pendingQuote: null,
        pendingAnchor: null,
        selectionAsk: null,
        memoryPreview: null,
        /* Latest persistence warning ({ level, code, message, bytes, limit }). */
        persist: null,
      };

      function notify() {
        revision += 1;
        for (const listener of Array.from(listeners)) {
          try {
            listener();
          } catch (error) {
            /* ignore one bad listener */
          }
        }
      }

      function localKey(sessionId) {
        return STORAGE_SESSION_V3 + String(sessionId);
      }

      /* Trim to the UTF-8 byte budget, then persist. Returns the stored state. */
      function persist(sessionId, state) {
        const key = String(sessionId);
        const fitted = trimStateToBudget(state, MAX_CLIENT_STATE_BYTES);
        const normalized = normalizeSessionState(fitted.state) || state;
        sessions.set(key, normalized);
        if (!writeJson(localKey(key), normalized)) {
          reportPersistIssue({
            code: 'local-quota',
            message: '浏览器本地存储已满，新增问答只保存在内存和 DSH 服务器中。建议导出备份并清理旧会话。',
            bytes: stateByteSize(normalized),
          });
        }
        const trimmed = fitted.trimmed;
        if (trimmed.removedThreads > 0 || trimmed.truncatedEntries > 0 || trimmed.droppedBoards > 0) {
          reportPersistIssue({
            level: 'warn',
            code: 'trimmed',
            message: '会话内容接近存储上限，已裁剪最旧的 ' + String(trimmed.removedThreads) + ' 个线程'
              + (trimmed.truncatedEntries > 0 ? '并截断 ' + String(trimmed.truncatedEntries) + ' 条超长回答' : '')
              + '；当前会话保留最新问答。可导出备份。',
            trimmed,
            bytes: trimmed.bytes,
            limit: MAX_CLIENT_STATE_BYTES,
          });
        }
        return normalized;
      }

      function session(sessionId) {
        const key = String(sessionId);
        let state = sessions.get(key);
        if (state === undefined) {
          const savedV3 = readJson(localKey(key), null);
          let next = savedV3 && savedV3.version === 3 ? normalizeSessionState(savedV3) : null;
          if (next === null) {
            const savedV2 = readJson(STORAGE_SESSION + key, null);
            next = savedV2 ? migrateLegacySession(savedV2) : emptySessionState();
          }
          state = next || emptySessionState();
          sessions.set(key, state);
          writeJson(localKey(key), state);
        }
        return state;
      }

      function mutate(sessionId, updater) {
        const key = String(sessionId);
        const current = session(key);
        let next;
        try {
          next = updater(current);
        } catch (error) {
          return session(key);
        }
        const withRevision = next !== null && next !== undefined && typeof next === 'object' && next.revision === undefined
          ? Object.assign({}, next, { revision: normalizeRevision(current.revision) })
          : next;
        const stored = persist(key, withRevision);
        notify();
        scheduleHostSync(key, stored);
        return stored;
      }

      function adopt(sessionId, state) {
        const normalized = normalizeSessionState(state);
        if (normalized === null) return;
        persist(String(sessionId), normalized);
        notify();
      }

      /* Record the Host revision that a save produced without triggering a new save. */
      function applyHostRevision(sessionId, hostRevision) {
        const key = String(sessionId);
        const current = sessions.get(key);
        if (current === undefined) return;
        const revisionNumber = normalizeRevision(hostRevision);
        if (normalizeRevision(current.revision) === revisionNumber) return;
        const next = Object.assign({}, current, { revision: revisionNumber });
        sessions.set(key, next);
        writeJson(localKey(key), next);
      }

      return {
        revision: () => revision,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        session,
        mutate,
        adopt,
        applyHostRevision,
        ui: () => ui,
        setPersist(issue) {
          ui = Object.assign({}, ui, { persist: issue || null });
          notify();
        },
        clearPersist() {
          if (ui.persist === null) return;
          ui = Object.assign({}, ui, { persist: null });
          notify();
        },
        updateUi(patch) {
          ui = Object.assign({}, ui, patch);
          writeJson(STORAGE_UI, { mode: ui.mode, x: ui.x, y: ui.y, width: ui.width, height: ui.height, zoom: ui.zoom, prefs: ui.prefs });
          notify();
        },
        setContext(text) {
          contextText = typeof text === 'string' ? text : '';
        },
        getContext: () => contextText,
      };
    }

export const store = createStore();

/* Legacy bootstrap: fold old answer-memory records into the selection memory. */
try {
  backfillSelectionMemory();
  void hydrateSelectionMemoryFromHost();
} catch (error) {
  /* memory backfill is best effort */
}
