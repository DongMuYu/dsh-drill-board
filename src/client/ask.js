import { normalizeCitationSource } from './citations.js';
import { ASK_ROUTE, FOLLOWUP_ANSWER_REQUEST, NS, STREAM_ROUTE } from './shared.js';
import { store } from './state.js';
import { makeFetcher, randomId } from './util.js';
import { helperRoute } from './detached-window.js';

export function createAsk(ctx) {
const boundT = ctx.locale.bind(NS);
function pickT(props) {
        return typeof props.t === 'function' ? props.t : boundT;
      }
function failedResult(result) {
        const failure = result && result.error ? result.error : {};
        const message = failure.message || failure.code || '';
        return message === '' ? null : new Error(message);
      }
async function sendQuestion(sessionId, promptText) {
        const content = [{ type: 'text', text: promptText }];
        const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined;
        if (sessions && typeof sessions.binding === 'function') {
          const binding = sessions.binding(sessionId);
          const session = binding && binding.session;
          if (session && typeof session.prompt === 'function') {
            try {
              const result = await session.prompt(content, 'queue');
              const failure = failedResult(result);
              if (failure) throw failure;
              return result;
            } catch (error) {
              /* fall through to the Remote path */
            }
          }
        }
        const remote = typeof ctx.get === 'function' ? ctx.get('remote') : ctx.remote;
        const sessionApi = remote ? remote.session : undefined;
        if (!sessionApi || typeof sessionApi.prompt !== 'function') throw new Error(boundT('panel.noRemote'));
        const result = await sessionApi.prompt({
          requestId: 'drill-' + randomId(),
          sessionId,
          mode: 'queue',
          content,
        });
        const failure = failedResult(result);
        if (failure) throw failure;
        return result;
      }
function payloadFor(question, quote, context, sessionId, model, source, history) {
        const payload = { question, quote, context: typeof context === 'string' ? context : store.getContext() };
        if (typeof sessionId === 'string' && sessionId !== '') payload.sessionId = sessionId;
        const normalizedSource = normalizeCitationSource(source);
        if (normalizedSource !== null) payload.source = normalizedSource;
        if (Array.isArray(history) && history.length > 0) {
          payload.history = history
            .filter((item) => item !== null && item !== undefined && typeof item === 'object' && (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string' && item.text.trim() !== '')
            .slice(-10)
            .map((item) => ({ role: item.role, text: item.text.slice(0, 12000) }));
        }
        if (model !== null && model !== undefined && typeof model.provider === 'string' && model.provider !== '' && typeof model.model === 'string' && model.model !== '') {
          payload.model = { provider: model.provider, model: model.model };
        }
        return JSON.stringify(payload);
      }
async function askInlineOnce(fetcher, question, quote, context, sessionId, model, source, history) {
        const target = helperRoute(ASK_ROUTE);
        const response = await fetcher(target.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...target.headers },
          body: payloadFor(question, quote, context, sessionId, model, source, history),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || data === null || data.ok !== true) {
          const reason = data && data.error ? data.error : 'HTTP ' + response.status;
          throw new Error(reason);
        }
        return typeof data.text === 'string' ? data.text : '';
      }
async function askInlineStream(question, quote, context, signal, onDelta, options) {
        const fetcher = makeFetcher();
        if (fetcher === undefined) throw new Error(boundT('panel.noRemote'));
        const sessionId = options !== null && options !== undefined && typeof options.sessionId === 'string' ? options.sessionId : '';
        const model = options !== null && options !== undefined && options.model !== null && typeof options.model === 'object' ? options.model : null;
        const source = normalizeCitationSource(options !== null && options !== undefined ? options.source : null);
        const history = options !== null && options !== undefined && Array.isArray(options.history) ? options.history : [];
        const promptText = options && options.raw === true ? question : question + '\n\n' + FOLLOWUP_ANSWER_REQUEST;
        let response;
        try {
          const target = helperRoute(STREAM_ROUTE);
          response = await fetcher(target.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...target.headers },
            body: payloadFor(promptText, quote, context, sessionId, model, source, history),
            signal,
          });
        } catch (error) {
          if (error && error.name === 'AbortError') throw error;
          throw error;
        }
        if (!response.ok) {
          if (response.status === 404 || response.status === 405) {
            const text = await askInlineOnce(fetcher, question, quote, context, sessionId, model, source, history);
            if (text !== '') onDelta(text, text);
            return { text, streamed: false, truncated: false, model: '', prompt: promptText, usage: null };
          }
          const data = await response.json().catch(() => null);
          throw new Error(data && data.error ? data.error : 'HTTP ' + response.status);
        }
        const contentType = response.headers && typeof response.headers.get === 'function' ? response.headers.get('content-type') || '' : '';
        if (!response.body || contentType.indexOf('text/event-stream') === -1) {
          const data = await response.json().catch(() => null);
          if (data && data.ok === true && typeof data.text === 'string') {
            if (data.text !== '') onDelta(data.text, data.text);
            return {
              text: data.text,
              streamed: false,
              truncated: data.truncated === true,
              model: typeof data.model === 'string' ? data.model : '',
              prompt: promptText,
              usage: data.usage !== null && data.usage !== undefined && typeof data.usage === 'object' ? data.usage : null,
            };
          }
          throw new Error('无效的响应');
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let text = '';
        let done = false;
        let truncated = false;
        let usedModel = '';
        let usage = null;
        try {
          outer: while (true) {
            const step = await reader.read();
            if (step.done) break;
            buffer += decoder.decode(step.value, { stream: true }).replace(/\r\n/g, '\n');
            let cut = buffer.indexOf('\n\n');
            while (cut >= 0) {
              const event = buffer.slice(0, cut);
              buffer = buffer.slice(cut + 2);
              const lines = event.split('\n');
              for (const line of lines) {
                if (!line.startsWith('data:')) continue;
                const raw = line.slice(5).trim();
                if (raw === '') continue;
                let payload;
                try {
                  payload = JSON.parse(raw);
                } catch (error) {
                  continue;
                }
                if (typeof payload.delta === 'string' && payload.delta !== '') {
                  text += payload.delta;
                  onDelta(payload.delta, text);
                }
                if (payload.done === true) {
                  done = true;
                  if (payload.truncated === true) truncated = true;
                  if (typeof payload.model === 'string' && payload.model !== '') usedModel = payload.model;
                  if (payload.usage !== null && payload.usage !== undefined && typeof payload.usage === 'object') {
                    usage = {
                      inputTokens: typeof payload.usage.inputTokens === 'number' ? payload.usage.inputTokens : 0,
                      outputTokens: typeof payload.usage.outputTokens === 'number' ? payload.usage.outputTokens : 0,
                      cacheReadTokens: typeof payload.usage.cacheReadTokens === 'number' ? payload.usage.cacheReadTokens : 0,
                    };
                  }
                }
                if (typeof payload.error === 'string' && payload.error !== '') {
                  // Older Hosts treat hitting the output cap as an error even
                  // though deltas already arrived; keep the partial answer.
                  if (text.trim() !== '' && /max-tokens/i.test(payload.error)) {
                    truncated = true;
                    break outer;
                  }
                  throw new Error(payload.error);
                }
              }
              cut = buffer.indexOf('\n\n');
            }
          }
        } finally {
          try {
            await reader.cancel();
          } catch (error) {
            /* already released */
          }
        }
        if (!done && text.trim() === '') throw new Error('模型没有返回内容');
        return { text, streamed: true, truncated, model: usedModel, prompt: promptText, usage };
      }
  return { boundT, pickT, failedResult, sendQuestion, payloadFor, askInlineOnce, askInlineStream };
}
