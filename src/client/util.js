export function blocksText(blocks) {
      if (!Array.isArray(blocks)) return '';
      const parts = [];
      for (const block of blocks) {
        if (block && block.kind === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
          parts.push(block.text.trim());
        }
      }
      return parts.join('\n\n');
    }

// Each mounted action remembers only its position. Always read fresh blocks
// and verify the message after history is prepended or the session changes.
export function messageText(snapshot, messageId, position) {
  if (!snapshot?.nodes || !snapshot.order || messageId === undefined) return '';
  const { nodes, order } = snapshot;
  const match = (index) => {
    const node = nodes.get(order[index]);
    return node?.kind === 'assistant-step' && node.data?.finalNode?.messageId === messageId ? node : null;
  };
  const prior = position?.current;
  if (prior != null && prior < order.length) {
    const node = match(prior);
    if (node) return blocksText(node.data.blocks);
  }
  for (let index = 0; index < order.length; index++) {
    const node = match(index);
    if (!node) continue;
    if (position) position.current = index;
    return blocksText(node.data.blocks);
  }
  return '';
}

export function latestAnswerText(snapshot) {
      if (!snapshot || !snapshot.nodes || !snapshot.order) return '';
      for (let index = snapshot.order.length - 1; index >= 0; index -= 1) {
        const node = snapshot.nodes.get(snapshot.order[index]);
        if (!node || node.kind !== 'assistant-step' || node.visibility === 'hidden') continue;
        const text = blocksText(node.data && node.data.blocks);
        if (text) return text;
      }
      return '';
    }

export function buildContext(snapshot) {
      if (!snapshot || !snapshot.nodes || !snapshot.order) return '';
      const rows = [];
      for (let i = snapshot.order.length - 1; i >= 0 && rows.length < 6; i--) {
        const node = snapshot.nodes.get(snapshot.order[i]);
        if (!node || node.visibility === 'hidden') continue;
        if (node.kind === 'user') {
          const content = node.data && Array.isArray(node.data.content) ? node.data.content : [];
          const text = content.filter((block) => block && block.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n').trim();
          if (text !== '') rows.push({ role: '用户', text });
        } else if (node.kind === 'assistant-step') {
          const text = blocksText(node.data && node.data.blocks);
          if (text !== '') rows.push({ role: '助手', text });
        }
      }
      const recent = rows.reverse();
      const parts = [];
      for (const row of recent) {
        const text = row.text.length > 1800 ? row.text.slice(0, 1800) + '…' : row.text;
        parts.push(row.role + '：' + text);
      }
      return parts.join('\n\n');
    }

export function readJson(key, fallback) {
      try {
        if (typeof localStorage === 'undefined') return fallback;
        const raw = localStorage.getItem(key);
        if (raw === null) return fallback;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : fallback;
      } catch (error) {
        return fallback;
      }
    }

export function writeJson(key, value) {
      try {
        if (typeof localStorage === 'undefined') return false;
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (error) {
        /* a full disk must not break the board; callers surface the failure */
        return false;
      }
    }

export function truncate(value, limit) {
      const text = typeof value === 'string' ? value : '';
      return text.length > limit ? text.slice(0, limit) + '…' : text;
    }

export function clamp(value, low, high) {
      return Math.max(low, Math.min(high, value));
    }

export function randomId() {
      try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
      } catch (error) {
        /* fall through */
      }
      return 'drill-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
    }

export function makeFetcher() {
      const transport = typeof window !== 'undefined' ? window.__DSH_TRANSPORT__ : undefined;
      if (transport && typeof transport.fetch === 'function') return (input, init) => transport.fetch(input, init);
      return typeof fetch === 'function' ? fetch : undefined;
    }
