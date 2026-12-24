// Rules, mute filters and duplicate detection, applied to articles at ingest time.
const crypto = require('crypto');

const lc = (s) => String(s || '').toLowerCase();

function textOf(a, field) {
  if (field === 'title') return lc(a.title);
  return lc(`${a.title} ${a.summary} ${a.author || ''}`);
}

function dupKey(a, feed) {
  let t = String(a.title || '');
  if (feed && feed.type === 'search') t = t.replace(/\s+-\s+[^-]{2,60}$/, ''); // Google/Bing " - Source"
  return lc(t).replace(/[^a-z0-9]+/g, ' ').trim();
}

function newRuleId() {
  return 'r_' + crypto.randomBytes(5).toString('hex');
}

function ruleMatches(rule, a, feed) {
  if (!rule.enabled || !rule.terms || !rule.terms.length) return false;
  if (rule.feedId && rule.feedId !== a.feedId) return false;
  if (rule.category && (!feed || (feed.category || 'Uncategorized') !== rule.category)) return false;
  const hay = textOf(a, rule.field);
  const has = (t) => t && hay.includes(lc(t));
  if (rule.exclude && rule.exclude.some(has)) return false;
  return rule.mode === 'all' ? rule.terms.every(has) : rule.terms.some(has);
}

// Names that count as an alert for a delivery channel ('email' | 'desktop').
// Legacy email keywords always count.
function alertNames(settings, channel) {
  const s = new Set(settings.email.keywords || []);
  for (const r of settings.rules || []) {
    if (r.enabled && r.actions && r.actions.alert && (!channel || r.actions[channel] !== false)) s.add(r.name);
  }
  return s;
}

// Mutates `a`. `ctx.dupes` is a Set of existing duplicate keys (optional).
// `initial` = true on first ingest; rule actions that change read state only apply then.
function apply(settings, a, feed, ctx = {}, initial = true) {
  const kw = settings.email.keywords || [];
  const hay = textOf(a, 'any');
  const matches = new Set(kw.filter((k) => k && hay.includes(lc(k))));
  let hidden = false;

  for (const m of settings.filters.mute || []) if (m && hay.includes(lc(m))) hidden = true;

  for (const r of settings.rules || []) {
    if (!ruleMatches(r, a, feed)) continue;
    const act = r.actions || {};
    if (act.tag) a.tags = [...new Set([...(a.tags || []), act.tag])];
    if (act.alert) matches.add(r.name || 'rule');
    if (act.hide) hidden = true;
    if (initial) {
      if (act.star) a.starred = true;
      if (act.readLater) a.readLater = true;
      if (act.markRead) a.read = true;
    }
  }

  if (settings.filters.dedupe && ctx.dupes && feed && feed.type !== 'monitor' && feed.type !== 'saved') {
    const k = dupKey(a, feed);
    if (k.length > 12) {
      if (ctx.dupes.has(k)) { hidden = true; a.duplicate = true; } else ctx.dupes.add(k);
    }
  }

  a.matches = [...matches];
  a.hidden = !!a.hiddenManual || (hidden && !a.starred);
  return a;
}

function dupeIndex(db) {
  const feedsById = Object.fromEntries(db.feeds.map((f) => [f.id, f]));
  const s = new Set();
  for (const a of Object.values(db.articles)) if (!a.hidden) s.add(dupKey(a, feedsById[a.feedId]));
  return s;
}

function sanitizeRule(r) {
  const str = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\n,]/)).map((t) => str(t, 100)).filter(Boolean).slice(0, 50);
  const terms = list(r.terms);
  const a = r.actions || {};
  return {
    id: /^r_[a-f0-9]{10}$/.test(r.id) ? r.id : newRuleId(),
    name: str(r.name, 80) || terms[0] || 'Rule',
    enabled: r.enabled !== false,
    field: r.field === 'title' ? 'title' : 'any',
    mode: r.mode === 'all' ? 'all' : 'any',
    terms,
    exclude: list(r.exclude),
    category: str(r.category, 100) || null,
    feedId: str(r.feedId, 40) || null,
    color: /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : null,
    actions: {
      tag: str(a.tag, 40).toLowerCase() || null,
      star: !!a.star,
      readLater: !!a.readLater,
      markRead: !!a.markRead,
      alert: !!a.alert,
      email: a.email !== false,
      desktop: a.desktop !== false,
      hide: !!a.hide,
    },
  };
}

// Sanitise a list of rules and make names unique (names identify alerts in article.matches).
function sanitizeRules(list) {
  const seen = new Set();
  return list.slice(0, 200).map((r) => {
    const s = sanitizeRule(r);
    let n = s.name, i = 2;
    while (seen.has(n.toLowerCase())) n = `${s.name} (${i++})`;
    s.name = n;
    seen.add(n.toLowerCase());
    return s;
  });
}

module.exports = { apply, dupeIndex, sanitizeRule, sanitizeRules, alertNames, ruleMatches };
