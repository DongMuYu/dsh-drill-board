/**
 * Global concept tree view. The tree data comes from buildConceptTree() and
 * the deterministic tidy layout from layoutConceptTree(); the view adds
 * pan/zoom/fit and selection on top of it.
 */
import { React, h } from './shared.js';
import { layoutConceptTree } from './concept-global-tree.js';
import { normalizeConceptFontSize } from './concept-generation.js';

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function nodePath(from, to) {
  const sx = from.x + from.width;
  const sy = from.y + from.height / 2;
  const ex = to.x;
  const ey = to.y + to.height / 2;
  const bend = Math.max(22, Math.min(78, (ex - sx) * 0.44));
  return 'M ' + sx.toFixed(1) + ' ' + sy.toFixed(1)
    + ' C ' + (sx + bend).toFixed(1) + ' ' + sy.toFixed(1)
    + ' ' + (ex - bend).toFixed(1) + ' ' + ey.toFixed(1)
    + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1);
}

export function ConceptOverview(props) {
  const T = typeof props.T === 'function' ? props.T : (key) => key;
  const tree = props.tree || null;
  const fontSize = normalizeConceptFontSize(props.fontSize);
  const [showReferences, setShowReferences] = React.useState(false);
  const layout = React.useMemo(() => layoutConceptTree(tree, {
    nodeWidth: Math.round(196 + (fontSize - 14) * 4),
    nodeHeight: Math.max(56, Math.round(fontSize * 2.7 + 18)),
    columnGap: 68,
    rowGap: 18,
    padding: 28,
    includeReferences: showReferences,
  }), [tree, fontSize, showReferences]);
  const topics = React.useMemo(() => {
    const byName = new Map((props.assignments || []).map(item => [item.name, item.group]));
    const result = new Map();
    for (const node of layout.nodes) {
      const topic = byName.get(node.name);
      if (!topic || node.kind === 'reference' || node.id === 'root') continue;
      if (!result.has(topic)) result.set(topic, []);
      result.get(topic).push(node);
    }
    return result;
  }, [layout, props.assignments]);
  const hostRef = React.useRef(null);
  const panRef = React.useRef(null);
  const adjustedRef = React.useRef(false);
  const [transform, setTransform] = React.useState({ k: 1, x: 0, y: 0 });
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const [hoverId, setHoverId] = React.useState(null);

  const fit = React.useCallback(() => {
    const host = hostRef.current;
    if (!host || layout.width <= 0 || layout.height <= 0) return;
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (width <= 0 || height <= 0) return;
    const k = clamp(Math.min((width - 32) / layout.width, (height - 32) / layout.height), 0.2, 1);
    setTransform({ k, x: (width - layout.width * k) / 2, y: (height - layout.height * k) / 2 });
    adjustedRef.current = false;
  }, [layout.width, layout.height]);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const report = () => setSize({ width: host.clientWidth, height: host.clientHeight });
    report();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', report);
      return () => window.removeEventListener('resize', report);
    }
    const observer = new ResizeObserver(report);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    if (!adjustedRef.current) fit();
  }, [size.width, size.height, layout.width, layout.height, fit]);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    function onWheel(event) {
      if (event.ctrlKey) return;
      event.preventDefault();
      const rect = host.getBoundingClientRect();
      setTransform((current) => {
        const factor = Math.exp(-event.deltaY * 0.00135);
        const nextK = clamp(current.k * factor, 0.2, 2.8);
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const wx = (px - current.x) / current.k;
        const wy = (py - current.y) / current.k;
        adjustedRef.current = true;
        return { k: nextK, x: px - wx * nextK, y: py - wy * nextK };
      });
    }
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, []);

  function zoomBy(factor) {
    adjustedRef.current = true;
    setTransform((current) => {
      const host = hostRef.current;
      const cx = host ? host.clientWidth / 2 : size.width / 2;
      const cy = host ? host.clientHeight / 2 : size.height / 2;
      const nextK = clamp(current.k * factor, 0.2, 2.8);
      const wx = (cx - current.x) / current.k;
      const wy = (cy - current.y) / current.k;
      return { k: nextK, x: cx - wx * nextK, y: cy - wy * nextK };
    });
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    const target = event.target;
    if (target && typeof target.closest === 'function'
      && target.closest('.dsh-cgraph-overview-node, .dsh-cgraph-overview-tools, button, a, input, select, textarea')) return;
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: transform.x,
      y: transform.y,
    };
    try { hostRef.current.setPointerCapture(event.pointerId); } catch (error) { /* optional */ }
    event.preventDefault();
  }

  function onPointerMove(event) {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    adjustedRef.current = true;
    setTransform((current) => ({
      ...current,
      x: pan.x + event.clientX - pan.startX,
      y: pan.y + event.clientY - pan.startY,
    }));
  }

  function onPointerUp(event) {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panRef.current = null;
    try { hostRef.current.releasePointerCapture(event.pointerId); } catch (error) { /* optional */ }
  }

  const nodesById = new Map(layout.nodes.map((node) => [node.id, node]));
  const activeId = hoverId !== null && hoverId !== undefined
    ? hoverId
    : (props.selectedId !== null && props.selectedId !== undefined && props.selectedId !== 'root' ? props.selectedId : null);
  const edges = layout.edges.map((edge, index) => {
    const from = nodesById.get(edge.from);
    const to = nodesById.get(edge.to);
    if (!from || !to) return null;
    const reference = edge.kind === 'reference';
    const loop = reference && edge.loop === true;
    const active = activeId !== null && activeId !== undefined
      ? (edge.from === activeId || edge.to === activeId)
      : false;
    return h('path', {
      key: 'edge-' + index + '-' + edge.to,
      'data-edge-from': edge.from,
      'data-edge-to': edge.to,
      'data-edge-kind': reference ? 'reference' : 'primary',
      'data-edge-loop': loop ? 'true' : 'false',
      d: nodePath(from, to),
      className: 'dsh-cgraph-overview-link'
        + (reference ? ' is-reference' : '')
        + (loop ? ' is-loop' : '')
        + (activeId !== null && activeId !== undefined ? (active ? ' is-connected' : ' is-dimmed') : ''),
      markerEnd: reference
        ? (loop ? 'url(#dshCgraphLoopArrow)' : 'url(#dshCgraphReferenceArrow)')
        : 'url(#dshCgraphPrimaryArrow)',
    });
  });

  function focusNode(id) {
    const node = nodesById.get(id);
    const host = hostRef.current;
    if (!node || !host) return;
    const k = transform.k;
    adjustedRef.current = true;
    setTransform({
      k,
      x: host.clientWidth / 2 - (node.x + node.width / 2) * k,
      y: host.clientHeight / 2 - (node.y + node.height / 2) * k,
    });
  }

  function arrowMarker(id, className) {
    return h('marker', {
      id,
      markerWidth: '6', markerHeight: '6', refX: '5.5', refY: '3',
      orient: 'auto', markerUnits: 'strokeWidth',
    }, h('path', { d: 'M0,0.5 L5.5,3 L0,5.5 Z', className }));
  }

  const statusError = props.organizeError || props.enterError || '';
  const statusNotice = statusError || props.organizeNotice || '';

  return h('div', {
    ref: hostRef,
    className: 'dsh-cgraph-overview',
    style: { '--cg-overview-font': fontSize + 'px' },
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
  },
    layout.nodes.length === 0
      ? h('div', { className: 'dsh-cgraph-overview-empty', role: 'status' }, T('concept.overviewEmpty'))
      : h('div', {
        className: 'dsh-cgraph-overview-world',
        style: {
          width: layout.width + 'px',
          height: layout.height + 'px',
          transform: 'translate(' + transform.x + 'px,' + transform.y + 'px) scale(' + transform.k + ')',
        },
      },
        h('svg', {
          className: 'dsh-cgraph-overview-links',
          width: layout.width,
          height: layout.height,
          viewBox: '0 0 ' + layout.width + ' ' + layout.height,
          'aria-hidden': 'true',
        },
          h('defs', null,
            arrowMarker('dshCgraphPrimaryArrow', 'dsh-cgraph-primary-arrow'),
            arrowMarker('dshCgraphReferenceArrow', 'dsh-cgraph-reference-arrow'),
            arrowMarker('dshCgraphLoopArrow', 'dsh-cgraph-loop-arrow')),
          edges),
        layout.nodes.map((node) => h('button', {
          key: node.id,
          type: 'button',
          'data-node-id': node.id,
          'data-node-kind': node.kind || 'concept',
          'data-ref-id': node.refId || undefined,
          className: 'dsh-cgraph-overview-node'
            + (node.id === props.selectedId ? ' is-selected' : '')
            + (node.id === 'root' ? ' is-root' : '')
            + (node.kind === 'question' ? ' is-question-root' : '')
            + (node.kind === 'reference' ? ' is-reference' : '')
            + (node.kind === 'reference' && node.loop ? ' is-loop' : '')
            + (node.referenceCount > 0 ? ' has-references' : '')
            + (node.hasExplanation ? ' has-explanation' : ''),
          style: {
            left: node.x + 'px',
            top: node.y + 'px',
            width: node.width + 'px',
            height: node.height + 'px',
          },
          title: node.kind === 'reference'
            ? T('concept.jumpTo').split('{name}').join(node.name)
            : (node.incoming && node.incoming.length > 1
              ? node.name + '\n' + T('concept.sources') + ': ' + Array.from(new Set(node.incoming.map((item) => item.fromName))).join('、')
              : node.name),
          'aria-label': node.kind === 'reference'
            ? T(node.loop ? 'concept.loopBadge' : 'concept.referenceBadge') + '：' + node.name
            : undefined,
          'aria-pressed': node.id === props.selectedId ? 'true' : 'false',
          onPointerEnter: () => setHoverId(node.id),
          onPointerLeave: () => setHoverId((current) => (current === node.id ? null : current)),
          onClick: () => {
            if (node.kind === 'reference' && node.refId) {
              props.onSelect(node.refId);
              focusNode(node.refId);
              return;
            }
            props.onSelect(node.id);
          },
          onDoubleClick: (event) => {
            if (typeof props.onEnter !== 'function') return;
            event.preventDefault();
            event.stopPropagation();
            props.onEnter(node.kind === 'reference' && node.refId ? node.refId : node.id);
          },
        },
          node.kind === 'reference'
            ? h('span', { className: 'dsh-cgraph-overview-refmark', 'aria-hidden': 'true' }, node.loop ? '↺' : '↩')
            : h('span', { className: 'dsh-cgraph-overview-dot', 'aria-hidden': 'true' }),
          h('span', { className: 'dsh-cgraph-overview-label' }, node.name),
          node.kind !== 'reference' && node.referenceCount > 0
            ? h('span', { className: 'dsh-cgraph-overview-refcount' }, T('concept.referencedBadge') + '×' + node.referenceCount)
            : null))),
    topics.size > 0 && h('select', {
      className: 'cg-directory', value: '', 'aria-label': T('study.directory'),
      onChange: event => { props.onSelect(event.target.value); focusNode(event.target.value); },
    }, h('option', { value: '', disabled: true }, T('study.directory')),
    [...topics].map(([topic, nodes]) => h('optgroup', { key: topic, label: topic },
      nodes.map(node => h('option', { key: node.id, value: node.id }, node.name))))),
    h('div', { className: 'dsh-cgraph-overview-hint', 'aria-hidden': 'true' }, T('concept.overviewHint')),
    statusNotice !== ''
      ? h('div', {
        className: 'dsh-cgraph-organize-status' + (statusError !== '' ? ' is-error' : ''),
        role: statusError !== '' ? 'alert' : 'status',
      }, statusNotice)
      : null,
    h('div', { className: 'dsh-cgraph-overview-tools', role: 'group', 'aria-label': T('concept.overviewTitle') },
      h('button', { type: 'button', title: T('concept.zoomIn'), 'aria-label': T('concept.zoomIn'), onClick: () => zoomBy(1.2) }, '+'),
      h('button', { type: 'button', title: T('concept.zoomOut'), 'aria-label': T('concept.zoomOut'), onClick: () => zoomBy(1 / 1.2) }, '−'),
      h('button', { type: 'button', className: 'wide', title: T('concept.fit'), 'aria-label': T('concept.fit'), onClick: fit }, T('concept.fit')),
      h('button', {
        type: 'button',
        className: 'wide organize',
        title: T('concept.organizeHint'),
        'aria-label': T('concept.organizeHint'),
        disabled: props.organizeDisabled === true,
        onClick: props.onOrganize,
      }, T(props.organizing ? 'concept.organizing' : 'concept.organize')),
      h('button', {
        type: 'button',
        className: showReferences ? 'wide on' : 'wide',
        title: T(showReferences ? 'concept.showPrimaryOnly' : 'concept.showReferences'),
        'aria-label': T(showReferences ? 'concept.showPrimaryOnly' : 'concept.showReferences'),
        'aria-pressed': showReferences ? 'true' : 'false',
        onClick: () => {
          adjustedRef.current = false;
          setShowReferences((current) => !current);
        },
      }, T(showReferences ? 'concept.showPrimaryOnly' : 'concept.showReferences'))));
}
