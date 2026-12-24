// CVE tracker: pulls recent NVD CVEs and the CISA Known Exploited Vulnerabilities (KEV)
// catalogue, merges them into one searchable list, and derives dashboard statistics.
// Data is shared by the whole team and cached in DATA_DIR/cve-cache.json.
const fs = require('fs');
const path = require('path');
const store = require('./store');

const CVE_ID = /^CVE-\d{4}-\d{4,7}$/;
const SEVERITIES = ['Critical', 'High', 'Medium', 'Low', 'Unknown'];
const SEV_RANK = { Critical: 0, High: 1, Medium: 2, Low: 3, Unknown: 4 };
const ENV = () => process.env;

const dataDir = () => ENV().DATA_DIR || store.DATA_DIR || path.join(__dirname, '..', 'data');
const cacheFile = () => ENV().CVE_CACHE_FILE || path.join(dataDir(), 'cve-cache.json');
const nvdUrl = () => ENV().CVE_NVD_URL || 'https://services.nvd.nist.gov/rest/json/cves/2.0';
const kevUrl = () => ENV().CVE_KEV_URL || 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const ttlMs = () => Number(ENV().CVE_TTL_MS) || 6 * 3600 * 1000;
const retryMs = () => Number(ENV().CVE_RETRY_MS) || 5 * 60 * 1000;
const nvdDays = () => Math.max(1, Math.min(120, Number(ENV().CVE_NVD_DAYS) || 30));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const str = (v, n = 500) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const cap = (s) => String(s || '').replace(/\b\w/g, (c) => c.toUpperCase());

function isoOrNull(v) {
  if (!v) return null;
  let s = String(v).trim();
  // NVD returns timestamps without a timezone suffix (e.g. 2026-12-01T00:17:11.667); treat them as UTC.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s += 'Z';
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
function dateOnly(v) {
  const d = isoOrNull(v);
  return d ? d.slice(0, 10) : '';
}
const sevFromScore = (score) => {
  const n = Number(score);
  if (!Number.isFinite(n)) return 'Unknown';
  if (n >= 9) return 'Critical';
  if (n >= 7) return 'High';
  if (n >= 4) return 'Medium';
  if (n > 0) return 'Low';
  return 'Unknown';
};
const cleanSeverity = (s, score) => {
  const m = { critical: 'Critical', high: 'High', medium: 'Medium', moderate: 'Medium', low: 'Low' }[String(s || '').toLowerCase()];
  if (m) return m;
  return score != null && Number.isFinite(Number(score)) ? sevFromScore(score) : 'Unknown';
};

function decodeCpe(s) {
  try { return decodeURIComponent(String(s || '')).replace(/_/g, ' '); } catch { return String(s || '').replace(/_/g, ' '); }
}

// ---- Normalisers -----------------------------------------------------------
function normalizeNvd(vuln) {
  const c = (vuln && vuln.cve) || vuln || {};
  const id = String(c.id || '').toUpperCase();
  if (!CVE_ID.test(id)) return null;
  const desc = (c.descriptions || []).find((d) => d && d.lang === 'en') || (c.descriptions || [])[0] || {};
  const metrics = c.metrics || {};
  let metric = null, metricKey = '';
  for (const k of ['cvssMetricV40', 'cvssMetricV31', 'cvssMetricV30', 'cvssMetricV2']) {
    const arr = metrics[k];
    if (Array.isArray(arr) && arr.length) {
      metric = arr.find((m) => m && m.type === 'Primary') || arr[0];
      metricKey = k;
      break;
    }
  }
  const cd = (metric && metric.cvssData) || {};
  const score = Number.isFinite(Number(cd.baseScore)) ? Number(cd.baseScore) : null;
  const severity = cleanSeverity(cd.baseSeverity || (metric && metric.baseSeverity), score);
  const cwes = [];
  for (const w of c.weaknesses || []) for (const d of (w && w.description) || []) {
    const val = String((d && d.value) || '').toUpperCase();
    if (/^CWE-\d+$/.test(val) && !cwes.includes(val)) cwes.push(val);
  }
  const affected = [], vendors = [], products = [];
  for (const cfg of c.configurations || []) for (const node of (cfg && cfg.nodes) || []) for (const m of (node && node.cpeMatch) || []) {
    if (m && m.vulnerable === false) continue;
    const parts = String((m && m.criteria) || '').split(':');
    if (parts.length < 5) continue;
    const vendor = cap(decodeCpe(parts[3])), product = cap(decodeCpe(parts[4]));
    if (!vendor || vendor === '*' || vendor === '-') continue;
    if (!vendors.includes(vendor)) vendors.push(vendor);
    const prod = product && product !== '*' && product !== '-' ? product : '';
    if (prod && !products.includes(prod)) products.push(prod);
    const label = (vendor + ' ' + prod).trim();
    if (label && !affected.includes(label)) affected.push(label);
  }
  const refs = [];
  for (const r of c.references || []) {
    const u = String((r && r.url) || '');
    if (/^https?:\/\//i.test(u) && !refs.includes(u)) refs.push(u);
    if (refs.length >= 8) break;
  }
  const mv = metricKey.replace('cvssMetric', '');
  const metricVersion = mv ? (mv === 'V2' ? '2.0' : mv.replace(/^V(\d)(\d)$/, '$1.$2')) : null;
  return {
    id,
    description: str(desc.value, 3000) || 'No description available.',
    published: isoOrNull(c.published) || new Date().toISOString(),
    modified: isoOrNull(c.lastModified),
    status: str(c.vulnStatus, 60),
    severity, score,
    metricVersion,
    vector: str(cd.vectorString, 160),
    vendor: vendors[0] || '',
    product: products[0] || '',
    affected: affected.slice(0, 12),
    cwes: cwes.slice(0, 8),
    references: refs,
    url: `https://nvd.nist.gov/vuln/detail/${id}`,
    kev: false, kevAdded: null, kevDue: null, kevName: '', kevAction: '', ransomware: false, kevNotes: '',
    kevVendor: '', kevProduct: '',
    source: 'nvd',
  };
}

function normalizeKev(v) {
  const id = String((v && (v.cveID || v.cveId || v.id)) || '').toUpperCase();
  if (!CVE_ID.test(id)) return null;
  const added = dateOnly(v.dateAdded);
  const cwes = (Array.isArray(v.cwes) ? v.cwes : []).map((x) => String(x || '').toUpperCase()).filter((x) => /^CWE-\d+$/.test(x));
  const vendor = str(v.vendorProject, 120), product = str(v.product, 160);
  return {
    id,
    description: str(v.shortDescription || v.vulnerabilityName || v.name, 3000) || 'No description available.',
    published: added ? `${added}T00:00:00.000Z` : new Date().toISOString(),
    modified: null,
    status: 'Known exploited (CISA KEV)',
    severity: 'Unknown', score: null, metricVersion: null, vector: '',
    vendor, product, affected: vendor || product ? [`${vendor} ${product}`.trim()] : [],
    cwes: cwes.slice(0, 8),
    references: [],
    url: `https://nvd.nist.gov/vuln/detail/${id}`,
    kev: true,
    kevAdded: added || null,
    kevDue: dateOnly(v.dueDate) || null,
    kevName: str(v.vulnerabilityName || v.name, 300),
    kevAction: str(v.requiredAction, 600),
    ransomware: /^known$/i.test(String(v.knownRansomwareCampaignUse || '').trim()),
    kevNotes: str(v.notes, 600),
    kevVendor: vendor, kevProduct: product,
    source: 'kev',
  };
}

// Merge the NVD and KEV lists by CVE ID. KEV entries not in the NVD window are kept.
function merge(nvdItems, kevItems) {
  const map = new Map();
  for (const n of nvdItems || []) if (n && n.id) map.set(n.id, { ...n });
  for (const k of kevItems || []) {
    if (!k || !k.id) continue;
    const cur = map.get(k.id);
    if (cur) {
      cur.kev = true;
      cur.kevAdded = k.kevAdded; cur.kevDue = k.kevDue; cur.kevName = k.kevName; cur.kevAction = k.kevAction;
      cur.ransomware = k.ransomware; cur.kevNotes = k.kevNotes; cur.kevVendor = k.kevVendor; cur.kevProduct = k.kevProduct;
      const extra = [];
      if (k.kevVendor || k.kevProduct) extra.push(`${k.kevVendor} ${k.kevProduct}`.trim());
      for (const a of [...extra, ...(k.cwes || [])]) {
        if (a && /^CWE-/.test(a)) { if (!cur.cwes.includes(a)) cur.cwes.push(a); } else if (a && !cur.affected.includes(a)) cur.affected.push(a);
      }
      if (!cur.cwes.length && k.cwes.length) cur.cwes = k.cwes;
      const kv = k.kevVendor || '', kp = k.kevProduct || '';
      if (kv) cur.vendor = kv;
      if (kp) cur.product = kp;
      cur.affected = cur.affected.slice(0, 12);
      cur.source = 'nvd+kev';
    } else {
      map.set(k.id, { ...k, affected: [...(k.affected || [])], cwes: [...(k.cwes || [])], references: [...(k.references || [])] });
    }
  }
  return [...map.values()].sort((a, b) => String(b.published).localeCompare(String(a.published)) || a.id.localeCompare(b.id));
}

// ---- Statistics ------------------------------------------------------------
function top(obj, n = 10) {
  return Object.entries(obj).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n).map(([name, count]) => ({ name, count }));
}
function computeStats(items, sources) {
  const now = Date.now(), DAY = 86400000;
  const sev = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  const vendors = {}, products = {}, cwes = {};
  const months = [];
  const monthIdx = {};
  const d0 = new Date();
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(d0.getFullYear(), d0.getMonth() - i, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    monthIdx[key] = months.length;
    months.push({ key, label: dt.toLocaleDateString('en-GB', { month: 'short' }), count: 0 });
  }
  let kev = 0, ransomware = 0, last7 = 0, last30 = 0, kevLast30 = 0;
  const recentKev = [], recentCritical = [];
  const pub30Names = ['Low', 'Medium', 'High', 'Critical'];
  const pub30 = Object.fromEntries(pub30Names.map((name) => [name, { nvd: 0, kev: 0 }]));
  for (const c of items || []) {
    const s = SEVERITIES.includes(c.severity) ? c.severity : 'Unknown';
    sev[s]++;
    const t = Date.parse(c.published) || 0;
    if (now - t <= 7 * DAY) last7++;
    if (now - t <= 30 * DAY) {
      last30++;
      if (pub30[s]) {
        if (c.source === 'nvd' || c.source === 'nvd+kev') pub30[s].nvd++;
        if (c.kev) pub30[s].kev++;
      }
    }
    const v = c.kevVendor || c.vendor;
    const p = c.kevProduct || c.product;
    if (c.kev) {
      kev++;
      if (c.ransomware) ransomware++;
      recentKev.push(c);
      if (c.kevAdded) {
        const kt = Date.parse(c.kevAdded + 'T00:00:00Z');
        if (now - kt <= 30 * DAY) kevLast30++;
        const key = c.kevAdded.slice(0, 7);
        if (monthIdx[key] !== undefined) months[monthIdx[key]].count++;
      }
    }
    if (v && (c.kev || c.affected.length)) vendors[v] = (vendors[v] || 0) + 1;
    if (p && (c.kev || c.affected.length)) products[`${v ? v + ' ' : ''}${p}`.trim()] = (products[`${v ? v + ' ' : ''}${p}`.trim()] || 0) + 1;
    for (const w of c.cwes || []) cwes[w] = (cwes[w] || 0) + 1;
    if (!c.kev && (s === 'Critical' || s === 'High')) recentCritical.push(c);
  }
  recentKev.sort((a, b) => String(b.kevAdded || '').localeCompare(String(a.kevAdded || '')) || String(b.published).localeCompare(String(a.published)));
  recentCritical.sort((a, b) => String(b.published).localeCompare(String(a.published)));
  const brief = (c) => ({
    id: c.id, severity: c.severity, score: c.score, published: c.published, kev: c.kev, ransomware: c.ransomware,
    kevAdded: c.kevAdded, vendor: c.kevVendor || c.vendor, product: c.kevProduct || c.product,
    description: c.description, url: c.url,
  });
  return {
    totals: {
      all: (items || []).length, kev, ransomware, last7, last30, kevLast30,
      critical: sev.Critical, high: sev.High, medium: sev.Medium, low: sev.Low, unknown: sev.Unknown,
    },
    severity: SEVERITIES.map((name) => ({ name, count: sev[name] })),
    published30: {
      days: 30,
      severities: pub30Names.map((name) => ({ name, nvd: pub30[name].nvd, kev: pub30[name].kev })),
    },
    months,
    vendors: top(vendors, 10),
    products: top(products, 10),
    cwes: top(cwes, 10),
    recentKev: recentKev.slice(0, 10).map(brief),
    recentCritical: recentCritical.slice(0, 8).map(brief),
    sources: sources || {},
    updatedAt: state.updatedAt || null,
  };
}

// ---- Cache & state ---------------------------------------------------------
let state = { loaded: false, items: [], stats: null, sources: {}, updatedAt: null, nvd: [], kev: [], lastAttemptAt: 0, loadedFrom: null };
let refreshing = null;
const isTestEnv = () => !!(ENV().CVE_TEST || ENV().CVE_CACHE_FILE || ENV().CVE_NVD_URL || ENV().CVE_KEV_URL);

function load() {
  if (state.loaded) return state;
  state.loaded = true;
  try {
    const file = cacheFile();
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object') {
        state.nvd = Array.isArray(raw.nvd) ? raw.nvd : [];
        state.kev = Array.isArray(raw.kev) ? raw.kev : [];
        state.sources = raw.sources && typeof raw.sources === 'object' ? raw.sources : {};
        state.updatedAt = raw.updatedAt || null;
        state.lastAttemptAt = Date.parse(raw.lastAttemptAt || '') || 0;
        state.loadedFrom = file;
        rebuild();
      }
    }
  } catch (e) {
    console.warn('[cves] cache unreadable, starting empty:', e.message);
    state.nvd = []; state.kev = []; state.sources = {};
  }
  return state;
}

function rebuild() {
  state.items = merge(state.nvd, state.kev);
  state.stats = computeStats(state.items, state.sources);
  state.byId = new Map(state.items.map((c) => [c.id, c]));
}

function saveState() {
  const file = cacheFile();
  const payload = {
    version: 1, updatedAt: state.updatedAt, lastAttemptAt: state.lastAttemptAt ? new Date(state.lastAttemptAt).toISOString() : null,
    sources: state.sources, nvd: state.nvd, kev: state.kev,
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(payload));
    fs.renameSync(tmp, file);
  } catch (e) { console.warn('[cves] could not write cache:', e.message); }
}

function sourceStale(src, now) {
  if (!src || !src.fetchedAt) return true;
  return now - Date.parse(src.fetchedAt) >= ttlMs();
}
function needsRefresh() {
  load();
  const now = Date.now();
  return sourceStale(state.sources.nvd, now) || sourceStale(state.sources.kev, now);
}

// ---- Fetching --------------------------------------------------------------
async function getJson(url, headers = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': `Mozilla/5.0 (compatible; ${store.appSlug()}/${require('../package.json').version}; CVE tracker)`,
        ...headers,
      },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
    return await res.json();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('Request timed out');
    throw e;
  } finally { clearTimeout(timer); }
}

async function fetchKevList() {
  const data = await getJson(kevUrl());
  const arr = Array.isArray(data && data.vulnerabilities) ? data.vulnerabilities : Array.isArray(data) ? data : [];
  if (!arr.length) throw new Error('KEV feed had no vulnerabilities');
  const out = [], seen = new Set();
  for (const v of arr) { const k = normalizeKev(v); if (k && !seen.has(k.id)) { seen.add(k.id); out.push(k); } }
  return out;
}

async function fetchNvdList() {
  const days = nvdDays();
  const end = new Date(), start = new Date(end.getTime() - days * 86400000);
  const base = new URL(nvdUrl());
  if (!base.searchParams.has('pubStartDate')) base.searchParams.set('pubStartDate', start.toISOString());
  if (!base.searchParams.has('pubEndDate')) base.searchParams.set('pubEndDate', end.toISOString());
  const host = base.hostname.toLowerCase();
  const isRealNvd = host === 'nvd.nist.gov' || host.endsWith('.nvd.nist.gov');
  // Only send the NVD API key to nvd.nist.gov itself (never to a custom mirror).
  const headers = ENV().NVD_API_KEY && isRealNvd ? { apiKey: ENV().NVD_API_KEY } : {};
  const pause = async () => { if (isRealNvd && !ENV().NVD_API_KEY) await sleep(6500); }; // 5 requests / 30s without a key
  const pageUrl = (startIndex, perPage) => {
    const u = new URL(base.toString());
    u.searchParams.set('resultsPerPage', String(perPage));
    u.searchParams.set('startIndex', String(startIndex));
    return u.toString();
  };
  const pageSize = 2000, maxItems = Math.max(1, Number(ENV().CVE_NVD_MAX) || 8000);
  const out = [], seen = new Set();
  const add = (vulns) => {
    for (const v of vulns || []) { const c = normalizeNvd(v); if (c && !seen.has(c.id)) { seen.add(c.id); out.push(c); } }
  };
  // Probe the total first: NVD sorts oldest first, so to get the newest entries we start
  // near the end of the result set (keeping at most maxItems of the most recent CVEs).
  const probe = await getJson(pageUrl(0, 1), headers);
  const total = Math.max(0, Number(probe && probe.totalResults) || 0);
  const probeVulns = Array.isArray(probe && probe.vulnerabilities) ? probe.vulnerabilities : [];
  const want = Math.min(total, maxItems);
  let index = Math.max(0, total - want);
  if (total <= maxItems) {
    // The whole window fits: include the probe entry and scan the remainder.
    add(probeVulns);
    if (total <= probeVulns.length) index = total; // the probe returned everything (small result set)
    else if (index === 0) index = probeVulns.length; // scan from after the probe entry
  }
  // When there are more CVEs than maxItems, the probe is the oldest entry and is not part of the newest window.
  let needPause = true; // the probe was already a request
  while (index < total) {
    if (needPause) await pause();
    const perPage = Math.min(pageSize, total - index);
    const data = await getJson(pageUrl(index, perPage), headers);
    const vulns = Array.isArray(data && data.vulnerabilities) ? data.vulnerabilities : [];
    add(vulns);
    if (!vulns.length) break;
    index += vulns.length;
    needPause = true;
  }
  if (!out.length) throw new Error('NVD returned no CVEs in the window');
  return out;
}
function markSource(name, ok, count, error) {
  const prev = state.sources[name] || {};
  state.sources[name] = {
    ok, count: ok ? count : (prev.count || 0),
    fetchedAt: ok ? new Date().toISOString() : (prev.fetchedAt || null),
    error: ok ? null : String(error && error.message || error).slice(0, 300),
  };
}

async function doRefresh(force) {
  load();
  const now = Date.now();
  if (!force) {
    if (!needsRefresh()) return { refreshed: false, items: state.items.length };
    if (state.lastAttemptAt && now - state.lastAttemptAt < retryMs()) return { refreshed: false, throttled: true, items: state.items.length };
  }
  state.lastAttemptAt = now;
  const [kevRes, nvdRes] = await Promise.allSettled([fetchKevList(), fetchNvdList()]);
  let okCount = 0;
  if (kevRes.status === 'fulfilled') { state.kev = kevRes.value; markSource('kev', true, state.kev.length); okCount++; }
  else markSource('kev', false, 0, kevRes.reason);
  if (nvdRes.status === 'fulfilled') { state.nvd = nvdRes.value; markSource('nvd', true, state.nvd.length); okCount++; }
  else markSource('nvd', false, 0, nvdRes.reason);
  if (okCount) state.updatedAt = new Date().toISOString();
  rebuild();
  if (okCount || !fs.existsSync(cacheFile())) saveState();
  const errs = [];
  if (kevRes.status === 'rejected') errs.push('CISA KEV: ' + String(kevRes.reason && kevRes.reason.message || kevRes.reason).slice(0, 160));
  if (nvdRes.status === 'rejected') errs.push('NVD: ' + String(nvdRes.reason && nvdRes.reason.message || nvdRes.reason).slice(0, 160));
  return { refreshed: okCount > 0, partial: okCount === 1, updatedAt: state.updatedAt, sources: state.sources, items: state.items.length, errors: errs };
}

function refresh(opts = {}) {
  if (refreshing) return refreshing;
  refreshing = doRefresh(!!opts.force).catch((e) => {
    console.warn('[cves] refresh failed:', e.message);
    return { refreshed: false, errors: [e.message], sources: state.sources, items: state.items.length };
  }).finally(() => { refreshing = null; });
  return refreshing;
}

// Start a background refresh when the cached data is stale (never blocks the caller).
function kick() {
  try {
    load();
    if (refreshing) return true;
    if (!needsRefresh()) return false;
    if (state.lastAttemptAt && Date.now() - state.lastAttemptAt < retryMs()) return false;
    refresh().catch(() => {});
    return true;
  } catch { return false; }
}

function whenIdle() { return refreshing || Promise.resolve(null); }

// ---- Queries & public views -------------------------------------------------
function publicItem(c, full = false) {
  const base = {
    id: c.id, description: c.description, published: c.published, modified: c.modified, severity: c.severity, score: c.score,
    vendor: c.kevVendor || c.vendor || '', product: c.kevProduct || c.product || '',
    kev: !!c.kev, kevAdded: c.kevAdded || null, kevDue: c.kevDue || null, ransomware: !!c.ransomware,
    cwes: c.cwes || [], url: c.url || `https://nvd.nist.gov/vuln/detail/${c.id}`, source: c.source,
  };
  if (!full) return base;
  return {
    ...base,
    status: c.status || '', metricVersion: c.metricVersion || '', vector: c.vector || '',
    affected: c.affected || [], references: c.references || [],
    kevName: c.kevName || '', kevAction: c.kevAction || '', kevNotes: c.kevNotes || '',
  };
}

function matches(c, o) {
  if (o.kev && !c.kev) return false;
  if (o.ransomware && !c.ransomware) return false;
  if (o.severity) {
    const wanted = (Array.isArray(o.severity) ? o.severity : String(o.severity).split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (wanted.length && !wanted.includes(String(c.severity || 'Unknown').toLowerCase())) return false;
  }
  if (o.cwe) {
    const cwe = String(o.cwe).toUpperCase();
    if (!(c.cwes || []).some((w) => w.toUpperCase() === cwe)) return false;
  }
  if (o.vendor) {
    const v = String(o.vendor).toLowerCase();
    const list = [c.kevVendor, c.vendor, ...(c.affected || [])].filter(Boolean).map((x) => x.toLowerCase());
    if (!list.some((x) => x === v || x.includes(v))) return false;
  }
  const days = Number(o.days);
  if (Number.isFinite(days) && days > 0) {
    const cutoff = Date.now() - days * 86400000;
    const t = Date.parse(c.published) || 0;
    if (t < cutoff) return false;
  }
  return true;
}

function searchFields(c) {
  return [c.id, c.description, c.vendor, c.kevVendor, c.product, c.kevProduct, c.kevName, c.kevAction, ...(c.affected || []), ...(c.cwes || [])].join(' ').toLowerCase();
}

function query(opts = {}) {
  load();
  const o = opts || {};
  let list = (state.items || []).filter((c) => matches(c, o));
  const q = String(o.q || '').trim().toLowerCase();
  if (q) {
    const tokens = q.split(/\s+/).filter(Boolean).slice(0, 8);
    list = list.filter((c) => { const hay = searchFields(c); return tokens.every((t) => hay.includes(t)); });
  }
  const sort = String(o.sort || 'newest');
  if (sort === 'oldest') list.sort((a, b) => String(a.published).localeCompare(String(b.published)) || a.id.localeCompare(b.id));
  else if (sort === 'severity') list.sort((a, b) => (SEV_RANK[a.severity] ?? 4) - (SEV_RANK[b.severity] ?? 4) || (Number(b.score) || 0) - (Number(a.score) || 0) || String(b.published).localeCompare(String(a.published)));
  else if (sort === 'kev') list.sort((a, b) => (Number(b.kev) - Number(a.kev)) || (Number(b.ransomware) - Number(a.ransomware)) || String(b.kevAdded || b.published).localeCompare(String(a.kevAdded || a.published)));
  else if (sort === 'score') list.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || String(b.published).localeCompare(String(a.published)));
  else list.sort((a, b) => String(b.published).localeCompare(String(a.published)) || a.id.localeCompare(b.id));
  const total = list.length;
  const limit = Math.min(200, Math.max(1, Math.round(Number(o.limit) || 60)));
  const offset = Math.max(0, Math.round(Number(o.offset) || 0));
  return { total, offset, limit, items: list.slice(offset, offset + limit).map((c) => publicItem(c, false)) };
}

function get(id) {
  load();
  const key = String(id || '').toUpperCase();
  if (!CVE_ID.test(key)) return null;
  const c = state.byId.get(key);
  return c ? publicItem(c, true) : null;
}

function summary() {
  load();
  return {
    enabled: true,
    updatedAt: state.updatedAt,
    refreshing: !!refreshing,
    totals: state.stats ? state.stats.totals : null,
    sources: state.sources,
  };
}

function stats() {
  load();
  return { ...(state.stats || computeStats(state.items, state.sources)), updatedAt: state.updatedAt, refreshing: !!refreshing, sources: state.sources };
}

// ---- AI context helpers ------------------------------------------------------
function line(c, withKev = true) {
  const bits = [];
  bits.push(`${c.id}: ${c.severity}${c.score != null ? ` (CVSS ${c.score})` : ''}${c.kev ? ' - CISA KEV' : ''}${c.ransomware ? ', known ransomware use' : ''}${c.published ? `, published ${String(c.published).slice(0, 10)}` : ''}`);
  if (withKev && c.kev) bits.push(`KEV added ${c.kevAdded || '?'}${c.kevDue ? `, due ${c.kevDue}` : ''}${c.kevAction ? `, action: ${c.kevAction.slice(0, 160)}` : ''}`);
  const aff = c.affected && c.affected.length ? c.affected.slice(0, 4).join(', ') : [c.kevVendor, c.kevProduct].filter(Boolean).join(' ');
  if (aff) bits.push(`affected: ${aff}`);
  if (c.cwes && c.cwes.length) bits.push(c.cwes.slice(0, 4).join(', '));
  bits.push(String(c.description || '').slice(0, 260));
  return '- ' + bits.join(' | ');
}

const CVE_RE = /CVE-\d{4}-\d{4,7}/gi;
function idsInText(text) {
  const out = [];
  const s = String(text || '');
  let m; CVE_RE.lastIndex = 0;
  while ((m = CVE_RE.exec(s)) && out.length < 200) { const id = m[0].toUpperCase(); if (!out.includes(id)) out.push(id); }
  return out;
}

// CVE context for a single article: only CVEs explicitly mentioned or AI-extracted.
function contextForArticle(article, max = 8) {
  try {
    load();
    if (!state.items.length || !article) return '';
    const raw = [article.title, article.summary, article.fullContent, article.content, (article.ai && (article.ai.cves || []).join(' ')) || ''].join('\n');
    const ids = idsInText(raw).slice(0, max);
    const found = ids.map((id) => state.byId.get(id)).filter(Boolean);
    if (!found.length) return '';
    return 'Known CVE intelligence from the CVE tracker (use only if relevant; do not invent other CVEs):\n' + found.map((c) => line(c, true)).join('\n');
  } catch { return ''; }
}

// CVE context for a list of articles (briefings, reports, digests): CVEs they mention.
function contextForArticles(articles, max = 12) {
  try {
    load();
    if (!state.items.length || !Array.isArray(articles) || !articles.length) return '';
    const ids = [];
    for (const a of articles.slice(0, 80)) {
      if (!a) continue;
      const raw = [a.title, a.summary, a.ai && (a.ai.cves || []).join(' ')].join(' ');
      for (const id of idsInText(raw)) if (!ids.includes(id) && ids.length < max) ids.push(id);
    }
    const found = ids.map((id) => state.byId.get(id)).filter(Boolean);
    if (!found.length) return '';
    return 'Known CVE intelligence from the CVE tracker (use only if relevant; do not invent other CVEs):\n' + found.map((c) => line(c, true)).join('\n');
  } catch { return ''; }
}

// All actively exploited (KEV) entries as compact context (for CVE briefings).
function contextForList(list, max = 40) {
  return (list || []).slice(0, max).map((c) => line(c, true)).join('\n');
}

// For tests / tooling: reset in-memory state and optionally point to a fresh cache.
function _reset() {
  state = { loaded: false, items: [], stats: null, sources: {}, updatedAt: null, nvd: [], kev: [], lastAttemptAt: 0, loadedFrom: null };
  refreshing = null;
}

module.exports = {
  SEVERITIES, CVE_ID,
  normalizeNvd, normalizeKev, merge, computeStats, query, get, summary, stats,
  refresh, kick, whenIdle, load, _reset,
  contextForArticle, contextForArticles, contextForList, idsInText,
  cacheFile, isTestEnv,
};
