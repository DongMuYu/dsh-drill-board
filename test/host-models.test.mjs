import test from 'node:test';
import assert from 'node:assert/strict';
import { readModelCatalog, resolveSelections } from '../src/host/llm.js';

const catalog = {
  default: { provider: 'deepseek-account', model: 'deepseek-flash' },
  groups: [{ id: 'deepseek-account', name: 'DeepSeek', models: [{ id: 'deepseek-flash', name: 'Flash' }] }],
};

test('modelController.catalog() supplies the model catalog', async () => {
  let calls = 0;
  const ctx = {
    get(name) {
      if (name === 'modelController') return { catalog: async () => { calls += 1; return catalog; } };
      if (name === 'sessionController') return { modelCatalog: async () => { throw new Error('legacy catalog must not be used'); } };
      return undefined;
    },
  };
  assert.equal(await readModelCatalog(ctx), catalog);
  assert.equal(calls, 1);
});

test('sessionController.modelCatalog() is used as a compatibility fallback', async () => {
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { modelCatalog: async () => catalog };
      return undefined;
    },
  };
  assert.equal(await readModelCatalog(ctx), catalog);
  assert.equal(await readModelCatalog({ get: () => undefined }), undefined);
});

test('resolveSelections reads the conversation model projection with an AbortSignal', async () => {
  const seen = [];
  const ctx = {
    get(name) {
      if (name === 'sessionController') {
        return {
          async projections(request, signal) {
            seen.push(signal);
            return { values: { modelSelection: { provider: 'p-session', model: 'm-session' } } };
          },
        };
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p-default', model: 'm-default' }) };
      if (name === 'modelController') return { catalog: async () => catalog };
      return undefined;
    },
  };
  const list = await resolveSelections(ctx, 's1', undefined, new AbortController().signal);
  assert.deepEqual(list.map((item) => item.provider + '/' + item.model), [
    'p-session/m-session',
    'p-default/m-default',
    'deepseek-account/deepseek-flash',
  ]);
  assert.ok(seen[0] instanceof AbortSignal);
});
