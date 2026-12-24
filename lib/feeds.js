// Feed fetching, parsing, normalisation, page monitoring and the built-in cyber security catalogue.
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const dns = require('dns').promises;
const net = require('net');
const zlib = require('zlib');
const Parser = require('rss-parser');
const sanitizeHtml = require('sanitize-html');
const rules = require('./rules');
const extract = require('./extract');

const parser = new Parser({
  customFields: {
    item: [
      ['media:thumbnail', 'mediaThumbnail'],
      ['media:content', 'mediaContent'],
      ['media:group', 'mediaGroup'],
      ['content:encoded', 'contentEncoded'],
    ],
  },
});

const store = require('./store');
const APP_VERSION = require('../package.json').version;
const UA = () => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${store.appSlug()}/${APP_VERSION} (RSS reader)`;

const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const feedIdFor = (url) => 'f_' + sha1(url.trim().toLowerCase()).slice(0, 12);
const SAVED_FEED_ID = 'f_saved_pages';

// ---- Built-in sources ------------------------------------------------------
const CATALOG = [
  { title: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews', category: 'News' },
  { title: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/', category: 'News' },
  { title: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/', category: 'News' },
  { title: 'SecurityWeek', url: 'https://www.securityweek.com/feed/', category: 'News' },
  { title: 'Dark Reading', url: 'https://www.darkreading.com/rss.xml', category: 'News' },
  { title: 'The Record', url: 'https://therecord.media/feed', category: 'News' },
  { title: 'Help Net Security', url: 'https://www.helpnetsecurity.com/feed/', category: 'News' },
  { title: 'Infosecurity Magazine', url: 'https://www.infosecurity-magazine.com/rss/news/', category: 'News' },
  { title: 'CSO Online', url: 'https://www.csoonline.com/feed/', category: 'News' },
  { title: 'Graham Cluley', url: 'https://grahamcluley.com/feed/', category: 'Blogs' },
  { title: 'Schneier on Security', url: 'https://www.schneier.com/feed/atom/', category: 'Blogs' },
  { title: 'Troy Hunt', url: 'https://www.troyhunt.com/rss/', category: 'Blogs' },
  { title: 'CISA Cybersecurity Advisories', url: 'https://www.cisa.gov/cybersecurity-advisories/all.xml', category: 'Advisories' },
  { title: 'NCSC UK', url: 'https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml', category: 'Advisories' },
  { title: 'SANS Internet Storm Center', url: 'https://isc.sans.edu/rssfeed_full.xml', category: 'Advisories' },
  { title: 'Microsoft Security Blog', url: 'https://www.microsoft.com/en-us/security/blog/feed/', category: 'Threat Intel' },
  { title: 'Cisco Talos', url: 'https://blog.talosintelligence.com/rss/', category: 'Threat Intel' },
  { title: 'Unit 42', url: 'https://unit42.paloaltonetworks.com/feed/', category: 'Threat Intel' },
  { title: 'Securelist (Kaspersky)', url: 'https://securelist.com/feed/', category: 'Threat Intel' },
  { title: 'Google Threat Intelligence', url: 'https://feeds.feedburner.com/threatintelligence/pvexyqv7v0v', category: 'Threat Intel' },
  { title: 'SentinelLabs', url: 'https://www.sentinelone.com/labs/feed/', category: 'Threat Intel' },
  { title: 'Recorded Future', url: 'https://www.recordedfuture.com/feed', category: 'Threat Intel' },
];

const DEFAULT_SEARCHES = [
  { query: 'ransomware attack', provider: 'google' },
  { query: 'zero-day exploited', provider: 'google' },
  { query: 'data breach', provider: 'google' },
  { query: 'CVE critical vulnerability', provider: 'bing' },
];

const LOCALES = ['en-GB', 'en-US', 'en-AU', 'en-IN', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'nl-NL', 'pt-BR', 'pl-PL', 'sv-SE', 'ja-JP', 'ko-KR', 'zh-CN', 'ru-RU', 'uk-UA', 'ar-AE', 'he-IL', 'tr-TR'];

function searchUrl(query, provider, locale = 'en-GB') {
  const q = encodeURIComponent(query);
  const [lang, region] = locale.split('-');
  const gl = (region || 'US').toUpperCase();
  if (provider === 'bing') return `https://www.bing.com/news/search?q=${q}&format=rss&setlang=${lang}&cc=${gl}`;
  return `https://news.google.com/rss/search?q=${q}&hl=${locale}&gl=${gl}&ceid=${gl}:${lang}`;
}

// Parse a pasted/uploaded list of feed URLs. Accepts one URL per line, or lines such as
// CSV rows / markdown links that contain one or more http(s) URLs. Blank lines and lines
// starting with # are ignored. Returns canonical URLs and the lines that had no valid URL.
function parseUrlList(input) {
  const text = Array.isArray(input) ? input.join('\n') : String(input || '');
  const urls = [], invalid = [];
  const seen = new Set();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const found = line.match(/https?:\/\/[^\s<>"',]+/gi) || [];
    if (!found.length) { invalid.push(line.slice(0, 200)); continue; }
    for (const raw of found) {
      const candidate = raw.replace(/[)\]}>,.;]+$/, '');
      try {
        if (candidate.length > 2000) throw new Error('too long');
        const u = new URL(candidate);
        if (!/^https?:$/.test(u.protocol) || !u.hostname) throw new Error('not http(s)');
        const url = u.toString();
        if (!seen.has(url)) { seen.add(url); urls.push(url); }
      } catch {
        invalid.push(candidate.slice(0, 200));
      }
    }
  }
  return { urls, invalid };
}

function makeFeed({ url, title, category, type = 'rss', query, provider, locale, network, auth }) {
  const defaults = { search: 'Searches', social: 'Social', monitor: 'Monitored pages', saved: 'Saved' };
  return {
    id: type === 'saved' ? SAVED_FEED_ID : feedIdFor(url),
    type,
    url,
    title: title || (type === 'search' ? `"${query}"` : ''),
    siteUrl: '',
    category: category || defaults[type] || 'Uncategorized',
    query: query || undefined,
    provider: provider || undefined,
    locale: locale || undefined,
    network: network || undefined,
    auth: auth && auth.user ? { user: auth.user, pass: auth.pass || '' } : undefined,
    boost: false,
    autoFull: false,
    enabled: type !== 'saved',
    initialized: false,
    lastFetched: null,
    error: null,
  };
}

function savedFeed() {
  return makeFeed({ type: 'saved', url: 'local:saved', title: 'Saved pages', category: 'Saved' });
}

function defaultFeeds(locale) {
  return [
    ...CATALOG.map((c) => makeFeed(c)),
    ...DEFAULT_SEARCHES.map((s) =>
      makeFeed({ type: 'search', url: searchUrl(s.query, s.provider, locale), query: s.query, provider: s.provider, locale })
    ),
    savedFeed(),
  ];
}

// ---- Fetching --------------------------------------------------------------
// SSRF protection: feeds, saved pages and monitor pages are fetched on the server, so only
// public http(s) hosts are allowed. The host is resolved and checked before every hop, and
// the request connects to the checked address, so DNS cannot change to an internal one.
const MAX_FETCH_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const PRIVATE_MSG = 'That URL points to a private or internal network address, which is not allowed';
// Keep IPv4 and IPv6 in separate BlockLists: in Node 22, mixing an IPv6 subnet into the same
// list makes check(ipv4) report every IPv4 address as listed.
const PRIVATE_RANGES_V4 = new net.BlockList();
const PRIVATE_RANGES_V6 = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) PRIVATE_RANGES_V4.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [
  ['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48],
  ['100::', 64], ['2001::', 32], ['2001:2::', 48], ['2001:10::', 28], ['2001:20::', 28],
  ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) PRIVATE_RANGES_V6.addSubnet(addr, prefix, 'ipv6');
const LOCAL_HOSTNAMES = new Set([
  'localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback',
  'metadata.google.internal', 'metadata.goog', 'instance-data',
]);
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.lan', '.home.arpa'];

function isPrivateAddress(ip) {
  const addr = String(ip || '').replace(/^\[|\]$/g, '').split('%')[0];
  const family = net.isIP(addr);
  if (!family) return true;
  return family === 4 ? PRIVATE_RANGES_V4.check(addr, 'ipv4') : PRIVATE_RANGES_V6.check(addr, 'ipv6');
}

function isLocalHostname(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return !h || LOCAL_HOSTNAMES.has(h) || LOCAL_SUFFIXES.some((s) => h.endsWith(s));
}

// Automated tests may point feeds at a local mock server. Never honoured in production.
const allowPrivateForTests = () => process.env.FEEDS_TEST_ALLOW_PRIVATE === '1' && process.env.NODE_ENV !== 'production';

// Validate the URL and resolve its host to public address(es). Throws a user-facing error otherwise.
async function resolvePublic(target) {
  if (!/^https?:$/.test(target.protocol)) throw new Error('Only http:// and https:// URLs are supported');
  const testMode = allowPrivateForTests();
  const host = target.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!testMode && isLocalHostname(host)) throw new Error(PRIVATE_MSG);
  const literal = net.isIP(host);
  if (literal) {
    if (!testMode && isPrivateAddress(host)) throw new Error(PRIVATE_MSG);
    return [{ address: host, family: literal }];
  }
  let list;
  try { list = await dns.lookup(host, { all: true, verbatim: true }); } catch { throw new Error(`Could not resolve ${host}`); }
  if (!list || !list.length) throw new Error(`Could not resolve ${host}`);
  if (!testMode && list.some((a) => isPrivateAddress(a.address))) throw new Error(PRIVATE_MSG);
  // Prefer IPv4 when both are available, so feeds work on hosts without IPv6 connectivity too.
  return list.slice().sort((a, b) => (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1));
}

function requestOnce(target, addrs, headers, signal) {
  return new Promise((resolve, reject) => {
    const lib = target.protocol === 'https:' ? https : http;
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };
    const req = lib.request(target, {
      method: 'GET',
      headers,
      signal,
      lookup(hostname, options, cb) {
        if (typeof options === 'function') { cb = options; options = {}; }
        if (options && options.all) return cb(null, addrs.map((a) => ({ address: a.address, family: a.family })));
        cb(null, addrs[0].address, addrs[0].family);
      },
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_FETCH_BYTES) { req.destroy(new Error('The response is too large')); return; }
        chunks.push(chunk);
      });
      res.on('error', (e) => done(reject, e));
      res.on('end', () => {
        if (settled) return;
        let buf = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase().trim();
        try {
          const zopts = { maxOutputLength: MAX_FETCH_BYTES };
          if (enc === 'gzip' || enc === 'x-gzip') buf = zlib.gunzipSync(buf, zopts);
          else if (enc === 'deflate') { try { buf = zlib.inflateSync(buf, zopts); } catch { buf = zlib.inflateRawSync(buf, zopts); } }
          else if (enc === 'br') buf = zlib.brotliDecompressSync(buf, zopts);
        } catch (e) {
          if (e && e.code === 'ERR_BUFFER_TOO_LARGE') return done(reject, new Error('The response is too large'));
          return done(reject, new Error('Could not decode the response'));
        }
        done(resolve, { status: res.statusCode || 0, statusText: res.statusMessage || '', headers: res.headers, text: decodeBody(buf, res.headers['content-type']) });
      });
    });
    req.on('error', (e) => done(reject, e));
    req.end();
  });
}

// Decode using the Content-Type charset (or the XML prolog), falling back to UTF-8.
function decodeBody(buf, contentType) {
  let charset = (String(contentType || '').match(/charset\s*=\s*["']?([^;"'\s]+)/i) || [])[1];
  if (!charset) {
    const m = buf.subarray(0, 300).toString('latin1').match(/<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i);
    if (m) charset = m[1];
  }
  if (charset) {
    try { return new TextDecoder(charset).decode(buf); } catch {}
  }
  return buf.toString('utf8');
}

// Short-lived shared cache: when several team members follow the same source, it is
// downloaded once per refresh cycle instead of once per person. Credentials are part of the key.
const FETCH_TTL = 3 * 60000;
const fetchCache = new Map(); // key -> { at, promise }
function fetchText(url, opts = {}) {
  // Page monitors and the feed builder always need the current page, never a cached copy.
  if (opts.noCache) return fetchTextRaw(url, opts);
  const authKey = opts.auth && opts.auth.user ? crypto.createHash('sha256').update(`${opts.auth.user}:${opts.auth.pass || ''}`).digest('hex') : '';
  const key = `${url}|${opts.accept || ''}|${authKey}`;
  const now = Date.now();
  const hit = fetchCache.get(key);
  if (hit && now - hit.at < FETCH_TTL) return hit.promise;
  const promise = fetchTextRaw(url, opts);
  fetchCache.set(key, { at: now, promise });
  promise.catch(() => fetchCache.delete(key)); // never cache failures
  if (fetchCache.size > 500) for (const [k, v] of fetchCache) if (now - v.at >= FETCH_TTL) fetchCache.delete(k);
  return promise;
}

async function fetchTextRaw(url, { auth, accept, ms = 20000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  const reqHeaders = {
    'User-Agent': UA(),
    Accept: accept || 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, text/html;q=0.5, */*;q=0.3',
    'Accept-Encoding': 'gzip, deflate, br',
  };
  if (auth && auth.user) reqHeaders.Authorization = 'Basic ' + Buffer.from(`${auth.user}:${auth.pass || ''}`).toString('base64');
  try {
    let current = String(url || '').trim();
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let target;
      try { target = new URL(current); } catch { throw new Error('Enter a full http(s) URL'); }
      const addrs = await resolvePublic(target);
      const r = await requestOnce(target, addrs, reqHeaders, ctrl.signal);
      if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
        if (hop === MAX_REDIRECTS) throw new Error('Too many redirects');
        let next;
        try { next = new URL(r.headers.location, target); } catch { throw new Error('The server sent an invalid redirect'); }
        // Never pass feed credentials on to a different origin.
        if (next.origin !== target.origin) delete reqHeaders.Authorization;
        current = next.toString();
        continue;
      }
      if (r.status === 401) throw new Error('HTTP 401 - this feed needs a username/password (or the ones saved are wrong)');
      if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status} ${r.statusText}`.trim());
      return { text: r.text, finalUrl: target.href };
    }
    throw new Error('Too many redirects');
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Timed out');
    throw e;
  } finally {
    clearTimeout(t);
  }
}

// Parse a URL; if it's a web page, try RSS autodiscovery.
async function parseUrl(url, auth) {
  const { text, finalUrl } = await fetchText(url, { auth });
  try {
    const parsed = await parser.parseString(text);
    return { parsed, url };
  } catch (err) {
    if (/<html/i.test(text.slice(0, 3000))) {
      const links = [...text.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
      const alt = links.find((l) => /rel=["']?alternate/i.test(l) && /(rss|atom)\+xml/i.test(l));
      const href = alt && (alt.match(/href=["']([^"']+)["']/i) || [])[1];
      if (href) {
        const feedUrl = new URL(href.replace(/&amp;/g, '&'), finalUrl).toString();
        const again = await fetchText(feedUrl, { auth });
        return { parsed: await parser.parseString(again.text), url: feedUrl };
      }
      throw new Error('That page is not a feed and no RSS/Atom link was found on it. Try "Monitor page" or the "Web feed builder" instead.');
    }
    throw new Error('Could not parse feed: ' + err.message);
  }
}

// Social / video networks that expose public RSS.
async function socialUrl(network, value) {
  const v = String(value || '').trim();
  if (!v) throw new Error('Enter a handle, name or URL');
  switch (network) {
    case 'bluesky': {
      const h = v.replace(/^https?:\/\/bsky\.app\/profile\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
      return { url: `https://bsky.app/profile/${encodeURIComponent(h)}/rss`, title: `@${h} (Bluesky)` };
    }
    case 'reddit': {
      const s = v.replace(/^https?:\/\/(www\.|old\.)?reddit\.com\/r\//i, '').replace(/^\/?r\//i, '').replace(/\/.*$/, '');
      return { url: `https://www.reddit.com/r/${encodeURIComponent(s)}/.rss`, title: `r/${s}` };
    }
    case 'mastodon': {
      const m = v.match(/^@?([^@\s/]+)@([^@\s/]+)$/) || v.match(/^https?:\/\/([^/]+)\/@([^/\s]+)/);
      if (!m) throw new Error('Use the form @user@instance.social');
      const [user, host] = v.startsWith('http') ? [m[2], m[1]] : [m[1], m[2]];
      return { url: `https://${host}/@${encodeURIComponent(user)}.rss`, title: `@${user}@${host}` };
    }
    case 'youtube': {
      let id = (v.match(/(UC[A-Za-z0-9_-]{22})/) || [])[1];
      if (!id) {
        const page = v.startsWith('http') ? v : `https://www.youtube.com/${v.startsWith('@') ? v : '@' + v}`;
        const { text } = await fetchText(page, { accept: 'text/html' });
        id = (text.match(/"(?:channelId|externalId)":"(UC[A-Za-z0-9_-]{22})"/) || [])[1];
        if (!id) throw new Error('Could not find that YouTube channel');
      }
      return { url: `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, title: '' };
    }
    default:
      throw new Error('Unknown network');
  }
}

// ---- Normalisation ---------------------------------------------------------
const SANITIZE_OPTS = {
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'h1', 'h2', 'figure', 'figcaption', 'picture', 'source']),
  allowedAttributes: {
    a: ['href', 'title'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    source: ['srcset', 'type'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
  },
};

// Atom/XML fields can arrive as objects ({ _: 'text', $: { type: 'html' } }) or arrays.
function asString(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return asString(v[0]);
  if (typeof v === 'object') return asString(v._ !== undefined ? v._ : v.name !== undefined ? v.name : '');
  return String(v);
}

const toText = (html) =>
  sanitizeHtml(asString(html), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const isHttp = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function pickImage(item, rawHtml) {
  const mg = item.mediaGroup || {};
  const cands = [
    item.enclosure && /^image\//i.test(item.enclosure.type || '') && item.enclosure.url,
    item.mediaThumbnail && item.mediaThumbnail.$ && item.mediaThumbnail.$.url,
    item.mediaContent && item.mediaContent.$ && /image/i.test(item.mediaContent.$.medium || item.mediaContent.$.type || 'image') && item.mediaContent.$.url,
    mg['media:thumbnail'] && mg['media:thumbnail'][0] && mg['media:thumbnail'][0].$ && mg['media:thumbnail'][0].$.url,
    ((rawHtml || '').match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1],
  ];
  return cands.find(isHttp) || null;
}

function baseArticle(feed, fields) {
  return {
    feedId: feed.id,
    feedTitle: feed.title,
    author: null,
    fetchedAt: new Date().toISOString(),
    image: null,
    read: false,
    starred: false,
    readLater: false,
    tags: [],
    note: '',
    matches: [],
    hidden: false,
    ai: null,
    fullContent: null,
    ...fields,
  };
}

function normalizeItem(feed, item) {
  const guid = asString(item.guid) || asString(item.id) || asString(item.link) || asString(item.title);
  let raw = asString(item.contentEncoded) || asString(item.content) || asString(item.summary) || '';
  // YouTube: description lives in media:group
  const mg = item.mediaGroup;
  if (!raw && mg && mg['media:description']) raw = esc(asString(mg['media:description'])).replace(/\n/g, '<br>');
  const date = new Date(item.isoDate || item.pubDate || Date.now());
  const published = isNaN(date) ? new Date().toISOString() : date.toISOString();
  const link = isHttp(asString(item.link)) ? asString(item.link) : null;
  let content = sanitizeHtml(raw, SANITIZE_OPTS);
  const yt = link && (link.match(/youtube\.com\/watch\?v=([\w-]{11})/) || [])[1];
  return baseArticle(feed, {
    id: 'a_' + sha1(feed.id + '|' + guid).slice(0, 20),
    title: toText(item.title) || '(untitled)',
    link,
    author: toText(item.creator || item.author || '') || null,
    published,
    summary: (item.contentSnippet ? toText(item.contentSnippet) : toText(raw)).slice(0, 600),
    content,
    image: pickImage(item, raw) || (yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : null),
    video: yt || undefined,
  });
}

// ---- Page monitoring & web feed builder ------------------------------------
// "items" web feeds: each element matching feed.pick.item becomes an article. Stable ids
// mean only newly appeared items are added on later refreshes.
function checkWebFeedItems(feed, html, finalUrl, retentionDays = 30) {
  const page = extract.cleanPage(html, finalUrl);
  const { items, total } = extract.extractItems(page.html, page.url, feed.pick, { limit: 80 });
  if (!total) throw new Error('The selected elements were not found on the page');
  const now = Date.now();
  // Keep old item dates, but never so old that the next prune would immediately delete them.
  const days = Math.max(2, Math.min(3650, Number(retentionDays) || 30));
  const floor = now - (days - 1) * 86400000;
  const out = [];
  for (const it of items) {
    const id = 'a_' + sha1(feed.id + '|' + it.guid).slice(0, 20);
    const parsed = it.published ? Date.parse(it.published) : NaN;
    const published = new Date(!isNaN(parsed) ? Math.min(Math.max(parsed, floor), now) : now).toISOString();
    const summary = (it.summary || '').slice(0, 600);
    const content = sanitizeHtml(
      (it.image ? `<p><img src="${esc(it.image)}" alt=""></p>` : '') +
      (summary ? `<p>${esc(summary)}</p>` : '') +
      `<p><a href="${esc(it.link)}">Open on the page</a></p>`,
      SANITIZE_OPTS,
    );
    out.push(baseArticle(feed, {
      id,
      title: it.title,
      link: it.link,
      published,
      summary,
      content,
      image: it.image || null,
    }));
  }
  return out;
}

async function checkMonitor(feed, retentionDays = 30) {
  const { html, finalUrl } = await extract.fetchPage(fetchText, feed.url, feed.auth, { noCache: true });
  if (!feed.title) feed.title = extract.pageTitle(html) || feed.url;
  feed.siteUrl = feed.url;
  if (feed.mode === 'items' && feed.pick && feed.pick.item) return checkWebFeedItems(feed, html, finalUrl, retentionDays);
  let lines;
  if (feed.selector) {
    const page = extract.cleanPage(html, finalUrl);
    lines = extract.selectorLinesFromHtml(page.html, page.url, feed.selector);
    if (lines == null) throw new Error('The selected area was not found on the page');
  } else {
    lines = extract.pageLines(html);
  }
  if (feed.watch) {
    const w = feed.watch.toLowerCase();
    lines = lines.filter((l) => l.toLowerCase().includes(w));
  }
  const prev = feed.snapshot ? feed.snapshot.split('\n') : null;
  feed.snapshot = lines.join('\n').slice(0, 300000);
  if (!prev) return null;
  const prevSet = new Set(prev), curSet = new Set(lines);
  const added = lines.filter((l) => !prevSet.has(l));
  const removed = prev.filter((l) => !curSet.has(l));
  if (!added.length && !removed.length) return null;
  const list = (title, arr, cls) => arr.length
    ? `<h3>${title} (${arr.length})</h3><ul>${arr.slice(0, 60).map((l) => `<li class="${cls}">${esc(l.slice(0, 500))}</li>`).join('')}</ul>`
    : '';
  const now = new Date().toISOString();
  return baseArticle(feed, {
    id: 'a_' + sha1(feed.id + '|' + now).slice(0, 20),
    title: `Change detected: ${feed.title}`,
    link: feed.url,
    published: now,
    summary: `${added.length} line(s) added, ${removed.length} removed. ` + (added[0] ? '+ ' + added[0].slice(0, 200) : '- ' + removed[0].slice(0, 200)),
    content: `<p>The monitored page changed since ${esc(new Date(feed.lastFetched || now).toUTCString())}.</p>` +
      list('Added', added, 'diff-add') + list('Removed', removed, 'diff-del'),
  });
}

// Fetch a page for the web feed builder. Without a selection the cleaned HTML preview
// is returned; with pick/selector the matching feed items (or area text) are returned.
async function previewWebFeed(url, { auth, mode, selector, pick } = {}) {
  if (!isHttp(url)) throw new Error('Enter a full http(s) URL');
  const { html, finalUrl } = await extract.fetchPage(fetchText, url, auth, { noCache: true });
  let page;
  try { page = extract.cleanPage(html, finalUrl); } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
  const base = { url: page.url, title: page.title };
  if (mode === 'items') {
    if (!pick || !pick.item) throw Object.assign(new Error('Choose the element that repeats for each item'), { status: 400 });
    const { items, total } = extract.extractItems(page.html, page.url, pick, { limit: 60 });
    if (!total) throw Object.assign(new Error('That selection matched no elements on the page. Click a different element.'), { status: 400 });
    return { ...base, mode: 'items', selector: pick.item, items: items.slice(0, 12), count: items.length, total };
  }
  if (selector) {
    const lines = extract.selectorLinesFromHtml(page.html, page.url, selector);
    if (lines == null) throw Object.assign(new Error('That selection matched no elements on the page. Click a different element.'), { status: 400 });
    return { ...base, mode: 'changes', selector, lineCount: lines.length, text: lines.join('\n').slice(0, 4000) };
  }
  return { ...base, html: page.html };
}

// ---- Refresh ---------------------------------------------------------------
async function refreshFeeds(db, feeds, { concurrency = 6 } = {}) {
  const cutoff = Date.now() - db.settings.retentionDays * 86400000;
  const fresh = [];
  const queue = feeds.filter((f) => f.enabled && f.type !== 'saved');
  const ctx = { dupes: rules.dupeIndex(db) };

  const ingest = (feed, a) => {
    rules.apply(db.settings, a, feed, ctx, true);
    db.articles[a.id] = a;
    db.seen[a.id] = Date.now();
    if (feed.initialized && !a.hidden) fresh.push(a); // no alerts for a new feed's backlog
  };

  async function worker() {
    while (queue.length) {
      const feed = queue.shift();
      try {
        if (feed.type === 'monitor') {
          const res = await checkMonitor(feed, db.settings.retentionDays);
          if (Array.isArray(res)) {
            for (const a of res) if (!db.articles[a.id] && !db.seen[a.id]) ingest(feed, a);
          } else if (res) {
            ingest(feed, res);
          }
        } else {
          const { parsed } = await parseUrl(feed.url, feed.auth);
          if (!feed.title) feed.title = toText(parsed.title) || feed.url;
          if (!feed.siteUrl && isHttp(parsed.link)) feed.siteUrl = parsed.link;
          for (const item of parsed.items || []) {
            let a;
            try { a = normalizeItem(feed, item); } catch (e) { console.warn(`[feeds] skipped item in ${feed.title}: ${e.message}`); continue; }
            if (db.articles[a.id] || db.seen[a.id]) continue;
            if (Date.parse(a.published) < cutoff) continue;
            ingest(feed, a);
          }
        }
        feed.initialized = true;
        feed.error = null;
      } catch (e) {
        feed.error = e.message || String(e);
      }
      feed.lastFetched = new Date().toISOString();
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return fresh;
}

function prune(db) {
  const days = db.settings.retentionDays;
  const cutoff = Date.now() - days * 86400000;
  for (const [id, a] of Object.entries(db.articles)) {
    if (!a.starred && !a.readLater && a.feedId !== SAVED_FEED_ID && Date.parse(a.published) < cutoff) delete db.articles[id];
  }
  const seenCutoff = Date.now() - Math.max(days * 3, 90) * 86400000;
  for (const [id, ts] of Object.entries(db.seen)) if (ts < seenCutoff) delete db.seen[id];
}

// ---- Full content & saved pages -------------------------------------------
async function loadFull(article, feed) {
  if (!isHttp(article.link)) throw new Error('This article has no web link');
  const { html, finalUrl } = await extract.fetchPage(fetchText, article.link, feed && feed.auth);
  return extract.readable(html, finalUrl, SANITIZE_OPTS);
}

async function savePage(db, url) {
  if (!isHttp(url)) throw new Error('Enter a full http(s) URL');
  let feed = db.feeds.find((f) => f.id === SAVED_FEED_ID);
  if (!feed) { feed = savedFeed(); db.feeds.push(feed); }
  const { html, finalUrl } = await extract.fetchPage(fetchText, url);
  let r;
  try { r = extract.readable(html, finalUrl, SANITIZE_OPTS); } catch { r = { title: extract.pageTitle(html), html: '', text: '', byline: null, image: null }; }
  const a = baseArticle(feed, {
    id: 'a_' + sha1('saved|' + url).slice(0, 20),
    title: r.title || extract.pageTitle(html) || url,
    link: url,
    author: r.byline,
    published: new Date().toISOString(),
    summary: (r.excerpt || r.text || '').slice(0, 600),
    content: r.html,
    fullContent: r.html || null,
    image: r.image,
    readLater: true,
  });
  rules.apply(db.settings, a, feed, {}, true);
  db.articles[a.id] = a;
  return a;
}

// ---- Discover new feeds -----------------------------------------------------
// Public Feedly search (no account needed), plus matches from the built-in
// catalogue, so the search bar can suggest new RSS feeds. Results are cached
// briefly and only the query (never a user-supplied URL) is sent to Feedly.
const DISCOVER_TTL = 10 * 60000;
const discoverCache = new Map();

const cleanDiscoverText = (s, max) => String(s || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/[\u0000-\u001f\s]+/g, ' ')
  .trim()
  .slice(0, max);

function normalizeDiscoverItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let u;
  try { u = new URL(String(raw.url || raw.feedId || '').trim().replace(/^feed\//i, '')); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const url = u.href;
  const title = cleanDiscoverText(raw.title, 140) || u.hostname.replace(/^www\./i, '');
  let website = '';
  try { const w = new URL(String(raw.website || '')); if (/^https?:$/.test(w.protocol)) website = w.href; } catch {}
  let icon = '';
  try { const ic = new URL(String(raw.iconUrl || '')); if (/^https?:$/.test(ic.protocol)) icon = ic.href; } catch {}
  const topics = [...new Set([...(Array.isArray(raw.topics) ? raw.topics : []), ...(Array.isArray(raw.deliciousTags) ? raw.deliciousTags : [])]
    .map((t) => cleanDiscoverText(t, 24)).filter(Boolean))].slice(0, 3);
  const subs = Number(raw.subscribers);
  return {
    title,
    url,
    website,
    description: cleanDiscoverText(raw.description, 180),
    subscribers: Number.isFinite(subs) && subs > 0 ? Math.round(subs) : 0,
    topics,
    icon,
    source: raw.source === 'catalogue' ? 'catalogue' : 'feedly',
  };
}

async function fetchFeedlyFeeds(query, count = 20) {
  const r = await fetch(`https://cloud.feedly.com/v3/search/feeds?query=${encodeURIComponent(query)}&count=${count}`, {
    headers: { Accept: 'application/json', 'User-Agent': UA() },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Feedly search returned HTTP ${r.status}`);
  const data = await r.json();
  return Array.isArray(data.results) ? data.results : [];
}

async function discoverFeeds(query, { fetcher = fetchFeedlyFeeds, useCache = true } = {}) {
  const q = String(query || '').trim().slice(0, 100);
  if (q.length < 2) return [];
  const key = q.toLowerCase();
  const now = Date.now();
  const hit = useCache ? discoverCache.get(key) : null;
  if (hit && now - hit.at < DISCOVER_TTL) return hit.feeds;

  const local = CATALOG
    .filter((c) => c.title.toLowerCase().includes(key) || c.url.toLowerCase().includes(key) || (c.category || '').toLowerCase().includes(key))
    .map((c) => normalizeDiscoverItem({ title: c.title, url: c.url, topics: [c.category], source: 'catalogue' }))
    .filter(Boolean);
  let remote = [], failed = null;
  try {
    const results = await fetcher(q);
    remote = (Array.isArray(results) ? results : []).map(normalizeDiscoverItem).filter(Boolean);
  } catch (e) { failed = e; }
  if (failed && !local.length) {
    const err = new Error('Feed search is unavailable right now. Please try again.');
    err.status = 502;
    throw err;
  }

  const seen = new Set(), found = [];
  for (const f of [...local, ...remote]) {
    const k = f.url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    found.push(f);
    if (found.length >= 25) break;
  }
  if (!failed && useCache) {
    if (discoverCache.size >= 60) for (const [k, v] of discoverCache) if (now - v.at >= DISCOVER_TTL) discoverCache.delete(k);
    if (discoverCache.size >= 60) discoverCache.delete(discoverCache.keys().next().value);
    discoverCache.set(key, { at: now, feeds: found });
  }
  return found;
}

module.exports = {
  CATALOG, LOCALES, SAVED_FEED_ID,
  defaultFeeds, savedFeed, makeFeed, searchUrl, parseUrlList, socialUrl,
  parseUrl, refreshFeeds, prune, toText, feedIdFor,
  loadFull, savePage,
  previewWebFeed,
  discoverFeeds, normalizeDiscoverItem, fetchFeedlyFeeds,
};
