import { React, h } from './shared.js';
import { store } from './state.js';


    export function useRevision() {
      const [, force] = React.useState(0);
      React.useEffect(() => store.subscribe(() => force((value) => value + 1)), []);
    }

    /* ------------------------------------------------------------------ *
     * Self-diagnosis: a render error must never make the board silently  *
     * vanish. Boundaries show the failing message instead, and the last  *
     * error is kept in localStorage for local troubleshooting.        *
     * ------------------------------------------------------------------ */

    export function errorSummary(error) {
      if (error === undefined || error === null) return '未知错误';
      const message = error && (error.stack || error.message) ? String(error.stack || error.message) : String(error);
      return message.split('\n').slice(0, 8).join('\n');
    }

export function recordDrillDiag(where, error) {
      try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem('dsh.drill-board.v3.diag', JSON.stringify({
          at: Date.now(),
          where: String(where),
          message: errorSummary(error).slice(0, 4000),
        }));
      } catch (ignored) {
        /* diagnostics must never cascade */
      }
    }

export function reloadPage() {
      try {
        if (typeof window !== 'undefined' && window.location) window.location.reload();
      } catch (error) {
        /* ignore */
      }
    }

export function DrillErrorCard(props) {
      return h('div', {
        className: 'dsh-drill-overlay',
        'data-drill': 'panel-error',
        style: { left: '16px', top: '88px', width: '400px', height: 'auto' },
      },
        h('div', { className: 'dsh-drill-shell', 'aria-hidden': true }),
        h('div', { className: 'dsh-drill-frame' },
          h('div', { className: 'dsh-drill-head' },
            h('span', { className: 'dsh-drill-title' }, '追问板 · 渲染出错')),
          h('div', { className: 'dsh-drill-body' },
            h('div', { className: 'dsh-drill-diag' }, errorSummary(props.error)),
            h('div', { className: 'dsh-drill-actions' },
              h('button', { type: 'button', className: 'dsh-drill-btn', onClick: reloadPage }, '重新加载页面')))));
    }

export function DrillLauncherErrorCard(props) {
      return h('div', { className: 'dsh-drill-launcher', 'data-drill': 'launcher-error' },
        h('span', { className: 'dsh-drill-title' }, '追问板'),
        h('span', { className: 'dsh-drill-meta dsh-drill-error' }, '渲染出错，请重新加载页面'),
        h('span', { className: 'dsh-drill-spacer' }),
        h('button', { type: 'button', className: 'dsh-drill-btn', onClick: reloadPage }, '重新加载'));
    }
