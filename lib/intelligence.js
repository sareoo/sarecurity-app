// Article intelligence: group similar articles locally, then ask AI for one combined
// headline + summary per group. Shared by the Article intelligence page (all articles)
// and optional digest emails (articles in the digest).
const ai = require('./ai');

const INTEL_MAX_ARTICLES = 180;
const INTEL_MAX_STORIES = 30;
const INTEL_STOP = new Set(('a an and are as at be been but by can could did do does for from had has have how in into is it its may might more most new no not of on or our out over said say says she should so some such than that the their them then there these they this those to too under up use used using was we were what when where which who will with would you your also after before about against between during through while report reports news article articles security critical high medium low vulnerability vulnerabilities flaw flaws patch patches update updates attack attacks attacker attackers exploit exploited exploitation issue issues fix fixes fixed bug bugs via vs year years').split(/\s+/));

function intelTokens(a) {
  const an = a.ai || {};
  const mentions = an.mentions ? Object.values(an.mentions).flat().join(' ') : '';
  const text = [a.title || '', (a.tags || []).join(' '), (an.tags || []).join(' '), mentions, an.summary || '', a.summary || ''].join(' ').toLowerCase();
  const out = new Set();
  for (const m of text.matchAll(/[a-z0-9]+/g)) {
    const w = m[0];
    if (w.length < 3 || /^\d+$/.test(w) || INTEL_STOP.has(w)) continue;
    out.add(w);
    if (out.size >= 36) break;
  }
  return out;
}

function intelCves(a) {
  const an = a.ai || {};
  const text = [a.title || '', a.summary || '', an.summary || '', (an.cves || []).join(' ')].join(' ');
  return new Set((text.match(/\bCVE-\d{4}-\d{4,7}\b/gi) || []).map((x) => x.toUpperCase()));
}

function intelPrep(a) {
  return {
    a,
    tokens: intelTokens(a),
    cves: intelCves(a),
    alerts: new Set((a.matches || []).map((x) => String(x).toLowerCase())),
  };
}

function intelSimilarity(x, y) {
  const [small, big] = x.tokens.size <= y.tokens.size ? [x, y] : [y, x];
  let common = 0;
  for (const t of small.tokens) if (big.tokens.has(t)) common++;
  if (!common) return 0;
  let sharedCve = 0, sharedAlert = 0;
  for (const c of x.cves) if (y.cves.has(c)) sharedCve++;
  for (const n of x.alerts) if (y.alerts.has(n)) sharedAlert++;
  const min = Math.max(1, Math.min(x.tokens.size, y.tokens.size));
  return common / min + Math.min(0.3, sharedAlert * 0.15) + Math.min(0.3, sharedCve * 0.25);
}

function buildClusters(articles) {
  const clusters = [];
  for (const a of articles.slice(0, INTEL_MAX_ARTICLES)) {
    const cur = intelPrep(a);
    let best = null, bestScore = 0;
    for (const cl of clusters) {
      if (cl.members.length >= 8) continue;
      for (const m of cl.members) {
        const score = intelSimilarity(cur, m);
        if (score > bestScore) { bestScore = score; best = cl; }
      }
    }
    if (best && bestScore >= 0.34) best.members.push(cur);
    else clusters.push({ members: [cur] });
  }
  const shaped = clusters.map((cl) => {
    const members = cl.members.map((m) => m.a).sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
    const alerts = [...new Set(members.flatMap((a) => a.matches || []))];
    const newest = Date.parse(members[0] && members[0].published) || 0;
    return { articles: members, alerts, newest };
  });
  const byNewest = (a, b) => (b.newest - a.newest) || (b.articles.length - a.articles.length);
  const multi = shaped.filter((c) => c.articles.length > 1).sort(byNewest);
  const alertSingles = shaped.filter((c) => c.articles.length === 1 && c.alerts.length).sort(byNewest);
  const singles = shaped.filter((c) => c.articles.length === 1 && !c.alerts.length).sort(byNewest);
  return [...multi, ...alertSingles, ...singles].slice(0, INTEL_MAX_STORIES).map((c, i) => ({ id: 's' + (i + 1), ...c }));
}

function storyId(ids) {
  return 'st_' + require('crypto').createHash('sha1').update([...ids].sort().join('|')).digest('hex').slice(0, 10);
}

// Build combined headlines for every cluster. Throws a 400-style error when the model
// returns nothing usable; callers decide whether to cache, email or just warn.
async function generateStories(cfg, source) {
  const all = [...source].sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
  if (!all.length) throw Object.assign(new Error('No articles in All articles yet'), { status: 400 });
  const picked = buildClusters(all);
  const payload = picked.map((c) => ({
    id: c.id, alerts: c.alerts,
    articles: c.articles.slice(0, 8).map((a) => ({
      title: a.title, feedTitle: a.feedTitle, published: a.published, summary: ((a.ai && a.ai.summary) || a.summary || '').slice(0, 320),
      severity: a.ai ? a.ai.severity : null, alerts: a.matches || [],
    })),
  }));
  const result = await ai.intelligence(cfg, payload);
  const byId = new Map((result.stories || []).map((s) => [String(s.id), s]));
  if (!byId.size) throw Object.assign(new Error('AI did not return usable story titles. Try again.'), { status: 400 });
  const at = new Date().toISOString();
  const stories = picked.map((c) => {
    const got = byId.get(String(c.id)) || {};
    const first = c.articles[0];
    const ids = c.articles.map((a) => a.id);
    const title = String(got.title || '').trim().slice(0, 180) || String(first.title || 'Untitled story').slice(0, 180);
    const summary = String(got.summary || '').trim().slice(0, 500) || String((first.ai && first.ai.summary) || first.summary || '').trim().slice(0, 500);
    return { id: storyId(ids), title, summary, articleIds: ids, alerts: c.alerts.slice(0, 20) };
  });
  return {
    at, model: result.model || null, provider: result.provider || null, providerLabel: result.providerLabel || null,
    articleCount: picked.reduce((n, c) => n + c.articles.length, 0), sourceArticles: all.length, stories,
  };
}

module.exports = { INTEL_MAX_ARTICLES, INTEL_MAX_STORIES, buildClusters, storyId, generateStories };
