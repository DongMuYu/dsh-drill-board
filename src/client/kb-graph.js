/** SVG relationship view for the knowledge-graph page. */
import { React, h } from './shared.js';
import { IconClose } from './icons.js';
import {
  KB_RELATION_TYPES,
  buildKbGraphView,
  layoutKbGraph,
} from './kb-graph-layout.js';

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function truncateLabel(value, width) {
  const text = String(value === undefined || value === null ? '' : value);
  const capacity = Math.max(3, Math.floor((width - 24) / 10.5));
  const chars = Array.from(text);
  return chars.length > capacity ? chars.slice(0, Math.max(1, capacity - 1)).join('') + '…' : text;
}

function groupTitles(concept, groupById) {
  const ids = Array.isArray(concept && concept.groupIds) ? concept.groupIds : [];
  return ids.map((id) => groupById.get(id)).filter(Boolean);
}

function KbConceptDetail(props) {
  const { T, concept, graph, edges, groups, onClose, onSelect, onDelete, onOpenSource } = props;
  if (!concept) return null;
  const groupById = new Map((Array.isArray(groups) ? groups : []).map((group) => [group.id, group]));
  const groupNames = groupTitles(concept, groupById);
  const conceptById = new Map((Array.isArray(graph.concepts) ? graph.concepts : []).map((item) => [item.id, item]));
  const relations = (Array.isArray(edges) ? edges : [])
    .filter((edge) => edge && (edge.from === concept.id || edge.to === concept.id))
    .map((edge) => {
      const outgoing = edge.from === concept.id;
      const other = conceptById.get(outgoing ? edge.to : edge.from);
      return other ? { edge, other, outgoing } : null;
    })
    .filter(Boolean)
    .slice(0, 14);
  const sources = Array.isArray(concept.sourceRefs) ? concept.sourceRefs.slice(0, 5) : [];
  return h('aside', { className: 'dsh-kb-graph-detail', 'aria-label': T('kb.graph.detail') },
    h('div', { className: 'dsh-kb-graph-detail-head' },
      h('span', { className: 'dsh-kb-graph-detail-title' }, String(concept.name || '')),
      h('button', {
        type: 'button',
        className: 'dsh-drill-iconbtn',
        title: T('kb.graph.closeDetail'),
        'aria-label': T('kb.graph.closeDetail'),
        onClick: onClose,
      }, h(IconClose))),
    h('div', { className: 'dsh-kb-graph-detail-meta' },
      h('span', { className: 'dsh-kb-graph-status status-' + (concept.status || 'candidate') }, T('kb.graph.status.' + (concept.status || 'candidate'))),
      groupNames.length > 0
        ? groupNames.slice(0, 3).map((group) => h('span', { className: 'dsh-kb-graph-detail-group', key: group.id, title: group.title }, truncateLabel(group.title || group.id, 84)))
        : h('span', null, T('kb.graph.noGroup'))),
    concept.definition
      ? h('div', { className: 'dsh-kb-graph-detail-def' }, String(concept.definition))
      : h('div', { className: 'dsh-kb-graph-detail-empty' }, T('kb.graph.noDefinition')),
    Array.isArray(concept.keyPoints) && concept.keyPoints.length > 0
      ? h('ul', { className: 'dsh-kb-graph-detail-points' }, concept.keyPoints.slice(0, 5).map((point, index) => h('li', { key: 'point-' + index }, point)))
      : null,
    relations.length > 0
      ? h('div', { className: 'dsh-kb-graph-detail-section' },
        h('div', { className: 'dsh-kb-graph-detail-section-title' }, T('kb.graph.relations')),
        h('div', { className: 'dsh-kb-graph-detail-relations' }, relations.map(({ edge, other, outgoing }) => h('button', {
          type: 'button',
          key: edge.id || [edge.from, edge.to, edge.type].join('|'),
          className: 'dsh-kb-graph-relation type-' + edge.type,
          onClick: () => onSelect(other.id),
          title: String(other.name || '') + ' · ' + T('kb.rel.' + edge.type) + ' · ' + String(Math.round((edge.confidence || 0) * 100)) + '%',
        },
          h('span', { className: 'dsh-kb-graph-relation-arrow' }, outgoing ? '→' : '←'),
          h('span', { className: 'dsh-kb-graph-relation-type' }, T('kb.rel.' + edge.type)),
          h('span', { className: 'dsh-kb-graph-relation-name' }, String(other.name || ''))))))
      : null,
    sources.length > 0
      ? h('div', { className: 'dsh-kb-graph-detail-section' },
        h('div', { className: 'dsh-kb-graph-detail-section-title' }, T('kb.graph.sources')),
        h('div', { className: 'dsh-kb-graph-detail-sources' }, sources.map((ref, index) => h('button', {
          type: 'button',
          key: [ref.kind, ref.sessionId, ref.boardId, ref.entryId, ref.date, index].join('|'),
          className: 'dsh-kb-src',
          title: (ref.question ? String(ref.question) + ' · ' : '') + T('kb.openSource'),
          onClick: () => onOpenSource(ref),
        }, truncateLabel(String(ref.question || ref.sessionId || ref.date || T('kb.graph.source')), 28)))))
      : null,
    h('div', { className: 'dsh-kb-graph-detail-actions' },
      h('button', {
        type: 'button',
        className: 'dsh-kb-graph-delete',
        onClick: () => onDelete(concept.id),
      }, h(IconClose, { size: 13 }), h('span', null, T('kb.deleteConcept')))));
}

export function KbGraphView(props) {
  const { graph, T, search, activeGroupId, selectedId, focusToken, onSelect, onDelete, onOpenSource } = props;
  const hostRef = React.useRef(null);
  const svgRef = React.useRef(null);
  const panRef = React.useRef(null);
  const [size, setSize] = React.useState({ width: 900, height: 520 });
  const [transform, setTransform] = React.useState({ k: 1, x: 0, y: 0 });

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    function measure() {
      const rect = host.getBoundingClientRect();
      const width = Math.max(320, Math.round(rect.width));
      const height = Math.max(300, Math.round(rect.height));
      setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
    }
    measure();
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure);
      observer.observe(host);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const view = React.useMemo(
    () => buildKbGraphView(graph, { query: search, activeGroupId }),
    [graph, search, activeGroupId],
  );
  const layout = React.useMemo(
    () => layoutKbGraph(view, size.width, size.height),
    [view, size.width, size.height],
  );
  const selected = selectedId
    ? (Array.isArray(graph && graph.concepts) ? graph.concepts : []).find((concept) => concept.id === selectedId) || null
    : null;

  React.useEffect(() => {
    setTransform({ k: 1, x: 0, y: 0 });
  }, [activeGroupId, size.width, size.height]);

  React.useEffect(() => {
    if (!focusToken || !selectedId) return;
    const node = layout.nodes.find((item) => item.id === selectedId);
    if (!node) return;
    setTransform((current) => ({
      k: current.k,
      x: size.width / 2 - node.x * current.k,
      y: size.height / 2 - node.y * current.k,
    }));
    // The token is the explicit "bring this summary concept into view" signal;
    // ordinary selection/search changes must not re-center the graph.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken]);

  React.useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    function onWheel(event) {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      setTransform((current) => {
        const factor = Math.exp(-event.deltaY * 0.00135);
        const nextK = clamp(current.k * factor, 0.4, 3.2);
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const wx = (px - current.x) / current.k;
        const wy = (py - current.y) / current.k;
        return { k: nextK, x: px - wx * nextK, y: py - wy * nextK };
      });
    }
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  function zoomBy(factor) {
    setTransform((current) => {
      const nextK = clamp(current.k * factor, 0.4, 3.2);
      const cx = size.width / 2;
      const cy = size.height / 2;
      const wx = (cx - current.x) / current.k;
      const wy = (cy - current.y) / current.k;
      return { k: nextK, x: cx - wx * nextK, y: cy - wy * nextK };
    });
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    const target = event.target;
    if (target && typeof target.closest === 'function' && target.closest('.dsh-kb-graph-node, .dsh-kb-graph-controls, .dsh-kb-graph-detail, .dsh-kb-graph-legend, .dsh-kb-graph-count')) return;
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      tx: transform.x,
      ty: transform.y,
      moved: false,
    };
    try { svgRef.current.setPointerCapture(event.pointerId); } catch (error) { /* optional */ }
    event.preventDefault();
  }

  function onPointerMove(event) {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
    setTransform((current) => ({ ...current, x: pan.tx + dx, y: pan.ty + dy }));
  }

  function onPointerUp(event) {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const moved = pan.moved;
    panRef.current = null;
    try { svgRef.current.releasePointerCapture(event.pointerId); } catch (error) { /* optional */ }
    if (!moved) onSelect(null);
  }

  const dimEdges = view.hasSearch;
  const noMatch = view.hasSearch && view.matchedIds.size === 0;
  const selectedIdValue = selected ? selected.id : '';
  const nodeLabel = (node) => truncateLabel(node.name, node.width);

  return h('div', { className: 'dsh-kb-graph-stage', ref: hostRef },
    h('svg', {
      className: 'dsh-kb-graph-svg',
      ref: svgRef,
      role: 'img',
      'aria-label': T('kb.graph.title'),
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
    },
      h('defs', null,
        KB_RELATION_TYPES.map((type) => h('marker', {
          key: 'marker-' + type,
          id: 'kb-arrow-' + type,
          viewBox: '0 0 8 8',
          refX: '7',
          refY: '4',
          markerWidth: '5.5',
          markerHeight: '5.5',
          orient: 'auto-start-reverse',
        }, h('path', { d: 'M0 0L8 4L0 8Z', className: 'dsh-kb-graph-arrow type-' + type })))),
      h('g', { transform: 'translate(' + transform.x + ' ' + transform.y + ') scale(' + transform.k + ')' },
        layout.groupCenters.map((group) => h('text', {
          key: 'group-' + group.id,
          x: group.x,
          y: group.y,
          className: 'dsh-kb-graph-group-label tone-' + group.tone,
          textAnchor: 'middle',
        }, truncateLabel(group.title || T('kb.graph.noGroup'), 140))),
        layout.edges.map((edge) => {
          const dim = dimEdges && !view.matchedIds.has(edge.from) && !view.matchedIds.has(edge.to);
          return h('path', {
            key: edge.id || [edge.from, edge.to, edge.type].join('|'),
            d: edge.d,
            className: 'dsh-kb-graph-edge type-' + edge.type + (dim ? ' is-dim' : ''),
            markerEnd: 'url(#kb-arrow-' + edge.type + ')',
            style: {
              strokeWidth: (0.75 + edge.confidence * 1.7).toFixed(2),
              strokeOpacity: (0.2 + edge.confidence * 0.7).toFixed(2),
            },
          }, h('title', null, T('kb.rel.' + edge.type) + ' · ' + String(Math.round(edge.confidence * 100)) + '%'));
        }),
        layout.nodes.map((node) => {
          const dim = dimEdges && !view.matchedIds.has(node.id);
          const isSelected = node.id === selectedIdValue;
          return h('g', {
            key: node.id,
            className: 'dsh-kb-graph-node tone-' + node.tone + (dim ? ' is-dim' : '') + (isSelected ? ' is-selected' : '') + (view.matchedIds.has(node.id) ? ' is-match' : ''),
            transform: 'translate(' + (node.x - node.width / 2) + ' ' + (node.y - node.height / 2) + ')',
            tabIndex: 0,
            role: 'button',
            'aria-label': String(node.name || '') + (node.groupTitle ? ' · ' + node.groupTitle : ''),
            onClick: () => onSelect(node.id),
            onKeyDown: (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              onSelect(node.id);
            },
          },
            h('title', null, String(node.name || '') + (node.groupTitle ? ' · ' + node.groupTitle : '')),
            h('rect', { className: 'dsh-kb-graph-node-bg', width: node.width, height: node.height, rx: 8 }),
            h('rect', { className: 'dsh-kb-graph-node-tone tone-' + node.tone, width: 3, height: node.height - 8, x: 0, y: 4, rx: 1.5 }),
            h('circle', { className: 'dsh-kb-graph-node-status status-' + (node.status || 'candidate'), cx: node.width - 9, cy: 9, r: 3 }),
            h('text', { className: 'dsh-kb-graph-node-label', x: 12, y: node.height / 2 + 4 }, nodeLabel(node)));
        })),
    ),
    h('div', { className: 'dsh-kb-graph-controls', role: 'group', 'aria-label': T('kb.graph.zoom') },
      h('button', { type: 'button', className: 'dsh-kb-graph-control', title: T('kb.graph.zoomIn'), 'aria-label': T('kb.graph.zoomIn'), onClick: () => zoomBy(1.2) }, '+'),
      h('button', { type: 'button', className: 'dsh-kb-graph-control', title: T('kb.graph.zoomOut'), 'aria-label': T('kb.graph.zoomOut'), onClick: () => zoomBy(1 / 1.2) }, '−'),
      h('button', { type: 'button', className: 'dsh-kb-graph-control dsh-kb-graph-control-wide', title: T('kb.graph.reset'), onClick: () => setTransform({ k: 1, x: 0, y: 0 }) }, T('kb.graph.reset'))),
    h('div', { className: 'dsh-kb-graph-legend', 'aria-label': T('kb.graph.legend') },
      KB_RELATION_TYPES.map((type) => h('span', { key: 'legend-' + type, className: 'dsh-kb-graph-legend-item' },
        h('span', { className: 'dsh-kb-graph-legend-line type-' + type }),
        h('span', null, T('kb.rel.' + type)))),
      h('span', { className: 'dsh-kb-graph-legend-confidence' }, T('kb.graph.confidence'))),
    h('div', { className: 'dsh-kb-graph-count' },
      view.visibleCount + '/' + view.scopedCount + (view.hiddenCount > 0 ? ' · ' + T('kb.graph.limit') : '')),
    noMatch && layout.nodes.length > 0
      ? h('div', { className: 'dsh-kb-graph-overlay', role: 'status' },
        h('div', { className: 'dsh-kb-graph-overlay-title' }, T('kb.graph.noMatch')),
        h('div', { className: 'dsh-kb-graph-overlay-hint' }, T('kb.graph.noMatchHint')))
      : null,
    !noMatch && view.hasSearch && layout.nodes.length > 0
      ? h('div', { className: 'dsh-kb-graph-match' }, T('kb.graph.matches').split('{n}').join(String(view.matchedIds.size)))
      : null,
    selected ? h(KbConceptDetail, {
      T,
      concept: selected,
      graph: graph || { concepts: [], groups: [] },
      edges: graph && Array.isArray(graph.edges) ? graph.edges : [],
      groups: graph && Array.isArray(graph.groups) ? graph.groups : [],
      onClose: () => onSelect(null),
      onSelect,
      onDelete,
      onOpenSource,
    }) : null,
    layout.nodes.length === 0
      ? h('div', { className: 'dsh-kb-graph-overlay', role: 'status' },
        h('div', { className: 'dsh-kb-graph-overlay-title' }, view.activeGroupId !== '' ? T('kb.graph.groupEmpty') : T('kb.empty')),
        h('div', { className: 'dsh-kb-graph-overlay-hint' }, view.activeGroupId !== '' ? T('kb.graph.groupEmptyHint') : T('kb.graph.emptyHint')))
      : null);
}
