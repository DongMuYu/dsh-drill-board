import { React, h } from './shared.js';
import { newLocalId } from './board-model.js';
import { askedHighlightSupported, sourceChanged } from './highlight.js';
import { DEFAULT_PREFS, KG_INGEST_ROUTE } from './shared.js';
import { store } from './state.js';
import { makeFetcher } from './util.js';
import { citationFrameMatches } from './document-source.js';
import { helperRoute } from './detached-window.js';

    /* ------------------------------------------------------------------ *
     * Citations: numbered marks on the source passage, highlight or       *
     * underline rendering, and jump-back from the quote chip.             *
     * ------------------------------------------------------------------ */

    export const STORAGE_CITATIONS = 'dsh.drill-board.v3.citations';

export const MAX_CITATIONS = 200;

export const CITATION_HIGHLIGHT = 'dsh-drill-cite';

export const CITATION_UNDERLINE = 'dsh-drill-cite-underline';

export const CITATION_FLASH = 'dsh-drill-cite-flash';

export let citationCache = null;

export let citationRevision = 0;

export function normalizeCitationSource(source) {
      if (source === null || source === undefined || typeof source !== 'object') return null;
      const kind = source.kind === 'document' ? 'document' : (source.kind === 'chat' ? 'chat' : 'selection');
      const normalized = { kind };
      if (typeof source.title === 'string' && source.title.trim() !== '') normalized.title = source.title.trim().slice(0, 200);
      if (typeof source.address === 'string' && source.address !== '') normalized.address = source.address.slice(0, 600);
      if (typeof source.path === 'string' && source.path !== '') normalized.path = source.path.slice(0, 600);
      if (typeof source.page === 'number' && Number.isFinite(source.page) && source.page > 0) normalized.page = Math.round(source.page);
      if (typeof source.turn === 'number' && Number.isFinite(source.turn)) normalized.turn = Math.round(source.turn);
      if (typeof source.nodeKey === 'string' && source.nodeKey !== '') normalized.nodeKey = source.nodeKey.slice(0, 200);
      if (typeof source.messageId === 'string' && source.messageId !== '') normalized.messageId = source.messageId.slice(0, 200);
      if (typeof source.pageText === 'string' && source.pageText.trim() !== '') normalized.pageText = source.pageText.trim().slice(0, 4000);
      if (normalized.kind === 'document' && normalized.title === undefined && normalized.address === undefined && normalized.path === undefined) return null;
      return normalized;
    }

export function sourceSummary(source) {
      const normalized = normalizeCitationSource(source);
      if (normalized === null) return '';
      if (normalized.kind === 'document') {
        const name = normalized.title !== undefined ? normalized.title : (normalized.path !== undefined ? normalized.path : '文档');
        return name + (normalized.page !== undefined ? ' · 第 ' + normalized.page + ' 页' : '');
      }
      if (normalized.kind === 'chat') {
        return '会话消息' + (normalized.turn !== undefined ? ' · 第 ' + normalized.turn + ' 轮' : '');
      }
      return '当前页面';
    }

export function readCitations() {
      try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(STORAGE_CITATIONS);
        if (raw === null || raw === '') return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item) => item !== null && typeof item === 'object' && typeof item.quote === 'string' && item.quote.trim() !== '').map((item) => ({
          id: typeof item.id === 'string' ? item.id : newLocalId('cite'),
          number: typeof item.number === 'number' && Number.isFinite(item.number) ? item.number : 0,
          quote: item.quote.slice(0, 4000),
          term: typeof item.term === 'string' ? item.term : '',
          sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
          answerId: typeof item.answerId === 'string' ? item.answerId : null,
          source: normalizeCitationSource(item.source),
          at: typeof item.at === 'number' ? item.at : 0,
        }));
      } catch (error) {
        return [];
      }
    }

export function currentCitations() {
      if (citationCache === null) citationCache = readCitations();
      return citationCache;
    }

    /** Citations that belong to the Session currently shown in the conversation. */
    export function visibleCitations() {
      const list = currentCitations();
      let active = null;
      try {
        active = store.ui().activeSessionId;
      } catch (error) {
        active = null;
      }
      if (active === null || active === undefined) return list;
      const id = String(active);
      return list.filter((item) => item.sessionId === '' || String(item.sessionId) === id);
    }

export function recordCitation(record) {
      const quote = typeof record.quote === 'string' ? record.quote.trim() : '';
      if (quote === '' || quote.length < 2) return null;
      const list = readCitations();
      const number = list.reduce((max, item) => Math.max(max, item.number), 0) + 1;
      const citation = {
        id: newLocalId('cite'),
        number,
        quote: quote.slice(0, 4000),
        term: typeof record.term === 'string' ? record.term : '',
        sessionId: typeof record.sessionId === 'string' ? record.sessionId : '',
        answerId: typeof record.answerId === 'string' ? record.answerId : null,
        source: normalizeCitationSource(record.source),
        at: Date.now(),
      };
      list.push(citation);
      const trimmed = list.slice(-MAX_CITATIONS);
      citationCache = trimmed;
      citationRevision += 1;
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_CITATIONS, JSON.stringify(trimmed));
      } catch (error) {
        /* persistence is best effort */
      }
      window.dispatchEvent(new CustomEvent('dsh-drill:citations'));
      return citation;
    }

export function citationStylePref() {
      try {
        const prefs = store.ui().prefs || DEFAULT_PREFS;
        return prefs.citationStyle === 'underline' ? 'underline' : 'highlight';
      } catch (error) {
        return 'highlight';
      }
    }

export function citationScopeRoots(citation) {
      const roots = [];
      if (typeof document === 'undefined') return roots;
      const source = citation.source;
      if (source !== null && source.kind === 'document') {
        let frames;
        try {
          frames = Array.from(document.querySelectorAll('[data-textpreview-url], [data-document-preview], [data-document-zoom-surface]'));
        } catch (error) {
          frames = [];
        }
        for (const frame of frames) {
          const address = typeof frame.getAttribute === 'function'
            ? (frame.getAttribute('data-textpreview-url') || frame.getAttribute('data-document-preview') || '')
            : '';
          const label = typeof frame.querySelector === 'function' ? frame.querySelector('[data-textpreview-path]') : null;
          const framePath = label !== null && label !== undefined
            ? String((typeof label.getAttribute === 'function' ? label.getAttribute('title') : '') || label.textContent || '').trim()
            : '';
          if (!citationFrameMatches({ address, path: framePath }, source)) continue;
          const sourceNode = typeof frame.matches === 'function' && frame.matches('[data-document-zoom-surface]')
            ? frame
            : (frame.querySelector('[data-document-zoom-surface]') || frame);
          if (roots.indexOf(sourceNode) === -1) roots.push(sourceNode);
        }
        return roots;
      }
      if (source?.kind === 'chat') {
        const key = source.nodeKey || source.messageId;
        if (key) {
          const id = CSS.escape(key);
          const row = document.querySelector(`[data-chat-node-key="${id}"],[data-chat-flow-key="${id}"],[data-message-id="${id}"]`);
          if (row) roots.push(row);
        }
      }
      if (document.body) roots.push(document.body);
      return roots;
    }

// One transient text index per source, shared by all quotes in this refresh.
function indexRoot(root) {
        const nodes = [];
        let combined = '';
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode()) !== null) {
          const value = node.nodeValue;
          if (typeof value !== 'string' || value === '') continue;
          const parent = node.parentElement;
          if (parent === null) continue;
          if ((root === document.body || root.hasAttribute('data-chat-flow-kind')) && parent.closest('[data-drill], pre, code, textarea, input, select, script, style, [contenteditable="true"]')) continue;
          nodes.push({ node, start: combined.length });
          combined += value;
          if (combined.length > 400000 || nodes.length > 12000) break;
        }
        return {nodes, combined};
}

export function collectRangeInRoots(text, roots, limit, indexes = new Map()) {
      const ranges = [];
      const needle = text.length > 240 ? text.slice(0, 240) : text;
      if (needle.trim() === '') return ranges;
      for (const root of roots) {
        if (!indexes.has(root)) indexes.set(root, indexRoot(root));
        const {nodes, combined} = indexes.get(root);
        if (combined === '' || nodes.length === 0) continue;
        const locate = (offset, start = false) => {
          let low = 0;
          let high = nodes.length - 1;
          while (low < high) {
            const middle = (low + high) >> 1;
            const info = nodes[middle];
            // At a node boundary, anchor the start to the quoted node.
            const end = info.start + info.node.nodeValue.length;
            if (end < offset || (start && end === offset)) low = middle + 1;
            else high = middle;
          }
          for (let index = low; index < nodes.length; index += 1) {
            const info = nodes[index];
            const length = info.node.nodeValue.length;
            if (offset <= info.start + length) return { node: info.node, offset: Math.max(0, Math.min(length, offset - info.start)) };
          }
          const last = nodes[nodes.length - 1];
          return { node: last.node, offset: last.node.nodeValue.length };
        };
        let from = 0;
        while (ranges.length < limit) {
          const index = combined.indexOf(needle, from);
          if (index === -1) break;
          const endIndex = index + needle.length;
          const startInfo = locate(index, true);
          const endInfo = locate(endIndex);
          try {
            const range = document.createRange();
            range.setStart(startInfo.node, startInfo.offset);
            range.setEnd(endInfo.node, endInfo.offset);
            ranges.push(range);
          } catch (error) {
            /* skip an unmappable occurrence */
          }
          from = endIndex;
        }
        // A match in the original message wins over identical text elsewhere.
        if (ranges.length && roots.includes(document.body)) break;
      }
      return ranges;
    }

export function findCitationRanges(citation, limit) {
      return collectRangeInRoots(citation.quote, citationScopeRoots(citation), limit || 4);
    }

export function findQuoteRangeAnywhere(text) {
      const quote = String(text === undefined || text === null ? '' : text).trim();
      if (quote === '') return null;
      const citations = currentCitations();
      const citation = citations.find((item) => item.quote === quote) || citations.find((item) => item.quote.indexOf(quote) !== -1 || quote.indexOf(item.quote) !== -1);
      if (citation !== undefined) {
        const ranges = findCitationRanges(citation, 1);
        if (ranges.length > 0) return ranges[0];
      }
      const anywhere = collectRangeInRoots(quote, typeof document !== 'undefined' && document.body !== null ? [document.body] : [], 1);
      return anywhere.length > 0 ? anywhere[0] : null;
    }

export function flashRange(range) {
      if (range === null) return false;
      try {
        const element = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
        if (element !== null && typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch (error) {
        /* ignore */
      }
      try {
        if (askedHighlightSupported()) {
          CSS.highlights.set(CITATION_FLASH, new Highlight(range));
          setTimeout(() => {
            try {
              CSS.highlights.delete(CITATION_FLASH);
            } catch (error) {
              /* ignore */
            }
          }, 1500);
        }
      } catch (error) {
        /* ignore */
      }
      return true;
    }

export function jumpToCitation(citation) {
      if (citation === null || citation === undefined) return false;
      const ranges = findCitationRanges(citation, 1);
      return ranges.length > 0 ? flashRange(ranges[0]) : false;
    }

export function jumpToQuoteText(text) {
      const range = findQuoteRangeAnywhere(text);
      return range === null ? false : flashRange(range);
    }

export function citationNumberForQuote(text) {      const quote = String(text === undefined || text === null ? '' : text).trim();
      if (quote === '') return null;
      const citations = currentCitations();
      const found = citations.find((item) => item.quote === quote)
        || citations.find((item) => item.quote.indexOf(quote) !== -1 || quote.indexOf(item.quote) !== -1);
      return found === undefined ? null : found.number;
    }

    /** Queue one answered selection question for knowledge-graph extraction. */
    export function reportKgIngest(item) {
      if (item === null || item === undefined) return;
      try {
        const fetcher = makeFetcher();
        if (fetcher === undefined) return;
        const source = normalizeCitationSource(item.source);
        const target = helperRoute(KG_INGEST_ROUTE);
        fetcher(target.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...target.headers },
          body: JSON.stringify({
            items: [{
              question: String(item.question === undefined || item.question === null ? '' : item.question),
              answer: String(item.answer === undefined || item.answer === null ? '' : item.answer),
              quote: typeof item.quote === 'string' ? item.quote : '',
              term: typeof item.term === 'string' ? item.term : '',
              sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
              source,
              at: Date.now(),
            }],
          }),
        }).catch(() => {});
      } catch (error) {
        /* queueing is best effort */
      }
    }

export function CitationLayer() {
      const [matches, setMatches] = React.useState([]);
      const [, setTick] = React.useState(0);
      React.useEffect(() => {
        let frame = 0;
        let timer;
        let signature;
        let hasRanges = false;
        const current = () => JSON.stringify([store.ui().activeSessionId, citationRevision, citationStylePref()]);
        const refresh = () => {
          clearTimeout(timer);
          signature = current();
          const indexes = new Map();
          const next = visibleCitations().filter(c => c.quote.length >= 2).map(citation => ({
            citation,
            ranges: collectRangeInRoots(citation.quote, citationScopeRoots(citation), 2, indexes),
          }));
          hasRanges = next.some(m => m.ranges.length);
          setMatches(next);
          if (!askedHighlightSupported()) return;
          CSS.highlights.delete(CITATION_HIGHLIGHT);
          CSS.highlights.delete(CITATION_UNDERLINE);
          const ranges = next.slice(-40).flatMap(m => m.ranges);
          const name = citationStylePref() === 'underline' ? CITATION_UNDERLINE : CITATION_HIGHLIGHT;
          if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
        };
        const reposition = () => {
          if (!hasRanges || frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            setTick(value => value + 1);
          });
        };
        refresh();
        const observer = new MutationObserver(records => {
          if (!currentCitations().length || !sourceChanged(records)) return;
          clearTimeout(timer);
          timer = setTimeout(refresh, 250);
        });
        observer.observe(document.body, {subtree:true, childList:true, characterData:true});
        const unsubscribe = store.subscribe(() => { if (signature !== current()) refresh(); });
        window.addEventListener('dsh-drill:citations', refresh);
        window.addEventListener('scroll', reposition, true);
        window.addEventListener('resize', reposition);
        document.addEventListener('load', reposition, true);
        return () => {
          unsubscribe();
          clearTimeout(timer);
          cancelAnimationFrame(frame);
          observer.disconnect();
          window.removeEventListener('dsh-drill:citations', refresh);
          window.removeEventListener('scroll', reposition, true);
          window.removeEventListener('resize', reposition);
          document.removeEventListener('load', reposition, true);
          if (askedHighlightSupported()) {
            CSS.highlights.delete(CITATION_HIGHLIGHT);
            CSS.highlights.delete(CITATION_UNDERLINE);
            CSS.highlights.delete(CITATION_FLASH);
          }
        };
      }, []);
      const nodes = [];
      const placed = [];
      for (const {citation, ranges} of matches) {
        if (ranges.length === 0) continue;
        const source = ranges[0].startContainer.parentElement;
        if (source?.checkVisibility && !source.checkVisibility({contentVisibilityAuto:true})) continue;
        const rects = Array.from(ranges[0].getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
        if (rects.length === 0) continue;
        const rect = rects[0];
        if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) continue;
        let left = rect.left - 10;
        let top = rect.top - 10;
        for (const previous of placed) {
          if (Math.abs(previous.left - left) < 20 && Math.abs(previous.top - top) < 20) top = previous.top + 18;
        }
        placed.push({ left, top });
        nodes.push(h('button', {
          key: citation.id,
          type: 'button',
          className: 'dsh-drill-cite-badge',
          style: { left: Math.round(left) + 'px', top: Math.round(top) + 'px' },
          title: sourceSummary(citation.source) !== '' ? '第 ' + citation.number + ' 处引用 · ' + sourceSummary(citation.source) : '第 ' + citation.number + ' 处引用',
          'aria-label': '第 ' + citation.number + ' 处引用',
          onClick: () => {
            jumpToCitation(citation);
          },
        }, String(citation.number)));
      }
      // Keep one stable layer while scrolling. Badge changes stay inside data-drill.
      return matches.length === 0 ? null : h('div', { className: 'dsh-drill-cite-layer', 'data-drill': 'cite-layer' }, nodes);
    }
