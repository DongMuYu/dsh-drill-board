import { meteredStream, limitMessage } from './spending.js';
import { MAX_ANSWER_TOKENS, MAX_CONTEXT_CHARS, MAX_QUESTION_CHARS, MAX_QUOTE_CHARS, SYSTEM_PROMPT } from './config.js';
import { guardConnection, readBody, sanitizeCitationSource, sendJson, trimText } from './http.js';

export function buildPrompt(payload) {
  const question = trimText(payload.question, MAX_QUESTION_CHARS);
  const quote = trimText(payload.quote, MAX_QUOTE_CHARS);
  const context = trimText(payload.context, MAX_CONTEXT_CHARS);
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : '';
  const parts = [];
  if (context !== '') parts.push('【当前会话/追问板的上下文（用户划词的来源）】\n' + context);
  if (quote !== '') parts.push('【用户选中的文字（摘自上面的上下文）】\n' + quote);
  const source = sanitizeCitationSource(payload.source);
  if (source !== null) {
    const lines = ['【引用出处（可用于定位原文位置，只使用这里给出的信息，不要杜撰路径、页码或消息 id）】'];
    if (source.kind === 'document') {
      lines.push('来源类型：文档');
      if (source.title !== undefined) lines.push('文件：' + source.title);
      if (source.path !== undefined) lines.push('路径：' + source.path);
      if (source.address !== undefined) lines.push('资源地址：' + source.address);
      if (source.page !== undefined) lines.push('页码：第 ' + source.page + ' 页');
      if (source.pageText !== undefined) lines.push('该页原文（供核对引用）：' + source.pageText);
    } else {
      lines.push('来源类型：会话消息');
      if (sessionId !== '') lines.push('会话：' + sessionId);
      if (source.turn !== undefined) lines.push('轮次：第 ' + source.turn + ' 轮');
      if (source.nodeKey !== undefined) lines.push('消息节点：' + source.nodeKey);
      if (source.messageId !== undefined) lines.push('消息 id：' + source.messageId);
    }
    parts.push(lines.join('\n'));
    parts.push('回答时可以结合【引用出处】说明原文位置（例如文件名与页码、或会话轮次），但只依据给出的出处信息，不要编造位置。');
  }
  parts.push('【用户的问题】\n' + question);
  parts.push('如果是问"这是什么/含义/概念"，先把这个概念本身解释清楚，不要为了关联而强行展开上下文；其他问题再结合上下文回答。');
  parts.push('如果要举例，请用最小的具体数值算例并按常规通用方法逐步计算；不要用奇异特殊情况、特殊构造或特判代替常规方法。');
  return parts.join('\n\n');
}

/** Parses and validates the ask payload. Returns undefined after answering. */

export async function readAskPayload(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (error) {
    sendJson(res, error instanceof SyntaxError ? 400 : 413, { ok: false, error: '请求内容无效或过大' });
    return undefined;
  }
  if (payload === null || typeof payload !== 'object') {
    sendJson(res, 400, { ok: false, error: '请求内容无效' });
    return undefined;
  }
  const question = trimText(payload.question, MAX_QUESTION_CHARS);
  if (question === '') {
    sendJson(res, 400, { ok: false, error: '问题为空' });
    return undefined;
  }
  let model;
  if (payload.model !== null && payload.model !== undefined && typeof payload.model === 'object' && !Array.isArray(payload.model)) {
    const provider = trimText(payload.model.provider, 120);
    const name = trimText(payload.model.model, 200);
    if (provider !== '' && name !== '') model = { provider, model: name };
  }
  return {
    question,
    quote: trimText(payload.quote, MAX_QUOTE_CHARS),
    context: trimText(payload.context, MAX_CONTEXT_CHARS),
    sessionId: trimText(payload.sessionId, 200),
    model,
    source: sanitizeCitationSource(payload.source),
    history: Array.isArray(payload.history)
      ? payload.history
        .filter((item) => item !== null && item !== undefined && typeof item === 'object' && (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string' && item.text.trim() !== '')
        .slice(-10)
        .map((item) => ({ role: item.role, text: trimText(item.text, 12000) }))
      : [],
  };
}

/** Resolve the ordered model candidates for one inline answer. */

/**
 * Read the host's routable model catalog.
 *
 * Prefer `modelController.catalog()`. Fall back to
 * `sessionController.modelCatalog()` for hosts exposing only the older
 * service. Returns undefined when neither service is mounted.
 */
export async function readModelCatalog(ctx, signal) {
  let service;
  try {
    service = ctx.get('modelController');
  } catch (error) {
    service = undefined;
  }
  if (service !== undefined && service !== null && typeof service.catalog === 'function') {
    return service.catalog(signal);
  }
  try {
    service = ctx.get('sessionController');
  } catch (error) {
    service = undefined;
  }
  if (service !== undefined && service !== null && typeof service.modelCatalog === 'function') {
    return service.modelCatalog(signal);
  }
  return undefined;
}

export async function resolveSelections(ctx, sessionId, preferred, signal) {
  const candidates = [];
  const seen = new Set();
  function add(selection) {
    if (selection === null || typeof selection !== 'object') return;
    if (typeof selection.provider !== 'string' || selection.provider === '') return;
    if (typeof selection.model !== 'string' || selection.model === '') return;
    const key = selection.provider + '/' + selection.model;
    if (seen.has(key)) return;
    seen.add(key);
    const candidate = { provider: selection.provider, model: selection.model };
    if (typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== '') candidate.reasoningEffort = selection.reasoningEffort;
    candidates.push(candidate);
  }
  if (preferred !== null && preferred !== undefined) add(preferred);
  const controller = ctx.get('sessionController');

  // 1. The model this conversation itself selected, when known.
  if (sessionId !== undefined && controller !== undefined && typeof controller.projections === 'function') {
    try {
      const readSignal = signal !== undefined && signal !== null
        ? signal
        : (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(5000) : undefined);
      const projections = await controller.projections({ sessionId }, readSignal);
      const value = projections !== null && projections !== undefined && projections.values !== null && projections.values !== undefined
        ? projections.values.modelSelection
        : undefined;
      if (value !== null && typeof value === 'object') add({ provider: value.provider, model: value.model, reasoningEffort: value.reasoningEffort });
    } catch (error) {
      /* fall back to the deployment default */
    }
  }

  // 2. The deployment default selection.
  const defaults = ctx.get('agentDefaultModel');
  if (defaults !== undefined && typeof defaults.currentSelection === 'function') {
    try {
      add(defaults.currentSelection());
    } catch (error) {
      /* ignore */
    }
  }

  // 3. A routable catalog fallback, preferring the DeepSeek account route.
  try {
    const catalog = await readModelCatalog(ctx, signal);
    if (catalog !== null && typeof catalog === 'object') {
      add(catalog.default);
      const groups = Array.isArray(catalog.groups) ? catalog.groups : [];
      const deepseek = groups.filter((group) => /deepseek/i.test(String(group.id)));
      const others = groups.filter((group) => !/deepseek/i.test(String(group.id)));
      for (const group of deepseek.concat(others)) {
        const models = Array.isArray(group.models) ? group.models : [];
        for (const model of models) if (/deepseek/i.test(String(model.id))) add({ provider: group.id, model: model.id });
      }
      for (const group of deepseek.concat(others)) {
        const models = Array.isArray(group.models) ? group.models : [];
        for (const model of models) add({ provider: group.id, model: model.id });
      }
    }
  } catch (error) {
    /* ignore catalog failures */
  }
  return candidates;
}

export function selectionLabel(selection) {
  return String(selection.provider) + '/' + String(selection.model);
}

/** Stream one attempt with one selection, collecting text and the terminal failure. */

export async function streamOnce(ctx, selection, payload, signal, onDelta) {
  const llm = ctx.get('llm');
  if (llm === undefined || typeof llm.stream !== 'function') {
    return { text: '', failure: '模型服务不可用', truncated: false };
  }
  let text = '';
  let failure;
  let truncated = false;
  let usage = null;
  let sawFinish = false;
  // a provider that accepts the request and never finishes must not leave
  // the panel "generating" forever. Combine the caller signal with a hard cap.
  let effectiveSignal = signal;
  try {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      const timeout = AbortSignal.timeout(120000);
      effectiveSignal = signal !== undefined && signal !== null && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeout])
        : (signal !== undefined && signal !== null ? signal : timeout);
    }
  } catch (error) {
    effectiveSignal = signal;
  }
  try {
    for await (const chunk of meteredStream(llm, buildOptions(selection, payload, effectiveSignal))) {
      if (chunk === null || typeof chunk !== 'object') continue;
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        text += chunk.text;
        if (typeof onDelta === 'function') onDelta(chunk.text);
        continue;
      }
      if (chunk.type === 'usage' && chunk.usage !== null && typeof chunk.usage === 'object') {
        usage = {
          inputTokens: typeof chunk.usage.inputTokens === 'number' ? chunk.usage.inputTokens : 0,
          outputTokens: typeof chunk.usage.outputTokens === 'number' ? chunk.usage.outputTokens : 0,
          cacheReadTokens: typeof chunk.usage.cacheReadTokens === 'number' ? chunk.usage.cacheReadTokens : 0,
        };
        continue;
      }
      if (chunk.type === 'finish') {
        sawFinish = true;
        if (chunk.reason && chunk.reason.kind === 'max-tokens') truncated = true;
        failure = finishFailure(chunk.reason);
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    if (error && error.name === 'AbortError') failure = '模型调用超时或被中止';
  }
  // A stream that ended without a finish frame is very likely truncated. Keep
  // the partial text (the client can offer "continue") and flag it.
  if (!sawFinish && failure === undefined && text.trim() !== '') truncated = true;
  return { text, failure, truncated, usage };
}

/**
 * Answer with the best available model: prefer the conversation's own model,
 * then the deployment default, then a routable catalog model. Only an attempt
 * that produced no text may fall through to the next candidate.
 */

export async function answerWithFallback(ctx, payload, signal, onDelta) {
  const candidates = await resolveSelections(ctx, payload.sessionId, payload.model, signal);
  if (candidates.length === 0) return { text: '', failure: '未配置默认模型', truncated: false, attempted: [] };
  let last = null;
  const attempted = [];
  for (const selection of candidates.slice(0, 4)) {
    if (signal !== undefined && signal !== null && signal.aborted === true) {
      return { text: '', failure: '已停止', truncated: false, aborted: true, attempted };
    }
    attempted.push(selectionLabel(selection));
    const attempt = await streamOnce(ctx, selection, payload, signal, onDelta);
    if (attempt.failure === undefined) return Object.assign(attempt, { selection });
    if (attempt.failure === limitMessage) return attempt;
    last = attempt;
    if (attempt.text.trim() !== '') break;
  }
  const reason = last !== null && typeof last.failure === 'string' ? last.failure : '模型调用异常结束';
  const label = attempted.length === 1 ? attempted[0] : attempted.join('、');
  return {
    text: last !== null ? last.text : '',
    failure: '模型 ' + label + ' 调用失败：' + reason,
    truncated: last !== null ? last.truncated === true : false,
    attempted,
  };
}

export function buildHistoryMessages(history, selection) {
  if (!Array.isArray(history)) return null;
  const messages = [];
  for (const item of history.slice(-10)) {
    if (item === null || item === undefined || typeof item !== 'object') continue;
    const text = trimText(item.text, 12000);
    if (text === '') continue;
    if (item.role === 'assistant') {
      messages.push({
        id: 'drill-history-' + String(Date.now()) + '-' + String(messages.length),
        role: 'assistant',
        content: [{ type: 'text', text }],
        source: { kind: 'model', provider: selection.provider, model: selection.model },
      });
    } else {
      messages.push({ role: 'user', content: [{ type: 'text', text }] });
    }
  }
  return messages.length > 0 ? messages : null;
}

export function buildOptions(selection, payload, signal) {
  const options = {
    provider: selection.provider,
    model: selection.model,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: [{ type: 'text', text: buildPrompt(payload) }] }],
    maxTokens: MAX_ANSWER_TOKENS,
  };
  const history = buildHistoryMessages(payload.history, selection);
  if (history !== null) {
    options.messages = history.concat([{ role: 'user', content: [{ type: 'text', text: buildPrompt(payload) }] }]);
  }
  if (selection.reasoningEffort !== undefined) options.reasoningEffort = selection.reasoningEffort;
  if (signal !== undefined) options.signal = signal;
  return options;
}

export function finishFailure(reason) {
  if (reason === undefined || reason === null) return '模型调用异常结束';
  // Hitting the output cap is normal for a long answer: keep what was produced
  // and mark it truncated instead of failing the whole inline answer.
  if (reason.kind === 'stop' || reason.kind === 'tool-calls' || reason.kind === 'max-tokens') return undefined;
  const failure = reason.failure;
  return failure && failure.message ? failure.message : '模型调用结束：' + String(reason.kind);
}

/** Model catalog for the inline model picker. */

export async function handleModels(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'GET 请求' });
    return;
  }
  const abort = new AbortController();
  let catalog;
  try {
    catalog = await readModelCatalog(ctx, abort.signal);
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    return;
  }
  if (catalog === undefined) {
    sendJson(res, 503, { ok: false, error: '模型目录服务不可用' });
    return;
  }
  try {
    const groups = Array.isArray(catalog && catalog.groups) ? catalog.groups : [];
    sendJson(res, 200, {
      ok: true,
      default: catalog !== null && catalog !== undefined && catalog.default !== null && catalog.default !== undefined
        ? { provider: catalog.default.provider, model: catalog.default.model }
        : null,
      groups: groups.map((group) => ({
        id: String(group.id),
        name: typeof group.name === 'string' && group.name !== '' ? group.name : String(group.id),
        models: (Array.isArray(group.models) ? group.models : []).map((model) => ({
          id: String(model.id),
          name: typeof model.name === 'string' && model.name !== '' ? model.name : String(model.id),
        })),
      })),
    });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

export async function handleAsk(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'POST 请求' });
    return;
  }
  const payload = await readAskPayload(req, res);
  if (payload === undefined) return;
  const result = await answerWithFallback(ctx, payload, undefined, undefined);
  if (result.failure !== undefined) {
    sendJson(res, 502, { ok: false, error: result.failure });
    return;
  }
  const answer = result.text.trim();
  if (answer === '') {
    sendJson(res, 502, { ok: false, error: '模型没有返回内容' });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    text: answer,
    truncated: result.truncated === true,
    model: result.selection !== undefined ? selectionLabel(result.selection) : undefined,
  });
}

export async function handleStream(ctx, req, res) {
  if (!guardConnection(ctx, req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'POST 请求' });
    return;
  }
  const payload = await readAskPayload(req, res);
  if (payload === undefined) return;

  const controller = new AbortController();
  let closed = false;
  res.on('close', () => {
    closed = true;
    controller.abort();
  });

  res.statusCode = 200;
  res.setHeader('content-type', 'text/event-stream; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('connection', 'keep-alive');
  res.setHeader('x-accel-buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  function write(payloadValue) {
    if (closed) return;
    try {
      res.write('data: ' + JSON.stringify(payloadValue) + '\n\n');
    } catch (error) {
      closed = true;
    }
  }

  // Keep intermediaries from idling out a long generation.
  const ping = setInterval(() => {
    if (closed) return;
    try {
      res.write(': ping\n\n');
    } catch (error) {
      closed = true;
    }
  }, 15000);
  function finish() {
    clearInterval(ping);
    if (!closed) res.end();
  }

  const result = await answerWithFallback(ctx, payload, controller.signal, (delta) => {
    if (typeof delta === 'string' && delta !== '') write({ delta });
  });

  if (closed) {
    clearInterval(ping);
    return;
  }
  if (result.failure !== undefined) {
    write({ error: result.failure });
    finish();
    return;
  }
  if (result.text.trim() === '') {
    write({ error: '模型没有返回内容' });
    finish();
    return;
  }
  write({
    done: true,
    truncated: result.truncated === true,
    model: result.selection !== undefined ? selectionLabel(result.selection) : undefined,
    usage: result.usage !== null && result.usage !== undefined ? result.usage : undefined,
  });
  finish();
}
