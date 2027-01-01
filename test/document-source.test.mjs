import test from 'node:test';
import assert from 'node:assert/strict';
import {
  basenameOfPath,
  buildDocumentSource,
  citationFrameMatches,
  resolveDocumentPage,
} from '../src/client/document-source.js';

test('page number prefers the rendered page attribute over the text-layer index', () => {
  // DSH renders pages lazily: only a few .textLayer elements exist at once.
  assert.equal(resolveDocumentPage('7', 1), 7);
  assert.equal(resolveDocumentPage(null, 1), 2);
  assert.equal(resolveDocumentPage('', 0), 1);
  assert.equal(resolveDocumentPage(undefined, -1), null);
  assert.equal(resolveDocumentPage('0', -1), null);
});

test('document source takes the file name from the preview path, not the viewer menu', () => {
  const source = buildDocumentSource({
    address: 'tab-content-id',
    path: 'C:\\books\\report.pdf',
    viewerTitle: 'Open with…',
    pageAttribute: '12',
    layerIndex: 1,
    pageText: 'quoted text',
  });
  assert.deepEqual(source, {
    kind: 'document',
    address: 'tab-content-id',
    title: 'report.pdf',
    path: 'C:\\books\\report.pdf',
    page: 12,
    pageText: 'quoted text',
  });
});

test('document source falls back to the viewer title when no path exists', () => {
  const source = buildDocumentSource({ address: 'tab-1', viewerTitle: ' PDF ' });
  assert.equal(source.title, 'PDF');
  assert.equal(source.path, undefined);
  assert.equal(basenameOfPath(''), '');
  assert.equal(basenameOfPath('/a/b/c.txt'), 'c.txt');
});

test('citations still resolve after the preview tab is closed and reopened', () => {
  const source = { kind: 'document', address: 'old-tab-content-id', path: 'C:/docs/a.pdf', title: 'a.pdf' };
  // A reopened tab has a new contentId but the same preview path.
  assert.equal(citationFrameMatches({ address: 'new-tab-content-id', path: 'C:/docs/a.pdf' }, source), true);
  assert.equal(citationFrameMatches({ address: 'new-tab-content-id', path: 'C:/docs/b.pdf' }, source), false);
  // Address-only sources from older records keep their strict matching.
  assert.equal(citationFrameMatches({ address: 'old-tab-content-id', path: '' }, { kind: 'document', address: 'old-tab-content-id' }), true);
  assert.equal(citationFrameMatches({ address: 'other-tab', path: '' }, { kind: 'document', address: 'old-tab-content-id' }), false);
  // Sources without either identity (legacy) match every document frame.
  assert.equal(citationFrameMatches({ address: 'x', path: '' }, { kind: 'document' }), true);
  assert.equal(citationFrameMatches({ address: 'x', path: '' }, { kind: 'chat' }), false);
});
