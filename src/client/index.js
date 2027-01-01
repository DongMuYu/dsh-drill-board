/** Client bundle entry for dsh-drill-board. Built by scripts/build-client.mjs. */
import { apply, inject } from './app.js';
import { React } from './shared.js';
import { createAsk } from './ask.js';
import { createSelectionUi } from './selection-ui.js';
import { hydrateSelectionMemoryFromHost } from './selection-memory.js';
import { createPanel } from './panel.js';
import { windowAction } from './detached-window.js';
import { zh, en } from './i18n.js';
import { store } from './state.js';
import { CSS } from './styles.js';
import { writeModelChoice } from './prefs.js';

async function mountDetached(root) {
  const token = location.hash.slice(1);
  // The helper page needs this random session token for its token-checked
  // model/state proxies (it has no DSH login cookie).
  window.__drillSessionToken = token;
  try {
    const { snapshot, hostRect } = await windowAction('join', { token });
    if (hostRect && window.__drillWindow && typeof window.__drillWindow.reportHostRect === 'function') {
      window.__drillWindow.reportHostRect(hostRect);
    }
    history.replaceState(null, '', location.pathname);
    const t = (key) => (snapshot.language?.startsWith('en') ? en[key] : zh[key]) || zh[key] || key;
    const ctx = { locale: { bind: () => t }, get: () => undefined };
    const shared = { ctx, ...createAsk(ctx) };
    const { DrillPanel } = createPanel(shared);
    const { SelectionToolbar } = createSelectionUi(shared);
    void hydrateSelectionMemoryFromHost(false);
    store.adopt(snapshot.sessionId, snapshot.state);
    store.setContext(snapshot.context || '');
    if (snapshot.model) writeModelChoice(snapshot.model);
    store.updateUi({ open: true, mode: 'float', activeSessionId: snapshot.sessionId, prefs: snapshot.prefs || store.ui().prefs });
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    const palette = snapshot.dark
      ? ['#18191c', '#24262b', '#2e3037', '#efeff3', '#bbbcc5', '#8e919f', '#444750', '#83aafb', '#ff8080']
      : ['#f8f9fb', '#fff', '#eef0f4', '#222631', '#545968', '#747985', '#dadde5', '#325ed1', '#c23036'];
    const properties = ['bg-base', 'bg-overlay', 'bg-layer-2', 'label-primary', 'label-secondary', 'label-tertiary', 'border-l1', 'brand-primary', 'state-error-primary'];
    properties.forEach((name, index) => document.documentElement.style.setProperty('--dsw-alias-' + name, palette[index]));
    document.documentElement.style.setProperty('--dsw-alias-bg-layer-1', palette[1]);
    document.documentElement.style.setProperty('--dsw-alias-border-l2', palette[6]);
    document.documentElement.style.setProperty('--dsw-alias-state-success-primary', snapshot.dark ? '#6bdb9f' : '#147644');
    document.documentElement.style.colorScheme = snapshot.dark ? 'dark' : 'light';
    document.documentElement.classList.add('drill-detached');
    document.documentElement.style.background = 'transparent';
    document.body.style.cssText = 'margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font:14px "Segoe UI",system-ui,sans-serif';
    const container = document.getElementById('drill-window');
    if (container) {
      container.style.width = '100%';
      container.style.height = '100%';
    }
    root.render(React.createElement(React.Fragment, null,
      React.createElement(DrillPanel, { t, external: { ...snapshot, token } }),
      React.createElement(SelectionToolbar, { t })));
    let painted = false;
    const announce = () => {
      if (painted) return;
      painted = true;
      void windowAction('painted', { token }).catch(() => {});
    };
    const frames = () => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => requestAnimationFrame(announce));
      } else {
        setTimeout(announce, 0);
      }
    };
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(frames, frames);
    } else {
      frames();
    }
    // Hidden Chromium windows may throttle rAF; keep the handshake bounded.
    setTimeout(announce, 700);
  } catch (error) {
    root.render(React.createElement('p', { role: 'alert' }, error.message));
  }
}

/**
 * DSH expects the client module factory to return `{ inject, apply }`.
 * `require` is provided by the web loader; React is imported by shared.js and
 * resolved through it by the esbuild bundle.
 */
export function createClient(_require) {
  return { inject, apply, mountDetached };
}
