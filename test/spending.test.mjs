import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { quoteUnits, meteredStream, today, limitMessage } from '../src/host/spending.js';
import { writeDrillSettings } from '../src/host/settings.js';

const usage = { inputTokens: 100, cacheReadTokens: 50, outputTokens: 10 };
const at = date => Date.parse(date + ':00+08:00');

test('Beijing peak edges, holiday, cache hits and legacy Flash alias', () => {
  for (const [hour, peak] of [['08',false],['09',true],['12',false],['14',true],['18',false]]) {
    assert.equal(quoteUnits('deepseek-v4-flash', usage, at('2026-12-30T'+hour+':00')), peak ? 28200 : 14100);
  }
  assert.equal(quoteUnits('deepseek-v4-pro', usage, at('2026-10-01T10:00')),59250);
  assert.equal(quoteUnits('deepseek-v4.1-flash', usage, at('2026-12-26T10:00')),14100);
  assert.equal(quoteUnits('other', usage, Date.now()),null);
});

test('shared daily total, concurrent completions, missing usage, next-request limit and reset', async t => {
  const dir = await mkdtemp(path.join(tmpdir(),'drill-cost-'));
  const original = process.env.DSH_PROFILE_DIR;
  process.env.DSH_PROFILE_DIR = dir;
  t.after(async () => {
    if (original === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = original;
    await rm(dir, { recursive: true });
  });
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-30T23:59') });
  let calls = 0;
  async function run(model='deepseek-flash') {
    const service = { async *stream() {
      calls++;
      yield { type: 'text-delta', text: '回答' };
      if (model) {
        yield { type:'usage', usage };
        yield { type:'usage', usage };
      }
    }};
    for await (const chunk of meteredStream(service,{ model })) assert.ok(chunk.type);
  }
  await Promise.all([run(),run(),run(''),run('unknown')]);
  assert.deepEqual(await today(), {day:'2026-12-30',amount:0.000282,unknown:2});
  await writeDrillSettings({prefs:{dailyLimit:0.000282}});
  await assert.rejects(run(), { message:limitMessage });
  assert.equal(calls,4);
  t.mock.timers.tick(60000);
  await run();
  assert.deepEqual(await today(), {day:'2026-12-31',amount:0.000141,unknown:0});
});
