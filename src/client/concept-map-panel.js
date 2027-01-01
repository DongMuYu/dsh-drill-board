import { explanationVersions, displayedVersion, studyModes, studyMode, saveStudyMode, conceptKey } from './concept-study.js';
/**
 * React shell for the concept-map window.
 *
 * React renders the frame (back button, breadcrumbs, view toggle, close,
 * alert), the left meaning pane, and the global tree view. The imperative
 * engine still owns the drill-down stage: its nodes stay in the DOM while the
 * camera moves and while explanations stream in.
 */
import { React, h } from './shared.js';
import { createConceptMapEngine } from './concept-map-engine.js';
import { startHelperDrag } from './detached-window.js';
import { CopyButton } from './icons.js';
import { stripHighlightMarkers } from './concept-markup.js';
import { Markdown } from './markdown.js';
import { buildConceptTree, findConceptNode, findConceptNodeByName, findConceptPath } from './concept-global-tree.js';
import { canonicalNodes, applyConceptOrganization, buildConceptOrganizerPrompt, conceptTreeSignature, parseConceptOrganization } from './concept-organizer.js';
import { ConceptOverview } from './concept-overview.js';
import { findAnswerById, rootAnswerOf } from './concept-map-model.js';
import { splitConceptBranches } from './concept-branches.js';
import { normalizeConceptFontSize } from './concept-generation.js';

function countTreeNodes(node) {
  if (!node) return 0;
  let total = 1;
  for (const child of node.children || []) total += countTreeNodes(child);
  return total;
}

export function ConceptMapPanel(props) {
  const ctxRef = React.useRef(props);
  ctxRef.current = props;
  const T = typeof props.T === 'function' ? props.T : (key) => key;
  const conceptFontSize = normalizeConceptFontSize(props.conceptFontSize);

  const stageRef = React.useRef(null);
  const svgRef = React.useRef(null);
  const worldRef = React.useRef(null);
  const engineRef = React.useRef(null);
  const handledSeedRef = React.useRef(null);
  const crumbsRef = React.useRef(null);

  const initialCrumbs = props.rootName ? [props.rootName] : [];
  const [header, setHeader] = React.useState({
    level: 0,
    crumbs: initialCrumbs,
    busy: false,
    empty: false,
  });
  const [alert, setAlert] = React.useState('');
  const [mode, setMode] = React.useState(() => studyMode(props.boardId));
  const [choices, setChoices] = React.useState({});
  const [writing, setWriting] = React.useState(null);
  const [versionError, setVersionError] = React.useState(null);
  const projection = React.useRef(null);
  projection.current = () => {
    const source = ctxRef.current.getBoard?.() || ctxRef.current.board;
    if (!source?.entries.some(a => a.versions?.length)) return source;
    return { ...source, entries: source.entries.map(a => {
      if (!a.versions?.length) return a;
      const variants = explanationVersions(a);
      return { ...a, ...displayedVersion(a, mode, choices), versions: variants, dual: variants.some(v => v.studyMode !== variants[0].studyMode) };
    }) };
  };
  const [summary, setSummary] = React.useState('');
  const [undo, setUndo] = React.useState(undefined);
  const [viewMode, setViewMode] = React.useState('drill');
  const viewModeRef = React.useRef('drill');
  viewModeRef.current = viewMode;
  const [overviewSelectedId, setOverviewSelectedId] = React.useState(null);
  const [generatingId, setGeneratingId] = React.useState(null);
  const [generationFailedId, setGenerationFailedId] = React.useState(null);
  const explainingRef = React.useRef(false);
  const [stream, setStream] = React.useState(null);
  const organization = props.board?.conceptOrganization || null;
  const aliasKey = JSON.stringify(organization?.assignments.filter(item => item.aliasOf).map(item => [item.name, item.aliasOf]));
  const [organizing, setOrganizing] = React.useState(false);
  const [organizerError, setOrganizerError] = React.useState('');
  const [enterError, setEnterError] = React.useState('');
  const organizerRunningRef = React.useRef(false);
  const enteringOverviewRef = React.useRef(false);
  const streamStateRef = React.useRef({ name: '', text: '', active: false });
  const streamRafRef = React.useRef(0);
  const streamClearRef = React.useRef(0);

  function sameConceptName(a, b) {
    return Boolean(a && b && conceptKey(a) === conceptKey(b));
  }

  function flushStream() {
    streamRafRef.current = 0;
    const current = streamStateRef.current;
    setStream(current.name === '' ? null : { name: current.name, text: current.text });
  }

  function pushStream(name, text) {
    const current = streamStateRef.current;
    current.name = name;
    current.text = typeof text === 'string' ? text : String(text === undefined || text === null ? '' : text);
    current.active = true;
    if (streamClearRef.current) {
      clearTimeout(streamClearRef.current);
      streamClearRef.current = 0;
    }
    if (!streamRafRef.current) streamRafRef.current = requestAnimationFrame(flushStream);
  }

  function finishStream(name) {
    const current = streamStateRef.current;
    if (current.name !== name) return;
    current.active = false;
    if (streamRafRef.current) {
      cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = 0;
    }
    setStream({ name: current.name, text: current.text });
    if (streamClearRef.current) clearTimeout(streamClearRef.current);
    streamClearRef.current = setTimeout(() => {
      streamClearRef.current = 0;
      if (streamStateRef.current.name !== name || streamStateRef.current.active) return;
      streamStateRef.current = { name: '', text: '', active: false };
      setStream(null);
    }, 500);
  }

  async function runStreamingExplanation(name, parentAnswerId) {
    const runner = typeof ctxRef.current.runExplanation === 'function' ? ctxRef.current.runExplanation : null;
    if (!runner) return null;
    const current = streamStateRef.current;
    if (streamClearRef.current) {
      clearTimeout(streamClearRef.current);
      streamClearRef.current = 0;
    }
    current.name = name;
    current.text = '';
    current.active = true;
    setStream({ name, text: '' });
    try {
      return await runner(name, parentAnswerId, (delta, fullText) => {
        const previous = streamStateRef.current.name === name ? streamStateRef.current.text : '';
        const next = typeof fullText === 'string' ? fullText : previous + String(delta === undefined || delta === null ? '' : delta);
        pushStream(name, next);
      });
    } finally {
      finishStream(name);
    }
  }

  React.useEffect(() => () => {
    if (streamRafRef.current) cancelAnimationFrame(streamRafRef.current);
    if (streamClearRef.current) clearTimeout(streamClearRef.current);
  }, []);

  React.useEffect(() => {
    const stage = stageRef.current;
    const svg = svgRef.current;
    const world = worldRef.current;
    if (!stage || !svg || !world) return undefined;
    setAlert('');
    const initialSeed = ctxRef.current.seed && handledSeedRef.current !== ctxRef.current.seed.nonce
      ? ctxRef.current.seed
      : null;
    const engine = createConceptMapEngine({
      stage,
      svg,
      world,
      seed: initialSeed,
      getRootName: () => (typeof ctxRef.current.getRootName === 'function' ? ctxRef.current.getRootName() : ctxRef.current.rootName || ''),
      getRootAnswerId: () => (typeof ctxRef.current.getRootAnswerId === 'function' ? ctxRef.current.getRootAnswerId() : ctxRef.current.rootAnswerId || null),
      getBoard: () => projection.current(),
      getFontSize: () => normalizeConceptFontSize(ctxRef.current.conceptFontSize),
      getRootKind: () => (ctxRef.current.rootKind === 'question' ? 'question' : 'concept'),
      runExplanation: (name, parentAnswerId) => runStreamingExplanation(name, parentAnswerId),
      isExternalBusy: () => (typeof ctxRef.current.isBusy === 'function' ? ctxRef.current.isBusy() : false),
      T: (key) => (typeof ctxRef.current.T === 'function' ? ctxRef.current.T(key) : key),
      onHeader: (next) => setHeader(next),
      onError: (message) => setAlert(String(message || '')),
      onSeedConsumed: () => {
        const current = ctxRef.current.seed;
        if (current && current.nonce !== undefined) handledSeedRef.current = current.nonce;
        if (typeof ctxRef.current.onSeedConsumed === 'function') ctxRef.current.onSeedConsumed();
      },
    });
    engineRef.current = engine;
    engine.mount();
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // A different board gets a different key from panel.js. These root deps
    // also cover host-state hydration finishing after the map was opened.
  }, [props.boardId, props.rootAnswerId, props.rootKind, Boolean(props.rootName), aliasKey]);

  // Updating a summary must not reset the branch currently being read.
  React.useEffect(() => {
    engineRef.current?.renameRoot(props.rootName);
  }, [props.rootName]);

  React.useEffect(() => {
    const engine = engineRef.current;
    if (engine && typeof engine.setFontSize === 'function') engine.setFontSize(conceptFontSize);
  }, [conceptFontSize]);

  const seedNonce = props.seed && props.seed.nonce !== undefined ? props.seed.nonce : null;
  React.useEffect(() => {
    if (seedNonce === null) return;
    if (handledSeedRef.current === seedNonce) return;
    if (!engineRef.current) return;
    engineRef.current.setSeed(props.seed);
  }, [seedNonce]);

  React.useEffect(() => {
    function onKeyDown(event) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      goBack();
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const crumbKey = Array.isArray(header.crumbs) ? header.crumbs.join('\u0001') : '';
  React.useEffect(() => {
    const nav = crumbsRef.current;
    if (!nav) return undefined;
    const frame = requestAnimationFrame(() => {
      nav.scrollLeft = nav.scrollWidth;
    });
    return () => cancelAnimationFrame(frame);
  }, [header.level, crumbKey, viewMode]);

  const board = props.board || (typeof props.getBoard === 'function' ? props.getBoard() : null);
  const boardVersion = board && Array.isArray(board.entries)
    ? String(board.updatedAt) + ':' + String(board.entries.length) + ':' + String(board.entries.length > 0 ? board.entries[board.entries.length - 1].time : '')
    : '';
  const baselineTree = React.useMemo(
    () => buildConceptTree(board, props.rootName, Infinity, props.rootAnswerId, props.rootKind),
    [props.boardId, props.rootName, props.rootAnswerId, props.rootKind, boardVersion, organization?.at]
  );
  const baselineSignature = React.useMemo(() => conceptTreeSignature(baselineTree), [baselineTree]);
  // Revalidate each assignment against current sources. New concepts keep
  // their discovery parent without invalidating the rest of the layout.

  const overviewTree = React.useMemo(() => {
    if (!organization) return baselineTree;
    const applied = applyConceptOrganization(baselineTree, organization.assignments);
    return applied.accepted > 0 ? applied.tree : baselineTree;
  }, [baselineTree, organization]);
  React.useEffect(() => {
    setOrganizerError('');
  }, [baselineSignature]);

  const engineState = engineRef.current ? engineRef.current.getState() : null;
  const drillEntry = engineState && Array.isArray(engineState.path) && engineState.path[engineState.level]
    ? engineState.path[engineState.level]
    : null;
  const drillName = drillEntry && typeof drillEntry.name === 'string' && drillEntry.name !== ''
    ? drillEntry.name
    : (props.rootName || '');
  const drillAnswer = drillEntry !== null
    ? (drillEntry.answerId ? findAnswerById(board, drillEntry.answerId) : null)
    : rootAnswerOf(board);
  const drillMeaning = drillAnswer ? splitConceptBranches(drillAnswer.text).body : '';
  const drillBusy = Boolean(engineState && engineState.busy);
  const drillCanRetry = Boolean(!drillBusy && drillMeaning === '' && engineState && engineState.level > 0);

  const selectedOverviewNode = findConceptNode(overviewTree, overviewSelectedId) || overviewTree;
  const overviewGenerating = generatingId !== null;
  const overviewFailed = generationFailedId !== null && selectedOverviewNode && generationFailedId === selectedOverviewNode.id;
  const overviewMeaning = selectedOverviewNode ? selectedOverviewNode.meaning : '';
  const isOverview = viewMode === 'overview';

  function goBack() {
    if (viewModeRef.current !== 'drill') { setViewMode('drill'); return; }
    const engine = engineRef.current;
    if (!engine) return;
    const state = engine.getState();
    if (state.busy || state.animating || state.peek) return;
    if (state.level === 0) {
      if (typeof ctxRef.current.onClose === 'function') ctxRef.current.onClose();
      return;
    }
    engine.back();
  }

  function goToCrumb(level) {
    if (isOverview) return;
    const engine = engineRef.current;
    if (!engine) return;
    const state = engine.getState();
    if (state.level === level || state.busy || state.animating || state.peek) return;
    engine.jumpBack(level);
  }

  function toggleViewMode() {
    if (isOverview) {
      setViewMode('drill');
      return;
    }
    setEnterError('');
    const matched = findConceptNodeByName(overviewTree, drillName);
    setOverviewSelectedId(matched ? matched.id : (overviewTree ? overviewTree.id : null));
    setGenerationFailedId(null);
    setViewMode('overview');
  }

  async function ensureExplanation(node) {
    if (!node || node.id === 'root' || node.hasExplanation) return;
    if (explainingRef.current) return;
    explainingRef.current = true;
    setGeneratingId(node.id);
    setGenerationFailedId(null);
    try {
      const answerId = typeof ctxRef.current.runExplanation === 'function'
        ? await runStreamingExplanation(node.name, node.parentAnswerId)
        : null;
      if (!answerId) setGenerationFailedId(node.id);
    } catch (error) {
      setGenerationFailedId(node.id);
    } finally {
      explainingRef.current = false;
      setGeneratingId(null);
    }
  }

  function selectOverviewNode(id) {
    setOverviewSelectedId(id);
    setGenerationFailedId(null);
    setEnterError('');
    const node = findConceptNode(overviewTree, id);
    if (node && node.id !== 'root' && !node.hasExplanation) void ensureExplanation(node);
  }

  async function enterOverviewNode(id) {
    if (enteringOverviewRef.current) return;
    const engine = engineRef.current;
    if (!engine) return;
    const node = findConceptNode(overviewTree, id);
    if (!node) return;
    const targetId = node.kind === 'reference' && node.refId ? node.refId : node.id;
    enteringOverviewRef.current = true;
    setAlert('');
    setEnterError('');
    setGenerationFailedId(null);
    try {
      if (targetId === 'root') {
        if (engine.getState().level > 0 && typeof engine.resetToRoot === 'function') engine.resetToRoot(false);
        setViewMode('drill');
        return;
      }
      if (typeof engine.enterPath !== 'function') {
        setEnterError(T('concept.enterFailed'));
        return;
      }
      // Prefer the hierarchy the user is looking at (possibly organized), then
      // fall back to the baseline discovery chain the drill engine is built on.
      const candidates = [];
      for (const tree of [overviewTree, baselineTree]) {
        const path = findConceptPath(tree, targetId);
        const names = path && path.length > 1 ? path.slice(1).map((item) => item.name) : null;
        if (!names) continue;
        const key = names.join('\u0001');
        if (candidates.some((existing) => existing.join('\u0001') === key)) continue;
        candidates.push(names);
      }
      let entered = false;
      for (const names of candidates) {
        if (await engine.enterPath(names)) {
          entered = true;
          break;
        }
      }
      if (entered) {
        setViewMode('drill');
      } else if (!engine.destroyed) {
        setEnterError(T('concept.enterFailed'));
      }
    } finally {
      enteringOverviewRef.current = false;
    }
  }

  async function organizeCurrentTree() {
    if (organizerRunningRef.current || writing) return;
    const runner = typeof ctxRef.current.runOrganization === 'function' ? ctxRef.current.runOrganization : null;
    if (!runner) {
      setOrganizerError(T('concept.organizeUnavailable'));
      return;
    }
    if (typeof ctxRef.current.isBusy === 'function' && ctxRef.current.isBusy()) {
      setOrganizerError(T('concept.organizeBusy'));
      return;
    }
    if (!overviewTree || !Array.isArray(overviewTree.children) || overviewTree.children.length === 0) return;
    const prompt = buildConceptOrganizerPrompt(overviewTree);
    if (prompt === '') return;
    organizerRunningRef.current = true;
    setOrganizing(true);
    setOrganizerError('');
    try {
      const raw = await runner(prompt);
      const parsed = parseConceptOrganization(raw);
      if (parsed.error !== '') {
        setOrganizerError(T('concept.organizeInvalid'));
        return;
      }
      const applied = applyConceptOrganization(baselineTree, parsed.concepts);
      if (applied.accepted === 0 || applied.accepted !== applied.expected || applied.ignored > 0 || applied.missing > 0) {
        setOrganizerError(T('concept.organizeInvalid'));
        return;
      }
      const nodes = canonicalNodes(applied.tree);
      const actual = new Map(nodes.map(node => [node.id, node.name]));
      const suggested = new Map(parsed.concepts.map(item => [conceptKey(item.name), item]));
      const assignments = nodes.slice(1).map(node => {
        const item = suggested.get(conceptKey(node.name));
        const alias = nodes.find(other => other.id !== 'root' && other.name === item.aliasOf);
        return { ...item, name: node.name, parent: actual.get(node.parentId), aliasOf: alias?.name || '' };
      });
      applyLayout(assignments);
      setSummary(T('concept.organizeDone').replace('{total}', assignments.length)
        .replace('{changed}', applied.changed).replace('{merged}', assignments.filter(item => item.aliasOf).length));
    } catch (error) {
      setOrganizerError(T('concept.organizeFailed'));
    } finally {
      organizerRunningRef.current = false;
      setOrganizing(false);
    }
  }

  function saveLayout(next) {
    props.saveOrganization?.(next);
    setOverviewSelectedId('root');
    setGenerationFailedId(null);
  }

  function applyLayout(assignments) {
    const retained = organization?.assignments.filter(old => old.aliasOf && !assignments.some(item => item.name === old.name))
      .map(old => ({ ...old, aliasOf: assignments.find(item => item.name === old.aliasOf)?.aliasOf || old.aliasOf })) || [];
    const next = { version: 1, signature: baselineSignature, assignments: [...assignments, ...retained], at: Date.now() };
    setUndo(organization);
    saveLayout(next);
  }

  function retryDrillExplanation() {
    const engine = engineRef.current;
    if (engine && typeof engine.retryCurrentExplanation === 'function') void engine.retryCurrentExplanation();
  }

  function onDragHandle(event) {
    if (event.button !== 0) return;
    startHelperDrag(event);
  }

  function onHeaderPointerDown(event) {
    if (event.button !== 0) return;
    const target = event.target;
    if (target && typeof target.closest === 'function' && target.closest('button, a, input, select, textarea')) return;
    startHelperDrag(event);
  }

  const crumbs = Array.isArray(header.crumbs) ? header.crumbs : [];
  const overviewCount = overviewTree ? Math.max(0, countTreeNodes(overviewTree) - 1) : 0;
  const rootConceptFontSize = Math.round(conceptFontSize * 1.32);
  const meaningFontSize = Math.max(14, Math.round(conceptFontSize * 0.9));
  const overviewFontSize = conceptFontSize;
  const meaningBusy = isOverview ? overviewGenerating : drillBusy;
  const meaningFailed = isOverview ? overviewFailed : false;
  const currentAnswer = isOverview ? findAnswerById(board, selectedOverviewNode?.answerId) : drillAnswer;
  const current = currentAnswer && displayedVersion(currentAnswer, mode, choices);
  const versions = explanationVersions(currentAnswer).filter(v => v.studyMode === mode);
  const position = versions.findIndex(v => v.index === current?.index);
  const meaning = current ? splitConceptBranches(current.text).body : (isOverview ? overviewMeaning : drillMeaning);
  React.useLayoutEffect(() => {
    if (!isOverview && !header.busy) engineRef.current?.refreshVersion();
  }, [isOverview, header.level, header.busy, mode, choices, current?.index]);
  const meaningName = isOverview ? (selectedOverviewNode ? selectedOverviewNode.name : '') : drillName;
  const questionRootMeaning = props.rootKind === 'question'
    && (isOverview
      ? Boolean(selectedOverviewNode && selectedOverviewNode.id === 'root')
      : sameConceptName(drillName, props.rootName));
  const overviewSourceNames = isOverview && selectedOverviewNode && Array.isArray(selectedOverviewNode.incoming)
    ? Array.from(new Set(selectedOverviewNode.incoming.map((item) => item.fromName).filter((name) => typeof name === 'string' && name !== '')))
    : [];
  const streamText = stream && sameConceptName(stream.name, meaningName) ? stream.text : '';
  const pendingVersion = writing && writing.id === currentAnswer?.id;
  const displayedMeaning = pendingVersion && writing.text ? writing.text : (meaning || streamText);
  const meaningStreaming = meaning === '' && streamText !== '';
  const canGenerate = isOverview
    ? Boolean(selectedOverviewNode && selectedOverviewNode.id !== 'root' && !selectedOverviewNode.hasExplanation)
    : false;
  const showGenerate = isOverview ? (canGenerate || meaningFailed) : drillCanRetry;

  const aliases = organization?.assignments.filter(item => item.aliasOf === meaningName).map(item => item.name) || [];
  const why = isOverview ? selectedOverviewNode?.incoming?.find(source => source.kind === 'primary')?.why : drillEntry?.why;
  function chooseVersion(index) {
    setChoices(old => ({ ...old, [currentAnswer.id + ':' + mode]: index }));
    setVersionError(null);
  }

  async function regenerate() {
    if (writing || !current || !props.generateVersion || header.busy || organizing) return;
    const id = currentAnswer.id;
    setVersionError(null);
    setWriting({ id, text: '' });
    let text = '';
    try {
      const savedIndex = await props.generateVersion(id, meaningName, mode, current, delta => {
        text += delta;
        setWriting({ id, text: splitConceptBranches(text).body });
      });
      if (!savedIndex) throw new Error(T('study.failed'));
      chooseVersion(savedIndex);
    } catch (error) {
      setVersionError({ id, message: error.message || T('study.failed') });
    } finally {
      setWriting(null);
    }
  }

  const controls = current && props.generateVersion && h('div', { className: 'cg-versions' },
    h('span', null, T('study.' + current.studyMode)),
    versions.length > 1 && h(React.Fragment, null,
      h('button', { type: 'button', disabled: !!writing || !position, 'aria-label': T('study.prev'), onClick: () => chooseVersion(versions[position - 1].index) }, '‹'),
      h('span', null, (position + 1) + ' / ' + versions.length),
      h('button', { type: 'button', disabled: !!writing || position === versions.length - 1, 'aria-label': T('study.next'), onClick: () => chooseVersion(versions[position + 1].index) }, '›')),
    h('button', { type: 'button', className: 'cg-generate', disabled: !!writing || header.busy || organizing, onClick: regenerate },
      pendingVersion ? T('concept.generating') : position < 0 ? T('study.generate.' + mode) : '↻ ' + T('study.regenerate')));
  const meaningPane = h('aside', { key: meaningName, className: 'dsh-cgraph-meaning', 'aria-label': T('concept.meaning') },
    h('div', { className: 'dsh-cgraph-meaning-head' },
      h('span', { className: 'dsh-cgraph-meaning-dot', 'aria-hidden': 'true' }),
      h('span', null, T(questionRootMeaning ? 'concept.currentQuestion' : 'concept.selected'))),
    h('div', { className: 'dsh-cgraph-meaning-title' }, meaningName || T('panel.conceptMap')),
    controls,
    versionError?.id && versionError.id === currentAnswer?.id && h('small', { role: 'alert' }, versionError.message),
    why && h('div', { className: 'cg-context' }, T('study.context') + ' · ' + why),
    aliases.length > 0 && h('small', null, T('study.alias') + ' · ' + aliases.join(' / ')),
    overviewSourceNames.length > 1
      ? h('div', { className: 'dsh-cgraph-meaning-sources' },
        h('span', null, T('concept.sources') + '：'),
        overviewSourceNames.map((name) => h('span', { key: 'source-' + name, className: 'dsh-cgraph-meaning-source-chip', title: name }, name)))
      : null,
    displayedMeaning !== ''
      ? h('div', { className: meaningStreaming ? 'dsh-cgraph-meaning-body is-streaming' : 'dsh-cgraph-meaning-body' },
        meaningStreaming
          ? h('div', { className: 'dsh-cgraph-meaning-streaming', role: 'status' },
            h('span', { className: 'dsh-cgraph-meaning-spin', 'aria-hidden': 'true' }),
            T('concept.generating'))
          : null,
        h(Markdown, { text: displayedMeaning, t: T }),
        current && !pendingVersion && props.onReply && h('div', { className: 'cg-versions cg-tools' },
          h(CopyButton, { text: stripHighlightMarkers(meaning), t: T, className: 'ghost' }),
          h('button', { type: 'button', onClick: () => props.onReply(currentAnswer.id, stripHighlightMarkers(meaning)) }, T('select.label'))))
      : meaningBusy
        ? h('div', { className: 'dsh-cgraph-meaning-empty', role: 'status' },
          h('span', { className: 'dsh-cgraph-meaning-spin', 'aria-hidden': 'true' }),
          T('concept.generating'))
        : h('div', { className: 'dsh-cgraph-meaning-empty' },
          h('div', { className: 'dsh-cgraph-meaning-empty-title' }, meaningFailed ? T('concept.generateFailed') : T('concept.noMeaning')),
          !meaningFailed && showGenerate ? h('div', { className: 'dsh-cgraph-meaning-empty-hint' }, T('concept.autoExplainHint')) : null,
          showGenerate
            ? h('button', {
              type: 'button',
              className: 'dsh-cgraph-meaning-btn',
              disabled: meaningBusy,
              onClick: isOverview ? () => ensureExplanation(selectedOverviewNode) : retryDrillExplanation,
            }, T('concept.generate'))
            : null));

  const drillPane = h('div', {
    className: 'dsh-cgraph-drill',
    style: isOverview ? { visibility: 'hidden', pointerEvents: 'none' } : undefined,
  },
    h('div', { className: 'dsh-cgraph-stage', ref: stageRef },
      h('svg', { className: 'dsh-cgraph-links', ref: svgRef, 'aria-hidden': 'true' }),
      h('div', { className: 'dsh-cgraph-world', ref: worldRef }),
      h('div', { className: 'dsh-cgraph-hint' }, T('panel.conceptHint')),
      alert !== ''
        ? h('div', { className: 'dsh-cgraph-alert', role: 'alert' },
          h('span', { className: 'dsh-cgraph-alert-text' }, alert),
          h('button', {
            type: 'button',
            className: 'dsh-cgraph-alert-close',
            title: T('panel.close'),
            'aria-label': T('panel.close'),
            onClick: () => setAlert(''),
          }, '×'))
        : null));

  const overviewPane = isOverview
    ? h(ConceptOverview, {
      key: 'overview-' + (organization ? organization.at : 'baseline'),
      tree: overviewTree,
      assignments: organization?.assignments,
      T,
      fontSize: conceptFontSize,
      selectedId: selectedOverviewNode ? selectedOverviewNode.id : null,
      onSelect: selectOverviewNode,
      onEnter: enterOverviewNode,
      onOrganize: organizeCurrentTree,
      organizing,
      organizeDisabled: organizing || !!writing
        || typeof ctxRef.current.runOrganization !== 'function'
        || (typeof ctxRef.current.isBusy === 'function' && ctxRef.current.isBusy())
        || !baselineTree
        || !Array.isArray(baselineTree.children)
        || baselineTree.children.length === 0
        || header.busy === true,
      organizeError: organizerError,
      enterError,
    })
    : null;

  return h('aside', {
    className: props.closing ? 'dsh-drill-cmap dsh-cgraph is-closing' : 'dsh-drill-cmap dsh-cgraph',
    style: {
      '--cg-node-font': conceptFontSize + 'px',
      '--cg-root-font': rootConceptFontSize + 'px',
      '--cg-meaning-font': meaningFontSize + 'px',
      '--cg-overview-font': overviewFontSize + 'px',
    },
    'data-drill': 'concept-side',
    'data-study': mode,
    'data-view': viewMode,
    'aria-label': T('panel.conceptMap'),
  },
    h('div', { className: 'dsh-cgraph-drag-strip', 'aria-hidden': 'true', onPointerDown: onDragHandle }),
    h('div', { className: 'dsh-cgraph-head', onPointerDown: onHeaderPointerDown },
      h('button', {
        type: 'button',
        className: 'dsh-cgraph-back',
        disabled: header.busy === true,
        title: (!isOverview && !header.level) ? T('concept.openBoard') : T('panel.conceptBack'),
        onClick: goBack,
      },
        h('span', { className: 'dsh-cgraph-back-arrow', 'aria-hidden': 'true' }, '←'),
        h('span', { className: 'dsh-cgraph-back-label' }, T((!isOverview && !header.level) ? 'concept.openBoard' : 'panel.conceptBack'))),
      h('span', {
        className: 'dsh-cgraph-grip',
        title: T('panel.dragWindow'),
        'aria-hidden': 'true',
      }, '⋮⋮'),
      h('nav', { className: 'dsh-cgraph-crumbs', 'aria-label': T('panel.conceptMap'), ref: crumbsRef },
        isOverview
          ? [
            h('span', { key: 'overview-title', className: 'dsh-cgraph-crumb is-current', title: T('concept.overviewTitle') }, T('concept.overviewTitle')),
            h('span', { key: 'overview-sep', className: 'dsh-cgraph-crumb-sep', 'aria-hidden': 'true' }, '›'),
            h('span', { key: 'overview-count', className: 'dsh-cgraph-crumb', title: T('concept.overviewSub') }, String(overviewCount) + ' ' + T('concept.overviewSub')),
          ]
          : (crumbs.length === 0
            ? h('span', { className: 'dsh-cgraph-crumb is-current' }, T('panel.conceptMap'))
            : crumbs.map((name, index) => [
              index > 0 ? h('span', { key: 'sep-' + index, className: 'dsh-cgraph-crumb-sep', 'aria-hidden': 'true' }, '›') : null,
              index === crumbs.length - 1
                ? h('span', {
                  key: 'crumb-' + index,
                  className: 'dsh-cgraph-crumb is-current',
                  title: name,
                  'aria-current': 'location',
                }, name)
                : h('button', {
                  key: 'crumb-' + index,
                  type: 'button',
                  className: 'dsh-cgraph-crumb-btn',
                  title: name + ' — ' + T('panel.conceptCrumbJump'),
                  disabled: header.busy === true,
                  'data-crumb-level': String(index),
                  onClick: () => goToCrumb(index),
                }, name),
            ]))),
      h('button', {
        type: 'button', disabled: organizing || header.busy,
        className: isOverview ? 'dsh-cgraph-viewbtn on' : 'dsh-cgraph-viewbtn',
        title: isOverview ? T('concept.drill') : T('concept.overview'),
        'aria-pressed': isOverview ? 'true' : 'false',
        onClick: toggleViewMode,
      }, isOverview ? T('concept.drill') : T('concept.overview')),
      h('button', {
        type: 'button',
        className: 'dsh-cgraph-close',
        title: T('concept.openBoard'),
        'aria-label': T('concept.openBoard'),
        onClick: () => {
          if (typeof props.onClose === 'function') props.onClose();
        },
      }, '×')),
    h('div', { className: 'cg-modes', role: 'group', 'aria-label': T('study.modes') },
      studyModes.map(value => h('button', {
        key: value, type: 'button', 'aria-pressed': mode === value,
        disabled: header.busy || organizing || !!writing,
        onClick: () => {
          setVersionError(null);
          saveStudyMode(props.boardId, value);
          setMode(value);
        },
      }, T('study.' + value))),
      isOverview && summary && h('small', { role: 'status' }, summary),
      isOverview && undo !== undefined && h('button', {
        type: 'button', disabled: organizing, onClick: () => { saveLayout(undo); setUndo(undefined); setSummary(''); },
      }, T('study.undo'))),
    h('div', { className: 'dsh-cgraph-body', style: { position: 'relative' } },
      meaningPane,
      h('div', { className: 'dsh-cgraph-main' },
        drillPane,
        overviewPane)));
}
