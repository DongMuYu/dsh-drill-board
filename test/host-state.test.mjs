import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'drill-board-state-'));
const homeDir = await mkdtemp(path.join(tmpdir(), 'drill-board-home-'));
process.env.DSH_PROFILE_DIR = dir;
process.env.DSH_HOME = homeDir;

const { saveSessionState, readSessionStateRecord, stateFileFor, backupFileFor, legacyStateFileFor } = await import('../src/host/state.js');
const { MAX_STATE_BYTES } = await import('../src/host/config.js');

function smallState(marker) {
  return {
    version: 3,
    boards: [{
      id: 'b1',
      anchor: { kind: 'none', messageId: null, quote: '', text: '', source: null, at: 0 },
      entries: [{ id: 'q1', parentId: null, role: 'question', text: marker, quote: '', time: 1, aborted: false, truncated: false, prompt: '' }],
      createdAt: 1,
      updatedAt: 1,
    }],
    activeBoardId: 'b1',
    boardHistory: [],
    savedAt: 1,
  };
}

test('first save starts revision at 1 and has no backup', async () => {
  const sessionId = 's-first';
  const result = await saveSessionState(sessionId, smallState('one'), 0);
  assert.equal(result.ok, true);
  assert.equal(result.revision, 1);
  const record = await readSessionStateRecord(sessionId);
  assert.equal(record.revision, 1);
  assert.equal(record.state.boards[0].entries[0].text, 'one');
  await assert.rejects(readFile(backupFileFor(sessionId), 'utf8'), /ENOENT/);
});

test('save with matching baseRevision bumps revision and keeps a .bak copy', async () => {
  const sessionId = 's-second';
  const first = await saveSessionState(sessionId, smallState('one'), 0);
  const second = await saveSessionState(sessionId, smallState('two'), first.revision);
  assert.equal(second.revision, 2);
  assert.equal(second.backedUp, true);
  const backup = JSON.parse(await readFile(backupFileFor(sessionId), 'utf8'));
  assert.equal(backup.revision, 1);
  assert.equal(backup.boards[0].entries[0].text, 'one');
});

test('stale baseRevision returns a conflict with the current state and does not overwrite', async () => {
  const sessionId = 's-conflict';
  const first = await saveSessionState(sessionId, smallState('server'), 0);
  const conflict = await saveSessionState(sessionId, smallState('stale-window'), 0);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.revision, first.revision);
  assert.equal(conflict.state.boards[0].entries[0].text, 'server');
  const record = await readSessionStateRecord(sessionId);
  assert.equal(record.state.boards[0].entries[0].text, 'server');
});

test('legacy save without baseRevision is accepted but still backed up', async () => {
  const sessionId = 's-legacy';
  const first = await saveSessionState(sessionId, smallState('one'), 0);
  const legacy = await saveSessionState(sessionId, smallState('legacy'), undefined);
  assert.equal(legacy.ok, true);
  assert.equal(legacy.revision, first.revision + 1);
  assert.equal(legacy.backedUp, true);
});

test('state over the UTF-8 byte limit is rejected with bytes and limit', async () => {
  const sessionId = 's-huge';
  const state = smallState('x'.repeat(MAX_STATE_BYTES + 1024 * 1024));
  const result = await saveSessionState(sessionId, state, 0);
  assert.equal(result.ok, false);
  assert.equal(result.tooLarge, true);
  assert.ok(result.bytes > MAX_STATE_BYTES);
  assert.equal(result.limit, MAX_STATE_BYTES);
});

test('corrupt state files are reported instead of silently returning null', async () => {
  const sessionId = 's-corrupt';
  await writeFile(stateFileFor(sessionId), '{not json', 'utf8');
  const record = await readSessionStateRecord(sessionId);
  assert.equal(record.state, null);
  assert.equal(record.reason, 'corrupt');
});

test('a session written by the pre-profile location is read and saved into the profile location', async () => {
  const sessionId = 's-legacy-location';
  const legacy = legacyStateFileFor(sessionId);
  assert.notEqual(legacy, stateFileFor(sessionId), 'legacy and profile locations must differ in this test');
  await mkdir(path.dirname(legacy), { recursive: true });
  await writeFile(legacy, JSON.stringify({ ...smallState('from-legacy'), revision: 7 }), 'utf8');

  const record = await readSessionStateRecord(sessionId);
  assert.equal(record.reason, 'ok');
  assert.equal(record.revision, 7);
  assert.equal(record.state.boards[0].entries[0].text, 'from-legacy');

  const saved = await saveSessionState(sessionId, { ...smallState('from-profile'), revision: 7 }, 7);
  assert.equal(saved.ok, true);
  assert.equal(saved.revision, 8);
  const primary = JSON.parse(await readFile(stateFileFor(sessionId), 'utf8'));
  assert.equal(primary.revision, 8);
  assert.equal(primary.boards[0].entries[0].text, 'from-profile');
  assert.equal((await readSessionStateRecord(sessionId)).revision, 8);
});

test('the newer of two readable locations wins after a Host launch-path switch', async () => {
  const sessionId = 's-both-locations';
  const primary = stateFileFor(sessionId);
  const legacy = legacyStateFileFor(sessionId);
  await mkdir(path.dirname(primary), { recursive: true });
  await mkdir(path.dirname(legacy), { recursive: true });
  await writeFile(primary, JSON.stringify({ ...smallState('older-primary'), revision: 3 }), 'utf8');
  await writeFile(legacy, JSON.stringify({ ...smallState('newer-legacy'), revision: 9 }), 'utf8');
  const record = await readSessionStateRecord(sessionId);
  assert.equal(record.revision, 9);
  assert.equal(record.state.boards[0].entries[0].text, 'newer-legacy');
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(homeDir, { recursive: true, force: true });
});
