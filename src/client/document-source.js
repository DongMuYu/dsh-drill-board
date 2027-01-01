/**
 * Pure helpers that turn DSH document-preview facts into citation sources.
 *
 * DSH renders each PDF page as a `[data-pdf-page]` element with a lazily
 * attached `.textLayer`, and puts the file's path on the preview header's
 * `[data-textpreview-path]` label (`data-textpreview-url` is the transient tab
 * content id, and `data-document-viewer-menu` names the renderer, not the
 * file). These helpers keep those rules independent of the DOM so they can be
 * unit-tested without React.
 */

/** Last path component of a Windows or POSIX path. */
export function basenameOfPath(value) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (text === '') return '';
  const parts = text.split(/[\\/]+/).filter((part) => part !== '');
  return parts.length === 0 ? text : parts[parts.length - 1];
}

/**
 * Page number for a selected PDF text layer. `data-pdf-page` is authoritative
 * because unrendered pages have no `.textLayer`, so the layer's index among the
 * attached layers is only a fallback.
 */
export function resolveDocumentPage(pageAttribute, layerIndex) {
  const page = Number(pageAttribute);
  if (Number.isInteger(page) && page > 0) return page;
  if (typeof layerIndex === 'number' && Number.isInteger(layerIndex) && layerIndex >= 0) return layerIndex + 1;
  return null;
}

/** Build the `source` object stored with a document quote/citation. */
export function buildDocumentSource(input) {
  const entry = input !== null && input !== undefined && typeof input === 'object' ? input : {};
  const path = typeof entry.path === 'string' && entry.path !== '' ? entry.path.slice(0, 600) : '';
  const address = typeof entry.address === 'string' && entry.address !== '' ? entry.address.slice(0, 600) : '';
  const viewerTitle = typeof entry.viewerTitle === 'string' ? entry.viewerTitle.trim() : '';
  const title = basenameOfPath(path) || viewerTitle;
  const page = resolveDocumentPage(entry.pageAttribute, entry.layerIndex);
  const pageText = typeof entry.pageText === 'string' && entry.pageText.trim() !== '' ? entry.pageText : '';
  const source = { kind: 'document' };
  if (address !== '') source.address = address;
  if (title !== '') source.title = title;
  if (path !== '') source.path = path;
  if (page !== null) source.page = page;
  if (pageText !== '') source.pageText = pageText;
  return source;
}

/**
 * Whether a currently open document frame is the origin of `source`.
 * The tab content id matches only while the same tab is open, so the stable
 * preview path is also accepted after the file is closed and reopened.
 */
export function citationFrameMatches(frame, source) {
  if (frame === null || frame === undefined || source === null || source === undefined || source.kind !== 'document') return false;
  if (typeof source.address === 'string' && source.address !== '' && frame.address === source.address) return true;
  if (typeof source.path === 'string' && source.path !== '' && frame.path === source.path) return true;
  return typeof source.address !== 'string' || source.address === ''
    ? typeof source.path !== 'string' || source.path === ''
    : false;
}
