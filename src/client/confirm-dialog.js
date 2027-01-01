/**
 * Promise-based confirmation dialog shared by the drill-board panel, the
 * knowledge-graph page and the workspace organizer. It deliberately replaces
 * window.confirm() so destructive prompts stay inside the dark themed UI
 * instead of surfacing the helper window's native OS dialog.
 */
import { React, h } from './shared.js';

let nextDialogId = 0;

function ConfirmIcon() {
  return h('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  },
    h('path', { d: 'M12 3.2 21.2 19.2H2.8L12 3.2Z' }),
    h('path', { d: 'M12 9.2v4.4' }),
    h('circle', { cx: '12', cy: '16.4', r: '.7', fill: 'currentColor', stroke: 'none' }));
}

export function ConfirmDialog(props) {
  const danger = props.danger !== false;
  const idRef = React.useRef(null);
  if (idRef.current === null) idRef.current = 'dsh-confirm-' + String(++nextDialogId);
  const titleId = idRef.current + '-title';
  const messageId = idRef.current + '-message';
  const dialogRef = React.useRef(null);

  React.useEffect(() => {
    const previous = typeof document !== 'undefined' ? document.activeElement : null;
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        props.onCancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root || typeof root.querySelectorAll !== 'function') return;
      const focusable = Array.from(root.querySelectorAll(
        'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
      )).filter((element) => element && typeof element.getAttribute === 'function'
        && element.getAttribute('aria-hidden') !== 'true');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const contained = typeof root.contains === 'function' && root.contains(active);
      if (event.shiftKey && (active === first || !contained)) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !contained)) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        first.focus();
      }
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', onKeyDown, true);
    }
    return () => {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', onKeyDown, true);
      }
      if (previous && typeof previous.focus === 'function' && previous.isConnected !== false) {
        try { previous.focus(); } catch (error) { /* best effort */ }
      }
    };
  }, [props.onCancel]);

  return h('div', {
    className: 'dsh-confirm-backdrop',
    onPointerDown: (event) => {
      if (event.target === event.currentTarget) props.onCancel();
    },
  },
    h('div', {
      ref: dialogRef,
      className: danger ? 'dsh-confirm dsh-confirm-danger' : 'dsh-confirm',
      role: 'alertdialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      'aria-describedby': messageId,
    },
      h('div', { className: 'dsh-confirm-head' },
        h('div', { className: 'dsh-confirm-icon', 'aria-hidden': 'true' }, h(ConfirmIcon)),
        h('div', { className: 'dsh-confirm-copy' },
          h('div', { className: 'dsh-confirm-title', id: titleId }, props.title || ''),
          h('div', { className: 'dsh-confirm-message', id: messageId }, props.message || ''))),
      props.detail
        ? h('div', { className: 'dsh-confirm-detail' },
          h('span', { className: 'dsh-confirm-detail-dot', 'aria-hidden': 'true' }),
          h('span', null, props.detail))
        : null,
      h('div', { className: 'dsh-confirm-actions' },
        h('button', {
          type: 'button',
          className: 'dsh-confirm-btn dsh-confirm-btn-cancel',
          autoFocus: true,
          onClick: props.onCancel,
        }, props.cancelLabel || 'Cancel'),
        h('button', {
          type: 'button',
          className: 'dsh-confirm-btn dsh-confirm-btn-ok',
          onClick: props.onConfirm,
        }, props.confirmLabel || 'OK'))));
}

export function useConfirm() {
  const [request, setRequest] = React.useState(null);
  const resolverRef = React.useRef(null);

  const close = React.useCallback((result) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    if (resolve) resolve(result);
  }, []);

  const dismiss = React.useCallback(() => {
    close(false);
  }, [close]);

  const ask = React.useCallback((options) => new Promise((resolve) => {
    const previous = resolverRef.current;
    resolverRef.current = resolve;
    if (previous) previous(false);
    const source = options && typeof options === 'object' ? options : {};
    setRequest({
      title: typeof source.title === 'string' ? source.title : '',
      message: typeof source.message === 'string' ? source.message : '',
      detail: typeof source.detail === 'string' ? source.detail : '',
      confirmLabel: typeof source.confirmLabel === 'string' ? source.confirmLabel : 'OK',
      cancelLabel: typeof source.cancelLabel === 'string' ? source.cancelLabel : 'Cancel',
      danger: source.danger !== false,
    });
  }), []);

  React.useEffect(() => () => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    if (resolve) resolve(false);
  }, []);

  return {
    ask,
    dismiss,
    dialog: request === null ? null : h(ConfirmDialog, {
      key: 'confirm-dialog',
      ...request,
      onConfirm: () => close(true),
      onCancel: dismiss,
    }),
  };
}
