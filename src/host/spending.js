import path from 'node:path';
import { stateDataDir } from './state.js';
import { readJsonFile, writeJsonFile } from './kg-store.js';

// DeepSeek CNY rate card checked 2026-12-30. DSH separates cache hits from input.
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
const holidays = {
  2026: [[101,103],[215,223],[404,406],[501,505],[619,621],[925,927],[1001,1007]],
  2027: [[101,103],[205,213],[403,405],[501,505],[609,609],[915,915],[1001,1007]],
};
const beijing = time => new Date(time + 8 * 3600000);
const dayKey = time => beijing(time).toISOString().slice(0,10);
const file = () => path.join(stateDataDir(), 'daily-spending.json');
const units = 1e8;
export const limitMessage = '追问板今日预估费用已达限额，请在设置中调整限额或明天再试。';

export function quoteUnits(model, usage, time) {
  const id = String(model).toLowerCase().split('/').pop();
  const rates = /^deepseek-(?:v4(?:[.-]1)?-)?flash(?:-|$)/.test(id) ? [200,4,800]
    : /^deepseek-(?:v4-)?pro(?:-|$)/.test(id) ? [900,30,2700] : null;
  const { inputTokens, cacheReadTokens = 0, outputTokens } = usage || {};
  if (!rates || ![inputTokens, cacheReadTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const date = beijing(time), hour = date.getUTCHours(), day = date.getUTCDay();
  const md = (date.getUTCMonth()+1)*100 + date.getUTCDate();
  const ranges = holidays[date.getUTCFullYear()];
  const work = day >= 1 && day <= 5 && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18));
  if (work && !ranges) return null;
  const peak = work && !ranges.some(([start,end]) => md >= start && md <= end);
  return (inputTokens*rates[0] + cacheReadTokens*rates[1] + outputTokens*rates[2]) / (peak ? 1 : 2);
}

export async function today(time = Date.now()) {
  const day = dayKey(time);
  const data = await readJsonFile(file(), 4096);
  return data?.day === day ? data : { day, amount: 0, unknown: 0 };
}

// Serialize only the short read/modify/write, never the model calls.
let pending = Promise.resolve();
export async function* meteredStream(llm, options) {
  await pending;
  const started = Date.now();
  const settings = await readJsonFile(path.join(stateDataDir(), 'settings.json'), 256 * 1024);
  const limit = Number(settings?.prefs?.dailyLimit);
  if (limit > 0 && (await today(started)).amount >= limit) throw new Error(limitMessage);
  let usage, received = false;
  try {
    for await (const chunk of llm.stream(options)) {
      if (chunk?.type === 'usage') usage = chunk.usage;
      if (chunk?.type === 'text-delta') received = true;
      yield chunk;
    }
  } finally {
    if (usage || received) {
      const cost = quoteUnits(options.model, usage, started);
      pending = pending.then(async () => {
        const data = await today();
        if (cost === null) data.unknown++;
        else data.amount = (Math.round(data.amount * units) + cost) / units;
        await writeJsonFile(file(), data);
      }).catch(error => console.warn('追问板费用记录写入失败', error.message));
      await pending;
    }
  }
}
