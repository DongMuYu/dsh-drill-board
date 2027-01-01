/**
 * Pure state-persistence helpers shared by the client store and its tests.
 *
 * These functions never touch localStorage, the DOM or the Host: they take a
 * v3 session state and return plain objects. Keeping them dependency-free makes
 * the conflict-merge and byte-budget rules unit-testable under node:test.
 */

export function normalizeRevision(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function stateByteSize(state) {
  try {
    return new TextEncoder().encode(JSON.stringify(state)).length;
  } catch (error) {
    return 0;
  }
}

/**
 * Entry-id union merge of two v3 session states.
 *
 * `local` wins on duplicate entries/boards (the current window is the one
 * retrying), but remote-only boards/entries are appended so a concurrent
 * writer's answers are never dropped. Entries are re-ordered by `time`.
 */
export function mergeSessionStates(local, remote) {
  const left = local !== null && local !== undefined && typeof local === 'object' ? local : null;
  const right = remote !== null && remote !== undefined && typeof remote === 'object' ? remote : null;
  if (left === null && right === null) return null;
  if (left === null) return right;
  if (right === null) return left;

  const localBoards = Array.isArray(left.boards) ? left.boards.filter(isObject) : [];
  const remoteBoards = Array.isArray(right.boards) ? right.boards.filter(isObject) : [];
  const byId = new Map();
  const order = [];
  for (const board of localBoards) {
    if (!board || typeof board.id !== 'string') continue;
    byId.set(board.id, board);
    order.push(board.id);
  }
  for (const board of remoteBoards) {
    if (!board || typeof board.id !== 'string') continue;
    if (!byId.has(board.id)) order.push(board.id);
    byId.set(board.id, mergeBoard(byId.get(board.id), board));
  }
  const boards = order.map((id) => byId.get(id)).filter(Boolean);
  if (boards.length === 0) return left;

  const ids = new Set(boards.map((board) => board.id));
  const history = [];
  for (const id of [].concat(Array.isArray(left.boardHistory) ? left.boardHistory : [], Array.isArray(right.boardHistory) ? right.boardHistory : [])) {
    if (typeof id === 'string' && ids.has(id) && history.indexOf(id) === -1) history.push(id);
  }
  const activeBoardId = typeof left.activeBoardId === 'string' && ids.has(left.activeBoardId)
    ? left.activeBoardId
    : (typeof right.activeBoardId === 'string' && ids.has(right.activeBoardId) ? right.activeBoardId : boards[0].id);
  return {
    ...left,
    version: 3,
    boards,
    activeBoardId,
    boardHistory: history,
    savedAt: Math.max(numberOrZero(left.savedAt), numberOrZero(right.savedAt)),
    revision: Math.max(normalizeRevision(left.revision), normalizeRevision(right.revision)),
  };
}

function mergeBoard(local, remote) {
  if (local === undefined || local === null) return remote;
  const entries = new Map();
  for (const entry of Array.isArray(remote.entries) ? remote.entries : []) {
    if (isObject(entry) && typeof entry.id === 'string') entries.set(entry.id, entry);
  }
  for (const entry of Array.isArray(local.entries) ? local.entries : []) {
    if (isObject(entry) && typeof entry.id === 'string') entries.set(entry.id, entry);
  }
  const merged = [...entries.values()].sort((a, b) => (numberOrZero(a.time) - numberOrZero(b.time)) || String(a.id).localeCompare(String(b.id)));
  const localAnchor = local.anchor;
  const remoteAnchor = remote.anchor;
  const anchor = localAnchor && localAnchor.kind !== 'none' ? localAnchor : (remoteAnchor && remoteAnchor.kind !== 'none' ? remoteAnchor : (localAnchor || remoteAnchor || { kind: 'none' }));
  return {
    ...remote,
    ...local,
    anchor,
    entries: merged,
    createdAt: Math.min(numberOrZero(local.createdAt), numberOrZero(remote.createdAt)) || numberOrZero(local.createdAt) || numberOrZero(remote.createdAt),
    updatedAt: Math.max(numberOrZero(local.updatedAt), numberOrZero(remote.updatedAt)),
  };
}

function numberOrZero(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function isObject(value) {
  return value !== null && value !== undefined && typeof value === 'object';
}

function clone(state) {
  return JSON.parse(JSON.stringify(state));
}

function entriesOf(board) {
  return Array.isArray(board.entries) ? board.entries : [];
}

function removeThread(board, rootId) {
  const remove = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of entriesOf(board)) {
      if (entry && typeof entry.parentId === 'string' && remove.has(entry.parentId) && !remove.has(entry.id)) {
        remove.add(entry.id);
        changed = true;
      }
    }
  }
  board.entries = entriesOf(board).filter((entry) => !remove.has(entry.id));
  return remove.size;
}

function rootQuestions(board) {
  return entriesOf(board).filter((entry) => entry && entry.role === 'question' && (entry.parentId === null || entry.parentId === undefined || entry.parentId === ''));
}

/**
 * Enforce a UTF-8 byte budget before persisting.
 *
 * Phase 1 removes the oldest whole root threads (oldest first) but always keeps
 * the newest thread of every board, so the visible anchor and latest Q/A
 * survive. Phase 2 halves the longest entry texts. Phase 3 drops the oldest
 * non-active boards. The returned `trimmed` object is what the UI reports.
 */
export function trimStateToBudget(state, maxBytes) {
  const limit = typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : 1.5 * 1024 * 1024;
  const next = clone(state);
  const trimmed = { removedThreads: 0, removedEntries: 0, truncatedEntries: 0, droppedBoards: 0, bytes: stateByteSize(next) };
  if (trimmed.bytes <= limit) return { state: next, trimmed };

  let guard = 0;
  while (stateByteSize(next) > limit && guard < 500) {
    guard += 1;
    const threads = [];
    for (const board of Array.isArray(next.boards) ? next.boards : []) {
      const roots = rootQuestions(board);
      const latest = roots.reduce((best, entry) => (best === null || numberOrZero(entry.time) >= numberOrZero(best.time) ? entry : best), null);
      for (const root of roots) {
        if (latest !== null && root.id === latest.id) continue;
        threads.push({ board, root, time: numberOrZero(root.time) });
      }
    }
    if (threads.length === 0) break;
    threads.sort((a, b) => a.time - b.time);
    const victim = threads[0];
    trimmed.removedEntries += removeThread(victim.board, victim.root.id);
    trimmed.removedThreads += 1;
  }

  guard = 0;
  while (stateByteSize(next) > limit && guard < 200) {
    guard += 1;
    let longest = null;
    for (const board of Array.isArray(next.boards) ? next.boards : []) {
      for (const entry of entriesOf(board)) {
        if (longest === null || (typeof entry.text === 'string' && entry.text.length > (longest.text || '').length)) longest = entry;
      }
    }
    if (longest === null || typeof longest.text !== 'string' || longest.text.length < 200) break;
    longest.text = longest.text.slice(0, Math.max(200, Math.floor(longest.text.length / 2)));
    trimmed.truncatedEntries += 1;
  }

  guard = 0;
  while (stateByteSize(next) > limit && guard < 20) {
    guard += 1;
    const boards = Array.isArray(next.boards) ? next.boards : [];
    if (boards.length <= 1) break;
    let victimIndex = -1;
    for (let index = 0; index < boards.length; index += 1) {
      if (boards[index].id === next.activeBoardId) continue;
      if (victimIndex === -1 || numberOrZero(boards[index].updatedAt) < numberOrZero(boards[victimIndex].updatedAt)) victimIndex = index;
    }
    if (victimIndex === -1) break;
    boards.splice(victimIndex, 1);
    trimmed.droppedBoards += 1;
  }

  trimmed.bytes = stateByteSize(next);
  return { state: next, trimmed };
}
