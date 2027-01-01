window.__ModuleLoader__ = {
  load({ factory }) {
    const client = factory((name) => name === 'react' ? window.React : window.ReactDOM);
    client.mountDetached(window.ReactDOM.createRoot(document.getElementById('drill-window')));
  },
};
