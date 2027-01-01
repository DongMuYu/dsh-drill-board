/**
 * Client composition root for dsh-drill-board.
 *
 * Registers locale, styles and effects, builds the shared dependency object,
 * mounts each feature module, then registers the DSH slots. Feature code lives
 * in sibling modules under src/client/.
 */
import { React, h, NS, KB_PAGE_KEY } from './shared.js';
import { createAsk } from './ask.js';
import { createPanel } from './panel.js';
import { createSelectionUi } from './selection-ui.js';
import { createSettingsUi } from './settings-ui.js';
import { createKbPage } from './kb-page.js';
import { CSS } from './styles.js';
import { zh, en } from './i18n.js';
import { store } from './state.js';
import { pullDrillSettings } from './prefs.js';
import { startAskedHighlight } from './highlight.js';
import { CitationLayer } from './citations.js';
import { PersistBanner } from './persist-banner.js';

export const inject = ['slots', 'locale'];

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'drill-board: dictionaries');

  const core = createAsk(ctx);
  const shared = Object.assign({ ctx, React, h, store }, core);

  ctx.effect(() => {
    const tag = document.createElement('style');
    tag.dataset.plugin = 'dsh-drill-board';
    tag.textContent = CSS;
    document.head.appendChild(tag);
    return () => {
      tag.remove();
    };
  }, 'drill-board: styles');

  ctx.effect(() => startAskedHighlight(), 'drill-board: asked-term highlight');
  ctx.effect(() => {
    let active = true;
    const refresh = () => { if (active && !document.hidden) pullDrillSettings(); };
    pullDrillSettings();
    const timer = setInterval(refresh, 8000);
    if (typeof window !== 'undefined') window.addEventListener('focus', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      if (typeof window !== 'undefined') window.removeEventListener('focus', refresh);
    };
  }, 'drill-board: shared settings sync');

  const panel = createPanel(shared);
  const selectionUi = createSelectionUi(shared);
  const settingsUi = createSettingsUi(shared);
  const kbPage = createKbPage(shared);

  ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
    name: 'conversation.chat.assistant-actions',
    id: 'drill-board-pin',
    order: 20,
    locale: NS,
  }, panel.PinAction));

  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock',
    id: 'drill-board',
    order: 2,
    locale: NS,
  }, panel.Launcher));

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'drill-board-panel',
    order: 30,
  }, panel.DrillPanel));

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'drill-board-select',
    order: 31,
  }, selectionUi.SelectionToolbar));

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'drill-board-citations',
    order: 32,
  }, CitationLayer));

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'drill-board-persist-banner',
    order: 33,
  }, PersistBanner));

  ctx.slots.inject('sidebar.right.tab.document.actions', () => ctx.slots.register({
    name: 'sidebar.right.tab.document.actions',
    id: 'drill-board-quote-bridge',
    order: 60,
  }, selectionUi.DocumentQuoteBridge));

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'drill-board-settings',
    order: 96,
    label: () => core.boundT('panel.title'),
    locale: NS,
  }, settingsUi.DrillSettings));

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: KB_PAGE_KEY,
  }, kbPage.KbPage));
}
