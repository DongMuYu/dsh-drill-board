import { normalizeSelectionText, readSelectionMemory, memoryRevision, STORAGE_MEMORY } from './selection-memory.js';
import { DEFAULT_PREFS } from './shared.js';
import { store } from './state.js';
// Editing a draft or painting our own badges does not change the source text.
export function sourceChanged(records) {
  return records.some(({target}) => {
    const el = target.nodeType === 1 ? target : target.parentElement;
    return el && !el.closest('[data-composer-seat], [data-composer-input], [contenteditable="true"], [data-drill], input, textarea');
  });
}

    /* ------------------------------------------------------------------ *
     * Asked-term highlight: mark the words the user already asked about   *
     * in the conversation body, using the CSS Custom Highlight API so the *
     * DOM stays React-owned (no <mark> wrappers, streaming safe).         *
     * ------------------------------------------------------------------ */

    export const ASKED_HIGHLIGHT_NAME = 'dsh-drill-asked';

export function askedHighlightSupported() {
      return typeof CSS !== 'undefined' && CSS !== null && CSS.highlights !== null && typeof CSS.highlights === 'object' && typeof Highlight === 'function';
    }

export function readAskedTerms() {
      const terms = [];
      const seen = new Set();
      for (const record of readSelectionMemory()) {
        const source = typeof record.term === 'string' && record.term.trim() !== '' ? record.term : record.quote;
        if (typeof source !== 'string') continue;
        const term = source.trim();
        if (term === '') continue;
        const normalized = normalizeSelectionText(term);
        if (normalized.length < 2 || normalized.length > 40) continue;
        if (/[。；！？!?;]/.test(term)) continue;
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        terms.push(term);
        if (terms.length >= 80) break;
      }
      terms.sort((left, right) => right.length - left.length);
      return terms;
    }

export function collectAskedRanges(terms) {
      const ranges = [];
      if (typeof document === 'undefined' || document.body === null) return ranges;
      const lowered = terms.map((term) => ({ term, lower: term.toLowerCase() }));
      if (lowered.length === 0) return ranges;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      let scanned = 0;
      while ((node = walker.nextNode()) !== null) {
        if (ranges.length >= 800 || scanned >= 4000) break;
        const value = node.nodeValue;
        if (typeof value !== 'string' || value.trim() === '') continue;
        const parent = node.parentElement;
        if (parent === null) continue;
        if (parent.closest('[data-drill], pre, code, textarea, input, select, script, style, [contenteditable="true"]')) continue;
        scanned += 1;
        const lower = value.toLowerCase();
        let cursor = 0;
        while (cursor < value.length) {
          let bestIndex = -1;
          let bestTerm = null;
          for (const item of lowered) {
            const index = lower.indexOf(item.lower, cursor);
            if (index === -1) continue;
            if (bestIndex === -1 || index < bestIndex || (index === bestIndex && bestTerm !== null && item.term.length > bestTerm.length)) {
              bestIndex = index;
              bestTerm = item;
            }
          }
          if (bestIndex === -1 || bestTerm === null) break;
          try {
            const range = document.createRange();
            range.setStart(node, bestIndex);
            range.setEnd(node, bestIndex + bestTerm.term.length);
            ranges.push(range);
          } catch (error) {
            break;
          }
          cursor = bestIndex + bestTerm.term.length;
        }
      }
      return ranges;
    }

export function runAskedHighlight() {
      if (!askedHighlightSupported()) return;
      try {
        const prefs = store.ui().prefs || DEFAULT_PREFS;
        if (prefs.highlightAsked === false) {
          CSS.highlights.delete(ASKED_HIGHLIGHT_NAME);
          return;
        }
        const terms = readAskedTerms();
        if (terms.length === 0) {
          CSS.highlights.delete(ASKED_HIGHLIGHT_NAME);
          return;
        }
        const ranges = collectAskedRanges(terms);
        if (ranges.length === 0) {
          CSS.highlights.delete(ASKED_HIGHLIGHT_NAME);
          return;
        }
        CSS.highlights.set(ASKED_HIGHLIGHT_NAME, new Highlight(...ranges));
      } catch (error) {
        /* highlight is best effort */
      }
    }

export let askedHighlightSignature = '';

export let askedHighlightLastRun = 0;

export function currentAskedSignature() {
      const prefs = store.ui().prefs || DEFAULT_PREFS;
      return (prefs.highlightAsked === false ? 'off:' : 'on:') + memoryRevision;
    }

export function startAskedHighlight() {
      if (!askedHighlightSupported()) return () => {};
      let timer = null;
      function schedule(delay) {
        if (document.hidden) return;
        const minimum = Math.max(0, 700 - (Date.now() - askedHighlightLastRun));
        const wait = Math.max(typeof delay === 'number' ? delay : 340, minimum);
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          if (document.hidden) return;
          askedHighlightLastRun = Date.now();
          runAskedHighlight();
          askedHighlightSignature = currentAskedSignature();
        }, wait);
      }
      runAskedHighlight();
      askedHighlightSignature = currentAskedSignature();
      askedHighlightLastRun = Date.now();
      let observer = null;
      try {
        observer = new MutationObserver(records => { if (sourceChanged(records)) schedule(340); });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      } catch (error) {
        observer = null;
      }
      const resume = () => schedule(40);
      const onStorage = (event) => {
        if (event.key === STORAGE_MEMORY || event.key === null) resume();
      };
      window.addEventListener('storage', onStorage);
      document.addEventListener('visibilitychange', resume);
      const interval = setInterval(() => {
        if (currentAskedSignature() !== askedHighlightSignature) schedule(40);
      }, 1200);
      return () => {
        if (observer !== null) observer.disconnect();
        clearInterval(interval);
        window.removeEventListener('storage', onStorage);
        document.removeEventListener('visibilitychange', resume);
        if (timer !== null) clearTimeout(timer);
        try {
          CSS.highlights.delete(ASKED_HIGHLIGHT_NAME);
        } catch (error) {
          /* ignore */
        }
      };
    }
