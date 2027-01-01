'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let dockSide = 'none';
const dockListeners = new Set();
const conceptSettledListeners = new Set();

ipcRenderer.on('drill-dock-state', (_event, side) => {
  dockSide = side === 'left' || side === 'right' ? side : 'none';
  for (const listener of Array.from(dockListeners)) {
    try {
      listener(dockSide);
    } catch (error) {
      /* a listener must not break the dock-state channel */
    }
  }
});

ipcRenderer.on('drill-concept-view-settled', (_event, active) => {
  for (const listener of Array.from(conceptSettledListeners)) {
    try {
      listener(active === true);
    } catch (error) {
      /* a listener must not break the concept-settle channel */
    }
  }
});

contextBridge.exposeInMainWorld('__drillWindow', {
  getDockSide: () => dockSide,
  onDockState: (listener) => {
    if (typeof listener === 'function') dockListeners.add(listener);
  },
  onConceptViewSettled: (listener) => {
    if (typeof listener === 'function') conceptSettledListeners.add(listener);
    return () => conceptSettledListeners.delete(listener);
  },
  dock: (side) => {
    if (side === 'left' || side === 'right') ipcRenderer.send('drill-dock-request', side);
  },
  dragStart: (point) => {
    ipcRenderer.send('drill-drag-start', point);
  },
  dragMove: (point) => {
    ipcRenderer.send('drill-drag-move', point);
  },
  dragEnd: (point) => {
    ipcRenderer.send('drill-drag-end', point);
  },
  dragCancel: () => {
    ipcRenderer.send('drill-drag-cancel');
  },
  setConceptView: (active) => {
    ipcRenderer.send('drill-concept-view', active === true);
  },
    reportHostRect: (rect) => {
    ipcRenderer.send('drill-host-rect', rect);
  },
});
