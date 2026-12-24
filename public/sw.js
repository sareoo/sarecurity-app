// Service worker:
// 1. Receives Web Push alerts while Sarecurity is closed and opens the relevant
//    article when a notification is tapped.
// 2. Provides offline mode: caches the app shell, static assets and the latest
//    API responses (article lists, saved article details, feeds, settings, CVE
//    and dashboard data) so the app opens and can be read without a connection.
//    Push subscriptions are admin-only data and are never cached here.
const DEFAULT_ICON = '/icons/icon-classic-192.png?v=20261223j';
const DEFAULT_BADGE = '/icons/badge-96.png';
const FONT_URLS = [
  '/fonts/lexend-latin.woff2?v=20261223a',
  '/fonts/lexend-latin-ext.woff2?v=20261223a',
  '/fonts/arvo-400-latin.woff2?v=20261223a',
  '/fonts/arvo-700-latin.woff2?v=20261223a',
  '/fonts/google-sans-code-latin.woff2?v=20261223a',
  '/fonts/google-sans-code-latin-ext.woff2?v=20261223a',
];

const SHELL_CACHE = 'sf-shell-v1';
const API_CACHE = 'sf-api-v1';
const SHELL_LIMIT = 120;
const API_LIMIT = 300;
const OFFLINE_JSON = JSON.stringify({ error: "You're offline and this content isn't saved on this device.", offline: true });
const OFFLINE_PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title></head><body style="margin:0;font:15px/1.5 system-ui,sans-serif;background:#15171c;color:#e6e8ec;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;text-align:center"><div><h1 style="font-size:22px;margin:0 0 8px">You are offline</h1><p style="margin:0;color:#969eab">Open Sarecurity once while connected to save articles for offline reading. Then reconnect and try again.</p></div></body></html>';

const API_SKIP = [/^\/api\/auth\//, /^\/api\/push\//, /^\/api\/auto\//, /^\/api\/email\/preview/, /^\/api\/onboarding/, /^\/api\/mfa/];
const STATIC_RE = /^\/(app\.js|nano\.js|styles\.css|features\.css|early\.js|brand-early\.js|auth-early\.js|login\.js|webauthn\.js|custom\.css|manifest\.webmanifest)$/;

self.addEventListener('install', (event) => {
  // Download and cache the built-in fonts by default so the web app and the Android
  // TWA have them ready immediately (and offline) after the first visit.
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(FONT_URLS.map(async (u) => {
        try {
          if (await cache.match(u)) return;
          const res = await fetch(u);
          if (res && res.ok) await cache.put(u, res);
        } catch (e) {}
      }));
    } catch (e) {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keep = new Set([SHELL_CACHE, API_CACHE]);
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('sf-') && !keep.has(n)).map((n) => caches.delete(n)));
    } catch (e) {}
    await self.clients.claim();
  })());
});

function offlineFlag(res) {
  try {
    const headers = new Headers(res.headers);
    headers.set('X-Sf-Offline', '1');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } catch (e) {
    return res;
  }
}

async function putFresh(cache, req, res) {
  try {
    await cache.delete(req);
    await cache.put(req, res);
  } catch (e) {}
}

async function prune(cache, limit) {
  try {
    const keys = await cache.keys();
    if (keys.length > limit) {
      for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
    }
  } catch (e) {}
}

// The app shell (HTML) is always fetched fresh when online and kept as the
// offline fallback for navigations to / and /index.html.
async function shellResponse(req) {
  const cache = await caches.open(SHELL_CACHE);
  const offline = self.navigator && self.navigator.onLine === false;
  if (offline) {
    const hit = await cache.match('/index.html');
    if (hit) return hit;
  }
  try {
    const res = await fetch(req);
    const type = (res.headers.get('Content-Type') || '').toLowerCase();
    if (res && res.ok && !res.redirected && type.includes('text/html')) {
      await putFresh(cache, '/index.html', res.clone());
    }
    return res;
  } catch (e) {
    const hit = await cache.match('/index.html');
    if (hit) return hit;
    return new Response(OFFLINE_PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

// Versioned CSS/JS and icons never change under the same URL, so serve them
// from cache first and fill the cache on first use.
async function staticResponse(req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && res.ok && res.type === 'basic') {
      await putFresh(cache, req, res.clone());
      await prune(cache, SHELL_LIMIT);
    }
    return res;
  } catch (e) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

// API reads go to the network first so online data is always current; the last
// successful response is kept as a fallback for offline use.
async function apiResponse(req) {
  const cache = await caches.open(API_CACHE);
  const offline = self.navigator && self.navigator.onLine === false;
  if (offline) {
    const hit = await cache.match(req);
    if (hit) return offlineFlag(hit);
  }
  try {
    const res = await fetch(req);
    if (res && res.ok && res.type === 'basic') {
      await putFresh(cache, req, res.clone());
      await prune(cache, API_LIMIT);
    }
    return res;
  } catch (e) {
    const hit = await cache.match(req);
    if (hit) return offlineFlag(hit);
    return new Response(OFFLINE_JSON, { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Sf-Offline': '1' } });
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (p === '/sw.js' || p.startsWith('/.well-known/')) return;
  if (p === '/' || p === '/index.html') {
    event.respondWith(shellResponse(req));
    return;
  }
  if (p.startsWith('/api/')) {
    if (API_SKIP.some((re) => re.test(p))) return;
    if (p === '/api/alerts' && url.searchParams.has('since')) return;
    event.respondWith(apiResponse(req));
    return;
  }
  if (STATIC_RE.test(p) || p.startsWith('/icons/') || p.startsWith('/fonts/')) {
    event.respondWith(staticResponse(req));
  }
});

self.addEventListener('message', (event) => {
  const d = event.data || {};
  if (d.type === 'sf-skip-waiting') self.skipWaiting();
});

function safeUrl(value, fallback = '/') {
  if (typeof value !== 'string') return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  try {
    const u = new URL(value, self.location.origin);
    if (u.origin !== self.location.origin) return fallback;
    return u.pathname + u.search + u.hash;
  } catch (e) {
    return fallback;
  }
}

function readPayload(event) {
  if (!event.data) return {};
  try {
    const data = event.data.json();
    return data && typeof data === 'object' ? data : { body: String(data) };
  } catch (e) {
    try { return { body: event.data.text() }; } catch (err) { return {}; }
  }
}

self.addEventListener('push', (event) => {
  const data = readPayload(event);
  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 200) : 'New alert';
  const hasTag = typeof data.tag === 'string' && !!data.tag.trim();
  // Alert pushes may carry action buttons (Mark read / Save later / Open). Browsers
  // only render a limited number of buttons (Chrome: 2); never exceed the limit.
  let actions;
  if (Array.isArray(data.actions)) {
    const max = (typeof Notification !== 'undefined' && Notification.maxActions) || 2;
    actions = data.actions
      .filter((a) => a && typeof a.action === 'string' && a.action && typeof a.title === 'string' && a.title.trim())
      .slice(0, max)
      .map((a) => ({ action: a.action.trim().slice(0, 40), title: a.title.trim().slice(0, 60), ...(a.icon ? { icon: safeUrl(a.icon, DEFAULT_ICON) } : {}) }));
    if (!actions.length) actions = undefined;
  }
  const ids = Array.isArray(data.ids) ? data.ids.slice(0, 20).map(String) : [];
  const options = {
    body: typeof data.body === 'string' && data.body.trim() ? data.body.slice(0, 1000) : 'New security alert',
    icon: safeUrl(data.icon, DEFAULT_ICON),
    badge: safeUrl(data.badge, DEFAULT_BADGE),
    tag: hasTag ? data.tag.trim().slice(0, 120) : undefined,
    renotify: hasTag,
    timestamp: Number.isFinite(Number(data.timestamp)) ? Number(data.timestamp) : Date.now(),
    actions,
    data: {
      url: safeUrl(data.url, '/'),
      articleId: typeof data.articleId === 'string' && data.articleId ? data.articleId.slice(0, 200) : (ids[0] || ''),
      count: Number(data.count) || 0,
      ids,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// Focus an existing Sarecurity window and bring it to `target`, or open a new one.
async function openTarget(target) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    let current;
    try { current = new URL(client.url); } catch (e) { continue; }
    if (current.origin !== self.location.origin) continue;
    try { await client.focus(); } catch (e) {}
    const here = current.pathname + current.search + current.hash;
    if (here === target || (target === '/' && current.pathname === '/' && !current.search && !current.hash)) return;
    try {
      if ('navigate' in client) {
        await client.navigate(target);
        return;
      }
    } catch (e) {}
    // Fallback for browsers that cannot navigate an existing client.
    try { client.postMessage({ type: 'sf-open', url: target }); return; } catch (err) {}
  }
  try { await self.clients.openWindow(target); } catch (e) {}
}

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const data = (notification && notification.data) || {};
  const target = safeUrl(data.url, '/');
  const articleId = typeof data.articleId === 'string' ? data.articleId : '';
  const action = event.action === 'read' || event.action === 'later' ? event.action : 'open';
  notification.close();
  if (action !== 'open' && articleId) {
    event.waitUntil((async () => {
      const fields = action === 'read' ? { read: true } : { readLater: true };
      try {
        const r = await fetch('/api/articles/' + encodeURIComponent(articleId), {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fields),
        });
        if (!r.ok) throw new Error('update failed');
        // Keep any open Sarecurity window in sync without bringing it to the front.
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of windows) {
          try { client.postMessage({ type: 'sf-article-updated', id: articleId, fields }); } catch (e) {}
        }
        return;
      } catch (e) {
        // Offline or signed out: mark it when the article opens instead.
        await openTarget(target);
      }
    })());
    return;
  }
  event.waitUntil(openTarget(target));
});

// If the browser rotates the push endpoint, register the replacement with the
// still-signed-in session; otherwise push delivery simply stops for this device.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const old = event.oldSubscription;
      const key = old && old.options && old.options.applicationServerKey;
      let sub = event.newSubscription;
      if (!sub) {
        if (!key) return;
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      }
      const json = sub && typeof sub.toJSON === 'function' ? sub.toJSON() : null;
      if (!json || !json.endpoint) return;
      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: json }),
      });
    } catch (e) {}
  })());
});
