import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = await mkdtemp(path.join(tmpdir(), 'drill-board-resources-'));
process.env.DSH_PROFILE_DIR = dir;

const { handleResources, resourcesFile } = await import('../src/host/resources.js');

function request(method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = method;
  req.headers = {};
  req.socket = { remoteAddress: '127.0.0.1' };
  return req;
}

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writableEnded: false,
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = String(value ?? ''); this.writableEnded = true; },
  };
}

async function call(method, body, url) {
  const res = response();
  await handleResources({ webServer: { getOrigin: () => 'http://127.0.0.1:65260' } }, Object.assign(request(method, body), {url}), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}

function record(overrides = {}) {
  return {
    kind: 'qa',
    term: '闭包',
    quote: '闭包会捕获词法作用域',
    question: '闭包是什么？',
    answer: '闭包是函数和其词法环境的组合。',
    sessionId: 'session-a',
    boardId: 'board-a',
    answerId: 'answer-a',
    at: 100,
    ...overrides,
  };
}

test('two independent clients merge into one Host resource store without losing newer answers', async () => {
  const empty = await call('GET');
  assert.equal(empty.status, 200);
  assert.equal(empty.data.ok, true);
  assert.equal(empty.data.records.length, 0);

  const first = await call('POST', { records: [record()] });
  assert.equal(first.status, 200);
  assert.equal(first.data.revision, 1);
  assert.equal(first.data.records.length, 1);
  const filter = url => call('GET', undefined, '/dsh-drill/resources?' + url);
  assert.equal((await filter('sessionId=session-a&kind=qa')).data.records.length, 1);
  assert.equal((await filter('sessionId=session-b')).data.records.length, 0);
  assert.equal((await filter('kind=concept')).data.records.length, 0);
  assert.equal((await filter('sessionId=')).status, 400);

  const second = await call('POST', {
    records: [
      record({ answer: '窗口 B 的新答案', sessionId: 'session-b', boardId: 'board-b', answerId: 'answer-b', at: 200 }),
      record({ term: '词法作用域', question: '解释「词法作用域」', kind: 'concept', answer: '名字绑定的可见范围。', at: 150 }),
    ],
  });
  assert.equal(second.data.revision, 2);
  assert.equal(second.data.records.length, 2);
  assert.equal(second.data.records.find((item) => item.term === '闭包').answer, '窗口 B 的新答案');
  assert.equal(second.data.records.find((item) => item.term === '词法作用域').kind, 'concept');

  const stale = await call('POST', { records: [record({ answer: '旧窗口的旧答案', at: 50 })] });
  assert.equal(stale.data.records.find((item) => item.term === '闭包').answer, '窗口 B 的新答案');
  assert.equal(stale.data.revision, 3);
  const onDisk = JSON.parse(await readFile(resourcesFile(), 'utf8'));
  assert.equal(onDisk.revision, 3);
  assert.equal(onDisk.records.length, 2);

  await rm(dir, { recursive: true, force: true });
});
