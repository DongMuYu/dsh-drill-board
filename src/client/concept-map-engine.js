import { conceptKey as normalizeName } from './concept-study.js';
/**
 * Imperative concept-map engine for the drill-board side panel.
 *
 * Why not pure React? The required behaviour is a continuous camera over
 * persistent DOM nodes:
 *  - the clicked concept must stay the same DOM node while it becomes the
 *    left-hand anchor;
 *  - every line endpoint is measured from the real box rect;
 *  - wheel/drag scroll must update scale and lines every frame without
 *    re-rendering (and possibly remounting) the node list.
 *
 * So React owns the shell (header, back button, crumbs, close, alert) and this
 * engine owns the stage, world transform, columns, nodes and SVG links.
 * It is deliberately free of React imports so a small browser harness can
 * exercise it directly.
 */
import {
  collectThreadConceptBranches,
  conceptsFromAnswer,
  findAnswerById,
  findAnyConceptExplanation,
  findConceptExplanation,
  indexConcepts,
  rootAnswerOf,
  rootConceptNameOf,
} from './concept-map-model.js';
import { normalizeConceptFontSize } from './concept-generation.js';

const NAV_MS = 640;
const SVG_NS = 'http://www.w3.org/2000/svg';
const ROOT_ID = 'concept-root';

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function smoothstep(a, b, value) {
  const x = clamp((value - a) / (b - a), 0, 1);
  return x * x * (3 - 2 * x);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Opacity of one root/concept link. Nodes stay visible well past the old
 * 6%-from-edge cutoff, so the link must stay visible with them; otherwise a
 * node rendered inside the viewport loses its line while it is still readable.
 */
export function conceptLinkOpacity(t, inColumn) {
  if (!inColumn) return 0;
  const progress = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  const nodeVisibility = 1 - Math.pow(progress, 2.65);
  if (nodeVisibility <= 0.02) return 0;
  return Math.max(0.58, 0.95 - 0.42 * progress);
}

/**
 * Camera target for drilling into a node. Pin the selected node's left edge at
 * the stage margin; centering it on the narrow root-card anchor would push a
 * wide node past the left edge of the viewport (or the helper window).
 */
export function drillCameraTarget(metrics, rect, pan) {
  const worldLeft = rect.left - pan.x;
  const worldCenterY = rect.centerY - pan.y;
  return { x: metrics.margin - worldLeft, y: metrics.centerY - worldCenterY };
}

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = text;
  return element;
}

function focusIndexFor(count) {
  if (count <= 2) return 0;
  return Math.min(2, Math.floor((count - 1) / 2));
}

export function createConceptMapEngine(options) {
  return new ConceptMapEngine(options);
}

class ConceptMapEngine {
  constructor(options) {
    this.options = options || {};
    this.stage = this.options.stage;
    this.svg = this.options.svg;
    this.world = this.options.world;
    this.getBoard = typeof this.options.getBoard === 'function' ? this.options.getBoard : () => null;
    this.getRootName = typeof this.options.getRootName === 'function' ? this.options.getRootName : () => '';
    this.getRootAnswerId = typeof this.options.getRootAnswerId === 'function' ? this.options.getRootAnswerId : () => null;
    this.getFontSize = typeof this.options.getFontSize === 'function' ? this.options.getFontSize : () => 0;
    this.getMaxConcepts = typeof this.options.getMaxConcepts === 'function' ? this.options.getMaxConcepts : () => Infinity;
    this.getRootKind = typeof this.options.getRootKind === 'function' ? this.options.getRootKind : () => 'concept';
    this.runExplanation = typeof this.options.runExplanation === 'function' ? this.options.runExplanation : async () => null;
    this.isExternalBusy = typeof this.options.isExternalBusy === 'function' ? this.options.isExternalBusy : () => false;
    this.onHeader = typeof this.options.onHeader === 'function' ? this.options.onHeader : () => {};
    this.onError = typeof this.options.onError === 'function' ? this.options.onError : () => {};
    this.onSeedConsumed = typeof this.options.onSeedConsumed === 'function' ? this.options.onSeedConsumed : () => {};

    this.T = typeof this.options.T === 'function' ? this.options.T : (key) => key;

    this.seed = this.options.seed || null;
    this.seedHandled = false;

    this.metrics = null;
    this.stageRect = null;
    this.rootEl = null;
    this.rootName = '';
    this.rootAnswerId = null;
    this.rootNode = null;
    this.columns = [];
    this.groups = [];
    this.path = [];
    this.level = 0;
    this.pan = { x: 0, y: 0 };
    this.cameras = [];
    this.mode = 'idle';
    this.busy = false;
    this.animating = false;
    this.entering = false;
    this.empty = false;
    this.destroyed = false;
    this.mounted = false;

    this.rafId = 0;
    this.lastFrame = 0;
    this.linesDirty = true;
    this.cameraAnim = null;
    this.returnTimer = null;
    this.returnHighlightTimer = 0;
    this.retryFrame = 0;
    this.drag = null;
    this.peekDrag = null;
    this.peekGroup = null;
    this.canvasCandidate = null;
    this.peekCooldownUntil = 0;
    this.suppressClicksUntil = 0;
    this.resizeObserver = null;
    this.resizeResetTimer = null;
    this.settleUntil = 0;
    this.lastStage = { width: 0, height: 0 };
    this.uid = 0;

    this.boundWheel = this.onWheel.bind(this);
    this.boundResize = this.onResize.bind(this);
    this.boundWindowResize = this.onWindowResize.bind(this);
    this.boundCanvasPointerDown = this.onCanvasPointerDown.bind(this);
    this.boundCanvasPointerMove = this.onCanvasPointerMove.bind(this);
    this.boundCanvasPointerUp = this.onCanvasPointerUp.bind(this);
    this.boundCanvasPointerLeave = this.onCanvasPointerLeave.bind(this);
    this.measure = this.measure.bind(this);
    this.renderFrame = this.renderFrame.bind(this);
  }

  /* ------------------------------------------------------------------ */
  /* lifecycle                                                          */
  /* ------------------------------------------------------------------ */

  mount() {
    if (this.mounted || this.destroyed) return;
    if (!this.measure()) {
      this.retryFrame = requestAnimationFrame(() => {
        this.retryFrame = 0;
        this.mount();
      });
      return;
    }
    this.mounted = true;
    this.empty = false;
    this.stageRect = this.stage.getBoundingClientRect();
    this.stage.style.setProperty('--cg-node-font', this.metrics.nodeFont + 'px');
    this.stage.style.setProperty('--cg-root-font', this.metrics.rootFont + 'px');

    this.stage.removeEventListener('wheel', this.boundWheel);
    this.stage.addEventListener('wheel', this.boundWheel, { passive: false });
    this.stage.addEventListener('pointerdown', this.boundCanvasPointerDown, true);
    this.stage.addEventListener('pointermove', this.boundCanvasPointerMove, true);
    this.stage.addEventListener('pointerup', this.boundCanvasPointerUp, true);
    this.stage.addEventListener('pointercancel', this.boundCanvasPointerUp, true);
    this.stage.addEventListener('pointerleave', this.boundCanvasPointerLeave);
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.boundWindowResize);
      window.addEventListener('resize', this.boundWindowResize);
    }
    this.rootName = String(this.getRootName() || '').trim();
    this.rootKind = this.getRootKind() === 'question' ? 'question' : 'concept';
    const board = this.getBoard();
    this.rootAnswerId = this.getRootAnswerId() || null;

    if (this.rootName === '') {
      this.showEmpty();
      this.onHeader({ level: 0, crumbs: [], busy: false, empty: true });
      this.attachResize();
      return;
    }

    this.pan = { x: this.metrics.anchorX, y: this.metrics.centerY };
    this.cameras[0] = { x: this.pan.x, y: this.pan.y };
    this.applyWorld();

    this.rootEl = this.buildRootCard(this.rootName, 0);
    this.world.appendChild(this.rootEl);

    const rootAnswer = findAnswerById(board, this.rootAnswerId) || rootAnswerOf(board);
    if (rootAnswer) this.rootAnswerId = rootAnswer.id;
    this.rootNode = {
      id: ROOT_ID,
      name: this.rootName,
      answerId: this.rootAnswerId,
      version: this.entering && rootAnswer?.versions?.length ? -1 : rootAnswer?.index || 0,
      parentAnswerId: null,
      el: this.rootEl,
    };
    this.path = [this.rootNode];

    if (rootAnswer) {
      const rootBranches = collectThreadConceptBranches(board, rootAnswer.id, [this.rootName], this.getConceptLimit(), {
        allVersions: this.entering, allowLegacyFallback: this.rootKind !== 'question',
      });
      if (rootBranches.length > 0) {
        const firstColumn = this.buildColumn(0, this.rootNode, rootBranches, {
          left: this.metrics.rootW / 2 + this.metrics.gap,
          top: -this.metrics.colH / 2,
          width: this.metrics.colW,
          initial: true,
        });
        this.columns[0] = firstColumn;
        this.updateRootMeta(rootBranches.length);
      } else {
        this.showNoBranches();
      }
    } else {
      this.showNoBranches();
    }

    this.applyVisibility();
    this.updateHeader();
    this.attachResize();
    this.requestRender();
    this.kickGeometrySettle(NAV_MS);
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready
      && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(() => {
        if (!this.destroyed && this.mounted) this.kickGeometrySettle(300);
      }).catch(() => {});
    }

    if (this.seed) {
      const seed = this.seed;
      this.seed = null;
      this.applySeed(seed, true);
    }
  }

  getConceptLimit() {
    try {
      const numeric = Number(this.getMaxConcepts());
      return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : Infinity;
    } catch (error) {
      return Infinity;
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.retryFrame) cancelAnimationFrame(this.retryFrame);
    if (this.resizeResetTimer) clearTimeout(this.resizeResetTimer);
    this.resizeResetTimer = null;
    this.settleUntil = 0;
    this.rafId = 0;
    this.retryFrame = 0;
    if (this.returnTimer) clearTimeout(this.returnTimer);
    if (this.returnHighlightTimer) clearTimeout(this.returnHighlightTimer);
    this.returnTimer = null;
    this.returnHighlightTimer = 0;
    this.stage.removeEventListener('wheel', this.boundWheel);
    this.stage.removeEventListener('pointerdown', this.boundCanvasPointerDown, true);
    this.stage.removeEventListener('pointermove', this.boundCanvasPointerMove, true);
    this.stage.removeEventListener('pointerup', this.boundCanvasPointerUp, true);
    this.stage.removeEventListener('pointercancel', this.boundCanvasPointerUp, true);
    this.stage.removeEventListener('pointerleave', this.boundCanvasPointerLeave);
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.boundWindowResize);
    }
    this.stage.classList.remove('is-busy', 'is-peeking', 'is-peek-commit');
    if (this.resizeObserver) this.resizeObserver.disconnect();
    this.resizeObserver = null;
    this.drag = null;
    this.peekDrag = null;
    this.peekGroup = null;
    this.canvasCandidate = null;
    if (this.cameraAnim) {
      const done = this.cameraAnim.done;
      this.cameraAnim = null;
      done();
    }
    if (this.rootEl) this.rootEl.remove();
    for (const col of this.columns) {
      if (col && col.el) col.el.remove();
    }
    for (const group of this.groups) {
      if (group) group.remove();
    }
    const empty = this.stage.querySelector('.dsh-cgraph-empty');
    if (empty) empty.remove();
    const note = this.stage.querySelector('.dsh-cgraph-note');
    if (note) note.remove();
  }

  attachResize() {
    if (this.resizeObserver || typeof ResizeObserver === 'undefined') return;
    this.lastStage = {
      width: this.stage.clientWidth || 0,
      height: this.stage.clientHeight || 0,
    };
    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(this.stage);
  }

  kickGeometrySettle(duration = 450) {
    if (this.destroyed) return;
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    this.settleUntil = Math.max(this.settleUntil, now + duration);
    this.linesDirty = true;
    this.requestRender();
  }

  onWindowResize() {
    if (this.destroyed) return;
    this.kickGeometrySettle(360);
  }

  onResize() {
    if (this.destroyed) return;
    const width = this.stage.clientWidth || 0;
    const height = this.stage.clientHeight || 0;
    const changed = Math.abs(width - this.lastStage.width) > 12 || Math.abs(height - this.lastStage.height) > 12;
    this.lastStage = { width, height };
    this.kickGeometrySettle(320);
    if (changed && !this.busy && !this.animating && !this.peekDrag) {
      // Window/dock animations can emit many sizes in a row. Wait until the
      // size is quiet so the DOM is rebuilt once, never every animation frame.
      if (this.resizeResetTimer) clearTimeout(this.resizeResetTimer);
      this.resizeResetTimer = setTimeout(() => {
        this.resizeResetTimer = null;
        if (this.destroyed || this.busy || this.animating || this.peekDrag) return;
        const path = this.path.slice(1).map(entry => entry.name);
        this.resetToRoot(false);
        if (path.length) void this.enterPath(path);
      }, 180);
    }
  }

  resetToRoot(showNotice = true) {
    if (this.busy || this.animating) return;
    if (this.returnTimer) clearTimeout(this.returnTimer);
    if (this.returnHighlightTimer) clearTimeout(this.returnHighlightTimer);
    this.returnTimer = null;
    this.returnHighlightTimer = 0;
    this.drag = null;
    this.peekDrag = null;
    this.peekGroup = null;
    this.canvasCandidate = null;
    if (this.stage) this.stage.classList.remove('is-busy', 'is-peeking', 'is-peek-commit');
    if (this.cameraAnim) {
      this.cameraAnim = null;
      this.animating = false;
    }
    if (this.rootEl) this.rootEl.remove();
    this.rootEl = null;
    for (const col of this.columns) if (col && col.el) col.el.remove();
    for (const group of this.groups) if (group) group.remove();
    const empty = this.stage.querySelector('.dsh-cgraph-empty');
    if (empty) empty.remove();
    const note = this.stage.querySelector('.dsh-cgraph-note');
    if (note) note.remove();
    this.columns = [];
    this.groups = [];
    this.path = [];
    this.cameras = [];
    this.level = 0;
    this.rootName = '';
    this.rootAnswerId = null;
    this.rootNode = null;
    this.empty = false;
    this.busy = false;
    this.mode = 'idle';
    this.pan = { x: this.metrics ? this.metrics.anchorX : 0, y: this.metrics ? this.metrics.centerY : 0 };
    this.measure();
    if (!this.metrics) return;
    this.mounted = false;
    this.mount();
    this.onError(showNotice ? this.T('panel.conceptResized') : '');
  }

  /* ------------------------------------------------------------------ */
  /* measuring / layout                                                 */
  /* ------------------------------------------------------------------ */

  measure() {
    if (!this.stage) return null;
    const width = this.stage.clientWidth || Math.round(this.stage.getBoundingClientRect().width);
    const height = this.stage.clientHeight || Math.round(this.stage.getBoundingClientRect().height);
    if (width < 80 || height < 120) return null;
    const wide = width >= 600;
    const margin = wide ? 16 : 10;
    const rootW = clamp(width * 0.30, 108, 210);
    const gap = clamp(width * 0.10, 30, 72);
    const rowPad = clamp(width * 0.026, 8, 14);
    const colLeft = margin + rootW + gap;
    const colW = Math.max(96, width - colLeft - margin);
    const colH = Math.max(240, height - 16);
    let requestedFont = 0;
    try { requestedFont = Number(this.getFontSize()); } catch (error) { requestedFont = 0; }
    const customFont = Number.isFinite(requestedFont) && requestedFont > 0
      ? Math.max(12, Math.min(32, requestedFont))
      : null;
    const slot = clamp(colH / 7.2, Math.max(56, customFont !== null ? customFont * 2.7 : 56), customFont !== null ? 96 : 88);
    const anchorX = margin + rootW / 2;
    const centerY = height / 2;
    const maxNodeW = Math.max(80, Math.min(260, colW - rowPad * 2 - 2));
    const nodeFont = customFont !== null ? customFont : clamp(width * 0.021, 12, 15);
    const rootFont = customFont !== null ? customFont * 1.32 : clamp(width * 0.030, 15, 21);
    this.metrics = {
      width,
      height,
      margin,
      rootW,
      gap,
      rowPad,
      colLeft,
      colW,
      colH,
      slot,
      anchorX,
      centerY,
      maxNodeW,
      nodeFont,
      rootFont,
    };
    return this.metrics;
  }

  setFontSize(value) {
    const next = normalizeConceptFontSize(value);
    if (!this.stage || !this.metrics) return;
    this.metrics.nodeFont = next;
    this.metrics.rootFont = next * 1.32;
    this.stage.style.setProperty('--cg-node-font', next + 'px');
    this.stage.style.setProperty('--cg-root-font', (next * 1.32) + 'px');
    for (const col of this.columns) {
      if (col) col.visualDirty = true;
    }
    this.linesDirty = true;
    this.requestRender();
    this.kickGeometrySettle(420);
  }

  stageTopLeft() {
    const rect = this.stage.getBoundingClientRect();
    return { left: rect.left, top: rect.top };
  }

  localRect(element) {
    const rect = element.getBoundingClientRect();
    const origin = this.stageTopLeft();
    const left = rect.left - origin.left;
    const top = rect.top - origin.top;
    return {
      left,
      top,
      width: rect.width,
      height: rect.height,
      right: left + rect.width,
      bottom: top + rect.height,
      centerX: left + rect.width / 2,
      centerY: top + rect.height / 2,
    };
  }

  /* ------------------------------------------------------------------ */
  /* DOM: root card, columns, nodes                                     */
  /* ------------------------------------------------------------------ */

  buildRootCard(name, count) {
    const root = make('div', this.rootKind === 'question' ? 'dsh-cgraph-root is-question-root' : 'dsh-cgraph-root');
    root.style.width = this.metrics.rootW + 'px';
    const eyebrow = make('div', 'dsh-cgraph-root-eyebrow');
    const dot = make('span', 'dsh-cgraph-root-dot');
    eyebrow.appendChild(dot);
    eyebrow.appendChild(document.createTextNode(this.T(this.rootKind === 'question' ? 'panel.conceptRootQuestionEyebrow' : 'panel.conceptRootEyebrow')));
    const title = make('div', 'dsh-cgraph-root-title', name);
    const meta = make('div', 'dsh-cgraph-root-meta');
    meta.appendChild(make('span', 'dsh-cgraph-root-count', String(count)));
    meta.appendChild(document.createTextNode(' ' + this.T('panel.conceptCountLabel')));
    const arrow = make('span', 'dsh-cgraph-root-arrow', '→');
    meta.appendChild(arrow);
    root.appendChild(eyebrow);
    root.appendChild(title);
    root.appendChild(meta);
    return root;
  }

  renameRoot(name) {
    if (!name || name === this.rootName || !this.rootNode) return;
    this.rootName = this.rootNode.name = name;
    this.rootEl.querySelector('.dsh-cgraph-root-title').textContent = name;
    this.updateHeader();
  }

  updateRootMeta(count) {
    if (!this.rootEl) return;
    const countEl = this.rootEl.querySelector('.dsh-cgraph-root-count');
    if (countEl) countEl.textContent = String(count);
  }

  buildColumn(level, parentNode, concepts, layout) {
    const metrics = this.metrics;
    const width = layout.width || metrics.colW;
    const left = layout.left;
    const top = layout.top;
    const col = {
      level,
      parentId: parentNode.id,
      parentName: parentNode.name,
      el: document.createElement('div'),
      clip: null,
      track: null,
      items: [],
      group: null,
      mode: 'current',
      width,
      left,
      top,
      slot: metrics.slot,
      scrollTarget: 0,
      scrollCurrent: 0,
      maxScroll: 0,
      visualDirty: true,
      initial: layout.initial === true,
    };

    col.el.className = 'dsh-cgraph-col';
    col.el.dataset.level = String(level);
    col.el.style.left = left + 'px';
    col.el.style.top = top + 'px';
    col.el.style.width = width + 'px';
    col.el.style.height = metrics.colH + 'px';
    if (layout.initial !== true) col.el.style.opacity = '0';

    const clip = make('div', 'dsh-cgraph-clip');
    const track = make('div', 'dsh-cgraph-track');
    col.clip = clip;
    col.track = track;

    const padHeight = Math.max(0, (metrics.colH - metrics.slot) / 2);
    const padTop = make('div', 'dsh-cgraph-pad');
    padTop.style.height = padHeight + 'px';
    track.appendChild(padTop);

    const rowPad = metrics.rowPad;
    const maxNodeW = Math.max(70, Math.min(metrics.maxNodeW, width - rowPad * 2 - 2));

    const { explanations } = indexConcepts(this.getBoard());
    concepts.forEach((concept, index) => {
      const saved = explanations.get(normalizeName(concept.name))?.answer;
      const item = {
        dual: saved?.dual,
        id: 'cg-' + (++this.uid),
        name: concept.name,
        why: concept.why || '',
        answerId: concept.answerId || null,
        parentAnswerId: concept.parentAnswerId || parentNode.answerId || null,
        status: saved ? 'ready' : (concept.status || 'idle'),
        t: 0,
        el: null,
      };
      const row = make('div', 'dsh-cgraph-row');
      row.style.height = metrics.slot + 'px';
      row.style.paddingLeft = rowPad + 'px';
      row.style.paddingRight = rowPad + 'px';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dsh-cgraph-node';
      button.dataset.nodeId = item.id;
      button.title = item.why || item.name;
      button.setAttribute('aria-label', item.name);
      button.style.maxWidth = maxNodeW + 'px';

      const label = make('span', 'dsh-cgraph-label', item.name);
      const spinner = make('span', 'dsh-cgraph-spin');
      spinner.setAttribute('aria-hidden', 'true');
      const mark = make('span', 'dsh-cgraph-mark');
      mark.setAttribute('aria-hidden', 'true');
      button.appendChild(label);
      button.appendChild(spinner);
      button.appendChild(mark);
      button.addEventListener('click', (event) => this.onNodeClick(event, item, col));
      item.el = button;

      const card = make('div', 'dsh-cgraph-card');
      row.appendChild(card);
      card.appendChild(button);
      const back = make('button', 'dsh-cgraph-node-back', this.T('panel.conceptBack'));
      const icon = document.createElementNS(SVG_NS, 'svg');
      icon.setAttribute('viewBox', '0 0 16 16');
      icon.setAttribute('aria-hidden', 'true');
      const arrow = document.createElementNS(SVG_NS, 'path');
      arrow.setAttribute('d', 'M6 3 2.5 6.5 6 10 M3 6.5h6.5a4 4 0 0 1 4 4V13');
      icon.appendChild(arrow);
      back.prepend(icon);
      back.type = 'button';
      back.hidden = true;
      back.addEventListener('pointerdown', (event) => event.stopPropagation());
      back.addEventListener('click', (event) => {
        event.stopPropagation();
        this.back();
      });
      item.back = back;
      card.appendChild(back);
      track.appendChild(row);
      col.items.push(item);
      this.syncNodeStatus(item);
    });

    const padBottom = make('div', 'dsh-cgraph-pad');
    padBottom.style.height = padHeight + 'px';
    track.appendChild(padBottom);

    clip.appendChild(track);
    col.el.appendChild(clip);
    this.world.appendChild(col.el);

    col.maxScroll = Math.max(0, (col.items.length - 1) * metrics.slot);
    const focusIndex = focusIndexFor(col.items.length);
    col.scrollTarget = focusIndex * metrics.slot;
    col.scrollCurrent = col.scrollTarget;
    col.track.style.transform = 'translate3d(0,' + (-col.scrollCurrent) + 'px,0)';

    this.attachColumnInteractions(col);

    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'dsh-cgraph-link-group');
    group.dataset.level = String(level);
    group.style.opacity = '0';
    for (const item of col.items) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('class', 'dsh-cgraph-link');
      path.setAttribute('pathLength', '100');
      path.__node = item.el;
      path.dataset.title = item.name;
      group.appendChild(path);
    }
    group.__paths = Array.from(group.querySelectorAll('path'));
    this.svg.appendChild(group);
    col.group = group;
    this.groups[level] = group;

    this.applyColumnScroll(col);
    this.updateColumnVisuals(col);
    this.linesDirty = true;
    return col;
  }

  attachColumnInteractions(col) {
    col.el.addEventListener('pointerdown', (event) => this.onColumnPointerDown(event, col));
    col.el.addEventListener('pointermove', (event) => this.onColumnPointerMove(event, col));
    col.el.addEventListener('pointerup', (event) => this.endDrag(event));
    col.el.addEventListener('pointercancel', (event) => this.endDrag(event));
    col.el.addEventListener('pointerleave', (event) => {
      if (this.drag && this.drag.col === col) this.endDrag(event);
    });
  }

  syncNodeStatus(item) {
    if (!item || !item.el) return;
    const button = item.el;
    button.classList.toggle('is-loading', item.status === 'loading');
    button.classList.toggle('is-error', item.status === 'error');
    button.classList.toggle('is-empty', item.status === 'empty');
    const explored = item.status === 'ready';
    button.classList.toggle('is-explored', explored);
    const badge = this.T('panel.conceptExplored') + (item.dual ? ' · ' + this.T('study.focus') + ' / ' + this.T('study.explore') : '');
    button.title = (item.why || item.name) + (explored ? ' · ' + badge : '');
    if (item.status === 'loading') button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
    const mark = button.querySelector('.dsh-cgraph-mark');
    if (mark) {
      if (item.status === 'error') mark.textContent = '!';
      else if (item.status === 'empty') mark.textContent = '∅';
      else mark.textContent = explored ? (item.dual ? '⧉' : '✓') : '';
    }
    button.setAttribute('aria-label', item.status === 'error'
      ? item.name + ' — ' + this.T('panel.conceptErrorTitle')
      : explored ? item.name + ' · ' + badge : item.name);
  }

  applyColumnScroll(col) {
    if (!col || !col.track) return;
    col.track.style.transform = 'translate3d(0,' + (-col.scrollCurrent) + 'px,0)';
  }

  /* ------------------------------------------------------------------ */
  /* camera / visibility / header                                       */
  /* ------------------------------------------------------------------ */

  applyWorld() {
    if (!this.world) return;
    this.world.style.transform = 'translate3d(' + this.pan.x + 'px,' + this.pan.y + 'px,0)';
  }

  applyVisibility() {
    const level = this.level;
    const locked = this.busy || this.animating || Boolean(this.peekDrag);
    if (this.rootEl) this.rootEl.classList.toggle('is-hidden', level > 0);

    for (let index = 0; index < this.columns.length; index += 1) {
      const col = this.columns[index];
      if (!col) continue;
      if (index > level) continue;
      col.el.classList.remove('is-hidden', 'is-past', 'is-current', 'is-preview');
      col.el.style.pointerEvents = '';
      col.mode = 'deep';
      if (index < level - 1) {
        col.el.classList.add('is-hidden');
      } else if (level > 0 && index === level - 1) {
        col.mode = 'anchor';
        col.el.classList.add('is-past');
      } else if (index === level) {
        col.mode = 'current';
        col.el.classList.add('is-current');
      }
      col.visualDirty = true;

      const anchorId = level > 0 && index === level - 1 && this.path[level] ? this.path[level].id : '';
      for (const item of col.items) {
        const isAnchor = item.id === anchorId;
        this.syncNodeStatus(item);
        item.el.classList.toggle('is-anchored', isAnchor);
        item.back.hidden = !isAnchor;
        if (isAnchor) {
          const backLabel = this.T('panel.conceptAnchorBack');
          item.back.title = backLabel + ' · ' + this.path[level - 1].name;
          item.back.setAttribute('aria-label', item.back.title);
          item.el.title = backLabel;
          item.el.setAttribute('aria-label', backLabel + '：' + item.name);
        }
        item.el.tabIndex = (isAnchor || index === level) && !locked ? 0 : -1;
      }
    }

    for (let index = 0; index < this.groups.length; index += 1) {
      const group = this.groups[index];
      if (!group) continue;
      const visible = index === level && this.columns[index] !== undefined && this.columns[index].mode === 'current';
      group.style.opacity = visible ? '1' : '0';
    }
    this.linesDirty = true;
    this.requestRender();
  }

  updateHeader() {
    const crumbs = [];
    if (this.rootName) crumbs.push(this.rootName);
    for (let index = 1; index <= this.level && index < this.path.length; index += 1) {
      if (this.path[index]) crumbs.push(this.path[index].name);
    }
    const locked = this.busy || this.animating || Boolean(this.peekDrag);
    if (this.stage) {
      this.stage.classList.toggle('is-busy', locked);
      const back = this.stage.querySelector('.dsh-cgraph-node-back:not([hidden])');
      if (back) back.disabled = locked;
    }
    this.onHeader({
      level: this.level,
      crumbs,
      busy: locked,
      empty: this.empty,
    });
  }

  highlightReturnTarget(level) {
    const element = level === 0 ? this.rootEl : (this.path[level] ? this.path[level].el : null);
    if (!element) return;
    if (this.returnHighlightTimer) clearTimeout(this.returnHighlightTimer);
    for (const previous of this.stage.querySelectorAll('.is-return-highlight')) {
      previous.classList.remove('is-return-highlight');
    }
    element.classList.add('is-return-highlight');
    // Force a style flush so repeated returns restart the brief pulse.
    void element.offsetWidth;
    this.returnHighlightTimer = setTimeout(() => {
      this.returnHighlightTimer = 0;
      element.classList.remove('is-return-highlight');
    }, 900);
  }

  showEmpty() {
    this.empty = true;
    if (this.stage.querySelector('.dsh-cgraph-empty')) return;
    const empty = make('div', 'dsh-cgraph-empty');
    empty.appendChild(make('div', 'dsh-cgraph-empty-title', this.T('panel.conceptMapEmpty')));
    empty.appendChild(make('div', 'dsh-cgraph-empty-hint', this.T('panel.conceptMapEmptyHint')));
    this.stage.appendChild(empty);
  }

  showNoBranches() {
    if (this.stage.querySelector('.dsh-cgraph-note')) return;
    const note = make('div', 'dsh-cgraph-note');
    note.appendChild(make('div', 'dsh-cgraph-note-title', this.T('panel.conceptNoBranches')));
    note.appendChild(make('div', 'dsh-cgraph-note-hint', this.T('panel.conceptNoBranchesHint')));
    this.stage.appendChild(note);
  }

  /* ------------------------------------------------------------------ */
  /* node scale / opacity                                               */
  /* ------------------------------------------------------------------ */

  updateColumnVisuals(col) {
    if (!col || !col.el) return;
    const colRect = col.el.getBoundingClientRect();
    const center = colRect.top + colRect.height / 2;
    const half = Math.max(1, colRect.height / 2);
    const dead = 10;

    const locked = this.busy || this.animating || Boolean(this.peekDrag);
    for (const item of col.items) {
      const button = item.el;
      if (!button) continue;

      if (col.mode === 'anchor') {
        const isAnchor = this.path[this.level] && item.id === this.path[this.level].id;
        if (isAnchor) {
          button.style.transform = 'scale(1)';
          button.style.opacity = '1';
          button._t = 0;
          item.t = 0;
          button.style.pointerEvents = locked ? 'none' : 'auto';
        } else {
          button.style.pointerEvents = 'none';
        }
        continue;
      }

      if (col.mode === 'preview') {
        const rect = button.getBoundingClientRect();
        const nodeCenter = rect.top + rect.height / 2;
        const t = clamp((Math.abs(nodeCenter - center) - dead) / Math.max(1, half - dead), 0, 1);
        const scale = 1 - 0.33 * Math.pow(t, 1.45);
        const opacity = Math.pow(1 - Math.pow(t, 2.65), 1.0);
        button.style.transform = 'scale(' + scale.toFixed(4) + ')';
        button.style.opacity = opacity.toFixed(3);
        button._t = t;
        item.t = t;
        button.style.pointerEvents = 'none';
        button.tabIndex = -1;
        continue;
      }

      if (col.mode !== 'current') {
        button.style.pointerEvents = 'none';
        button.tabIndex = -1;
        continue;
      }

      const rect = button.getBoundingClientRect();
      const nodeCenter = rect.top + rect.height / 2;
      const t = clamp((Math.abs(nodeCenter - center) - dead) / Math.max(1, half - dead), 0, 1);
      const scale = 1 - 0.33 * Math.pow(t, 1.45);
      const opacity = Math.pow(1 - Math.pow(t, 2.65), 1.0);
      button.style.transform = 'scale(' + scale.toFixed(4) + ')';
      button.style.opacity = opacity.toFixed(3);
      button._t = t;
      item.t = t;
      button.style.pointerEvents = opacity < 0.055 ? 'none' : '';
      button.tabIndex = locked ? -1 : 0;
    }
  }

  /* ------------------------------------------------------------------ */
  /* lines                                                              */
  /* ------------------------------------------------------------------ */

  updateLines() {
    if (!this.svg) return;
    const origin = this.stageTopLeft();
    for (let level = 0; level < this.groups.length; level += 1) {
      const group = this.groups[level];
      const col = this.columns[level];
      if (!group || !col) continue;
      const source = level === 0 ? this.rootEl : (this.path[level] ? this.path[level].el : null);
      if (!source) continue;
      const sourceRect = source.getBoundingClientRect();
      const sx = sourceRect.right - origin.left;
      const sy = sourceRect.top + sourceRect.height / 2 - origin.top;
      const colRect = col.el.getBoundingClientRect();
      const colTop = colRect.top - origin.top;
      const colBottom = colRect.bottom - origin.top;

      for (const path of group.__paths) {
        const node = path.__node;
        if (!node) continue;
        const rect = node.getBoundingClientRect();
        const ex = rect.left - origin.left;
        const ey = rect.top + rect.height / 2 - origin.top;
        const t = node._t === undefined ? 0 : node._t;
        const inColumn = ey > colTop - 1 && ey < colBottom + 1;
        const opacity = conceptLinkOpacity(t, inColumn);

        const dx = ex - sx;
        const dy = ey - sy;
        const c1x = sx + Math.max(20, Math.min(62, dx * 0.40));
        const c1y = sy + dy * 0.045;
        const c2x = ex - Math.max(16, Math.min(52, dx * 0.28));
        const c2y = ey - dy * 0.045;

        path.setAttribute('d',
          'M ' + sx.toFixed(2) + ' ' + sy.toFixed(2) +
          ' C ' + c1x.toFixed(2) + ' ' + c1y.toFixed(2) +
          ' ' + c2x.toFixed(2) + ' ' + c2y.toFixed(2) +
          ' ' + ex.toFixed(2) + ' ' + ey.toFixed(2));
        path.style.opacity = opacity.toFixed(3);
        path.setAttribute('stroke-width', (1.4 - 0.4 * t).toFixed(2));
        path.removeAttribute('stroke-dasharray');
        path.dataset.t = t.toFixed(3);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* render loop                                                        */
  /* ------------------------------------------------------------------ */

  requestRender() {
    if (this.destroyed || this.rafId) return;
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  renderFrame(now) {
    this.rafId = 0;
    if (this.destroyed) return;
    const dt = this.lastFrame ? Math.min(50, now - this.lastFrame) : 16.7;
    this.lastFrame = now;
    let again = false;
    let lines = this.linesDirty;
    const clock = typeof now === 'number' ? now : (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (clock < this.settleUntil) {
      // Fonts, the helper window width and CSS entry transforms can settle over
      // several frames. Keep re-measuring the real DOM during that short window
      // so lines never depend on the user scrolling or resizing to appear.
      lines = true;
      again = true;
    }

    for (const col of this.columns) {
      if (!col || col.mode !== 'current') continue;
      const diff = col.scrollTarget - col.scrollCurrent;
      if (Math.abs(diff) > 0.08) {
        col.scrollCurrent += diff * (1 - Math.exp(-dt / 70));
        this.applyColumnScroll(col);
        col.visualDirty = true;
        lines = true;
        again = true;
      } else if (diff !== 0) {
        col.scrollCurrent = col.scrollTarget;
        this.applyColumnScroll(col);
        col.visualDirty = true;
        lines = true;
      }
    }

    if (this.cameraAnim) {
      const progress = clamp((now - this.cameraAnim.start) / this.cameraAnim.duration, 0, 1);
      const eased = easeInOutCubic(progress);
      this.pan.x = this.cameraAnim.from.x + (this.cameraAnim.to.x - this.cameraAnim.from.x) * eased;
      this.pan.y = this.cameraAnim.from.y + (this.cameraAnim.to.y - this.cameraAnim.from.y) * eased;
      this.applyWorld();
      lines = true;
      if (progress >= 1) {
        const done = this.cameraAnim.done;
        this.cameraAnim = null;
        this.animating = false;
        this.updateHeader();
        if (done) done();
      } else {
        again = true;
      }
    }

    for (const col of this.columns) {
      if (!col || !col.visualDirty) continue;
      this.updateColumnVisuals(col);
      col.visualDirty = false;
      lines = true;
    }

    if (lines) {
      this.updateLines();
      this.linesDirty = false;
    }

    if (again) this.requestRender();
  }

  animateCamera(to, duration) {
    return new Promise((resolve) => {
      this.animating = true;
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) duration = 1;
      this.cameraAnim = {
        from: { x: this.pan.x, y: this.pan.y },
        to: { x: to.x, y: to.y },
        start: performance.now(),
        duration,
        done: resolve,
      };
      this.updateHeader();
      this.requestRender();
    });
  }

  /* ------------------------------------------------------------------ */
  /* wheel / drag / click                                               */
  /* ------------------------------------------------------------------ */

  onWheel(event) {
    if (event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.busy || this.animating || this.peekDrag) return;
    const col = this.columns[this.level];
    if (!col || col.mode !== 'current') return;
    let delta = event.deltaY || 0;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= this.metrics.height;
    col.scrollTarget = clamp(col.scrollTarget + delta * 0.9, 0, col.maxScroll);
    this.requestRender();
  }

  onColumnPointerDown(event, col) {
    if (event.button !== 0 || this.busy || this.animating || this.peekDrag) return;
    if (col !== this.columns[this.level] || col.mode !== 'current') return;
    this.drag = {
      pointerId: event.pointerId,
      col,
      startX: event.clientX,
      startY: event.clientY,
      startScroll: col.scrollTarget,
      moved: false,
    };
  }

  onColumnPointerMove(event, col) {
    const drag = this.drag;
    if (!drag || drag.col !== col || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && (Math.abs(dy) > 5 || Math.abs(dx) > 8)) {
      drag.moved = true;
      col.el.classList.add('is-dragging');
    }
    if (!drag.moved) return;
    // A horizontal drag that began on a card is not a back gesture, but it must
    // also not fall through as a click when the pointer is released over the card.
    // Vertical movement beyond the threshold still owns column scrolling.
    if (Math.abs(dy) <= 2 && Math.abs(dx) > 8) {
      this.suppressClicksUntil = Date.now() + 350;
      return;
    }
    const next = clamp(drag.startScroll - dy, 0, col.maxScroll);
    col.scrollTarget = next;
    col.scrollCurrent = next;
    this.applyColumnScroll(col);
    col.visualDirty = true;
    this.linesDirty = true;
    this.requestRender();
  }

  endDrag(event) {
    const drag = this.drag;
    if (!drag) return;
    if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
    drag.col.el.classList.remove('is-dragging');
    this.drag = null;
    if (drag.moved) this.suppressClicksUntil = Date.now() + 350;
  }

  onNodeClick(event, item, col) {
    event.preventDefault();
    event.stopPropagation();
    if (Date.now() < this.suppressClicksUntil) return;
    if (this.destroyed || this.busy || this.animating || this.peekDrag) return;

    // The only clickable node in an anchor column is the anchor itself. It is
    // an undo/back control, never an expand action.
    if (col && col.mode === 'anchor') {
      if (this.level <= 0) return;
      const anchor = this.path[this.level];
      if (!anchor || anchor.id !== item.id) return;
      this.back().catch((error) => {
        if (this.destroyed) return;
        this.showError(this.T('panel.conceptErrorTitle') + (error && error.message ? '：' + error.message : ''));
      });
      return;
    }

    if (!col || col !== this.columns[this.level] || col.mode !== 'current') return;
    if (item.status === 'loading') return;
    const opacity = parseFloat(getComputedStyle(item.el).opacity);
    if (Number.isFinite(opacity) && opacity < 0.055) return;
    if (this.isExternalBusy()) {
      this.showError(this.T('panel.conceptBusy'));
      return;
    }
    this.drill(item, col).catch((error) => {
      if (this.destroyed) return;
      this.failDrill(item, this.T('panel.conceptErrorTitle') + (error && error.message ? '：' + error.message : ''));
    });
  }

  /* ------------------------------------------------------------------ */
  /* canvas pull-to-back (blank area only, horizontal axis lock)        */
  /* ------------------------------------------------------------------ */

  onCanvasPointerDown(event) {
    if (event.isPrimary === false || event.button !== 0) return;
    if (this.destroyed || this.busy || this.animating || this.peekDrag) return;
    if (this.canvasCandidate) return;
    if (this.level === 0) return;
    if (Date.now() < this.peekCooldownUntil) return;
    const target = event.target;
    if (target && typeof target.closest === 'function'
      && target.closest('.dsh-cgraph-node, .dsh-cgraph-root, .dsh-cgraph-alert, .dsh-cgraph-empty, .dsh-cgraph-note, button, a, input, textarea, select')) {
      return;
    }
    const current = this.cameras[this.level];
    const previous = this.cameras[this.level - 1];
    if (!current || !previous) return;
    const distance = previous.x - current.x;
    if (!(distance > 0)) return;
    this.canvasCandidate = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      current: { x: current.x, y: current.y },
      previous: { x: previous.x, y: previous.y },
      distance,
      threshold: clamp(distance * 0.25, 60, 80),
      decided: false,
      abandoned: false,
    };
  }

  onCanvasPointerMove(event) {
    if (this.destroyed) return;
    const peek = this.peekDrag;
    if (peek) {
      if (event.pointerId !== peek.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      this.updatePeek(event.clientX - peek.startX);
      return;
    }
    const candidate = this.canvasCandidate;
    if (!candidate || candidate.abandoned || event.pointerId !== candidate.pointerId) return;
    const dx = event.clientX - candidate.startX;
    const dy = event.clientY - candidate.startY;

    if (!candidate.decided) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        candidate.decided = true;
        // Cancel the vertical column-drag candidate before it scrolls. If it
        // already moved a little, restore its starting scroll to avoid a jump.
        if (this.drag) {
          const columnDrag = this.drag;
          if (columnDrag.moved) {
            columnDrag.col.scrollTarget = columnDrag.startScroll;
            columnDrag.col.scrollCurrent = columnDrag.startScroll;
            this.applyColumnScroll(columnDrag.col);
            columnDrag.col.visualDirty = true;
          }
          columnDrag.col.el.classList.remove('is-dragging');
          this.drag = null;
        }
        this.canvasCandidate = null;
        if (!this.beginPeek(candidate, event.pointerId)) {
          candidate.abandoned = true;
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.updatePeek(dx);
        return;
      }
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx) * 0.9) {
        // Let the column's own vertical drag own this gesture.
        candidate.abandoned = true;
        this.canvasCandidate = null;
        return;
      }
      if (dx < -8 && Math.abs(dx) > Math.abs(dy)) {
        // Leftward drags are not back gestures in this map.
        candidate.abandoned = true;
        this.canvasCandidate = null;
      }
    }
  }

  onCanvasPointerUp(event) {
    const peek = this.peekDrag;
    if (peek && event.pointerId === peek.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      const commit = peek.dx >= peek.threshold;
      this.finishPeek(commit);
      return;
    }
    if (this.canvasCandidate && event.pointerId === this.canvasCandidate.pointerId) {
      this.canvasCandidate = null;
    }
  }

  onCanvasPointerLeave(event) {
    if (this.peekDrag && event.pointerId === this.peekDrag.pointerId) {
      this.finishPeek(false);
      return;
    }
    if (this.canvasCandidate && event.pointerId === this.canvasCandidate.pointerId) {
      this.canvasCandidate = null;
    }
  }

  beginPeek(candidate, pointerId) {
    if (this.peekDrag || this.busy || this.animating) return false;
    if (this.level <= 0) return false;
    const prev = this.columns[this.level - 1];
    const cur = this.columns[this.level];
    if (!prev || !cur) return false;
    this.peekDrag = {
      pointerId,
      startX: candidate.startX,
      startY: candidate.startY,
      current: candidate.current,
      previous: candidate.previous,
      distance: candidate.distance,
      threshold: candidate.threshold,
      prevCol: prev,
      curCol: cur,
      dx: 0,
      over: false,
    };
    this.mode = 'peeking';
    this.stage.classList.add('is-peeking');
    this.stage.classList.remove('is-peek-commit');

    prev.el.classList.remove('is-hidden', 'is-past', 'is-current');
    prev.el.classList.add('is-preview');
    prev.el.style.pointerEvents = 'none';
    prev.mode = 'preview';
    prev.visualDirty = true;
    for (const item of prev.items) item.el.tabIndex = -1;

    cur.el.style.pointerEvents = 'none';
    for (const item of cur.items) item.el.tabIndex = -1;

    this.peekGroup = this.groups[this.level] || null;
    if (this.peekGroup) this.peekGroup.style.opacity = '0.28';

    this.updateColumnVisuals(prev);
    this.updateHeader();
    this.linesDirty = true;
    this.requestRender();
    return true;
  }

  updatePeek(dx) {
    const peek = this.peekDrag;
    if (!peek) return;
    const pull = Math.max(0, dx);
    peek.dx = pull;
    const cap = peek.distance;
    const extra = pull > cap ? (pull - cap) * 0.25 : 0;
    this.pan.x = peek.current.x + Math.min(pull, cap) + extra;
    this.pan.y = peek.current.y;
    this.applyWorld();
    peek.over = pull >= peek.threshold;
    this.stage.classList.toggle('is-peek-commit', peek.over);
    this.linesDirty = true;
    this.requestRender();
  }

  finishPeek(commit) {
    const peek = this.peekDrag;
    if (!peek) return;
    this.peekDrag = null;
    this.canvasCandidate = null;
    this.stage.classList.remove('is-peeking', 'is-peek-commit');
    const prev = peek.prevCol;
    const cur = peek.curCol;
    if (prev) {
      prev.el.classList.remove('is-preview');
      prev.el.style.pointerEvents = '';
    }
    if (cur) cur.el.style.pointerEvents = '';
    if (this.peekGroup) {
      this.peekGroup.style.opacity = '1';
      this.peekGroup = null;
    }
    this.suppressClicksUntil = Date.now() + 350;
    this.updateHeader();

    if (commit && this.level > 0 && this.cameras[this.level - 1]) {
      this.peekCooldownUntil = Date.now() + 250;
      this.back().catch((error) => {
        if (this.destroyed) return;
        this.showError(this.T('panel.conceptErrorTitle') + (error && error.message ? '：' + error.message : ''));
        this.applyVisibility();
        this.pan = { x: peek.current.x, y: peek.current.y };
        this.applyWorld();
      });
      return;
    }

    // Spring back to the exact current camera.
    this.applyVisibility();
    this.mode = 'idle';
    this.animateCamera({ x: peek.current.x, y: peek.current.y }, 280).then(() => {
      if (this.destroyed) return;
      this.mode = 'idle';
      this.updateHeader();
      this.requestRender();
    });
  }

  /* ------------------------------------------------------------------ */
  /* drill / back                                                       */
  /* ------------------------------------------------------------------ */

  openBranch(name) {
    const col = this.columns[this.level];
    const item = col?.items.find(candidate => candidate.name === name);
    if (item && !this.isExternalBusy()) return this.drill(item, col, { animate: false });
  }

  async drill(item, col, options) {
    if (this.busy || this.animating || this.peekDrag) return;
    const board = this.getBoard();
    if (!board) return;
    const instant = Boolean(options && options.animate === false);
    const level = this.level;
    const parent = this.path[level];
    if (!parent) return;
    const newLevel = level + 1;
    const cached = findConceptExplanation(board, item.name, parent.answerId)
      || findAnyConceptExplanation(board, item.name);
    if (this.entering && !cached) return;
    const node = item.el;
    const rect = this.localRect(node);
    // Edge rows are scaled around their center. Aim at the unscaled button
    // and keep its padded column inside narrow windows.
    rect.left = col.left + this.pan.x + this.metrics.rowPad;
    const target = drillCameraTarget(this.metrics, rect, this.pan);
    target.x = Math.max(target.x, -col.left);

    this.busy = true;
    this.mode = 'loading';
    this.clearError();
    this.cameras[newLevel] = { x: target.x, y: target.y };
    this.path.push({
      id: item.id,
      name: item.name,
      why: item.why,
      answerId: cached ? cached.answer.id : null,
      parentAnswerId: parent.answerId,
      el: node,
    });
    this.level = newLevel;
    item.status = 'loading';
    this.syncNodeStatus(item);
    this.applyVisibility();
    this.updateHeader();

    const oldGroup = this.groups[level];
    if (oldGroup) oldGroup.style.opacity = '0';

    let cameraDone;
    if (instant) {
      this.pan = { x: target.x, y: target.y };
      this.applyWorld();
      cameraDone = Promise.resolve();
    } else {
      cameraDone = this.animateCamera(target, NAV_MS);
    }

    let answer = cached ? cached.answer : null;
    if (!answer) {
      let answerId = null;
      try {
        answerId = await this.runExplanation(item.name, parent.answerId);
      } catch (error) {
        answerId = null;
      }
      if (this.destroyed) return;
      const latestBoard = this.getBoard();
      answer = findAnswerById(latestBoard, answerId)
        || (findConceptExplanation(latestBoard, item.name, parent.answerId) || {}).answer
        || null;
    }
    if (!answer) {
      await cameraDone;
      if (this.destroyed) return;
      this.failDrill(item, this.T('panel.conceptEmpty'));
      return;
    }

    const latestBoard = this.getBoard();
    const excluded = this.path.map((entry) => entry.name);
    const history = options?.includeHistory && answer.versions?.length;
    const concepts = collectThreadConceptBranches(latestBoard, answer.id, excluded, this.getConceptLimit(), {
      allowLegacyFallback: true, allVersions: history,
    });
    await cameraDone;
    if (this.destroyed) return;

    this.completeDrill(item, answer, concepts, newLevel, instant);
    if (history) this.path[newLevel].version = -1;
  }

  /**
   * Enter a concept node from the global overview by walking its root-to-node
   * name path. This rebuilds the drill stack from level 0 without the per-level
   * camera animation, reuses cached explanations (never starts generation) and
   * leaves the target as the current anchor with its own column of children.
   * Returns false without touching the current state when a path step is not
   * reachable, so the caller can retry with the baseline hierarchy.
   */
  async enterPath(names) {
    if (this.destroyed || this.busy || this.animating || this.peekDrag || this.entering) return false;
    if (this.isExternalBusy()) {
      this.showError(this.T('panel.conceptBusy'));
      return false;
    }
    const wanted = Array.isArray(names)
      ? names.map((name) => normalizeName(name)).filter((name) => name !== '')
      : [];
    this.entering = true;
    try {
      // A saved route can start in an older explanation. Traverse the union
      // only for ancestors, then refresh the active version on the way back.
      if (this.level > 0 || this.path.length > 1 || this.getBoard()?.entries.some(entry => entry.versions?.length)) {
        this.resetToRoot(false);
        if (this.destroyed || this.busy || this.animating || this.level !== 0) return false;
      }
      if (wanted.length === 0) return this.level === 0;
      for (const name of wanted) {
        const col = this.columns[this.level];
        if (!col || col.mode !== 'current') return false;
        const item = col.items.find((candidate) => normalizeName(candidate.name) === name);
        if (!item || item.status === 'loading') return false;
        const before = this.level;
        await this.drill(item, col, { animate: false, includeHistory: this.level + 1 < wanted.length });
        if (this.destroyed) return false;
        if (this.busy || this.level !== before + 1) return false;
        const entered = this.path[this.level];
        if (!entered || normalizeName(entered.name) !== name) return false;
      }
      return true;
    } finally {
      this.entering = false;
    }
  }

  async retryCurrentExplanation() {
    if (this.busy || this.animating || this.peekDrag || this.level <= 0) return false;
    const entry = this.path[this.level];
    const parent = this.path[this.level - 1];
    const column = this.columns[this.level - 1];
    const item = column && entry ? column.items.find((candidate) => candidate.id === entry.id) : null;
    if (!entry || !parent || !item) return false;
    const targetLevel = this.level;
    if (this.columns[targetLevel] && this.columns[targetLevel].el) this.columns[targetLevel].el.remove();
    if (this.groups[targetLevel]) this.groups[targetLevel].remove();
    this.columns[targetLevel] = undefined;
    this.groups[targetLevel] = undefined;
    this.busy = true;
    this.mode = 'loading';
    this.clearError();
    item.status = 'loading';
    this.syncNodeStatus(item);
    this.updateHeader();
    let answer = null;
    try {
      const answerId = await this.runExplanation(entry.name, parent.answerId);
      if (this.destroyed) return false;
      const latestBoard = this.getBoard();
      answer = findAnswerById(latestBoard, answerId)
        || (findConceptExplanation(latestBoard, entry.name, parent.answerId) || {}).answer
        || null;
    } catch (error) {
      answer = null;
    }
    if (this.destroyed) return false;
    if (!answer) {
      this.failDrill(item, this.T('panel.conceptEmpty'));
      return false;
    }
    entry.answerId = answer.id;
    const concepts = collectThreadConceptBranches(this.getBoard(), answer.id, this.path.map((point) => point.name), this.getConceptLimit(), { allowLegacyFallback: true });
    this.completeDrill(item, answer, concepts, targetLevel);
    return true;
  }

  refreshVersion() {
    if (this.destroyed || this.busy || this.animating || this.peekDrag) return;
    const entry = this.path[this.level];
    const board = this.getBoard();
    const answer = findAnswerById(board, entry?.answerId);
    if (!answer || (answer.index || 0) === entry.version) return;
    if (!this.level) return this.resetToRoot(false);
    const item = this.columns[this.level - 1].items.find(node => node.id === entry.id);
    const concepts = collectThreadConceptBranches(board, answer.id, this.path.map(node => node.name), this.getConceptLimit(), { allowLegacyFallback: true });
    this.columns[this.level]?.el.remove();
    this.groups[this.level]?.remove();
    this.completeDrill(item, answer, concepts, this.level, true);
  }

  completeDrill(item, answer, concepts, newLevel, instant = false) {
    const entry = this.path[newLevel];
    entry.answerId = answer.id;
    entry.version = answer.index || 0;
    item.status = 'ready';
    item.dual = answer.dual || item.dual;
    this.syncNodeStatus(item);

    const anchorRect = this.localRect(item.el);
    const gap = this.metrics.gap;
    let screenLeft = anchorRect.right + gap;
    let available = this.metrics.width - screenLeft - this.metrics.margin;
    if (available < 96) {
      screenLeft = Math.max(anchorRect.right + 24, this.metrics.width - this.metrics.margin - 96);
      available = this.metrics.width - screenLeft - this.metrics.margin;
    }
    const width = Math.max(96, available);
    const screenTop = anchorRect.centerY - this.metrics.colH / 2;
    const worldLeft = screenLeft - this.pan.x;
    const worldTop = screenTop - this.pan.y;
    const parentNode = entry;

    const col = this.buildColumn(newLevel, parentNode, concepts.map((concept) => Object.assign({
      answerId: null,
      parentAnswerId: answer.id,
      status: 'idle',
    }, concept)), {
      left: worldLeft,
      top: worldTop,
      width,
      initial: false,
    });
    this.columns[newLevel] = col;
    this.groups[newLevel] = col.group;

    this.busy = false;
    this.animating = false;
    this.mode = 'idle';
    this.applyVisibility();
    this.updateHeader();
    this.onError('');

    if (instant) {
      col.el.style.opacity = '1';
      if (col.group) col.group.style.opacity = '1';
    } else {
      requestAnimationFrame(() => {
        if (this.destroyed || !col.el.isConnected) return;
        if (this.level !== newLevel || this.columns[newLevel] !== col || col.mode !== 'current') return;
        col.el.style.opacity = '1';
        if (col.group) col.group.style.opacity = '1';
      });
    }
    this.linesDirty = true;
    this.requestRender();
    this.kickGeometrySettle(520);
  }

  failDrill(item, message) {
    this.busy = false;
    this.animating = false;
    this.mode = 'idle';
    if (item) {
      item.status = 'error';
      this.syncNodeStatus(item);
    }
    this.applyVisibility();
    this.updateHeader();
    this.showError(message);
    this.requestRender();
  }

  async back() {
    if (this.level === 0 || this.busy || this.animating || this.peekDrag) return false;
    const leaving = this.level;
    const targetLevel = leaving - 1;
    const targetPan = this.cameras[targetLevel];
    if (!targetPan) return false;
    this.busy = true;
    this.mode = 'returning';
    this.clearError();
    this.updateHeader();

    const childCol = this.columns[leaving];
    if (childCol) {
      childCol.mode = 'leaving';
      childCol.el.style.opacity = '0';
      childCol.el.style.pointerEvents = 'none';
    }
    const childGroup = this.groups[leaving];
    if (childGroup) childGroup.style.opacity = '0';

    const leavingNode = this.path[leaving] ? this.path[leaving].el : null;

    this.returnTimer = setTimeout(() => {
      this.returnTimer = null;
      if (this.destroyed) return;
      if (leavingNode) {
        leavingNode.classList.remove('is-anchored');
        leavingNode.style.pointerEvents = '';
      }
      this.path.length = leaving;
      this.level = targetLevel;
      const targetCol = this.columns[targetLevel];
      if (targetCol) targetCol.el.classList.add('is-revealing');
      this.applyVisibility();
      this.updateHeader();
      setTimeout(() => {
        if (!this.destroyed && targetCol) targetCol.el.classList.remove('is-revealing');
      }, 420);
    }, NAV_MS * 0.35);

    await this.animateCamera({ x: targetPan.x, y: targetPan.y }, NAV_MS);
    if (this.destroyed) return true;
    this.finishBack(leaving);
    return true;
  }

  finishBack(leaving) {
    if (this.returnTimer) {
      clearTimeout(this.returnTimer);
      this.returnTimer = null;
    }
    const childCol = this.columns[leaving];
    if (childCol) {
      if (childCol.el) childCol.el.remove();
      this.columns[leaving] = undefined;
    }
    const childGroup = this.groups[leaving];
    if (childGroup) {
      childGroup.remove();
      this.groups[leaving] = undefined;
    }
    this.columns.length = Math.min(this.columns.length, leaving);
    this.groups.length = Math.min(this.groups.length, leaving);
    this.path.length = Math.min(this.path.length, leaving);
    this.cameras.length = Math.min(this.cameras.length, leaving);
    if (this.level > leaving - 1) this.level = leaving - 1;
    this.busy = false;
    this.animating = false;
    this.mode = 'idle';
    this.applyVisibility();
    this.updateHeader();
    this.highlightReturnTarget(this.level);
    this.linesDirty = true;
    this.requestRender();
  }

  async jumpBack(targetLevel) {
    if (!Number.isInteger(targetLevel)) return false;
    if (targetLevel < 0 || targetLevel >= this.level) return false;
    if (this.busy || this.animating || this.peekDrag) return false;
    if (targetLevel === this.level - 1) return this.back();
    const leaving = this.level;
    const targetPan = this.cameras[targetLevel];
    if (!targetPan) return false;
    this.busy = true;
    this.mode = 'returning';
    this.clearError();
    this.suppressClicksUntil = Date.now() + 320;
    this.updateHeader();

    for (let index = targetLevel + 1; index < this.columns.length; index += 1) {
      const col = this.columns[index];
      if (col) {
        col.mode = 'leaving';
        col.el.style.opacity = '0';
        col.el.style.pointerEvents = 'none';
        for (const item of col.items) {
          item.el.tabIndex = -1;
          item.back.hidden = true;
        }
      }
      const group = this.groups[index];
      if (group) group.style.opacity = '0';
    }

    const duration = NAV_MS;
    const applyAt = duration * 0.35;
    this.returnTimer = setTimeout(() => {
      this.returnTimer = null;
      if (this.destroyed) return;
      this.path.length = targetLevel + 1;
      this.level = targetLevel;
      const targetCol = this.columns[targetLevel];
      if (targetCol) targetCol.el.classList.add('is-revealing');
      this.applyVisibility();
      this.updateHeader();
      setTimeout(() => {
        if (!this.destroyed && targetCol) targetCol.el.classList.remove('is-revealing');
      }, 420);
    }, applyAt);

    await this.animateCamera({ x: targetPan.x, y: targetPan.y }, duration);
    if (this.destroyed) return true;
    this.finishJumpBack(targetLevel, leaving);
    return true;
  }

  finishJumpBack(targetLevel, leaving) {
    if (this.returnTimer) {
      clearTimeout(this.returnTimer);
      this.returnTimer = null;
    }
    this.path.length = targetLevel + 1;
    this.level = targetLevel;
    for (let index = leaving; index > targetLevel; index -= 1) {
      const col = this.columns[index];
      if (col) {
        if (col.el) col.el.remove();
        this.columns[index] = undefined;
      }
      const group = this.groups[index];
      if (group) {
        group.remove();
        this.groups[index] = undefined;
      }
    }
    this.columns.length = targetLevel + 1;
    this.groups.length = targetLevel + 1;
    this.cameras.length = targetLevel + 1;
    this.busy = false;
    this.animating = false;
    this.mode = 'idle';
    this.applyVisibility();
    this.updateHeader();
    this.highlightReturnTarget(targetLevel);
    this.linesDirty = true;
    this.requestRender();
  }

  async goBack() {
    return this.back();
  }

  /* ------------------------------------------------------------------ */
  /* seed (concept chip opened from an answer)                          */
  /* ------------------------------------------------------------------ */

  applySeed(seed, fromMount) {
    if (!seed || this.seedHandled || this.destroyed) return;
    this.seedHandled = true;
    const alias = this.getBoard()?.conceptOrganization?.assignments.find(item => normalizeName(item.name) === normalizeName(seed.name));
    const name = normalizeName(alias?.aliasOf || seed.name);
    if (!name) return;
    if (this.onSeedConsumed) this.onSeedConsumed();
    if (this.busy || this.animating || this.peekDrag) return;
    if (this.level !== 0) {
      this.showError(this.T('panel.conceptSeedMissing'));
      return;
    }
    const col = this.columns[0];
    if (!col) {
      this.showError(this.T('panel.conceptSeedMissing'));
      return;
    }
    const target = col.items.find((item) => normalizeName(item.name) === name);
    if (!target) {
      this.showError(this.T('panel.conceptSeedMissing'));
      return;
    }
    if (seed.parentAnswerId && this.rootNode && seed.parentAnswerId !== this.rootNode.answerId) {
      this.showError(this.T('panel.conceptSeedMissing'));
      return;
    }
    const delay = fromMount ? 90 : 10;
    setTimeout(() => {
      if (this.destroyed || this.busy || this.animating) return;
      this.onNodeClickForSeed(target, col);
    }, delay);
  }

  onNodeClickForSeed(item, col) {
    if (this.destroyed || this.busy || this.animating || this.peekDrag) return;
    if (col !== this.columns[this.level] || col.mode !== 'current') return;
    if (this.isExternalBusy()) {
      this.showError(this.T('panel.conceptBusy'));
      return;
    }
    this.drill(item, col).catch((error) => {
      if (this.destroyed) return;
      this.failDrill(item, this.T('panel.conceptErrorTitle') + (error && error.message ? '：' + error.message : ''));
    });
  }

  /* ------------------------------------------------------------------ */
  /* errors / debug                                                     */
  /* ------------------------------------------------------------------ */

  showError(message) {
    this.onError(String(message || ''));
  }

  clearError() {
    this.onError('');
  }

  setSeed(seed) {
    this.seed = seed || null;
    this.seedHandled = false;
    if (seed) this.applySeed(seed, false);
  }

  getState() {
    return {
      level: this.level,
      busy: this.busy,
      animating: this.animating,
      peek: Boolean(this.peekDrag),
      mode: this.mode,
      pan: { x: this.pan.x, y: this.pan.y },
      cameras: this.cameras.map((camera) => camera ? { x: camera.x, y: camera.y } : null),
      rootName: this.rootName,
      width: this.metrics ? this.metrics.width : 0,
      height: this.metrics ? this.metrics.height : 0,
      columns: this.columns.map((col) => col ? {
        level: col.level,
        mode: col.mode,
        width: col.width,
        left: col.left,
        top: col.top,
        scroll: { target: col.scrollTarget, current: col.scrollCurrent, max: col.maxScroll },
        items: col.items.map((item) => ({ name: item.name, why: item.why, status: item.status, answerId: item.answerId, t: item.t })),
      } : null),
      path: this.path.map((entry) => ({ name: entry.name, why: entry.why, answerId: entry.answerId })),
    };
  }

  getDebugSnapshot() {
    const state = this.getState();
    const origin = this.stageTopLeft();
    const columns = [];
    for (const col of this.columns) {
      if (!col) continue;
      const colRect = col.el.getBoundingClientRect();
      const sourceEl = col.level === 0 ? this.rootEl : (this.path[col.level] ? this.path[col.level].el : null);
      const sourceRect = sourceEl ? sourceEl.getBoundingClientRect() : null;
      const items = col.items.map((item) => {
        const rect = item.el.getBoundingClientRect();
        return {
          name: item.name,
          status: item.status,
          opacity: parseFloat(getComputedStyle(item.el).opacity) || 0,
          t: item.t,
          rect: {
            left: +(rect.left - origin.left).toFixed(2),
            top: +(rect.top - origin.top).toFixed(2),
            right: +(rect.right - origin.left).toFixed(2),
            bottom: +(rect.bottom - origin.top).toFixed(2),
            width: +rect.width.toFixed(2),
            height: +rect.height.toFixed(2),
          },
        };
      });
      const lines = [];
      if (col.group) {
        for (const path of col.group.__paths) {
          const node = path.__node;
          const rect = node.getBoundingClientRect();
          const total = path.getTotalLength();
          const ctm = path.getScreenCTM();
          const end = path.getPointAtLength(total).matrixTransform(ctm);
          const start = path.getPointAtLength(0).matrixTransform(ctm);
          const stageRect = this.stage.getBoundingClientRect();
          lines.push({
            title: path.dataset.title,
            t: path.dataset.t,
            endDx: +(end.x - rect.left).toFixed(4),
            endDy: +(end.y - (rect.top + rect.height / 2)).toFixed(4),
            startDx: sourceRect ? +(start.x - sourceRect.right).toFixed(4) : null,
            startDy: sourceRect ? +(start.y - (sourceRect.top + sourceRect.height / 2)).toFixed(4) : null,
            startStageX: +(start.x - stageRect.left).toFixed(2),
            endStageX: +(end.x - stageRect.left).toFixed(2),
            endStageY: +(end.y - stageRect.top).toFixed(2),
            dash: getComputedStyle(path).strokeDasharray,
            groupOpacity: parseFloat(getComputedStyle(col.group).opacity) || 0,
            pathOpacity: parseFloat(getComputedStyle(path).opacity) || 0,
          });
        }
      }
      columns.push({
        level: col.level,
        mode: col.mode,
        left: +(colRect.left - origin.left).toFixed(2),
        top: +(colRect.top - origin.top).toFixed(2),
        width: +colRect.width.toFixed(2),
        height: +colRect.height.toFixed(2),
        scroll: { target: +col.scrollTarget.toFixed(2), current: +col.scrollCurrent.toFixed(2), max: +col.maxScroll.toFixed(2) },
        items,
        lines,
      });
    }
    return {
      ...state,
      columns,
      stage: { width: this.metrics ? this.metrics.width : 0, height: this.metrics ? this.metrics.height : 0 },
    };
  }
}

export { focusIndexFor };
