import { PREVIEW_MAX_BYTES, type PreviewSource } from './preview';

// This is an intentionally small static HTML subset. The iframe sandbox and
// CSP remain the isolation boundary; never grant scripts or same-origin here.
const tags = new Set('a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i ins kbd li main mark nav ol p pre q s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr'.split(' '));
const attributes = new Set(['id', 'class', 'style', 'title', 'lang', 'dir', 'role', 'colspan', 'rowspan', 'start', 'reversed', 'open']);
const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
const htmlNamespace = 'http://www.w3.org/1999/xhtml';

export function previewDocument(source: PreviewSource): { html: string; warnings: string[] } {
  const input = document.createElement('template'); input.innerHTML = source.html;
  const output = document.implementation.createHTMLDocument('Workspace preview');
  const charset = output.createElement('meta'); charset.setAttribute('charset', 'utf-8');
  const csp = output.createElement('meta'); csp.httpEquiv = 'Content-Security-Policy'; csp.content = policy;
  output.head.prepend(charset, csp);
  const warnings = new Set<string>(); let nodes = 0; let cssBudget = PREVIEW_MAX_BYTES;
  const appendStyle = (text: string, parent: Node, media?: string) => {
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > cssBudget) { warnings.add('Repeated styles exceeded the preview budget.'); return; }
    cssBudget -= bytes;
    const style = output.createElement('style');
    // HTML serialization does not escape raw-text style content. Prevent a CSS
    // string containing </style> from escaping the generated element.
    style.textContent = text.replaceAll('<', '\\3c ');
    if (media) style.media = media;
    parent.appendChild(style);
  };
  const copy = (node: Node, parent: Node, depth: number) => {
    if (++nodes > 10000 || depth > 128) throw new Error('HTML is too complex for the static preview.');
    if (node.nodeType === Node.TEXT_NODE) { parent.appendChild(output.createTextNode(node.textContent ?? '')); return; }
    if (!(node instanceof Element)) return;
    const tag = node.localName;
    if (node.namespaceURI !== htmlNamespace) { warnings.add('SVG and embedded content are omitted.'); return; }
    if (tag === 'style') { appendStyle(node.textContent ?? '', parent, node.getAttribute('media') ?? undefined); return; }
    if (tag === 'link' && node.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) {
      const href = node.getAttribute('href') ?? ''; let path = '';
      if (href && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) try {
        const resolved = new URL(href, `https://workspace.invalid/${source.path}`);
        path = decodeURIComponent(resolved.pathname.slice(1));
      } catch { /* Invalid links are omitted. */ }
      const sheet = source.stylesheets.find(item => item.path === path);
      if (sheet) appendStyle(sheet.text, parent, node.getAttribute('media') ?? undefined);
      else warnings.add('A stylesheet is missing or external and was omitted.');
      return;
    }
    if (!tags.has(tag)) { warnings.add('Scripts, forms, images and unsupported elements are omitted.'); return; }
    const element = output.createElement(tag);
    for (const attribute of node.attributes) if (attributes.has(attribute.name) || /^aria-[a-z-]+$/.test(attribute.name)) element.setAttribute(attribute.name, attribute.value);
    if (tag === 'button') element.setAttribute('disabled', '');
    if (tag === 'a' && /^#[a-z0-9_-]+$/i.test(node.getAttribute('href') ?? '')) element.setAttribute('href', node.getAttribute('href')!);
    parent.appendChild(element);
    for (const child of node.childNodes) copy(child, element, depth + 1);
  };
  for (const node of input.content.childNodes) copy(node, output.body, 0);
  const html = '<!doctype html>' + output.documentElement.outerHTML;
  if (new TextEncoder().encode(html).length > 2 * 1024 * 1024) throw new Error('Rendered preview exceeds 2 MiB.');
  return { html, warnings: [...warnings] };
}
