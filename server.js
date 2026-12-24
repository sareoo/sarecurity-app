const path = require('path');
const crypto = require('crypto');
const net = require('net');
const express = require('express');
const store = require('./lib/store');
const feeds = require('./lib/feeds');
const extract = require('./lib/extract');
const rules = require('./lib/rules');
const ai = require('./lib/ai');
const intel = require('./lib/intelligence');
const cves = require('./lib/cves');
const notify = require('./lib/notify');
const push = require('./lib/push');
const opml = require('./lib/opml');
const auth = require('./lib/auth');
const aipolicy = require('./lib/aipolicy');
const mfa = require('./lib/mfa');
const fs = require('fs');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const MASK = '********';
const BOOST_MINUTES = 5;

// ---- Workspaces -------------------------------------------------------------
// Every person has their own workspace (feeds, articles, alerts, personal settings).
// `db` below always refers to the workspace of whoever made the current request, or the
// owner's for background work started outside a request (see lib/store.js).
const ALERT_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899'];

// New team members can start from a copy of the owner's sources, folders and alerts.
function copyOwnerTemplate(ws) {
  const owner = store.workspace(store.OWNER_ID);
  ws.feeds = owner.feeds
    .filter((f) => f.type !== 'saved')
    .map((f) => ({ ...f, auth: undefined, snapshot: undefined, initialized: false, lastFetched: null, error: null }));
  ws.settings.folders = [...(owner.settings.folders || [])];
  ws.settings.rules = JSON.parse(JSON.stringify(owner.settings.rules || []));
  ws.settings.email.keywords = [];
  ws.meta.alertsMigrated = true;
}

function prepareWorkspace(ws, { isNew, userId }) {
  const isNewMember = isNew && userId !== store.OWNER_ID;
  const blankTemplate = isNewMember && store.getSystem().auth.newUserTemplate !== 'owner';
  // New members start with an empty workspace and the guided tutorial by default.
  // Admins can still choose to copy the owner's feeds, folders and alerts instead.
  if (isNewMember && !blankTemplate) copyOwnerTemplate(ws);
  if (blankTemplate) {
    // Truly blank: no seeded alerts or legacy keyword alerts either.
    ws.settings.rules = [];
    ws.settings.email.keywords = [];
    ws.meta.alertsMigrated = true;
  }
  // A brand-new install (the owner's workspace) keeps the built-in cyber sources.
  if (isNew && userId === store.OWNER_ID && !ws.feeds.length) ws.feeds = feeds.defaultFeeds(ws.settings.searchLocale);
  if (!ws.feeds.some((f) => f.id === feeds.SAVED_FEED_ID)) ws.feeds.push(feeds.savedFeed());
  // Show the tour to new members whose workspace is empty (blank template, or owner copy with no feeds).
  if (isNewMember && !ws.feeds.some((f) => f.type !== 'saved')) ws.meta.tutorialPending = true;
  // One-time migration: each legacy "alert keyword" becomes its own named alert.
  if (!ws.meta.alertsMigrated) {
    const kws = ws.settings.email.keywords || [];
    const existing = new Set((ws.settings.rules || []).map((r) => r.name.toLowerCase()));
    const add = kws.filter((k) => !existing.has(k.toLowerCase())).map((k, i) => ({
      name: k, terms: [k], color: ALERT_COLORS[i % ALERT_COLORS.length], actions: { alert: true, email: true, desktop: true },
    }));
    ws.settings.rules = rules.sanitizeRules([...add, ...(ws.settings.rules || [])]);
    // Existing installs alerted only on keywords when keywords were set; keep "everything" if they had none.
    ws.settings.email.scope = kws.length ? 'alerts' : (Object.keys(ws.articles).length ? 'all' : 'alerts');
    ws.settings.email.keywords = [];
    ws.meta.alertsMigrated = true;
    const byId = Object.fromEntries(ws.feeds.map((f) => [f.id, f]));
    const ctx = { dupes: new Set() };
    for (const a of Object.values(ws.articles).sort((x, y) => x.published.localeCompare(y.published))) rules.apply(ws.settings, a, byId[a.feedId], ctx, false);
  }
  if (!Array.isArray(ws.settings.folders)) ws.settings.folders = [];
  if (!Array.isArray(ws.settings.dashboards)) ws.settings.dashboards = [];
  // Existing workspaces still on the old default quick-add action ("add feed") switch once
  // to searching content; an explicitly chosen non-default action is left alone.
  if (!ws.meta.quickAddSearchDefault) {
    if (ws.settings.quickAdd && ws.settings.quickAdd.action === 'rss') ws.settings.quickAdd.action = 'find';
    ws.meta.quickAddSearchDefault = true;
  }
}

store.setInitializer(prepareWorkspace);
store.load();
const db = new Proxy({}, {
  get: (_, k) => store.get()[k],
  set: (_, k, v) => { store.get()[k] = v; return true; },
});
const sys = () => store.getSystem();
const authOn = () => !process.env.AUTH_DISABLED && !!sys().auth.enabled;
const ownerUser = () => sys().users.find((u) => u.id === store.OWNER_ID);
const isAdmin = (req) => !!(req.user && req.user.role === 'admin');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));
app.use(express.text({ type: ['text/plain', 'text/xml', 'application/xml', 'text/x-opml'], limit: '5mb' }));

if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY);

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https: http:",
  "media-src 'self' data: blob: https: http:",
  "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",
  "worker-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

app.use((req, res, next) => {
  res.set({
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': CSP,
    'Permissions-Policy': 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Real client address for rate limits and session records. Cloudflare's CF-Connecting-IP
// is only trusted when the request arrived from a local/private reverse proxy; a direct
// client on a public interface cannot spoof it (or X-Forwarded-For) to dodge rate limits.
function isLoopbackIp(ip) {
  ip = String(ip || '').replace(/^::ffff:/i, '');
  return ip === '::1' || /^127\./.test(ip);
}
function isPrivateIp(ip) {
  ip = String(ip || '').replace(/^::ffff:/i, '');
  if (isLoopbackIp(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) || /^169\.254\./.test(ip)) return true;
  const m = ip.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip);
}
const clientIp = (req) => {
  const remote = String((req.socket && req.socket.remoteAddress) || req.ip || '').replace(/^::ffff:/i, '');
  const viaProxy = isLoopbackIp(remote) || (!!process.env.TRUST_PROXY && isPrivateIp(remote));
  const cf = req.headers && req.headers['cf-connecting-ip'];
  if (viaProxy && typeof cf === 'string' && net.isIP(cf.trim())) return cf.trim();
  if (process.env.TRUST_PROXY) return req.ip || remote;
  return remote;
};

// Optional HTTP Basic auth (set APP_USER and APP_PASSWORD) – recommended if HOST is not localhost.
if (process.env.APP_PASSWORD) {
  const want = Buffer.from(`${process.env.APP_USER || 'admin'}:${process.env.APP_PASSWORD}`);
  app.use((req, res, next) => {
    const got = Buffer.from(Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString());
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) return next();
    res.set('WWW-Authenticate', `Basic realm="${store.appSlug()}"`).status(401).send('Authentication required');
  });
}

// ---- Branding: custom logo & favicon (stored as files in data/branding) ----
const BRAND_DIR = path.join(store.DATA_DIR, 'branding');
const BRAND_KINDS = ['logo', 'favicon'];
const BRAND_TYPES = { 'image/png': 1, 'image/jpeg': 1, 'image/gif': 1, 'image/webp': 1, 'image/svg+xml': 1, 'image/x-icon': 1, 'image/vnd.microsoft.icon': 1 };
const BRAND_MAX = 512 * 1024;

app.get('/branding/:kind', (req, res) => {
  const kind = req.params.kind;
  const meta = BRAND_KINDS.includes(kind) && (db.settings.branding || {})[kind];
  const file = meta && path.join(BRAND_DIR, kind);
  if (!file || !fs.existsSync(file)) return res.status(404).end();
  res.set({
    'Content-Type': meta.type,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    // An uploaded SVG opened directly can't run script or load anything.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
  res.sendFile(file);
});

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => res.status(e.status || 500).json({ error: e.message || String(e) }));
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const requireAdmin = (req) => { if (!isAdmin(req)) throw bad('Only a team admin can change this', 403); };

// ---- Email sign-in -----------------------------------------------------------
const publicUser = (u) => u && ({
  id: u.id, email: u.email || '', username: u.username || '', name: u.name, role: u.role, owner: u.id === store.OWNER_ID,
  hasPassword: !!u.passwordHash, has2fa: mfa.has2fa(u), mustChangePassword: !!u.mustChangePassword,
});

// Why a signed-in person may only use the account page right now (null = full access).
function restriction(u) {
  if (!authOn() || !u) return null;
  if (u.mustChangePassword) return 'password';
  if (sys().auth.require2fa && !mfa.has2fa(u)) return '2fa';
  return null;
}

// Alert the account's subscribed devices after a successful sign-in. Delivery runs in
// the background so a slow or unreachable push service never delays signing in.
function notifySignIn(req, user, method, mfaUsed) {
  let ws = null;
  try { ws = store.workspace(user.id, { create: false }); } catch (e) { console.error('[push] sign-in alert workspace failed:', e.message); }
  if (!ws || (ws.settings && ws.settings.signInAlerts === false)) return;
  const details = {
    ip: clientIp(req),
    userAgent: (req.headers && req.headers['user-agent']) || '',
    method,
    mfa: mfaUsed,
  };
  push.sendSignInAlert(ws, details)
    .then((r) => { if (r && r.sent) console.log(`[push] sign-in alert sent to ${r.sent} device(s)`); })
    .catch((e) => console.error('[push] sign-in alert failed:', e.message));
}

// Create the session and tell the sign-in page where to go next.
function finishSignIn(req, res, user, method, mfaUsed = null) {
  const token = auth.createSession(user, req, { method, mfa: mfaUsed });
  auth.setSessionCookie(req, res, token);
  notifySignIn(req, user, method, mfaUsed);
  let next = null;
  const r = restriction(user);
  if (r) next = '/account?setup=' + r;
  else if (method === 'password' && !mfa.has2fa(user)) next = '/account?setup=recommended';
  return { ok: true, user: publicUser(user), next };
}

// Second step needed after a password? Email links and passkeys are complete sign-in methods on their own.
function needsSecondFactor(user) {
  if (!mfa.has2fa(user)) return null;
  return { mfa: true, mfaToken: auth.createPendingMfa(user, 'password'), methods: mfa.mfaMethods(user) };
}

// Address used in sign-in emails. Set when sign-in is switched on (from the admin's browser)
// so links never depend on a Host header supplied by whoever requests a sign-in.
function publicBaseUrl(req) {
  const u = sys().auth.publicUrl;
  if (u) return u.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

// Block cross-site form posts (CSRF) once sign-in is on: state-changing requests must come
// from this site. Browsers always send Origin on cross-site POST/PUT/DELETE.
app.use((req, res, next) => {
  if (!authOn() || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  let host;
  try { host = new URL(origin).host; } catch { host = null; }
  const pub = sys().auth.publicUrl ? new URL(sys().auth.publicUrl).host : null;
  if (host && (host === req.get('host') || host === pub)) return next();
  res.status(403).json({ error: 'Cross-site request blocked' });
});

// Sign-in page and its assets are reachable without a session.
// HTML is always revalidated so a deploy never pairs new markup with stale assets.
// The base stylesheet is inlined into the sign-in page for first paint (no render-blocking CSS request).
const PUBLIC_DIR = path.join(__dirname, 'public');
const NO_CACHE = { 'Cache-Control': 'no-cache' };
const LONG_CACHE = 'public, max-age=31536000, immutable';
const LOGIN_HTML = (() => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'login.html'), 'utf8');
  const css = fs.readFileSync(path.join(PUBLIC_DIR, 'styles.css'), 'utf8').replace(/<\/style/gi, '<\\/style');
  return html.replace('<!-- base styles (inlined for first paint) -->', () => `<style>\n${css}\n</style>`);
})();
app.get(['/login', '/login.html'], (req, res) => {
  res.set(NO_CACHE).type('html').send(LOGIN_HTML);
});
// Versioned CSS/JS is immutable for a year; unversioned requests revalidate.
for (const f of ['login.js', 'webauthn.js', 'auth-early.js', 'styles.css', 'features.css']) {
  app.get('/' + f, (req, res) => {
    res.set('Cache-Control', req.query && req.query.v ? LONG_CACHE : 'no-cache');
    res.sendFile(path.join(PUBLIC_DIR, f));
  });
}

// PWA / Android Trusted Web Activity metadata. Public so Chrome can verify the
// wrapper and load the manifest and icons before anyone signs in.
const ANDROID_PACKAGE = 'uk.sarecurity.feed';
const ANDROID_CERT_SHA256 = '79:E6:22:34:93:D0:AD:26:9B:31:92:32:C9:9B:A5:BF:92:8C:B8:52:8A:39:4C:93:F6:27:01:58:65:81:0B:85';
const APP_ICON_VERSION = '20261223j';
const APP_ICON_IDS = new Set(['classic', ...store.THEMES]);
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
    target: {
      namespace: 'android_app',
      package_name: ANDROID_PACKAGE,
      sha256_cert_fingerprints: [ANDROID_CERT_SHA256],
    },
  }]);
});
app.get('/manifest.webmanifest', (req, res) => {
  const name = store.appName() || 'Sarecurity';
  const requested = String((req.query && req.query.icon) || '');
  const icon = APP_ICON_IDS.has(requested) ? requested : 'classic';
  const iconUrl = (size) => `/icons/icon-${icon}-${size}.png?v=${APP_ICON_VERSION}`;
  res.set({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.json({
    id: '/',
    name,
    short_name: name,
    description: `${name} RSS reader`,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    // Android / Chrome / Edge / iOS share sheet: share a link straight into the app.
    share_target: {
      action: '/share',
      method: 'GET',
      enctype: 'application/x-www-form-urlencoded',
      params: { title: 'title', text: 'text', url: 'url' },
    },
    background_color: '#15171c',
    theme_color: '#15171c',
    icons: [
      { src: iconUrl('192'), sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: iconUrl('512'), sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: iconUrl('maskable-192'), sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: iconUrl('maskable-512'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
});
// Service worker must be at the root scope and reachable without a session so the
// browser can keep checking for updates and receive push messages in the background.
app.get('/sw.js', (req, res) => {
  res.set({
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Service-Worker-Allowed': '/',
  });
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});
app.use('/icons', express.static(path.join(__dirname, 'public', 'icons'), { maxAge: '7d' }));
// Self-hosted default fonts: public so the sign-in page and offline cache can load them,
// and immutable because the URLs carry a version query in styles.css / preload links.
app.use('/fonts', express.static(path.join(__dirname, 'public', 'fonts'), { maxAge: '1y', immutable: true }));

app.get('/api/auth/status', (req, res) => {
  const s = authOn() ? auth.sessionFromReq(req) : null;
  res.json({ enabled: authOn(), methods: sys().auth.methods, appName: store.appName(), branding: sys().branding, user: s ? publicUser(s.user) : null });
});

const FIFTEEN_MIN = 15 * 60000;
app.post('/api/auth/request', wrap(async (req, res) => {
  if (!authOn()) return res.json({ ok: true, disabled: true });
  if (!sys().auth.methods.email) throw bad('Email sign-in is turned off. Sign in with your username and password.', 403);
  auth.rateLimit('req-ip:' + clientIp(req), 20, FIFTEEN_MIN);
  const email = auth.normEmail((req.body || {}).email);
  if (!email) throw bad('Enter a valid email address');
  auth.rateLimit('req-email:' + email, 5, FIFTEEN_MIN);
  if (auth.isAllowed(email)) {
    const minutes = sys().auth.linkMinutes;
    const { code, token } = auth.createChallenge(email, minutes);
    const link = `${publicBaseUrl(req)}/login#token=${token}&email=${encodeURIComponent(email)}`;
    const { html, text } = auth.signInEmail({ appName: store.appName(), link, code, minutes });
    // Not awaited: the reply is identical and equally fast whether or not the address is allowed.
    notify.sendTo(email, `Sign in to ${store.appName()}`, html, text)
      .catch((e) => console.error(`[auth] could not send sign-in email to ${email}: ${e.message}`));
  }
  res.json({ ok: true, message: 'If that address is allowed to sign in, a sign-in link and code are on their way.' });
}));

app.post('/api/auth/verify', wrap(async (req, res) => {
  if (!authOn()) return res.json({ ok: true, disabled: true });
  auth.rateLimit('verify-ip:' + clientIp(req), 30, FIFTEEN_MIN);
  const b = req.body || {};
  const email = b.token ? auth.verifyToken(b.token) : auth.verifyCode(b.email, b.code);
  if (!auth.isAllowed(email)) throw bad('This address is no longer allowed to sign in. Ask your admin.', 403);
  const { user, isNew } = auth.userForEmail(email);
  if (isNew) {
    const ws = store.workspace(user.id); // creates the person's own workspace
    store.run(ws, () => refresh().catch((e) => console.error('[refresh] new user', e.message)));
  }
  res.json(finishSignIn(req, res, user, 'email'));
}));

// ---- Passkey sign-in (complete on its own, no second factor) -------------------------
app.post('/api/auth/passkey/options', wrap(async (req, res) => {
  if (!authOn()) return res.json({ ok: true, disabled: true });
  auth.rateLimit('pk-ip:' + clientIp(req), 60, FIFTEEN_MIN);
  res.json(await mfa.passkeySignInOptions(req));
}));

app.post('/api/auth/passkey', wrap(async (req, res) => {
  if (!authOn()) return res.json({ ok: true, disabled: true });
  auth.rateLimit('pk-ip:' + clientIp(req), 30, FIFTEEN_MIN);
  const b = req.body || {};
  const credId = b.response && b.response.id;
  const user = credId && (store.getSystem().users || []).find((u) => !u.disabled && (u.passkeys || []).some((p) => p.id === credId));
  if (!user) throw bad('That passkey is not registered to an account here.', 401);
  await mfa.passkeyVerify(req, user, b.flowId, b.response);
  res.json(finishSignIn(req, res, user, 'passkey'));
}));

// ---- Password sign-in --------------------------------------------------------------
app.post('/api/auth/password', wrap(async (req, res) => {
  if (!authOn()) return res.json({ ok: true, disabled: true });
  if (!sys().auth.methods.password) throw bad('Password sign-in is turned off. Use the email link instead.', 403);
  const b = req.body || {};
  const identifier = String(b.identifier || '').trim().toLowerCase().slice(0, 254);
  if (!identifier || !b.password) throw bad('Enter your username (or email) and password');
  auth.rateLimit('pw-ip:' + clientIp(req), 30, FIFTEEN_MIN);
  auth.rateLimit('pw-id:' + identifier, 10, FIFTEEN_MIN);
  const user = auth.findUserByLogin(identifier);
  const usable = user && !user.disabled ? user.passwordHash : null;
  const ok = await mfa.verifyPassword(String(b.password).slice(0, 256), usable); // same cost when the account doesn't exist
  if (!ok) throw bad('Incorrect username or password.', 401);
  res.json(needsSecondFactor(user) || finishSignIn(req, res, user, 'password'));
}));

// ---- Second factor (after password or email) -------------------------------------------
function pendingUser(token) {
  const p = auth.getPendingMfa(token);
  const user = auth.findUser(p.userId);
  if (!user || user.disabled) { auth.finishPendingMfa(p.key); throw bad('That sign-in has expired. Please start again.', 401); }
  return { p, user };
}

app.post('/api/auth/mfa', wrap(async (req, res) => {
  auth.rateLimit('mfa-ip:' + clientIp(req), 30, FIFTEEN_MIN);
  const b = req.body || {};
  const { p, user } = pendingUser(b.mfaToken);
  let used;
  if (b.method === 'recovery') {
    if (!mfa.useRecoveryCode(user, b.code)) { auth.failPendingMfa(p.key); throw bad('That recovery code is not valid or has already been used.', 401); }
    used = 'recovery';
  } else {
    if (!(user.totp && user.totp.enabled)) throw bad('No authenticator app is set up on this account.');
    const step = mfa.verifyTotp(user.totp.secret, b.code, user.totp.lastStep ?? -1);
    if (step === null) { auth.failPendingMfa(p.key); throw bad('That code is not right. Enter the current code from your authenticator app.', 401); }
    user.totp.lastStep = step;
    used = 'totp';
  }
  auth.finishPendingMfa(p.key);
  res.json(finishSignIn(req, res, user, p.method, used));
}));

app.post('/api/auth/mfa/passkey-options', wrap(async (req, res) => {
  const { p, user } = pendingUser((req.body || {}).mfaToken);
  if (!(user.passkeys || []).length) throw bad('No passkey is set up on this account.');
  res.json(await mfa.passkeyAuthOptions(req, user, p.key));
}));

app.post('/api/auth/mfa/passkey', wrap(async (req, res) => {
  auth.rateLimit('mfa-ip:' + clientIp(req), 30, FIFTEEN_MIN);
  const b = req.body || {};
  const { p, user } = pendingUser(b.mfaToken);
  try { await mfa.passkeyVerify(req, user, p.key, b.response); } catch (e) { auth.failPendingMfa(p.key); throw e; }
  auth.finishPendingMfa(p.key);
  res.json(finishSignIn(req, res, user, p.method, 'passkey'));
}));

app.post('/api/auth/logout', (req, res) => {
  const s = auth.sessionFromReq(req);
  if (s) auth.revokeSession(s.hash);
  auth.clearSessionCookie(req, res);
  res.json({ ok: true });
});

// The Android app exchanges a one-time pairing code (created in Settings) for a device token.
app.post('/api/auto/pair', wrap(async (req, res) => {
  auth.rateLimit('auto-pair-ip:' + clientIp(req), 20, FIFTEEN_MIN);
  const b = req.body || {};
  const r = auth.pairAutoDevice(b.code, b.deviceName);
  res.json({ ok: true, token: r.token, device: r.device, user: publicUser(r.user), appName: store.appName(), server: publicBaseUrl(req) });
}));

// ---- Access gate ---------------------------------------------------------------
// While a password change or (required) 2FA setup is pending, only these are reachable.
const RESTRICTED_OK = /^\/(account(\.html|\.js)?|auth-early\.js|webauthn\.js|styles\.css|features\.css|branding\/.*)$|^\/api\/(me|security|auth)(\/|$)/;
// Sign-in off: everyone is the owner (single-user mode, as before).
// Sign-in on: a valid, unexpired session is required for the app and every API.
app.use((req, res, next) => {
  if (!authOn()) { req.user = ownerUser(); return next(); }
  const s = auth.sessionFromReq(req);
  if (s) {
    req.user = s.user;
    req.session = s;
    const r = restriction(s.user);
    if (!r || RESTRICTED_OK.test(req.path)) return next();
    if (req.path.startsWith('/api/')) return res.status(403).json({ error: r === 'password' ? 'Choose a new password first.' : 'Set up two-factor authentication first.', restricted: r });
    if (req.method === 'GET') return res.redirect(302, '/account?setup=' + r);
    return res.status(403).end();
  }
  // Android Auto device tokens are only accepted for the read-only car API.
  const device = auth.deviceFromReq(req);
  if (device) {
    if (restriction(device.user)) return res.status(403).json({ error: 'Finish account setup in the app first.' });
    if (req.path.startsWith('/api/auto/')) {
      req.user = device.user;
      req.autoDevice = device.device;
      return next();
    }
  }
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Please sign in', signIn: true });
  if (req.method === 'GET') {
    const next_ = req.originalUrl && req.originalUrl !== '/' ? '?next=' + encodeURIComponent(req.originalUrl) : '';
    return res.redirect(302, '/login' + next_);
  }
  res.status(401).end();
});

app.get('/account', (req, res) => res.sendFile(path.join(__dirname, 'public', 'account.html'), { headers: NO_CACHE }));

// PWA share target: the app shell handles ?url=&title=&text= client-side and offers
// to save the page, add its feed or send it to AI analysis. Signed-out visitors are
// sent through /login?next=/share?... by the access gate above, then returned here.
app.get('/share', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html'), { headers: NO_CACHE }));

// Run the rest of the request inside the signed-in person's own workspace.
app.use((req, res, next) => store.run(store.workspace(req.user.id), next));

app.get('/custom.css', (req, res) => {
  res.set('Content-Type', 'text/css; charset=utf-8').set('Cache-Control', 'no-cache');
  res.send(String(db.settings.customCss || '').replace(/<\/style/gi, ''));
});
// Content-addressed by ?v=: safe to cache for a year. Everything else revalidates.
app.use((req, res, next) => {
  if (req.query && req.query.v && /\.(css|js)$/i.test(req.path)) res.set('Cache-Control', LONG_CACHE);
  next();
});
app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res) => { if (!res.get('Cache-Control')) res.set('Cache-Control', 'no-cache'); },
}));

const feedById = (id) => db.feeds.find((f) => f.id === id);
const getArticle = (id) => { const a = db.articles[id]; if (!a) throw bad('Article not found', 404); return a; };

// ---- Android Auto ------------------------------------------------------------
// The Android app pairs once with a code from Settings, then browses these read-only endpoints
// with its device token and reads articles aloud using the phone's text-to-speech engine.
const autoPlain = (html) => String(html || '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#39;|&apos;/gi, "'")
  .replace(/&quot;/gi, '"').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
  .replace(/\s+/g, ' ').trim();

function autoArticleItem(a) {
  return {
    id: 'article:' + a.id,
    articleId: a.id,
    title: a.title || 'Untitled',
    subtitle: a.feedTitle || '',
    artist: a.feedTitle || '',
    playable: true,
    browsable: false,
    artwork: /^https?:\/\//i.test(a.image || '') ? a.image : null,
    published: a.published || null,
    summary: (a.summary || '').slice(0, 300),
    read: !!a.read,
  };
}

function autoFolder(id, title, subtitle) {
  return { id, title, subtitle: subtitle || '', browsable: true, playable: false };
}

function autoLibrary(parent, q) {
  const id = String(parent || 'root');
  const folder = (fid, title, subtitle) => autoFolder(fid, title, subtitle);
  if (id === 'root') {
    const all = Object.values(db.articles).filter((a) => !a.hidden);
    return {
      id: 'root', title: store.appName(), items: [
        folder('latest', 'Latest news', `${all.length} article(s)`),
        folder('unread', 'Unread', `${all.filter((a) => !a.read).length} unread`),
        folder('alerts', 'Alerts', 'Articles that matched an alert'),
        folder('saved', 'Saved pages', 'Pages you saved to read'),
        folder('later', 'Read later', 'Articles marked for later'),
        folder('starred', 'Starred', 'Starred articles'),
        folder('feeds', 'Feeds', 'Browse by source'),
      ],
    };
  }
  if (id === 'feeds') {
    return {
      id: 'feeds', title: 'Feeds',
      items: db.feeds.filter((f) => f.type !== 'saved' && f.enabled !== false)
        .map((f) => folder('feed:' + f.id, f.title || 'Feed', f.category || '')),
    };
  }
  if (id.startsWith('feed:')) {
    const fid = id.slice(5);
    const f = feedById(fid);
    if (!f) throw bad('Feed not found', 404);
    return { id, title: f.title || 'Feed', items: sortArticles(filterArticles({ feedId: fid }), 'newest').slice(0, 60).map(autoArticleItem) };
  }
  const views = {
    latest: { view: 'all' }, unread: { view: 'all', unread: '1' }, alerts: { view: 'alerts' },
    saved: { feedId: feeds.SAVED_FEED_ID }, later: { view: 'later' }, starred: { view: 'starred' },
  };
  const titles = { latest: 'Latest news', unread: 'Unread', alerts: 'Alerts', saved: 'Saved pages', later: 'Read later', starred: 'Starred' };
  if (views[id]) {
    return { id, title: titles[id], items: sortArticles(filterArticles(views[id]), 'newest').slice(0, 60).map(autoArticleItem) };
  }
  if (id === 'search') {
    const query = String(q || '').trim().slice(0, 120);
    return {
      id: 'search', title: query ? `Search: ${query}` : 'Search',
      items: query ? sortArticles(filterArticles({ view: 'all', q: query }), 'newest').slice(0, 40).map(autoArticleItem) : [],
    };
  }
  throw bad('Unknown library folder', 404);
}

app.post('/api/auto/pairing', wrap(async (req, res) => {
  if (restriction(req.user)) throw bad('Finish account setup first', 403);
  const p = auth.createAutoPairing(req.user);
  res.json({ ...p, deepLink: 'sarecurity://pair?code=' + encodeURIComponent(p.code), appName: store.appName() });
}));

app.get('/api/auto/devices', (req, res) => {
  res.json({ devices: auth.listAutoDevices(req.user), current: req.autoDevice ? req.autoDevice.id : null });
});

app.delete('/api/auto/devices/:id', wrap(async (req, res) => {
  if (!auth.revokeAutoDevice(req.user, req.params.id)) throw bad('Device not found', 404);
  res.json({ ok: true });
}));

app.get('/api/auto/library', wrap(async (req, res) => {
  res.json(autoLibrary(req.query.parent, req.query.q));
}));

app.get('/api/auto/item', wrap(async (req, res) => {
  const id = String(req.query.id || '');
  if (id === 'root') return res.json({ item: { id: 'root', title: store.appName(), browsable: true, playable: false } });
  if (id.startsWith('article:')) return res.json({ item: autoArticleItem(getArticle(id.slice(8))) });
  if (id.startsWith('feed:')) {
    const f = feedById(id.slice(5));
    if (!f) throw bad('Feed not found', 404);
    return res.json({ item: autoFolder(id, f.title || 'Feed', f.category || '') });
  }
  const root = autoLibrary('root');
  const feedsFolder = autoLibrary('feeds');
  const found = [...root.items, ...feedsFolder.items].find((x) => x.id === id);
  if (!found) throw bad('Not found', 404);
  res.json({ item: found });
}));

app.get('/api/auto/articles/:id', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  const parts = [a.title];
  if (a.feedTitle) parts.push('From ' + a.feedTitle);
  if (a.published) {
    const d = new Date(a.published);
    if (!Number.isNaN(d.getTime())) parts.push('Published ' + d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }));
  }
  if (a.summary) parts.push(autoPlain(a.summary));
  if (a.ai && a.ai.summary) parts.push('AI summary: ' + autoPlain(a.ai.summary));
  if (a.fullContent) parts.push(autoPlain(a.fullContent));
  let text = parts.filter(Boolean).join('. ').replace(/\s+/g, ' ').trim();
  const max = 3800;
  if (text.length > max) text = text.slice(0, max).replace(/\s+\S*$/, '') + '. End of summary. Open the app to read the full article.';
  res.json({
    id: a.id, title: a.title || 'Untitled', feedTitle: a.feedTitle || '', published: a.published || null,
    link: a.link || '', text, read: !!a.read, saved: a.feedId === feeds.SAVED_FEED_ID,
  });
}));

app.post('/api/auto/articles/:id/read', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  if (!a.read) { a.read = true; store.save(); }
  res.json({ ok: true, read: true });
}));

// ---- Refresh orchestration -------------------------------------------------
const refreshing = new Map(); // workspace id -> promise
function refresh(list) {
  const ws = store.get();
  if (refreshing.has(ws._id)) return refreshing.get(ws._id);
  const p = (async () => {
    const fresh = await feeds.refreshFeeds(ws, list || ws.feeds);
    feeds.prune(ws);
    store.save(ws);
    notify.onNewArticles(fresh).catch((e) => console.error('[notify]', e));
    return fresh.length;
  })().finally(() => refreshing.delete(ws._id));
  refreshing.set(ws._id, p);
  return p;
}

// Fetch newly added feeds in the background. If another refresh is already running for
// this workspace, wait for it to finish and then run ours, so new feeds are not skipped.
function refreshAdded(ws, list) {
  if (!list || !list.length) return;
  if (refreshing.has(ws._id)) {
    refreshing.get(ws._id).catch(() => {}).then(() => refreshAdded(ws, list));
    return;
  }
  store.run(ws, () => refresh(list)).catch((e) => console.error('[refresh]', e.message || e));
}

// Run fn inside each person's workspace, one after another (feed downloads are shared via a cache).
async function forEachWorkspace(label, fn) {
  for (const ws of store.allWorkspaces()) {
    try { await store.run(ws, () => fn(ws)); } catch (e) { console.error(`[${label}] ${ws._id}:`, e.message || e); }
  }
}

let refreshTimer = null;
function scheduleRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => forEachWorkspace('refresh', () => refresh()), sys().refreshMinutes * 60000);
}
setInterval(() => forEachWorkspace('boost', (ws) => {
  const boosted = ws.feeds.filter((f) => f.boost && f.enabled);
  if (boosted.length && !refreshing.has(ws._id)) return refresh(boosted);
}), BOOST_MINUTES * 60000);

// ---- Feeds -----------------------------------------------------------------
function publicFeed(f, unread) {
  const { snapshot, auth, ...rest } = f;
  return { ...rest, auth: auth ? { user: auth.user, pass: auth.pass ? MASK : '' } : null, unread: unread || 0 };
}

app.get('/api/feeds', (req, res) => {
  const unread = {}, tags = {}, alertCounts = {};
  let all = 0, starred = 0, alerts = 0, later = 0;
  for (const a of Object.values(db.articles)) {
    if (a.hidden) continue;
    if (!a.read) {
      unread[a.feedId] = (unread[a.feedId] || 0) + 1;
      all++;
      if (a.matches && a.matches.length) alerts++;
      for (const m of a.matches || []) alertCounts[m] = (alertCounts[m] || 0) + 1;
    }
    if (a.starred) starred++;
    if (a.readLater) later++;
    for (const t of a.tags || []) tags[t] = (tags[t] || 0) + 1;
  }
  res.json({
    feeds: db.feeds.map((f) => publicFeed(f, unread[f.id])),
    totals: { all, starred, alerts, later },
    tags,
    alerts: (db.settings.rules || []).filter((r) => r.actions && r.actions.alert).map((r) => ({ ...r, unread: alertCounts[r.name] || 0 })),
    folders: folderList(),
    refreshing: refreshing.has(store.get()._id),
    tutorialPending: !!db.meta.tutorialPending,
    locales: feeds.LOCALES,
    cve: db.settings.cve && db.settings.cve.enabled !== false ? cves.summary() : { enabled: false },
  });
});

// The first-run tour is shown once per person; dismissing or finishing it clears the flag.
app.post('/api/setup/complete', wrap(async (req, res) => {
  requireAdmin(req);
  const s = sys();
  s.setup = { ...(s.setup || {}), done: true, version: 1, completedAt: new Date().toISOString(), completedBy: req.user && req.user.id };
  store.saveSystem();
  res.json({ ok: true, setupDone: true });
}));

app.post('/api/onboarding/complete', wrap(async (req, res) => {
  if (db.meta.tutorialPending) {
    delete db.meta.tutorialPending;
    db.meta.tutorialDoneAt = new Date().toISOString();
    store.save();
  }
  res.json({ ok: true });
}));

app.get('/api/catalog', (req, res) => {
  const have = new Set(db.feeds.map((f) => f.url));
  res.json(feeds.CATALOG.map((c) => ({ ...c, subscribed: have.has(c.url) })));
});

// Search for new RSS feeds from the search bar (public Feedly search + built-in catalogue).
app.get('/api/feeds/discover', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q.length < 2) return res.json({ query: q, feeds: [] });
  auth.rateLimit('discover:' + clientIp(req), 180, 15 * 60000);
  const found = await feeds.discoverFeeds(q);
  const have = new Set(db.feeds.map((f) => String(f.url || '').replace(/\/+$/, '').toLowerCase()));
  res.json({
    query: q,
    feeds: found.map((f) => ({ ...f, subscribed: have.has(f.url.replace(/\/+$/, '').toLowerCase()) })),
  });
}));

function cleanAuth(auth) {
  if (!auth || !String(auth.user || '').trim()) return undefined;
  return { user: String(auth.user).trim().slice(0, 200), pass: String(auth.pass || '').slice(0, 500) };
}

async function addFeed({ url, title, category, auth, type = 'rss', network }) {
  url = String(url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw bad('Enter a full http(s) URL');
  const creds = cleanAuth(auth);
  const { parsed, url: feedUrl } = await feeds.parseUrl(url, creds);
  if (db.feeds.some((f) => f.url === feedUrl)) throw bad('You are already subscribed to that feed', 409);
  const feed = feeds.makeFeed({ url: feedUrl, type, network, auth: creds, title: title || feeds.toText(parsed.title) || feedUrl, category });
  db.feeds.push(feed);
  await feeds.refreshFeeds(db, [feed]);
  store.save();
  return publicFeed(feed);
}

app.post('/api/feeds', wrap(async (req, res) => res.json(await addFeed(req.body || {}))));

// Bulk-add pasted or uploaded RSS/Atom URLs, optionally into an existing or brand-new folder.
app.post('/api/feeds/bulk', wrap(async (req, res) => {
  const b = req.body || {};
  const parsed = feeds.parseUrlList(b.urls !== undefined ? b.urls : b.text);
  if (!parsed.urls.length) {
    throw bad(parsed.invalid.length
      ? `No valid http(s) feed URLs found (first problem: “${parsed.invalid[0]}”)`
      : 'Paste at least one RSS feed URL');
  }
  if (parsed.urls.length > 1000) throw bad('Too many URLs at once (limit 1000). Split the list into smaller batches.');

  const wantedFolder = String(b.folder == null ? '' : b.folder).trim().slice(0, 100);
  if (wantedFolder.toLowerCase() === 'saved') throw bad('The Saved folder is reserved for saved pages');
  const existingFolder = wantedFolder ? folderList().find((f) => f.toLowerCase() === wantedFolder.toLowerCase()) : null;
  const folder = wantedFolder ? (existingFolder || wantedFolder) : '';
  const category = folder || 'Uncategorized';

  const canonical = (u) => { try { return new URL(String(u || '').trim()).toString(); } catch { return String(u || '').trim(); } };
  const existingByUrl = new Map();
  for (const f of db.feeds) {
    const c = canonical(f.url);
    if (!existingByUrl.has(c)) existingByUrl.set(c, f);
  }
  const added = [], moved = [];
  let duplicates = 0;
  for (const url of parsed.urls) {
    const existing = existingByUrl.get(url);
    if (existing) {
      duplicates++;
      // When a folder is chosen, also tidy up feeds from the list that were already subscribed.
      if (folder && (existing.category || 'Uncategorized') !== category) {
        existing.category = category;
        moved.push(existing);
      }
      continue;
    }
    const feed = feeds.makeFeed({ url, category });
    existingByUrl.set(url, feed);
    db.feeds.push(feed);
    added.push(feed);
  }
  let createdFolder = false;
  const changed = added.length + moved.length;
  if (changed) {
    if (folder && !existingFolder) {
      db.settings.folders = [...new Set([...(db.settings.folders || []), folder])];
      createdFolder = true;
    }
    store.save();
  }
  if (added.length) refreshAdded(store.get(), added);
  res.json({
    found: parsed.urls.length,
    added: added.length,
    moved: moved.length,
    duplicates,
    invalidCount: parsed.invalid.length,
    invalid: parsed.invalid.slice(0, 10),
    folder: changed && folder ? folder : null,
    createdFolder,
    feeds: added.map((f) => publicFeed(f)),
  });
}));

app.post('/api/social', wrap(async (req, res) => {
  const { network, value, category } = req.body || {};
  const s = await feeds.socialUrl(network, value);
  res.json(await addFeed({ url: s.url, title: s.title, category: category || 'Social', type: 'social', network }));
}));

// Web feed builder: CSS selectors picked from a page preview. Only simple CSS selectors
// (no scripts) are stored; every selector is syntax-checked before use.
const PICK_KEYS = ['item', 'title', 'link', 'summary', 'image', 'date'];
function cleanPick(pick) {
  if (!pick || typeof pick !== 'object' || Array.isArray(pick)) return null;
  const out = {};
  for (const k of PICK_KEYS) {
    const v = pick[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 300);
  }
  if (!out.item) return null;
  for (const k of PICK_KEYS) if (out[k] && !extract.isValidSelector(out[k])) throw bad(`Invalid CSS selector for ${k}`);
  return out;
}

// Rate limit page previews (each one fetches an external page for the signed-in user).
const previewHits = new Map();
function previewLimit(req) {
  const ip = clientIp(req) || 'unknown';
  const now = Date.now(), win = 15 * 60000, max = 120;
  const list = (previewHits.get(ip) || []).filter((t) => now - t < win);
  if (list.length >= max) throw bad('Too many page previews. Please wait a few minutes and try again.', 429);
  list.push(now);
  previewHits.set(ip, list);
  if (previewHits.size > 2000) for (const [k, v] of previewHits) if (!v.length || now - v[v.length - 1] >= win) previewHits.delete(k);
}

app.post('/api/webfeed/preview', wrap(async (req, res) => {
  const b = req.body || {};
  const url = String(b.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw bad('Enter a full http(s) URL');
  previewLimit(req);
  const mode = b.mode === 'items' ? 'items' : (b.selector ? 'changes' : '');
  let selector = '', pick = null;
  if (mode === 'items') {
    pick = cleanPick(b.pick);
    if (!pick) throw bad('Choose the element that repeats for each item');
  } else if (mode === 'changes') {
    selector = String(b.selector || '').trim().slice(0, 300);
    if (!extract.isValidSelector(selector)) throw bad('Invalid CSS selector');
  }
  try {
    res.json(await feeds.previewWebFeed(url, { auth: cleanAuth(b.auth), mode, selector, pick }));
  } catch (e) {
    throw bad(e.message || 'Could not load that page', e.status || 502);
  }
}));

// Create a monitored page (whole page or a selected area) or an element-picked web feed.
app.post('/api/monitors', wrap(async (req, res) => {
  const b = req.body || {};
  const u = String(b.url || '').trim();
  if (!/^https?:\/\//i.test(u)) throw bad('Enter a full http(s) URL');
  const mode = b.mode === 'items' ? 'items' : 'changes';
  let pick = null, selector = '';
  if (mode === 'items') {
    pick = cleanPick(b.pick);
    if (!pick) throw bad('Choose the element that repeats for each item');
  } else if (typeof b.selector === 'string' && b.selector.trim()) {
    selector = b.selector.trim().slice(0, 300);
    if (!extract.isValidSelector(selector)) throw bad('Invalid CSS selector');
  }
  const same = db.feeds.find((f) => f.type === 'monitor' && f.url === u && (f.selector || '') === selector && JSON.stringify(f.pick || null) === JSON.stringify(pick));
  if (same) throw bad(mode === 'items' ? 'That page selection is already a web feed' : 'That page is already monitored', 409);
  const feed = feeds.makeFeed({ url: u, type: 'monitor', title: String(b.title || '').trim(), category: b.category, auth: cleanAuth(b.auth) });
  feed.id = 'f_m' + feed.id.slice(2);
  // The same page can be monitored several ways (whole page, one area, several feeds), so ids must be unique per selection.
  if (db.feeds.some((f) => f.id === feed.id)) {
    do { feed.id = 'f_m' + crypto.randomBytes(6).toString('hex'); } while (db.feeds.some((f) => f.id === feed.id));
  }
  if (mode === 'items') {
    feed.mode = 'items';
    feed.pick = pick;
  } else {
    feed.watch = String(b.watch || '').trim().slice(0, 200) || undefined;
    if (selector) feed.selector = selector;
  }
  db.feeds.push(feed);
  await feeds.refreshFeeds(db, [feed]); // takes the baseline snapshot / initial items
  if (feed.error) { db.feeds.splice(db.feeds.indexOf(feed), 1); throw bad(feed.error); }
  store.save();
  res.json(publicFeed(feed));
}));

app.post('/api/saved', wrap(async (req, res) => {
  const a = await feeds.savePage(db, String((req.body || {}).url || '').trim());
  store.save();
  res.json({ id: a.id, title: a.title });
}));

app.delete('/api/saved', wrap(async (req, res) => {
  const ids = Object.keys(db.articles).filter((id) => db.articles[id].feedId === feeds.SAVED_FEED_ID);
  ids.forEach((id) => delete db.articles[id]);
  store.save();
  res.json({ ok: true, count: ids.length });
}));

app.post('/api/searches', wrap(async (req, res) => {
  const { query, provider = 'google', category = 'Searches', title, locale } = req.body || {};
  const q = String(query || '').trim();
  if (!q) throw bad('Enter a search query');
  const loc = feeds.LOCALES.includes(locale) ? locale : db.settings.searchLocale;
  const prov = provider === 'bing' ? 'bing' : 'google';
  const url = feeds.searchUrl(q, prov, loc);
  if (db.feeds.some((f) => f.url === url)) throw bad('That search already exists', 409);
  const langTag = loc !== db.settings.searchLocale ? ` [${loc}]` : '';
  const feed = feeds.makeFeed({ type: 'search', url, query: q, provider: prov, locale: loc, category, title: title || `"${q}"${langTag}` });
  db.feeds.push(feed);
  await feeds.refreshFeeds(db, [feed]);
  store.save();
  res.json(publicFeed(feed));
}));

app.patch('/api/feeds/:id', wrap(async (req, res) => {
  const f = feedById(req.params.id);
  if (!f) throw bad('Feed not found', 404);
  const { title, category, enabled, boost, autoFull, auth, watch } = req.body || {};
  if (typeof title === 'string' && title.trim()) f.title = title.trim().slice(0, 200);
  if (typeof category === 'string') f.category = category.trim().slice(0, 100) || 'Uncategorized';
  if (typeof enabled === 'boolean' && f.type !== 'saved') f.enabled = enabled;
  if (typeof boost === 'boolean') f.boost = boost;
  if (typeof autoFull === 'boolean') f.autoFull = autoFull;
  if (typeof watch === 'string' && f.type === 'monitor' && f.mode !== 'items') { f.watch = watch.trim().slice(0, 200) || undefined; f.snapshot = undefined; }
  if (auth && typeof auth === 'object') {
    if (!String(auth.user || '').trim()) f.auth = undefined;
    else f.auth = { user: String(auth.user).trim(), pass: auth.pass === MASK && f.auth ? f.auth.pass : String(auth.pass || '') };
  }
  for (const a of Object.values(db.articles)) if (a.feedId === f.id) a.feedTitle = f.title;
  store.save();
  res.json(publicFeed(f));
}));

app.delete('/api/feeds/:id', wrap(async (req, res) => {
  const i = db.feeds.findIndex((x) => x.id === req.params.id);
  if (i === -1) throw bad('Feed not found', 404);
  if (db.feeds[i].type === 'saved') throw bad('The Saved pages feed cannot be removed');
  const [f] = db.feeds.splice(i, 1);
  for (const [id, a] of Object.entries(db.articles)) if (a.feedId === f.id && !a.starred && !a.readLater) delete db.articles[id];
  store.save();
  res.json({ ok: true });
}));

app.post('/api/feeds/:id/refresh', wrap(async (req, res) => {
  const f = feedById(req.params.id);
  if (!f) throw bad('Feed not found', 404);
  res.json({ newCount: await refresh([f]) });
}));

app.post('/api/refresh', wrap(async (req, res) => res.json({ newCount: await refresh() })));

app.post('/api/restore-defaults', wrap(async (req, res) => {
  const have = new Set(db.feeds.map((f) => f.url));
  const add = feeds.defaultFeeds(db.settings.searchLocale).filter((f) => !have.has(f.url));
  db.feeds.push(...add);
  store.save();
  refreshAdded(store.get(), add);
  res.json({ added: add.length });
}));

// ---- Articles --------------------------------------------------------------
const SEV_W = { Critical: 50, High: 30, Medium: 15, Low: 5, Informational: 0 };
const priority = (a) =>
  (a.ai && SEV_W[a.ai.severity] || 0) + (a.matches && a.matches.length ? 25 : 0) + (a.starred ? 10 : 0) - (Date.now() - Date.parse(a.published)) / 3600000 / 2;

function filterArticles(q) {
  const { view = 'all', feedId, category, tag } = q;
  let feedIds = null;
  if (feedId) feedIds = new Set([feedId]);
  else if (category) feedIds = new Set(db.feeds.filter((f) => (f.category || 'Uncategorized') === category).map((f) => f.id));
  const terms = String(q.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const unreadOnly = q.unread === '1' || q.unread === true;
  return Object.values(db.articles).filter((a) => {
    if (a.hidden && view !== 'hidden') return false;
    if (view === 'hidden' && !a.hidden) return false;
    if (feedIds && !feedIds.has(a.feedId)) return false;
    if (view === 'starred' && !a.starred) return false;
    if (view === 'later' && !a.readLater) return false;
    if (view === 'alerts' && !(a.matches && a.matches.length)) return false;
    if (q.alert && !(a.matches || []).includes(q.alert)) return false;
    if (tag && !(a.tags || []).includes(tag)) return false;
    if (unreadOnly && a.read) return false;
    if (terms.length) {
      const mentionTerms = a.ai && a.ai.mentions ? Object.values(a.ai.mentions).flat().join(' ') : '';
      const hay = `${a.title} ${a.summary} ${a.feedTitle || ''} ${(a.ai && a.ai.summary) || ''} ${mentionTerms} ${a.note || ''} ${(a.tags || []).join(' ')}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

function sortArticles(list, sort) {
  if (sort === 'oldest') return list.sort((a, b) => a.published.localeCompare(b.published));
  if (sort === 'priority') return list.map((a) => [priority(a), a]).sort((x, y) => y[0] - x[0]).map((x) => x[1]);
  return list.sort((a, b) => b.published.localeCompare(a.published));
}

const light = (a) => ({
  id: a.id, feedId: a.feedId, feedTitle: a.feedTitle, title: a.title, link: a.link, author: a.author,
  published: a.published, summary: (a.summary || '').slice(0, 240), image: a.image, read: a.read, starred: a.starred,
  readLater: !!a.readLater, tags: a.tags || [], hasNote: !!a.note, video: a.video || null, duplicate: !!a.duplicate,
  matches: a.matches || [], severity: a.ai ? a.ai.severity : null,
});

app.get('/api/articles', (req, res) => {
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const list = sortArticles(filterArticles(req.query), req.query.sort);
  res.json({ total: list.length, items: list.slice(offset, offset + limit).map(light) });
});

app.get('/api/articles/:id', wrap(async (req, res) => res.json(getArticle(req.params.id))));

const cleanTags = (t) => [...new Set((Array.isArray(t) ? t : []).map((x) => String(x).trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 20);

app.patch('/api/articles/:id', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  const b = req.body || {};
  if (typeof b.read === 'boolean') a.read = b.read;
  if (typeof b.starred === 'boolean') a.starred = b.starred;
  if (typeof b.readLater === 'boolean') a.readLater = b.readLater;
  if (typeof b.note === 'string') a.note = b.note.slice(0, 20000);
  if (Array.isArray(b.tags)) a.tags = cleanTags(b.tags);
  if (typeof b.hidden === 'boolean') a.hidden = a.hiddenManual = b.hidden;
  store.save();
  res.json(light(a));
}));

app.delete('/api/articles/:id', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  if (a.feedId !== feeds.SAVED_FEED_ID) throw bad('Only saved pages can be deleted');
  delete db.articles[a.id];
  store.save();
  res.json({ ok: true, id: a.id });
}));

app.post('/api/articles/mark-read', wrap(async (req, res) => {
  const list = Array.isArray(req.body.ids) ? req.body.ids.map((id) => db.articles[id]).filter(Boolean) : filterArticles(req.body || {});
  list.forEach((a) => (a.read = true));
  store.save();
  res.json({ count: list.length });
}));

app.post('/api/articles/bulk', wrap(async (req, res) => {
  const { ids, action, value } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) throw bad('No articles selected');
  const list = ids.slice(0, 2000).map((id) => db.articles[id]).filter(Boolean);
  const tag = String(value || '').trim().toLowerCase().slice(0, 40);
  if (action === 'delete' && list.some((a) => a.feedId !== feeds.SAVED_FEED_ID)) throw bad('Only saved pages can be deleted');
  const ops = {
    read: (a) => (a.read = true), unread: (a) => (a.read = false),
    star: (a) => (a.starred = true), unstar: (a) => (a.starred = false),
    later: (a) => (a.readLater = true), unlater: (a) => (a.readLater = false),
    hide: (a) => (a.hidden = a.hiddenManual = true), unhide: (a) => (a.hidden = a.hiddenManual = false),
    tag: (a) => { if (tag) a.tags = cleanTags([...(a.tags || []), tag]); },
    untag: (a) => { a.tags = (a.tags || []).filter((t) => t !== tag); },
    delete: (a) => { delete db.articles[a.id]; },
  };
  if (!ops[action]) throw bad('Unknown action');
  list.forEach(ops[action]);
  store.save();
  res.json({ count: list.length });
}));

app.post('/api/articles/:id/full', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  const r = await feeds.loadFull(a, feedById(a.feedId));
  a.fullContent = r.html;
  if (!a.image && r.image) a.image = r.image;
  if (!a.author && r.byline) a.author = r.byline;
  store.save();
  res.json({ fullContent: a.fullContent });
}));

app.get('/api/alerts', (req, res) => {
  const since = Date.parse(req.query.since || '') || Date.now() - 3600000;
  const names = rules.alertNames(db.settings, 'desktop');
  const items = Object.values(db.articles)
    .filter((a) => !a.hidden && !a.read && (a.matches || []).some((m) => names.has(m)) && Date.parse(a.fetchedAt) > since)
    .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))
    .slice(0, 10)
    .map(light);
  res.json({ now: new Date().toISOString(), items });
});

// ---- Web Push notifications -------------------------------------------------
app.get('/api/push/key', wrap(async (req, res) => {
  res.json({ publicKey: push.publicKey(), ...push.state(db) });
}));

app.post('/api/push/status', wrap(async (req, res) => {
  const b = req.body || {};
  res.json(push.state(db, typeof b.endpoint === 'string' ? b.endpoint : ''));
}));

app.post('/api/push/subscribe', wrap(async (req, res) => {
  const b = req.body || {};
  res.json({ ok: true, ...push.subscribe(db, b.subscription, req.get('user-agent')) });
}));

app.post('/api/push/unsubscribe', wrap(async (req, res) => {
  const b = req.body || {};
  if (typeof b.endpoint !== 'string' || !b.endpoint.trim()) throw bad('Missing push subscription endpoint');
  res.json({ ok: true, ...push.unsubscribe(db, b.endpoint) });
}));

app.post('/api/push/test', wrap(async (req, res) => {
  const b = req.body || {};
  res.json(await push.sendTest(db, typeof b.endpoint === 'string' ? b.endpoint : ''));
}));

// ---- AI --------------------------------------------------------------------
function aiCfg(req, kind = 'ai') {
  const c = db.settings.ai;
  if (!c.enabled) throw bad('AI features are disabled. Enable them in Settings → AI.');
  if (req && req.user) {
    if (!isAdmin(req)) auth.rateLimit('ai:' + req.user.id, 20, 5 * 60000);
    const gate = aipolicy.claim(req.user.id, kind);
    if (!gate.ok) throw bad(gate.error, gate.status);
  }
  return ai.resolveConfig(c);
}

// CVE context for AI: only when the tracker is switched on, and only when data is cached.
const cveEnabled = () => !!(db.settings.cve && db.settings.cve.enabled !== false);
const cveCtxFor = (a) => (cveEnabled() ? cves.contextForArticle(a) : '');
const cveCtxForArticles = (list) => (cveEnabled() ? cves.contextForArticles(list) : '');

app.post('/api/articles/:id/analyze', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  const cfg = aiCfg(req, 'analyze');
  a.ai = await ai.analyzeArticle(cfg, a, cveCtxFor(a));
  store.save();
  res.json(a.ai);
}));

app.post('/api/articles/:id/ask', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  const question = String((req.body || {}).question || '').trim().slice(0, 2000);
  if (!question) throw bad('Enter a question');
  const cfg = aiCfg(req, 'ask');
  const r = await ai.ask(cfg, a, question, cveCtxFor(a));
  a.qa = [{ q: question, a: r.answer, model: r.model, provider: r.provider, providerLabel: r.providerLabel, at: new Date().toISOString() }, ...(a.qa || [])].slice(0, 10);
  store.save();
  res.json({ answer: r.answer, model: r.model, providerLabel: r.providerLabel, qa: a.qa });
}));

app.post('/api/articles/:id/translate', wrap(async (req, res) => {
  const a = getArticle(req.params.id);
  const lang = String((req.body || {}).lang || '').trim().slice(0, 40);
  if (!lang) throw bad('Choose a language');
  const cfg = aiCfg(req, 'translate');
  const r = await ai.translate(cfg, a, lang);
  a.translation = { lang, ...r, at: new Date().toISOString() };
  store.save();
  res.json(a.translation);
}));

const refItems = (list) => list.map((a) => ({ id: a.id, title: a.title, link: a.link, feedTitle: a.feedTitle }));

// ---- On-device Gemini Nano (browser Prompt API) ----------------------------
// The server prepares the prompt/data and parses/stores the result; the browser runs
// Gemini Nano locally via Chrome's built-in LanguageModel API and sends back the text.
const NANO_STAMP = { model: 'Gemini Nano', provider: 'nano', providerLabel: 'Gemini Nano (on-device)' };

function nanoBriefingContext(b) {
  const numOr = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const hours = Math.min(8760, Math.max(1, Math.round(numOr(b.hours, 24))));
  const maxItems = Math.min(60, Math.max(1, Math.round(numOr(b.maxItems, 60))));
  const style = ai.BRIEF_STYLES.includes(b.style) ? b.style : 'standard';
  const length = ai.BRIEF_LENGTHS.includes(b.length) ? b.length : 'standard';
  const unreadOnly = b.unreadOnly === true || b.unread === true || b.unread === '1';
  const since = Date.now() - hours * 3600000;
  const all = filterArticles({ ...b, unread: unreadOnly ? true : undefined })
    .filter((a) => Date.parse(a.published) >= since)
    .sort((a, b) => b.published.localeCompare(a.published));
  if (!all.length) throw bad('No articles in that scope / time window');
  const list = all.slice(0, maxItems);
  const instructions = String(b.instructions || '').trim().slice(0, 3000) || db.settings.briefingPrompt || '';
  return { all, list, hours, maxItems, style, length, since, instructions };
}

function nanoFeature(feature, b) {
  b = b || {};
  if (feature === 'analyze') {
    const a = getArticle(b.id);
    return { messages: ai.analyzeMessages(a, cveCtxFor(a)), finish(text) {
      const out = ai.parseAnalyzeResult(text, NANO_STAMP);
      a.ai = out; store.save(); return out;
    } };
  }
  if (feature === 'ask') {
    const a = getArticle(b.id);
    const question = String(b.question || '').trim().slice(0, 2000);
    if (!question) throw bad('Enter a question');
    return { messages: ai.askMessages(a, question, cveCtxFor(a)), finish(text) {
      const r = ai.parseAskResult(text, NANO_STAMP);
      a.qa = [{ q: question, a: r.answer, model: r.model, provider: r.provider, providerLabel: r.providerLabel, at: new Date().toISOString() }, ...(a.qa || [])].slice(0, 10);
      store.save();
      return { answer: r.answer, model: r.model, provider: r.provider, providerLabel: r.providerLabel, qa: a.qa };
    } };
  }
  if (feature === 'translate') {
    const a = getArticle(b.id);
    const lang = String(b.lang || '').trim().slice(0, 40);
    if (!lang) throw bad('Choose a language');
    return { messages: ai.translateMessages(a, lang), finish(text) {
      const r = ai.parseTranslateResult(text, NANO_STAMP);
      a.translation = { lang, ...r, at: new Date().toISOString() };
      store.save(); return a.translation;
    } };
  }
  if (feature === 'briefing') {
    const ctx = nanoBriefingContext(b);
    return { messages: ai.briefingMessages(ctx.list, `last ${ctx.hours} hours`, ctx.instructions || undefined, { style: ctx.style, length: ctx.length, cveContext: cveCtxForArticles(ctx.list) }), finish(text) {
      const r = ai.parseReportResult(text, NANO_STAMP);
      return { ...r, items: refItems(ctx.list), window: { hours: ctx.hours, since: new Date(ctx.since).toISOString(), maxItems: ctx.maxItems, total: ctx.all.length, used: ctx.list.length, style: ctx.style, length: ctx.length } };
    } };
  }
  if (feature === 'report') {
    const ids = Array.isArray(b.ids) ? b.ids.slice(0, 60) : [];
    const list = ids.map((id) => db.articles[id]).filter(Boolean);
    if (!list.length) throw bad('Select at least one article');
    const instructions = String(b.instructions || '').trim().slice(0, 3000);
    return { messages: ai.reportMessages(list, instructions || undefined, undefined, cveCtxForArticles(list)), finish(text) {
      const r = ai.parseReportResult(text, NANO_STAMP);
      return { ...r, items: refItems(list) };
    } };
  }
  if (feature === 'cve-briefing') {
    if (!cveEnabled()) throw bad('The CVE tracker is turned off. Turn it on in Settings  General.');
    cves.kick();
    const list = cveBriefList(b);
    if (!list.length) throw bad('No CVEs to brief yet. Refresh the CVE tracker or widen the filters.');
    const style = ai.BRIEF_STYLES.includes(b.style) ? b.style : 'standard';
    const length = ai.BRIEF_LENGTHS.includes(b.length) ? b.length : 'standard';
    const instructions = String(b.instructions || '').trim().slice(0, 3000);
    return { messages: ai.cveBriefingMessages(list, instructions || undefined, { style, length }), finish(text) {
      const r = ai.parseReportResult(text, NANO_STAMP);
      return { ...r, items: list.map((c) => ({ id: c.id, title: `${c.id} - ${(c.description || '').slice(0, 110)}`, link: c.url, kev: c.kev, severity: c.severity })), window: { used: list.length, style, length } };
    } };
  }
  if (feature === 'intelligence') {
    const all = filterArticles({ view: 'all' }).sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
    if (!all.length) throw bad('No articles in All articles yet');
    const picked = intel.buildClusters(all);
    const payload = picked.map((c) => ({
      id: c.id, alerts: c.alerts,
      articles: c.articles.slice(0, 8).map((a) => ({
        title: a.title, feedTitle: a.feedTitle, published: a.published,
        summary: ((a.ai && a.ai.summary) || a.summary || '').slice(0, 320),
        severity: a.ai ? a.ai.severity : null, alerts: a.matches || [],
      })),
    }));
    return { messages: ai.intelligenceMessages(payload), finish(text) {
      const result = ai.parseIntelligenceResult(text, NANO_STAMP);
      const byId = new Map((result.stories || []).map((s) => [String(s.id), s]));
      if (!byId.size) throw bad('AI did not return usable story titles. Try again.');
      const at = new Date().toISOString();
      const stories = picked.map((c) => {
        const got = byId.get(String(c.id)) || {};
        const first = c.articles[0];
        const ids = c.articles.map((a) => a.id);
        const title = String(got.title || '').trim().slice(0, 180) || String(first.title || 'Untitled story').slice(0, 180);
        const summary = String(got.summary || '').trim().slice(0, 500) || String((first.ai && first.ai.summary) || first.summary || '').trim().slice(0, 500);
        return { id: intel.storyId(ids), title, summary, articleIds: ids, alerts: c.alerts.slice(0, 20) };
      });
      db.meta.articleIntelligence = {
        at, model: NANO_STAMP.model, provider: NANO_STAMP.provider, providerLabel: NANO_STAMP.providerLabel,
        articleCount: picked.reduce((n, c) => n + c.articles.length, 0), sourceArticles: all.length, stories,
      };
      store.save();
      return { ...seenIntelligence(), generated: true };
    } };
  }
  if (feature === 'test') {
    return { messages: ai.testMessages(), finish(text) {
      return { reply: String(text || '').slice(0, 200), ...NANO_STAMP };
    } };
  }
  throw bad('Unknown Gemini Nano task', 400);
}

function nanoEnabled() {
  const c = db.settings.ai;
  return !!(c && c.enabled && (c.preferNano === true || c.provider === 'nano'));
}

function requireNano(req, kind, claim = true) {
  const c = db.settings.ai;
  if (!c.enabled) throw bad('AI features are disabled. Enable them in Settings  AI.');
  if (!claim) return;
  aiCfg(req, kind || 'nano');
}

const NANO_KIND = { analyze: 'analyze', ask: 'ask', translate: 'translate', briefing: 'briefing', report: 'report', 'cve-briefing': 'cve-briefing', intelligence: 'intelligence', test: 'test' };

app.post('/api/ai/nano/prepare', wrap(async (req, res) => {
  const b = req.body || {};
  const feature = String(b.feature || '');
  if (!NANO_KIND[feature]) throw bad('Unknown Gemini Nano task', 400);
  requireNano(req, NANO_KIND[feature], true);
  const task = nanoFeature(feature, b.body || {});
  res.json({ messages: task.messages, model: NANO_STAMP.model, provider: NANO_STAMP.provider, providerLabel: NANO_STAMP.providerLabel });
}));

app.post('/api/ai/nano/complete', wrap(async (req, res) => {
  const b = req.body || {};
  const feature = String(b.feature || '');
  if (!NANO_KIND[feature]) throw bad('Unknown Gemini Nano task', 400);
  requireNano(req, NANO_KIND[feature], false);
  const text = String(b.text || '').trim();
  if (!text) throw bad('Gemini Nano returned an empty response');
  const task = nanoFeature(feature, b.body || {});
  res.json(task.finish(text));
}));

app.post('/api/ai/briefing', wrap(async (req, res) => {
  const b = req.body || {};
  const numOr = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const hours = Math.min(8760, Math.max(1, Math.round(numOr(b.hours, 24))));
  const maxItems = Math.min(60, Math.max(1, Math.round(numOr(b.maxItems, 60))));
  const style = ai.BRIEF_STYLES.includes(b.style) ? b.style : 'standard';
  const length = ai.BRIEF_LENGTHS.includes(b.length) ? b.length : 'standard';
  const unreadOnly = b.unreadOnly === true || b.unread === true || b.unread === '1';
  const since = Date.now() - hours * 3600000;
  const all = filterArticles({ ...b, unread: unreadOnly ? true : undefined })
    .filter((a) => Date.parse(a.published) >= since)
    .sort((a, b) => b.published.localeCompare(a.published));
  if (!all.length) throw bad('No articles in that scope / time window');
  const list = all.slice(0, maxItems);
  const instructions = String(b.instructions || '').trim().slice(0, 3000) || db.settings.briefingPrompt || '';
  const cfg = aiCfg(req, 'briefing');
  const result = await ai.briefing(cfg, list, `last ${hours} hours`, instructions || undefined, { style, length, cveContext: cveCtxForArticles(list) });
  res.json({ ...result, items: refItems(list), window: { hours, since: new Date(since).toISOString(), maxItems, total: all.length, used: list.length, style, length } });
}));

app.post('/api/ai/report', wrap(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.slice(0, 60) : [];
  const list = ids.map((id) => db.articles[id]).filter(Boolean);
  if (!list.length) throw bad('Select at least one article');
  const instructions = String(req.body.instructions || '').trim().slice(0, 3000);
  const cfg = aiCfg(req, 'report');
  res.json({ ...(await ai.report(cfg, list, instructions || undefined, undefined, cveCtxForArticles(list))), items: refItems(list) });
}));

// ---- Article intelligence ---------------------------------------------------
// Locally group similar articles and their alert matches, then ask AI for one combined
// headline + summary per group (clustering and AI calls live in lib/intelligence.js).
// The latest result is cached per workspace.
const INTEL_FREQUENCIES = ['6h', '12h', 'daily', '2d', 'weekly', 'custom'];
const INTEL_INTERVALS = { '6h': 6 * 3600000, '12h': 12 * 3600000, daily: 24 * 3600000, '2d': 48 * 3600000, weekly: 7 * 86400000 };
const INTEL_AUTO_RETRY_MS = Math.max(250, Number(process.env.INTEL_AUTO_RETRY_MS) || 15 * 60000);
const INTEL_AUTO_TICK_MS = Math.max(250, Number(process.env.INTEL_AUTO_TICK_MS) || 60000);
const intelRunning = new Set();
function intelTimeStr(raw) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw == null ? '' : raw).trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
function intelScheduleCfg(settings) {
  const raw = settings && settings.intelSchedule;
  const frequency = raw && INTEL_FREQUENCIES.includes(raw.frequency) ? raw.frequency : 'daily';
  const customHours = Math.min(720, Math.max(1, Math.round(Number(raw && raw.customHours) || 24)));
  const time = intelTimeStr(raw && raw.time) || '08:00';
  return { enabled: !!(raw && raw.enabled), frequency, customHours, time };
}
function intelIntervalMs(settings) {
  const sc = intelScheduleCfg(settings);
  if (!sc.enabled) return 0;
  return sc.frequency === 'custom' ? sc.customHours * 3600000 : (INTEL_INTERVALS[sc.frequency] || INTEL_INTERVALS.daily);
}
// Next occurrence of the schedule after `ref` (ms). Occurrences are anchored at the
// chosen local time of day. Whole-day schedules step by calendar days so the local
// time stays fixed across daylight-saving changes; shorter/custom intervals repeat
// from that time of day.
function intelNextRunAt(ref, sc, interval) {
  if (!ref || !interval) return null;
  const [hh, mm] = String(sc.time || '08:00').split(':').map(Number);
  const d = new Date(ref);
  if (interval % 86400000 === 0) {
    const stepDays = interval / 86400000;
    const anchor = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, 0, 0).getTime();
    const k = Math.floor((ref - anchor) / interval) + 1;
    let cand = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k * stepDays, hh, mm, 0, 0);
    for (let i = 0; i < 4 && cand.getTime() <= ref; i++) cand = new Date(cand.getFullYear(), cand.getMonth(), cand.getDate() + stepDays, hh, mm, 0, 0);
    for (let i = 0; i < 4; i++) {
      const prev = new Date(cand.getFullYear(), cand.getMonth(), cand.getDate() - stepDays, hh, mm, 0, 0);
      if (prev.getTime() > ref) cand = prev; else break;
    }
    return cand.getTime();
  }
  const anchor = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, 0, 0).getTime();
  const k = Math.floor((ref - anchor) / interval) + 1;
  return anchor + k * interval;
}
function intelScheduleInfo() {
  const sc = intelScheduleCfg(db.settings);
  const interval = intelIntervalMs(db.settings);
  let nextRunAt = null;
  if (sc.enabled && interval) {
    const cacheAt = Date.parse((db.meta.articleIntelligence || {}).at || '') || 0;
    const armedAt = Date.parse(db.meta.intelAutoArmedAt || '') || 0;
    const ref = Math.max(cacheAt, armedAt);
    if (ref) {
      let next = intelNextRunAt(ref, sc, interval);
      if (Date.now() >= next) {
        const lastAttempt = Date.parse(db.meta.intelAutoLastAttemptAt || '') || 0;
        if (lastAttempt) next = Math.max(next, lastAttempt + INTEL_AUTO_RETRY_MS);
      }
      nextRunAt = new Date(next).toISOString();
    }
  }
  return {
    ...sc, intervalHours: interval ? interval / 3600000 : 0,
    nextRunAt, lastAutoAt: db.meta.intelAutoLastAt || null,
  };
}
function seenIntelligence() {
  const cache = db.meta && db.meta.articleIntelligence;
  const all = filterArticles({ view: 'all' });
  const base = {
    cached: false, stories: [], storyCount: 0, articleCount: 0, totalArticles: all.length, newArticles: 0,
    at: null, model: null, provider: null, providerLabel: null, schedule: intelScheduleInfo(),
    aiEnabled: !!(db.settings.ai && db.settings.ai.enabled), aiReady: ai.isReady(db.settings.ai) || nanoEnabled(),
  };
  if (!cache || !Array.isArray(cache.stories)) return base;
  const used = new Set();
  const stories = [];
  for (const raw of cache.stories.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue;
    const members = (Array.isArray(raw.articleIds) ? raw.articleIds : []).map((id) => db.articles[id]).filter((a) => a && !a.hidden && !used.has(a.id));
    if (!members.length) continue;
    members.forEach((a) => used.add(a.id));
    members.sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
    stories.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 40) : 'story-' + stories.length,
      title: String(raw.title || '').slice(0, 220) || String(members[0].title || 'Story').slice(0, 220),
      summary: String(raw.summary || '').slice(0, 800),
      alerts: [...new Set(members.flatMap((a) => a.matches || []))],
      articles: members.map(light),
      articleCount: members.length,
      newest: members[0].published || null,
    });
  }
  const atMs = Date.parse(cache.at || '') || 0;
  const newArticles = atMs ? all.filter((a) => Date.parse(a.fetchedAt || a.published || '') > atMs).length : 0;
  return {
    ...base, cached: true, at: cache.at || null, model: cache.model || null, provider: cache.provider || null,
    providerLabel: cache.providerLabel || null, articleCount: cache.articleCount || used.size,
    storyCount: stories.length, stories, newArticles,
  };
}

app.get('/api/intelligence', (req, res) => res.json(seenIntelligence()));

// Build combined headlines for every cluster and cache the result. Shared by the manual
// Generate button and the scheduled background runs.
async function generateIntelligenceWith(cfg, source) {
  const built = await intel.generateStories(cfg, source);
  db.meta.articleIntelligence = built;
  store.save();
  return seenIntelligence();
}

app.post('/api/intelligence/generate', wrap(async (req, res) => {
  const all = filterArticles({ view: 'all' });
  if (!all.length) throw bad('No articles in All articles yet');
  const cfg = aiCfg(req, 'intelligence');
  res.json({ ...(await generateIntelligenceWith(cfg, all)), generated: true });
}));

// Scheduled runs use the team AI connection but count against this workspace's daily
// allowance, exactly like a manual Generate click. A failed/skipped run retries later
// instead of hammering the provider every tick.
async function checkAutoIntelligence() {
  const sc = intelScheduleCfg(db.settings);
  if (!sc.enabled) return { skipped: 'disabled' };
  if (intelRunning.has(db._id)) return { skipped: 'running' };
  const interval = intelIntervalMs(db.settings);
  const cacheAt = Date.parse((db.meta.articleIntelligence || {}).at || '') || 0;
  const armedAt = Date.parse(db.meta.intelAutoArmedAt || '') || 0;
  const ref = Math.max(cacheAt, armedAt);
  if (!ref) {
    db.meta.intelAutoArmedAt = new Date().toISOString();
    store.save();
    return { skipped: 'armed' };
  }
  const next = intelNextRunAt(ref, sc, interval);
  if (next == null || Date.now() < next) return { skipped: 'not due' };
  const lastAttempt = Date.parse(db.meta.intelAutoLastAttemptAt || '') || 0;
  if (Date.now() < lastAttempt + INTEL_AUTO_RETRY_MS) return { skipped: 'retry wait' };
  db.meta.intelAutoLastAttemptAt = new Date().toISOString();
  store.save();
  if (!ai.isReady(db.settings.ai)) return { skipped: 'AI not configured' };
  const all = filterArticles({ view: 'all' });
  if (!all.length) return { skipped: 'no articles' };
  const gate = aipolicy.claim(db._id, 'intelligence-auto');
  if (!gate.ok) return { skipped: gate.error };
  intelRunning.add(db._id);
  try {
    const out = await generateIntelligenceWith(ai.resolveConfig(db.settings.ai), all);
    db.meta.intelAutoLastAt = new Date().toISOString();
    store.save();
    console.log(`[intelligence-auto] ${db._id}: ${out.storyCount} stories`);
    return { generated: true, stories: out.storyCount };
  } finally {
    intelRunning.delete(db._id);
  }
}

// ---- CVE tracker (NVD + CISA KEV) ------------------------------------------
// Shared team data. On by default; optional in Settings -> General.
function requireCves(req, res, next) {
  if (!cveEnabled()) return res.status(403).json({ error: 'The CVE tracker is turned off. Turn it on in Settings → General.' });
  next();
}

app.get('/api/cves', requireCves, (req, res) => {
  const q = req.query || {};
  const flag = (v) => v === '1' || v === 'true' || v === true || v === 1;
  cves.kick();
  const r = cves.query({
    q: q.q, severity: q.severity, kev: flag(q.kev), ransomware: flag(q.ransomware), cwe: q.cwe, vendor: q.vendor,
    days: q.days, sort: q.sort, offset: q.offset, limit: q.limit,
  });
  res.json({ ...r, ...cves.summary() });
});

app.get('/api/cves/stats', requireCves, (req, res) => {
  cves.kick();
  res.json({ enabled: true, ...cves.stats() });
});

app.post('/api/cves/refresh', requireCves, wrap(async (req, res) => {
  const r = await cves.refresh({ force: true });
  if (!r.refreshed && !r.items) throw bad('Could not refresh CVE data' + (r.errors && r.errors.length ? ': ' + r.errors.join('; ') : ''), 502);
  res.json({ ...r, ...cves.summary() });
}));

function cveBriefList(b) {
  if (Array.isArray(b.ids) && b.ids.length) {
    return b.ids.map((id) => cves.get(id)).filter(Boolean).slice(0, 40);
  }
  const flag = (v) => v === '1' || v === 'true' || v === true || v === 1;
  const filtered = b.q || b.severity || flag(b.kev) || flag(b.ransomware) || b.cwe || b.vendor || b.days;
  let r = cves.query({
    q: b.q, severity: b.severity, kev: flag(b.kev), ransomware: flag(b.ransomware), cwe: b.cwe, vendor: b.vendor, days: b.days,
    sort: b.sort || (filtered ? 'newest' : 'kev'), limit: 40, offset: 0,
  });
  if (!r.items.length && !filtered) r = cves.query({ sort: 'severity', limit: 40 });
  return r.items.map((x) => cves.get(x.id)).filter(Boolean);
}

app.post('/api/cves/ai', requireCves, wrap(async (req, res) => {
  const b = req.body || {};
  cves.kick();
  const list = cveBriefList(b);
  if (!list.length) throw bad('No CVEs to brief yet. Refresh the CVE tracker or widen the filters.');
  const style = ai.BRIEF_STYLES.includes(b.style) ? b.style : 'standard';
  const length = ai.BRIEF_LENGTHS.includes(b.length) ? b.length : 'standard';
  const instructions = String(b.instructions || '').trim().slice(0, 3000);
  const r = await ai.cveBriefing(aiCfg(req, 'cve-briefing'), list, instructions || undefined, { style, length });
  res.json({
    ...r,
    items: list.map((c) => ({ id: c.id, title: `${c.id} - ${(c.description || '').slice(0, 110)}`, link: c.url, kev: c.kev, severity: c.severity })),
    window: { used: list.length, style, length },
  });
}));

app.get('/api/cves/:id', requireCves, (req, res) => {
  const id = String(req.params.id || '').toUpperCase();
  if (!cves.CVE_ID.test(id)) throw bad('Enter a CVE ID such as CVE-2026-1234', 400);
  cves.kick();
  const item = cves.get(id);
  if (!item) throw bad('CVE not found in the tracker yet. Refresh the CVE data and try again.', 404);
  res.json({ enabled: true, item, updatedAt: cves.summary().updatedAt });
});

// Test / list models use the saved profile of the selected provider (even when AI is switched off).
app.post('/api/ai/test', wrap(async (req, res) => requireAdmin(req) || res.json(await ai.test(ai.resolveConfig(db.settings.ai)))));
app.post('/api/ai/models', wrap(async (req, res) => requireAdmin(req) || res.json({ models: await ai.listModels(ai.resolveConfig(db.settings.ai)) })));

// ---- Dashboard -------------------------------------------------------------
app.get('/api/stats', (req, res) => {
  const now = Date.now(), DAY = 86400000;
  const days = [];
  for (let i = 13; i >= 0; i--) days.push({ date: new Date(now - i * DAY).toISOString().slice(0, 10), count: 0, alerts: 0 });
  const dayIdx = Object.fromEntries(days.map((d, i) => [d.date, i]));
  const sources = {}, sev = {}, tags = {}, kws = {}, mentions = {};
  let total = 0, unread = 0, hidden = 0, analysed = 0, last24 = 0;
  for (const a of Object.values(db.articles)) {
    if (a.hidden) { hidden++; continue; }
    total++;
    if (!a.read) unread++;
    const t = Date.parse(a.published);
    if (now - t < DAY) last24++;
    const di = dayIdx[a.published.slice(0, 10)];
    if (di !== undefined) { days[di].count++; if (a.matches && a.matches.length) days[di].alerts++; }
    if (now - t < 7 * DAY) sources[a.feedTitle || '?'] = (sources[a.feedTitle || '?'] || 0) + 1;
    for (const m of a.matches || []) kws[m] = (kws[m] || 0) + 1;
    for (const g of a.tags || []) tags[g] = (tags[g] || 0) + 1;
    if (a.ai) {
      analysed++;
      if (a.ai.severity) sev[a.ai.severity] = (sev[a.ai.severity] || 0) + 1;
      const m = a.ai.mentions || {};
      const seen = new Set();
      for (const k of ['companies', 'products']) for (const raw of m[k] || []) {
        const n = String(raw || '').trim();
        const key = n.toLowerCase();
        if (!n || seen.has(key)) continue;
        seen.add(key);
        mentions[n] = (mentions[n] || 0) + 1;
      }
    }
  }
  const top = (o, n = 10) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
  res.json({
    totals: { total, unread, hidden, analysed, last24, feeds: db.feeds.filter((f) => f.type !== 'saved').length, errors: db.feeds.filter((f) => f.error).length },
    days, sources: top(sources), keywords: top(kws), tags: top(tags), mentions: top(mentions),
    severity: ['Critical', 'High', 'Medium', 'Low', 'Informational'].map((s) => ({ name: s, count: sev[s] || 0 })),
    feedErrors: db.feeds.filter((f) => f.error).map((f) => ({ id: f.id, title: f.title, error: f.error })),
  });
});

// ---- Custom dashboards ------------------------------------------------------
// Data for the tiles on a user's custom dashboards: folders, feeds, alerts and CVE views.
function pushLatestTile(list, brief, max = 8) {
  list.push(brief);
  list.sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
  if (list.length > max) list.length = max;
}

app.get('/api/dashboard-data', (req, res) => {
  const feedStats = new Map(db.feeds.map((f) => [f.id, {
    id: f.id, title: f.title || f.url || 'Feed', category: f.category || 'Uncategorized', type: f.type || 'rss',
    unread: 0, total: 0, error: f.error || null, latest: [],
  }]));
  const folderStats = new Map(folderList().map((name) => [name, {
    name, unread: 0, total: 0, feedCount: db.feeds.filter((f) => (f.category || 'Uncategorized') === name).length, latest: [],
  }]));
  const alertStats = new Map((db.settings.rules || []).filter((r) => r.actions && r.actions.alert).map((r) => [r.name, {
    name: r.name, color: r.color || '#dc2626', enabled: r.enabled !== false, unread: 0, total: 0, latest: [],
  }]));
  // Data for custom chart tiles: 30 days of activity plus breakdowns by source, tag,
  // mention and AI severity.
  const chartNow = Date.now(), CHART_DAY = 86400000;
  const chartDays = [];
  for (let i = 29; i >= 0; i--) chartDays.push({ date: new Date(chartNow - i * CHART_DAY).toISOString().slice(0, 10), count: 0, alerts: 0 });
  const chartDayIdx = Object.fromEntries(chartDays.map((d, i) => [d.date, i]));
  const bySource = {}, byTag = {}, byMention = {}, aiSev = {};
  let cveSeverity = [];
  for (const a of Object.values(db.articles)) {
    if (a.hidden) continue;
    const brief = {
      id: a.id, title: a.title || 'Untitled', feedId: a.feedId, feedTitle: a.feedTitle || '',
      published: a.published || null, read: !!a.read, matches: a.matches || [], severity: a.ai ? a.ai.severity : null,
    };
    const di = chartDayIdx[String(a.published || '').slice(0, 10)];
    if (di !== undefined) { chartDays[di].count++; if (a.matches && a.matches.length) chartDays[di].alerts++; }
    const srcName = (feedStats.get(a.feedId) || {}).title || a.feedTitle || 'Other';
    bySource[srcName] = (bySource[srcName] || 0) + 1;
    for (const g of a.tags || []) byTag[g] = (byTag[g] || 0) + 1;
    if (a.ai) {
      if (a.ai.severity) aiSev[a.ai.severity] = (aiSev[a.ai.severity] || 0) + 1;
      const mentions = a.ai.mentions || {};
      const seenM = new Set();
      for (const k of ['companies', 'products']) for (const raw of mentions[k] || []) {
        const nm = String(raw || '').trim();
        const key = nm.toLowerCase();
        if (!nm || seenM.has(key)) continue;
        seenM.add(key);
        byMention[nm] = (byMention[nm] || 0) + 1;
      }
    }
    const f = feedStats.get(a.feedId);
    if (f) {
      f.total++;
      if (!a.read) f.unread++;
      pushLatestTile(f.latest, brief);
      const folder = folderStats.get(f.category);
      if (folder) {
        folder.total++;
        if (!a.read) folder.unread++;
        pushLatestTile(folder.latest, brief);
      }
    }
    for (const m of a.matches || []) {
      const al = alertStats.get(m);
      if (!al) continue;
      al.total++;
      if (!a.read) al.unread++;
      pushLatestTile(al.latest, brief);
    }
  }
  let cve = { enabled: false };
  if (db.settings.cve && db.settings.cve.enabled !== false) {
    cves.kick();
    const stats = cves.stats();
    const t = stats.totals || {};
    cveSeverity = (stats.severity || []).map((row) => ({ name: row.name, count: Number(row.count) || 0 }));
    const preset = (query, count, sort) => ({
      count: Number(count) || 0,
      items: (cves.query({ ...query, sort: sort || 'newest', limit: 4 }).items || []).map((c) => ({
        id: c.id, severity: c.severity, score: c.score, published: c.published, kev: !!c.kev, ransomware: !!c.ransomware,
        description: String(c.description || '').slice(0, 180),
      })),
    });
    cve = {
      enabled: true, updatedAt: stats.updatedAt || null, totals: { ...t },
      presets: {
        all: preset({}, t.all),
        critical: preset({ severity: 'Critical' }, t.critical),
        high: preset({ severity: 'High' }, t.high),
        kev: preset({ kev: true }, t.kev, 'kev'),
        ransomware: preset({ kev: true, ransomware: true }, t.ransomware, 'kev'),
        last7: preset({ days: 7 }, t.last7),
      },
    };
  }
  const topCounts = (o, n = 8) => Object.entries(o).filter(([, c]) => c > 0).sort((x, y) => y[1] - x[1]).slice(0, n).map(([name, count]) => ({ name, count }));
  const charts = {
    'articles-day': { title: 'Articles per day', kind: 'time', points: chartDays.map((d) => ({ date: d.date, count: d.count })) },
    'alerts-day': { title: 'Alerts per day', kind: 'time', points: chartDays.map((d) => ({ date: d.date, count: d.alerts })) },
    'top-sources': { title: 'Articles by source', kind: 'breakdown', items: topCounts(bySource) },
    'unread-feeds': { title: 'Unread by feed', kind: 'breakdown', items: [...feedStats.values()].filter((f) => f.unread > 0).sort((a, b) => b.unread - a.unread).slice(0, 8).map((f) => ({ name: f.title, count: f.unread })) },
    'unread-folders': { title: 'Unread by folder', kind: 'breakdown', items: [...folderStats.values()].filter((f) => f.unread > 0).sort((a, b) => b.unread - a.unread).slice(0, 8).map((f) => ({ name: f.name, count: f.unread })) },
    'alerts': { title: 'Matches by alert', kind: 'breakdown', items: [...alertStats.values()].filter((a) => a.total > 0).sort((a, b) => b.total - a.total).slice(0, 8).map((a) => ({ name: a.name, count: a.total, color: a.color })) },
    'cve-severity': { title: 'CVEs by severity', kind: 'breakdown', items: cveSeverity },
    'ai-severity': { title: 'AI severity', kind: 'breakdown', items: ['Critical', 'High', 'Medium', 'Low', 'Informational'].map((name) => ({ name, count: aiSev[name] || 0 })) },
    'tags': { title: 'Articles by tag', kind: 'breakdown', items: topCounts(byTag) },
    'mentions': { title: 'Top mentions', kind: 'breakdown', items: topCounts(byMention) },
  };
  res.json({
    updatedAt: new Date().toISOString(),
    feeds: [...feedStats.values()],
    folders: [...folderStats.values()],
    alerts: [...alertStats.values()],
    cves: cve,
    charts,
  });
});

// ---- Email -----------------------------------------------------------------
app.post('/api/email/test', wrap(async (req, res) => { await notify.sendTest(); res.json({ ok: true }); }));
app.post('/api/email/digest-now', wrap(async (req, res) => res.json(await notify.checkDigest(true))));
app.post('/api/email/preview', wrap(async (req, res) => res.json(notify.previewDigest())));

// ---- Settings --------------------------------------------------------------
// Personal settings + the team-wide ones. Team members don't see SMTP or AI keys at all.
// Birthday is stored as MM-DD only (never a year); Feb 29 is allowed.
function cleanBirthday(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  const m = s.match(/^(\d{2})-(\d{2})$/);
  const maxDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!m) throw bad('Birthday must be a month and day, without a year');
  const month = Number(m[1]), day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > maxDays[month - 1]) throw bad('Enter a valid birthday month and day');
  return s;
}

function publicSettings(req) {
  const admin = isAdmin(req);
  const s = JSON.parse(JSON.stringify(db.settings)); // team-wide accessors are non-enumerable, so not included
  const t = sys();
  s.appName = t.appName;
  s.branding = t.branding;
  s.refreshMinutes = t.refreshMinutes;
  s.intelSchedule = intelScheduleCfg(s);
  const aiCopy = JSON.parse(JSON.stringify(t.ai));
  aiCopy.memberAccess = t.ai.memberAccess !== false;
  aiCopy.memberDailyLimit = Math.max(0, Number(t.ai.memberDailyLimit) || 0);
  aiCopy.preferNano = t.ai.preferNano === true || t.ai.provider === 'nano';
  if (aiCopy.provider === 'nano') aiCopy.provider = 'openai';
  if (req.user) aiCopy.usage = aipolicy.summaryFor(req.user.id);
  if (admin) {
    for (const p of Object.values(aiCopy.profiles || {})) if (p.apiKey) p.apiKey = MASK;
    s.email.smtp = { ...t.smtp, pass: t.smtp.pass ? MASK : '' };
    s.email.from = t.from;
  } else {
    const prof = (aiCopy.profiles || {})[aiCopy.provider] || {};
    aiCopy.profiles = { [aiCopy.provider]: { model: prof.model || '' } };
  }
  s.ai = aiCopy;
  return s;
}

// Custom dashboards are personal settings. Keep them bounded and tidy so a malformed
// client payload can never store arbitrary data or break the grid renderer.
const DASHBOARD_TILE_TYPES = ['feed', 'folder', 'alert', 'cve', 'chart'];
const DASHBOARD_CVE_REFS = ['all', 'critical', 'high', 'kev', 'ransomware', 'last7'];
const DASHBOARD_CHART_REFS = ['articles-day', 'alerts-day', 'top-sources', 'unread-feeds', 'unread-folders', 'alerts', 'cve-severity', 'ai-severity', 'tags', 'mentions'];
const DASHBOARD_CHART_STYLES = ['auto', 'bar', 'line', 'donut'];
function cleanDashboards(v) {
  const usedIds = new Set(), usedNames = new Set(), usedTiles = new Set();
  const freshId = (prefix, used) => {
    let id;
    do { id = prefix + crypto.randomBytes(4).toString('hex'); } while (used.has(id));
    used.add(id);
    return id;
  };
  return (Array.isArray(v) ? v : []).slice(0, 20).map((raw, di) => {
    const src = raw && typeof raw === 'object' ? raw : {};
    let name = String(src.name == null ? '' : src.name).replace(/\s+/g, ' ').trim().slice(0, 60) || `Dashboard ${di + 1}`;
    const base = name;
    for (let n = 2; usedNames.has(name.toLowerCase()); n++) name = `${base} ${n}`.slice(0, 60);
    usedNames.add(name.toLowerCase());
    const id = typeof src.id === 'string' && /^[a-z0-9_-]{3,40}$/.test(src.id) && !usedIds.has(src.id) ? src.id : freshId('d_', usedIds);
    usedIds.add(id);
    const tiles = (Array.isArray(src.tiles) ? src.tiles : []).slice(0, 60).map((rawTile) => {
      const t = rawTile && typeof rawTile === 'object' ? rawTile : {};
      if (!DASHBOARD_TILE_TYPES.includes(t.type)) return null;
      let ref = String(t.ref == null ? '' : t.ref).trim().slice(0, 120);
      if (t.type === 'cve') { if (!DASHBOARD_CVE_REFS.includes(ref)) ref = 'kev'; }
      else if (t.type === 'chart') { if (!DASHBOARD_CHART_REFS.includes(ref)) ref = 'articles-day'; }
      else if (!ref) return null;
      const tid = typeof t.id === 'string' && /^[a-z0-9_-]{3,40}$/.test(t.id) && !usedTiles.has(t.id) ? t.id : freshId('t_', usedTiles);
      usedTiles.add(tid);
      const wN = Number(t.w), hN = Number(t.h);
      const w = Number.isInteger(wN) && wN >= 2 && wN <= 12 ? wN : 4;
      const h = Number.isInteger(hN) && hN >= 1 && hN <= 6 ? hN : 1;
      if (t.type === 'chart') return { id: tid, type: 'chart', ref, w, h, style: DASHBOARD_CHART_STYLES.includes(t.style) ? t.style : 'auto' };
      return { id: tid, type: t.type, ref, w, h };
    }).filter(Boolean);
    return { id, name, tiles };
  });
}

// Saved searches are personal smart views of the article list. Keep them bounded and
// tidy (like dashboards) so malformed payloads can't store arbitrary data.
const SAVED_SEARCH_VIEWS = ['all', 'feed', 'category', 'tag', 'alert', 'starred', 'later', 'alerts', 'hidden'];
const SAVED_SEARCH_TARGETED = ['feed', 'category', 'tag', 'alert'];
const SAVED_SEARCH_SORTS = ['newest', 'oldest', 'priority'];
function cleanSavedSearches(v) {
  const usedIds = new Set(), usedNames = new Set();
  const text = (x, max) => String(x == null ? '' : x).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const freshId = () => {
    let id;
    do { id = 's_' + crypto.randomBytes(4).toString('hex'); } while (usedIds.has(id));
    usedIds.add(id);
    return id;
  };
  return (Array.isArray(v) ? v : []).map((raw, i) => {
    const src = raw && typeof raw === 'object' ? raw : {};
    const view = SAVED_SEARCH_VIEWS.includes(src.view) ? src.view : 'all';
    const target = SAVED_SEARCH_TARGETED.includes(view) ? text(src.target, 120) : '';
    if (SAVED_SEARCH_TARGETED.includes(view) && !target) return null;
    let name = text(src.name, 60) || `Saved search ${i + 1}`;
    const base = name;
    for (let n = 2; usedNames.has(name.toLowerCase()); n++) name = `${base} ${n}`.slice(0, 60);
    usedNames.add(name.toLowerCase());
    const id = typeof src.id === 'string' && /^[a-z0-9_-]{3,40}$/.test(src.id) && !usedIds.has(src.id) ? src.id : freshId();
    usedIds.add(id);
    return {
      id, name, view, target,
      q: text(src.q, 200),
      unread: !!src.unread,
      sort: SAVED_SEARCH_SORTS.includes(src.sort) ? src.sort : 'newest',
    };
  }).filter(Boolean).slice(0, 40);
}

function reapplyRules() {
  const byId = Object.fromEntries(db.feeds.map((f) => [f.id, f]));
  const ctx = { dupes: new Set() };
  const list = Object.values(db.articles).sort((a, b) => a.published.localeCompare(b.published));
  for (const a of list) rules.apply(db.settings, a, byId[a.feedId], ctx, false);
}

app.get('/api/settings', (req, res) => res.json({ settings: publicSettings(req), themes: store.THEMES, aiProviders: ai.publicProviders(), me: publicUser(req.user), authEnabled: authOn(), setupDone: !!(sys().setup && sys().setup.done) }));

app.put('/api/settings', wrap(async (req, res) => {
  const s = db.settings;
  const b = req.body || {};
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
  const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
  const list = (v, max = 200) => (Array.isArray(v) ? v : String(v || '').split(/[\n,]/)).map((k) => str(k, 100)).filter(Boolean).slice(0, max);
  let rerun = false;
  const admin = isAdmin(req); // team-wide keys below are silently ignored for members

  if (admin && b.appName !== undefined) s.appName = store.cleanAppName(b.appName);
  if (b.theme !== undefined) { if (!store.THEMES.includes(b.theme)) throw bad('Unknown theme'); s.theme = b.theme; }
  if (b.birthday !== undefined) s.birthday = cleanBirthday(b.birthday);
  if (b.signInAlerts !== undefined) s.signInAlerts = !!b.signInAlerts;
  if (b.quickAdd && typeof b.quickAdd === 'object') {
    const qa = s.quickAdd || (s.quickAdd = { enabled: true, action: 'find' });
    if (b.quickAdd.enabled !== undefined) qa.enabled = !!b.quickAdd.enabled;
    if (b.quickAdd.action !== undefined) {
      if (!['find', 'rss', 'builder', 'bulk', 'search', 'social', 'monitor', 'save', 'catalog', 'opml'].includes(b.quickAdd.action)) throw bad('Unknown quick-add action');
      qa.action = b.quickAdd.action;
    }
  }
  if (Array.isArray(b.dashboards)) s.dashboards = cleanDashboards(b.dashboards);
  if (Array.isArray(b.savedSearches)) s.savedSearches = cleanSavedSearches(b.savedSearches);
  if (admin && b.refreshMinutes !== undefined) { s.refreshMinutes = num(b.refreshMinutes, 5, 1440, 30); scheduleRefresh(); }
  if (b.retentionDays !== undefined) s.retentionDays = num(b.retentionDays, 1, 3650, 30);
  if (b.searchLocale !== undefined && feeds.LOCALES.includes(b.searchLocale)) s.searchLocale = b.searchLocale;
  if (b.cve && typeof b.cve === 'object' && b.cve.enabled !== undefined) s.cve.enabled = !!b.cve.enabled;
  if (b.briefingPrompt !== undefined) s.briefingPrompt = str(b.briefingPrompt, 3000);
  if (b.briefingOptions && typeof b.briefingOptions === 'object') {
    const bo = b.briefingOptions;
    const o = s.briefingOptions || (s.briefingOptions = { hours: 24, maxItems: 60, style: 'standard', length: 'standard', unreadOnly: false });
    if (bo.hours !== undefined) o.hours = num(bo.hours, 1, 8760, 24);
    if (bo.maxItems !== undefined) o.maxItems = num(bo.maxItems, 1, 60, 60);
    if (ai.BRIEF_STYLES.includes(bo.style)) o.style = bo.style;
    if (ai.BRIEF_LENGTHS.includes(bo.length)) o.length = bo.length;
    if (bo.unreadOnly !== undefined) o.unreadOnly = !!bo.unreadOnly;
  }
  if (b.intelSchedule && typeof b.intelSchedule === 'object') {
    const raw = b.intelSchedule;
    const cur = s.intelSchedule || (s.intelSchedule = { enabled: false, frequency: 'daily', customHours: 24, time: '08:00' });
    const wasEnabled = !!cur.enabled;
    if (raw.enabled !== undefined) cur.enabled = !!raw.enabled;
    if (INTEL_FREQUENCIES.includes(raw.frequency)) cur.frequency = raw.frequency;
    if (raw.customHours !== undefined) cur.customHours = num(raw.customHours, 1, 720, 24);
    if (raw.time !== undefined) { const t = intelTimeStr(raw.time); if (t) cur.time = t; }
    if (cur.enabled && !wasEnabled) db.meta.intelAutoArmedAt = new Date().toISOString();
    if (!cur.enabled) {
      delete db.meta.intelAutoArmedAt;
      delete db.meta.intelAutoLastAttemptAt;
    }
  }
  if (b.customCss !== undefined) s.customCss = String(b.customCss).slice(0, 50000);
  if (b.fonts && typeof b.fonts === 'object') {
    for (const k of ['ui', 'reader', 'headings', 'mono']) {
      if (b.fonts[k] === undefined) continue;
      const v = str(b.fonts[k], 60);
      if (v && !/^[A-Za-z0-9 ]+$/.test(v)) throw bad(`Font name "${v}" is not valid. Use the family name exactly as shown on fonts.google.com`);
      s.fonts[k] = v || store.DEFAULT_FONTS[k];
    }
    if (b.fonts.terminal !== undefined) s.fonts.terminal = !!b.fonts.terminal;
  }
  if (Array.isArray(b.spotlights)) {
    s.spotlights = b.spotlights
      .map((x) => ({ term: str(x.term, 100), color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '#eab308' }))
      .filter((x) => x.term).slice(0, 50);
  }
  if (b.filters) {
    if (b.filters.mute !== undefined) { s.filters.mute = [...new Set(list(b.filters.mute))]; rerun = true; }
    if (b.filters.dedupe !== undefined) { s.filters.dedupe = !!b.filters.dedupe; rerun = true; }
  }
  if (Array.isArray(b.rules)) { s.rules = rules.sanitizeRules(b.rules); rerun = true; }

  if (b.email) {
    const e = b.email, t = s.email;
    if (e.enabled !== undefined) t.enabled = !!e.enabled;
    if (['instant', 'digest', 'both'].includes(e.mode)) t.mode = e.mode;
    if (['alerts', 'all'].includes(e.scope)) t.scope = e.scope;
    if (e.digestHour !== undefined) t.digestHour = num(e.digestHour, 0, 23, 8);
    if (['daily', 'weekly'].includes(e.frequency)) t.frequency = e.frequency;
    if (e.digestDay !== undefined) t.digestDay = num(e.digestDay, 0, 6, 1);
    if (e.includeAi !== undefined) t.includeAi = !!e.includeAi;
    if (e.includeIntelligence !== undefined) t.includeIntelligence = !!e.includeIntelligence;
    if (e.intelligenceOnly !== undefined) t.intelligenceOnly = !!e.intelligenceOnly;
    if (admin && e.from !== undefined) t.from = str(e.from);
    if (e.to !== undefined) t.to = str(e.to, 2000);
    if (e.keywords !== undefined) { t.keywords = [...new Set(list(e.keywords))]; rerun = true; }
    if (e.digestSubject !== undefined) t.digestSubject = str(e.digestSubject, 200);
    if (e.digestHeading !== undefined) t.digestHeading = str(e.digestHeading, 200);
    if (e.digestIntro !== undefined) t.digestIntro = String(e.digestIntro == null ? '' : e.digestIntro).trim().slice(0, 1000);
    if (e.digestFooter !== undefined) t.digestFooter = String(e.digestFooter == null ? '' : e.digestFooter).trim().slice(0, 1000);
    if (e.accentColor !== undefined) t.accentColor = /^#[0-9a-f]{6}$/i.test(e.accentColor) ? e.accentColor : '#2563eb';
    if (e.maxItems !== undefined) t.maxItems = num(e.maxItems, 1, 500, 75);
    for (const k of ['showSource', 'showDate', 'showSummary', 'showMatches', 'showSeverity']) {
      if (e[k] !== undefined) t[k] = !!e[k];
    }
    if (admin && e.smtp) {
      const m = e.smtp;
      if (m.host !== undefined) t.smtp.host = str(m.host);
      if (m.port !== undefined) t.smtp.port = num(m.port, 1, 65535, 587);
      if (m.secure !== undefined) t.smtp.secure = !!m.secure;
      if (m.user !== undefined) t.smtp.user = str(m.user);
      if (m.pass !== undefined && m.pass !== MASK) t.smtp.pass = String(m.pass);
    }
  }
  if (admin && b.ai) {
    const a = b.ai, t = s.ai;
    if (a.enabled !== undefined) t.enabled = !!a.enabled;
    const ids = ai.PROVIDERS.filter((p) => !p.browserOnly).map((p) => p.id);
    if (a.preferNano !== undefined) t.preferNano = !!a.preferNano;
    if (a.provider === 'nano') { t.preferNano = true; if (!ids.includes(t.provider)) t.provider = 'openai'; }
    else if (ids.includes(a.provider)) t.provider = a.provider;
    if (!ids.includes(t.provider)) t.provider = 'openai';
    if (a.profiles && typeof a.profiles === 'object') {
      for (const [id, inp] of Object.entries(a.profiles)) {
        if (!ids.includes(id) || !inp || typeof inp !== 'object') continue;
        const prof = (t.profiles[id] ||= { endpoint: '', model: '', apiVersion: '', apiKey: '' });
        if (inp.endpoint !== undefined) {
          const ep = str(inp.endpoint, 1000);
          if (ep && !/^https?:\/\/[^\s]+$/i.test(ep)) throw bad(`${ai.providerLabel(id)}: the endpoint must be an http:// or https:// URL`);
          prof.endpoint = ep;
        }
        if (inp.model !== undefined) prof.model = str(inp.model, 200);
        if (inp.apiVersion !== undefined) prof.apiVersion = str(inp.apiVersion, 50);
        if (inp.apiKey !== undefined && inp.apiKey !== MASK) prof.apiKey = String(inp.apiKey).trim().slice(0, 4000);
      }
    }
    if (a.autoAnalyzeAlerts !== undefined) t.autoAnalyzeAlerts = !!a.autoAnalyzeAlerts;
    if (a.memberAccess !== undefined) t.memberAccess = !!a.memberAccess;
    if (a.memberDailyLimit !== undefined) t.memberDailyLimit = num(a.memberDailyLimit, 0, 100000, 100);
  }
  if (rerun) reapplyRules();
  store.save();
  res.json({ settings: publicSettings(req) });
}));

app.post('/api/branding/:kind', wrap(async (req, res) => {
  requireAdmin(req);
  const kind = req.params.kind;
  if (!BRAND_KINDS.includes(kind)) throw bad('Unknown image type', 404);
  const m = String((req.body || {}).dataUrl || '').match(/^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) throw bad('Choose an image file');
  const type = m[1].toLowerCase();
  if (!BRAND_TYPES[type]) throw bad('Use a PNG, JPG, GIF, WebP, SVG or ICO image');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw bad('That image is empty');
  if (buf.length > BRAND_MAX) throw bad('Images must be 512 KB or smaller');
  if (type === 'image/svg+xml' && !/<svg[\s>]/i.test(buf.toString('utf8', 0, Math.min(buf.length, 4096)))) throw bad('That file is not a valid SVG image');
  fs.mkdirSync(BRAND_DIR, { recursive: true });
  fs.writeFileSync(path.join(BRAND_DIR, kind), buf);
  db.settings.branding = { ...(db.settings.branding || {}), [kind]: { type, v: Date.now() } };
  store.save();
  res.json({ branding: db.settings.branding });
}));

app.delete('/api/branding/:kind', wrap(async (req, res) => {
  requireAdmin(req);
  const kind = req.params.kind;
  if (!BRAND_KINDS.includes(kind)) throw bad('Unknown image type', 404);
  try { fs.unlinkSync(path.join(BRAND_DIR, kind)); } catch {}
  const b = { ...(db.settings.branding || {}) };
  delete b[kind];
  db.settings.branding = b;
  store.save();
  res.json({ branding: b });
}));

app.post('/api/rules/apply', wrap(async (req, res) => {
  const byId = Object.fromEntries(db.feeds.map((f) => [f.id, f]));
  const ctx = { dupes: new Set() };
  let n = 0;
  for (const a of Object.values(db.articles).sort((x, y) => x.published.localeCompare(y.published))) {
    const before = JSON.stringify([a.tags, a.starred, a.readLater, a.read, a.hidden, a.matches]);
    rules.apply(db.settings, a, byId[a.feedId], ctx, true); // include star / later / read actions
    if (JSON.stringify([a.tags, a.starred, a.readLater, a.read, a.hidden, a.matches]) !== before) n++;
  }
  store.save();
  res.json({ changed: n });
}));

// ---- Alerts (named alert rules) --------------------------------------------
function saveAlert(input, id) {
  const list = db.settings.rules || [];
  const draft = { ...input, id, actions: { ...(input.actions || {}), alert: true } };
  const i = id ? list.findIndex((r) => r.id === id) : -1;
  if (id && i === -1) throw bad('Alert not found', 404);
  if (!rules.sanitizeRule(draft).terms.length) throw bad('Add at least one word or phrase to match');
  const oldName = i >= 0 ? list[i].name : null;
  const next = [...list];
  if (i >= 0) next[i] = draft; else next.push(draft);
  db.settings.rules = rules.sanitizeRules(next);
  const saved = i >= 0 ? db.settings.rules[i] : db.settings.rules[db.settings.rules.length - 1];
  // Renamed alert: carry the name change over to articles already matched.
  if (oldName && oldName !== saved.name) for (const a of Object.values(db.articles)) a.matches = (a.matches || []).map((m) => (m === oldName ? saved.name : m));
  reapplyRules();
  store.save();
  return saved;
}

app.post('/api/alert-rules/preview', wrap(async (req, res) => {
  const r = rules.sanitizeRule({ ...(req.body || {}), enabled: true });
  if (!r.terms.length) return res.json({ count: 0, items: [] });
  const byId = Object.fromEntries(db.feeds.map((f) => [f.id, f]));
  const hits = Object.values(db.articles).filter((a) => !a.hidden && rules.ruleMatches(r, a, byId[a.feedId]))
    .sort((a, b) => b.published.localeCompare(a.published));
  res.json({ count: hits.length, items: hits.slice(0, 6).map((a) => ({ id: a.id, title: a.title, feedTitle: a.feedTitle, published: a.published })) });
}));
app.post('/api/alert-rules', wrap(async (req, res) => res.json(saveAlert(req.body || {}))));
app.put('/api/alert-rules/:id', wrap(async (req, res) => res.json(saveAlert(req.body || {}, req.params.id))));
app.delete('/api/alert-rules/:id', wrap(async (req, res) => {
  const r = (db.settings.rules || []).find((x) => x.id === req.params.id);
  if (!r) throw bad('Alert not found', 404);
  db.settings.rules = db.settings.rules.filter((x) => x !== r);
  reapplyRules();
  store.save();
  res.json({ ok: true });
}));

// ---- Folders -----------------------------------------------------------------
function folderList() {
  return [...new Set([...(db.settings.folders || []), ...db.feeds.map((f) => f.category || 'Uncategorized')])];
}
const folderName = (v) => {
  const n = String(v || '').trim().slice(0, 100);
  if (!n) throw bad('Enter a folder name');
  return n;
};

app.post('/api/folders', wrap(async (req, res) => {
  const name = folderName(req.body.name);
  if (folderList().some((f) => f.toLowerCase() === name.toLowerCase())) throw bad('A folder with that name already exists', 409);
  db.settings.folders = [...(db.settings.folders || []), name];
  store.save();
  res.json({ name });
}));

app.patch('/api/folders', wrap(async (req, res) => {
  const from = folderName(req.body.from), to = folderName(req.body.to);
  if (from !== to && folderList().some((f) => f === to)) throw bad('A folder with that name already exists', 409);
  db.feeds.forEach((f) => { if ((f.category || 'Uncategorized') === from) f.category = to; });
  db.settings.folders = [...new Set((db.settings.folders || []).map((f) => (f === from ? to : f)))];
  (db.settings.rules || []).forEach((r) => { if (r.category === from) r.category = to; });
  store.save();
  res.json({ name: to });
}));

app.delete('/api/folders', wrap(async (req, res) => {
  const name = folderName(req.body.name);
  const inside = db.feeds.filter((f) => (f.category || 'Uncategorized') === name);
  if (inside.some((f) => f.type === 'saved')) throw bad('The Saved folder holds your saved pages and cannot be deleted');
  if (req.body.mode === 'delete') {
    const ids = new Set(inside.map((f) => f.id));
    db.feeds = db.feeds.filter((f) => !ids.has(f.id));
    for (const [id, a] of Object.entries(db.articles)) if (ids.has(a.feedId) && !a.starred && !a.readLater) delete db.articles[id];
  } else {
    inside.forEach((f) => (f.category = 'Uncategorized'));
  }
  db.settings.folders = (db.settings.folders || []).filter((f) => f !== name);
  (db.settings.rules || []).forEach((r) => { if (r.category === name) r.category = null; });
  store.save();
  res.json({ ok: true, feeds: inside.length });
}));

// ---- OPML ------------------------------------------------------------------
app.get('/api/opml', (req, res) => {
  res.set('Content-Type', 'text/x-opml; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${store.appSlug().toLowerCase()}.opml"`);
  res.send(opml.exportOpml(db.feeds.filter((f) => f.type !== 'saved' && f.type !== 'monitor'), store.appName()));
});

app.post('/api/opml', wrap(async (req, res) => {
  const text = typeof req.body === 'string' ? req.body : req.body && req.body.text;
  if (!text) throw bad('No OPML supplied');
  const items = await opml.importOpml(text);
  const have = new Set(db.feeds.map((f) => f.url));
  const add = items.filter((i) => /^https?:\/\//i.test(i.url) && !have.has(i.url)).map((i) => feeds.makeFeed(i));
  db.feeds.push(...add);
  store.save();
  refreshAdded(store.get(), add);
  res.json({ found: items.length, added: add.length });
}));

// ---- My profile ----------------------------------------------------------------
app.get('/api/me', (req, res) => res.json({
  user: publicUser(req.user),
  authEnabled: authOn(),
  sessionExpires: req.session ? req.session.session.expires : null,
}));

app.patch('/api/me', wrap(async (req, res) => {
  const b = req.body || {};
  if (b.name !== undefined) {
    const name = String(b.name || '').replace(/[\u0000-\u001f<>"`]/g, '').trim().slice(0, 60);
    if (!name) throw bad('Enter a name');
    req.user.name = name;
  }
  if (b.username !== undefined) {
    if (b.username === '') req.user.username = undefined;
    else {
      const un = auth.cleanUsername(b.username);
      if (!un) throw bad('Usernames are 3–32 characters: letters, numbers, dots, dashes or underscores.');
      const clash = auth.findUserByLogin(un);
      if (clash && clash.id !== req.user.id) throw bad('That username is taken.');
      req.user.username = un;
    }
  }
  store.saveSystem();
  res.json({ user: publicUser(req.user) });
}));

// ---- My account security --------------------------------------------------------------
function securityView(req) {
  const u = req.user;
  const s = req.session && req.session.session;
  return {
    user: publicUser(u),
    authEnabled: authOn(),
    methods: sys().auth.methods,
    require2fa: !!sys().auth.require2fa,
    restricted: restriction(u),
    hasPassword: !!u.passwordHash,
    totp: !!(u.totp && u.totp.enabled),
    passkeys: (u.passkeys || []).map((p) => ({ id: p.id, name: p.name, created: p.created, lastUsed: p.lastUsed, backedUp: !!p.backedUp })),
    recoveryCodesLeft: (u.recoveryCodes || []).length,
    session: s ? { method: s.method, mfa: s.mfa, expires: s.expires } : null,
  };
}

// Sensitive changes need the current password (or, without one, a current authenticator code).
async function reauth(req) {
  const u = req.user, b = req.body || {};
  auth.rateLimit('reauth:' + u.id, 10, FIFTEEN_MIN);
  if (u.passwordHash) {
    if (!(await mfa.verifyPassword(String(b.password || ''), u.passwordHash))) throw bad('Your current password is not right.', 401);
  } else if (u.totp && u.totp.enabled) {
    const step = mfa.verifyTotp(u.totp.secret, b.code, u.totp.lastStep ?? -1);
    if (step === null) throw bad('Enter a current code from your authenticator app to confirm.', 401);
    u.totp.lastStep = step;
  }
}

// First second factor -> issue recovery codes (shown once).
function ensureRecoveryCodes(u) {
  if ((u.recoveryCodes || []).length) return null;
  const { codes, hashes } = mfa.newRecoveryCodes();
  u.recoveryCodes = hashes;
  return codes;
}

function guardLastFactor(u) {
  const factors = (u.totp && u.totp.enabled ? 1 : 0) + (u.passkeys || []).length;
  if (sys().auth.require2fa && factors <= 1) throw bad('Your admin requires two-factor authentication: add another authenticator app or passkey before removing this one.');
}

app.get('/api/security', (req, res) => res.json(securityView(req)));

app.post('/api/security/password', wrap(async (req, res) => {
  const u = req.user, b = req.body || {};
  if (u.passwordHash && !u.mustChangePassword) {
    auth.rateLimit('reauth:' + u.id, 10, FIFTEEN_MIN);
    if (!(await mfa.verifyPassword(String(b.current || ''), u.passwordHash))) throw bad('Your current password is not right.', 401);
  }
  const problem = mfa.passwordProblem(b.password, { email: u.email, username: u.username, name: u.name });
  if (problem) throw bad(problem);
  if (u.passwordHash && (await mfa.verifyPassword(b.password, u.passwordHash))) throw bad('Choose a password you have not used here before.');
  u.passwordHash = await mfa.hashPassword(b.password);
  u.mustChangePassword = false;
  auth.revokeUserSessions(u.id, req.session && req.session.hash); // sign out everywhere else
  store.saveSystem();
  res.json(securityView(req));
}));

app.post('/api/security/totp/setup', wrap(async (req, res) => {
  const u = req.user;
  const secret = mfa.newTotpSecret();
  u.totpPending = { secret, created: Date.now() };
  store.saveSystem();
  const account = u.email || u.username || u.id;
  const uri = mfa.totpUri(secret, account, store.appName());
  res.json({ secret, uri, qr: await mfa.qrDataUrl(uri) });
}));

app.post('/api/security/totp/enable', wrap(async (req, res) => {
  const u = req.user;
  const pend = u.totpPending;
  if (!pend || Date.now() - pend.created > 15 * 60000) throw bad('That setup has expired. Start again.');
  auth.rateLimit('totp-setup:' + u.id, 10, FIFTEEN_MIN);
  const step = mfa.verifyTotp(pend.secret, (req.body || {}).code, -1);
  if (step === null) throw bad('That code is not right. Check the time on your phone and enter the current 6-digit code.');
  u.totp = { enabled: true, secret: pend.secret, lastStep: step, created: new Date().toISOString() };
  delete u.totpPending;
  const recoveryCodes = ensureRecoveryCodes(u);
  store.saveSystem();
  res.json({ ...securityView(req), recoveryCodes });
}));

app.post('/api/security/totp/disable', wrap(async (req, res) => {
  const u = req.user;
  await reauth(req);
  guardLastFactor(u);
  u.totp = null;
  if (!mfa.has2fa(u)) u.recoveryCodes = [];
  store.saveSystem();
  res.json(securityView(req));
}));

app.post('/api/security/passkeys/options', wrap(async (req, res) => res.json(await mfa.passkeyRegistrationOptions(req, req.user, store.appName()))));

app.post('/api/security/passkeys', wrap(async (req, res) => {
  const b = req.body || {};
  await mfa.passkeyRegister(req, req.user, b.response, b.name);
  const recoveryCodes = ensureRecoveryCodes(req.user);
  store.saveSystem();
  res.json({ ...securityView(req), recoveryCodes });
}));

app.delete('/api/security/passkeys/:id', wrap(async (req, res) => {
  const u = req.user;
  if (!(u.passkeys || []).some((p) => p.id === req.params.id)) throw bad('Passkey not found', 404);
  await reauth(req);
  guardLastFactor(u);
  u.passkeys = u.passkeys.filter((p) => p.id !== req.params.id);
  if (!mfa.has2fa(u)) u.recoveryCodes = [];
  store.saveSystem();
  res.json(securityView(req));
}));

app.post('/api/security/recovery-codes', wrap(async (req, res) => {
  const u = req.user;
  if (!mfa.has2fa(u)) throw bad('Set up an authenticator app or passkey first.');
  await reauth(req);
  const { codes, hashes } = mfa.newRecoveryCodes();
  u.recoveryCodes = hashes;
  store.saveSystem();
  res.json({ ...securityView(req), recoveryCodes: codes });
}));

// ---- Team management (admins) ------------------------------------------------------
function teamView(req) {
  const t = sys();
  const now = Date.now();
  const sessionsByUser = {};
  for (const s of Object.values(t.sessions)) {
    if (Date.parse(s.expires) <= now) continue;
    (sessionsByUser[s.userId] ||= []).push(s);
  }
  return {
    auth: { ...t.auth, enabled: authOn(), forcedOff: !!process.env.AUTH_DISABLED },
    ai: { memberAccess: t.ai.memberAccess !== false, memberDailyLimit: Math.max(0, Number(t.ai.memberDailyLimit) || 0) },
    smtpConfigured: notify.smtpConfigured(),
    suggestedUrl: `${req.protocol}://${req.get('host')}`,
    me: req.user.id,
    users: t.users.map((u) => {
      const ws = store.workspace(u.id, { create: false });
      return {
        ...publicUser(u),
        disabled: !!u.disabled,
        created: u.created,
        lastLogin: u.lastLogin,
        activeSessions: (sessionsByUser[u.id] || []).length,
        totp: !!(u.totp && u.totp.enabled),
        passkeys: (u.passkeys || []).length,
        feeds: ws ? ws.feeds.filter((f) => f.type !== 'saved').length : 0,
        articles: ws ? Object.keys(ws.articles).length : 0,
        aiToday: aipolicy.summaryFor(u.id).today,
        aiLast7: aipolicy.summaryFor(u.id).last7,
      };
    }),
  };
}

app.get('/api/team', wrap(async (req, res) => { requireAdmin(req); res.json(teamView(req)); }));

app.put('/api/team/auth', wrap(async (req, res) => {
  requireAdmin(req);
  const b = req.body || {};
  const a = sys().auth;
  const owner = ownerUser();
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
  const lines = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\n,;\s]+/));

  if (b.methods && typeof b.methods === 'object') {
    const m = { email: b.methods.email !== undefined ? !!b.methods.email : a.methods.email, password: b.methods.password !== undefined ? !!b.methods.password : a.methods.password };
    if (!m.email && !m.password) throw bad('Leave at least one sign-in method switched on.');
    if (a.enabled && m.password && !a.methods.password && !owner.passwordHash) throw bad('Set your own password first (Account security), so you can sign in with it.');
    a.methods = m;
  }
  if (b.require2fa !== undefined) a.require2fa = !!b.require2fa;
  if (b.sessionHours !== undefined) a.sessionHours = num(b.sessionHours, 1, 720, 72);
  if (b.linkMinutes !== undefined) a.linkMinutes = num(b.linkMinutes, 5, 1440, 15);
  if (b.newUserTemplate !== undefined) a.newUserTemplate = b.newUserTemplate === 'owner' ? 'owner' : 'blank';
  if (b.allowedEmails !== undefined) a.allowedEmails = [...new Set(lines(b.allowedEmails).map(auth.normEmail).filter(Boolean))].slice(0, 1000);
  if (b.allowedDomains !== undefined) a.allowedDomains = [...new Set(lines(b.allowedDomains).map(auth.cleanDomain).filter(Boolean))].slice(0, 50);
  if (b.publicUrl !== undefined) {
    const v = String(b.publicUrl || '').trim();
    if (v) {
      let u;
      try { u = new URL(v); } catch { throw bad('The app address must be a full URL, e.g. https://news.example.com'); }
      if (!/^https?:$/.test(u.protocol)) throw bad('The app address must start with http:// or https://');
      a.publicUrl = u.origin;
    } else a.publicUrl = '';
  }
  if (b.ownerEmail !== undefined) {
    const e = auth.normEmail(b.ownerEmail);
    if (!e) throw bad('Enter a valid admin email address');
    const clash = auth.findUserByEmail(e);
    if (clash && clash.id !== owner.id) throw bad('That address already belongs to another team member');
    owner.email = e;
  }

  if (b.enabled === true && !a.enabled) {
    // Switching sign-in on: make sure the admin can't lock themselves out.
    if (a.methods.password && !owner.passwordHash) throw bad('Set your own password first (profile menu → Account security), so you can sign in with it.');
    if (!a.publicUrl) a.publicUrl = `${req.protocol}://${req.get('host')}`;
    if (a.methods.email) {
    if (!owner.email) throw bad('Enter your own email address first: you will use it to sign in as the admin.');
    if (!notify.smtpConfigured()) throw bad('Set up the SMTP server first (Settings → Notifications → Email): sign-in links are sent by email. Or switch email sign-in off and use passwords.');
    try {
      await notify.sendTo(owner.email, `${store.appName()}: email sign-in is now on`,
        `<p>Email sign-in is now required for <b>${store.appName()}</b> at <a href="${a.publicUrl}">${a.publicUrl}</a>.</p><p>You are the admin. Sessions last ${a.sessionHours} hours, then you sign in again with a link sent to this address.</p>`,
        `Email sign-in is now required for ${store.appName()} at ${a.publicUrl}. You are the admin. Sessions last ${a.sessionHours} hours.`);
    } catch (e) {
      throw bad(`Sign-in was NOT switched on, because a test email to ${owner.email} failed: ${e.message}. Fix the email settings and try again.`);
    }
    }
    a.enabled = true;
    store.saveSystem();
    // Keep the admin's current browser signed in.
    auth.setSessionCookie(req, res, auth.createSession(owner, req, { method: 'admin' }));
  } else if (b.enabled === false) {
    a.enabled = false;
  }
  store.saveSystem();
  res.json(teamView(req));
}));

app.post('/api/team/invite', wrap(async (req, res) => {
  requireAdmin(req);
  const email = auth.normEmail((req.body || {}).email);
  if (!email) throw bad('Enter a valid email address');
  if (!notify.smtpConfigured()) throw bad('Set up the SMTP server first (Settings → Notifications → Email) so invitations can be emailed.');
  const a = sys().auth;
  const existing = auth.findUserByEmail(email);
  if (existing && existing.disabled) throw bad('That person is disabled. Re-enable them in the team list instead.');
  if (!existing && !a.allowedEmails.includes(email) && !a.allowedDomains.includes(email.split('@')[1])) a.allowedEmails.push(email);
  store.saveSystem();
  let sent = false;
  if ((req.body || {}).send !== false && authOn()) {
    const minutes = a.linkMinutes; // invitations use the sign-in link lifetime from Authentication
    const { code, token } = auth.createChallenge(email, minutes);
    const link = `${publicBaseUrl(req)}/login#token=${token}&email=${encodeURIComponent(email)}`;
    const { html, text } = auth.signInEmail({ appName: store.appName(), link, code, minutes, invitedBy: req.user.name || req.user.email });
    await notify.sendTo(email, `You're invited to ${store.appName()}`, html, text);
    sent = true;
  }
  res.json({ ...teamView(req), invited: email, sent });
}));

app.post('/api/team/users', wrap(async (req, res) => {
  requireAdmin(req);
  const b = req.body || {};
  const email = b.email ? auth.normEmail(b.email) : null;
  if (b.email && !email) throw bad('That email address is not valid.');
  const username = b.username ? auth.cleanUsername(b.username) : null;
  if (b.username && !username) throw bad('Usernames are 3–32 characters: letters, numbers, dots, dashes or underscores.');
  if (!email && !username) throw bad('Give the person an email address, a username, or both.');
  if (email && auth.findUserByEmail(email)) throw bad('Someone with that email is already on the team.');
  if (username && auth.findUserByLogin(username)) throw bad('That username is taken.');
  const name = String(b.name || '').replace(/[\u0000-\u001f<>"`]/g, '').trim().slice(0, 60) || (username || email.split('@')[0]);
  const user = { id: 'u_' + crypto.randomBytes(6).toString('hex'), email: email || '', username: username || undefined, name, role: b.role === 'admin' ? 'admin' : 'member', created: new Date().toISOString(), lastLogin: null };
  if (b.password) {
    const problem = mfa.passwordProblem(b.password, { email: user.email, username: user.username, name });
    if (problem) throw bad(problem);
    user.passwordHash = await mfa.hashPassword(b.password);
    user.mustChangePassword = true; // temporary password: they choose their own on first sign-in
  } else if (!email || !sys().auth.methods.email) {
    throw bad('Set a temporary password (or give an email address with email sign-in switched on), otherwise they could not sign in.');
  }
  sys().users.push(user);
  store.saveSystem();
  store.run(store.workspace(user.id), () => refresh().catch(() => {}));
  res.json({ ...teamView(req), created: publicUser(user) });
}));

app.post('/api/team/users/:id/password', wrap(async (req, res) => {
  requireAdmin(req);
  const u = targetUser(req);
  const pw = (req.body || {}).password;
  const problem = mfa.passwordProblem(pw, { email: u.email, username: u.username, name: u.name });
  if (problem) throw bad(problem);
  u.passwordHash = await mfa.hashPassword(pw);
  u.mustChangePassword = u.id !== req.user.id;
  auth.revokeUserSessions(u.id, u.id === req.user.id ? req.session && req.session.hash : null);
  store.saveSystem();
  res.json(teamView(req));
}));

app.post('/api/team/users/:id/reset-2fa', wrap(async (req, res) => {
  requireAdmin(req);
  const u = targetUser(req);
  u.totp = null; delete u.totpPending; u.passkeys = []; u.recoveryCodes = [];
  auth.revokeUserSessions(u.id, u.id === req.user.id ? req.session && req.session.hash : null);
  store.saveSystem();
  res.json(teamView(req));
}));

function targetUser(req) {
  const u = auth.findUser(req.params.id);
  if (!u) throw bad('Team member not found', 404);
  return u;
}

app.patch('/api/team/users/:id', wrap(async (req, res) => {
  requireAdmin(req);
  const u = targetUser(req);
  const b = req.body || {};
  if (b.name !== undefined) u.name = String(b.name).replace(/[\u0000-\u001f<>"`]/g, '').trim().slice(0, 60) || u.name;
  if (b.role !== undefined) {
    if (u.id === store.OWNER_ID && b.role !== 'admin') throw bad('The owner always stays an admin');
    if (u.id === req.user.id && b.role !== 'admin') throw bad("You can't remove your own admin rights");
    u.role = b.role === 'admin' ? 'admin' : 'member';
  }
  if (b.disabled !== undefined) {
    if (u.id === store.OWNER_ID || u.id === req.user.id) throw bad("You can't disable the owner or yourself");
    u.disabled = !!b.disabled;
    if (u.disabled) auth.revokeUserSessions(u.id);
  }
  store.saveSystem();
  res.json(teamView(req));
}));

app.post('/api/team/users/:id/signout', wrap(async (req, res) => {
  requireAdmin(req);
  const u = targetUser(req);
  const n = auth.revokeUserSessions(u.id);
  if (u.id === req.user.id) auth.clearSessionCookie(req, res);
  res.json({ ...teamView(req), signedOut: n });
}));

app.delete('/api/team/users/:id', wrap(async (req, res) => {
  requireAdmin(req);
  const u = targetUser(req);
  if (u.id === store.OWNER_ID || u.id === req.user.id) throw bad("You can't remove the owner or yourself");
  auth.revokeUserSessions(u.id);
  const t = sys();
  t.users = t.users.filter((x) => x.id !== u.id);
  t.auth.allowedEmails = t.auth.allowedEmails.filter((e) => e !== u.email);
  store.removeWorkspace(u.id);
  store.saveSystem();
  res.json(teamView(req));
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ---- Start -----------------------------------------------------------------
const TLS_CERT = process.env.TLS_CERT, TLS_KEY = process.env.TLS_KEY;
const useTls = !!(TLS_CERT && TLS_KEY);
const onListen = () => {
  const actualPort = server.address().port;
  console.log(`${store.appName()} running at ${useTls ? 'https' : 'http'}://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${actualPort}`);
  if (authOn()) console.log(`Email sign-in is ON (${sys().users.length} team member(s); sessions last ${sys().auth.sessionHours}h)`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && !process.env.APP_PASSWORD && !authOn()) {
    console.warn('WARNING: listening on a non-local interface with no sign-in. Turn on email sign-in in Settings → Team, or set APP_PASSWORD.');
  }
  if (process.env.AUTH_DISABLED) console.warn('NOTE: AUTH_DISABLED is set, so email sign-in is bypassed and everyone is the owner.');
};
const server = useTls
  ? require('https').createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, app).listen(PORT, HOST, onListen)
  : app.listen(PORT, HOST, onListen);

scheduleRefresh();
setTimeout(() => forEachWorkspace('refresh', (ws) => refresh().then((n) => console.log(`[refresh] initial (${ws._id}): ${n} new`))), 2000);
setInterval(() => forEachWorkspace('digest', () => notify.checkDigest()), 60000);
setInterval(() => forEachWorkspace('intelligence-auto', () => checkAutoIntelligence()), INTEL_AUTO_TICK_MS);
setInterval(() => forEachWorkspace('cves', (ws) => {
  if (ws.settings.cve && ws.settings.cve.enabled !== false) cves.kick();
}), 30 * 60000); // refresh the shared CVE cache when stale (6h TTL) and enabled
setInterval(() => auth.pruneSessions(), 60 * 60000);

function shutdown() {
  try { store.flush(); } catch (e) { console.error(e); }
  try { auth.flushRateLimits(); } catch (e) { console.error(e); }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
