import { branchPlan, prepareBranches } from './concept-rules.js';
import { resizeBounds } from '../../helper/docking.js';
import { symbolContext } from './formula-selection.js';
import { studyMode } from './concept-study.js';
import { React, h } from './shared.js';
import { activeBoardOf, boardStats, boardTitleOf, entriesByParent, entryPath, lastAnswerIdOf } from './board-model.js';
import { citationNumberForQuote, jumpToQuoteText, normalizeCitationSource, recordCitation, reportKgIngest, sourceSummary } from './citations.js';
import { DrillErrorCard, DrillLauncherErrorCard, recordDrillDiag, useRevision } from './diagnostics.js';
import { CopyButton, IconAsk, IconBack, IconChevronDown, IconChevronUp, IconClose, IconDockLeft, IconDockRight, IconLabel, IconRetry, IconSliders, IconStop } from './icons.js';
import { Markdown, sanitizeAnswerText } from './markdown.js';
import { splitConceptBranches } from './concept-branches.js';
import { collectConceptBranches, findConceptExplanation, isGeneratedConceptQuestionText } from './concept-map-model.js';
import { splitTopic, ANSWER_CONCEPT_MARKUP_RULES, CONCEPT_STYLE_RULES, DEFAULT_CONCEPT_METHOD, conceptRequestFor } from './concept-generation.js';
import { stripHighlightMarkers } from './concept-markup.js';
import { ConceptMapPanel } from './concept-map-panel.js';
import { useConfirm } from './confirm-dialog.js';
import { pullDrillSettings, pushDrillSettings, readModelChoice, writeModelChoice } from './prefs.js';
import { findConceptMemory, findReusableSelectionMemory, formatMemoryTime, plainMarkdownText, recordSelectionMemory, rememberMessageText } from './selection-memory.js';
import { PrefsRows } from './settings-ui.js';
import { COMMON_STYLE_RULES, DEFAULT_PREFS, EXAMPLE_ANSWER_REQUEST, FOLLOWUP_ANSWER_REQUEST, HIGHLIGHT_COLORS, MODELS_ROUTE, PROMPT_PRESET_KEYS, wantsConceptExplanation, wantsWorkedExample } from './shared.js';
import { activateBoard, appendExplanationVersion, appendQAPair, appendToAnswer, attachAnchor, createBoard, deleteBoard, deleteTurn, goBackBoard, hydrateSession, saveBoardOrganization, scheduleHostSync, store } from './state.js';
import { buildContext, clamp, latestAnswerText, makeFetcher, messageText, truncate } from './util.js';
import { helperRoute, startHelperDrag, useDetachedWindow } from './detached-window.js';

export function createPanel(shared) {
  const { ctx, pickT, sendQuestion, askInlineStream } = shared;
function PinAction(props) {
        const T = pickT(props);
        const messageId = props.messageId;
        const position = React.useRef(null);
        const text = props.useChat((snapshot) => messageText(snapshot, messageId, position));

        React.useEffect(() => {
          if (!text) return undefined;
          return rememberMessageText(messageId, text);
        }, [messageId, text]);

        React.useEffect(() => {
          hydrateSession(props.sessionId);
        }, [props.sessionId]);

        if (!text) return null;
        return h('button', {
          type: 'button',
          className: 'dsh-drill-pin',
          title: T('pin.title'),
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            const currentUi = store.ui();
            const currentBoard = activeBoardOf(store.session(props.sessionId));
            const keepCurrent = currentUi.open === true
              && String(currentUi.activeSessionId) === String(props.sessionId)
              && currentBoard !== null
              && currentBoard.entries.length > 0;
            store.updateUi({
              open: true,
              activeSessionId: props.sessionId,
              pendingQuote: null,
              pendingAnchor: {
                kind: 'answer',
                messageId: messageId === undefined || messageId === null ? null : String(messageId),
                quote: '',
                text,
                keepBoard: keepCurrent,
              },
            });
          },
        }, h(IconAsk), T('pin.label'));
      }
function Launcher(props) {
        const T = pickT(props);
        const sessionId = props.sessionId;
        useRevision();
        const state = store.session(sessionId);
        const board = activeBoardOf(state);
        const stats = boardStats(board);
        const ui = store.ui();
        const latest = props.useChat((snapshot) => latestAnswerText(snapshot));
        const contextText = props.useChat((snapshot) => buildContext(snapshot));
        const open = ui.open === true && String(ui.activeSessionId) === String(sessionId);
        const toggleOpen = () => {
          if (open) store.updateUi({ open: false });
          else store.updateUi({ open: true, activeSessionId: sessionId });
        };

        React.useEffect(() => {
          hydrateSession(sessionId);
        }, [sessionId]);

        React.useEffect(() => {
          store.setContext(contextText);
        }, [contextText]);

        React.useEffect(() => {
          if (String(store.ui().activeSessionId) !== String(sessionId)) {
            store.updateUi({ activeSessionId: sessionId });
          }
        }, [sessionId]);

        const fill = ui.fillRequest;
        React.useEffect(() => {
          if (!fill || String(fill.sessionId) !== String(sessionId)) return;
          if (props.inputActions && typeof props.inputActions.setDraft === 'function') {
            props.inputActions.setDraft(fill.text);
          }
          store.updateUi({ fillRequest: null });
        }, [fill, sessionId]);

        try {
          const anchorTitle = board === null ? '' : boardTitleOf(board);
          const boardLabel = board === null
            ? T('panel.emptyBoard')
            : (anchorTitle !== '' ? anchorTitle : (board.anchor.kind === 'none' ? T('panel.emptyBoard') : T('panel.untitledBoard')));
          const meta = board !== null && stats.threads > 0
            ? boardLabel + ' · ' + T('panel.threads') + ' ' + String(stats.threads) + ' · ' + T('panel.answers') + ' ' + String(stats.answers)
            : boardLabel;
          const tooltip = T('panel.title') + (meta !== '' ? ' · ' + meta : '') + ' · ' + (open ? T('panel.close') : T('panel.open'));
          const answerCount = Number(stats.answers) || 0;
          return h('div', {
            className: open ? 'dsh-drill-launcher is-open' : 'dsh-drill-launcher',
            'data-drill': 'launcher',
            'data-open': open ? 'true' : 'false',
          },
            h('button', {
              type: 'button',
              className: 'dsh-drill-launcher-main',
              title: tooltip,
              'aria-label': tooltip,
              'aria-expanded': open ? 'true' : 'false',
              onClick: toggleOpen,
            },
              h('span', { className: 'dsh-drill-launcher-mark', 'aria-hidden': 'true' }, h(IconAsk)),
              answerCount > 0 ? h('span', { className: 'dsh-drill-launcher-count', 'aria-hidden': 'true' }, String(answerCount)) : null),
            board !== null && board.anchor.kind === 'none' && latest ? h('button', {
              type: 'button',
              className: 'dsh-drill-launcher-pin',
              onClick: () => {
                store.updateUi({
                  open: true,
                  activeSessionId: sessionId,
                  pendingQuote: null,
                  pendingAnchor: { kind: 'answer', messageId: null, quote: '', text: latest },
                });
              },
            }, T('panel.pinLatest')) : null,
          );
        } catch (error) {
          recordDrillDiag('launcher', error);
          return h(DrillLauncherErrorCard, { error });
        }
      }
function BoardMenu(props) {
        const T = props.t;
        const state = props.state;
        const activeId = state.activeBoardId;
        return h('div', {
          className: 'dsh-drill-popover dsh-drill-boards',
          'data-drill': 'boards',
          onPointerDown: (event) => event.stopPropagation(),
        },
          h('div', { className: 'dsh-drill-popover-head' },
            h('span', { className: 'dsh-drill-popover-title' }, T('panel.boardMenuTitle')),
            h('button', { type: 'button', className: 'dsh-drill-btn', onClick: props.onCreate }, '＋ ', T('panel.newBoard'))
          ),
          h('div', { className: 'dsh-drill-board-list' },
            state.boards.map((board) => {
              const title = boardTitleOf(board) || (board.anchor.kind === 'none' ? T('panel.emptyBoard') : T('panel.untitledBoard'));
              const stats = boardStats(board);
              return h('div', { key: board.id, className: board.id === activeId ? 'dsh-drill-board-row on' : 'dsh-drill-board-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-drill-board-pick',
                  onClick: () => props.onActivate(board.id),
                },
                  h('span', { className: 'dsh-drill-board-name' }, title),
                  h('span', { className: 'dsh-drill-board-meta' }, T('panel.threads') + ' ' + String(stats.threads) + ' · ' + T('panel.answers') + ' ' + String(stats.answers))
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-drill-iconbtn',
                  title: T('panel.deleteBoard'),
                  'aria-label': T('panel.deleteBoard'),
                  onClick: () => props.onDelete(board.id),
                }, h(IconClose))
              );
            })
          )
        );
      }
// The panel owns the draft across close/detach. Only the composer subscribes
// to keystrokes, so editing never walks the board or rerenders its formulas.
function createDraft(value) {
  let notify;
  return {
    get: () => value,
    set(next) {
      value = typeof next === 'function' ? next(value) : next;
      notify?.();
    },
    subscribe(listener) {
      notify = listener;
      return () => { notify = undefined; };
    },
  };
}

function DraftComposer({ model, inputRef, T, busy, handling, placeholder, presetTexts, applyPreset, askInlineNow }) {
  const draft = React.useSyncExternalStore(model.subscribe, model.get);
  React.useLayoutEffect(() => {
    if (CSS.supports('field-sizing', 'content')) return;
    const field = inputRef.current;
    field.style.height = 'auto';
    field.style.height = Math.min(150, Math.max(36, field.scrollHeight)) + 'px';
  }, [draft, inputRef]);
  return h('div', { className: 'dsh-drill-composer' },
    h('textarea', {
      ref: inputRef,
      className: 'dsh-drill-input',
      rows: 1,
      value: draft,
      placeholder,
      onChange: (event) => model.set(event.target.value),
      onKeyDown: (event) => {
        const composing = event.isComposing === true || (event.nativeEvent && event.nativeEvent.isComposing === true);
        if (event.altKey && !event.ctrlKey && !event.metaKey && /^[1-9]$/.test(event.key)) {
          const presetIndex = Number(event.key) - 1;
          if (presetIndex < presetTexts.length) {
            event.preventDefault();
            applyPreset(presetIndex);
            return;
          }
        }
        if (event.key === 'Enter' && !event.shiftKey && !composing) {
          event.preventDefault();
          askInlineNow();
        }
      },
    }),
    h('button', {
      type: 'button',
      className: 'dsh-drill-btn dsh-drill-send dsh-drill-send-btn',
      disabled: busy || handling || draft.trim() === '',
      title: T('panel.ask'),
      onClick: askInlineNow,
    }, busy ? '…' : T('panel.ask'))
  );
}

function DrillPanel(props) {
        const T = pickT(props);
        const external = props.external;
        useRevision();
        const ui = store.ui();
        const sessionId = ui.activeSessionId;
        const prefs = ui.prefs || DEFAULT_PREFS;
        const presetTexts = Array.isArray(prefs.presets) && prefs.presets.length > 0
          ? prefs.presets
          : PROMPT_PRESET_KEYS.map((key) => T(key));
        const [drag, setDrag] = React.useState(null);
        const [draft] = React.useState(() => createDraft(external?.draft || ''));
        const setDraft = draft.set;
        const [pending, setPending] = React.useState(null);
        const [notice, setNotice] = React.useState(null);
        const [hovered, setHovered] = React.useState(false);
        const [focused, setFocused] = React.useState(false);
        const [locked, setLocked] = React.useState(false);
        const [graceOpaque, setGraceOpaque] = React.useState(false);
        const [prefsOpen, setPrefsOpen] = React.useState(false);
        const [boardsOpen, setBoardsOpen] = React.useState(false);
        const [expandedAnchor, setExpandedAnchor] = React.useState(false);
        const [conceptOpen, setConceptOpen] = React.useState(false);
        const [conceptSeed, setConceptSeed] = React.useState(null);
        const [conceptClosing, setConceptClosing] = React.useState(false);
        const [conceptSettled, setConceptSettled] = React.useState(true);
        const [conceptPreparing, setConceptPreparing] = React.useState(false);
        const conceptCloseTimer = React.useRef(null);
        const conceptSettleTimer = React.useRef(null);
        const boardPosition = React.useRef(null);
        const conceptPrepareToken = React.useRef(0);
        const [replyTargetId, setReplyTargetId] = React.useState(null);
        const [selectionQuote, setSelectionQuote] = React.useState('');
        const [selectionTerm, setSelectionTerm] = React.useState('');
        const [focusEntryId, setFocusEntryId] = React.useState(null);
        const [collapsedTurns, setCollapsedTurns] = React.useState(() => new Set());
        const [lastAnswerId, setLastAnswerId] = React.useState(null);
        const [highlightId, setHighlightId] = React.useState(null);
        const [modelChoice, setModelChoice] = React.useState(readModelChoice);
        React.useEffect(() => {
          const onModelChanged = () => setModelChoice(readModelChoice());
          window.addEventListener('dsh-drill:model-changed', onModelChanged);
          return () => window.removeEventListener('dsh-drill:model-changed', onModelChanged);
        }, []);
        const [modelCatalog, setModelCatalog] = React.useState(null);
        const [modelOpen, setModelOpen] = React.useState(false);
        const [modelError, setModelError] = React.useState('');
        const [lastUsedModel, setLastUsedModel] = React.useState('');
        const inFlightRef = React.useRef(false);
        const panelRef = React.useRef(null);
        const [viewport, setViewport] = React.useState(() => [window.innerWidth, window.innerHeight]);
        React.useEffect(() => {
          if (!external) {
            const resize = () => setViewport([window.innerWidth, window.innerHeight]);
            window.addEventListener('resize', resize);
            return () => window.removeEventListener('resize', resize);
          }
          pullDrillSettings();
          const timer = setInterval(pullDrillSettings, 8000);
          return () => clearInterval(timer);
        }, [external]);
        const wheelRef = React.useCallback(node => {
          panelRef.current = node;
          if (!node) return;
          node.onwheel = event => {
            if (!event.ctrlKey || !event.deltaY) return;
            event.preventDefault();
            event.stopPropagation();
            const zoom = clamp((store.ui().zoom || 100) + (event.deltaY < 0 ? 10 : -10), 80, 200);
            store.updateUi({ zoom });
          };
        }, []);
        const dragStart = React.useRef(null);
        const openedRef = React.useRef(false);
        const inputRef = React.useRef(null);
        const threadRef = React.useRef(null);
        const pendingRef = React.useRef(null);
        const abortRef = React.useRef(null);
        const carriedComposition = React.useRef(external?.composition);
        const standaloneTriedRef = React.useRef(false);
        const previousWindowMode = React.useRef(prefs.windowMode === 'standalone' ? 'standalone' : 'embedded');

        function restoreComposition(composition) {
          setReplyTargetId(composition?.replyTargetId || null);
          setSelectionQuote(composition?.selectionQuote || '');
          setSelectionTerm(composition?.selectionTerm || '');
        }

        function focusComposer() {
          requestAnimationFrame(() => {
            const input = inputRef.current;
            if (!input) return;
            input.focus();
            if (typeof input.scrollIntoView === 'function') input.scrollIntoView({ block: 'nearest' });
          });
        }

        React.useEffect(() => {
          if (external) focusComposer();
        }, [external]);

        const sessionState = sessionId === null || sessionId === undefined ? null : store.session(sessionId);
        const board = activeBoardOf(sessionState);
        const stats = boardStats(board);
        const busy = pending !== null && pending.streaming === true;
        const composition = React.useMemo(() => ({ replyTargetId, selectionQuote, selectionTerm }), [replyTargetId, selectionQuote, selectionTerm]);
        const detached = useDetachedWindow({
          external,
          busy,
          readSnapshot: () => ({
            sessionId: String(sessionId), state: store.session(sessionId), draft: draft.get().slice(0, 12000),
            context: store.getContext().slice(0, 18000), prefs: store.ui().prefs, model: modelChoice,
            composition,
            scrollTop: threadRef.current ? threadRef.current.scrollTop : 0,
            language: document.documentElement.lang,
            dark: document.documentElement.dataset.theme === 'dark' || getComputedStyle(document.documentElement).colorScheme === 'dark',
          }),
          readBounds: () => {
            const panel = panelRef.current;
            if (panel) {
              const rect = panel.getBoundingClientRect();
              return {
                x: window.screenX + rect.left,
                y: window.screenY + rect.top,
                width: rect.width,
                height: rect.height,
              };
            }
            const width = 470;
            const height = Math.min(700, Math.max(420, window.innerHeight - 140));
            return {
              x: window.screenX + Math.max(16, window.innerWidth - width - 24),
              y: window.screenY + 80,
              width,
              height,
            };
          },
          restore: (snapshot) => {
            if (sessionId !== snapshot.sessionId || board?.id !== activeBoardOf(snapshot.state)?.id) {
              carriedComposition.current = snapshot.composition;
            }
            store.adopt(snapshot.sessionId, snapshot.state);
            scheduleHostSync(snapshot.sessionId, store.session(snapshot.sessionId));
            setDraft(snapshot.draft || '');
            setModelChoice(snapshot.model || null);
            restoreComposition(snapshot.composition);
            standaloneTriedRef.current = false;
            const currentPrefs = store.ui().prefs || DEFAULT_PREFS;
            const hasPending = store.ui().pendingAnchor !== null && store.ui().pendingAnchor !== undefined;
            if (currentPrefs.windowMode === 'standalone') {
              store.updateUi({ open: hasPending, activeSessionId: snapshot.sessionId });
            } else if (!hasPending) {
              store.updateUi({ open: true, activeSessionId: snapshot.sessionId });
            }
            const scrollTop = typeof snapshot.scrollTop === 'number' && Number.isFinite(snapshot.scrollTop) ? snapshot.scrollTop : null;
            if (scrollTop !== null) {
              requestAnimationFrame(() => requestAnimationFrame(() => {
                if (threadRef.current) threadRef.current.scrollTop = scrollTop;
              }));
            }
          },
          reportError: (message) => setNotice({ kind: 'error', text: message }),
        });
        const helperWindowApi = external && typeof window !== 'undefined'
          && window.__drillWindow && typeof window.__drillWindow === 'object' ? window.__drillWindow : null;
        const helperDockable = helperWindowApi !== null && typeof helperWindowApi.dock === 'function';
        const [dockSide, setDockSide] = React.useState('none');
        React.useEffect(() => {
          const api = external && typeof window !== 'undefined' ? window.__drillWindow : null;
          if (!api || typeof api.onDockState !== 'function') return undefined;
          if (typeof api.getDockSide === 'function') {
            const initial = api.getDockSide();
            setDockSide(initial === 'left' || initial === 'right' ? initial : 'none');
          }
          api.onDockState((side) => {
            setDockSide(side === 'left' || side === 'right' ? side : 'none');
          });
          return undefined;
        }, [external]);
        const confirmDialog = useConfirm();
        React.useEffect(() => {
          if (ui.open !== true) confirmDialog.dismiss();
        }, [ui.open, confirmDialog.dismiss]);
        React.useEffect(() => {
          if (!external) return;
          const unsubscribe = window.__drillWindow?.onConceptViewSettled?.((active) => {
            if (!active || !conceptSettleTimer.current) return;
            clearTimeout(conceptSettleTimer.current);
            conceptSettleTimer.current = null;
            setConceptSettled(true);
          });
          return () => {
            unsubscribe?.();
            clearTimeout(conceptSettleTimer.current);
          };
        }, [external]);
        React.useLayoutEffect(() => {
          if (conceptOpen || !boardPosition.current) return;
          const { thread, top, trigger } = boardPosition.current;
          boardPosition.current = null;
          if (thread && thread === threadRef.current) thread.scrollTop = top;
          if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        }, [conceptOpen]);
        React.useEffect(() => {
          if (!conceptOpen || (conceptSettled && !conceptPreparing)) return;
          function cancel(event) {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            closeConceptMap();
          }
          document.addEventListener('keydown', cancel, true);
          return () => document.removeEventListener('keydown', cancel, true);
        }, [conceptOpen, conceptPreparing, conceptSettled]);
        React.useEffect(() => () => {
          if (conceptCloseTimer.current) {
            clearTimeout(conceptCloseTimer.current);
            conceptCloseTimer.current = null;
          }
        }, []);
        React.useEffect(() => {
          if (!prefsOpen) return undefined;
          function onPointerDownOutside(event) {
            const target = event.target;
            if (!target || typeof target.closest !== 'function') return;
            if (target.closest('[data-drill="prefs"]')) return;
            if (target.closest('[data-drill-prefs-toggle="true"]')) return;
            setPrefsOpen(false);
          }
          document.addEventListener('pointerdown', onPointerDownOutside, true);
          return () => document.removeEventListener('pointerdown', onPointerDownOutside, true);
        }, [prefsOpen]);
        const byParent = entriesByParent(board ? board.entries : []);
        const byId = new Map((board ? board.entries : []).map((entry) => [entry.id, entry]));
        const roots = (byParent.get('') || []).filter((entry) => entry.role === 'question');
        const history = sessionState ? sessionState.boardHistory || [] : [];
        const entryCount = board ? board.entries.length : 0;

        function conceptAnchorTermOf() {
          const anchor = board && board.anchor ? board.anchor : null;
          let term = anchor && typeof anchor.term === 'string' ? anchor.term.trim() : '';
          if (term === '' && anchor && anchor.kind === 'quote' && typeof anchor.quote === 'string') {
            const quote = anchor.quote.trim();
            const rootQuestion = roots.length > 0 ? roots[0].text : '';
            if (quote !== '' && quote.length <= 40 && !/[。！？!?；;\n]/.test(quote) && !/^(为什么|为何|怎么|如何|是否)/.test(quote)
              && isConceptFollowUpQuestion(rootQuestion, quote)) term = quote;
          }
          if (term === '' || term.length > 40 || /[。！？!?；;\n]/.test(term)) return '';
          return term;
        }

        function isConceptFollowUpQuestion(text, term) {
          const value = typeof text === 'string' ? text.trim() : '';
          if (value === '' || term === '') return false;
          if (wantsConceptExplanation(value)) return true;
          if (/^(请|帮我|麻烦)?\s*(解释|解释一下|解释下|介绍|介绍一下|介绍下|说明|说明一下|讲讲|讲一下|说说|说一下|定义|含义)[。.!！?？]*$/.test(value)) return true;
          return value.includes(term) && /解释|介绍|说明|定义|含义|概念|是什么/.test(value);
        }

        function rootConceptNameOf() {
          if (board === null) return '';
          if (rootIsConcept()) return conceptAnchorTermOf();
          if (board?.topic && board.topicRoot === roots[0]?.id) return board.topic;
          if (roots.length > 0) {
            return conceptAnchorTermOf() || T('panel.topicPending');
          }
          const anchor = board.anchor && typeof board.anchor === 'object' ? board.anchor : null;
          if (anchor) {
            const quote = truncate(plainMarkdownText(anchor.quote || anchor.text || ''), 48);
            if (quote !== '') return quote;
          }
          return '';
        }

        function rootIsConcept() {
          const term = conceptAnchorTermOf();
          if (term === '') return false;
          const pair = rootBasePairOf();
          if (pair === null) return true;
          return isConceptFollowUpQuestion(pair.question.text, term);
        }

        function rootAnswerIdOf() {
          const base = rootBaseAnswerIdOf();
          const term = conceptAnchorTermOf();
          if (base !== null && term !== '') {
            const explanation = findConceptExplanation(board, term, base);
            if (explanation !== null && explanation.answer) return explanation.answer.id;
          }
          return base;
        }

        function rootBaseAnswerIdOf() {
          const pair = rootBasePairOf();
          return pair === null ? null : pair.answer.id;
        }

        function rootBasePairOf() {
          for (const question of roots) {
            const answer = (byParent.get(question.id) || []).find((entry) => entry.role === 'answer');
            if (answer !== undefined && answer !== null) return { question, answer };
          }
          return null;
        }

        function isConceptMarkedAnswer(text) {
          return /\{\{\s*(?:概念|concept|c|[123])\s*\|/i.test(String(text === undefined || text === null ? '' : text));
        }

        function conceptRootPlan() {
          const term = conceptAnchorTermOf();
          if (term === '') return null;
          const pair = rootBasePairOf();
          if (pair === null) return null;
          if (isConceptMarkedAnswer(pair.answer.text)) return null;
          if (findConceptExplanation(board, term, pair.answer.id) !== null) return null;
          if (!isConceptFollowUpQuestion(pair.question.text, term)) return null;
          return { term, baseId: pair.answer.id };
        }

        function answerAllowsLegacyConceptChips(answer) {
          if (!answer) return false;
          const question = answer.parentId ? byId.get(answer.parentId) : null;
          if (question && isGeneratedConceptQuestionText(question.text)) return true;
          const pair = rootBasePairOf();
          return Boolean(pair && pair.answer.id === answer.id && rootIsConcept());
        }

        function updatePending(next) {
          pendingRef.current = next;
          setPending(next);
        }

        React.useEffect(() => {
          if (!notice || notice.kind !== 'ok') return undefined;
          const timer = setTimeout(() => setNotice(null), 2500);
          return () => clearTimeout(timer);
        }, [notice]);

        React.useEffect(() => {
          if (ui.open !== true) return undefined;
          function syncFocus() {
            const panel = panelRef.current;
            if (!panel) return;
            const active = document.activeElement;
            setFocused(active instanceof Node && panel.contains(active));
          }
          function onPointerDown(event) {
            const panel = panelRef.current;
            if (!panel) return;
            if (!(event.target instanceof Node) || !panel.contains(event.target)) setFocused(false);
          }
          document.addEventListener('pointerdown', onPointerDown, true);
          document.addEventListener('focusin', syncFocus, true);
          document.addEventListener('focusout', syncFocus, true);
          return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('focusin', syncFocus, true);
            document.removeEventListener('focusout', syncFocus, true);
          };
        }, [ui.open]);

        React.useEffect(() => {
          if (ui.open !== true || modelCatalog !== null) return undefined;
          let alive = true;
          (async () => {
            let loaded = null;
            try {
              const fetcher = makeFetcher();
              if (fetcher !== undefined) {
                const target = helperRoute(MODELS_ROUTE);
                const response = await fetcher(target.url, { method: 'GET', headers: { accept: 'application/json', ...target.headers } });
                let data = null;
                try {
                  data = await response.json();
                } catch (error) {
                  data = null;
                }
                if (response.ok && data !== null && data.ok === true && Array.isArray(data.groups)) {
                  loaded = { groups: data.groups };
                }
              }
            } catch (error) {
              loaded = null;
            }
            if (loaded === null) {
              try {
                const remote = typeof ctx.get === 'function' ? ctx.get('remote') : ctx.remote;
                const sessionApi = remote !== null && remote !== undefined ? remote.session : undefined;
                if (sessionApi && typeof sessionApi.modelCatalog === 'function') {
                  const catalog = await sessionApi.modelCatalog();
                  if (catalog !== null && typeof catalog === 'object' && Array.isArray(catalog.groups)) loaded = { groups: catalog.groups };
                }
              } catch (error) {
                loaded = null;
              }
            }
            if (!alive) return;
            if (loaded === null) {
              setModelError('unavailable');
              return;
            }
            setModelCatalog(loaded);
            setModelError('');
          })();
          return () => {
            alive = false;
          };
        }, [ui.open, modelCatalog]);

        function modelDisplayName(provider, modelId) {
          const groups = modelCatalog !== null && Array.isArray(modelCatalog.groups) ? modelCatalog.groups : [];
          for (const group of groups) {
            if (group === null || group === undefined || group.id !== provider) continue;
            const models = Array.isArray(group.models) ? group.models : [];
            for (const model of models) {
              if (model !== null && model !== undefined && model.id === modelId) {
                return typeof model.name === 'string' && model.name !== '' ? model.name : modelId;
              }
            }
          }
          return modelId;
        }

        function chooseModel(next) {
          setModelChoice(next);
          writeModelChoice(next);
          setModelOpen(false);
          pushDrillSettings({ model: next === null ? null : { provider: next.provider, model: next.model } });
        }

        function recordUsedModel(result) {
          pullDrillSettings();
          const used = result !== null && result !== undefined && typeof result.model === 'string' ? result.model : '';
          if (used !== '') setLastUsedModel(used);
          return used;
        }

        function modelFallbackText(used) {
          if (used === '' || modelChoice === null) return '';
          const wanted = modelChoice.provider + '/' + modelChoice.model;
          if (used === wanted) return '';
          return T('panel.modelFallback').split('{model}').join(used);
        }

        const currentModelLabel = modelChoice === null
          ? (lastUsedModel !== '' ? T('panel.modelAutoShort') + ' · ' + lastUsedModel : T('panel.modelAutoShort'))
          : modelDisplayName(modelChoice.provider, modelChoice.model);

        function buildModelPopover(inline) {
          const rows = [];
          rows.push(h('div', { className: 'dsh-drill-model-note', key: 'note' }, T('panel.modelHint')));
          rows.push(h('button', {
            type: 'button',
            key: '__auto',
            className: modelChoice === null ? 'dsh-drill-model-row on' : 'dsh-drill-model-row',
            onClick: () => chooseModel(null),
          },
            h('span', { className: 'dsh-drill-model-row-name' }, T('panel.modelAuto'), modelChoice === null ? h('span', { className: 'dsh-drill-model-check' }, '✓') : null),
            h('span', { className: 'dsh-drill-model-row-id' }, T('panel.modelAutoHint'))));
          const groups = modelCatalog !== null && Array.isArray(modelCatalog.groups) ? modelCatalog.groups : null;
          if (groups === null) {
            rows.push(h('div', { className: 'dsh-drill-model-empty', key: 'empty' }, modelError === '' ? T('panel.modelLoading') : (modelError === 'empty' ? T('panel.modelEmpty') : T('panel.modelUnavailable'))));
          } else if (groups.length === 0) {
            rows.push(h('div', { className: 'dsh-drill-model-empty', key: 'empty' }, T('panel.modelEmpty')));
          } else {
            for (const group of groups) {
              const models = group !== null && group !== undefined && Array.isArray(group.models) ? group.models : [];
              if (models.length === 0) continue;
              const groupName = typeof group.name === 'string' && group.name !== '' ? group.name : String(group.id);
              const modelRows = [];
              for (const model of models) {
                const on = modelChoice !== null && modelChoice.provider === group.id && modelChoice.model === model.id;
                const modelName = typeof model.name === 'string' && model.name !== '' ? model.name : String(model.id);
                modelRows.push(h('button', {
                  type: 'button',
                  key: String(model.id),
                  className: on ? 'dsh-drill-model-row on' : 'dsh-drill-model-row',
                  onClick: () => chooseModel({ provider: String(group.id), model: String(model.id) }),
                },
                  h('span', { className: 'dsh-drill-model-row-name' }, modelName, on ? h('span', { className: 'dsh-drill-model-check' }, '✓') : null),
                  h('span', { className: 'dsh-drill-model-row-id' }, String(group.id) + ' / ' + String(model.id))));
              }
              rows.push(h('div', { className: 'dsh-drill-model-group', key: String(group.id) },
                h('div', { className: 'dsh-drill-model-group-name' }, groupName),
                modelRows));
            }
          }
          return h('div', {
            className: inline === true ? 'dsh-drill-model-pop dsh-drill-model-inline' : 'dsh-drill-model-pop',
            'data-drill': 'models',
            onPointerDown: (event) => event.stopPropagation(),
          }, rows);
        }

        const scrollSignal = pending && typeof pending.text === 'string' ? pending.text.length : 0;
        const pendingStartedAt = pending && typeof pending.startedAt === 'number' ? pending.startedAt : null;
        React.useEffect(() => {
          if (pendingStartedAt === null) return undefined;
          const frame = requestAnimationFrame(() => {
            const thread = threadRef.current;
            if (thread && !boardPosition.current) thread.scrollTop = thread.scrollHeight;
          });
          return () => cancelAnimationFrame(frame);
        }, [pendingStartedAt]);

        React.useEffect(() => {
          if (lastAnswerId === null) return undefined;
          const frame = requestAnimationFrame(() => {
            const panel = panelRef.current;
            const thread = threadRef.current;
            if (!panel || !thread || boardPosition.current) return;
            const element = panel.querySelector('[data-drill-entry-id="' + lastAnswerId + '"]');
            if (!element) return;
            const threadRect = thread.getBoundingClientRect();
            const elementRect = element.getBoundingClientRect();
            const target = thread.scrollTop + (elementRect.top - threadRect.top) - 12;
            if (Number.isFinite(target)) thread.scrollTop = Math.max(0, target);
            setHighlightId(lastAnswerId);
          });
          return () => cancelAnimationFrame(frame);
        }, [lastAnswerId, entryCount]);

        React.useEffect(() => {
          if (highlightId === null) return undefined;
          const timer = setTimeout(() => setHighlightId(null), 1600);
          return () => clearTimeout(timer);
        }, [highlightId]);

        React.useEffect(() => {
          const thread = threadRef.current;
          if (!thread || boardPosition.current) return;
          const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
          if (distance < 100) thread.scrollTop = thread.scrollHeight;
        }, [ui.open, board ? board.id : null, entryCount, scrollSignal]);

        React.useEffect(() => {
          if (!external || typeof external.scrollTop !== 'number' || !Number.isFinite(external.scrollTop)) return undefined;
          let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => {
              if (threadRef.current) threadRef.current.scrollTop = external.scrollTop;
            });
          });
          return () => cancelAnimationFrame(frame);
        }, [external]);

        React.useEffect(() => {
          if (ui.open !== true) {
            openedRef.current = false;
            return undefined;
          }
          if (openedRef.current) return undefined;
          openedRef.current = true;
          setGraceOpaque(true);
          const timer = setTimeout(() => setGraceOpaque(false), 1200);
          return () => clearTimeout(timer);
        }, [ui.open]);

        React.useEffect(() => {
          if (sessionId === null || sessionId === undefined) return;
          hydrateSession(sessionId);
        }, [sessionId]);

        const pendingAnchor = ui.pendingAnchor;
        React.useEffect(() => {
          if (detached.token) {
            if (pendingAnchor) void detached.requestReturn();
            return;
          }
          if (ui.open !== true || !pendingAnchor || sessionId === null || sessionId === undefined) return;
          if (String(store.ui().activeSessionId) !== String(sessionId)) return;
          if (pendingAnchor.keepBoard === true && board !== null && board.entries.length > 0) {
            const target = lastAnswerIdOf(board);
            setReplyTargetId(target);
            setSelectionQuote(typeof pendingAnchor.text === 'string' ? truncate(pendingAnchor.text, 1800) : '');
            setSelectionTerm(typeof pendingAnchor.term === 'string' ? pendingAnchor.term : '');
            store.updateUi({ open: true, activeSessionId: sessionId, pendingAnchor: null, pendingQuote: null, memoryPreview: null });
            focusComposer();
            return;
          }
          attachAnchor(sessionId, pendingAnchor);
          store.updateUi({ pendingAnchor: null, pendingQuote: null, memoryPreview: null });
          setReplyTargetId(null);
          setFocusEntryId(null);
          setSelectionTerm(typeof pendingAnchor.term === 'string' ? pendingAnchor.term : '');
          if (pendingAnchor.focusComposer === true) focusComposer();
        }, [ui.open, pendingAnchor, sessionId, detached.token]);

        const selectionAsk = ui.selectionAsk;
        React.useEffect(() => {
          if (ui.open !== true || !selectionAsk || sessionId === null || sessionId === undefined) return undefined;
          const targetId = resolveReplyTarget(selectionAsk.entryId);
          setReplyTargetId(targetId);
          setSelectionQuote(typeof selectionAsk.quote === 'string' ? selectionAsk.quote : '');
          setSelectionTerm(typeof selectionAsk.term === 'string' ? selectionAsk.term : '');
          store.updateUi({ open: true, activeSessionId: sessionId, selectionAsk: null, memoryPreview: null });
          focusComposer();
          const frame = requestAnimationFrame(() => {
            if (inputRef.current) inputRef.current.focus();
          });
          return () => cancelAnimationFrame(frame);
        }, [ui.open, selectionAsk, sessionId]);

        React.useEffect(() => {
          const mode = prefs.windowMode === 'standalone' ? 'standalone' : 'embedded';
          const previous = previousWindowMode.current;
          previousWindowMode.current = mode;
          if (previous !== 'standalone' || mode !== 'embedded') return;
          if (external) void detached.returnToDsh();
          else if (detached.token) void detached.requestReturn();
        }, [external, prefs.windowMode, detached.token]);

        React.useEffect(() => {
          if (external || prefs.windowMode !== 'standalone') return undefined;
          if (ui.open !== true || sessionId === null || sessionId === undefined || ui.pendingAnchor || detached.token || detached.handling || busy) {
            if (ui.open !== true && !detached.token && !detached.handling) standaloneTriedRef.current = false;
            return undefined;
          }
          if (standaloneTriedRef.current) return undefined;
          standaloneTriedRef.current = true;
          const timer = setTimeout(() => { void detached.open(); }, 0);
          return () => clearTimeout(timer);
        }, [external, prefs.windowMode, ui.open, ui.pendingAnchor, sessionId, detached.token, detached.handling, busy]);

        React.useEffect(() => {
          if (external || prefs.windowMode !== 'standalone') return;
          if (ui.open !== true && detached.token) void detached.requestReturn();
        }, [external, prefs.windowMode, ui.open, detached.token]);

        React.useEffect(() => {
          if (replyTargetId === null) return undefined;
          const frame = requestAnimationFrame(() => {
            if (inputRef.current) inputRef.current.focus();
          });
          return () => cancelAnimationFrame(frame);
        }, [replyTargetId]);

        const boardId = board ? board.id : null;
        React.useEffect(() => {
          restoreComposition(carriedComposition.current);
          carriedComposition.current = undefined;
          setFocusEntryId(null);
          setLastAnswerId(null);
          setHighlightId(null);
        }, [boardId]);

        React.useEffect(() => {
          const jump = ui.memoryJump;
          if (jump === null || jump === undefined || sessionId === null || sessionId === undefined) return;
          if (typeof jump.sessionId === 'string' && jump.sessionId !== '' && String(jump.sessionId) !== String(sessionId)) return;
          const targetBoard = sessionState && Array.isArray(sessionState.boards)
            ? sessionState.boards.find((item) => item.id === jump.boardId)
            : null;
          if (targetBoard === null || targetBoard === undefined) {
            store.updateUi({ memoryJump: null });
            return;
          }
          activateBoard(sessionId, jump.boardId);
          setCollapsedTurns(new Set());
          setLastAnswerId(typeof jump.answerId === 'string' ? jump.answerId : null);
          setHighlightId(typeof jump.answerId === 'string' ? jump.answerId : null);
          setReplyTargetId(null);
          setSelectionQuote('');
          setSelectionTerm('');
          setFocusEntryId(null);
          store.updateUi({ open: true, activeSessionId: sessionId, memoryJump: null, memoryPreview: null });
          setTimeout(() => {
            const panel = panelRef.current;
            const thread = threadRef.current;
            if (!panel || !thread || typeof jump.answerId !== 'string') return;
            const target = Array.from(panel.querySelectorAll('[data-drill-entry-id]'))
              .find((element) => element.getAttribute('data-drill-entry-id') === jump.answerId);
            if (target && typeof target.scrollIntoView === 'function') {
              target.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }
          }, 80);
        }, [ui.memoryJump, sessionId]);

        if (ui.open !== true || sessionId === null || sessionId === undefined) return null;
        if (!external && prefs.windowMode === 'standalone') {
          if (notice && notice.kind === 'error') {
            return h('div', { className: 'dsh-drill-overlay dsh-drill-window-status', role: 'status' },
              h('span', null, notice.text),
              h('button', {
                type: 'button', className: 'dsh-drill-btn',
                onClick: () => { setNotice(null); store.updateUi({ open: false }); },
              }, T('panel.close')));
          }
          return null;
        }
        if (detached.token) return h('div', {
          className: 'dsh-drill-overlay dsh-drill-window-status', role: 'status',
        }, h('span', null, '追问板已打开独立窗口'), h('button', {
          className: 'dsh-drill-btn', type: 'button', onClick: detached.requestReturn,
        }, '放回 DSH'));
        try {
        const [vw, vh] = viewport;
        const area = { x: 8, y: 8, width: vw - 16, height: vh - 16 };
        const mode = ui.mode;
        const dragging = drag !== null;
        const width = Math.min(area.width, drag?.width || ui.width || Math.min(470, Math.max(320, vw - 40)));
        const height = Math.min(area.height, drag?.height || ui.height || Math.min(640, vh * .78));
        const style = external ? { inset: 0, width: 'auto', height: 'auto' }
          : !drag && mode !== 'float'
            ? { [mode]: 8, width, top: Math.min(56, Math.max(8, vh - 368)), bottom: 8 }
            : { width, height, left: clamp(drag?.x ?? ui.x ?? vw - width - 24, 8, vw - width - 8),
                top: clamp(drag?.y ?? ui.y ?? 88, 8, vh - height - 8) };
        style['--drill-scale'] = (ui.zoom || 100) / 100;
        const hoverKeeps = prefs.hoverRestore !== false && hovered;
        const keepOpaque = dragging || focused || hoverKeeps || locked || busy || graceOpaque;
        const dimmed = !external && prefs.autoFade !== false && !keepOpaque;
        const overallFade = dimmed && prefs.overallFade === true;
        const shellAlpha = dimmed && !overallFade ? clamp(prefs.idleAlpha, 0.4, 1) : 1;
        const blurPx = dimmed && !overallFade ? clamp(prefs.blur, 0, 24) : 0;
        style['--drill-shell-bg'] = dimmed && !overallFade
          ? 'color-mix(in srgb, var(--drill-surface) ' + Math.round(shellAlpha * 100) + '%, transparent)'
          : 'var(--drill-surface)';
        style['--drill-shell-blur'] = blurPx + 'px';
        style['--drill-highlight-bg'] = HIGHLIGHT_COLORS[prefs.highlightColor] || HIGHLIGHT_COLORS.yellow;
        if (overallFade) style.opacity = String(clamp(prefs.idleAlpha, 0.75, 1));

        function onPointerDownHead(event, corner) {
          if (event.button !== 0) return;
          if (external) {
            const target = event.target;
            if (target && typeof target.closest === 'function' && target.closest('button, a, input, select, textarea')) return;
            startHelperDrag(event, corner);
            return;
          }
          const panel = panelRef.current;
          if (!panel) return;
          const rect = panel.getBoundingClientRect();
          dragStart.current = { pointerX: event.clientX, pointerY: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height, corner };
          setDrag({ x: rect.left, y: rect.top, width: rect.width, height: rect.height, snap: null });
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch (error) {
            /* pointer capture is best effort */
          }
        }

        function onPointerMoveHead(event) {
          const start = dragStart.current;
          if (!start) return;
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          if (start.corner) {
            const bounds = resizeBounds({ x: start.left, y: start.top, width: start.width, height: start.height },
              start.corner, event.clientX - start.pointerX, event.clientY - start.pointerY, area);
            start.bounds = bounds;
            setDrag({ ...bounds, snap: null });
            return;
          }
          const x = clamp(start.left + event.clientX - start.pointerX, 8, Math.max(8, vw - start.width - 8));
          const y = clamp(start.top + event.clientY - start.pointerY, 8, Math.max(8, vh - height - 8));
          const snap = event.clientX < 72 ? 'left' : event.clientX > vw - 72 ? 'right' : null;
          setDrag({ x, y, snap });
        }

        function finishDrag(event) {
          const start = dragStart.current;
          dragStart.current = null;
          const active = drag;
          setDrag(null);
          if (!start || !active) return;
          if (event.type === 'pointercancel') return;
          if (start.corner) {
            if (start.bounds) store.updateUi({ mode: 'float', ...start.bounds });
            return;
          }
          if (active.snap === 'left' || active.snap === 'right') {
            store.updateUi({ mode: active.snap, open: true, activeSessionId: sessionId });
            return;
          }
          store.updateUi({ mode: 'float', x: active.x, y: active.y, open: true, activeSessionId: sessionId });
        }

        function toggledFloat() {
          if (mode === 'float') store.updateUi({ mode: 'right' });
          else store.updateUi({ mode: 'float' });
        }

        function updatePrefs(patch) {
          store.updateUi({ prefs: Object.assign({}, store.ui().prefs || DEFAULT_PREFS, patch) });
          const shared = { prefs: patch };
          if (Array.isArray(patch.presets)) shared.presets = patch.presets;
          pushDrillSettings(shared);
        }

        function buildAskContext(questionText) {
          const conceptMode = wantsConceptExplanation(questionText);
          const parts = [];
          if (board && board.anchor.kind !== 'none') {
            const anchorText = board.anchor.quote !== '' ? board.anchor.quote : board.anchor.text;
            if (board.entries.length && /^\$[\s\S]+\$$/.test(board.anchor.term)) {
              parts.push('【最初划词所在公式】' + board.anchor.term);
            }
            if (anchorText !== '') {
              parts.push('【来源选段（本次提问围绕的内容）】\n' + truncate(anchorText, 2400));
            }
            const source = normalizeCitationSource(board.anchor.source);
            if (source !== null) {
              let block = '【引用出处（可用于定位原文位置）】\n' + sourceSummary(source);
              if (source.kind === 'document') {
                if (source.path !== undefined) block += '\n文件路径：' + source.path;
                if (source.address !== undefined) block += '\n资源地址：' + source.address;
                if (source.page !== undefined) block += '\n页码：第 ' + source.page + ' 页';
                if (source.pageText !== undefined) block += '\n【该页原文（供核对引用）】\n' + truncate(source.pageText, 2600);
              } else if (source.kind === 'chat') {
                if (sessionId !== null && sessionId !== undefined) block += '\n会话：' + String(sessionId);
                if (source.turn !== undefined) block += '\n轮次：第 ' + source.turn + ' 轮';
                if (source.nodeKey !== undefined) block += '\n消息节点：' + source.nodeKey;
                if (source.messageId !== undefined) block += '\n消息 id：' + source.messageId;
              }
              parts.push(block);
            }
          }
          if (board && board.entries.length > 0) {
            const source = conceptMode ? board.entries.slice(-4) : board.entries;
            const limit = conceptMode ? 1800 : 12000;
            const lines = [];
            let used = 0;
            for (const entry of source) {
              const line = (entry.role === 'question' ? '问：' : '答：') + truncate(entry.role === 'answer' ? splitConceptBranches(entry.text).body : entry.text, conceptMode ? 260 : 500);
              if (used + line.length > limit) break;
              lines.push(line);
              used += line.length;
            }
            if (lines.length > 0) {
              parts.push((conceptMode
                ? '【追问板最近问答（仅帮助理解提问来源，不必展开）】\n'
                : '【当前追问板的问答上下文（按时间顺序）】\n') + lines.join('\n'));
            }
          }
          const chat = store.getContext();
          if (chat !== '') {
            parts.push('【当前会话的上下文（也是本次划词的来源）】\n下面的选段就摘自这段当前会话；解释概念时可参考它在文中的用法，但不要复述全文或强行把答案拴在上下文上。\n'
              + truncate(chat, conceptMode ? 700 : 1500));
          }
          if (conceptMode) {
            parts.push('【回答模式：概念解释】先把这个词/概念本身解释清楚（含义、定义、关键性质）；当前会话/追问板上下文只是出处与消歧参考，除非确实影响理解，不要展开上下文细节或强行关联，避免信息过载。');
          } else if (parts.length > 0) {
            parts.push('回答时请承接上面的上下文，保持与本线程讨论的连贯性；不要把它当成一个孤立的问题。');
          }
          return parts.join('\n\n');
        }

        function buildAskHistory(currentBoard) {
          if (!currentBoard || !Array.isArray(currentBoard.entries)) return [];
          const entries = currentBoard.entries;
          const items = [];
          for (const entry of entries) {
            if (entry === null || entry === undefined || entry.role !== 'question') continue;
            const prompt = entry.text; // Never replay stale mode instructions or title requests.
            if (typeof prompt !== 'string' || prompt.trim() === '') continue;
            items.push({ role: 'user', text: prompt });
            const answer = entries.find((item) => item.role === 'answer' && item.parentId === entry.id);
            if (answer !== undefined && answer !== null && typeof answer.text === 'string' && answer.text.trim() !== '') {
              items.push({ role: 'assistant', text: splitConceptBranches(answer.text).body });
            }
          }
          const out = [];
          let total = 0;
          for (let index = items.length - 1; index >= 0 && out.length < 8; index -= 1) {
            const item = items[index];
            if (item === null || item === undefined) continue;
            if (total + item.text.length > 12000) break;
            out.unshift(item);
            total += item.text.length;
          }
          return out;
        }

        function cacheSuffix(usage) {
          if (usage === null || usage === undefined || typeof usage !== 'object') return '';
          const inputTokens = typeof usage.inputTokens === 'number' ? usage.inputTokens : 0;
          const cacheReadTokens = typeof usage.cacheReadTokens === 'number' ? usage.cacheReadTokens : 0;
          if (inputTokens <= 0) return '';
          return ' · ' + T('panel.cacheHit') + ' ' + Math.round((cacheReadTokens / inputTokens) * 100) + '%';
        }

        function keepPanelOpen() {
          if (sessionId === null || sessionId === undefined) return;
          const uiNow = store.ui();
          if (uiNow.open !== true || String(uiNow.activeSessionId) !== String(sessionId)) {
            store.updateUi({ open: true, activeSessionId: sessionId });
          }
        }

        async function runAsk(question, replyToOverride, quoteOverride, termOverride, displayQuestionOverride, options) {
          const text = typeof question === 'string' ? question.trim() : '';
          if (text === '' || busy || detached.handling || inFlightRef.current) return null;
          const displayText = typeof displayQuestionOverride === 'string' && displayQuestionOverride.trim() !== ''
            ? displayQuestionOverride.trim()
            : text;
          keepPanelOpen();
          inFlightRef.current = true;
          const draftBefore = draft.get();
          setDraft('');
          const replyTo = typeof replyToOverride === 'string'
            ? replyToOverride
            : (replyTargetId !== null ? replyTargetId : lastAnswerIdOf(board));
          const requestedQuote = typeof quoteOverride === 'string' ? quoteOverride : selectionQuote;
          const selectedQuote = requestedQuote || '';
          const termForAsk = typeof termOverride === 'string' && termOverride.trim() !== '' ? termOverride.trim() : selectionTerm;
          const targetBoardId = board ? board.id : null;
          setNotice(null);
          const controller = new AbortController();
          abortRef.current = controller;
          let answerPrompt = '';
          try {
            const conceptAnchorTerm = conceptAnchorTermOf();
            const anchorTerm = board?.entries.length === 0 ? board.anchor?.term : '';
            const formulaHint = symbolContext(selectedQuote ? termForAsk : anchorTerm, selectedQuote || board?.anchor?.quote || '', text);
            const conceptFirst = !formulaHint && board !== null && Array.isArray(board.entries) && board.entries.length === 0
              && conceptAnchorTerm !== '' && isConceptFollowUpQuestion(text, conceptAnchorTerm);
            const runtimePrefs = store.ui().prefs || DEFAULT_PREFS;
            const conceptFirstRequest = conceptFirst
              ? conceptRequestFor(conceptAnchorTerm, runtimePrefs, DEFAULT_CONCEPT_METHOD, studyMode(targetBoardId))
              : null;
            const promptForAsk = conceptFirstRequest !== null ? conceptFirstRequest.prompt : text;
            const conceptMode = conceptFirst || wantsConceptExplanation(text);
            const resourceKind = (options !== null && options !== undefined && options.resourceKind === 'concept') || conceptMode
              ? 'concept'
              : 'qa';
            const exampleMode = !conceptFirst && wantsWorkedExample(text);
            const context = [formulaHint, buildAskContext(text)].filter(Boolean).join('\n\n');
            const askSource = board !== null && board.anchor ? normalizeCitationSource(board.anchor.source) : null;
            const askHistory = buildAskHistory(board);
            const conceptMemoryTerm = options !== null && options !== undefined && typeof options.reuseTerm === 'string' && options.reuseTerm.trim() !== ''
              ? options.reuseTerm.trim()
              : (termForAsk
                || conceptAnchorTerm
                || (board !== null && board.anchor && typeof board.anchor.term === 'string' ? board.anchor.term : ''));
            const reuseMemory = formulaHint ? null : resourceKind === 'concept'
              ? findConceptMemory(conceptMemoryTerm, {
                contextText: context,
                source: askSource,
                sessionId: String(sessionId),
                boardId: targetBoardId,
              })
              : findReusableSelectionMemory({
                question: displayText,
                selection: selectedQuote !== ''
                  ? selectedQuote
                  : (board !== null && board.anchor.kind === 'quote' ? board.anchor.quote : ''),
                term: termForAsk,
                options: {
                  contextText: context,
                  source: askSource,
                  sessionId: String(sessionId),
                  boardId: targetBoardId,
                },
              });
            if (reuseMemory !== null) {
              /* Cross-session material: reuse the stored answer in this
               * conversation's own board without calling the model or
               * switching to the Session that originally produced it. */
              const reusedAnswer = sanitizeAnswerText(
                typeof reuseMemory.answer === 'string' ? reuseMemory.answer : '',
              );
              const reusedMemoryTerm = resourceKind === 'concept'
                ? (conceptMemoryTerm || reuseMemory.term || termForAsk)
                : (termForAsk || reuseMemory.term || selectedQuote);
              if (reusedAnswer.trim() !== '') {
                const reusedAnswerId = appendQAPair(
                  sessionId, displayText, selectedQuote, replyTo, reusedAnswer, false, targetBoardId, false, '',
                );
                if (reusedAnswerId !== null) {
                  if (selectedQuote.trim() !== '') {
                    const anchor = board !== null && board.anchor ? board.anchor : null;
                    recordCitation({
                      quote: selectedQuote,
                      term: reusedMemoryTerm !== '' ? reusedMemoryTerm : (anchor !== null && typeof anchor.term === 'string' ? anchor.term : ''),
                      sessionId: String(sessionId),
                      source: anchor !== null ? anchor.source : null,
                      answerId: reusedAnswerId,
                    });
                  }
                  reportKgIngest({
                    question: displayText,
                    answer: reusedAnswer,
                    quote: selectedQuote,
                    term: reusedMemoryTerm,
                    sessionId: String(sessionId),
                    source: askSource,
                  });
                  updatePending(null);
                  setDraft('');
                  setSelectionQuote(''); setSelectionTerm('');
                  setReplyTargetId(reusedAnswerId);
                  setLastAnswerId(reusedAnswerId);
                  recordSelectionMemory({
                    quote: selectedQuote !== '' ? selectedQuote : (typeof reuseMemory.quote === 'string' ? reuseMemory.quote : ''),
                    term: reusedMemoryTerm,
                    kind: resourceKind,
                    question: displayText,
                    answer: reusedAnswer,
                    sessionId: String(sessionId),
                    boardId: targetBoardId,
                    answerId: reusedAnswerId,
                    context,
                    source: askSource,
                  });
                  setNotice({ kind: 'ok', text: T('panel.reusedResource') });
                  return reusedAnswerId;
                }
              }
            }
            updatePending({ question: displayText, replyTo, quote: selectedQuote, text: '', error: null, streaming: true, startedAt: Date.now() });
            const automaticRequest = conceptFirstRequest !== null
              ? conceptFirstRequest.method
              : (exampleMode ? EXAMPLE_ANSWER_REQUEST : (conceptMode ? conceptRequestFor('', runtimePrefs, DEFAULT_CONCEPT_METHOD, studyMode(targetBoardId)).method : FOLLOWUP_ANSWER_REQUEST));
            const requestedMethod = options !== null && options !== undefined && typeof options.answerRequest === 'string' && options.answerRequest.trim() !== ''
              ? options.answerRequest.trim()
              : automaticRequest;
            const styleRules = options !== null && options !== undefined && typeof options.styleRules === 'string' && options.styleRules.trim() !== ''
              ? options.styleRules.trim()
              : (conceptMode && !exampleMode ? CONCEPT_STYLE_RULES : COMMON_STYLE_RULES);
            const hasExplicitMethod = options !== null && options !== undefined && typeof options.answerRequest === 'string' && options.answerRequest.trim() !== '';
            const extraMarkup = !conceptMode && !hasExplicitMethod ? ANSWER_CONCEPT_MARKUP_RULES : '';
            const plan = branchPlan(board, runtimePrefs, studyMode(targetBoardId), options?.reuseTerm || (conceptFirst ? conceptAnchorTerm : ''));
            const summarize = options?.resourceKind === 'concept' && !rootIsConcept() && !board?.topic && roots.length > 0;
            const topicRequest = summarize
              ? '\n解释结束后另起最后一行写“【主题】短标题”。用 6–16 个字概括整段学习对话的主题，避免问句、公式和重复当前分支名。原问题：' + roots[0].text.slice(0, 360)
              : '';
            let streamed = '';
            const answerRequest = requestedMethod + '\n' + styleRules + extraMarkup + '\n' + plan.instructions + topicRequest;
            const result = await askInlineStream(promptForAsk + '\n\n' + answerRequest, selectedQuote, context, controller.signal, (delta) => {
              const current = pendingRef.current;
              if (!current) return;
              streamed += delta;
              const next = Object.assign({}, current, { text: summarize ? streamed.replace(/\n\s*【(?:主(?:题】?[^\n]*)?)?$/u, '') : streamed });
              updatePending(next);
              if (options !== null && options !== undefined && typeof options.onDelta === 'function') {
                try { options.onDelta(delta, next.text); } catch (error) { /* a renderer callback must not break the stream */ }
              }
            }, { sessionId, model: modelChoice, source: askSource, history: askHistory, raw: true });
            answerPrompt = typeof result.prompt === 'string' && result.prompt !== '' ? result.prompt : (promptForAsk + '\n\n' + answerRequest);
            const usedModel = recordUsedModel(result);
            const fallbackText = modelFallbackText(usedModel);
            const content = summarize ? splitTopic(result.text) : result;
            const prose = sanitizeAnswerText(content.text);
            const prepared = await finishBranches(prose, plan, result, controller, displayText);
            const answer = prepared.text;
            const answerId = appendQAPair(sessionId, displayText, selectedQuote, replyTo, answer, false, targetBoardId, result.truncated === true, answerPrompt, summarize && content.title, true, plan.explore ? 'explore' : 'focus');
            if (selectedQuote.trim() !== '') {
              const anchor = board !== null && board.anchor ? board.anchor : null;
              recordCitation({
                quote: selectedQuote,
                term: termForAsk !== '' ? termForAsk : (anchor !== null && typeof anchor.term === 'string' ? anchor.term : ''),
                sessionId: String(sessionId),
                source: anchor !== null ? anchor.source : null,
                answerId,
              });
            }
            reportKgIngest({
              question: displayText,
              answer,
              quote: selectedQuote,
              term: termForAsk,
              sessionId: String(sessionId),
              source: askSource,
            });
            updatePending(null);
            setDraft('');
            setSelectionQuote(''); setSelectionTerm('');
            setReplyTargetId(answerId);
            if (answerId !== null) setLastAnswerId(answerId);
            const memoryQuote = selectedQuote !== ''
              ? selectedQuote
              : (board !== null && board.anchor.kind === 'quote' ? board.anchor.quote : '');
            const memoryTerm = resourceKind === 'concept'
              ? ((formulaHint && termForAsk) || conceptMemoryTerm || termForAsk || (board !== null && board.anchor && typeof board.anchor.term === 'string' ? board.anchor.term : ''))
              : (termForAsk !== ''
                ? termForAsk
                : (board !== null && typeof board.anchor.term === 'string' && board.anchor.term !== '' ? board.anchor.term : memoryQuote));
            if (answerId !== null && memoryTerm.trim() !== '') {
              recordSelectionMemory({
                quote: memoryQuote,
                term: memoryTerm,
                kind: resourceKind,
                question: displayText,
                answer,
                sessionId: String(sessionId),
                boardId: targetBoardId,
                answerId,
                context,
                source: askSource,
              });
            }
            if (plan.explore && prepared.branches.length < plan.min) {
              setNotice({ kind: 'warn', text: '当前生成 ' + prepared.branches.length + ' 个概念，未达到设置的下限。' });
            } else setNotice({ kind: 'ok', text: (fallbackText !== '' ? fallbackText : (result.truncated === true ? T('panel.truncated') : T('panel.answered'))) + cacheSuffix(result.usage) });
            return answerId;
          } catch (error) {
            if (error && error.name === 'AbortError') {
              const current = pendingRef.current;
              const partial = current && typeof current.text === 'string' ? current.text.trim() : '';
              if (partial !== '') {
                const answerId = appendQAPair(sessionId, displayText, selectedQuote, replyTo, sanitizeAnswerText(partial), true, targetBoardId, false, answerPrompt);
                if (selectedQuote.trim() !== '') {
                  const anchor = board !== null && board.anchor ? board.anchor : null;
                  recordCitation({
                    quote: selectedQuote,
                    term: selectionTerm !== '' ? selectionTerm : (anchor !== null && typeof anchor.term === 'string' ? anchor.term : ''),
                    sessionId: String(sessionId),
                    source: anchor !== null ? anchor.source : null,
                    answerId,
                  });
                }
                reportKgIngest({
                  question: text,
                  answer: sanitizeAnswerText(partial),
                  quote: selectedQuote,
                  term: selectionTerm,
                  sessionId: String(sessionId),
                  source: askSource,
                });
                updatePending(null);
                setDraft('');
                setSelectionQuote(''); setSelectionTerm('');
                setReplyTargetId(answerId);
                if (answerId !== null) setLastAnswerId(answerId);
                setNotice({ kind: 'ok', text: T('panel.stopped') });
              } else {
                updatePending(null);
              }
              return null;
            }
            let message = error && error.message ? error.message : String(error);
            if (/HTTP 404/.test(message)) message += T('panel.restartHint');
            else if (/HTTP 401|HTTP 403/.test(message)) message += T('panel.reloadHint');
            if (draftBefore.trim() !== '') {
              setDraft((current) => (current === '' ? draftBefore : current));
            }
            const current = pendingRef.current || { question: displayText, replyTo, quote: selectedQuote, text: '' };
            updatePending(Object.assign({}, current, { streaming: false, error: message }));
            return null;
          } finally {
            abortRef.current = null;
            inFlightRef.current = false;
          }
        }

        async function askInlineNow() {
          keepPanelOpen();
          await runAsk(draft.get(), replyTargetId, selectionQuote);
        }

        /* Continue a truncated answer in place: the new text is appended to the
         * same answer entry instead of creating a new mechanical Q&A turn. */
        async function runContinue(answerId) {
          if (busy || inFlightRef.current) return;
          const answer = byId.get(answerId);
          if (!answer) return;
          inFlightRef.current = true;
          const controller = new AbortController();
          abortRef.current = controller;
          setNotice(null);
          try {
            const context = buildAskContext(T('panel.continuePrompt'));
            updatePending({ question: T('panel.continuing'), replyTo: answerId, quote: '', text: '', error: null, streaming: true, startedAt: Date.now() });
            const result = await askInlineStream(T('panel.continuePrompt'), '', context, controller.signal, (delta) => {
              const current = pendingRef.current;
              if (!current) return;
              updatePending(Object.assign({}, current, { text: current.text + delta }));
            }, { sessionId, model: modelChoice });
            const usedModel = recordUsedModel(result);
            const fallbackText = modelFallbackText(usedModel);
            const more = sanitizeAnswerText(result.text);
            updatePending(null);
            if (more !== '') {
              appendToAnswer(sessionId, answerId, more, result.truncated === true);
              setLastAnswerId(answerId);
            }
            setNotice({ kind: 'ok', text: (fallbackText !== '' ? fallbackText : (result.truncated === true ? T('panel.truncated') : T('panel.answered'))) + cacheSuffix(result.usage) });
          } catch (error) {
            if (error && error.name === 'AbortError') {
              updatePending(null);
              return;
            }
            let message = error && error.message ? error.message : String(error);
            if (/HTTP 404/.test(message)) message += T('panel.restartHint');
            const current = pendingRef.current || { question: T('panel.continuing'), replyTo: answerId, quote: '', text: '' };
            updatePending(Object.assign({}, current, { streaming: false, error: message }));
          } finally {
            abortRef.current = null;
            inFlightRef.current = false;
          }
        }

        async function retryPending() {
          const current = pending;
          if (!current || current.streaming) return;
          updatePending(null);
          await runAsk(current.question, current.replyTo, current.quote || '');
        }

        function stopAsk() {
          if (abortRef.current !== null) abortRef.current.abort();
        }

        async function askInChat() {
          const question = draft.get().trim();
          if (question === '' || busy) return;
          const draftBefore = draft.get();
          setDraft('');
          setNotice(null);
          try {
            const target = replyTargetId !== null ? byId.get(replyTargetId) : null;
            const parts = [];
            if (target) parts.push('【回答】\n' + truncate(target.text, 2000));
            if (selectionQuote !== '') parts.push('【选中的文字】\n' + truncate(selectionQuote, 1500));
            parts.push('【问题】\n' + question);
            parts.push('（回答要求：只回答这个问题本身，用 1-3 句尽量简短地答完，不要展开。）');
            const promptText = '继续针对下面的内容追问，用中文简短回答。\n\n' + parts.join('\n\n');
            await sendQuestion(sessionId, promptText);
            setDraft('');
            setNotice({ kind: 'ok', text: T('panel.answered') });
          } catch (error) {
            const message = error && error.message ? error.message : String(error);
            if (draftBefore.trim() !== '') {
              setDraft((current) => (current === '' ? draftBefore : current));
            }
            setNotice({ kind: 'error', text: T('panel.error') + message });
          }
        }

        function applyPreset(presetIndex) {
          const presetText = presetTexts[presetIndex];
          if (typeof presetText !== 'string' || presetText.trim() === '') return;
          const input = inputRef.current;
          const current = draft.get();
          const start = input && typeof input.selectionStart === 'number' ? input.selectionStart : current.length;
          const end = input && typeof input.selectionEnd === 'number' ? input.selectionEnd : current.length;
          const needsSeparator = start > 0 && !/[\s，。；、,.!?]$/.test(current.slice(0, start));
          const inserted = (needsSeparator ? '，' : '') + presetText;
          const next = current.slice(0, start) + inserted + current.slice(end);
          setDraft(next);
          requestAnimationFrame(() => {
            const field = inputRef.current;
            if (!field) return;
            field.focus();
            const caret = start + inserted.length;
            try {
              field.setSelectionRange(caret, caret);
            } catch (error) {
              /* selection is best effort */
            }
          });
        }

        function handleNewBoard() {
          setBoardsOpen(false);
          createBoard(sessionId);
          setReplyTargetId(null);
          setSelectionQuote(''); setSelectionTerm('');
          setFocusEntryId(null);
        }

        function handleActivateBoard(targetId) {
          setBoardsOpen(false);
          activateBoard(sessionId, targetId);
          setReplyTargetId(null);
          setSelectionQuote(''); setSelectionTerm('');
          setFocusEntryId(null);
        }

        async function handleDeleteBoard(targetId) {
          const confirmed = await confirmDialog.ask({
            title: T('confirm.deleteBoardTitle'),
            message: T('panel.deleteBoardConfirm'),
            detail: T('confirm.irreversible'),
            confirmLabel: T('confirm.delete'),
            cancelLabel: T('confirm.cancel'),
            danger: true,
          });
          if (!confirmed) return;
          setBoardsOpen(false);
          deleteBoard(sessionId, targetId);
          setReplyTargetId(null);
          setSelectionQuote(''); setSelectionTerm('');
          setFocusEntryId(null);
        }

        function handleBackBoard() {
          goBackBoard(sessionId);
          setReplyTargetId(null);
          setSelectionQuote(''); setSelectionTerm('');
          setFocusEntryId(null);
        }

        async function handleDeleteTurn(questionId, depth) {
          const confirmed = await confirmDialog.ask({
            title: T(depth === 0 ? 'confirm.deleteThreadTitle' : 'confirm.deleteTurnTitle'),
            message: T(depth === 0 ? 'panel.deleteThreadConfirm' : 'panel.deleteTurnConfirm'),
            detail: T('confirm.irreversible'),
            confirmLabel: T('confirm.delete'),
            cancelLabel: T('confirm.cancel'),
            danger: true,
          });
          if (!confirmed) return;
          deleteTurn(sessionId, questionId);
          setReplyTargetId(null);
          setSelectionQuote(''); setSelectionTerm('');
          setFocusEntryId(null);
        }

        function closeMemoryPreview() {
          store.updateUi({ memoryPreview: null });
        }

        function openMemoryThread() {
          if (!memoryPreview || !memoryInThread || memoryBoard === null) return;
          activateBoard(sessionId, memoryBoard.id);
          setLastAnswerId(memoryPreview.answerId);
          setHighlightId(memoryPreview.answerId);
          setReplyTargetId(null);
          setSelectionQuote(''); setSelectionTerm('');
          setFocusEntryId(null);
          store.updateUi({ memoryPreview: null });
        }

        function retryMemory() {
          if (!memoryPreview) return;
          setDraft(typeof memoryPreview.question === 'string' ? memoryPreview.question : '');
          setSelectionQuote(typeof memoryPreview.quote === 'string' ? memoryPreview.quote : '');
          setSelectionTerm(typeof memoryPreview.term === 'string' ? memoryPreview.term : '');
          setReplyTargetId(null);
          store.updateUi({ memoryPreview: null });
          requestAnimationFrame(() => {
            if (inputRef.current) inputRef.current.focus();
          });
        }

        function resolveReplyTarget(entryId) {
          if (typeof entryId !== 'string' || entryId === '') return null;
          const entry = byId.get(entryId);
          if (!entry) return null;
          if (entry.role === 'answer') return entry.id;
          const children = (byParent.get(entry.id) || []).filter((child) => child.role === 'answer');
          if (children.length > 0) return children[children.length - 1].id;
          if (entry.parentId) {
            const parent = byId.get(entry.parentId);
            if (parent && parent.role === 'answer') return parent.id;
          }
          return null;
        }

        function toggleTurn(turnId) {
          setCollapsedTurns((previous) => {
            const next = new Set(previous);
            if (next.has(turnId)) next.delete(turnId);
            else next.add(turnId);
            return next;
          });
        }

        async function runConceptExplanation(conceptName, parentAnswerId, onDelta) {
          const name = String(conceptName || '').trim();
          if (name === '') return null;
          const draftBefore = draft.get();
          const mode = studyMode(board?.id);
          const request = conceptRequestFor(name, store.ui().prefs || DEFAULT_PREFS, DEFAULT_CONCEPT_METHOD, mode);
          try {
            return await runAsk(
              request.prompt,
              typeof parentAnswerId === 'string' && parentAnswerId !== '' ? parentAnswerId : null,
              '',
              name,
              '解释「' + name + '」',
          { answerRequest: request.method, styleRules: CONCEPT_STYLE_RULES, onDelta, resourceKind: 'concept', reuseTerm: name }
            );
          } finally {
            setDraft((current) => (current === '' ? draftBefore : current));
          }
        }

        async function finishBranches(prose, plan, result, controller, displayText) {
          let prepared = prepareBranches(prose, plan);
          const missing = plan.min - prepared.branches.length;
          if (plan.explore && missing > 0 && !result.truncated && !controller.signal.aborted) {
            const skip = [...plan.known.values(), ...prepared.branches.map(item => item.name)];
            const prompt = '仅补充 ' + missing + ' 个相关的新概念，每行严格写「- 概念名 — 关系」，无需标题。避免重复：'
              + skip.join('、').slice(-2400) + '\n当前问题：' + displayText + '\n解释：' + splitConceptBranches(prose).body.slice(0,1200);
            try {
              const more = await askInlineStream(prompt, '', '', controller.signal, () => {}, { sessionId, model: modelChoice, raw: true });
              prepared = prepareBranches(prose, plan, more.text);
              pullDrillSettings();
            } catch {
              // Keep the completed answer even if the budget blocks the supplementary list.
            }
          }
          return prepared;
        }

        async function generateVersion(answerId, name, mode, previous, onDelta) {
          if (busy || inFlightRef.current || !board) return false;
          const answer = byId.get(answerId);
          const question = byId.get(answer?.parentId);
          if (!question) return false;
          const controller = new AbortController();
          inFlightRef.current = true;
          abortRef.current = controller;
          try {
            const runtime = store.ui().prefs || DEFAULT_PREFS;
            const plan = branchPlan(board, runtime, mode, name);
            const request = conceptRequestFor(name, runtime, DEFAULT_CONCEPT_METHOD, mode);
            const prompt = [
              '针对原问题重新作答，保留必要条件、符号和结论，纠正原解释中可能的错误。直接输出完整新版，不提版本切换。',
              '原问题：' + question.text,
              '学习主题：' + rootConceptNameOf() + '。当前节点：' + name,
              previous.studyMode === mode ? '换一种直观角度、推导或例子，避免仅改写措辞。'
                : plan.explore ? '保留核心解释，拓展相关方向和应用。' : '回到核心问题，压缩背景并减少新术语。',
              '上一版供参考：' + splitConceptBranches(previous.text).body.slice(0, 4000),
              request.method, CONCEPT_STYLE_RULES, plan.instructions,
            ].join('\n');
            const result = await askInlineStream(prompt, question.quote || board.anchor?.quote || '',
              buildAskContext(question.text), controller.signal, onDelta,
              { sessionId, model: modelChoice, history: buildAskHistory(board), raw: true });
            recordUsedModel(result);
            if (!result.text?.trim() || result.truncated) return false;
            const prepared = await finishBranches(sanitizeAnswerText(result.text), plan, result, controller, question.text);
            return !controller.signal.aborted && appendExplanationVersion(sessionId, board.id, answerId, mode, prepared.text);
          } finally {
            abortRef.current = null;
            inFlightRef.current = false;
            pullDrillSettings();
          }
        }

        async function runConceptOrganization(prompt) {
          const text = typeof prompt === 'string' ? prompt.trim() : '';
          if (text === '') return null;
          const controller = new AbortController();
          const result = await askInlineStream(text, '', '', controller.signal, () => {}, {
            sessionId,
            model: modelChoice,
            raw: true,
          });
          pullDrillSettings();
          return typeof result.text === 'string' ? result.text : '';
        }

        function setHelperConceptView(active) {
          if (typeof window === 'undefined') return;
          const api = window.__drillWindow;
          if (api && typeof api.setConceptView === 'function') api.setConceptView(active === true);
        }

        function helperSettlesConcept() {
          if (typeof window === 'undefined') return false;
          const api = window.__drillWindow;
          return Boolean(api && typeof api.onConceptViewSettled === 'function' && typeof api.setConceptView === 'function');
        }

        function cancelConceptClose() {
          if (conceptCloseTimer.current) {
            clearTimeout(conceptCloseTimer.current);
            conceptCloseTimer.current = null;
          }
          setConceptClosing(false);
        }

        function openConceptMap(seed) {
          cancelConceptClose();
          if (!boardPosition.current) {
            const thread = threadRef.current;
            boardPosition.current = { thread, top: thread?.scrollTop || 0, trigger: document.activeElement };
          }
          if (conceptSettleTimer.current) {
            clearTimeout(conceptSettleTimer.current);
            conceptSettleTimer.current = null;
          }
          const waitForSettle = Boolean(external) && helperSettlesConcept();
          setConceptSettled(!waitForSettle);
          if (waitForSettle) {
            conceptSettleTimer.current = setTimeout(() => {
              conceptSettleTimer.current = null;
              setConceptSettled(true);
            }, 850);
          }
          const rootPlan = seed === null || seed === undefined
            ? (busy || inFlightRef.current ? null : conceptRootPlan())
            : null;
          const preparing = rootPlan !== null;
          conceptPrepareToken.current += 1;
          const prepareToken = conceptPrepareToken.current;
          setConceptPreparing(preparing);
          setConceptSeed(seed || null);
          setConceptOpen(true);
          setHelperConceptView(true);
          if (preparing) {
            void (async () => {
              let answerId = null;
              try {
                answerId = await runConceptExplanation(rootPlan.term, rootPlan.baseId);
              } catch (error) {
                answerId = null;
              }
              if (prepareToken !== conceptPrepareToken.current) return;
              const latest = activeBoardOf(store.session(sessionId));
              const found = answerId !== null ? findConceptExplanation(latest, rootPlan.term, rootPlan.baseId) : null;
              if (found === null) {
                setConceptPreparing(false);
                setConceptOpen(false);
                setConceptClosing(false);
                setConceptSettled(true);
                setHelperConceptView(false);
                setNotice({ kind: 'error', text: T('panel.conceptRootFailed') });
                return;
              }
              setConceptPreparing(false);
            })();
          }
        }

        function closeConceptMap() {
          if (conceptClosing) return;
          conceptPrepareToken.current += 1;
          if (conceptSettleTimer.current) {
            clearTimeout(conceptSettleTimer.current);
            conceptSettleTimer.current = null;
          }
          const canAnimatePanel = conceptOpen && conceptSettled && !conceptPreparing;
          setConceptSeed(null);
          setHelperConceptView(false);
          if (conceptCloseTimer.current) clearTimeout(conceptCloseTimer.current);
          if (!canAnimatePanel) {
            setConceptPreparing(false);
            setConceptOpen(false);
            setConceptClosing(false);
            setConceptSettled(true);
            return;
          }
          setConceptClosing(true);
          conceptCloseTimer.current = setTimeout(() => {
            conceptCloseTimer.current = null;
            setConceptOpen(false);
            setConceptClosing(false);
            setConceptSettled(true);
          }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 640);
        }

        function startConceptFollowUp(conceptName, answerId) {
          const name = String(conceptName || '').trim();
          if (name === '') return;
          openConceptMap({
            name,
            parentAnswerId: typeof answerId === 'string' && answerId !== '' ? answerId : null,
            nonce: Date.now().toString(36) + ':' + Math.random().toString(36).slice(2, 7),
          });
        }

        function conceptChips(answer) {
          const concepts = collectConceptBranches(answer.text, [], Infinity, {
            markersOnly: answer.explicitConcepts || !answerAllowsLegacyConceptChips(answer),
          });
          if (concepts.length === 0) return null;
          return h('div', { className: 'dsh-drill-concepts' },
            h('span', { className: 'dsh-drill-concepts-label' }, T('panel.conceptBranches')),
            concepts.map((concept) => h('button', {
              key: answer.id + ':' + concept.name,
              type: 'button',
              className: 'dsh-drill-concept-chip',
              title: concept.why !== '' ? concept.why : concept.name,
              onClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                startConceptFollowUp(concept.name, answer.id);
              },
            }, '＋ ' + concept.name)));
        }

        function renderTurn(question, depth) {
          const answers = (byParent.get(question.id) || []).filter((child) => child.role === 'answer');
          const childTurns = [];
          for (const answer of answers) {
            for (const child of (byParent.get(answer.id) || [])) {
              if (child.role === 'question') childTurns.push(child);
            }
          }
          const collapsed = collapsedTurns.has(question.id);
          const showFocus = depth >= 1 && focusEntryId === null;
          const questionLabel = depth === 0 ? T('panel.entryQuestion') : T('panel.entryFollowUp');
          const parentAnswer = question.parentId !== null && question.parentId !== undefined ? byId.get(question.parentId) : null;
          return h('div', {
            className: 'dsh-drill-turn',
            key: 'turn-' + question.id,
            'data-depth': String(Math.min(depth, 2)),
            'data-collapsed': collapsed ? 'true' : 'false',
          },
            parentAnswer !== null && parentAnswer !== undefined
              ? h('div', { className: 'dsh-drill-turn-link', title: plainMarkdownText(parentAnswer.text) },
                h('span', { className: 'dsh-drill-turn-link-arrow', 'aria-hidden': true }, '↳'),
                h('span', { className: 'dsh-drill-turn-link-label' }, T('panel.replyingTo') + '：'),
                h('span', { className: 'dsh-drill-turn-link-text' }, truncate(plainMarkdownText(parentAnswer.text), 48)))
              : null,
            h('div', { className: 'dsh-drill-turn-head' },
              h('span', { className: 'dsh-drill-turn-badge q' }, questionLabel),
              h('div', { className: 'dsh-drill-turn-q', 'data-drill-entry-id': question.id, 'data-drill-entry-role': 'question' },
                h(Markdown, { text: question.text, t: T })),
              question.quote !== '' ? h('span', { className: 'dsh-drill-turn-quote', title: question.quote }, '「' + truncate(question.quote, 24) + '」') : null,
              childTurns.length > 0 ? h('button', {
                type: 'button',
                className: 'dsh-drill-turn-toggle',
                'aria-expanded': collapsed ? 'false' : 'true',
                title: (collapsed ? T('panel.expandFollowUps') : T('panel.collapseFollowUps')) + ' ' + T('panel.followUps') + ' ' + String(childTurns.length),
                onClick: () => toggleTurn(question.id),
              }, (collapsed ? '＋' : '－') + String(childTurns.length)) : null,
              showFocus ? h('button', { type: 'button', className: 'dsh-drill-turn-iconbtn', title: T('panel.focusNode'), 'aria-label': T('panel.focusNode'), onClick: () => setFocusEntryId(question.id) }, h(IconChevronDown)) : null,
              h('button', {
                type: 'button',
                className: 'dsh-drill-turn-delete',
                title: T('panel.deleteTurn'),
                'aria-label': T('panel.deleteTurn'),
                onClick: () => handleDeleteTurn(question.id, depth),
              }, h(IconClose))
            ),
            answers.length > 0
              ? answers.map((answer) => {
                const parsed = splitConceptBranches(answer.text);
                return h('div', { className: 'dsh-drill-turn-a', key: 'turn-a-' + answer.id },
                  h('div', { className: 'dsh-drill-turn-a-body', 'data-drill-entry-id': answer.id, 'data-drill-entry-role': 'answer', 'data-highlight': highlightId === answer.id ? 'true' : undefined },
                    h(Markdown, { text: parsed.body !== '' ? parsed.body : answer.text, t: T })),
                  conceptChips(answer),
                  answer.aborted ? h('span', { className: 'dsh-drill-qa-tag' }, T('panel.abortedTag')) : null,
                  answer.truncated === true ? h('span', { className: 'dsh-drill-qa-tag' }, T('panel.truncatedTag')) : null,
                  h('div', { className: 'dsh-drill-turn-actions' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-drill-btn ghost',
                      onClick: (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        keepPanelOpen();
                        setReplyTargetId(answer.id);
                        setSelectionQuote(''); setSelectionTerm('');
                        setFocusEntryId(null);
                        focusComposer();
                      },
                    }, h(IconLabel, null, h(IconAsk), h('span', { key: 't' }, ' ' + T('panel.replyTo')))),
                    depth >= 1
                      ? h('button', { type: 'button', className: 'dsh-drill-btn ghost', onClick: () => setFocusEntryId(answer.id) }, T('panel.focusNode'))
                      : null,
                    answer.truncated === true
                      ? h('button', { type: 'button', className: 'dsh-drill-btn ghost', onClick: () => runContinue(answer.id) }, T('panel.continueAnswer'))
                      : null,
                    h(CopyButton, { t: T, text: stripHighlightMarkers(answer.text), className: 'dsh-drill-btn ghost', label: T('panel.copyAnswer') })
                  )
                );
              })
              : h('div', { className: 'dsh-drill-thinking' }, T('panel.streaming'))
          );
        }

        /* Threads render as a flat pre-order list: every turn is a sibling of
         * the root card, so a long follow-up chain never shrinks the content
         * column. Depth survives only as a badge plus a capped indent. */
        function renderThread(root) {
          const blocks = [];
          function collect(question, depth) {
            blocks.push({ question, depth });
            if (collapsedTurns.has(question.id)) return;
            for (const answer of (byParent.get(question.id) || [])) {
              if (answer.role !== 'answer') continue;
              for (const child of (byParent.get(answer.id) || [])) {
                if (child.role === 'question') collect(child, depth + 1);
              }
            }
          }
          collect(root, 0);
          return blocks.map((item) => renderTurn(item.question, item.depth));
        }

        const dockButton = (target, iconNode, label) => h('button', {
          type: 'button',
          className: (external ? dockSide === target : mode === target) ? 'dsh-drill-iconbtn on' : 'dsh-drill-iconbtn',
          title: label,
          'aria-label': label,
          onPointerDown: (event) => event.stopPropagation(),
          onClick: (event) => {
            event.stopPropagation();
            if (external) {
              if (helperDockable) helperWindowApi.dock(target);
              return;
            }
            store.updateUi({ mode: target });
          },
        }, iconNode);

        const anchorTitle = board === null ? T('panel.emptyBoard') : (boardTitleOf(board) || (board.anchor.kind === 'none' ? T('panel.emptyBoard') : T('panel.untitledBoard')));
        const memoryPreview = ui.memoryPreview;
        const memoryBoard = memoryPreview && sessionState && typeof memoryPreview.boardId === 'string'
          ? sessionState.boards.find((item) => item.id === memoryPreview.boardId)
          : null;
        const memoryInThread = Boolean(memoryBoard) && typeof memoryPreview.answerId === 'string'
          ? memoryBoard.entries.some((entry) => entry.id === memoryPreview.answerId)
          : false;

        const replyTarget = replyTargetId !== null ? byId.get(replyTargetId) : null;
        const focusEntry = focusEntryId !== null ? byId.get(focusEntryId) : null;
        const focusPath = focusEntry && board ? entryPath(board.entries, focusEntry.id) : [];

        const pendingCard = pending === null ? null : h('div', { className: 'dsh-drill-qa dsh-drill-qa-pending' },
          pending.quote !== undefined && pending.quote !== '' ? h('div', { className: 'dsh-drill-entry-quote' }, T('panel.quoteLabel') + '：' + truncate(pending.quote, 160)) : null,
          h('div', { className: 'dsh-drill-qa-q' }, h(Markdown, { text: pending.question, t: T })),
          pending.streaming
            ? h('div', { className: 'dsh-drill-qa-a' }, h('span', { className: 'dsh-drill-stream' }, pending.text), h('span', { className: 'dsh-drill-caret', 'aria-hidden': true }))
            : (pending.text !== '' ? h('div', { className: 'dsh-drill-qa-a' }, h(Markdown, { text: pending.text, t: T })) : null),
          pending.error ? h('div', { className: 'dsh-drill-error' }, T('panel.error') + pending.error) : null,
          h('div', { className: 'dsh-drill-qa-actions' },
            pending.streaming
              ? h('button', { type: 'button', className: 'dsh-drill-btn', onClick: stopAsk }, h(IconLabel, null, h(IconStop), h('span', { key: 't' }, ' ' + T('panel.stop'))))
              : h('button', { type: 'button', className: 'dsh-drill-btn', onClick: retryPending }, h(IconLabel, null, h(IconRetry), h('span', { key: 't' }, ' ' + T('panel.retry')))),
            pending.streaming ? h('span', { className: 'dsh-drill-status' }, T('panel.streaming')) : null
          )
        );

        function updatePresets(next) {
          updatePrefs({ presets: next.slice(0, 8) });
        }

        const presetEditor = h('div', { className: 'dsh-drill-preset-editor' },
          presetTexts.map((presetText, presetIndex) => h('div', { className: 'dsh-drill-preset-edit-row', key: String(presetIndex) },
            h('input', {
              className: 'dsh-drill-preset-edit-input',
              value: presetText,
              placeholder: T('panel.presetPlaceholder'),
              onChange: (event) => {
                const next = presetTexts.slice();
                next[presetIndex] = event.target.value;
                updatePresets(next);
              },
            }),
            h('button', {
              type: 'button',
              className: 'dsh-drill-iconbtn',
              title: T('panel.presetMoveUp'),
              'aria-label': T('panel.presetMoveUp'),
              disabled: presetIndex === 0,
              onClick: () => {
                const next = presetTexts.slice();
                const previous = next[presetIndex - 1];
                next[presetIndex - 1] = next[presetIndex];
                next[presetIndex] = previous;
                updatePresets(next);
              },
            }, '↑'),
            h('button', {
              type: 'button',
              className: 'dsh-drill-iconbtn',
              title: T('panel.presetMoveDown'),
              'aria-label': T('panel.presetMoveDown'),
              disabled: presetIndex === presetTexts.length - 1,
              onClick: () => {
                const next = presetTexts.slice();
                const following = next[presetIndex + 1];
                next[presetIndex + 1] = next[presetIndex];
                next[presetIndex] = following;
                updatePresets(next);
              },
            }, '↓'),
            h('button', {
              type: 'button',
              className: 'dsh-drill-iconbtn',
              title: T('panel.presetDelete'),
              'aria-label': T('panel.presetDelete'),
              disabled: presetTexts.length <= 1,
              onClick: () => updatePresets(presetTexts.filter((item, index) => index !== presetIndex)),
            }, h(IconClose))
          )),
          h('button', {
            type: 'button',
            className: 'dsh-drill-btn',
            disabled: presetTexts.length >= 8,
            onClick: () => updatePresets(presetTexts.concat([T('panel.newPreset')])),
          }, '＋ ', T('panel.presetAdd')));

        const dockControls = (!external || helperDockable) && h(React.Fragment, null,
          dockButton('left', h(IconDockLeft), T('panel.dockLeft')),
          dockButton('right', h(IconDockRight), T('panel.dockRight')));
        const prefsPopover = prefsOpen ? h('div', { className: 'dsh-drill-prefs', 'data-drill': 'prefs', onPointerDown: (event) => event.stopPropagation() },
          dockControls && h('div', {className: 'dsh-drill-dock-more'}, T('panel.dockPosition'), dockControls),
          h('div', { className: 'dsh-drill-pref-section' },
            h('div', { className: 'dsh-drill-pref-section-title' }, T('panel.modelSection')),
            h('div', { className: 'dsh-drill-pref-hint' }, T('panel.modelCurrent') + '：' + currentModelLabel),
            buildModelPopover(true)),
          h(PrefsRows, { t: T, prefs, onChange: updatePrefs }),
          h('div', { className: 'dsh-drill-pref-section' },
            h('div', { className: 'dsh-drill-pref-section-title' }, T('panel.presetsTitle')),
            presetEditor),
          h('div', { className: 'dsh-drill-pref-actions' },
            h('button', { type: 'button', className: 'dsh-drill-btn ghost', onClick: () => setPrefsOpen(false) }, T('panel.close'))
          )
        ) : null;

        const boardsPopover = boardsOpen ? h(BoardMenu, {
          t: T,
          state: sessionState,
          onCreate: handleNewBoard,
          onActivate: handleActivateBoard,
          onDelete: handleDeleteBoard,
        }) : null;

        const focusTurn = focusEntry === null ? null : (focusEntry.role === 'answer' ? byId.get(focusEntry.parentId) : focusEntry);
        const threadNodes = focusTurn !== null && focusTurn !== undefined
          ? renderThread(focusTurn)
          : roots.map((root) => h('div', { className: 'dsh-drill-thread-block', key: root.id }, renderThread(root)));

        const anchorCard = board === null || (board.anchor.kind === 'none' && (board.entries.length || pending)) ? null : (board.anchor.kind === 'none'
          ? h('div', { className: 'dsh-drill-anchor dsh-drill-anchor-empty' },
            h('div', { className: 'dsh-drill-empty-text' }, T('panel.anchorNone')))
          : h('div', { className: 'dsh-drill-anchor', 'data-drill-anchor': 'true' },
            h('button', {
              type: 'button',
              className: 'dsh-drill-anchor-head',
              'aria-expanded': expandedAnchor ? 'true' : 'false',
              onClick: () => setExpandedAnchor((value) => !value),
            },
              h('span', { className: 'dsh-drill-anchor-kind' }, board.anchor.kind === 'quote' ? T('panel.anchorQuote') : T('panel.anchorAnswer')),
              sourceSummary(board.anchor.source) !== ''
                ? h('span', { className: 'dsh-drill-anchor-source', title: sourceSummary(board.anchor.source) }, sourceSummary(board.anchor.source))
                : null,
              h('span', { className: 'dsh-drill-anchor-snippet' }, truncate(board.anchor.quote !== '' ? board.anchor.quote : board.anchor.text, 48) || T('panel.anchorMissing')),
              h('span', { className: 'dsh-drill-anchor-toggle' }, expandedAnchor ? T('panel.collapse') : T('panel.expand'), ' ', expandedAnchor ? h(IconChevronUp) : h(IconChevronDown))
            ),
            expandedAnchor
              ? h('div', { className: 'dsh-drill-anchor-body' },
                sourceSummary(board.anchor.source) !== ''
                  ? h('div', { className: 'dsh-drill-anchor-source-line' }, T('panel.sourceLabel') + '：' + sourceSummary(board.anchor.source))
                  : null,
                board.anchor.quote !== '' ? h('div', { className: 'dsh-drill-anchor-quote' }, board.anchor.quote) : null,
                board.anchor.text !== ''
                  ? h(Markdown, { text: board.anchor.text, t: T })
                  : h('div', { className: 'dsh-drill-empty-text' }, T('panel.anchorMissing')))
              : null
          ));

        return h('div', {
          ref: wheelRef,
          className: 'dsh-drill-overlay',
          'data-drill': 'panel',
          'data-mode': drag === null ? mode : 'drag',
          'data-dragging': drag !== null ? 'true' : 'false',
          'data-snap': drag !== null && drag.snap !== null ? drag.snap : 'none',
          'data-focus': focused ? 'true' : 'false',
          'data-dimmed': dimmed ? 'true' : 'false',
          style,
          role: 'complementary',
          'aria-label': T('panel.title'),
          onPointerEnter: () => setHovered(true),
          onPointerLeave: () => setHovered(false),
        },
          ['nw','ne','sw','se'].map(corner => h('div', {
            key: corner, className: 'drill-corner', 'data-corner': corner,
            style: { [corner[0] === 'n' ? 'top' : 'bottom']: 0, [corner[1] === 'w' ? 'left' : 'right']: 0, cursor: corner + '-resize' },
            onPointerDown: event => onPointerDownHead(event, corner),
            onPointerMove: onPointerMoveHead, onPointerUp: finishDrag, onPointerCancel: finishDrag,
          })),
          h('div', { className: 'dsh-drill-shell', 'aria-hidden': true }),
          h('div', {
            className: 'dsh-drill-drag-strip',
            'aria-hidden': 'true',
            onPointerDown: (event) => {
              if (!external || event.button !== 0) return;
              startHelperDrag(event);
            },
          }),
          h('div', { className: 'dsh-drill-frame' },
            h('div', {
              className: 'dsh-drill-head',
            title: external ? undefined : T('panel.dragHint'),
              onPointerDown: onPointerDownHead,
              onPointerMove: (event) => {
                if (dragStart.current) onPointerMoveHead(event);
              },
              onPointerUp: finishDrag,
              onPointerCancel: finishDrag,
              onDoubleClick: external ? undefined : toggledFloat,
            },
              h('span', { className: 'dsh-drill-title' }, h(IconAsk), ' ', T('panel.title')),
              h('button', {
                type: 'button',
                className: 'dsh-drill-board-btn',
                title: T('panel.boards'),
                'aria-expanded': boardsOpen ? 'true' : 'false',
                onPointerDown: (event) => event.stopPropagation(),
                onClick: (event) => {
                  event.stopPropagation();
                  setBoardsOpen((value) => !value);
                  setPrefsOpen(false);
                  setModelOpen(false);
                },
              },
                h('span', { className: 'dsh-drill-board-btn-name' }, anchorTitle),
                h(IconChevronDown)
              ),
              h('span', { className: 'dsh-drill-dot', title: dimmed ? T('panel.dimmed') : T('panel.focused'), 'aria-hidden': true }),
              h('span', { className: 'dsh-drill-meta' },
                stats.threads > 0 ? T('panel.threads') + ' ' + String(stats.threads) + ' · ' + T('panel.answers') + ' ' + String(stats.answers) : ''),
              h('span', { className: 'dsh-drill-spacer' }),
              h('button', {
                type: 'button',
                className: conceptOpen ? 'dsh-drill-view-toggle on' : 'dsh-drill-view-toggle',
                title: T('panel.conceptMap'),
                'aria-label': T('panel.conceptMap'),
                'aria-pressed': conceptOpen ? 'true' : 'false',
                onPointerDown: (event) => event.stopPropagation(),
                onClick: (event) => {
                  event.stopPropagation();
                  if (conceptOpen) closeConceptMap();
                  else openConceptMap(null);
                },
              }, h('span', { 'aria-hidden': 'true' }, '⊞'), h('span', {className:'dsh-drill-map-label'}, ' ', T('panel.conceptMap'))),
              h('button', {
                type: 'button',
                className: prefsOpen ? 'dsh-drill-iconbtn on' : 'dsh-drill-iconbtn',
                title: T('panel.settings'),
                'aria-label': T('panel.settings'),
                'aria-expanded': prefsOpen ? 'true' : 'false',
                'data-drill-prefs-toggle': 'true',
                onPointerDown: (event) => event.stopPropagation(),
                onClick: (event) => {
                  event.stopPropagation();
                  setPrefsOpen((value) => !value);
                  setBoardsOpen(false);
                  setModelOpen(false);
                },
              }, h(IconSliders)),
              dockControls && h('span', {className: 'dsh-drill-dock-inline'}, dockControls),
              external && h('button', {
                type: 'button', className: 'dsh-drill-btn drill-window-action',
                title: prefs.windowMode === 'standalone' ? T('panel.close') : '放回 DSH',
                'aria-label': prefs.windowMode === 'standalone' ? T('panel.close') : '放回 DSH',
                disabled: busy || detached.handling,
                onPointerDown: (event) => event.stopPropagation(),
                onClick: () => detached.returnToDsh(),
              }, h('span', null, prefs.windowMode === 'standalone' ? T('panel.close') : '放回 DSH'),
                h(prefs.windowMode === 'standalone' ? IconClose : IconBack)),
              !external && h('button', {
                type: 'button',
                className: 'dsh-drill-iconbtn',
                title: T('panel.close'),
                'aria-label': T('panel.close'),
                onPointerDown: (event) => event.stopPropagation(),
                onClick: (event) => {
                  event.stopPropagation();
                  setPrefsOpen(false);
                  setBoardsOpen(false);
                  store.updateUi({ open: false, memoryPreview: null });
                },
              }, h(IconClose))
            ),
            h('div', { className: 'drill-meter' },
              h('span', { title: '按北京时间累计所有追问板的 DeepSeek 用量，含概念及知识整理' },
                '今日预估 ¥' + (ui.spending ? ui.spending.amount : '—'),
                prefs.dailyLimit ? ' / ¥' + prefs.dailyLimit : '',
                ui.spending?.unknown ? ' · ' + ui.spending.unknown + ' 次未计价' : '',
                prefs.dailyLimit && ui.spending?.amount >= prefs.dailyLimit ? ' · 已达限额' : null),
              h('button', { type: 'button', title: 'Ctrl + 滚轮缩放面板内容，点击重置', onClick: () => store.updateUi({ zoom: 100 }) },
                (ui.zoom || 100) + '%')),
            prefsPopover,
            boardsPopover,
            h('div', { className: 'dsh-drill-body' },
              anchorCard,
              memoryPreview ? h('div', { className: 'dsh-drill-memory' },
                h('div', { className: 'dsh-drill-memory-head' },
                  h('span', { className: 'dsh-drill-memory-title' }, T('panel.memoryTitle')),
                  h('span', { className: 'dsh-drill-memory-time' }, formatMemoryTime(memoryPreview.at)),
                  h('button', {
                    type: 'button',
                    className: 'dsh-drill-iconbtn',
                    title: T('panel.memoryClose'),
                    'aria-label': T('panel.memoryClose'),
                    onClick: closeMemoryPreview,
                  }, h(IconClose))
                ),
                memoryPreview.quote !== '' ? h('div', { className: 'dsh-drill-memory-quote' }, '「' + truncate(memoryPreview.quote, 80) + '」') : null,
                h('div', { className: 'dsh-drill-memory-q' }, h(Markdown, { text: memoryPreview.question, t: T })),
                h('div', { className: 'dsh-drill-memory-a' }, h(Markdown, { text: memoryPreview.answer, t: T })),
                h('div', { className: 'dsh-drill-memory-actions' },
                  memoryInThread ? h('button', { type: 'button', className: 'dsh-drill-btn', onClick: openMemoryThread }, T('panel.memoryOpenThread')) : null,
                  h('button', { type: 'button', className: 'dsh-drill-btn', onClick: retryMemory }, T('panel.memoryRetry'))
                )
              ) : null,
              focusEntry !== null ? h('div', { className: 'dsh-drill-focus-bar' },
                h('button', { type: 'button', className: 'dsh-drill-btn ghost', onClick: () => setFocusEntryId(null) }, h(IconLabel, null, h(IconBack), h('span', { key: 't' }, ' ' + T('panel.exitFocus')))),
                h('span', { className: 'dsh-drill-focus-path' }, focusPath.map((entry, index) => h('span', { key: entry.id }, (index > 0 ? ' / ' : '') + truncate(entry.text, 18))))
              ) : null,
              h('div', { ref: threadRef, className: 'dsh-drill-thread' },
                board !== null && board.anchor.kind !== 'none' && board.entries.length === 0 && pending === null
                  ? h('div', { className: 'dsh-drill-empty-text' }, T('panel.emptyThread'))
                  : threadNodes,
                pendingCard
              ),
              h('div', { className: 'dsh-drill-ask' },
                (replyTarget !== null || selectionQuote !== '') ? h('div', { className: 'dsh-drill-reply-chip' },
                  replyTarget !== null
                    ? h('span', { className: 'dsh-drill-reply-label' }, T('panel.replyTarget') + '：' + truncate(plainMarkdownText(replyTarget.text), 42))
                    : h('span', { className: 'dsh-drill-reply-label' }, T('panel.newThreadHint')),
                  selectionQuote !== ''
                    ? h('button', {
                      type: 'button',
                      className: 'dsh-drill-reply-quote',
                      title: T('panel.jumpToSource') + '\n' + selectionQuote,
                      onClick: () => {
                        if (!jumpToQuoteText(selectionQuote)) setNotice({ kind: 'warn', text: T('panel.jumpFailed') });
                      },
                    }, (citationNumberForQuote(selectionQuote) !== null ? '[' + citationNumberForQuote(selectionQuote) + '] ' : '') + '「' + truncate(selectionQuote, 26) + '」')
                    : null,
                  selectionQuote !== '' && board !== null && normalizeCitationSource(board.anchor.source) !== null
                    ? h('span', { className: 'dsh-drill-reply-source', title: sourceSummary(board.anchor.source) }, T('panel.sourceLabel') + '：' + sourceSummary(board.anchor.source))
                    : null,
                  h('button', {
                    type: 'button',
                    className: 'dsh-drill-btn ghost',
                    onClick: () => {
                      setReplyTargetId(null);
                      setSelectionQuote(''); setSelectionTerm('');
                    },
                  }, T('panel.clearReplyTarget'))
                ) : null,
                h('div', { className: 'dsh-drill-presets' },
                  presetTexts.map((presetText, presetIndex) => h('button', {
                    key: String(presetIndex) + ':' + presetText,
                    type: 'button',
                    className: 'dsh-drill-preset',
                    title: T('panel.presetShortcut') + ' Alt+' + String(presetIndex + 1),
                    onClick: () => applyPreset(presetIndex),
                  }, presetText))
                ),
                h(DraftComposer, {
                  model: draft, inputRef, T, busy, handling: detached.handling, presetTexts, applyPreset, askInlineNow,
                  placeholder: ui.zoom > 130 ? T('panel.placeholderShort') : replyTarget !== null ? T('panel.placeholder') : T('panel.placeholderPlain'),
                }),
                notice ? h('div', { className: 'dsh-drill-actions' },
                  h('span', { className: notice.kind === 'error' ? 'dsh-drill-status dsh-drill-error' : 'dsh-drill-status' }, notice.text),
                  notice.kind === 'error' && !external
                    ? h('button', { type: 'button', className: 'dsh-drill-btn', onClick: askInChat }, T('panel.useChat'))
                    : null
                ) : null
              )
            )
          ),
          conceptOpen && (!conceptSettled || conceptPreparing) && !conceptClosing
            ? h('div', { className: 'dsh-cgraph-veil', role: 'status', 'aria-live': 'polite' },
              h('div', { className: 'dsh-cgraph-veil-core' },
                h('span', { className: 'dsh-cgraph-meaning-spin', 'aria-hidden': 'true' }),
                T(conceptPreparing ? 'panel.conceptRootPreparing' : 'panel.conceptTransitionOpening'),
                h('button', { type: 'button', className: 'dsh-drill-btn', onClick: closeConceptMap }, '← ' + T('concept.openBoard'))))
            : null,
          (conceptOpen && conceptSettled && !conceptPreparing) || conceptClosing
            ? h(ConceptMapPanel, {
              key: board ? board.id : 'concept-map',
              boardId: board ? board.id : '',
              board,
              sessionId,
              closing: conceptClosing,
              conceptFontSize: Math.round((prefs.conceptFontSize || 18) * (ui.zoom || 100) / 100),
              rootName: rootConceptNameOf(),
              rootAnswerId: rootAnswerIdOf(),
              rootKind: rootIsConcept() ? 'concept' : 'question',
              getRootName: rootConceptNameOf,
              getRootAnswerId: rootAnswerIdOf,
              getBoard: () => activeBoardOf(store.session(sessionId)),
              runExplanation: runConceptExplanation,
              runOrganization: runConceptOrganization,
              generateVersion,
              onReply: (id, text) => {
                setReplyTargetId(id);
                setSelectionQuote(text.slice(0, 4000));
                setSelectionTerm('');
                if (boardPosition.current) boardPosition.current.trigger = inputRef.current;
                closeConceptMap();
              },
              saveOrganization: (organization) => {
                if (board) saveBoardOrganization(sessionId, board.id, organization);
              },
              isBusy: () => inFlightRef.current || (pendingRef.current !== null && pendingRef.current.streaming === true),
              seed: conceptSeed,
              onSeedConsumed: () => setConceptSeed(null),
              onClose: closeConceptMap,
              T,
            })
            : null,
          confirmDialog.dialog
        );
        } catch (error) {
          recordDrillDiag('panel', error);
          return h(DrillErrorCard, { error });
        }
      }
  return { PinAction, Launcher, DrillPanel };
}
