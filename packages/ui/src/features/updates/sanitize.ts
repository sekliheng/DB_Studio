/**
 * Release notes come from GitHub as HTML. Only plain text structure is kept: headings,
 * paragraphs, lists, emphasis, code, tables and links to https pages (opened in the browser).
 * Everything else (scripts, images, styles, event handlers, other URLs) is dropped.
 */
const KEEP = new Set([
  'H1',
  'H2',
  'H3',
  'H4',
  'P',
  'UL',
  'OL',
  'LI',
  'STRONG',
  'B',
  'EM',
  'I',
  'CODE',
  'PRE',
  'BLOCKQUOTE',
  'BR',
  'HR',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'A',
]);
/** Dropped with their content. */
const DROP = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'TEMPLATE',
  'NOSCRIPT',
  'IMG',
  'SVG',
]);

export function sanitizeReleaseNotes(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const out = document.createElement('div');
  const copy = (from: Node, to: Node) => {
    for (const node of Array.from(from.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        to.appendChild(document.createTextNode(node.textContent ?? ''));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node as Element;
      if (DROP.has(el.tagName)) continue;
      if (!KEEP.has(el.tagName)) {
        copy(el, to); // unknown wrapper (div, span…): keep its content
        continue;
      }
      const clean = document.createElement(el.tagName.toLowerCase());
      if (el.tagName === 'A') {
        const href = el.getAttribute('href') ?? '';
        if (/^https:\/\//i.test(href)) {
          clean.setAttribute('href', href);
          clean.setAttribute('target', '_blank');
          clean.setAttribute('rel', 'noreferrer noopener');
        }
      }
      copy(el, clean);
      to.appendChild(clean);
    }
  };
  copy(doc.body, out);
  return out.innerHTML;
}
