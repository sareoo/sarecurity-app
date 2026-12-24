// Email-based sign-in: one-time link + 6-digit code by email, then a session cookie that
// expires after system.auth.sessionHours (default 72).
//
// Security notes
//  - Codes, link tokens and session tokens are stored only as SHA-256 hashes.
//  - Link tokens travel in the URL fragment (#token=…), so they never reach server logs,
//    proxies or Referer headers, and opening the link only shows a "Continue" button:
//    email scanners that pre-fetch links can't consume the token.
//  - One pending sign-in per address; codes allow 5 wrong tries; requests are rate-limited
//    per address and per IP. Responses don't reveal whether an address is allowed.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const COOKIE = 'sf_session';
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const cfg = () => store.getSystem().auth;
const users = () => store.getSystem().users;
const sessions = () => store.getSystem().sessions;

function normEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(e)) return null;
  return e;
}
const domainOf = (email) => email.split('@')[1];

function cleanDomain(v) {
  const d = String(v || '').trim().toLowerCase().replace(/^@/, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
}

const findUserByEmail = (email) => users().find((u) => u.email && u.email.toLowerCase() === email);
const findUser = (id) => users().find((u) => u.id === id);
const findUserByUsername = (name) => users().find((u) => u.username && u.username === String(name || '').trim().toLowerCase());
// Password sign-in accepts a username or an email address.
function findUserByLogin(identifier) {
  const id = String(identifier || '').trim().toLowerCase();
  if (!id) return null;
  return id.includes('@') ? findUserByEmail(id) || null : findUserByUsername(id) || null;
}
// Usernames: 3–32 characters, letters, digits, dot, dash, underscore.
function cleanUsername(v) {
  const u = String(v || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(u) ? u : null;
}

// ---- pending second step (after password or email, before the session) ------
const pendingMfa = new Map(); // sha256(token) -> { userId, method, expires, attempts }
function createPendingMfa(user, method) {
  const token = crypto.randomBytes(32).toString('base64url');
  pendingMfa.set(sha256(token), { userId: user.id, method, expires: Date.now() + 5 * 60000, attempts: 0 });
  return token;
}
function getPendingMfa(token) {
  const key = sha256(String(token || ''));
  const p = pendingMfa.get(key);
  if (!p || p.expires < Date.now()) { pendingMfa.delete(key); throw Object.assign(new Error('That sign-in has expired. Please start again.'), { status: 401 }); }
  return { ...p, key };
}
function failPendingMfa(key) {
  const p = pendingMfa.get(key);
  if (p && ++p.attempts >= 5) pendingMfa.delete(key);
}
const finishPendingMfa = (key) => pendingMfa.delete(key);

function isAllowed(email) {
  const u = findUserByEmail(email);
  if (u) return !u.disabled;
  const c = cfg();
  return (c.allowedEmails || []).includes(email) || (c.allowedDomains || []).includes(domainOf(email));
}

// ---- rate limiting (persisted in data/rate-limits.json) --------------------
// Keeping the counters on disk means restarting the server does not reset them.
const RATE_FILE = path.join(store.DATA_DIR, 'rate-limits.json');
const RATE_MAX_KEYS = 10000;
const hits = new Map(); // key -> { w: windowMs, t: [timestamps] }
let rateLoaded = false, rateDirty = false, rateTimer = null;

function ratePrune(now) {
  for (const [key, rec] of hits) {
    const list = (rec && Array.isArray(rec.t) ? rec.t : []).filter((t) => Number.isFinite(t) && t <= now + 60000 && now - t < rec.w);
    if (!list.length) hits.delete(key);
    else rec.t = list;
  }
}
function loadRates() {
  if (rateLoaded) return;
  rateLoaded = true;
  try {
    if (!fs.existsSync(RATE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(RATE_FILE, 'utf8'));
    const now = Date.now();
    for (const [key, rec] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
      if (!rec || !Array.isArray(rec.t)) continue;
      const w = Number(rec.w) > 0 ? Number(rec.w) : 15 * 60000;
      const t = rec.t.filter((x) => Number.isFinite(x) && x <= now + 60000 && now - x < w);
      if (t.length) hits.set(String(key).slice(0, 300), { w, t });
    }
    ratePrune(now);
  } catch (e) {
    console.warn('[auth] could not read saved rate limits:', e.message);
  }
}
function persistRates() {
  clearTimeout(rateTimer);
  rateTimer = null;
  rateDirty = false;
  try {
    const now = Date.now();
    const out = {};
    for (const [key, rec] of hits) {
      const t = rec.t.filter((x) => Number.isFinite(x) && x <= now + 60000 && now - x < rec.w);
      if (t.length) out[key] = { w: rec.w, t };
      else hits.delete(key);
    }
    store.writeJsonAtomic(RATE_FILE, out);
  } catch (e) {
    console.error('[auth] could not save rate limits:', e.message);
  }
}
function scheduleRateSave() {
  rateDirty = true;
  if (rateTimer) return;
  rateTimer = setTimeout(() => { if (rateDirty) persistRates(); }, 1500);
  if (rateTimer.unref) rateTimer.unref();
}
function flushRateLimits() {
  if (rateDirty) persistRates();
}
process.on('exit', () => { try { flushRateLimits(); } catch (e) {} });

function rateLimit(key, max, windowMs) {
  loadRates();
  const now = Date.now();
  const k = String(key).slice(0, 300);
  const rec = hits.get(k);
  const list = (rec && rec.w === windowMs ? rec.t : []).filter((t) => Number.isFinite(t) && now - t < windowMs);
  if (list.length >= max) {
    if (rec) { rec.t = list; rec.w = windowMs; }
    scheduleRateSave();
    const err = new Error('Too many sign-in attempts. Please wait a few minutes and try again.');
    err.status = 429;
    throw err;
  }
  list.push(now);
  hits.set(k, { w: windowMs, t: list });
  if (hits.size > RATE_MAX_KEYS) {
    ratePrune(now);
    if (hits.size > RATE_MAX_KEYS) {
      // Map preserves insertion order: drop the oldest keys first.
      let drop = hits.size - RATE_MAX_KEYS;
      for (const old of hits.keys()) { if (drop-- <= 0) break; hits.delete(old); }
    }
  }
  scheduleRateSave();
}

// ---- pending sign-ins (in memory; a restart simply invalidates them) -------
const challenges = new Map(); // email -> { codeHash, tokenHash, expires, attempts }
const tokenIndex = new Map(); // tokenHash -> email

function createChallenge(email, minutes) {
  const old = challenges.get(email);
  if (old) tokenIndex.delete(old.tokenHash);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const token = crypto.randomBytes(32).toString('base64url');
  const ch = { codeHash: sha256(email + ':' + code), tokenHash: sha256(token), expires: Date.now() + minutes * 60000, attempts: 0 };
  challenges.set(email, ch);
  tokenIndex.set(ch.tokenHash, email);
  return { code, token };
}

function consume(email) {
  const ch = challenges.get(email);
  if (ch) tokenIndex.delete(ch.tokenHash);
  challenges.delete(email);
}

const fail = (msg = 'That sign-in link or code is invalid or has expired. Request a new one.') =>
  Object.assign(new Error(msg), { status: 401 });

function verifyCode(emailIn, codeIn) {
  const email = normEmail(emailIn);
  const code = String(codeIn || '').replace(/\D/g, '');
  if (!email || code.length !== 6) throw fail();
  const ch = challenges.get(email);
  if (!ch || ch.expires < Date.now()) { consume(email || ''); throw fail(); }
  if (!safeEqual(ch.codeHash, sha256(email + ':' + code))) {
    ch.attempts++;
    if (ch.attempts >= 5) consume(email);
    throw fail('That code is not right. Check the latest email and try again.');
  }
  consume(email);
  return email;
}

function verifyToken(tokenIn) {
  const h = sha256(String(tokenIn || ''));
  const email = tokenIndex.get(h);
  const ch = email && challenges.get(email);
  if (!ch || !safeEqual(ch.tokenHash, h) || ch.expires < Date.now()) { if (email) consume(email); throw fail(); }
  consume(email);
  return email;
}

// ---- users & sessions -------------------------------------------------------
function nameFromEmail(email) {
  return email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 60);
}

// Returns { user, isNew }.
function userForEmail(email) {
  let user = findUserByEmail(email);
  if (user) return { user, isNew: false };
  user = {
    id: 'u_' + crypto.randomBytes(6).toString('hex'),
    email,
    name: nameFromEmail(email),
    role: 'member',
    created: new Date().toISOString(),
    lastLogin: null,
  };
  users().push(user);
  store.saveSystem();
  return { user, isNew: true };
}

// method: how they signed in ('email' | 'password' | 'admin'); mfa: second factor used, if any.
function createSession(user, req, { method = 'email', mfa = null } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  sessions()[sha256(token)] = {
    userId: user.id,
    method,
    mfa,
    created: new Date(now).toISOString(),
    expires: new Date(now + cfg().sessionHours * 3600000).toISOString(),
    ip: String((req.headers && req.headers['cf-connecting-ip']) || req.ip || '').slice(0, 64),
    ua: String(req.headers['user-agent'] || '').slice(0, 200),
  };
  user.lastLogin = new Date(now).toISOString();
  store.saveSystem();
  return token;
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// Returns { user, hash, session } or null.
function sessionFromReq(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const hash = sha256(token);
  const s = sessions()[hash];
  if (!s) return null;
  if (Date.parse(s.expires) <= Date.now()) { delete sessions()[hash]; store.saveSystem(); return null; }
  const user = findUser(s.userId);
  if (!user || user.disabled) return null;
  return { user, hash, session: s };
}

function revokeSession(hash) { delete sessions()[hash]; store.saveSystem(); }
// exceptHash: keep this one session (e.g. the browser that just changed the password).
function revokeUserSessions(userId, exceptHash = null) {
  let n = 0;
  for (const [h, s] of Object.entries(sessions())) if (s.userId === userId && h !== exceptHash) { delete sessions()[h]; n++; }
  store.saveSystem();
  return n;
}
function pruneSessions() {
  const now = Date.now();
  let changed = false;
  for (const [h, s] of Object.entries(sessions())) if (Date.parse(s.expires) <= now) { delete sessions()[h]; changed = true; }
  if (changed) store.saveSystem();
}

// ---- Android Auto device pairing ---------------------------------------------
// A one-time code generated while signed in is exchanged by the Android app for a long-lived
// bearer token. Only the SHA-256 hash of each device token is stored (on the user record).
const AUTO_PAIR_TTL = 10 * 60000;
const autoPairings = new Map(); // sha256(normalised code) -> { userId, expires }
const normAutoCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const publicAutoDevice = (d) => ({ id: d.id, label: d.label, created: d.created, lastUsed: d.lastUsed || null });

function createAutoPairing(user) {
  const now = Date.now();
  for (const [k, p] of autoPairings) {
    if (p.expires <= now || p.userId === user.id) autoPairings.delete(k);
  }
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let raw = '';
  for (let i = 0; i < 8; i++) raw += alphabet[crypto.randomInt(alphabet.length)];
  const code = raw.slice(0, 4) + '-' + raw.slice(4);
  const expires = now + AUTO_PAIR_TTL;
  autoPairings.set(sha256(normAutoCode(code)), { userId: user.id, expires });
  return { code, expires: new Date(expires).toISOString() };
}

function pairAutoDevice(code, label) {
  const key = sha256(normAutoCode(code));
  const p = autoPairings.get(key);
  if (!p || p.expires <= Date.now()) {
    if (p) autoPairings.delete(key);
    throw Object.assign(new Error('That pairing code is invalid or has expired. Generate a new one in Settings.'), { status: 400 });
  }
  autoPairings.delete(key);
  const user = findUser(p.userId);
  if (!user || user.disabled) throw Object.assign(new Error('That account is no longer available.'), { status: 403 });
  const token = 'sfa_' + crypto.randomBytes(32).toString('base64url');
  const device = {
    id: 'ad_' + crypto.randomBytes(6).toString('hex'),
    label: String(label || 'Android Auto').trim().replace(/\s+/g, ' ').slice(0, 60) || 'Android Auto',
    hash: sha256(token),
    created: new Date().toISOString(),
    lastUsed: null,
  };
  (user.autoDevices || (user.autoDevices = [])).push(device);
  store.saveSystem();
  return { token, device: publicAutoDevice(device), user };
}

function deviceFromReq(req) {
  const m = /^Bearer\s+(sfa_[A-Za-z0-9_-]+)$/.exec(String((req.headers && req.headers.authorization) || ''));
  if (!m) return null;
  const hash = sha256(m[1]);
  for (const user of users()) {
    if (user.disabled) continue;
    const device = (user.autoDevices || []).find((d) => d && d.hash && safeEqual(d.hash, hash));
    if (device) return { user, device };
  }
  return null;
}

function listAutoDevices(user) {
  return (user.autoDevices || []).map(publicAutoDevice);
}

function revokeAutoDevice(user, id) {
  const list = user.autoDevices || [];
  const i = list.findIndex((d) => d.id === id);
  if (i < 0) return false;
  list.splice(i, 1);
  store.saveSystem();
  return true;
}

const isHttps = (req) => req.secure || /^https:/i.test(cfg().publicUrl || '');

function setSessionCookie(req, res, token) {
  const maxAge = Math.round(cfg().sessionHours * 3600);
  res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`);
}
function clearSessionCookie(req, res) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? '; Secure' : ''}`);
}

// ---- emails ------------------------------------------------------------------
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function signInEmail({ appName, link, code, minutes, invitedBy }) {
  const intro = invitedBy
    ? `${esc(invitedBy)} has invited you to ${esc(appName)}, the team's security news reader.`
    : `Here is your sign-in link for ${esc(appName)}.`;
  const validity = minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif">
  <div style="max-width:520px;margin:0 auto;background:#fff;padding:28px">
    <h2 style="margin:0 0 12px">${esc(appName)}</h2>
    <p style="font-size:15px;color:#374151;line-height:1.5">${intro}</p>
    <p style="margin:22px 0"><a href="${esc(link)}" style="background:#2563eb;color:#fff;text-decoration:none;padding:11px 20px;border-radius:7px;font-weight:600;display:inline-block">Sign in to ${esc(appName)}</a></p>
    <p style="font-size:14px;color:#374151">Or enter this code on the sign-in page:</p>
    <p style="font-size:28px;letter-spacing:6px;font-weight:700;font-family:Consolas,monospace;margin:6px 0 18px">${esc(code)}</p>
    <p style="font-size:12px;color:#6b7280;line-height:1.5">The link and code work once and expire in ${validity}. After signing in you stay signed in for ${cfg().sessionHours} hours.
    If you didn't ask to sign in, you can ignore this email.</p>
  </div></body></html>`;
  const text = `${invitedBy ? `${invitedBy} has invited you to ${appName}.` : `Sign in to ${appName}`}\n\nOpen this link: ${link}\n\nOr enter this code: ${code}\n\nThe link and code work once and expire in ${validity}.\nIf you didn't ask to sign in, ignore this email.`;
  return { html, text };
}

module.exports = {
  COOKIE, normEmail, cleanDomain, isAllowed, findUser, findUserByEmail, findUserByLogin, cleanUsername, rateLimit, flushRateLimits,
  createPendingMfa, getPendingMfa, failPendingMfa, finishPendingMfa,
  createChallenge, verifyCode, verifyToken, userForEmail, createSession, sessionFromReq,
  revokeSession, revokeUserSessions, pruneSessions, setSessionCookie, clearSessionCookie, signInEmail,
  createAutoPairing, pairAutoDevice, deviceFromReq, listAutoDevices, revokeAutoDevice,
};
