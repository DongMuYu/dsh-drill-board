import { meteredStream, limitMessage } from './spending.js';
import { KG_MAX_CONTENT_CHARS, KG_QUEUE_LIMIT } from './config.js';
import { allowRate, guardConnection, readBody, sanitizeCitationSource, sendJson } from './http.js';
import { readKgDeleted, readJsonFile, kgEmptyGraph, kgFile, readKgBudget, readKgConfig, readKgGraph, readKgQueue, withKgLock, writeJsonFile, writeKgQueue, sanitizeRevision } from './kg-store.js';

/* In-memory guards. They survive a failed file write, which is the case that
 * used to turn a broken last-job.json into a paid call every 60 seconds. */
let kgRunning = false;
let lastPaidAttemptAt = 0;
const runRate = new Map();

export function kgLastAttemptAt() {
  return lastPaidAttemptAt;
}

/* ====================================================================== *
 * Knowledge-graph auto ingest: queue selection Q&A pairs, then extract   *
 * concepts with the configured model in the background (or on demand).   *
 * ====================================================================== */


export const KG_EXTRACT_PROMPT = '你是知识图谱整理助手。阅读下面的问答记录，抽取其中确实被解释或使用的概念及其关系。只输出一行严格 JSON（不要 markdown 代码块、不要解释、不要换行）：{"concepts":[{"name":"概念名","aliases":["别名"],"definition":"一句话定义","keyPoints":["要点"],"relations":[{"to":"另一个概念名","type":"related|prerequisite|contrast|partOf|appliedIn|causal","confidence":0.8}]}]}。最多 6 个概念，定义不超过 60 字；没有可抽取的就输出 {"concepts":[]}。\n\n问答记录：\n';

export const KG_EXTRACT_RETRY_PROMPT = '只输出一行 JSON，不要任何其他文字：{"concepts":[{"name":"概念名","definition":"一句话定义"}]}。最多 4 个概念。内容：\n';

export function kgHash(text) {
  let hash = 5381;
  const value = String(text === undefined || text === null ? '' : text);
  for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

export function normalizeKgQueueItem(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const question = typeof raw.question === 'string' ? raw.question.trim().slice(0, 2000) : '';
  const answer = typeof raw.answer === 'string' ? raw.answer.trim().slice(0, 6000) : '';
  if (question.length < 2 || answer.length < 2) return null;
  const quote = typeof raw.quote === 'string' ? raw.quote.trim().slice(0, 4000) : '';
  const term = typeof raw.term === 'string' ? raw.term.trim().slice(0, 240) : '';
  const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId.trim().slice(0, 200) : '';
  const source = sanitizeCitationSource(raw.source);
  const at = typeof raw.at === 'number' && Number.isFinite(raw.at) ? raw.at : Date.now();
  const key = kgHash([sessionId, question, quote].join('\u0000'));
  return {
    id: 'kgi_' + key,
    key,
    at,
    question,
    answer,
    quote,
    term,
    sessionId,
    source,
  };
}

export function kgToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

export function scheduleTimeMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof value === 'string' ? value.trim() : '');
  return match === null ? 5 * 60 : Number(match[1]) * 60 + Number(match[2]);
}

/** Local (or configured IANA-zone) day key and minutes for the daily schedule. */

export function scheduleParts(date, timeZone) {
  const zone = typeof timeZone === 'string' ? timeZone.trim() : '';
  const local = () => {
    const pad = (value) => String(value).padStart(2, '0');
    return {
      day: date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()),
      minutes: date.getHours() * 60 + date.getMinutes(),
    };
  };
  if (zone === '' || zone === 'local') return local();
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const values = {};
    for (const part of formatter.formatToParts(date)) values[part.type] = part.value;
    const hour = Number(values.hour) % 24;
    return {
      day: values.year + '-' + values.month + '-' + values.day,
      minutes: hour * 60 + Number(values.minute),
    };
  } catch (error) {
    return local();
  }
}

/** Whether the configured daily run is due and has not run for that local day. */

export function dailyScheduleDue(config, date, lastDailyDay) {
  const parts = scheduleParts(date instanceof Date ? date : new Date(), config && config.schedule ? config.schedule.timeZone : 'local');
  const target = scheduleTimeMinutes(config && config.schedule ? config.schedule.time : '05:00');
  return {
    due: parts.minutes >= target && lastDailyDay !== parts.day,
    day: parts.day,
    minutes: parts.minutes,
    target,
  };
}

export function kgNormalizeKey(name) {
  return String(name === undefined || name === null ? '' : name).trim().toLowerCase().replace(/\s+/g, ' ');
}

export const KG_STOP_NAMES = new Set([
  '问题', '回答', '内容', '对话', '追问', '概念', '总结', '分析', '定义', '示例', '注意',
  '结论', '原因', '方法', '过程', '结果', '如下', '以下', '其中', '这里', '所以', '因此',
  '作用', '特点', '区别', '联系', '应用', '原理', '步骤', '概述', '简介', '补充', '说明',
]);

export function kgCleanName(raw) {
  let name = String(raw === undefined || raw === null ? '' : raw).trim();
  name = name.replace(/^[\s"'“”‘’`（(【\[\-]+/, '').replace(/[\s"'“”‘’`）)】\]。，、：:；;]+$/, '').trim();
  if (name.length < 2 || name.length > 40) return '';
  if (!/[\p{L}]/u.test(name)) return '';
  if (KG_STOP_NAMES.has(name)) return '';
  return name;
}

export function parseKgExtraction(text) {
  const raw = String(text === undefined || text === null ? '' : text).trim();
  if (raw === '') return null;
  const fenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(fenced.slice(start, end + 1));
      if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.concepts)) return parsed;
    } catch (error) {
      /* salvage below */
    }
  }
  const salvaged = [];
  const pattern = /"name"\s*:\s*"((?:[^"\\]|\\.){1,80})"[\s\S]{0,400}?"definition"\s*:\s*"((?:[^"\\]|\\.){0,300})"/g;
  let match = pattern.exec(fenced);
  while (match !== null && salvaged.length < 6) {
    let name = match[1];
    let definition = match[2];
    try { name = JSON.parse('"' + name + '"'); } catch (error) { /* keep raw */ }
    try { definition = JSON.parse('"' + definition + '"'); } catch (error) { /* keep raw */ }
    if (name.trim() !== '') salvaged.push({ name: name.trim(), definition: definition.trim() });
    match = pattern.exec(fenced);
  }
  return salvaged.length === 0 ? null : { concepts: salvaged, salvaged: true };
}

export function buildKgContent(items) {
  const lines = [];
  let used = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    let location = '';
    if (item.source !== null && item.source !== undefined) {
      if (item.source.kind === 'document') {
        location = [item.source.title, item.source.page === undefined ? '' : '第' + item.source.page + '页'].filter((value) => value !== '').join(' ');
      } else if (item.source.kind === 'chat' && item.source.turn !== undefined) {
        location = '会话第' + item.source.turn + '轮';
      }
    }
    const header = '[' + String(index + 1) + ']' + (location === '' ? '' : '（' + location + '）');
    const body = '问：' + item.question.slice(0, 1200) + '\n答：' + item.answer.slice(0, 2600);
    if (used + header.length + body.length > KG_MAX_CONTENT_CHARS) break;
    lines.push(header + body);
    used += header.length + body.length;
  }
  return lines.join('\n\n');
}

export async function callKgModel(ctx, route, prompt, maxTokens, signal) {
  const llm = ctx.get('llm');
  if (llm === null || llm === undefined || typeof llm.stream !== 'function') throw new Error('LLM 服务不可用');
  let text = '';
  let usage = null;
  let failure = '';
  const stream = meteredStream(llm, {
    provider: route.provider,
    model: route.model,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    maxTokens,
    temperature: 0.2,
    signal,
  });
  for await (const chunk of stream) {
    if (chunk === null || chunk === undefined || typeof chunk !== 'object') continue;
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
    else if (chunk.type === 'usage' && chunk.usage !== null && typeof chunk.usage === 'object') usage = chunk.usage;
    else if (chunk.type === 'finish') {
      const reason = chunk.reason;
      if (reason !== null && reason !== undefined && typeof reason === 'object' && (reason.kind === 'error' || reason.kind === 'aborted')) {
        failure = reason.failure !== null && reason.failure !== undefined && typeof reason.failure.message === 'string' ? reason.failure.message : '模型调用失败';
      }
    }
  }
  if (failure !== '') throw new Error(failure);
  return { text, usage };
}

export function kgCandidates(ctx, preferred) {
  const candidates = [];
  const seen = new Set();
  const add = (provider, model) => {
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return;
    const key = provider + '/' + model;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ provider, model });
  };
  if (preferred !== null && preferred !== undefined) add(preferred.provider, preferred.name);
  add('deepseek-account', 'deepseek-flash');
  add('deepseek-official', 'deepseek-flash');
  try {
    const defaults = ctx.get('agentDefaultModel');
    const selection = defaults !== null && defaults !== undefined && typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : null;
    if (selection !== null && selection !== undefined) add(selection.provider, selection.model);
  } catch (error) {
    /* ignore */
  }
  return candidates;
}

export async function mergeKgExtraction(graph, extraction, items, sourceMeta, deletedKeys) {
  const next = graph !== null && graph !== undefined && graph.version === 1 ? graph : kgEmptyGraph();
  const tombstoned = deletedKeys instanceof Set ? deletedKeys : new Set();
  next.groups = Array.isArray(next.groups) ? next.groups : [];
  next.concepts = Array.isArray(next.concepts) ? next.concepts : [];
  next.edges = Array.isArray(next.edges) ? next.edges : [];
  // Summaries are written by the client-side "今日脉络" flow. Background concept
  // extraction must preserve them instead of replacing the graph with a
  // concept-only shape on an older graph file.
  next.summaries = Array.isArray(next.summaries) ? next.summaries : [];
  // Drop concepts the user deleted; otherwise an automatic run resurrects them.
  const alive = [];
  for (const concept of next.concepts) {
    if (concept === null || concept === undefined || typeof concept !== 'object') continue;
    if (tombstoned.has(kgNormalizeKey(concept.name))) continue;
    if (Array.isArray(concept.aliases) && concept.aliases.some((alias) => tombstoned.has(kgNormalizeKey(alias)))) continue;
    alive.push(concept);
  }
  const aliveIds = new Set(alive.map((concept) => concept.id));
  next.concepts = alive;
  next.edges = (Array.isArray(next.edges) ? next.edges : []).filter((edge) => edge && aliveIds.has(edge.from) && aliveIds.has(edge.to));
  const group = sourceMeta;
  if (!next.groups.some((item) => item.id === group.id)) next.groups.push(group);
  const byKey = new Map(next.concepts.map((item) => [kgNormalizeKey(item.name), item]));
  const touched = [];
  const incoming = extraction !== null && extraction !== undefined && Array.isArray(extraction.concepts) ? extraction.concepts : [];
  for (const raw of incoming) {
    if (raw === null || raw === undefined || typeof raw !== 'object') continue;
    const name = kgCleanName(raw.name);
    if (name === '') continue;
    if (tombstoned.has(kgNormalizeKey(name))) continue;
    const key = kgNormalizeKey(name);
    let concept = byKey.get(key) || null;
    if (concept === null) {
      for (const item of next.concepts) {
        if (Array.isArray(item.aliases) && item.aliases.some((alias) => kgNormalizeKey(alias) === key)) {
          concept = item;
          break;
        }
      }
    }
    if (concept === null) {
      concept = {
        id: 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
        name,
        aliases: [],
        definition: '',
        keyPoints: [],
        groupIds: [],
        status: 'candidate',
        confidence: 0.6,
        sourceRefs: [],
        revision: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      next.concepts.push(concept);
      byKey.set(key, concept);
    }
    if (typeof raw.definition === 'string' && raw.definition.trim() !== '') concept.definition = raw.definition.trim().slice(0, 600);
    if (Array.isArray(raw.keyPoints)) concept.keyPoints = raw.keyPoints.filter((point) => typeof point === 'string' && point.trim() !== '').slice(0, 8);
    if (Array.isArray(raw.aliases)) concept.aliases = raw.aliases.filter((alias) => typeof alias === 'string' && alias.trim() !== '').slice(0, 6);
    if (!Array.isArray(concept.groupIds)) concept.groupIds = [];
    if (concept.groupIds.indexOf(group.id) === -1) concept.groupIds.push(group.id);
    if (!Array.isArray(concept.sourceRefs)) concept.sourceRefs = [];
    const names = [concept.name].concat(Array.isArray(concept.aliases) ? concept.aliases : []).map((item) => kgNormalizeKey(item)).filter((item) => item !== '');
    let matched = false;
    for (const item of items) {
      const haystack = (item.quote + '\n' + item.question + '\n' + item.answer).toLowerCase();
      if (!names.some((candidate) => candidate !== '' && haystack.indexOf(candidate) !== -1)) continue;
      matched = true;
      const refKey = ['auto', item.sessionId, item.quote, item.question].join('|');
      if (!concept.sourceRefs.some((ref) => ['auto', ref.sessionId, ref.quote, ref.question].join('|') === refKey)) {
        concept.sourceRefs.push({
          kind: 'auto',
          sessionId: item.sessionId || null,
          quote: item.quote.slice(0, 300),
          question: item.question.slice(0, 200),
          source: item.source,
          at: item.at,
        });
      }
      if (concept.sourceRefs.length >= 6) break;
    }
    if (!matched && items.length > 0) {
      let best = null;
      let bestScore = 0;
      const tokens = names.filter((name) => name.length >= 2);
      for (const item of items) {
        const haystack = (item.quote + '\n' + item.question + '\n' + item.answer).toLowerCase();
        let score = 0;
        for (const token of tokens) {
          let from = 0;
          while (true) {
            const index = haystack.indexOf(token, from);
            if (index === -1) break;
            score += Math.min(8, token.length);
            from = index + token.length;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          best = item;
        }
      }
      if (best !== null && bestScore >= 2) {
        const refKey = ['auto', best.sessionId, best.quote, best.question].join('|');
        if (!concept.sourceRefs.some((ref) => ['auto', ref.sessionId, ref.quote, ref.question].join('|') === refKey)) {
          concept.sourceRefs.push({
            kind: 'auto',
            sessionId: best.sessionId || null,
            quote: best.quote.slice(0, 300),
            question: best.question.slice(0, 200),
            source: best.source,
            at: best.at,
          });
        }
      }
    }
    concept.revision = (typeof concept.revision === 'number' ? concept.revision : 1) + 1;
    concept.updatedAt = Date.now();
    touched.push({ concept, raw });
  }
  const RELATION_TYPES = ['related', 'prerequisite', 'contrast', 'partOf', 'appliedIn', 'causal'];
  for (const item of touched) {
    const relations = Array.isArray(item.raw.relations) ? item.raw.relations : [];
    for (const relation of relations) {
      if (relation === null || relation === undefined || typeof relation !== 'object') continue;
      const target = byKey.get(kgNormalizeKey(relation.to));
      if (target === undefined || target === null || target.id === item.concept.id) continue;
      const type = RELATION_TYPES.indexOf(relation.type) === -1 ? 'related' : relation.type;
      const confidence = typeof relation.confidence === 'number' && Number.isFinite(relation.confidence)
        ? Math.min(1, Math.max(0, relation.confidence))
        : 0.6;
      const existing = next.edges.find((edge) => edge.from === item.concept.id && edge.to === target.id && edge.type === type);
      if (existing !== undefined) {
        existing.confidence = Math.max(typeof existing.confidence === 'number' ? existing.confidence : 0, confidence);
      } else {
        next.edges.push({
          id: 'e_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
          from: item.concept.id,
          to: target.id,
          type,
          confidence,
          evidence: [{ sessionId: null, date: group.date }],
        });
      }
    }
  }
  next.updatedAt = Date.now();
  if (next.concepts.length > 2000) next.concepts = next.concepts.slice(-2000);
  if (next.edges.length > 5000) next.edges = next.edges.slice(-5000);
  return next;
}

export async function runKgExtraction(ctx, options) {
  const settings = options !== null && options !== undefined ? options : {};
  if (kgRunning) return { ok: false, busy: true, error: '整理任务已在运行', skipped: 'busy' };
  kgRunning = true;
  try {
    return await withKgLock(async () => {
      const config = await readKgConfig();
      const queue = await readKgQueue();
      if (queue.length === 0) return { ok: true, skipped: 'empty', pending: 0 };
      const batchSize = Math.min(queue.length, config.ingest.maxPerRun, 12);
      const batch = queue.slice(0, batchSize);
      const budget = await readKgBudget();
      if (budget.inputTokens >= config.budget.maxInputTokens) return { ok: true, skipped: 'input-budget', pending: queue.length };
      if (budget.outputTokens >= config.budget.maxOutputTokens) return { ok: true, skipped: 'output-budget', pending: queue.length };
      if (budget.cny >= config.budget.dailyCny) return { ok: true, skipped: 'cny-budget', pending: queue.length };
      const content = buildKgContent(batch);
      if (content === '') return { ok: true, skipped: 'empty-content', pending: queue.length };
      const candidates = kgCandidates(ctx, settings.model !== undefined ? settings.model : (config.model ? { provider: config.model.provider, name: config.model.name } : null));
      const controller = new AbortController();
      let parsed = null;
      let lastError = '';
      let usedRoute = null;
      let usage = null;
      const attempted = [];
      lastPaidAttemptAt = Date.now();
      for (const route of candidates) {
        for (const attempt of [{ prompt: KG_EXTRACT_PROMPT, text: content }, { prompt: KG_EXTRACT_RETRY_PROMPT, text: content.slice(0, 3000) }]) {
          try {
            const result = await callKgModel(ctx, route, attempt.prompt + attempt.text, Math.min(config.budget.maxOutputTokens - budget.outputTokens, 900), controller.signal);
            usedRoute = route;
            if (result.usage !== null && result.usage !== undefined) {
              usage = {
                inputTokens: typeof result.usage.inputTokens === 'number' ? result.usage.inputTokens : 0,
                outputTokens: typeof result.usage.outputTokens === 'number' ? result.usage.outputTokens : 0,
              };
            }
            parsed = parseKgExtraction(result.text);
            if (parsed !== null) break;
            lastError = '模型没有返回可解析的概念 JSON';
            attempted.push({ provider: route.provider, model: route.model, error: lastError });
          } catch (error) {
            if (error?.message === limitMessage) return { ok: false, error: limitMessage };
            lastError = error !== null && error !== undefined && typeof error.message === 'string' ? error.message : String(error);
            attempted.push({ provider: route.provider, model: route.model, error: lastError });
          }
        }
        if (parsed !== null) break;
      }
      const inputTokens = usage !== null ? usage.inputTokens : Math.round(content.length / 2);
      const outputTokens = usage !== null ? usage.outputTokens : 0;
      budget.inputTokens += inputTokens;
      budget.outputTokens += outputTokens;
      budget.cny += inputTokens * 0.000002 + outputTokens * 0.000008;
      budget.runs += 1;
      try {
        await writeJsonFile(kgFile('budget.json'), budget);
      } catch (error) {
        // Fail closed: without a durable budget record another automatic pass
        // could spend again. The in-memory attempt stamp throttles the tick.
        return { ok: false, error: '预算写入失败，已暂停本轮整理', skipped: 'budget-write-failed', pending: queue.length };
      }
      if (parsed === null) {
        const job = {
          date: kgToday(),
          status: 'error',
          at: Date.now(),
          manual: settings.manual === true,
          error: lastError,
          pending: queue.length,
          model: usedRoute,
          attempted,
        };
        await writeJsonFile(kgFile('last-job.json'), job).catch(() => {});
        return { ok: false, error: lastError, pending: queue.length, skipped: 'error', attempted };
      }
      const graph = await readKgGraph();
      const deleted = await readKgDeleted();
      const today = kgToday();
      const group = { id: 'g_auto_' + today, kind: 'auto', title: '自动沉淀 · ' + today, sessionId: null, boardId: null, date: today };
      const merged = mergeKgExtraction(graph, parsed, batch, group, deleted.keys);
      merged.revision = sanitizeRevision(graph.revision) + 1;
      merged.updatedAt = Date.now();
      await writeJsonFile(kgFile('graph.json'), merged);
      const remaining = queue.slice(batch.length);
      await writeKgQueue(remaining);
      const concepts = Array.isArray(parsed.concepts) ? parsed.concepts.length : 0;
      const job = {
        date: today,
        status: 'done',
        at: Date.now(),
        manual: settings.manual === true,
        model: usedRoute,
        attempted,
        itemsProcessed: batch.length,
        newConcepts: concepts,
        pending: remaining.length,
        usage: { inputTokens, outputTokens },
      };
      await writeJsonFile(kgFile('last-job.json'), job).catch(() => {});
      return { ok: true, ...job, pending: remaining.length, concepts };
    });
  } finally {
    kgRunning = false;
  }
}

export async function handleKgIngest(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'POST 请求' });
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(req, 2 * 1024 * 1024));
  } catch (error) {
    sendJson(res, error instanceof SyntaxError ? 400 : 413, { ok: false, error: '请求内容无效或过大' });
    return;
  }
  const rawItems = payload !== null && payload !== undefined && Array.isArray(payload.items)
    ? payload.items
    : (payload !== null && payload !== undefined && typeof payload === 'object' ? [payload] : []);
  const config = await readKgConfig();
  const excluded = new Set(Array.isArray(config.scope.excludeSessionIds) ? config.scope.excludeSessionIds : []);
  // excluded sessions must not enter the pending queue at all.
  const incoming = rawItems.map(normalizeKgQueueItem).filter((item) => item !== null && !excluded.has(item.sessionId));
  if (incoming.length === 0) {
    sendJson(res, 200, { ok: true, added: 0, pending: (await readKgQueue()).length });
    return;
  }
  try {
    // queue read-modify-write is serialized with extraction and saves.
    const result = await withKgLock(async () => {
      const queue = await readKgQueue();
      const seen = new Set(queue.map((item) => item.key));
      let added = 0;
      for (const item of incoming) {
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        queue.push(item);
        added += 1;
      }
      await writeKgQueue(queue);
      return { added, pending: Math.min(queue.length, KG_QUEUE_LIMIT) };
    });
    sendJson(res, 200, { ok: true, added: result.added, pending: result.pending });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: '写入待沉淀队列失败' });
  }
}

export async function handleKgQueue(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'GET 请求' });
    return;
  }
  try {
    const queue = await readKgQueue();
    const lastJob = await readJsonFile(kgFile('last-job.json'), 1024 * 1024);
    sendJson(res, 200, {
      ok: true,
      pending: queue.length,
      items: queue.slice(-10).map((item) => ({
        id: item.id,
        at: item.at,
        question: item.question.slice(0, 200),
        sessionId: item.sessionId,
      })),
      lastJob: lastJob === undefined ? null : lastJob,
    });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: '读取待沉淀队列失败' });
  }
}

export async function handleKgRun(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'POST 请求' });
    return;
  }
  if (!allowRate(res, 'kg-run', 5000, runRate)) return;
  let payload = null;
  try {
    const text = await readBody(req, 64 * 1024);
    payload = text.trim() === '' ? null : JSON.parse(text);
  } catch (error) {
    payload = null;
  }
  const model = payload !== null && payload !== undefined && payload.model !== null && typeof payload.model === 'object'
    && typeof payload.model.provider === 'string' && typeof payload.model.name === 'string'
    ? { provider: payload.model.provider, name: payload.model.name }
    : undefined;
  try {
    const result = await runKgExtraction(ctx, { manual: true, model });
    if (result.busy === true) {
      sendJson(res, 409, result);
      return;
    }
    sendJson(res, result.ok === true ? 200 : 502, result);
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error !== null && error !== undefined && typeof error.message === 'string' ? error.message : '沉淀失败' });
  }
}
