import { formulaText } from '../shared/formula.js';
import { React, h } from './shared.js';
import { useConfirm } from './confirm-dialog.js';
import { boardTitleOf, normalizeSessionState } from './board-model.js';
import { IconBack, IconClose, IconRetry, IconSliders } from './icons.js';
import { normalizeKbConfig, readLocalKbConfig, writeLocalKbConfig } from './kb-config.js';
import { KB_GRAPH_KEY, addKbDeleted, attachKbQuestionSources, deleteKbConcept, emptyKbGraph, mergeKbExtraction, mergeKbGraphs, normalizeConceptKey } from './kb.js';
import { KbGraphView } from './kb-graph.js';
import {
  KB_SUMMARY_PROMPT,
  KB_SUMMARY_RETRY_PROMPT,
  KB_SUMMARY_TINY_PROMPT,
  applyKbTopLevelRelations,
  attachKbSummaryConceptIds,
  buildKbSummaryContent,
  buildKbSummaryRecord,
  fingerprintKbQuestions,
  latestKbSummary,
  parseKbSummaryResponse,
  saveKbSummary,
} from './kb-summary.js';
import { DEFAULT_KB_CONFIG, KG_CONFIG_ROUTE, KG_QUEUE_ROUTE, KG_RUN_ROUTE, KG_STATE_ROUTE, STORAGE_SESSION_V3 } from './shared.js';
import { CONTINUATION_PREFIXES, store } from './state.js';
import { makeFetcher, readJson, truncate, writeJson } from './util.js';

export function createKbPage(shared) {
  const { ctx, pickT, askInlineStream } = shared;
function KbIcon(props) {
        const size = typeof props.size === 'number' && Number.isFinite(props.size) ? props.size : 16;
        return h('svg', {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
          h('circle', { cx: 4.2, cy: 4.6, r: 1.7 }),
          h('circle', { cx: 11.6, cy: 5.4, r: 1.7 }),
          h('circle', { cx: 7.8, cy: 11.9, r: 1.7 }),
          h('path', { d: 'M5.7 5.3l4.1.2M9.3 6.8l-1.1 3.4M5.8 5.9l1.2 4.6' }));
      }
function KbPage(props) {
        const T = pickT(props);
        const [config, setConfig] = React.useState(null);
        const [configOpen, setConfigOpen] = React.useState(false);
        const [graphInfo, setGraphInfo] = React.useState(null);
        const [lastJob, setLastJob] = React.useState(null);
        const [lastDaily, setLastDaily] = React.useState(null);
        const [notice, setNotice] = React.useState(null);
        const [saving, setSaving] = React.useState(false);
        const [busyKind, setBusyKind] = React.useState(null);
        const [queuePending, setQueuePending] = React.useState(0);
        const [filterMode, setFilterMode] = React.useState('all');
        const [activeGroupId, setActiveGroupId] = React.useState('');
        const [search, setSearch] = React.useState('');
        const [viewMode, setViewMode] = React.useState('graph');
        const [selectedConceptId, setSelectedConceptId] = React.useState(null);
        const [focusToken, setFocusToken] = React.useState(0);
        const runningRef = React.useRef(false);
        const confirmDialog = useConfirm();
        const running = busyKind !== null;

        React.useEffect(() => {
          let cancelled = false;
          const local = readLocalKbConfig();
          if (local !== null) setConfig(normalizeKbConfig(local));
          const localGraph = readJson(KB_GRAPH_KEY, null);
          if (localGraph && localGraph.version === 1) setGraphInfo(localGraph);
          async function load() {
            const fetcher = makeFetcher();
            if (fetcher === undefined) return;
            try {
              const response = await fetcher(KG_CONFIG_ROUTE, { method: 'GET' });
              if (!response.ok) throw new Error('HTTP ' + response.status);
              const data = await response.json();
              if (!cancelled && data && data.config) {
                setConfig(data.config);
                writeLocalKbConfig(data.config);
              }
            } catch (error) {
              if (!cancelled) {
                setConfig(normalizeKbConfig(local));
                setNotice({ kind: 'warn', text: T('kb.localLoaded') });
              }
            }
            try {
              const response = await fetcher(KG_STATE_ROUTE, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action: 'load' }),
              });
              if (response.ok) {
                const data = await response.json();
                if (!cancelled) {
                  if (data && data.graph && data.graph.version === 1) {
                    setGraphInfo(data.graph);
                    writeJson(KB_GRAPH_KEY, data.graph);
                  }
                  setLastJob(data && data.lastJob ? data.lastJob : null);
                  setLastDaily(data && data.lastDaily ? data.lastDaily : null);
                }
              }
            } catch (error) {
              /* the graph stays empty until the first consolidation runs */
            }
            try {
              const response = await fetcher(KG_QUEUE_ROUTE, { method: 'GET' });
              if (response.ok) {
                const data = await response.json().catch(() => null);
                if (!cancelled && data && data.ok === true) {
                  setQueuePending(typeof data.pending === 'number' ? data.pending : 0);
                  if (data.lastJob !== null && data.lastJob !== undefined) setLastJob(data.lastJob);
                }
              }
            } catch (error) {
              /* the queue route is absent on older Hosts */
            }
          }
          load();
          return () => {
            cancelled = true;
          };
        }, []);

        React.useEffect(() => {
          const timer = setInterval(async () => {
            const fetcher = makeFetcher();
            if (fetcher === undefined) return;
            try {
              const response = await fetcher(KG_QUEUE_ROUTE, { method: 'GET' });
              if (!response.ok) return;
              const data = await response.json().catch(() => null);
              if (data !== null && data !== undefined && data.ok === true) {
                setQueuePending(typeof data.pending === 'number' ? data.pending : 0);
                if (data.lastJob !== null && data.lastJob !== undefined) setLastJob(data.lastJob);
              }
            } catch (error) {
              /* the queue route is absent on older Hosts */
            }
          }, 8000);
          return () => clearInterval(timer);
        }, []);

        function goBack() {
          try {
            const layout = ctx.get('layout');
            if (layout && typeof layout.selectPanel === 'function') {
              layout.selectPanel('conversation');
              return;
            }
          } catch (error) {
            /* fall through */
          }
          try {
            if (typeof window !== 'undefined' && window.history && window.history.length > 1) window.history.back();
          } catch (error) {
            /* ignore */
          }
        }

        function patch(next) {
          setConfig((current) => {
            const base = current || DEFAULT_KB_CONFIG;
            return {
              version: 1,
              enabled: next.enabled === undefined ? base.enabled : next.enabled,
              schedule: Object.assign({}, base.schedule, next.schedule || {}),
              model: Object.assign({}, base.model, next.model || {}),
              budget: Object.assign({}, base.budget, next.budget || {}),
              scope: Object.assign({}, base.scope, next.scope || {}),
            };
          });
        }

        async function save() {
          if (saving || config === null) return;
          const normalized = normalizeKbConfig(config);
          setConfig(normalized);
          writeLocalKbConfig(normalized);
          setSaving(true);
          setNotice(null);
          try {
            const fetcher = makeFetcher();
            if (fetcher === undefined) throw new Error('fetch unavailable');
            const response = await fetcher(KG_CONFIG_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ config: normalized }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || !data || data.ok !== true) {
              throw new Error((data && data.error) || 'HTTP ' + response.status);
            }
            setConfig(data.config);
            writeLocalKbConfig(data.config);
            setSaving(false);
            setConfigOpen(false);
            setNotice({ kind: 'ok', text: T('kb.saved') });
            return;
          } catch (error) {
            setSaving(false);
            setNotice({ kind: 'warn', text: T('kb.savedLocal') });
          }
        }

        function persistGraph(graph) {
          const initial = graph && typeof graph === 'object'
            ? Object.assign({}, graph, { revision: typeof graph.revision === 'number' ? graph.revision : 0 })
            : graph;
          writeJson(KB_GRAPH_KEY, initial);
          setGraphInfo(initial);
          const fetcher = makeFetcher();
          if (fetcher === undefined) return;
          /* graph saves are revision-checked. On 409 merge by id and retry
           * once instead of overwriting a concurrent background extraction. */
          function save(payload, attempt) {
            fetcher(KG_STATE_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'save', graph: payload, baseRevision: typeof payload.revision === 'number' ? payload.revision : 0 }),
            }).then(async (response) => {
              const data = await response.json().catch(() => null);
              if (response.status === 409 && data && data.graph) {
                const merged = mergeKbGraphs(payload, data.graph);
                merged.revision = typeof data.revision === 'number' ? data.revision : merged.revision;
                if (attempt >= 2) {
                  writeJson(KB_GRAPH_KEY, merged);
                  setGraphInfo(merged);
                  setNotice({ kind: 'warn', text: T('kb.savedLocal') });
                  return;
                }
                save(merged, attempt + 1);
                return;
              }
              if (data && data.ok === true && data.graph) {
                writeJson(KB_GRAPH_KEY, data.graph);
                setGraphInfo(data.graph);
                return;
              }
              if (response.status === 413) {
                setNotice({ kind: 'error', text: T('kb.graphTooLarge') || '图谱过大，未能保存到服务器' });
              }
            }).catch(() => {});
          }
          save(initial, 0);
        }

        async function removeConcept(conceptId) {
          const current = graphInfo && graphInfo.version === 1 ? graphInfo : readJson(KB_GRAPH_KEY, null);
          if (!current) return;
          const confirmed = await confirmDialog.ask({
            title: T('confirm.deleteConceptTitle'),
            message: T('kb.deleteConfirm'),
            detail: T('confirm.irreversible'),
            confirmLabel: T('confirm.delete'),
            cancelLabel: T('confirm.cancel'),
            danger: true,
          });
          if (!confirmed) return;
          const graph = graphInfo && graphInfo.version === 1 ? graphInfo : readJson(KB_GRAPH_KEY, null);
          if (!graph) return;
          const target = Array.isArray(graph.concepts) ? graph.concepts.find((concept) => concept.id === conceptId) : null;
          const names = target ? [target.name].concat(Array.isArray(target.aliases) ? target.aliases : []) : [];
          if (target) addKbDeleted(names);
          const next = deleteKbConcept(graph, conceptId);
          writeJson(KB_GRAPH_KEY, next);
          setGraphInfo(next);
          // delete through the Host so it records a tombstone under the KG
          // lock; a full-graph save could race the background extractor.
          const fetcher = makeFetcher();
          if (fetcher !== undefined) {
            fetcher(KG_STATE_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'deleteConcept', conceptId, names }),
            }).then(async (response) => {
              const data = await response.json().catch(() => null);
              if (data && data.ok === true && data.graph) {
                writeJson(KB_GRAPH_KEY, data.graph);
                setGraphInfo(data.graph);
              }
            }).catch(() => {});
          }
          setNotice({ kind: 'ok', text: T('kb.conceptDeleted') });
        }

        async function clearGraph() {
          const current = graphInfo && graphInfo.version === 1 ? graphInfo : readJson(KB_GRAPH_KEY, null);
          if (!current) return;
          const confirmed = await confirmDialog.ask({
            title: T('confirm.clearGraphTitle'),
            message: T('kb.clearConfirm'),
            detail: T('confirm.irreversible'),
            confirmLabel: T('confirm.clear'),
            cancelLabel: T('confirm.cancel'),
            danger: true,
          });
          if (!confirmed) return;
          const cleared = emptyKbGraph();
          writeJson(KB_GRAPH_KEY, cleared);
          setGraphInfo(cleared);
          const fetcher = makeFetcher();
          if (fetcher !== undefined) {
            fetcher(KG_STATE_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'clear' }),
            }).then(async (response) => {
              const data = await response.json().catch(() => null);
              if (data && data.ok === true && data.graph) {
                writeJson(KB_GRAPH_KEY, data.graph);
                setGraphInfo(data.graph);
              }
            }).catch(() => {});
          }
          setLastJob(null);
          setNotice({ kind: 'ok', text: T('kb.cleared') });
        }

        function collectTodayBoardQuestions() {
          const now = new Date();
          const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
          const seen = new Set();
          const questions = [];
          function addBoard(sessionId, board) {
            if (!board || !Array.isArray(board.entries)) return;
            const boardTitle = boardTitleOf(board) || (board.anchor && board.anchor.kind === 'quote' ? truncate(board.anchor.quote, 24) : '');
            const answerByParent = new Map();
            for (const entry of board.entries) {
              if (entry.role !== 'answer' || entry.parentId === null || entry.parentId === undefined) continue;
              answerByParent.set(entry.parentId, entry);
            }
            for (const entry of board.entries) {
              if (entry.role !== 'question') continue;
              if (typeof entry.time !== 'number' || !Number.isFinite(entry.time) || entry.time < startOfDay) continue;
              const text = String(entry.text || '').trim();
              if (text.length < 2) continue;
              if (CONTINUATION_PREFIXES.some((prefix) => text.indexOf(prefix) === 0)) continue;
              const key = String(sessionId) + '|' + entry.id;
              if (seen.has(key)) continue;
              seen.add(key);
              const date = new Date(entry.time).toISOString().slice(0, 10);
              const answer = answerByParent.get(entry.id);
              questions.push({
                sessionId: String(sessionId),
                boardId: board.id,
                entryId: entry.id,
                text,
                answer: answer ? String(answer.text || '').trim().slice(0, 1200) : '',
                time: entry.time,
                date,
                groupId: 'g_board_' + String(board.id),
                groupTitle: (boardTitle === '' ? '追问板' : boardTitle) + ' · ' + date.slice(5),
              });
            }
          }
          try {
            if (typeof localStorage !== 'undefined') {
              for (let index = 0; index < localStorage.length; index += 1) {
                const key = localStorage.key(index);
                if (typeof key !== 'string' || key.indexOf(STORAGE_SESSION_V3) !== 0) continue;
                const raw = localStorage.getItem(key);
                if (raw === null) continue;
                let parsed;
                try {
                  parsed = JSON.parse(raw);
                } catch (error) {
                  continue;
                }
                const state = normalizeSessionState(parsed);
                if (state === null) continue;
                const sessionId = key.slice(STORAGE_SESSION_V3.length);
                for (const board of state.boards) addBoard(sessionId, board);
              }
            }
          } catch (error) {
            /* localStorage may be unavailable */
          }
          const activeSessionId = store.ui().activeSessionId;
          if (activeSessionId) {
            const state = store.session(activeSessionId);
            if (state) for (const board of state.boards) addBoard(activeSessionId, board);
          }
          questions.sort((a, b) => a.time - b.time);
          return questions.slice(-120);
        }

        function openSource(ref) {
          if (!ref || typeof ref.sessionId !== 'string' || ref.sessionId === '') return;
          try {
            const uiWorkspace = ctx.get('uiWorkspace');
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              try {
                uiWorkspace.openSession({ sessionId: ref.sessionId });
              } catch (error) {
                uiWorkspace.openSession(ref.sessionId);
              }
              return;
            }
          } catch (error) {
            /* fall through */
          }
          try {
            const layout = ctx.get('layout');
            if (layout && typeof layout.selectPanel === 'function') layout.selectPanel('conversation');
          } catch (error) {
            /* ignore */
          }
        }

        function localDayKey(date) {
          const value = date instanceof Date ? date : new Date();
          const pad = (part) => String(part).padStart(2, '0');
          return value.getFullYear() + '-' + pad(value.getMonth() + 1) + '-' + pad(value.getDate());
        }

        function focusConceptByName(name, conceptIds) {
          const conceptsInGraph = Array.isArray(graphInfo && graphInfo.concepts) ? graphInfo.concepts : [];
          const needle = normalizeConceptKey(name);
          const concept = conceptsInGraph.find((item) => {
            if (normalizeConceptKey(item.name) === needle) return true;
            return Array.isArray(item.aliases) && item.aliases.some((alias) => normalizeConceptKey(alias) === needle);
          }) || (Array.isArray(conceptIds)
            ? conceptsInGraph.find((item) => conceptIds.indexOf(item.id) !== -1)
            : null);
          if (!concept) {
            setNotice({ kind: 'warn', text: T('kb.graph.conceptMissing') });
            return;
          }
          setViewMode('graph');
          setFilterMode('all');
          setActiveGroupId('');
          setSearch('');
          setSelectedConceptId(concept.id);
          setFocusToken((value) => value + 1);
        }

        async function runSummarize() {
          if (runningRef.current) return;
          const questions = collectTodayBoardQuestions();
          if (questions.length === 0) {
            setNotice({ kind: 'error', text: T('kb.todayNone') });
            return;
          }
          const currentGraph = graphInfo && graphInfo.version === 1 ? graphInfo : (readJson(KB_GRAPH_KEY, null) || emptyKbGraph());
          const today = localDayKey(new Date());
          const fingerprint = fingerprintKbQuestions(questions);
          const existing = latestKbSummary(currentGraph);
          if (existing && existing.day === today && existing.fingerprint === fingerprint && existing.truncated !== true) {
            setNotice({ kind: 'ok', text: T('kb.summaryFresh') });
            setViewMode('graph');
            return;
          }
          runningRef.current = true;
          setBusyKind('summary');
          setNotice({ kind: 'ok', text: T('kb.summarizing') });
          const controller = new AbortController();
          const model = config && config.model && typeof config.model.name === 'string' && config.model.name !== ''
            ? { provider: config.model.provider || 'deepseek-account', model: config.model.name }
            : null;
          let rawText = '';
          let truncated = false;
          try {
            const attempts = [
              { prompt: KB_SUMMARY_PROMPT, content: buildKbSummaryContent(questions, currentGraph, { maxChars: 20000 }) },
              { prompt: KB_SUMMARY_RETRY_PROMPT, content: buildKbSummaryContent(questions, currentGraph, { maxChars: 7000 }) },
              { prompt: KB_SUMMARY_TINY_PROMPT, content: buildKbSummaryContent(questions, currentGraph, { maxChars: 3000 }) },
            ];
            let extraction = null;
            let lastError = '';
            let parseCode = '';
            for (const attempt of attempts) {
              try {
                const result = await askInlineStream(attempt.prompt + attempt.content, '', '', controller.signal, () => {}, {
                  raw: true,
                  model,
                });
                rawText = result.text;
                truncated = truncated || result.truncated === true;
                const outcome = parseKbSummaryResponse(result.text);
                if (outcome.error === '') {
                  extraction = outcome.value;
                  break;
                }
                parseCode = outcome.error;
                lastError = outcome.error === 'empty' ? T('kb.summaryEmpty')
                  : outcome.error === 'truncated' ? T('kb.summaryTruncated')
                    : outcome.error === 'legacy' ? T('kb.summaryLegacy')
                      : T('kb.summarySchema');
              } catch (error) {
                if (error && error.name === 'AbortError') throw error;
                lastError = error && error.message ? error.message : String(error);
              }
            }
            if (extraction === null) {
              const snippet = String(rawText === undefined || rawText === null ? '' : rawText).replace(/\s+/g, ' ').slice(0, 140);
              const reason = lastError || (parseCode === 'empty' ? T('kb.summaryEmpty') : T('kb.summaryParseFailed'));
              throw new Error(reason + (snippet === '' ? '' : ' ' + T('kb.rawSnippet') + snippet));
            }
            const source = {
              groupId: 'g_today_' + today,
              kind: 'board-day',
              title: T('kb.todayGroup') + ' · ' + today,
              sessionId: null,
              boardId: null,
              date: today,
            };
            let graph = mergeKbExtraction(currentGraph, {
              concepts: extraction.concepts,
              relations: extraction.relations,
            }, source);
            graph = applyKbTopLevelRelations(graph, extraction.relations);
            graph = attachKbQuestionSources(graph, questions);
            let record = buildKbSummaryRecord(extraction, {
              day: today,
              questionCount: questions.length,
              fingerprint,
              model: model ? { provider: model.provider, name: model.model } : null,
              truncated,
            });
            record = attachKbSummaryConceptIds(graph, record);
            graph = saveKbSummary(graph, record);
            writeJson(KB_GRAPH_KEY, graph);
            setGraphInfo(graph);
            setViewMode('graph');
            const threadCount = Array.isArray(record.threads) ? record.threads.length : 0;
            const conceptCount = Array.isArray(extraction.concepts) ? extraction.concepts.length : 0;
            const relationCount = Array.isArray(extraction.relations) ? extraction.relations.length : 0;
            const resultText = T('kb.summaryDone')
              .split('{threads}').join(String(threadCount))
              .split('{concepts}').join(String(conceptCount))
              .split('{relations}').join(String(relationCount))
              .split('{questions}').join(String(questions.length));
            setNotice({ kind: truncated ? 'warn' : 'ok', text: resultText + (truncated ? T('kb.truncatedHint') : '') });
            persistGraph(graph);
          } catch (error) {
            setNotice({ kind: 'error', text: T('kb.summaryFailed') + (error && error.message ? error.message : '') + (truncated ? T('kb.truncatedHint') : '') });
          } finally {
            runningRef.current = false;
            setBusyKind(null);
          }
        }

        async function runIngest() {
          if (runningRef.current) return;
          runningRef.current = true;
          setBusyKind('ingest');
          setNotice({ kind: 'ok', text: T('kb.ingestRunning') });
          try {
            const fetcher = makeFetcher();
            if (fetcher === undefined) throw new Error('fetch unavailable');
            const response = await fetcher(KG_RUN_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({}),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || data === null || data.ok !== true) {
              const skipped = data !== null && data !== undefined && typeof data.skipped === 'string' ? data.skipped : '';
              const reason = data !== null && data !== undefined && typeof data.error === 'string' ? data.error : 'HTTP ' + response.status;
              throw new Error(skipped === 'empty' ? T('kb.ingestEmpty') : reason);
            }
            if (data.skipped === 'empty') {
              setNotice({ kind: 'warn', text: T('kb.ingestEmpty') });
            } else {
              const done = T('kb.ingestDone')
                .split('{n}').join(String(typeof data.newConcepts === 'number' ? data.newConcepts : 0))
                .split('{m}').join(String(typeof data.itemsProcessed === 'number' ? data.itemsProcessed : 0));
              setNotice({ kind: 'ok', text: done });
            }
            setQueuePending(typeof data.pending === 'number' ? data.pending : 0);
            if (typeof data.at === 'number') setLastJob(data);
            try {
              const stateResponse = await fetcher(KG_STATE_ROUTE, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action: 'load' }),
              });
              if (stateResponse.ok) {
                const stateData = await stateResponse.json().catch(() => null);
                if (stateData && stateData.graph && stateData.graph.version === 1) {
                  setGraphInfo(stateData.graph);
                  writeJson(KB_GRAPH_KEY, stateData.graph);
                }
              }
            } catch (error) {
              /* the graph refreshes on the next load */
            }
          } catch (error) {
            const message = error !== null && error !== undefined && typeof error.message === 'string' ? error.message : String(error);
            setNotice({ kind: 'error', text: T('kb.ingestFailed') + message });
          } finally {
            runningRef.current = false;
            setBusyKind(null);
          }
        }

        function field(label, input) {          return h('label', { className: 'dsh-kb-field' },
            h('span', { className: 'dsh-kb-field-label' }, label),
            input);
        }

        function textInput(value, onInput, extra) {
          return h('input', Object.assign({
            type: 'text',
            className: 'dsh-kb-input',
            value: typeof value === 'string' ? value : '',
            onChange: (event) => onInput(event.target.value),
          }, extra || {}));
        }

        if (config === null) {
          return h('div', { className: 'dsh-kb-page' }, h('div', { className: 'dsh-kb-loading' }, T('kb.loading')));
        }

        const concepts = graphInfo && Array.isArray(graphInfo.concepts) ? graphInfo.concepts.length : 0;
        const groups = graphInfo && Array.isArray(graphInfo.groups) ? graphInfo.groups.length : 0;
        const edges = graphInfo && Array.isArray(graphInfo.edges) ? graphInfo.edges.length : 0;
        const groupsList = graphInfo && Array.isArray(graphInfo.groups) ? graphInfo.groups : [];
        const conceptList = graphInfo && Array.isArray(graphInfo.concepts) ? graphInfo.concepts : [];
        const needle = search.trim().toLowerCase();
        const visibleConcepts = conceptList.filter((concept) => {
          if (needle !== '' && (String(concept.name || '') + ' ' + String(concept.definition || '')).toLowerCase().indexOf(needle) === -1) return false;
          if (filterMode === 'group' && activeGroupId !== '' && Array.isArray(concept.groupIds) && concept.groupIds.indexOf(activeGroupId) === -1) return false;
          return true;
        });
        const summary = latestKbSummary(graphInfo || {});
        const summaryIsToday = summary !== null && summary.day === localDayKey(new Date());
        const listConcepts = visibleConcepts.slice(0, 120);
        const emptyGraph = concepts === 0;
        const viewButtons = h('span', { className: 'dsh-kb-view-btns' },
          h('button', {
            type: 'button',
            className: viewMode === 'graph' ? 'dsh-kb-view-btn on' : 'dsh-kb-view-btn',
            onClick: () => setViewMode('graph'),
          }, T('kb.viewGraph')),
          h('button', {
            type: 'button',
            className: viewMode === 'list' ? 'dsh-kb-view-btn on' : 'dsh-kb-view-btn',
            onClick: () => setViewMode('list'),
          }, T('kb.viewList')),
          h('button', {
            type: 'button',
            className: viewMode === 'manage' ? 'dsh-kb-view-btn on' : 'dsh-kb-view-btn',
            onClick: () => setViewMode('manage'),
          }, T('kb.viewManage')));

        const summaryThreads = summary && Array.isArray(summary.threads) ? summary.threads : [];
        const summaryCard = h('section', { className: 'dsh-kb-summary' },
          h('div', { className: 'dsh-kb-summary-head' },
            h('span', { className: 'dsh-kb-summary-kicker' }, summary
              ? (summaryIsToday ? T('kb.todayThreads') : T('kb.recentThreads'))
              : T('kb.todayThreads')),
            summary ? h('span', { className: 'dsh-kb-summary-date' }, String(summary.day || '')) : null,
            summary ? h('span', { className: 'dsh-kb-summary-meta' }, T('kb.summaryQuestions').split('{n}').join(String(summary.questionCount || 0))) : null,
            summary && summary.truncated ? h('span', { className: 'dsh-kb-summary-meta' }, T('kb.summaryTruncatedBadge')) : null),
          summary
            ? h(React.Fragment, null,
              h('div', { className: 'dsh-kb-summary-text' }, formulaText(String(summary.text || ''))),
              summaryThreads.length > 0
                ? h('div', { className: 'dsh-kb-thread-list' }, summaryThreads.map((thread, index) => h('div', { className: 'dsh-kb-thread', key: 'thread-' + index },
                  h('div', { className: 'dsh-kb-thread-title' }, String(thread.title || '')),
                  thread.why ? h('div', { className: 'dsh-kb-thread-why' }, String(thread.why)) : null,
                  Array.isArray(thread.concepts) && thread.concepts.length > 0
                    ? h('div', { className: 'dsh-kb-thread-chain' }, thread.concepts.map((name, conceptIndex) => [
                      conceptIndex > 0 ? h('span', { className: 'dsh-kb-thread-arrow', key: 'arrow-' + conceptIndex, 'aria-hidden': 'true' }, '→') : null,
                      h('button', {
                        type: 'button',
                        key: 'concept-' + conceptIndex,
                        className: 'dsh-kb-thread-concept',
                        title: String(name),
                        onClick: () => focusConceptByName(name, thread.conceptIds),
                      }, String(name)),
                    ]))
                    : null)))
                : null)
            : h('div', { className: 'dsh-kb-summary-empty' },
              h('div', null, T('kb.threadSummaryEmpty')),
              h('div', { style: { marginTop: '3px', fontSize: '.92em', color: 'var(--dsw-alias-label-tertiary)' } }, T('kb.threadSummaryHint'))));

        const emptyState = h('div', { className: 'dsh-kb-empty' },
          h('div', { className: 'dsh-kb-empty-icon' }, h(KbIcon, { size: 34 })),
          h('div', null, T('kb.empty')),
          lastJob ? h('div', { className: 'dsh-kb-empty-meta' }, T('kb.manage.lastJob') + String(lastJob.date || '')) : null);

        function renderList() {
          if (emptyGraph) return emptyState;
          if (listConcepts.length === 0) return h('div', { className: 'dsh-kb-empty-meta' }, T('kb.noMatch'));
          return h('div', { className: 'dsh-kb-concepts' }, listConcepts.map((concept) => h('div', { className: 'dsh-kb-concept', key: concept.id },
            h('button', {
              type: 'button',
              className: 'dsh-kb-concept-del',
              title: T('kb.deleteConcept'),
              'aria-label': T('kb.deleteConcept'),
              onClick: () => removeConceptAndClear(concept.id),
            }, h(IconClose)),
            h('div', { className: 'dsh-kb-concept-name' }, String(concept.name || '')),
            concept.definition ? h('div', { className: 'dsh-kb-concept-def' }, String(concept.definition)) : null,
            h('div', { className: 'dsh-kb-concept-meta' },
              String(Array.isArray(concept.sourceRefs) ? concept.sourceRefs.length : 0) + ' ' + T('kb.sources') +
              (Array.isArray(concept.groupIds) ? ' · ' + String(concept.groupIds.length) + ' ' + T('kb.groups') : '')),
            Array.isArray(concept.sourceRefs) && concept.sourceRefs.length > 0
              ? h('div', { className: 'dsh-kb-concept-srcs' },
                concept.sourceRefs.slice(0, 3).map((ref) => h('button', {
                  type: 'button',
                  key: [ref.sessionId, ref.boardId, ref.entryId, ref.date].join('|'),
                  className: 'dsh-kb-src',
                  title: (ref.question ? String(ref.question) + ' · ' : '') + T('kb.openSource'),
                  onClick: (event) => {
                    event.stopPropagation();
                    openSource(ref);
                  },
                }, truncate(String(ref.question || ref.sessionId || T('kb.graph.source')), 16))))
              : null)));
        }

        function renderManage() {
          const groupRows = groupsList.slice(0, 16).map((group) => {
            const count = conceptList.filter((concept) => Array.isArray(concept.groupIds) && concept.groupIds.indexOf(group.id) !== -1).length;
            return h('div', { className: 'dsh-kb-manage-row', key: group.id },
              h('span', { style: { minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 auto' }, title: String(group.title || group.id) }, truncate(String(group.title || group.id), 34)),
              h('strong', null, String(count)));
          });
          return h('div', { className: 'dsh-kb-manage' },
            h('div', { className: 'dsh-kb-manage-card' },
              h('div', { className: 'dsh-kb-manage-card-title' }, T('kb.manage.overview')),
              h('div', { className: 'dsh-kb-manage-row' }, T('kb.groups'), h('strong', null, String(groups))),
              h('div', { className: 'dsh-kb-manage-row' }, T('kb.concepts'), h('strong', null, String(concepts))),
              h('div', { className: 'dsh-kb-manage-row' }, T('kb.relations'), h('strong', null, String(edges))),
              h('div', { className: 'dsh-kb-manage-row' }, T('kb.manage.summaries'), h('strong', null, String(Array.isArray(graphInfo && graphInfo.summaries) ? graphInfo.summaries.length : 0))),
              lastDaily && lastDaily.day ? h('div', { className: 'dsh-kb-manage-row' }, T('kb.lastDaily'), h('strong', null, String(lastDaily.day))) : null),
            h('div', { className: 'dsh-kb-manage-card' },
              h('div', { className: 'dsh-kb-manage-card-title' }, T('kb.manage.groups')),
              groupRows.length > 0 ? groupRows : h('div', { className: 'dsh-kb-manage-row' }, T('kb.manage.noGroups'))),
            h('div', { className: 'dsh-kb-manage-card' },
              h('div', { className: 'dsh-kb-manage-card-title' }, T('kb.manage.queue')),
              h('div', { className: 'dsh-kb-manage-row' }, T('kb.manage.pending'), h('strong', null, String(queuePending))),
              h('div', { className: 'dsh-kb-manage-row' }, T('kb.manage.lastJob'), h('strong', null, lastJob ? String(lastJob.date || lastJob.status || '') : '—')),
              h('div', { className: 'dsh-kb-manage-row' }, T('kb.manage.queueNote'))));
        }

        const configForm = h('div', { className: 'dsh-kb-config-pop' },
          h('div', { className: 'dsh-kb-config-head' },
            h('span', { className: 'dsh-kb-config-title' }, T('kb.configTitle')),
            h('button', { type: 'button', className: 'dsh-drill-iconbtn', title: T('kb.closeConfig'), onClick: () => setConfigOpen(false) }, h(IconClose))),
          field(T('kb.modelName'), textInput(config.model.name, (value) => patch({ model: { name: value } }))),
          field(T('kb.provider'), textInput(config.model.provider, (value) => patch({ model: { provider: value } }))),
          field(T('kb.dailyBudget'), h('input', {
            type: 'number', min: '0.1', max: '50', step: '0.1', className: 'dsh-kb-input',
            value: String(config.budget.dailyCny),
            onChange: (event) => patch({ budget: { dailyCny: Number(event.target.value) } }),
          })),
          field(T('kb.maxInput'), h('input', {
            type: 'number', min: '1000', max: '2000000', step: '1000', className: 'dsh-kb-input',
            value: String(config.budget.maxInputTokens),
            onChange: (event) => patch({ budget: { maxInputTokens: Number(event.target.value) } }),
          })),
          field(T('kb.maxOutput'), h('input', {
            type: 'number', min: '100', max: '500000', step: '1000', className: 'dsh-kb-input',
            value: String(config.budget.maxOutputTokens),
            onChange: (event) => patch({ budget: { maxOutputTokens: Number(event.target.value) } }),
          })),
          field(T('kb.time'), textInput(config.schedule.time, (value) => patch({ schedule: { time: value } }), { placeholder: '05:00' })),
          h('label', { className: 'dsh-kb-check' },
            h('input', {
              type: 'checkbox',
              checked: config.enabled === true,
              onChange: (event) => patch({ enabled: event.target.checked }),
            }),
            h('span', null, T('kb.enabled'))),
          h('div', { className: 'dsh-kb-actions' },
            h('button', { type: 'button', className: 'dsh-drill-btn', disabled: saving, onClick: save },
              saving ? '…' : T('kb.save'))));

        function removeConceptAndClear(conceptId) {
          setSelectedConceptId(null);
          removeConcept(conceptId);
        }

        return h('div', { className: 'dsh-kb-page' },
          h('div', { className: 'dsh-kb-toolbar' },
            h('button', { type: 'button', className: 'dsh-kb-toolbar-btn', title: T('kb.back'), onClick: goBack },
              h(IconBack), h('span', null, T('kb.back'))),
            h('span', { className: 'dsh-kb-toolbar-sep' }),
            h('span', { className: 'dsh-kb-toolbar-title' }, T('kb.title')),
            h('span', { className: 'dsh-kb-toolbar-spacer' }),
            notice ? h('span', { className: 'dsh-kb-toolbar-note' }, notice.text) : null,
            h('button', { type: 'button', className: 'dsh-kb-toolbar-btn', disabled: running, title: T('kb.ingestHint'), onClick: runIngest },
              h('span', null, busyKind === 'ingest' ? T('kb.ingestRunning') : (queuePending > 0 ? T('kb.ingestNow') + ' (' + queuePending + ')' : T('kb.ingestNow')))),
            h('button', { type: 'button', className: 'dsh-kb-toolbar-btn', disabled: running, title: T('kb.manualRunHint'), onClick: runSummarize },
              h(IconRetry), h('span', null, busyKind === 'summary' ? T('kb.summarizing') : T('kb.summarize'))),
            concepts > 0
              ? h('button', { type: 'button', className: 'dsh-kb-toolbar-btn', title: T('kb.clearGraph'), onClick: clearGraph },
                h(IconClose), h('span', null, T('kb.clearGraph')))
              : null,
            h('button', {
              type: 'button',
              className: configOpen ? 'dsh-kb-toolbar-btn on' : 'dsh-kb-toolbar-btn',
              title: T('kb.config'),
              onClick: () => setConfigOpen((value) => !value),
            }, h(IconSliders), h('span', null, T('kb.config')))),
          configOpen ? configForm : null,
          h('div', { className: 'dsh-kb-body' },
            viewButtons,
            summaryCard,
            h('div', { className: 'dsh-kb-graph-toolbar' },
              h('button', {
                type: 'button',
                className: filterMode === 'all' ? 'dsh-kb-chip on' : 'dsh-kb-chip',
                onClick: () => {
                  setFilterMode('all');
                  setActiveGroupId('');
                },
              }, T('kb.filterAll')),
              h('button', {
                type: 'button',
                className: filterMode === 'group' ? 'dsh-kb-chip on' : 'dsh-kb-chip',
                onClick: () => setFilterMode('group'),
              }, T('kb.filterBySession') + (groups > 0 ? ' (' + String(groups) + ')' : '')),
              h('input', {
                className: 'dsh-kb-search',
                type: 'text',
                value: search,
                placeholder: T('kb.searchPlaceholder'),
                onChange: (event) => setSearch(event.target.value),
              }),
              h('span', { className: 'dsh-kb-toolbar-spacer' }),
              h('span', { className: 'dsh-kb-graph-stat' },
                groups > 0
                  ? T('kb.groups') + ' ' + String(groups) + ' · ' + T('kb.concepts') + ' ' + String(concepts) + ' · ' + T('kb.relations') + ' ' + String(edges)
                  : '')),
            filterMode === 'group' && groupsList.length > 0
              ? h('div', { className: 'dsh-kb-group-chips' },
                h('button', {
                  type: 'button',
                  className: activeGroupId === '' ? 'dsh-kb-chip on' : 'dsh-kb-chip',
                  onClick: () => setActiveGroupId(''),
                }, T('kb.groupAll')),
                groupsList.slice(0, 24).map((group) => h('button', {
                  type: 'button',
                  key: group.id,
                  className: activeGroupId === group.id ? 'dsh-kb-chip on' : 'dsh-kb-chip',
                  title: String(group.title || group.id),
                  onClick: () => setActiveGroupId(group.id),
                }, truncate(String(group.title || group.id), 14))))
              : null,
            viewMode === 'graph'
              ? (emptyGraph
                ? emptyState
                : h(KbGraphView, {
                  graph: graphInfo || emptyKbGraph(),
                  T,
                  search,
                  activeGroupId,
                  selectedId: selectedConceptId,
                  focusToken,
                  onSelect: setSelectedConceptId,
                  onDelete: removeConceptAndClear,
                  onOpenSource: openSource,
                }))
              : viewMode === 'list'
                ? h('div', { className: 'dsh-kb-graph-area' },
                  h('div', { className: 'dsh-kb-stats' },
                    h('span', null, T('kb.groups') + ' ' + String(groups)),
                    h('span', null, T('kb.concepts') + ' ' + String(concepts)),
                    h('span', null, T('kb.relations') + ' ' + String(edges)),
                    lastDaily && lastDaily.day ? h('span', null, T('kb.lastDaily') + String(lastDaily.day) + (lastDaily.status === 'done' ? ' ✓' : lastDaily.status === 'error' ? ' !' : '')) : null,
                    lastJob ? h('span', null, T('kb.manage.lastJob') + String(lastJob.date || '')) : null),
                  renderList())
                : h('div', { className: 'dsh-kb-graph-area' }, renderManage()),
            h('div', { className: 'dsh-kb-note' }, T('kb.note')),
            confirmDialog.dialog));
      }
  return { KbPage };
}
