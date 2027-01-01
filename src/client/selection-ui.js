import { selectedFormula } from './formula-selection.js';
import { React, h } from './shared.js';
import { activeBoardOf } from './board-model.js';
import { normalizeCitationSource } from './citations.js';
import { Markdown } from './markdown.js';
import { IconAsk } from './icons.js';
import { expandSelectionTerm, findMessageAnchor, findSelectionMemory, hydrateSelectionMemoryFromHost, recordSelectionMemory } from './selection-memory.js';
import { appendQAPair, attachAnchor, store } from './state.js';
import { clamp } from './util.js';
import { buildDocumentSource } from './document-source.js';

export function createSelectionUi(shared) {
  const { pickT } = shared;
function selectionQuoteRect() {
      if (typeof document === 'undefined') return null;
      const surface = document.querySelector('[data-text-interaction-surface]');
      if (surface === null || surface.getAttribute('aria-hidden') === 'true') return null;
      const buttons = surface.querySelectorAll('button');
      for (const button of buttons) {
        const rect = button.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return rect;
      }
      return null;
    }
function selectionSourceOf(element, text) {
      if (element === null || element === undefined || typeof element.closest !== 'function') return null;
      const docSurface = element.closest('[data-document-zoom-surface]');
      const docFrame = element.closest('[data-document-preview]') || element.closest('[data-textpreview-url]') || docSurface;
      if (docFrame !== null && docFrame !== undefined) {
        const surface = docSurface !== null && docSurface !== undefined ? docSurface : (docFrame.querySelector ? docFrame.querySelector('[data-document-zoom-surface]') : null);
        const layers = surface !== null && surface !== undefined && typeof surface.querySelectorAll === 'function' ? Array.from(surface.querySelectorAll('.textLayer')) : [];
        const anchorLayer = typeof element.closest === 'function' ? element.closest('.textLayer') : null;
        let pageAttribute = null;
        if (anchorLayer !== null) {
          const pageElement = typeof anchorLayer.closest === 'function' ? anchorLayer.closest('[data-pdf-page]') : null;
          if (pageElement !== null && pageElement !== undefined && typeof pageElement.getAttribute === 'function') {
            pageAttribute = pageElement.getAttribute('data-pdf-page');
          }
        }
        /* Text layers attach lazily, so the layer index is not the page
         * number once some pages are still placeholders. */
        const layerIndex = anchorLayer === null ? -1 : layers.indexOf(anchorLayer);
        const address = docFrame.getAttribute ? (docFrame.getAttribute('data-textpreview-url') || docFrame.getAttribute('data-document-preview') || '') : '';
        const previewRoot = typeof docFrame.closest === 'function' ? (docFrame.closest('[data-textpreview-url]') || docFrame) : docFrame;
        const pathElement = (previewRoot.querySelector ? previewRoot.querySelector('[data-textpreview-path]') : null)
          || (docFrame.querySelector ? docFrame.querySelector('[data-textpreview-path]') : null);
        const path = pathElement !== null && pathElement !== undefined && typeof pathElement.getAttribute === 'function'
          ? String(pathElement.getAttribute('title') || pathElement.textContent || '').trim()
          : '';
        const titleElement = (previewRoot.querySelector ? previewRoot.querySelector('[data-document-viewer-menu]') : null)
          || (docFrame.querySelector ? docFrame.querySelector('[data-document-viewer-menu]') : null)
          || (typeof document !== 'undefined' ? document.querySelector('[data-document-viewer-menu]') : null);
        const viewerTitle = titleElement !== null && titleElement !== undefined ? String(titleElement.getAttribute('title') || titleElement.textContent || '').trim() : '';
        const pageText = anchorLayer !== null && typeof anchorLayer.textContent === 'string'
          ? anchorLayer.textContent.replace(/\s+/g, ' ').trim().slice(0, 4000)
          : '';
        return buildDocumentSource({ address, path, viewerTitle, pageAttribute, layerIndex, pageText });
      }
      const chatNode = element.closest('[data-chat-flow-kind]');
      if (chatNode !== null && chatNode !== undefined) {
        const attribute = (name) => (typeof chatNode.getAttribute === 'function' ? chatNode.getAttribute(name) : null);
        const turnRaw = attribute('data-chat-turn');
        const turnNumber = turnRaw !== null && turnRaw !== '' ? Number(turnRaw) : NaN;
        const nodeKey = attribute('data-chat-node-key') || attribute('data-chat-flow-key') || '';
        return {
          kind: 'chat',
          turn: Number.isFinite(turnNumber) ? turnNumber : undefined,
          nodeKey: nodeKey !== '' ? nodeKey : undefined,
        };
      }
      return null;
    }
let documentQuoteBridge = { inputActions: null, sessionId: null };
function DocumentQuoteBridge(props) {
      const inputActions = props.inputActions;
      const sessionId = props.sessionId;
      React.useEffect(() => {
        documentQuoteBridge = { inputActions: inputActions !== undefined ? inputActions : null, sessionId: sessionId !== undefined ? sessionId : null };
        return () => {
          if (documentQuoteBridge.inputActions === inputActions) documentQuoteBridge = { inputActions: null, sessionId: null };
        };
      }, [inputActions, sessionId]);
      return null;
    }
function insertDocumentQuote(text) {
      const actions = documentQuoteBridge.inputActions;
      if (actions === null || actions === undefined || typeof actions.insertQuote !== 'function') return false;
      try {
        const inserted = actions.insertQuote(text);
        if (inserted === false) return false;
        try {
          const selection = window.getSelection();
          if (selection !== null && typeof selection.removeAllRanges === 'function') selection.removeAllRanges();
        } catch (error) {
          /* selection cleanup is best effort */
        }
        return true;
      } catch (error) {
        return false;
      }
    }
function selectionContextOf(element, selected, range) {
      if (typeof selected !== 'string' || selected.trim() === '') return '';
      let block = null;
      if (element && typeof element.closest === 'function') {
        block = element.closest('p,li,td,th,blockquote,[data-chat-flow-kind],[data-document-preview],[data-textpreview-url]');
      }
      let text = block !== null && block !== undefined && typeof block.textContent === 'string'
        ? block.textContent
        : (element !== null && element !== undefined && typeof element.textContent === 'string' ? element.textContent : '');
      if (text === '' && range !== null && range !== undefined && range.startContainer) {
        text = String(range.startContainer.textContent || '');
      }
      text = text.replace(/\s+/g, ' ').trim();
      if (text === '') return '';
      const index = text.indexOf(selected.trim());
      if (index === -1) return text.slice(0, 600);
      const start = Math.max(0, index - 240);
      const end = Math.min(text.length, index + selected.trim().length + 240);
      return text.slice(start, end).slice(0, 800);
    }
function SelectionToolbar(props) {
        const T = pickT(props);
        const [tip, setTip] = React.useState(null);

        React.useEffect(() => {
          function selectionInfo() {
            const selection = window.getSelection();
            if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
            const text = selection.toString().replace(/[\u200b\u2061-\u2064\ufeff]/g, '').trim();
            if (text === '' || text.length > 4000) return null;
            const anchor = selection.anchorNode;
            const element = anchor ? (anchor.nodeType === 1 ? anchor : anchor.parentElement) : null;
            let scope = 'page';
            let entryId = null;
            if (element && element.closest && element.closest('[data-drill]')) {
              if (element.closest('input, textarea, [contenteditable="true"]')) return null;
              const entryElement = element.closest('[data-drill-entry-id]');
              const anchorElement = element.closest('[data-drill-anchor]');
              const meaning = element.closest('.dsh-cgraph-meaning-body');
              if (!entryElement && !anchorElement && !meaning) return null;
              scope = meaning ? 'concept' : 'panel';
              entryId = entryElement ? entryElement.getAttribute('data-drill-entry-id') : null;
            }
            const range = selection.getRangeAt(0);
            const rect = range.getBoundingClientRect();
            if (!rect || (rect.width === 0 && rect.height === 0)) return null;
            const formula = selectedFormula(range);
            const term = formula || expandSelectionTerm(range, text);
            const source = selectionSourceOf(element, text);
            const contextText = selectionContextOf(element, text, range);
            return { text, term, rect, scope, entryId, source, contextText, formula };
          }
          function positionX(center) {
            const vw = window.innerWidth;
            return clamp(center, 120, Math.max(120, vw - 120));
          }
          function positionY(rect) {
            return rect.top > 96 ? rect.top - 38 : rect.bottom + 8;
          }
          function read() {
            const info = selectionInfo();
            if (info === null) {
              setTip(null);
              return;
            }
            const memory = !info.formula
              ? findSelectionMemory(info.text, info.term, {
                contextText: info.contextText,
                source: info.source,
                sessionId: store.ui().activeSessionId,
              })
              : null;
            if (info.scope === 'concept' && !memory) {
              setTip(null);
              return;
            }
            setTip({
              text: info.text,
              term: info.term,
              formula: info.formula,
              x: positionX(info.rect.left + info.rect.width / 2),
              y: positionY(info.rect),
              scope: info.scope,
              entryId: info.entryId,
              source: info.source,
              memory,
            });
          }
          function reposition() {
            const info = selectionInfo();
            if (info === null) {
              setTip(null);
              return;
            }
            const rect = info.rect;
            if (rect.bottom < -20 || rect.top > window.innerHeight + 20 || rect.right < 0 || rect.left > window.innerWidth) {
              setTip(null);
              return;
            }
            setTip((previous) => (previous === null
              ? null
              : Object.assign({}, previous, { x: positionX(rect.left + rect.width / 2), y: positionY(rect) })));
          }
          function clearOnEmpty() {
            const selection = window.getSelection();
            if (!selection || selection.isCollapsed) setTip(null);
          }
          function onPointerDown(event) {
            const target = event.target;
            if (target instanceof Element && target.closest && target.closest('[data-drill="select-bar"]')) return;
            setTip(null);
          }
          function onKeyDown(event) {
            if (event.key !== 'Escape') return;
            if (barRef.current) event.stopImmediatePropagation();
            setTip(null);
          }
          function onBlur() {
            setTip(null);
          }
          /* External selection ask bridge for readers and other host plugins.
           * The event is cancelable; preventDefault is the acknowledgment that
           * selects this flow. Its source is a document citation, so the board
           * keeps "文件名 · 第 N 页" with the quote. No other plugin API is
           * needed and the toolbar's own behavior is unchanged. */
          function onExternalAsk(event) {
            const detail = event && event.detail;
            if (detail === null || detail === undefined || typeof detail.text !== 'string') return;
            const quote = detail.text.trim();
            if (quote === '') return;
            if (typeof event.preventDefault === 'function') event.preventDefault();
            const source = normalizeCitationSource(detail.source);
            store.updateUi({
              open: true,
              pendingQuote: null,
              pendingAnchor: {
                kind: 'quote',
                quote: quote.slice(0, 4000),
                term: typeof detail.term === 'string' ? detail.term : '',
                messageId: null,
                text: '',
                source,
              },
            });
          }
          function refreshMemory() {
            if (window.__drillSessionToken || store.ui().prefs?.windowMode === 'standalone') {
              void hydrateSelectionMemoryFromHost(false);
            }
          }
          window.addEventListener('focus', refreshMemory);
          document.addEventListener('mouseup', read, true);
          document.addEventListener('keyup', read);
          document.addEventListener('selectionchange', clearOnEmpty);
          document.addEventListener('pointerdown', onPointerDown, true);
          document.addEventListener('scroll', reposition, true);
          document.addEventListener('keydown', onKeyDown, true);
          window.addEventListener('blur', onBlur);
          window.addEventListener('dsh-drill:ask-selection', onExternalAsk);
          return () => {
            window.removeEventListener('focus', refreshMemory);
            document.removeEventListener('mouseup', read, true);
            document.removeEventListener('keyup', read);
            document.removeEventListener('selectionchange', clearOnEmpty);
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('scroll', reposition, true);
            document.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('blur', onBlur);
            window.removeEventListener('dsh-drill:ask-selection', onExternalAsk);
          };
        }, []);

        const barRef = React.useRef(null);
        React.useLayoutEffect(() => {
          let frame = 0;
          let timer = null;
          let timer2 = null;
          const adjust = () => {
            const element = barRef.current;
            if (element === null || tip === null) return;
            element.style.transform = 'translateX(-50%)';
            const quoteRect = tip.scope === 'page' ? selectionQuoteRect() : null;
            const half = element.offsetWidth / 2;
            const fit = x => clamp(x, half + 6, Math.max(half + 6, innerWidth - half - 6));
            if (quoteRect === null) {
              element.style.left = fit(tip.x) + 'px';
              element.style.top = Math.max(6, Math.min(tip.y, innerHeight - element.offsetHeight - 6)) + 'px';
              delete element.dataset.aligned;
              return;
            }
            const barRect = element.getBoundingClientRect();
            const gap = 10;
            let center = quoteRect.left - gap - barRect.width / 2;
            let top = quoteRect.top + quoteRect.height / 2 - barRect.height / 2;
            if (center - barRect.width / 2 < 8) {
              center = quoteRect.right + gap + barRect.width / 2;
            }
            if (center + half > innerWidth - 6) {
              center = quoteRect.left + quoteRect.width / 2;
              top = quoteRect.top > barRect.height + gap ? quoteRect.top - barRect.height - gap : quoteRect.bottom + gap;
            }
            element.style.left = Math.round(fit(center)) + 'px';
            element.style.top = Math.round(Math.max(8, top)) + 'px';
            element.dataset.aligned = 'quote';
          };
          adjust();
          frame = requestAnimationFrame(adjust);
          timer = setTimeout(adjust, 140);
          timer2 = setTimeout(adjust, 380);
          return () => {
            cancelAnimationFrame(frame);
            if (timer !== null) clearTimeout(timer);
            if (timer2 !== null) clearTimeout(timer2);
          };
        }, [tip]);

        if (tip === null) return null;
        return h('div', {
          ref: barRef,
          className: 'dsh-drill-select-bar',
          'data-drill': 'select-bar',
          style: { left: tip.x + 'px', top: tip.y + 'px' },
        },
          tip.scope === 'concept' ? null : h('button', {
            type: 'button',
            className: 'dsh-drill-select',
            title: T('select.title'),
            onMouseDown: (event) => event.preventDefault(),
            onClick: () => {
              if (tip.scope === 'panel') {
                store.updateUi({ selectionAsk: { entryId: tip.entryId, quote: tip.text, term: tip.term, time: Date.now() } });
                setTip(null);
                return;
              }
              const found = findMessageAnchor(tip.formula ? tip.formula.slice(1, -1) : tip.text);
              const source = normalizeCitationSource(tip.source);
              if (source !== null && source.kind === 'chat' && found !== null) source.messageId = found.messageId;
              store.updateUi({
                open: true,
                pendingQuote: null,
                pendingAnchor: {
                  kind: 'quote',
                  quote: tip.text,
                  term: typeof tip.term === 'string' ? tip.term : '',
                  messageId: found === null ? null : found.messageId,
                  text: found === null ? '' : found.text,
                  source,
                },
              });
              setTip(null);
            },
          }, h(IconAsk), T('select.label')),
          tip.scope === 'page' && tip.source?.kind === 'document'
            ? h('button', {
              type: 'button',
              className: 'dsh-drill-select dsh-drill-select-quote',
              title: T('select.quoteDocTitle'),
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => {
                if (insertDocumentQuote(tip.text)) {
                  setTip(null);
                  return;
                }
                const found = findMessageAnchor(tip.text);
                const source = normalizeCitationSource(tip.source);
                store.updateUi({
                  open: true,
                  pendingQuote: null,
                  pendingAnchor: {
                    kind: 'quote',
                    quote: tip.text,
                    term: typeof tip.term === 'string' ? tip.term : '',
                    messageId: found === null ? null : found.messageId,
                    text: found === null ? '' : found.text,
                    source,
                  },
                });
                setTip(null);
              },
            }, T('select.quoteDoc'))
            : null,
          tip.preview ? h('div', { className: 'dsh-drill-reuse-preview' },
            h(Markdown, { text: tip.memory.answer, t: T }))
          : tip.memory ? h('button', {
            type: 'button',
            className: 'dsh-drill-select dsh-drill-select-memory',
            title: T('select.lastAnswerTitle') + (tip.memory.term ? '\n匹配：' + tip.memory.term : ''),
            onMouseDown: (event) => event.preventDefault(),
            onClick: () => {
              const memory = tip.memory;
              if (tip.scope === 'concept') {
                setTip({ ...tip, preview: true });
                return;
              }
              if (tip.scope === 'panel') {
                store.updateUi({ memoryPreview: memory });
                setTip(null);
                return;
              }
              const current = store.ui();
              const currentSession = typeof current.activeSessionId === 'string' ? current.activeSessionId : '';
              if (currentSession !== '') {
                const existing = store.session(currentSession).boards.find(board =>
                  board.id === memory.boardId && board.entries.some(entry => entry.id === memory.answerId));
                if (existing && memory.sessionId === currentSession) {
                  store.updateUi({ open: true, memoryJump: { sessionId: currentSession, boardId: existing.id, answerId: memory.answerId } });
                  setTip(null);
                  return;
                }
                /* Reuse material in this conversation's own board. The original
                 * Session/board ids are only provenance; never switch the user
                 * away from the conversation they are reading. */
                const term = typeof memory.term === 'string' && memory.term !== '' ? memory.term : tip.term;
                const found = findMessageAnchor(tip.text);
                const source = normalizeCitationSource(tip.source);
                const boardId = attachAnchor(currentSession, {
                  kind: 'quote',
                  quote: tip.text,
                  term,
                  messageId: found === null ? null : found.messageId,
                  text: found === null ? '' : found.text,
                  source,
                }) || (() => {
                  const board = activeBoardOf(store.session(currentSession));
                  return board !== null ? board.id : null;
                })();
                if (boardId !== null && typeof memory.answer === 'string' && memory.answer.trim() !== '') {
                  const question = typeof memory.question === 'string' && memory.question.trim() !== ''
                    ? memory.question
                    : '解释「' + (term !== '' ? term : tip.text.slice(0, 80)) + '」';
                  const answerId = appendQAPair(currentSession, question, tip.text, null, memory.answer, false, boardId, false, '');
                  if (answerId !== null) {
                    recordSelectionMemory({
                      quote: tip.text,
                      term,
                      kind: memory.kind === 'concept' ? 'concept' : 'qa',
                      question,
                      answer: memory.answer,
                      sessionId: currentSession,
                      boardId,
                      answerId,
                      aliases: memory.aliases,
                      context: memory.context,
                      source,
                    });
                    store.updateUi({
                      open: true,
                      activeSessionId: currentSession,
                      pendingAnchor: null,
                      selectionAsk: null,
                      pendingQuote: null,
                      memoryPreview: null,
                      memoryJump: {
                        sessionId: currentSession,
                        boardId,
                        answerId,
                        at: Date.now(),
                      },
                    });
                    setTip(null);
                    return;
                  }
                }
              }
              /* No current conversation (or the insert failed): keep the legacy
               * jump/preview fallback instead of silently doing nothing. */
              const targetSession = typeof memory.sessionId === 'string' && memory.sessionId !== ''
                ? memory.sessionId
                : current.activeSessionId;
              if (typeof memory.boardId === 'string' && memory.boardId !== ''
                && typeof memory.answerId === 'string' && memory.answerId !== '') {
                store.updateUi({
                  open: true,
                  activeSessionId: targetSession,
                  pendingAnchor: null,
                  selectionAsk: null,
                  pendingQuote: null,
                  memoryPreview: null,
                  memoryJump: {
                    sessionId: memory.sessionId || null,
                    boardId: memory.boardId,
                    answerId: memory.answerId,
                    at: Date.now(),
                  },
                });
              } else {
                /* Legacy records have no board/entry identity; keep the
                 * preview as a fallback instead of silently doing nothing. */
                store.updateUi({
                  open: true,
                  activeSessionId: targetSession,
                  pendingAnchor: null,
                  selectionAsk: null,
                  pendingQuote: null,
                  memoryPreview: memory,
                });
              }
              setTip(null);
            },
          }, h(IconAsk), T('select.lastAnswer') + (tip.memory.term ? ' · ' + tip.memory.term.slice(0, 14) : '')) : null
        );
      }
  return { DocumentQuoteBridge, SelectionToolbar, selectionSourceOf };
}
