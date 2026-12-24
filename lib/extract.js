// Full-article extraction (Readability) and page-change monitoring helpers.
const { JSDOM, VirtualConsole } = require('jsdom');
const { Readability } = require('@mozilla/readability');
const sanitizeHtml = require('sanitize-html');

const MAX_HTML = 4 * 1024 * 1024;

async function fetchPage(fetchText, url, auth, { noCache = false } = {}) {
  const { text, finalUrl } = await fetchText(url, { auth, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', ms: 25000, noCache });
  return { html: text.slice(0, MAX_HTML), finalUrl };
}

function readable(html, url, sanitizeOpts) {
  const vc = new VirtualConsole(); // swallow CSS/JS parse noise
  const dom = new JSDOM(html, { url, virtualConsole: vc });
  const doc = dom.window.document;
  const ogImage = (doc.querySelector('meta[property="og:image"]') || {}).content || null;
  const article = new Readability(doc, { charThreshold: 300 }).parse();
  dom.window.close();
  if (!article || !article.content) throw new Error('Could not find readable article content on that page');
  return {
    title: (article.title || '').trim(),
    html: sanitizeHtml(article.content, sanitizeOpts),
    text: (article.textContent || '').replace(/\s+/g, ' ').trim(),
    byline: article.byline || null,
    excerpt: article.excerpt || null,
    image: ogImage && /^https?:\/\//i.test(ogImage) ? ogImage : null,
  };
}

// Visible text of a page as de-duplicated lines (for change tracking).
function pageLines(html) {
  const marked = html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(p|div|li|h[1-6]|tr|br|section|article|td|th|dd|dt|header|footer|nav|blockquote|pre)\b[^>]*>/gi, '\n');
  const text = sanitizeHtml(marked, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
  const seen = new Set();
  const out = [];
  for (let l of text.split('\n')) {
    l = l.replace(/\s+/g, ' ').trim();
    if (l.length < 2 || seen.has(l)) continue;
    seen.add(l);
    out.push(l);
  }
  return out;
}

function pageTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}

// ---- Web feed builder ------------------------------------------------------
// Fetches a web page and turns it into a safe, style-free preview (no scripts, forms,
// frames or event handlers) so the user can click the elements that make up a feed.
// Links and images are rewritten to absolute URLs; relative selectors can then be
// evaluated against this same cleaned document on the server.
const PAGE_TAGS = [
  'a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup',
  'data', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hgroup', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'main', 'mark', 'nav', 'ol', 'p', 'picture', 'pre', 'q', 'rp', 'rt', 'ruby',
  's', 'samp', 'section', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time',
  'tr', 'u', 'ul', 'var', 'wbr',
];
const PAGE_ATTRS = {
  '*': ['class', 'id', 'title', 'lang', 'dir'],
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding', 'referrerpolicy'],
  time: ['datetime'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
  ol: ['start'],
};
const PAGE_SANITIZE = {
  allowedTags: PAGE_TAGS,
  allowedAttributes: PAGE_ATTRS,
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
};
const LAZY_IMG_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-lazy', 'data-url', 'data-actualsrc', 'data-original-src', 'data-hi-res-src', 'data-echo'];
const DROP_TAGS = 'script,style,noscript,template,iframe,frame,frameset,object,embed,applet,svg,math,canvas,link,meta,base,button,input,select,textarea,dialog,video,audio,track,source';

function resolveHttp(href, base, { mailto = false } = {}) {
  const s = String(href == null ? '' : href).trim();
  if (!s || /^(javascript|data|vbscript|blob):/i.test(s)) return null;
  try {
    const u = new URL(s, base);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    if (mailto && u.protocol === 'mailto:') return u.href;
  } catch {}
  return null;
}

function firstSrcsetUrl(v) {
  const first = String(v || '').split(',')[0].trim().split(/\s+/)[0];
  return first || '';
}

// Return { html, title, url } where html is the cleaned body fragment for the preview.
function cleanPage(html, url) {
  const vc = new VirtualConsole();
  let dom;
  try { dom = new JSDOM(html, { url, virtualConsole: vc }); } catch { throw Object.assign(new Error('That page could not be read'), { status: 400 }); }
  const doc = dom.window.document;
  const title = String(doc.title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const body = doc.body;
  if (!body) { dom.window.close(); throw Object.assign(new Error('That URL did not return an HTML page'), { status: 400 }); }

  // Keep the contents of forms (some sites wrap whole pages in one) but drop the controls.
  for (const el of [...doc.querySelectorAll('form')]) el.replaceWith(...el.childNodes);
  for (const el of [...doc.querySelectorAll(DROP_TAGS)]) el.remove();

  const placeholder = (s) => !s || /^data:/i.test(s) || /^about:blank/i.test(s) || /(?:^|\/)(?:blank|spacer|pixel|transparent)\.(?:gif|png|svg)(?:$|\?)/i.test(s);
  for (const img of [...body.querySelectorAll('img')]) {
    let src = img.getAttribute('src') || '';
    if (placeholder(src)) {
      const lazy = LAZY_IMG_ATTRS.map((a) => img.getAttribute(a)).find((v) => v && String(v).trim())
        || firstSrcsetUrl(img.getAttribute('data-srcset') || img.getAttribute('srcset'));
      if (lazy && !placeholder(lazy) || lazy && /^https?:\/\//i.test(lazy)) src = lazy;
    }
    const abs = resolveHttp(src, url);
    if (!abs) { img.remove(); continue; }
    img.setAttribute('src', abs);
    img.setAttribute('referrerpolicy', 'no-referrer');
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
  }
  for (const a of [...body.querySelectorAll('a[href]')]) {
    const raw = a.getAttribute('href') || '';
    if (raw.trim().startsWith('#')) continue;
    const abs = resolveHttp(raw, url, { mailto: true });
    if (abs) a.setAttribute('href', abs); else a.removeAttribute('href');
  }
  const cleaned = sanitizeHtml(body.innerHTML, PAGE_SANITIZE);
  dom.window.close();
  const text = sanitizeHtml(cleaned, { allowedTags: [], allowedAttributes: {} }).replace(/\s+/g, ' ').trim();
  if (!text && !/<img\b/i.test(cleaned)) throw Object.assign(new Error('That page has no visible content to preview (it may need JavaScript or a login)'), { status: 400 });
  return { html: cleaned, title, url };
}

let selectorDoc = null;
function isValidSelector(sel) {
  if (typeof sel !== 'string' || !sel.trim() || sel.length > 300) return false;
  try {
    if (!selectorDoc) selectorDoc = new JSDOM('<!doctype html><html><body></body></html>').window.document;
    selectorDoc.querySelector(sel);
    return true;
  } catch { return false; }
}
function badSelector(sel) {
  return Object.assign(new Error('Invalid CSS selector: ' + String(sel || '').slice(0, 80)), { status: 400 });
}
function queryOne(el, sel) {
  if (!sel) return null;
  if (!isValidSelector(sel)) throw badSelector(sel);
  try { return el.querySelector(sel); } catch { return null; }
}

const cleanText = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

// Extract feed items from cleaned page HTML using the saved selectors.
function extractItems(html, baseUrl, pick, { limit = 60 } = {}) {
  const itemSel = pick && pick.item;
  if (!itemSel || !isValidSelector(itemSel)) throw badSelector(itemSel);
  for (const k of ['title', 'link', 'summary', 'image', 'date']) if (pick[k] && !isValidSelector(pick[k])) throw badSelector(pick[k]);
  const vc = new VirtualConsole();
  let dom;
  try { dom = new JSDOM(html, { url: baseUrl, virtualConsole: vc }); } catch { return { items: [], total: 0 }; }
  const doc = dom.window.document;
  let nodes;
  try { nodes = [...doc.querySelectorAll(itemSel)]; } catch { dom.window.close(); throw badSelector(itemSel); }
  const total = nodes.length;
  const items = [], seen = new Set();
  for (const el of nodes.slice(0, limit)) {
    const allText = cleanText(el.textContent);
    let title = '';
    const titleEl = queryOne(el, pick.title);
    if (titleEl) title = cleanText(titleEl.textContent);
    if (!title) {
      const heading = el.matches('h1,h2,h3,h4,h5,h6') ? el : el.querySelector('h1,h2,h3,h4,h5,h6');
      if (heading) title = cleanText(heading.textContent);
    }
    const anchors = [...(el.matches('a[href]') ? [el] : []), ...el.querySelectorAll('a[href]')]
      .filter((a) => a.getAttribute('href') && !String(a.getAttribute('href')).trim().startsWith('#'));
    const firstA = anchors.find((a) => cleanText(a.textContent)) || anchors[0] || null;
    if (!title) {
      if (firstA) title = cleanText(firstA.textContent || firstA.getAttribute('title') || '');
      if (!title || title.length < 3) title = allText.slice(0, 200);
    }
    title = (title || '(untitled)').slice(0, 300);

    let link = null;
    const linkEl = queryOne(el, pick.link);
    if (linkEl) {
      const href = linkEl.getAttribute('href') || (linkEl.querySelector('a[href]') && linkEl.querySelector('a[href]').getAttribute('href'));
      if (href && !String(href).trim().startsWith('#')) link = resolveHttp(href, baseUrl);
    }
    if (!link && firstA) link = resolveHttp(firstA.getAttribute('href'), baseUrl);
    if (!link) link = baseUrl;

    let summary = '';
    const sumEl = queryOne(el, pick.summary);
    if (sumEl) summary = cleanText(sumEl.textContent);
    if (!summary) {
      summary = allText;
      if (title && summary.startsWith(title)) summary = summary.slice(title.length).trim();
      if (summary === title) summary = '';
    }
    summary = summary.slice(0, 500);

    let image = null;
    const imgEl = queryOne(el, pick.image);
    if (imgEl) {
      const im = imgEl.tagName === 'IMG' ? imgEl : imgEl.querySelector('img[src]');
      image = im ? resolveHttp(im.getAttribute('src'), baseUrl) : resolveHttp(imgEl.getAttribute('href'), baseUrl);
    }
    if (!image) {
      const im = el.matches('img[src]') ? el : el.querySelector('img[src]');
      if (im) image = resolveHttp(im.getAttribute('src'), baseUrl);
    }

    let published = null;
    const dateEl = queryOne(el, pick.date);
    if (dateEl) {
      const tm = dateEl.matches('time') ? dateEl : dateEl.querySelector('time');
      const raw = (tm && tm.getAttribute('datetime')) || dateEl.getAttribute('datetime') || cleanText(dateEl.textContent);
      const d = new Date(raw);
      if (!isNaN(d) && d.getFullYear() > 1990 && d.getFullYear() < 2100) published = d.toISOString();
    }
    if (!published) {
      const tm = el.querySelector('time[datetime]');
      if (tm) { const d = new Date(tm.getAttribute('datetime')); if (!isNaN(d)) published = d.toISOString(); }
    }

    const key = link + '\u0000' + title;
    if (seen.has(key)) continue;
    seen.add(key);
    const guid = link === baseUrl ? baseUrl + '|' + title : link;
    items.push({ title, link, summary, image, published, guid });
  }
  dom.window.close();
  return { items, total };
}

// Text lines inside the element matching a CSS selector (for change monitoring of a part of a page).
// Returns null when nothing matches. Throws on an invalid selector.
function selectorLinesFromHtml(html, url, selector) {
  if (!isValidSelector(selector)) throw badSelector(selector);
  const vc = new VirtualConsole();
  let dom;
  try { dom = new JSDOM(html, { url, virtualConsole: vc }); } catch { return null; }
  const el = dom.window.document.querySelector(selector);
  if (!el) { dom.window.close(); return null; }
  let lines = pageLines(el.innerHTML || '');
  if (!lines.length) {
    const t = cleanText(el.textContent);
    if (t) lines = [t];
  }
  dom.window.close();
  return lines;
}

module.exports = { fetchPage, readable, pageLines, pageTitle, cleanPage, extractItems, selectorLinesFromHtml, isValidSelector, resolveHttp };
