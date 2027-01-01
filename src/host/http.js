import { MAX_BODY_BYTES } from './config.js';

export function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(payload));
}

export function readBody(req, limit) {
  const maxBytes = typeof limit === 'number' && limit > 0 ? limit : MAX_BODY_BYTES;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function trimText(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  return text.length > limit ? text.slice(0, limit) + '…' : text;
}

/** Validates the optional citation source coordinates sent by the client. */

export function sanitizeCitationSource(value) {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  const kind = value.kind === 'document' ? 'document' : (value.kind === 'chat' ? 'chat' : '');
  if (kind === '') return null;
  const source = { kind };
  if (typeof value.title === 'string' && value.title.trim() !== '') source.title = trimText(value.title, 200);
  if (typeof value.path === 'string' && value.path !== '') source.path = trimText(value.path, 600);
  if (typeof value.address === 'string' && value.address !== '') source.address = trimText(value.address, 600);
  if (typeof value.page === 'number' && Number.isFinite(value.page) && value.page > 0) source.page = Math.round(value.page);
  if (typeof value.turn === 'number' && Number.isFinite(value.turn)) source.turn = Math.round(value.turn);
  if (typeof value.nodeKey === 'string' && value.nodeKey !== '') source.nodeKey = trimText(value.nodeKey, 200);
  if (typeof value.messageId === 'string' && value.messageId !== '') source.messageId = trimText(value.messageId, 200);
  if (typeof value.pageText === 'string' && value.pageText.trim() !== '') source.pageText = trimText(value.pageText, 3000);
  return source;
}

/**
 * Origin + loopback guard. Returns false after answering with a failure.
 *
 * fail closed. If the Host cannot report its own origin we answer 503
 * instead of letting every cross-origin caller through. Extra trusted origins
 * (for example a mobile-access tunnel) must be listed explicitly in
 * DSH_DRILL_ALLOWED_ORIGINS, comma separated; nothing is allowed implicitly.
 */
export function guardConnection(ctx, req, res) {
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let ownOrigin;
    try {
      ownOrigin = ctx.webServer.getOrigin();
    } catch (error) {
      ownOrigin = undefined;
    }
    if (typeof ownOrigin !== 'string' || ownOrigin === '') {
      // Never fail open when the own-origin check itself is unavailable.
      sendJson(res, 503, { ok: false, error: '无法校验请求来源，已拒绝本次调用' });
      return false;
    }
    const extra = (process.env.DSH_DRILL_ALLOWED_ORIGINS || '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value !== '');
    if (origin !== ownOrigin && extra.indexOf(origin) === -1) {
      sendJson(res, 403, { ok: false, error: '仅允许本页调用' });
      return false;
    }
  }
  const address = req.socket && req.socket.remoteAddress;
  if (address !== undefined && address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') {
    sendJson(res, 403, { ok: false, error: '仅允许本机调用' });
    return false;
  }
  return true;
}

/**
 * Minimal per-key rate limiter for paid routes (`/dsh-kg/run`).
 * Returns true when the call is allowed; answers 429 itself when it is not.
 */
export function allowRate(res, key, minIntervalMs, state) {
  const now = Date.now();
  const last = typeof state.get(key) === 'number' ? state.get(key) : 0;
  if (now - last < minIntervalMs) {
    sendJson(res, 429, { ok: false, error: '调用过于频繁，请稍后再试', retryAfterMs: minIntervalMs - (now - last) });
    return false;
  }
  state.set(key, now);
  return true;
}
