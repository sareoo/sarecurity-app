// Email alerts (instant keyword alerts + daily/weekly digest).
const nodemailer = require('nodemailer');
const store = require('./store');
const ai = require('./ai');
const intel = require('./intelligence');
const aipolicy = require('./aipolicy');
const cves = require('./cves');
const push = require('./push');
const { alertNames } = require('./rules');

// Articles that should go out by email: everything (scope 'all') or those matching an email-enabled alert.
function emailable(settings, list) {
  if (settings.email.scope === 'all') return list;
  const names = alertNames(settings, 'email');
  return list.filter((a) => (a.matches || []).some((m) => names.has(m)));
}

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const validHex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : fallback);
const safeLink = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');

function transport(email) {
  const s = email.smtp;
  if (!s.host) throw new Error('SMTP host is not configured');
  return nodemailer.createTransport({
    host: s.host,
    port: Number(s.port) || 587,
    secure: !!s.secure,
    auth: s.user ? { user: s.user, pass: s.pass } : undefined,
  });
}

// The signed-in person's own address for the current workspace (team mode), if known.
function workspaceEmail() {
  const ws = store.get();
  const u = ws && store.getSystem().users.find((x) => x.id === ws._id);
  return (u && u.email) || '';
}

async function send(email, subject, html, text) {
  const to = email.to || workspaceEmail();
  if (!to) throw new Error('Recipient address is not configured');
  const t = transport(email);
  return t.sendMail({ from: email.from || email.smtp.user, to, subject, html, text });
}

// Send to an explicit address using the team's SMTP server (sign-in and invite emails).
async function sendTo(to, subject, html, text) {
  const sys = store.getSystem();
  if (!sys.smtp.host) throw new Error('The SMTP server is not configured (Settings → Email alerts)');
  const t = transport({ smtp: sys.smtp });
  return t.sendMail({ from: sys.from || sys.smtp.user, to, subject, html, text });
}

const smtpConfigured = () => !!store.getSystem().smtp.host;

const SEV_COLORS = { Critical: '#b91c1c', High: '#c2410c', Medium: '#a16207', Low: '#15803d', Informational: '#475569' };
const DEFAULT_ACCENT = '#2563eb';
const DEFAULT_ALERT_COLOR = '#b91c1c';

// Pick dark or light text for a colour chip depending on the background's brightness.
function contrastText(hex) {
  const c = validHex(hex, DEFAULT_ALERT_COLOR);
  const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? '#111827' : '#ffffff';
}

// Replace {app}, {date} and {count} placeholders in user-customised email text.
function fillTemplate(tpl, vars) {
  return String(tpl == null ? '' : tpl).replace(/\{(app|date|count)\}/gi, (m, k) => String(vars[k.toLowerCase()] ?? m));
}

// Subject, heading, intro and footer for a digest, with placeholders filled in.
function digestParts(e, count, date) {
  const vars = { app: store.appName(), date, count };
  const subject = fillTemplate(e.digestSubject || '[{app}] Daily digest – {count} item(s)', vars).replace(/\s+/g, ' ').trim() || `[${vars.app}] Daily digest`;
  const heading = fillTemplate(e.digestHeading || 'Daily security digest – {date}', vars).replace(/\s+/g, ' ').trim() || 'Daily security digest';
  return {
    subject: subject.slice(0, 300),
    heading: heading.slice(0, 300),
    intro: fillTemplate(e.digestIntro || '', vars).trim().slice(0, 2000),
    footer: fillTemplate(e.digestFooter || '', vars).trim().slice(0, 2000),
  };
}

// AI output is Markdown, which most email clients do not render. Convert the digest
// briefing to email-safe HTML with inline styles only. All source text is escaped;
// raw HTML from the model is shown as text, and links are limited to http(s).
function markdownToHtml(md, opts = {}) {
  const accent = opts.accent || DEFAULT_ACCENT;
  const items = Array.isArray(opts.items) ? opts.items : [];
  const linkStyle = `color:${accent};text-decoration:underline`;
  const codeStyle = 'font-family:Consolas,Menlo,monospace;font-size:12px;background:#e5e7eb;border-radius:3px;padding:1px 4px';
  const inline = (s) => {
    const codes = [];
    let t = esc(s).replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    t = t
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*(?!\s)([^*]+?)\*(?!\*)/g, '$1<em>$2</em>');
    t = t.replace(/\[(\d+)\]/g, (m, n) => {
      const it = items[Number(n) - 1];
      if (!it || !/^https?:\/\//i.test(it.link || '')) return m;
      return `<a href="${esc(it.link)}" style="${linkStyle}">[${n}]</a>`;
    });
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, text, url) => `<a href="${url}" style="${linkStyle}">${text}</a>`);
    t = t.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code style="${codeStyle}">${codes[Number(i)]}</code>`);
    return t;
  };
  const pStyle = 'margin:0 0 9px;font-size:13px;line-height:1.55;color:#374151';
  const hStyle = (level) => level <= 3
    ? 'margin:14px 0 6px;font-size:15px;line-height:1.3;font-weight:700;color:#111827'
    : 'margin:12px 0 5px;font-size:13px;line-height:1.3;font-weight:700;color:#111827';
  const listOpen = (tag) => `<${tag} style="margin:0 0 9px;padding-left:20px;font-size:13px;line-height:1.55;color:#374151">`;
  const renderCode = (lines) =>
    `<pre style="margin:0 0 9px;padding:9px 11px;background:#e5e7eb;border-radius:4px;font-family:Consolas,Menlo,monospace;font-size:12px;line-height:1.45;color:#111827;white-space:pre-wrap;word-break:break-word">${esc(lines.join('\n'))}</pre>`;
  const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const raw = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
  let html = '', para = [], list = null, quote = [], table = null, inCode = false, codeLines = [], fence = '';
  const closePara = () => { if (para.length) { html += `<p style="${pStyle}">${para.map(inline).join('<br>')}</p>`; para = []; } };
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  const closeQuote = () => {
    if (quote.length) { html += `<blockquote style="margin:0 0 9px;padding:2px 0 2px 11px;border-left:3px solid #9ca3af;color:#4b5563;font-size:13px;line-height:1.55">${quote.map(inline).join('<br>')}</blockquote>`; quote = []; }
  };
  const closeTable = () => {
    if (table && table.rows.length) {
      const cells = (row, tag) => '<tr>' + row.map((c) => tag === 'th'
        ? `<th style="border:1px solid #d1d5db;background:#e5e7eb;padding:5px 7px;text-align:left;font-weight:700">${inline(c)}</th>`
        : `<td style="border:1px solid #d1d5db;padding:5px 7px;text-align:left;vertical-align:top">${inline(c)}</td>`).join('') + '</tr>';
      html += `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;margin:0 0 10px;font-size:12px;line-height:1.45;color:#374151">` +
        table.rows.map((r) => cells(r.cells, r.header ? 'th' : 'td')).join('') + '</table>';
    }
    table = null;
  };
  const closeBlocks = () => { closePara(); closeList(); closeQuote(); closeTable(); };
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    if (inCode) {
      const m = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) { html += renderCode(codeLines); inCode = false; codeLines = []; }
      else codeLines.push(line);
      continue;
    }
    let m;
    if ((m = line.match(/^\s*(`{3,}|~{3,})/))) { closeBlocks(); inCode = true; fence = m[1]; codeLines = []; continue; }
    if (!line.trim()) { closeBlocks(); continue; }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      closeBlocks(); html += '<hr style="border:0;border-top:1px solid #d1d5db;margin:10px 0">'; continue;
    }
    if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) {
      closeBlocks();
      const level = Math.min(5, m[1].length + 1);
      html += `<h${level} style="${hStyle(level)}">${inline(m[2])}</h${level}>`;
      continue;
    }
    if (/^\s{0,3}>\s?/.test(line)) {
      closePara(); closeList(); closeTable();
      quote.push(line.replace(/^\s{0,3}>\s?/, ''));
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      closePara(); closeList(); closeQuote();
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue; // header separator row
      const cells = splitRow(line);
      if (!table) {
        const header = /^\s*\|[\s:|-]+\|\s*$/.test(raw[i + 1] || '');
        table = { rows: [{ cells, header }] };
      } else {
        table.rows.push({ cells, header: false });
      }
      continue;
    }
    const mUl = line.match(/^(\s*)[-*+]\s+(.*)$/);
    const mOl = line.match(/^(\s*)\d+[.)]\s+(.*)$/);
    if (mUl || mOl) {
      closePara(); closeQuote(); closeTable();
      const tag = mUl ? 'ul' : 'ol';
      if (list !== tag) { closeList(); html += listOpen(tag); list = tag; }
      const indent = (mUl ? mUl[1] : mOl[1]).replace(/\t/g, '  ').length;
      const level = Math.min(2, Math.floor(indent / 2));
      let text = (mUl ? mUl[2] : mOl[2]).trim();
      text = text.replace(/^\[( |x|X)\]\s+/, (mm, c) => (c === ' ' ? '☐ ' : '☑ '));
      html += `<li style="margin:0 0 3px${level ? `;margin-left:${level * 14}px` : ''}">${inline(text)}</li>`;
      continue;
    }
    closeList(); closeQuote(); closeTable();
    para.push(line.trim());
  }
  if (inCode) html += renderCode(codeLines);
  closeBlocks();
  return html;
}

function renderEmail(title, articles, brief, opts = {}) {
  const settings = opts.settings || (store.get() && store.get().settings) || {};
  const e = settings.email || {};
  const accent = validHex(e.accentColor, DEFAULT_ACCENT);
  const showSource = e.showSource !== false;
  const showDate = e.showDate !== false;
  const showSummary = e.showSummary !== false;
  const showMatches = e.showMatches !== false;
  const showSeverity = e.showSeverity !== false;
  const intelligenceOnly = e.intelligenceOnly === true;
  const ruleColors = new Map();
  for (const r of settings.rules || []) if (r && r.name) ruleColors.set(r.name, validHex(r.color, DEFAULT_ALERT_COLOR));
  const total = Number.isFinite(opts.total) ? opts.total : articles.length;
  const intro = String(opts.intro || '').trim();
  const footer = String(opts.footer || '').trim();
  const briefingMd = brief && brief.markdown;
  const rows = articles
    .map((a) => {
      const sev = a.ai && a.ai.severity;
      const badge = showSeverity && sev
        ? `<span style="background:${SEV_COLORS[sev] || '#475569'};color:#fff;border-radius:3px;padding:1px 6px;font-size:11px;margin-right:6px">${esc(sev)}</span>`
        : '';
      const metaParts = [];
      if (showSource && a.feedTitle) metaParts.push(esc(a.feedTitle));
      if (showDate && a.published) {
        const d = new Date(a.published).toUTCString();
        if (d !== 'Invalid Date') metaParts.push(esc(d));
      }
      const meta = metaParts.length ? `<div style="font-size:12px;color:#6b7280">${metaParts.join(' · ')}</div>` : '';
      const chips = showMatches && a.matches && a.matches.length
        ? `<div style="margin-top:5px">${a.matches
            .map((name) => {
              const c = ruleColors.get(name) || DEFAULT_ALERT_COLOR;
              return `<span style="display:inline-block;background:${c};color:${contrastText(c)};border-radius:9px;padding:1px 7px;font-size:11px;font-weight:600;margin:0 4px 2px 0">⚑ ${esc(name)}</span>`;
            })
            .join('')}</div>`
        : '';
      const rawSummary = (a.ai && a.ai.summary) || a.summary || '';
      const sum = showSummary && rawSummary
        ? `<div style="font-size:13px;color:#374151;line-height:1.45;margin-top:4px">${esc(String(rawSummary).slice(0, 400))}</div>`
        : '';
      const by = showSummary && a.ai && a.ai.summary && a.ai.model
        ? `<div style="font-size:11px;color:#6b7280;margin-top:2px">AI summary by “${esc(a.ai.model)}” (${esc(a.ai.providerLabel || a.ai.provider || '')})</div>`
        : '';
      return `<tr><td style="padding:12px 0;border-bottom:1px solid #e5e7eb">
        ${meta}
        <div style="font-size:16px;font-weight:600;margin:4px 0">${badge}<a href="${esc(safeLink(a.link))}" style="color:${accent};text-decoration:none">${esc(a.title)}</a></div>
        ${sum}${by}${chips}
      </td></tr>`;
    })
    .join('');
  const introHtml = intro
    ? `<div style="font-size:14px;color:#374151;line-height:1.55;margin:10px 0 14px;white-space:pre-wrap">${esc(intro)}</div>`
    : '';
  const briefHtml = briefingMd
    ? `<div style="font-size:11px;color:#6b7280;margin-top:12px">AI briefing by “${esc(brief.model)}” (${esc(brief.providerLabel || '')})</div>` +
      `<div style="background:#f3f4f6;border-left:3px solid ${accent};border-radius:6px;padding:14px;margin:4px 0 12px;font-size:13px;line-height:1.55;color:#374151">${markdownToHtml(briefingMd, { accent, items: opts.citations || articles })}</div>`
    : '';
  // Article intelligence: combined AI headlines for related stories in this digest.
  const intelSrc = opts.intelligence && Array.isArray(opts.intelligence.stories) ? opts.intelligence.stories : [];
  const intelStories = intelSrc.filter((s) => s && s.title);
  const sourceById = new Map();
  for (const src of [...(Array.isArray(opts.citations) ? opts.citations : []), ...articles]) {
    if (src && src.id) sourceById.set(String(src.id), src);
  }
  const storySources = (s) => (Array.isArray(s.articleIds) ? s.articleIds : []).map((id) => sourceById.get(String(id))).filter(Boolean);
  const sourceLinkHtml = (a) => {
    const href = safeLink(a.link);
    return href === '#' ? esc(a.title || 'Untitled') : `<a href="${esc(href)}" style="color:${accent};text-decoration:underline">${esc(a.title || 'Untitled')}</a>`;
  };
  const storySourcesHtml = (s) => {
    const srcs = storySources(s);
    if (!srcs.length) return '';
    const shown = srcs.slice(0, 5).map(sourceLinkHtml).join(' · ');
    const more = srcs.length > 5 ? ` and ${srcs.length - 5} more` : '';
    return `<div style="font-size:12px;color:#6b7280;line-height:1.45;margin-top:4px">Sources: ${shown}${more}</div>`;
  };
  const intelChips = (names) => (showMatches && Array.isArray(names) && names.length
    ? `<div style="margin-top:5px">${names.map((name) => {
        const c = ruleColors.get(name) || DEFAULT_ALERT_COLOR;
        return `<span style="display:inline-block;background:${c};color:${contrastText(c)};border-radius:9px;padding:1px 7px;font-size:11px;font-weight:600;margin:0 4px 2px 0">⚑ ${esc(name)}</span>`;
      }).join('')}</div>`
    : '');
  const intelHtml = intelStories.length
    ? `<div style="font-size:11px;color:#6b7280;margin-top:14px">Article intelligence by “${esc(opts.intelligence.model || 'AI')}” (${esc(opts.intelligence.providerLabel || '')})</div>` +
      `<div style="background:#f3f4f6;border-left:3px solid ${accent};border-radius:6px;padding:14px;margin:4px 0 14px">` +
      `<div style="font-size:15px;font-weight:700;color:${accent};margin:0 0 6px">Article intelligence</div>` +
      intelStories.map((s, i) => `<div style="padding:8px 0${i ? ';border-top:1px solid #e5e7eb' : ''}">` +
        `<div style="font-size:14px;font-weight:600;color:#111827;line-height:1.4">${esc(s.title)}</div>` +
        (showSummary && s.summary ? `<div style="font-size:13px;color:#374151;line-height:1.45;margin-top:3px">${esc(String(s.summary).slice(0, 500))}</div>` : '') +
        intelChips(s.alerts) +
        storySourcesHtml(s) +
        `</div>`).join('') +
      `</div>`
    : '';
  const more = total > articles.length
    ? `<div style="font-size:12px;color:#6b7280;margin-top:10px">Showing ${articles.length} of ${total} item(s).</div>`
    : '';
  // When "stories only" is chosen, keep the individual article list hidden; if AI
  // produced no stories the list is still sent so the digest is never empty.
  const showArticleRows = !(intelligenceOnly && intelStories.length);
  const footerHtml = footer
    ? `<div style="margin-top:18px;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.5;white-space:pre-wrap">${esc(footer)}</div>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#f9fafb;font-family:Segoe UI,Arial,sans-serif">
  <div style="max-width:720px;margin:0 auto;background:#fff;padding:24px;border-top:4px solid ${accent}">
  <h2 style="margin:0 0 4px;color:${accent}">${esc(title)}</h2>
  <div style="color:#6b7280;font-size:12px">${esc(store.appName())} · ${articles.length} item(s)</div>
  ${introHtml}${briefHtml}${intelHtml}
  ${showArticleRows ? `<table style="width:100%;border-collapse:collapse">${rows}</table>` : ''}
  ${more}${footerHtml}
  </div></body></html>`;
  const textLines = [title, ''];
  if (intro) textLines.push(intro, '');
  if (briefingMd) textLines.push(`AI briefing by “${brief.model}” (${brief.providerLabel || ''})`, '', briefingMd, '');
  if (intelStories.length) {
    textLines.push(`Article intelligence by “${opts.intelligence.model || 'AI'}” (${opts.intelligence.providerLabel || ''})`, '');
    for (const s of intelStories) {
      textLines.push(`- ${s.title}`);
      if (showSummary && s.summary) textLines.push(`  ${String(s.summary).replace(/\s+/g, ' ').slice(0, 500)}`);
      if (showMatches && Array.isArray(s.alerts) && s.alerts.length) textLines.push(`  Alerts: ${s.alerts.join(', ')}`);
      const srcs = storySources(s);
      if (srcs.length) textLines.push(`  Sources: ${srcs.slice(0, 5).map((a) => safeLink(a.link) === '#' ? a.title : `${a.title} (${a.link})`).join(' | ')}${srcs.length > 5 ? ` and ${srcs.length - 5} more` : ''}`);
    }
    textLines.push('');
  }
  if (!(intelligenceOnly && intelStories.length)) for (const a of articles) {
    const meta = [showSource ? a.feedTitle : '', showDate ? new Date(a.published).toUTCString() : '']
      .filter((x) => x && x !== 'Invalid Date')
      .join(' | ');
    let block = `- ${a.title}`;
    if (meta) block += `\n  ${meta}`;
    if (showSummary) {
      const rawSummary = (a.ai && a.ai.summary) || a.summary || '';
      if (rawSummary) block += `\n  ${String(rawSummary).replace(/\s+/g, ' ').slice(0, 400)}`;
    }
    if (showMatches && a.matches && a.matches.length) block += `\n  Alerts: ${a.matches.join(', ')}`;
    block += `\n  ${safeLink(a.link) === '#' ? a.link || '' : a.link}`;
    textLines.push(block);
  }
  if (total > articles.length) textLines.push('', `Showing ${articles.length} of ${total} item(s).`);
  if (footer) textLines.push('', footer);
  return { html, text: textLines.join('\n') };
}

const aiReady = (db) => ai.isReady(db.settings.ai);

async function enrich(db, list, max = 5) {
  if (!aiReady(db)) return;
  let used = 0;
  for (const a of list.filter((x) => !x.ai).slice(0, max)) {
    const gate = aipolicy.claim(db._id, 'email-enrich');
    if (!gate.ok) break; // member AI access off or daily limit reached
    used++;
    try {
      const ctx = db.settings.cve && db.settings.cve.enabled !== false ? cves.contextForArticle(a) : '';
      a.ai = await ai.analyzeArticle(ai.resolveConfig(db.settings.ai), a, ctx);
    } catch (e) { console.warn('[notify] AI enrich failed:', e.message); }
  }
  if (used) store.save();
}

// Recent articles that would be emailed, topped up with realistic sample items so
// previews and test emails still show something useful in an empty workspace.
function sampleArticles(db, settings, n = 3) {
  const pool = Object.values(db.articles || {}).filter((a) => !a.hidden);
  const list = emailable(settings, pool)
    .sort((a, b) => String(b.published).localeCompare(String(a.published)))
    .slice(0, n)
    .map((a) => ({ ...a }));
  if (list.length >= n) return list;
  const names = (settings.rules || []).filter((r) => r.actions && r.actions.alert).map((r) => r.name);
  const alertName = names[0] || 'Example alert';
  const now = Date.now();
  const samples = [
    {
      id: 'sample-1',
      title: 'Example: critical vulnerability in a widely used VPN appliance',
      link: 'https://example.com/security-advisory',
      feedTitle: 'Example Security News',
      published: new Date(now - 45 * 60000).toISOString(),
      summary: 'A sample article showing how digest items look. Add feeds to replace the examples with your real articles.',
      matches: [alertName],
      ai: { severity: 'High', summary: 'A sample AI summary: attackers are exploiting the flaw; patching is urgent.', model: 'example-model', providerLabel: 'Example AI' },
    },
    {
      id: 'sample-2',
      title: 'Example: ransomware group claims breach of a logistics provider',
      link: 'https://example.com/ransomware-report',
      feedTitle: 'Example Threat Intel',
      published: new Date(now - 3 * 3600000).toISOString(),
      summary: 'Another sample item. Toggle the display options to see what your digest includes.',
      matches: names[1] ? [names[0], names[1]] : [alertName],
    },
    {
      id: 'sample-3',
      title: 'Example: weekly patch round-up for enterprise software',
      link: 'https://example.com/patch-roundup',
      feedTitle: 'Example Vendor Advisories',
      published: new Date(now - 7 * 3600000).toISOString(),
      summary: 'A third sample article so you can preview spacing, summaries and alert bubbles.',
      matches: [],
    },
  ];
  while (list.length < n) list.push({ ...samples[list.length % samples.length] });
  return list;
}

function previewDigest() {
  const db = store.get();
  const settings = db.settings;
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const list = sampleArticles(db, settings, 3);
  const parts = digestParts(settings.email, list.length, date);
  // Show a sample of the Article intelligence section in previews without calling AI.
  const intelligence = settings.email.includeIntelligence ? {
    model: 'Example AI', providerLabel: 'Example AI', sample: true,
    stories: [
      {
        title: 'Critical VPN appliance flaw prompts urgent patching',
        summary: 'Sample Article intelligence: combines related coverage of the VPN vulnerability with the recommended mitigation steps.',
        alerts: [...new Set(list.flatMap((a) => a.matches || []))].slice(0, 2),
        articleIds: [list[0] && list[0].id].filter(Boolean),
      },
      {
        title: 'Ransomware and patch round-up across enterprise software',
        summary: 'Sample Article intelligence: groups related stories into one headline and highlights the alerts they triggered.',
        alerts: [],
        articleIds: list.slice(1, 3).map((a) => a.id).filter(Boolean),
      },
    ],
  } : null;
  const { html, text } = renderEmail(parts.heading, list, null, {
    settings, intro: parts.intro, footer: parts.footer, total: list.length, intelligence,
  });
  return { subject: parts.subject, html, text, count: list.length };
}

async function onNewArticles(fresh) {
  const db = store.get();
  if (!fresh.length) return;

  // Auto-analyse keyword-matching articles if requested (independent of email/push)
  const alerts = fresh.filter((a) => a.matches && a.matches.length);
  if (db.settings.ai.autoAnalyzeAlerts) await enrich(db, alerts, 10);

  // Web Push runs independently of email settings. A rule opts in with its browser
  // notification action (actions.desktop, enabled by default on alert rules).
  const pushNames = alertNames(db.settings, 'desktop');
  const pushable = fresh.filter((a) => !a.hidden && a.matches && a.matches.some((m) => pushNames.has(m)));
  const pushTask = pushable.length
    ? push.sendAlerts(db, pushable)
        .then((r) => { if (r && r.sent) console.log(`[push] alert sent to ${r.sent} device(s)`); })
        .catch((err) => console.error('[push] alert failed:', err.message))
    : Promise.resolve();

  const e = db.settings.email;
  let emailTask = Promise.resolve();
  if (e.enabled && (e.mode === 'instant' || e.mode === 'both')) {
    const list = emailable(db.settings, fresh);
    if (list.length) {
      emailTask = (async () => {
        if (e.includeAi) await enrich(db, list, 5);
        const capped = list.slice(0, 50);
        const subject = `[${store.appName()}] ${list.length} new alert${list.length > 1 ? 's' : ''}: ${capped[0].title.slice(0, 80)}`;
        const { html, text } = renderEmail('New security alerts', capped, null, { settings: db.settings, total: list.length });
        try {
          await send(e, subject, html, text);
          console.log(`[notify] instant alert sent (${list.length})`);
        } catch (err) {
          console.error('[notify] instant alert failed:', err.message);
        }
      })();
    }
  }
  await Promise.all([pushTask, emailTask]);
}

const digestRunning = new Set(); // workspace ids with a digest in progress
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
async function checkDigest(force = false) {
  const db = store.get();
  const e = db.settings.email;
  if (!e.enabled || !(e.mode === 'digest' || e.mode === 'both')) return { skipped: 'digest disabled' };
  const now = new Date();
  const today = localDay(now);
  const last = db.meta.lastDigest;
  const lastScheduled = db.meta.lastScheduledDigest;
  if (!force) {
    if (now.getHours() !== Number(e.digestHour)) return { skipped: 'not due' };
    if (e.frequency === 'weekly' && now.getDay() !== Number(e.digestDay)) return { skipped: 'not due' };
    // Only a scheduled send uses up today's slot; "Send digest now" must not block it.
    if (lastScheduled && localDay(new Date(lastScheduled)) === today) return { skipped: 'not due' };
  }
  if (digestRunning.has(db._id)) return { skipped: 'running' };
  digestRunning.add(db._id);
  try {
    const since = last ? Date.parse(last) : Date.now() - 86400000;
    const list = emailable(db.settings, Object.values(db.articles).filter((a) => !a.hidden && Date.parse(a.fetchedAt) > since));
    list.sort((a, b) => String(b.published).localeCompare(String(a.published)));
    if (!list.length) {
      if (!force) { db.meta.lastScheduledDigest = now.toISOString(); store.save(); }
      return { sent: false, count: 0 };
    }
    let brief = null;
    const briefGate = e.includeAi && aiReady(db) ? aipolicy.claim(db._id, 'digest-briefing') : null;
    if (briefGate && briefGate.ok) {
      const bo = db.settings.briefingOptions || {};
      const cveContext = db.settings.cve && db.settings.cve.enabled !== false ? cves.contextForArticles(list) : '';
      try { brief = await ai.briefing(ai.resolveConfig(db.settings.ai), list, e.frequency === 'weekly' ? 'weekly digest' : 'daily digest', db.settings.briefingPrompt, { style: bo.style, length: bo.length, ...(cveContext ? { cveContext } : {}) }); } catch (err) { console.warn('[notify] briefing failed:', err.message); }
    } else if (briefGate && !briefGate.ok) {
      console.warn(`[notify] digest AI briefing skipped for ${db._id}: ${briefGate.error}`);
    }
    // Optional Article intelligence section: combined headlines for related stories in this digest.
    let intelligence = null;
    if (e.includeIntelligence && aiReady(db)) {
      const intelGate = aipolicy.claim(db._id, 'digest-intelligence');
      if (intelGate.ok) {
        try { intelligence = await intel.generateStories(ai.resolveConfig(db.settings.ai), list); }
        catch (err) { console.warn('[notify] digest Article intelligence failed:', err.message); }
      } else {
        console.warn(`[notify] digest Article intelligence skipped for ${db._id}: ${intelGate.error}`);
      }
    }
    const maxItems = Math.min(500, Math.max(1, Number(e.maxItems) || 75));
    const capped = list.slice(0, maxItems);
    const parts = digestParts(e, list.length, today);
    const { html, text } = renderEmail(parts.heading, capped, brief, {
      settings: db.settings, intro: parts.intro, footer: parts.footer, total: list.length, citations: list, intelligence,
    });
    await send(e, parts.subject, html, text);
    db.meta.lastDigest = now.toISOString();
    if (!force) db.meta.lastScheduledDigest = now.toISOString();
    store.save();
    console.log(`[notify] digest sent (${list.length})`);
    return { sent: true, count: list.length };
  } finally {
    digestRunning.delete(db._id);
  }
}

async function sendTest() {
  const db = store.get();
  const sample = sampleArticles(db, db.settings, 3);
  const { html, text } = renderEmail(`${store.appName()} test email`, sample, null, { settings: db.settings, total: sample.length });
  await send(db.settings.email, `[${store.appName()}] Test email`, html, text);
}

module.exports = { onNewArticles, checkDigest, sendTest, previewDigest, renderEmail, markdownToHtml, sendTo, smtpConfigured };
