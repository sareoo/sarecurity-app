// Web Push notifications (VAPID) so alerts reach phones and desktops even when
// Sarecurity is closed. VAPID keys live in system.json; each person's device
// subscriptions live in their own workspace.
const webpush = require('web-push');
const store = require('./store');

// Keep in sync with APP_ICON_VERSION in server.js / public/app.js.
const APP_ICON_VERSION = '20261223j';
const PUSH_ICON_THEMES = new Set(['classic', ...store.THEMES]);
function pushIcon(db) {
  const theme = db && db.settings && db.settings.theme;
  const id = PUSH_ICON_THEMES.has(theme) ? theme : 'classic';
  return `/icons/icon-${id}-192.png?v=${APP_ICON_VERSION}`;
}
function pushBadge(db) {
  const theme = db && db.settings && db.settings.theme;
  if (theme === 'catalonian') return '/icons/badge-catalonian-96.png';
  if (theme === 'england') return '/icons/badge-england-96.png';
  return '/icons/badge-96.png';
}

// Kept behind a tiny indirection so tests can stub delivery without network calls.
const defaultSender = (subscription, payload, options) => webpush.sendNotification(subscription, payload, options);
let sendNotification = defaultSender;

const MAX_SUBSCRIPTIONS = 20;
const MAX_ENDPOINT = 2048;

// Only send to real push-service endpoints. This also prevents the API from being
// used to make the server post to arbitrary URLs (SSRF).
const PUSH_HOSTS = new Set([
  'fcm.googleapis.com', // Chrome, Chromium, Edge, Samsung Internet
  'updates.push.services.mozilla.com', // Firefox
  'web.push.apple.com', // Safari, iOS/iPadOS Home Screen apps
]);
const allowedHost = (host) =>
  PUSH_HOSTS.has(host) || /^[a-z0-9-]+\.notify\.windows\.com$/i.test(host);

const b64url = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]+={0,2}$/.test(v);

function cleanSubscription(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const endpoint = typeof raw.endpoint === 'string' ? raw.endpoint.trim() : '';
  if (!endpoint || endpoint.length > MAX_ENDPOINT) return null;
  let u;
  try { u = new URL(endpoint); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!allowedHost(u.hostname.toLowerCase())) return null;
  const keys = raw.keys && typeof raw.keys === 'object' ? raw.keys : {};
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';
  if (!b64url(p256dh) || !b64url(auth)) return null;
  let pub, secret;
  try {
    pub = Buffer.from(p256dh, 'base64url');
    secret = Buffer.from(auth, 'base64url');
  } catch (e) { return null; }
  // Uncompressed P-256 public key (65 bytes, 0x04 prefix) and 16-byte auth secret.
  if (pub.length !== 65 || pub[0] !== 0x04 || secret.length !== 16) return null;
  return { endpoint, keys: { p256dh, auth } };
}

function defaultSubject() {
  const sys = store.getSystem();
  const owner = (sys.users || []).find((u) => u.id === store.OWNER_ID);
  if (owner && owner.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner.email)) return 'mailto:' + owner.email;
  try {
    const u = new URL(sys.auth && sys.auth.publicUrl);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch (e) {}
  return 'mailto:admin@example.com';
}

function ensureVapid() {
  const sys = store.getSystem();
  const current = sys.push && typeof sys.push === 'object' ? sys.push : {};
  let changed = false;
  const next = { ...current };
  if (!next.publicKey || !next.privateKey) {
    const keys = webpush.generateVAPIDKeys();
    next.publicKey = keys.publicKey;
    next.privateKey = keys.privateKey;
    changed = true;
  }
  if (!next.subject || !/^(mailto:|https?:\/\/)/i.test(next.subject)) {
    next.subject = defaultSubject();
    changed = true;
  }
  if (changed) {
    sys.push = next;
    store.saveSystem();
  }
  return next;
}

function configure() {
  const v = ensureVapid();
  webpush.setVapidDetails(v.subject, v.publicKey, v.privateKey);
  return v;
}

function publicKey() {
  return ensureVapid().publicKey;
}

function subsOf(db) {
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  return db.pushSubscriptions;
}

function state(db, endpoint) {
  const list = subsOf(db);
  const e = typeof endpoint === 'string' ? endpoint.trim() : '';
  return { devices: list.length, subscribed: !!e && list.some((s) => s.endpoint === e) };
}

function subscribe(db, raw, userAgent) {
  const sub = cleanSubscription(raw);
  if (!sub) {
    throw Object.assign(new Error('That push subscription is not valid for a supported browser.'), { status: 400 });
  }
  ensureVapid();
  const list = subsOf(db);
  const now = new Date().toISOString();
  const ua = String(userAgent || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const existing = list.find((s) => s.endpoint === sub.endpoint);
  if (existing) {
    existing.keys = sub.keys;
    if (ua) existing.ua = ua;
    existing.seenAt = now;
  } else {
    list.push({ endpoint: sub.endpoint, keys: sub.keys, ua, createdAt: now, seenAt: now });
    // Cap devices per person, dropping the oldest registrations first.
    while (list.length > MAX_SUBSCRIPTIONS) list.shift();
  }
  store.save(db);
  return { devices: list.length, subscribed: true };
}

function unsubscribe(db, endpoint) {
  const e = typeof endpoint === 'string' ? endpoint.trim() : '';
  const list = subsOf(db);
  const next = list.filter((s) => s.endpoint !== e);
  if (next.length !== list.length) {
    db.pushSubscriptions = next;
    store.save(db);
  }
  return { devices: next.length, subscribed: false };
}

const clip = (v, n) => {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
};
const clipLines = (v, n) => {
  const s = String(v == null ? '' : v).trim();
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
};

// ---- Sign-in alerts -------------------------------------------------------------
// Notify the account's own subscribed devices when a new session is created, with
// the connecting IP address and the browser's User-Agent string.
const cleanField = (v, max) =>
  String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function parseUserAgent(raw) {
  const ua = String(raw || '');
  if (!ua || /^unknown$/i.test(ua)) return 'Unknown device';
  const major = (v) => (v ? ' ' + String(v).split('.')[0] : '');
  let browser = '', m;
  if ((m = ua.match(/SamsungBrowser\/([\d.]+)/))) browser = 'Samsung Internet' + major(m[1]);
  else if ((m = ua.match(/(?:Edg|EdgA|EdgiOS)\/([\d.]+)/))) browser = 'Edge' + major(m[1]);
  else if ((m = ua.match(/OPR\/([\d.]+)/))) browser = 'Opera' + major(m[1]);
  else if ((m = ua.match(/(?:Firefox|FxiOS)\/([\d.]+)/))) browser = 'Firefox' + major(m[1]);
  else if ((m = ua.match(/(?:Chrome|CriOS)\/([\d.]+)/))) browser = 'Chrome' + major(m[1]);
  else if ((m = ua.match(/Version\/([\d.]+).*Safari\//)) || /Safari\//.test(ua)) browser = 'Safari' + major(m && m[1]);
  else if ((m = ua.match(/^([A-Za-z][\w.+-]*)\/([\d.]+)/))) browser = m[1] + major(m[2]);
  let os = '';
  if (/Windows NT|Windows Phone/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPod/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || 'Unknown browser';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function utcLabel(d) {
  const dt = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}, ${p2(dt.getUTCHours())}:${p2(dt.getUTCMinutes())} UTC`;
}

const METHOD_LABELS = { email: 'Email link/code', password: 'Password', passkey: 'Passkey', admin: 'Admin setup' };
function methodLabel(method, mfa) {
  const base = METHOD_LABELS[method] || 'Sign-in';
  if (mfa === 'totp') return base + ' + authenticator app';
  if (mfa === 'recovery') return base + ' + recovery code';
  if (mfa === 'passkey') return base + ' + passkey';
  return base;
}

function signInPayload(details = {}, icon, badge) {
  const appName = cleanField(details.appName || store.appName() || 'Sarecurity', 60);
  const ip = cleanField(details.ip, 64) || 'unknown';
  const userAgent = cleanField(details.userAgent, 300) || 'unknown';
  const when = details.at ? new Date(details.at) : new Date();
  const time = when instanceof Date && !Number.isNaN(when.getTime()) ? when : new Date();
  const summary = `${parseUserAgent(userAgent)} \u00b7 ${methodLabel(details.method, details.mfa)}`;
  const body = [
    summary,
    `IP: ${ip} \u00b7 ${utcLabel(time)}`,
    `User agent: ${userAgent}`,
  ].join('\n');
  return {
    title: clip(`New sign-in to ${appName}`, 180),
    body: clipLines(body, 900),
    icon: icon || `/icons/icon-classic-192.png?v=${APP_ICON_VERSION}`,
    badge: badge || '/icons/badge-96.png',
    tag: 'sf-signin-' + time.getTime(),
    url: '/account',
    timestamp: time.getTime(),
    signIn: true,
  };
}

async function sendSignInAlert(db, details = {}) {
  if (!db) return { sent: 0, failed: 0, removed: 0, devices: 0, skipped: true };
  const list = subsOf(db);
  if (db.settings && db.settings.signInAlerts === false) {
    return { sent: 0, failed: 0, removed: 0, devices: list.length, skipped: true };
  }
  if (!list.length) return { sent: 0, failed: 0, removed: 0, devices: 0 };
  const payload = signInPayload({ appName: store.appName(), ...details }, pushIcon(db), pushBadge(db));
  const r = await deliver(db, [...list], payload, { ttl: 86400, urgency: 'high' });
  return { ...r, devices: subsOf(db).length };
}

// One notification per alert article, with its full title and details (never a
// grouped bullet list). Each payload has its own tag so devices keep them apart.
function alertPayload(appName, article, icon, badge) {
  const a = Array.isArray(article) ? article.find(Boolean) : article;
  if (!a) return null;
  const meta = [a.feedTitle, ...(a.matches || [])].filter(Boolean).map((x) => clip(x, 60));
  const body = meta.join(' · ') || 'New article matches one of your alert rules.';
  return {
    title: clip(a.title || 'New alert', 160),
    body: clip(body, 600),
    icon: icon || `/icons/icon-classic-192.png?v=${APP_ICON_VERSION}`,
    badge: badge || '/icons/badge-96.png',
    tag: 'sf-alert-' + String(a.id || Date.now()).slice(0, 80),
    url: a.id ? '/#article/' + encodeURIComponent(a.id) : '/',
    articleId: a.id ? String(a.id) : '',
    // Action buttons (Mark read / Save later / Open). Browsers cap the number of
    // visible buttons (Chrome shows two); tapping the notification itself always opens.
    actions: a.id ? [
      { action: 'read', title: 'Mark read' },
      { action: 'later', title: 'Save later' },
      { action: 'open', title: 'Open' },
    ] : [],
    count: 1,
    ids: a.id ? [String(a.id)] : [],
    timestamp: Date.now(),
  };
}

function alertPayloads(appName, articles, icon, badge) {
  return (Array.isArray(articles) ? articles : [])
    .filter((a) => a && typeof a === 'object')
    .map((a) => alertPayload(appName, a, icon, badge))
    .filter(Boolean);
}

const statusOf = (err) => (err && (err.statusCode || (err.response && err.response.statusCode))) || 0;

async function deliver(db, recipients, payload, options = {}) {
  if (!recipients.length) return { sent: 0, failed: 0, removed: 0 };
  let body;
  try {
    configure();
    body = JSON.stringify(payload);
  } catch (err) {
    console.error('[push] could not prepare notification:', err.message);
    return { sent: 0, failed: recipients.length, removed: 0, error: err.message };
  }
  const opts = { TTL: options.ttl ?? 86400, urgency: options.urgency || 'high', timeout: 10000 };
  const settled = await Promise.allSettled(
    recipients.map(async (s) => {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, opts);
        return { ok: true };
      } catch (err) {
        return { ok: false, status: statusOf(err), message: (err && err.message) || String(err) };
      }
    })
  );
  let sent = 0, failed = 0;
  const dead = new Set();
  settled.forEach((r, i) => {
    const v = r.status === 'fulfilled' ? r.value : { ok: false, status: 0, message: String(r.reason || 'send failed') };
    if (v.ok) { sent++; return; }
    if (v.status === 404 || v.status === 410) dead.add(recipients[i].endpoint);
    else {
      failed++;
      console.warn(`[push] delivery failed (${v.status || 'error'}): ${v.message}`);
    }
  });
  let removed = 0;
  if (dead.size) {
    const current = subsOf(db);
    const next = current.filter((s) => !dead.has(s.endpoint));
    removed = current.length - next.length;
    if (removed) {
      db.pushSubscriptions = next;
      store.save(db);
      console.log(`[push] removed ${removed} expired subscription(s)`);
    }
  }
  return { sent, failed, removed };
}

async function sendAlerts(db, articles) {
  const list = subsOf(db);
  if (!list.length) return { sent: 0, failed: 0, removed: 0, devices: 0 };
  const sorted = [...(articles || [])]
    .filter((a) => a && !a.hidden)
    .sort((a, b) => String(b.published || b.fetchedAt || '').localeCompare(String(a.published || a.fetchedAt || '')));
  if (!sorted.length) return { sent: 0, failed: 0, removed: 0, devices: list.length };
  const payloads = alertPayloads(store.appName(), sorted, pushIcon(db), pushBadge(db));
  let sent = 0, failed = 0, removed = 0;
  const opts = { ttl: 86400, urgency: 'high' };
  for (const payload of payloads) {
    const recipients = subsOf(db);
    if (!recipients.length) break;
    const r = await deliver(db, [...recipients], payload, opts);
    sent += r.sent || 0;
    failed += r.failed || 0;
    removed += r.removed || 0;
  }
  return { sent, failed, removed, devices: subsOf(db).length };
}

async function sendTest(db, endpoint) {
  const list = subsOf(db);
  if (!list.length) {
    throw Object.assign(new Error('No push notifications are enabled yet. Turn on push notifications for this device first.'), { status: 400 });
  }
  const target = typeof endpoint === 'string' ? endpoint.trim() : '';
  let recipients = [...list];
  if (target) {
    recipients = list.filter((s) => s.endpoint === target);
    if (!recipients.length) {
      throw Object.assign(new Error('This device is not registered for push notifications. Turn the switch off and on again.'), { status: 400 });
    }
  }
  const payload = {
    title: 'Test notification',
    body: 'Push notifications are working. You will get alerts here even when Sarecurity is closed.',
    icon: pushIcon(db),
    badge: pushBadge(db),
    tag: 'sf-test-' + Date.now(),
    url: '/',
    timestamp: Date.now(),
    test: true,
  };
  const r = await deliver(db, recipients, payload, { ttl: 600, urgency: 'normal' });
  const after = state(db, target);
  return { ...r, devices: after.devices, ...(target ? { subscribed: after.subscribed } : {}) };
}

module.exports = {
  publicKey, ensureVapid, state, subscribe, unsubscribe, sendAlerts, sendTest, sendSignInAlert,
  alertPayload, alertPayloads, signInPayload, parseUserAgent, cleanSubscription,
  // Test seam: pass a function to stub push delivery, or null to restore web-push.
  _setSender: (fn) => { sendNotification = typeof fn === 'function' ? fn : defaultSender; },
};
