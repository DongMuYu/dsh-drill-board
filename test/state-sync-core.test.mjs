import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSessionStates, normalizeRevision, stateByteSize, trimStateToBudget } from '../src/client/state-sync-core.js';

function board(id, entries, extra = {}) {
  return {
    id,
    anchor: { kind: 'none', messageId: null, quote: '', text: '', source: null, at: 0 },
    entries,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

function qa(id, time, text) {
  return [
    { id: 'q-' + id, parentId: null, role: 'question', text: text || ('问题 ' + id), quote: '', time, aborted: false, truncated: false, prompt: '' },
    { id: 'a-' + id, parentId: 'q-' + id, role: 'answer', text: text || ('回答 ' + id), quote: '', time: time + 1, aborted: false, truncated: false, prompt: '' },
  ];
}

function state(boards, revision) {
  return { version: 3, revision, boards, activeBoardId: boards[0].id, boardHistory: [], savedAt: 10 };
}

test('normalizeRevision clamps junk to 0 and floors positives', () => {
  assert.equal(normalizeRevision(undefined), 0);
  assert.equal(normalizeRevision(-3), 0);
  assert.equal(normalizeRevision(4.9), 4);
  assert.equal(normalizeRevision('7'), 0);
});

test('mergeSessionStates unions entries by id instead of overwriting', () => {
  const local = state([board('b1', qa('1', 100))], 3);
  const remote = state([board('b1', qa('2', 200))], 4);
  const merged = mergeSessionStates(local, remote);
  const ids = merged.boards[0].entries.map((entry) => entry.id).sort();
  assert.deepEqual(ids, ['a-1', 'a-2', 'q-1', 'q-2']);
  assert.equal(merged.revision, 4);
  assert.equal(merged.boards.length, 1);
});

test('mergeSessionStates keeps remote-only boards and prefers local anchor', () => {
  const local = state([board('b1', [], { anchor: { kind: 'answer', text: 'local anchor' } })], 1);
  const remote = state([
    board('b1', qa('1', 10), { anchor: { kind: 'answer', text: 'remote anchor' } }),
    board('b2', qa('2', 20)),
  ], 2);
  const merged = mergeSessionStates(local, remote);
  assert.equal(merged.boards.length, 2);
  assert.equal(merged.boards[0].anchor.text, 'local anchor');
  assert.deepEqual(merged.boards.map((item) => item.id), ['b1', 'b2']);
});

test('mergeSessionStates orders entries by time and dedupes identical ids', () => {
  const local = state([board('b1', qa('2', 200).concat(qa('1', 100)))], 1);
  const remote = state([board('b1', qa('1', 100))], 2);
  const merged = mergeSessionStates(local, remote);
  const times = merged.boards[0].entries.map((entry) => entry.time);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.equal(merged.boards[0].entries.filter((entry) => entry.id === 'q-1').length, 1);
});

test('stateByteSize counts UTF-8 bytes, not UTF-16 units', () => {
  const ascii = { text: 'a'.repeat(100) };
  const chinese = { text: '汉'.repeat(100) };
  assert.ok(stateByteSize(chinese) > stateByteSize(ascii) * 2.5);
});

test('trimStateToBudget removes oldest threads first and keeps the newest', () => {
  const oldText = '旧'.repeat(200000);
  const boards = [board('b1', qa('1', 100, oldText).concat(qa('2', 200, '最新问答')))];
  const big = state(boards, 1);
  assert.ok(stateByteSize(big) > 400 * 1024);
  const { state: trimmed, trimmed: report } = trimStateToBudget(big, 200 * 1024);
  assert.ok(report.removedThreads >= 1);
  assert.ok(report.bytes <= 200 * 1024);
  const ids = trimmed.boards[0].entries.map((entry) => entry.id);
  assert.ok(ids.includes('q-2'));
});

test('trimStateToBudget leaves small states untouched', () => {
  const small = state([board('b1', qa('1', 1))], 1);
  const result = trimStateToBudget(small, 1024 * 1024);
  assert.equal(result.trimmed.removedThreads, 0);
  assert.equal(result.trimmed.truncatedEntries, 0);
  assert.deepEqual(result.state, small);
});
