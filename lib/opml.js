const xml2js = require('xml2js');

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

function exportOpml(feeds, appName = 'Sarecurity') {
  const groups = {};
  for (const f of feeds) (groups[f.category || 'Uncategorized'] ||= []).push(f);
  const body = Object.entries(groups)
    .map(([cat, list]) =>
      `    <outline text="${esc(cat)}" title="${esc(cat)}">\n` +
      list
        .map((f) => `      <outline type="rss" text="${esc(f.title)}" title="${esc(f.title)}" xmlUrl="${esc(f.url)}"${f.siteUrl ? ` htmlUrl="${esc(f.siteUrl)}"` : ''}/>`)
        .join('\n') +
      '\n    </outline>'
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>${esc(appName)} subscriptions</title><dateCreated>${new Date().toUTCString()}</dateCreated></head>
  <body>
${body}
  </body>
</opml>
`;
}

async function importOpml(text) {
  const doc = await xml2js.parseStringPromise(text, { explicitArray: true });
  const out = [];
  const walk = (outlines, category) => {
    for (const o of outlines || []) {
      const a = o.$ || {};
      if (a.xmlUrl) out.push({ url: a.xmlUrl, title: a.title || a.text || '', category: category || 'Imported' });
      if (o.outline) walk(o.outline, a.xmlUrl ? category : a.title || a.text || category);
    }
  };
  walk(doc && doc.opml && doc.opml.body && doc.opml.body[0] && doc.opml.body[0].outline, null);
  return out;
}

module.exports = { exportOpml, importOpml };
