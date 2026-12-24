// JSON-file persistence with debounced, atomic writes.
//
// Layout (DATA_DIR, default ./data):
//   system.json            team-wide settings: app name, branding, AI, SMTP, refresh interval,
//                          sign-in config, users, sessions
//   db.json                the owner's (first admin's) workspace — unchanged location for upgrades
//   users/<id>/db.json     every other team member's workspace
//
// A workspace holds one person's feeds, articles, alerts and personal settings.
// Each request runs inside the signed-in user's workspace (AsyncLocalStorage), so get()
// always returns the right one without passing it through every function.
// Team-wide keys (appName, branding, refreshMinutes, ai, email.smtp, email.from) are
// exposed on every workspace's settings as accessors onto system.json, so existing code
// reads them in the same place as before, and they are never written into a workspace file.
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

// Data files hold API keys, SMTP credentials, sessions and everyone's articles. On POSIX,
// create and keep them owner-only (600 files, 700 directories).
const POSIX = process.platform !== 'win32';
if (POSIX) { try { process.umask(0o077); } catch {} }
const tighten = (p, mode) => { if (POSIX) try { fs.chmodSync(p, mode); } catch {} };
function tightenTree(dir) {
  if (!POSIX) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  tighten(dir, 0o700);
  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) tightenTree(p);
    else if (ent.isFile()) tighten(p, 0o600);
  }
}

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const SYSTEM_FILE = path.join(DATA_DIR, 'system.json');
const OWNER_ID = 'owner';
const DEFAULT_APP_NAME = 'Sarecurity';

// Clean a user-supplied app name: printable, no markup characters, max 40 chars.
function cleanAppName(v) {
  const n = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>"`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return n || DEFAULT_APP_NAME;
}

const THEMES = ['light', 'dark', 'brown', 'midnight', 'forest', 'ocean', 'purple', 'rose', 'sepia', 'terminal', 'crimson', 'nord', 'sage', 'lavender', 'sky', 'solar', 'catalonian', 'falcon', 'newblack', 'amoled', 'christmas', 'birthday', 'buzz', 'england'];

// Built-in Google Fonts used when a font field is left empty.
const DEFAULT_FONTS = { ui: 'Lexend', reader: 'Lexend', headings: 'Arvo', mono: 'Google Sans Code' };

// Personal settings (one copy per workspace).
function defaultSettings() {
  return {
    theme: 'dark',
    birthday: '', // optional MM-DD (no year); triggers the Birthday theme for that day
    signInAlerts: true, // push a sign-in alert (IP address + user agent) to this account's subscribed devices
    quickAdd: { enabled: true, action: 'find' }, // optional mobile floating quick-action button (search content or target an Add tab)
    dashboards: [], // custom dashboards: [{ id, name, tiles: [{ id, type: 'feed'|'folder'|'alert'|'cve', ref, w, h }] }]
    savedSearches: [], // saved searches as smart sidebar views: [{ id, name, view, target, q, unread, sort }]
    retentionDays: 30,
    searchLocale: 'en-GB',
    email: {
      enabled: false,
      mode: 'instant', // instant | digest | both
      scope: 'alerts', // alerts = only articles that trigger an email-enabled alert | all = every new article
      digestHour: 8,
      frequency: 'daily', // daily | weekly
      digestDay: 1, // 0 (Sunday) … 6 (Saturday), used when frequency is weekly
      keywords: ['zero-day', 'actively exploited', 'critical vulnerability', 'emergency patch', 'supply chain attack'],
      includeAi: false,
      includeIntelligence: false, // add an Article intelligence section (combined AI headlines) to digest emails
      intelligenceOnly: false, // send only the combined Article intelligence stories (hide individual articles)
      to: '',
      // Digest email look & content (placeholders: {app}, {date}, {count})
      digestSubject: '[{app}] Daily digest – {count} item(s)',
      digestHeading: 'Daily security digest – {date}',
      digestIntro: '',
      digestFooter: '',
      accentColor: '#2563eb',
      maxItems: 75,
      showSource: true,
      showDate: true,
      showSummary: true,
      showMatches: true,
      showSeverity: true,
    },
    filters: { mute: [], dedupe: true },
    rules: [],
    folders: [],
    spotlights: [
      { term: 'zero-day', color: '#ef4444' },
      { term: 'ransomware', color: '#f97316' },
      { term: 'actively exploited', color: '#eab308' },
    ],
    customCss: '',
    fonts: { ...DEFAULT_FONTS, terminal: false }, // Google Fonts family names ('' = built-in default); terminal = all-terminal monospace in the Terminal theme
    cve: { enabled: true }, // optional CVE tracker section, dashboard and CVE context for AI
    briefingPrompt: '', // personal AI briefing prompt ('' = built-in generic prompt)
    intelSchedule: { enabled: false, frequency: 'daily', customHours: 24, time: '08:00' }, // automatic Article intelligence (6h | 12h | daily | 2d | weekly | custom) at a local time of day
    briefingOptions: {
      hours: 24, // default window in hours (1-8760; window selector offers presets plus custom)
      maxItems: 60, // maximum articles sent to the model (1-60)
      style: 'standard', // standard | executive | technical | threat | actions
      length: 'standard', // concise | standard | detailed
      unreadOnly: false, // only include unread articles
    },
  };
}

// Team-wide settings (system.json).
function defaultSystem() {
  return {
    appName: DEFAULT_APP_NAME,
    setup: { done: false, version: 1 }, // first-run admin setup wizard completion (server-side, per install)
    branding: {}, // { logo: { type, v }, favicon: { type, v } } - files live in data/branding
    refreshMinutes: 30,
    ai: {
      enabled: false, provider: 'openai', profiles: {}, preferNano: false, autoAnalyzeAlerts: false,
      memberAccess: true, // allow team members to spend the shared AI connection
      memberDailyLimit: 100, // max AI requests per member per day (0 = no limit)
    },
    aiUsage: {}, // YYYY-MM-DD -> { userId: { requests, kinds: { analyze: n, ... } } }
    smtp: { host: '', port: 587, secure: false, user: '', pass: '' },
    from: '',
    push: { publicKey: '', privateKey: '', subject: '' }, // Web Push VAPID keys, generated on first use
    auth: {
      enabled: false,
      methods: { email: true, password: false }, // how people may sign in
      require2fa: false, // require an authenticator app or passkey on every account
      sessionHours: 72,
      linkMinutes: 15,
      allowedEmails: [],
      allowedDomains: [],
      publicUrl: '',
      newUserTemplate: 'blank', // blank (empty workspace with a tutorial) | owner (copy the owner's feeds, folders and alerts)
    },
    users: [{ id: OWNER_ID, email: '', name: '', role: 'admin', created: new Date().toISOString(), lastLogin: null }],
    sessions: {}, // sha256(token) -> { userId, created, expires, ip, ua }
  };
}

function deepMerge(base, over) {
  if (over == null) return base;
  if (typeof over !== 'object' || Array.isArray(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? deepMerge(base[k], over[k]) : over[k];
  }
  return out;
}

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    const bad = file + '.corrupt-' + Date.now();
    fs.copyFileSync(file, bad);
    console.error(`[store] ${path.basename(file)} was unreadable, backed up to ${bad}`);
    return null;
  }
}

// Synchronous pause without busy-waiting (used only for short Windows rename retries).
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  tighten(path.dirname(file), 0o700);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  tighten(tmp, 0o600);
  // On Windows, antivirus / the search indexer can briefly hold a just-written file open,
  // making rename fail with EPERM/EBUSY/EACCES. Retry for up to ~1.5 s before giving up.
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(tmp, file); tighten(file, 0o600); return; } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || attempt >= 15) throw e;
      pause(20 + attempt * 10);
    }
  }
}

// ---- state -----------------------------------------------------------------
let system = null;
const workspaces = new Map(); // userId -> db
const dirty = new Set(); // userIds + '__system'
let timer = null;
let initializer = null; // (db, { isNew, userId }) => void, registered by server.js
const als = new AsyncLocalStorage();

const fileFor = (userId) =>
  userId === OWNER_ID ? path.join(DATA_DIR, 'db.json') : path.join(DATA_DIR, 'users', userId.replace(/[^a-z0-9_-]/gi, ''), 'db.json');

// Expose team-wide keys on a workspace's settings without storing them there.
function attachSystem(settings) {
  const link = (obj, key, getter, setter) => Object.defineProperty(obj, key, { get: getter, set: setter, enumerable: false, configurable: true });
  link(settings, 'appName', () => system.appName, (v) => { system.appName = v; });
  link(settings, 'branding', () => system.branding, (v) => { system.branding = v; });
  link(settings, 'refreshMinutes', () => system.refreshMinutes, (v) => { system.refreshMinutes = v; });
  link(settings, 'ai', () => system.ai, (v) => { system.ai = v; });
  link(settings.email, 'smtp', () => system.smtp, (v) => { system.smtp = v; });
  link(settings.email, 'from', () => system.from, (v) => { system.from = v; });
}

function buildWorkspace(userId, raw) {
  const db = {
    feeds: [],
    articles: {},
    seen: {},
    pushSubscriptions: [], // Web Push subscriptions for this person's browsers/devices
    meta: { lastDigest: null, lastScheduledDigest: null },
    ...(raw || {}),
  };
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  const s = raw && raw.settings ? { ...raw.settings } : {};
  // Strip any team-wide keys a pre-1.3 file still carries (they were migrated into system.json).
  for (const k of ['appName', 'branding', 'refreshMinutes', 'ai']) delete s[k];
  if (s.email) { s.email = { ...s.email }; delete s.email.smtp; delete s.email.from; }
  db.settings = deepMerge(defaultSettings(), s);
  if (!db.settings.fonts || typeof db.settings.fonts !== 'object') db.settings.fonts = { ...DEFAULT_FONTS };
  for (const k of Object.keys(DEFAULT_FONTS)) if (!db.settings.fonts[k]) db.settings.fonts[k] = DEFAULT_FONTS[k];
  attachSystem(db.settings);
  Object.defineProperty(db, '_id', { value: userId, enumerable: false });
  return db;
}

// ---- system ----------------------------------------------------------------
function loadSystem() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  tightenTree(DATA_DIR);
  let raw = readJson(SYSTEM_FILE);
  // Existing installs (a system.json or legacy db.json already exists) never get the
  // first-run wizard retroactively; only a genuinely fresh data directory does.
  const hadExistingData = !!(raw || fs.existsSync(path.join(DATA_DIR, 'db.json')));
  const hadSetupFlag = !!(raw && raw.setup);
  if (!raw) {
    // First run of v1.3+: lift team-wide settings out of the owner's db.json.
    const owner = readJson(path.join(DATA_DIR, 'db.json'));
    const os = (owner && owner.settings) || {};
    raw = {};
    if (os.appName) raw.appName = os.appName;
    if (os.branding) raw.branding = os.branding;
    if (os.refreshMinutes) raw.refreshMinutes = os.refreshMinutes;
    if (os.ai) {
      const a = { ...os.ai };
      // v1.0/1.1 single-provider AI config -> per-provider profiles
      if (a.endpoint !== undefined || a.apiKey !== undefined || a.deployment !== undefined) {
        a.profiles = { ...(a.profiles || {}) };
        if (a.endpoint || a.apiKey || a.deployment) {
          a.profiles[a.provider || 'azure-openai'] = { endpoint: a.endpoint || '', model: a.deployment || '', apiVersion: a.apiVersion || '', apiKey: a.apiKey || '' };
        }
        delete a.endpoint; delete a.apiKey; delete a.deployment; delete a.apiVersion;
      }
      raw.ai = a;
    }
    if (os.email && os.email.smtp) raw.smtp = os.email.smtp;
    if (os.email && os.email.from) raw.from = os.email.from;
    system = deepMerge(defaultSystem(), raw);
    writeJsonAtomic(SYSTEM_FILE, system);
  } else {
    tighten(SYSTEM_FILE, 0o600);
    system = deepMerge(defaultSystem(), raw);
  }
  // Migrate the old nano-only provider selection to the optional on-device preference
  // plus a server-side provider (used for background tasks and as a fallback).
  if (system.ai && system.ai.provider === 'nano') {
    system.ai.preferNano = true;
    const profiles = system.ai.profiles || {};
    const fallback = Object.keys(profiles).find((id) => id !== 'nano' && profiles[id] && (profiles[id].endpoint || profiles[id].model)) || 'openai';
    system.ai.provider = fallback;
    writeJsonAtomic(SYSTEM_FILE, system);
  }
  if (!system.users.some((u) => u.id === OWNER_ID)) system.users.unshift(defaultSystem().users[0]);
  if (!hadSetupFlag) {
    system.setup = { done: hadExistingData, version: 1 };
    writeJsonAtomic(SYSTEM_FILE, system);
  }
  return system;
}

// ---- workspaces ------------------------------------------------------------
function workspace(userId, { create = true } = {}) {
  if (workspaces.has(userId)) return workspaces.get(userId);
  const file = fileFor(userId);
  const raw = readJson(file);
  if (!raw && !create) return null;
  if (raw) { tighten(path.dirname(file), 0o700); tighten(file, 0o600); }
  const db = buildWorkspace(userId, raw);
  workspaces.set(userId, db);
  if (initializer) initializer(db, { isNew: !raw, userId });
  dirty.add(userId);
  save();
  return db;
}

function setInitializer(fn) { initializer = fn; }

function load() {
  loadSystem();
  const owner = workspace(OWNER_ID);
  // Load every team member's workspace so background refreshes and alerts run for them too.
  for (const u of system.users) if (u.id !== OWNER_ID && fs.existsSync(fileFor(u.id))) workspace(u.id);
  return owner;
}

function removeWorkspace(userId) {
  if (userId === OWNER_ID) throw new Error('The owner workspace cannot be removed');
  workspaces.delete(userId);
  dirty.delete(userId);
  const dir = path.dirname(fileFor(userId));
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

const allWorkspaces = () => [...workspaces.values()];

// ---- context ---------------------------------------------------------------
const get = () => als.getStore() || workspaces.get(OWNER_ID);
const run = (db, fn) => als.run(db, fn);
const getSystem = () => system;

// ---- saving ----------------------------------------------------------------
function flush() {
  clearTimeout(timer);
  timer = null;
  for (const id of [...dirty]) {
    dirty.delete(id);
    try {
      if (id === '__system') writeJsonAtomic(SYSTEM_FILE, system);
      else if (workspaces.has(id)) writeJsonAtomic(fileFor(id), workspaces.get(id));
    } catch (e) {
      console.error(`[store] save failed for ${id}:`, e.message);
      dirty.add(id);
    }
  }
}

// Save the current workspace (and system.json, which is small) soon.
// save() -> current workspace; save(db) -> that workspace; save(null) -> system.json only.
function save(db = get()) {
  if (db && db._id) dirty.add(db._id);
  dirty.add('__system');
  if (timer) return;
  timer = setTimeout(() => {
    try { flush(); } catch (e) { console.error('[store] save failed', e); }
  }, 750);
}

// Team, sign-in and session changes are written immediately (system.json is small), so an
// abrupt stop (e.g. Windows ending a scheduled task) can never resurrect a removed user or session.
function saveSystem() {
  dirty.delete('__system');
  try { writeJsonAtomic(SYSTEM_FILE, system); } catch (e) { console.error('[store] system save failed:', e.message); dirty.add('__system'); save(null); }
}

const appName = () => cleanAppName(system && system.appName);
// ASCII-only form for HTTP headers / User-Agent / file names.
const appSlug = () => appName().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || DEFAULT_APP_NAME;

module.exports = {
  load, save, saveSystem, flush, get, run, getSystem, workspace, allWorkspaces, removeWorkspace, setInitializer,
  THEMES, DEFAULT_FONTS, defaultSettings, DATA_DIR, OWNER_ID, DEFAULT_APP_NAME, cleanAppName, appName, appSlug, writeJsonAtomic,
};
