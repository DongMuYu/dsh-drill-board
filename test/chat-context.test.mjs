import assert from 'node:assert/strict';
import test from 'node:test';
import { buildContext, messageText } from '../src/client/util.js';

const answer = (id, text) => ({ kind: 'assistant-step', data: {
  finalNode: { messageId: id }, blocks: [{ kind: 'text', text }],
} });

test('context stops at six visible non-empty messages and keeps chronological order', () => {
  const order = Array.from({ length: 5000 }, (_, i) => i);
  let reads = 0;
  const nodes = { get(i) {
    reads++;
    if (i === 4998) return { ...answer(i, 'hidden'), visibility: 'hidden' };
    if (i === 4997) return answer(i, ' ');
    if (i === 4996) return { kind: 'user', data: { content: [{ type: 'text', text: '问题' }] } };
    return answer(i, String(i));
  } };
  assert.equal(buildContext({ order, nodes }), ['助手：4992','助手：4993','助手：4994','助手：4995','用户：问题','助手：4999'].join('\n\n'));
  assert.equal(reads, 8);
});

test('pin position follows fresh text, reordered history and missing answers', () => {
  const rows = [answer('a', 'first'), answer('b', 'second')];
  let reads = 0;
  const snapshot = { order: [0, 1], nodes: { get(i) { reads++; return rows[i]; } } };
  const pos = { current: null };
  assert.equal(messageText(snapshot, 'b', pos), 'second');
  rows[1] = answer('b', 'updated');
  reads = 0;
  assert.equal(messageText(snapshot, 'b', pos), 'updated');
  assert.equal(reads, 1);
  snapshot.order.reverse();
  assert.equal(messageText(snapshot, 'b', pos), 'updated');
  snapshot.order.shift();
  assert.equal(messageText(snapshot, 'b', pos), '');
});
