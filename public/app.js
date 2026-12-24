/* Sarecurity client */
(() => {
  'use strict';

  // ---------- helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Settings secrets use CSS text masking instead of type="password" so password managers
  // do not treat the Settings form as a login form and offer to save/update credentials.
  // Fall back to real password inputs only where text-security is unsupported.
  if (!(window.CSS && CSS.supports && (CSS.supports('-webkit-text-security', 'disc') || CSS.supports('text-security', 'disc')))) {
    $$('.secret-input').forEach((el) => { el.type = 'password'; });
  }

  function ico(name, cls) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return el;
  }

  function cancelError() { const e = new Error('Cancelled'); e.cancelled = true; return e; }
  function isCancelledError(e) { return !!(e && (e.cancelled || e.name === 'AbortError')); }
  function makeCancelToken() {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const token = {
      cancelled: false,
      signal: ctrl ? ctrl.signal : null,
      cancel() {
        if (token.cancelled) return;
        token.cancelled = true;
        try { if (ctrl) ctrl.abort(); } catch (e) {}
      },
    };
    return token;
  }
  function attachCancelButton(anchor, onCancel) {
    if (!anchor || !anchor.parentNode) return { remove() {} };
    const btn = h('button', { type: 'button', class: 'btn small cancel-ai-btn', title: 'Cancel this AI task', onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      btn.disabled = true;
      onCancel();
    } }, ico('close'), 'Cancel');
    anchor.insertAdjacentElement('afterend', btn);
    return { button: btn, remove() { try { btn.remove(); } catch (e) {} } };
  }
  async function api(method, url, body, reqOpts) {
    const forceNano = !!(reqOpts && reqOpts.forceNano);
    const signal = (reqOpts && reqOpts.signal) || null;
    if (signal && signal.aborted) throw cancelError();
    if (method === 'POST' && window.sfNano && (window.sfNano.active() || forceNano)) {
      const nanoOpts = { ...(forceNano ? { force: true } : {}), ...(signal ? { signal } : {}) };
      const handled = await window.sfNano.handle(method, url, body, nanoOpts);
      if (handled !== null) return handled;
    }
    const opts = { method, headers: {} };
    if (signal) opts.signal = signal;
    if (body !== undefined) {
      if (typeof body === 'string') { opts.headers['Content-Type'] = 'text/plain'; opts.body = body; }
      else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    let r;
    try { r = await fetch(url, opts); }
    catch (e) {
      if (isCancelledError(e) || (signal && signal.aborted)) throw cancelError();
      setNetDown(true);
      throw new Error(navigator.onLine === false ? "You're offline. This needs a connection." : "Can't reach Sarecurity. Check your connection and try again.");
    }
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && data.signIn) {
      await clearOfflineData();
      location.href = '/login?next=' + encodeURIComponent(location.pathname);
      throw new Error('Your session has ended. Please sign in again.');
    }
    if (!r.ok) {
      if (r.status === 503 && data.offline) setNetDown(true);
      throw new Error(data.error || `${r.status} ${r.statusText}`);
    }
    // The service worker marks responses served from its offline cache.
    if (r.headers.get('X-Sf-Offline') === '1') setNetDown(true);
    else setNetDown(false);
    return data;
  }
  const apiNano = (method, url, body, reqOpts) => api(method, url, body, { ...(reqOpts || {}), forceNano: true });
  const onDeviceModelText = '"Gemini Nano" (on-device)';
  let geminiSeq = 0, nanoChipSeq = 0;
  function geminiIconSvg() {
    const NS = SVG_NS;
    const id = 'gemini-grad-' + (++geminiSeq);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ico gemini-ico');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const defs = document.createElementNS(NS, 'defs');
    const lg = document.createElementNS(NS, 'linearGradient');
    lg.setAttribute('id', id);
    lg.setAttribute('x1', '0%'); lg.setAttribute('y1', '100%'); lg.setAttribute('x2', '100%'); lg.setAttribute('y2', '0%');
    [['0%', '#2f80ff'], ['55%', '#6c8cfa'], ['100%', '#b19cff']].forEach(([offset, color]) => {
      const st = document.createElementNS(NS, 'stop');
      st.setAttribute('offset', offset); st.setAttribute('stop-color', color);
      lg.append(st);
    });
    defs.append(lg);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M12 2C12.8 7.4 16.6 10.9 22 12 16.6 13.1 12.8 16.6 12 22 11.2 16.6 7.4 13.1 2 12 7.4 10.9 11.2 7.4 12 2Z');
    path.setAttribute('fill', `url(#${id})`);
    path.setAttribute('stroke', 'none');
    svg.append(defs, path);
    return svg;
  }
  let nanoDeviceSupported = false;
  function nanoPreferenceOn() {
    const ai = state.settings && state.settings.ai;
    return !!(ai && ai.enabled && (ai.preferNano === true || ai.provider === 'nano'));
  }
  function nanoButtonsVisible() {
    return nanoPreferenceOn() && nanoDeviceSupported;
  }
  function syncNanoButtons() {
    const show = nanoButtonsVisible();
    $$('.nano-gen-btn').forEach((b) => {
      if (b.classList.contains('generating')) return;
      b.classList.toggle('hidden', !show);
    });
  }
  function refreshNanoButtonSupport() {
    if (!nanoPreferenceOn() || !window.sfNano) { nanoDeviceSupported = false; syncNanoButtons(); return Promise.resolve(false); }
    return window.sfNano.availability().then((st) => {
      nanoDeviceSupported = st !== 'unavailable';
      syncNanoButtons();
      return nanoDeviceSupported;
    }).catch(() => {
      nanoDeviceSupported = false;
      syncNanoButtons();
      return false;
    });
  }
  // Reusable "Generate with Gemini Nano" button: morphs into the animated CPU/NPU chip while running.
  function nanoGenerateButton(o = {}) {
    let running = false;
    const btn = h('button', {
      type: 'button',
      class: 'btn nano-gen-btn' + (nanoButtonsVisible() ? '' : ' hidden') + (o.className ? ' ' + o.className : ''),
      id: o.id || null,
      title: o.title || 'Generate with Gemini Nano',
      'aria-label': o.title || o.label || 'Generate with Gemini Nano',
      onclick: async (e) => {
        e.stopPropagation();
        if (running || (o.disabled && o.disabled())) return;
        running = true;
        const token = makeCancelToken();
        const cancelUi = attachCancelButton(btn, () => token.cancel());
        btn.classList.add('generating');
        btn.setAttribute('aria-busy', 'true');
        try { await o.run(btn, token); }
        catch (err) { if (!isCancelledError(err)) toast(err.message || String(err), true); }
        finally { running = false; cancelUi.remove(); btn.classList.remove('generating'); btn.removeAttribute('aria-busy'); }
      },
    },
    h('span', { class: 'ng-idle' }, geminiIconSvg(), o.label || 'Generate with Gemini Nano'),
    h('span', { class: 'ng-run' }, nanoChipSvg()));
    return btn;
  }

  // ---------- connectivity & offline mode ----------
  const SW_VERSION = '20261223ce';
  const FONT_VERSION = '20261223a';
  const DEFAULT_FONT_ASSETS = [
    `/fonts/lexend-latin.woff2?v=${FONT_VERSION}`,
    `/fonts/lexend-latin-ext.woff2?v=${FONT_VERSION}`,
    `/fonts/arvo-400-latin.woff2?v=${FONT_VERSION}`,
    `/fonts/arvo-700-latin.woff2?v=${FONT_VERSION}`,
    `/fonts/google-sans-code-latin.woff2?v=${FONT_VERSION}`,
    `/fonts/google-sans-code-latin-ext.woff2?v=${FONT_VERSION}`,
  ];
  const OFFLINE_API_CACHE = 'sf-api-v1';
  const OFFLINE_LIMIT = 10;
  const OFFLINE_WARM_MS = 10 * 60 * 1000;
  const PENDING_READS_KEY = 'sf-offline-reads';
  const pendingReads = () => {
    try {
      const q = JSON.parse(localStorage.getItem(PENDING_READS_KEY) || '[]');
      return Array.isArray(q) ? q.filter((x) => typeof x === 'string' && x) : [];
    } catch (e) { return []; }
  };
  const queueRead = (id) => {
    const q = pendingReads();
    if (!q.includes(id)) q.push(id);
    try { localStorage.setItem(PENDING_READS_KEY, JSON.stringify(q.slice(-200))); } catch (e) {}
  };
  // Remove cached workspace data from this device (sign-out, session expiry, Clear offline articles).
  let offlineWarmToken = 0;
  let offlineWarmRun = 0;
  async function clearOfflineData() {
    offlineWarmToken++;
    try { if ('caches' in window) await caches.delete(OFFLINE_API_CACHE); } catch (e) {}
    try { localStorage.removeItem(PENDING_READS_KEY); localStorage.removeItem('sf-offline-warm-at'); } catch (e) {}
    offlineWarmDoneAt = 0;
  }
  async function flushPendingReads() {
    const q = pendingReads();
    if (!q.length || navigator.onLine === false) return;
    const left = [];
    for (const id of q) {
      try { await api('PATCH', '/api/articles/' + encodeURIComponent(id), { read: true }); }
      catch (e) { left.push(id); }
    }
    try { if (left.length) localStorage.setItem(PENDING_READS_KEY, JSON.stringify(left)); else localStorage.removeItem(PENDING_READS_KEY); } catch (e) {}
  }
  let netDown = false;
  let offlineWarming = false;
  let offlineWarmDoneAt = 0;
  try { offlineWarmDoneAt = Number(localStorage.getItem('sf-offline-warm-at')) || 0; } catch (e) {}
  function offlineSaveEnabled() {
    try { return localStorage.getItem('sf-offline-save') !== '0'; } catch (e) { return true; }
  }
  function updateOfflineBar() {
    const bar = $('#offlineBar');
    if (!bar) return;
    const browserOffline = navigator.onLine === false;
    const show = browserOffline || netDown;
    bar.classList.toggle('hidden', !show);
    document.body.classList.toggle('offline', show);
    if (!show) return;
    const unreachable = !browserOffline && netDown;
    const full = $('#offlineTextFull'), short = $('#offlineTextShort');
    if (full) full.textContent = unreachable ? "Can't reach Sarecurity \u2014 showing saved content on this device." : 'Offline \u2014 showing articles saved on this device.';
    if (short) short.textContent = unreachable ? "Can't reach Sarecurity" : 'Offline \u2014 saved articles';
  }
  function setNetDown(v) {
    const next = !!v;
    if (netDown === next) { updateOfflineBar(); return; }
    netDown = next;
    updateOfflineBar();
  }
  function registerAppSw() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return Promise.resolve(null);
    return navigator.serviceWorker.register('/sw.js?v=' + SW_VERSION, { scope: '/' }).catch((e) => {
      console.warn('Service worker registration failed:', e);
      return null;
    });
  }
  function whenSwControls() {
    return new Promise((resolve) => {
      if (!('serviceWorker' in navigator) || !window.isSecureContext) return resolve(false);
      if (navigator.serviceWorker.controller) return resolve(true);
      let done = false;
      const finish = (v) => { if (done) return; done = true; resolve(v); };
      navigator.serviceWorker.addEventListener('controllerchange', () => finish(true), { once: true });
      navigator.serviceWorker.ready.then(() => setTimeout(() => finish(!!navigator.serviceWorker.controller), 500)).catch(() => finish(false));
      setTimeout(() => finish(!!navigator.serviceWorker.controller), 3500);
    });
  }
  async function offlineStats() {
    if (!('caches' in window)) return { articles: 0, other: 0 };
    try {
      const cache = await caches.open(OFFLINE_API_CACHE);
      const keys = await cache.keys();
      let articles = 0, other = 0;
      for (const k of keys) {
        let pathname = '';
        try { pathname = new URL(k.url).pathname; } catch (e) {}
        if (/^\/api\/articles\/[^/]+$/.test(pathname)) articles++; else other++;
      }
      return { articles, other };
    } catch (e) { return { articles: 0, other: 0 }; }
  }
  async function refreshOfflineUi() {
    const cb = $('#offlineSave'), st = $('#offlineStatus');
    if (!cb) return;
    const enabled = offlineSaveEnabled();
    cb.checked = enabled;
    if (!('caches' in window) || !('serviceWorker' in navigator)) {
      cb.disabled = true;
      if (st) st.textContent = 'Offline reading is not supported in this browser.';
      return;
    }
    if (!st) return;
    const s = await offlineStats();
    if (!enabled) {
      st.textContent = s.articles
        ? `Offline reading is off. ${s.articles} saved article${s.articles === 1 ? '' : 's'} remain on this device until you clear them.`
        : 'Offline reading is off.';
    } else if (offlineWarming) {
      st.textContent = 'Saving recent articles for offline reading\u2026';
    } else if (s.articles) {
      st.textContent = `${s.articles} recent article${s.articles === 1 ? '' : 's'} and the latest article lists are saved on this device for offline reading.`;
    } else {
      st.textContent = navigator.onLine === false
        ? 'Nothing is saved for offline reading yet. Go online and refresh to save recent articles.'
        : 'Nothing saved yet. Recent articles are saved automatically while you are online.';
    }
  }
  // Fetches the same URLs the app uses so the service worker keeps a fresh
  // offline snapshot: feeds, settings, lists and the newest article details.
  async function warmOfflineCache(force) {
    if (!offlineSaveEnabled() || offlineWarming || navigator.onLine === false || netDown) { refreshOfflineUi(); return; }
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
    if (!force && Date.now() - offlineWarmDoneAt < OFFLINE_WARM_MS) { refreshOfflineUi(); return; }
    offlineWarming = true;
    const run = ++offlineWarmRun;
    const token = offlineWarmToken;
    const stale = () => token !== offlineWarmToken;
    const discardIfStale = async () => {
      if (!stale()) return false;
      // Offline data was cleared while this warm was in flight; remove anything it cached.
      try { if ('caches' in window) await caches.delete(OFFLINE_API_CACHE); } catch (e) {}
      return true;
    };
    refreshOfflineUi();
    try {
      const getJson = async (url) => {
        if (stale()) return null;
        try { const r = await fetch(url, { credentials: 'same-origin' }); return r.ok && !stale() ? await r.json() : null; } catch (e) { return null; }
      };
      const listUrls = [
        '/api/articles?unread=1&sort=newest&offset=0&limit=60',
        '/api/articles?sort=newest&offset=0&limit=60',
        '/api/articles?view=starred&sort=newest&offset=0&limit=60',
        '/api/articles?view=later&sort=newest&offset=0&limit=60',
        '/api/articles?view=alerts&sort=newest&offset=0&limit=60',
        '/api/articles?view=hidden&sort=newest&offset=0&limit=60',
      ];
      const baseUrls = ['/', '/api/settings', '/api/feeds', '/api/intelligence', '/api/dashboard-data', '/api/stats', '/api/cves?sort=newest&offset=0&limit=100'];
      // Cache the exact versioned CSS/JS the page uses so a first visit works offline too,
      // and download the built-in fonts by default for fast/offline rendering.
      const assets = new Set(['/manifest.webmanifest', '/icons/icon-classic-192.png?v=20261223j', '/icons/badge-96.png', '/icons/badge-catalonian-96.png', '/icons/badge-england-96.png', ...DEFAULT_FONT_ASSETS]);
      for (const el of document.querySelectorAll('link[rel="stylesheet"][href], script[src]')) {
        try {
          const u = new URL(el.getAttribute('href') || el.getAttribute('src'), location.href);
          if (u.origin === location.origin && /\.(css|js|png|svg|ico)$/i.test(u.pathname)) assets.add(u.pathname + u.search);
        } catch (e) {}
      }
      const [lists] = await Promise.all([
        Promise.all(listUrls.map(getJson)),
        Promise.all(baseUrls.map(getJson)),
        Promise.all([...assets].map((u) => fetch(u, { credentials: 'same-origin' }).catch(() => null))),
      ]);
      if (await discardIfStale()) return;
      const ids = [], seen = new Set();
      for (const d of lists) {
        if (ids.length >= OFFLINE_LIMIT) break;
        for (const it of (d && d.items) || []) {
          if (!it || !it.id || seen.has(it.id)) continue;
          seen.add(it.id); ids.push(it.id);
          if (ids.length >= OFFLINE_LIMIT) break;
        }
      }
      for (let i = 0; i < ids.length; i += 4) {
        if (await discardIfStale()) return;
        await Promise.all(ids.slice(i, i + 4).map((id) => getJson('/api/articles/' + encodeURIComponent(id))));
      }
      if (await discardIfStale()) return;
      if (ids.length) {
        offlineWarmDoneAt = Date.now();
        try { localStorage.setItem('sf-offline-warm-at', String(offlineWarmDoneAt)); } catch (e) {}
      }
    } catch (e) {}
    finally {
      if (run === offlineWarmRun) offlineWarming = false;
      await refreshOfflineUi();
    }
  }
  async function retryOffline() {
    try {
      const r = await fetch('/api/auth/status', { cache: 'no-store' });
      if (!r.ok) throw new Error('offline');
      netDown = false;
      updateOfflineBar();
      await flushPendingReads().catch(() => {});
      await loadFeeds().catch(() => {});
      await reloadAll().catch(() => {});
      warmOfflineCache(true).catch(() => {});
      toast('Back online');
    } catch (e) {
      setNetDown(true);
      toast(navigator.onLine === false ? 'Still offline. Check your connection and try again.' : "Still can't reach Sarecurity. Try again shortly.", true);
    }
  }

  let toastTimer;
  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = ''), isError ? 6000 : 3000);
  }

  function ago(iso) {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    if (s < 86400 * 7) return Math.floor(s / 86400) + 'd';
    return new Date(iso).toLocaleDateString();
  }

  const safeHttp = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const htmlToText = (html) => new DOMParser().parseFromString(html || '', 'text/html').body.textContent || '';

  // Loading indicator for AI calls: spinner plus shimmering theme-coloured text.
  function aiLoading(text, extraClass) {
    if (window.sfNano && typeof window.sfNano.active === 'function' && window.sfNano.active() && !/this could take a while/i.test(text)) {
      text = String(text).replace(/\.\s*$/, '') + '. This could take a while...';
    }
    return h('div', { class: 'ai-loading' + (extraClass ? ' ' + extraClass : '') },
      h('span', { class: 'spinner' }), h('span', { class: 'ai-shimmer' }, text));
  }

  // Cartoon pop made of straight lines radiating from a finished AI action.
  function popExplosion(target) {
    if (!target) return;
    if (!target.isConnected && target.id) target = document.getElementById(target.id);
    if (!target || !target.isConnected) return;
    try { if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) {}
    const r = target.getBoundingClientRect();
    if (!r.width && !r.height) return;
    const size = Math.round(Math.max(58, Math.min(118, Math.max(r.width, r.height) * 1.35)));
    const burst = document.createElement('div');
    burst.className = 'ai-pop';
    burst.setAttribute('aria-hidden', 'true');
    burst.style.left = Math.round(r.left + r.width / 2) + 'px';
    burst.style.top = Math.round(r.top + r.height / 2) + 'px';
    burst.style.setProperty('--pop-size', size + 'px');
    const lines = 12;
    for (let i = 0; i < lines; i++) {
      const line = document.createElement('i');
      line.className = 'ai-pop-line';
      line.style.setProperty('--pop-angle', (i * (360 / lines) + (i % 2 ? 7 : -5)) + 'deg');
      line.style.setProperty('--pop-len', i % 2 ? '0.72' : '1');
      line.style.setProperty('--pop-delay', i % 2 ? '0.035s' : '0s');
      burst.append(line);
    }
    document.body.append(burst);
    setTimeout(() => burst.remove(), 800);
  }

  async function busy(btn, fn, ai) {
    if (!btn) return fn();
    btn.disabled = true; btn.classList.add('busy');
    if (ai) btn.classList.add('ai-busy');
    let result, failed = false;
    try { result = await fn(); }
    catch (e) { failed = true; throw e; }
    finally {
      btn.disabled = false; btn.classList.remove('busy');
      if (ai) btn.classList.remove('ai-busy');
      if (ai && !failed && result !== false && result !== undefined) popExplosion(btn);
    }
    return result;
  }

  // Minimal, escaping Markdown renderer for AI output.
  function renderMarkdown(md, items) {
    items = items || [];
    const inline = (s) => escHtml(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[(\d+)\]/g, (m, n) => { const it = items[n - 1]; return it && safeHttp(it.link) ? `<a href="${escHtml(it.link)}" target="_blank" rel="noopener noreferrer">[${n}]</a>` : m; })
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    let html = '', list = null, table = null;
    const close = () => { if (list) { html += `</${list}>`; list = null; } if (table) { html += '</table>'; table = null; } };
    for (const line of String(md).split(/\r?\n/)) {
      let m;
      if (/^\s*\|.*\|\s*$/.test(line)) {
        if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
        if (!table) { close(); html += '<table>'; table = true; }
        html += '<tr>' + line.trim().slice(1, -1).split('|').map((c) => `<td>${inline(c.trim())}</td>`).join('') + '</tr>';
        continue;
      }
      if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); const l = Math.min(4, m[1].length + 1); html += `<h${l}>${inline(m[2])}</h${l}>`; }
      else if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
      else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
      else if (!line.trim()) close();
      else { close(); html += `<p>${inline(line)}</p>`; }
    }
    close();
    return html;
  }
  const mdEl = (md, items, cls = 'md') => { const d = h('div', { class: cls }); d.innerHTML = renderMarkdown(md, items); return d; };

  // ---------- themes ----------
  const THEMES = [
    { id: 'light', name: 'Light', c: ['#ffffff', '#f6f7f9', '#1d2129', '#2563eb'] },
    { id: 'dark', name: 'Dark', c: ['#15171c', '#1b1e25', '#e6e8ec', '#4f8cff'] },
    { id: 'brown', name: 'Brown', c: ['#241b16', '#2c211b', '#f1e6da', '#d4935a'] },
    { id: 'midnight', name: 'Midnight Blue', c: ['#0a1022', '#0e1630', '#dbe5ff', '#7b96ff'] },
    { id: 'forest', name: 'Forest Green', c: ['#111b15', '#15221a', '#e1efe4', '#5cc47d'] },
    { id: 'ocean', name: 'Ocean Teal', c: ['#0c1e2a', '#0f2634', '#dff3fb', '#2ec4d6'] },
    { id: 'purple', name: 'Purple', c: ['#1a1424', '#211a2e', '#ece4f7', '#b07cff'] },
    { id: 'rose', name: 'Rose', c: ['#fff8f9', '#fdeff2', '#3a1f27', '#d6336c'] },
    { id: 'sepia', name: 'Sepia', c: ['#f5eddb', '#ece2ca', '#433422', '#a0522d'] },
    { id: 'terminal', name: 'Terminal Green', c: ['#040704', '#071007', '#8dffa5', '#39ff14'] },
    { id: 'crimson', name: 'Crimson', c: ['#1a0f12', '#24151a', '#ffeaee', '#ff5c72'] },
    { id: 'nord', name: 'Nord', c: ['#2e3440', '#353c4a', '#eceff4', '#88c0d0'] },
    { id: 'sage', name: 'Sage', c: ['#f4f7ee', '#e9f0e0', '#24311f', '#4a7c36'] },
    { id: 'lavender', name: 'Lavender', c: ['#f8f4ff', '#f0e9ff', '#2c2045', '#7a4de0'] },
    { id: 'sky', name: 'Sky', c: ['#f2f8ff', '#e7f2fd', '#10283d', '#0369a1'] },
    { id: 'solar', name: 'Solar', c: ['#ffffff', '#fff5f0', '#1c1917', '#fa582d'] },
    { id: 'catalonian', name: 'Catalonian', c: ['#fffaf0', '#fff3cf', '#2b1d0c', '#c8102e'] },
    { id: 'falcon', name: 'Falcon', c: ['#0d0d0f', '#151517', '#f5f5f7', '#e5192e'] },
    { id: 'newblack', name: 'New Black', c: ['#0c0c0e', '#151518', '#f5f5f5', '#ff7300'] },
    { id: 'amoled', name: 'AMOLED', c: ['#000000', '#060606', '#f5f5f5', '#4f8cff'] },
    { id: 'christmas', name: 'Christmas', c: ['#071711', '#0c231a', '#f6efe3', '#ef5350'] },
    { id: 'birthday', name: 'Birthday', c: ['#1d1230', '#261844', '#fff6fb', '#ff86bd'] },
    { id: 'buzz', name: 'Buzz', c: ['#18181a', '#202023', '#f7f7f5', '#facc15'] },
    { id: 'england', name: 'England', c: ['#ffffff', '#f5f7fa', '#17202b', '#d22630'] },
  ];

  function applyThemeColor() {
    const t = THEMES.find((x) => x.id === root.dataset.theme);
    const color = t ? t.c[1] : '#15171c';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', color);
    if (window.SarecurityTheme && typeof window.SarecurityTheme.setColor === 'function') {
      try { window.SarecurityTheme.setColor(color); } catch (e) {}
    }
  }

  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  function seasonalToday(d = new Date()) {
    const year = d.getFullYear(), month = d.getMonth() + 1, day = d.getDate();
    return { year, month, day, date: `${year}-${pad2(month)}-${pad2(day)}`, md: `${pad2(month)}-${pad2(day)}`, december: month === 12 };
  }
  const themeStorage = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  function updateThemeSelection(id) {
    $$('.theme-card').forEach((c) => c.classList.toggle('on', c.dataset.theme === id));
    $$('#themeMenu .opt').forEach((c) => c.classList.toggle('on', c.dataset.theme === id));
    const cur = THEMES.find((t) => t.id === id);
    const lbl = $('#userThemeNow');
    if (lbl) lbl.textContent = cur ? cur.name : '';
  }
  // Save and apply the user's chosen theme. Clears any temporary auto theme for today.
  function applyTheme(id, persist) {
    state.baseTheme = id;
    if (state.settings) state.settings.theme = id;
    root.dataset.theme = id;
    themeStorage.set('sf-theme', id);
    themeStorage.del('sf-theme-auto');
    updateThemeSelection(id);
    applyBranding(state.settings && state.settings.branding);
    applyAppIcon();
    applyThemeColor();
    if (persist) api('PUT', '/api/settings', { theme: id }).catch((e) => toast(e.message, true));
  }
  // Apply a theme for today only, leaving the saved preference untouched.
  function applyAutoTheme(id, dateKey) {
    root.dataset.theme = id;
    themeStorage.set('sf-theme-auto', `${id}:${dateKey}`);
    updateThemeSelection(id);
    applyBranding(state.settings && state.settings.branding);
    applyAppIcon();
    applyThemeColor();
  }
  function xmasPromptAction(year) {
    try {
      const v = JSON.parse(themeStorage.get('sf-xmas-prompt') || 'null');
      return v && v.year === year ? String(v.action || '') : '';
    } catch (e) { return ''; }
  }
  function setXmasPromptAction(year, action) {
    themeStorage.set('sf-xmas-prompt', JSON.stringify({ year, action }));
  }
  function chooseTheme(id) {
    const t = seasonalToday();
    const bday = state.settings && state.settings.birthday;
    // Choosing a theme yourself on your birthday overrides the automatic one for today.
    if (bday && bday === t.md) themeStorage.set('sf-birthday-skip', t.date);
    // Any manual choice in December answers this year's Christmas prompt.
    if (t.december) setXmasPromptAction(t.year, id === 'christmas' ? 'used' : 'dismissed');
    const prompt = $('#xmasPrompt'); if (prompt) prompt.classList.add('hidden');
    applyTheme(id, true);
  }
  // Birthday: switch to the Birthday theme for that date only. December: offer Christmas once.
  function syncSeasonalTheme(opts = {}) {
    const t = seasonalToday();
    const settings = state.settings || {};
    const base = settings.theme || state.baseTheme || 'dark';
    state.baseTheme = base;
    const bday = settings.birthday;
    const birthdayToday = !!(bday && bday === t.md);
    const skipBirthday = themeStorage.get('sf-birthday-skip') === t.date;
    const birthdayAuto = birthdayToday && !skipBirthday;
    if (birthdayAuto) {
      applyAutoTheme('birthday', t.date);
      if (themeStorage.get('sf-birthday-greet') !== t.date) {
        themeStorage.set('sf-birthday-greet', t.date);
        const who = state.me && state.me.name ? state.me.name : '';
        setTimeout(() => toast(who ? `🎂 Happy birthday, ${who}! The Birthday theme is on for today.` : '🎂 Happy birthday! The Birthday theme is on for today.'), 120);
      }
    } else if (themeStorage.get('sf-theme-auto') || opts.applyBase) {
      applyTheme(base);
    }
    const prompt = $('#xmasPrompt');
    if (prompt) {
      const show = t.december && !birthdayAuto && !xmasPromptAction(t.year) && base !== 'christmas';
      prompt.classList.toggle('hidden', !show);
    }
  }

  function buildThemeUI() {
    const sw = (t) => h('span', { class: 'swatch' }, h('i', { style: `background:${t.c[0]}` }), h('i', { style: `background:${t.c[3]}` }));
    $('#themeMenu').replaceChildren(...THEMES.map((t) =>
      h('button', { type: 'button', class: 'opt', dataset: { theme: t.id }, title: t.name, onclick: () => chooseTheme(t.id) }, sw(t), h('span', { class: 'opt-name' }, t.name))));
    $('#themeGrid').replaceChildren(...THEMES.map((t) =>
      h('button', { type: 'button', class: 'theme-card', dataset: { theme: t.id }, onclick: () => chooseTheme(t.id) },
        h('span', { class: 'pv', style: `background:${t.c[0]}` },
          h('span', { class: 'sb', style: `background:${t.c[1]}` }, h('i', { style: `background:${t.c[3]};width:80%` }), h('i', { style: `background:${t.c[2]};opacity:.35` }), h('i', { style: `background:${t.c[2]};opacity:.35;width:70%` })),
          h('span', { class: 'mn' }, h('i', { style: `background:${t.c[2]};width:85%` }), h('i', { style: `background:${t.c[2]};opacity:.4` }), h('i', { style: `background:${t.c[2]};opacity:.4;width:60%` }))),
        h('span', { class: 'nm' }, t.name))));
    updateThemeSelection(root.dataset.theme);
  }

  // ---------- Google Fonts ----------
  const FONT_OK = /^[A-Za-z0-9 ]*$/;
  function applyFonts(f, persist) {
    f = f || {};
    if (window.sfLoadFonts) window.sfLoadFonts(f);
    if (persist) try { localStorage.setItem('sf-fonts', JSON.stringify(f)); } catch (e) {}
  }
  const syncTerminalFontsBtn = () => {
    const on = !!($('#terminalFontsChk') && $('#terminalFontsChk').checked);
    const btn = $('#terminalFontsBtn');
    if (!btn) return;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('primary', on);
    btn.textContent = on ? 'Terminal fonts on' : 'Use terminal fonts';
  };
  const fontInputs = () => ({
    ...Object.fromEntries($$('[data-font]').map((i) => [i.dataset.font, i.value.trim()])),
    terminal: !!($('#terminalFontsChk') && $('#terminalFontsChk').checked),
  });
  $('#terminalFontsBtn').addEventListener('click', () => {
    const chk = $('#terminalFontsChk');
    if (!chk) return;
    chk.checked = !chk.checked;
    syncTerminalFontsBtn();
    applyFonts(fontInputs()); // live preview; saved with the rest of the settings
  });
  let fontTimer;
  const previewFontInputs = () => {
    const f = fontInputs();
    const custom = ['ui', 'reader', 'headings', 'mono'].some((k) => f[k]);
    // Typing a Google font switches the terminal preset off so the choice takes effect.
    if (custom && f.terminal) { $('#terminalFontsChk').checked = false; syncTerminalFontsBtn(); f.terminal = false; }
    const bad = Object.values(f).find((v) => typeof v === 'string' && !FONT_OK.test(v));
    $$('[data-font]').forEach((i) => i.setCustomValidity(FONT_OK.test(i.value.trim()) ? '' : 'Letters, numbers and spaces only'));
    if (!bad) applyFonts(f); // live preview across the whole app
  };
  $$('[data-font]').forEach((inp) => {
    inp.addEventListener('input', () => { clearTimeout(fontTimer); fontTimer = setTimeout(previewFontInputs, 350); });
    inp.addEventListener('change', () => { clearTimeout(fontTimer); previewFontInputs(); });
  });
  // Closing Settings without saving reverts the preview to the saved fonts.
  new MutationObserver(() => {
    if ($('#settingsModal').classList.contains('hidden') && state.settings) { applyFonts(state.settings.fonts); applyAppName(state.settings.appName); }
  }).observe($('#settingsModal'), { attributes: true, attributeFilter: ['class'] });

  // ---------- app name ----------
  const DEFAULT_APP_NAME = 'Sarecurity';
  const cleanName = (v) => String(v || '').replace(/[\u0000-\u001f\u007f<>"`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || DEFAULT_APP_NAME;
  let appNameNow = (() => { try { return localStorage.getItem('sf-appname') || DEFAULT_APP_NAME; } catch (e) { return DEFAULT_APP_NAME; } })();
  const APP = () => appNameNow;
  function applyAppName(name, persist) {
    appNameNow = cleanName(name);
    document.title = appNameNow;
    $$('.app-name').forEach((el) => { el.textContent = appNameNow; });
    $$('[data-appname-placeholder]').forEach((el) => { el.placeholder = el.dataset.appnamePlaceholder.replace('%s', appNameNow).replace(/&lt;/g, '<').replace(/&gt;/g, '>'); });
    $('#brandLogo').alt = appNameNow;
    if (persist) try { localStorage.setItem('sf-appname', appNameNow); } catch (e) {}
  }
  $('#appNameInput').addEventListener('input', (e) => applyAppName(e.target.value)); // live preview

  // ---------- custom logo & favicon ----------
  const FAVICON_VERSION = '20261223s';
  const DEFAULT_FAVICON = `/icons/favicon-classic.svg?v=${FAVICON_VERSION}`;
  const THEME_FAVICONS = new Set(THEMES.map((t) => t.id));
  const themeFavicon = (id) => `/icons/favicon-${THEME_FAVICONS.has(id) ? id : 'classic'}.svg?v=${FAVICON_VERSION}`;
  const isCatalonian = () => root.dataset.theme === 'catalonian';
  const isEngland = () => root.dataset.theme === 'england';
  const specialBrandIcon = () => isCatalonian() ? $('#brandDefaultCatalonian') : isEngland() ? $('#brandDefaultEngland') : null;
  const defaultFavicon = () => themeFavicon(root.dataset.theme);
  // Replacing the link element (not only its href) makes browsers reliably repaint the tab icon.
  function setFavicon(href) {
    const old = $('#favicon');
    if (!old || old.getAttribute('href') === href) return;
    const link = old.cloneNode(false);
    link.setAttribute('href', href);
    old.replaceWith(link);
  }

  // ---------- installable web app icon ----------
  const APP_ICON_VERSION = '20261223j';
  const APP_ICON_THEMES = [{ id: 'classic', name: 'Classic' }, ...THEMES.map((t) => ({ id: t.id, name: t.name }))];
  const APP_ICON_IDS = new Set(APP_ICON_THEMES.map((t) => t.id));
  const appIconUrl = (id) => `/icons/icon-${APP_ICON_IDS.has(id) ? id : 'classic'}-192.png?v=${APP_ICON_VERSION}`;
  const appIconStorage = {
    get() { try { return localStorage.getItem('sf-app-icon') || ''; } catch (e) { return ''; } },
    set(v) { try { if (v) localStorage.setItem('sf-app-icon', v); else localStorage.removeItem('sf-app-icon'); } catch (e) {} },
  };
  const manifestUrl = (id) => `/manifest.webmanifest?icon=${id}&v=${APP_ICON_VERSION}`;
  const resolvedAppIcon = () => {
    const chosen = appIconStorage.get();
    if (APP_ICON_IDS.has(chosen)) return chosen;
    const t = root.dataset.theme;
    return APP_ICON_IDS.has(t) ? t : 'classic';
  };
  function applyAppIcon() {
    const id = resolvedAppIcon();
    const link = $('#manifestLink');
    if (link && link.getAttribute('href') !== manifestUrl(id)) link.setAttribute('href', manifestUrl(id));
    const chosen = appIconStorage.get();
    $$('#appIconGrid .app-icon-card').forEach((c) => {
      const cid = c.dataset.appIcon;
      if (!cid) {
        c.classList.toggle('on', !APP_ICON_IDS.has(chosen));
        const img = c.querySelector('img');
        if (img) img.src = appIconUrl(id);
      } else {
        c.classList.toggle('on', chosen === cid);
      }
    });
  }
  function buildAppIconUI() {
    const grid = $('#appIconGrid');
    if (!grid) return;
    const card = (id, name, iconId) => h('button', {
      type: 'button', class: 'app-icon-card', dataset: { appIcon: id }, title: name,
      onclick: () => {
        appIconStorage.set(id);
        applyAppIcon();
        toast(id ? `Web app icon set to ${name}` : 'Web app icon now matches the active theme');
      },
    }, h('img', { src: appIconUrl(iconId), alt: '' }), h('span', { class: 'nm' }, name));
    grid.replaceChildren(
      card('', 'Match theme', resolvedAppIcon()),
      ...APP_ICON_THEMES.map((t) => card(t.id, t.name, t.id)),
    );
    applyAppIcon();
  }
  let deferredInstallPrompt = null;
  const installAppBtn = $('#installAppBtn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (installAppBtn) installAppBtn.classList.remove('hidden');
  });
  if (installAppBtn) installAppBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) { installAppBtn.classList.add('hidden'); return; }
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch (e) {}
    deferredInstallPrompt = null;
    installAppBtn.classList.add('hidden');
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    if (installAppBtn) installAppBtn.classList.add('hidden');
    toast(`${APP()} installed`);
  });
  function brandUrls(b) {
    b = b || {};
    const logo = b.logo ? `/branding/logo?v=${b.logo.v}` : null;
    return { logo, favicon: b.favicon ? `/branding/favicon?v=${b.favicon.v}` : logo };
  }
  function applyBranding(b) {
    const u = brandUrls(b);
    const img = $('#brandLogo');
    img.onerror = () => { img.classList.add('hidden'); $('#brandDefault').classList.remove('hidden'); };
    if (u.logo) img.src = u.logo; else img.removeAttribute('src');
    img.classList.toggle('hidden', !u.logo);
    $('#brandDefault').classList.toggle('hidden', !!u.logo);
    const catIcon = $('#brandDefaultCatalonian');
    if (catIcon) catIcon.classList.toggle('hidden', !!u.logo);
    const engIcon = $('#brandDefaultEngland');
    if (engIcon) engIcon.classList.toggle('hidden', !!u.logo);
    const favUrl = u.favicon || defaultFavicon();
    setFavicon(favUrl);
    try { localStorage.setItem('sf-branding', JSON.stringify({ favicon: u.favicon || null })); } catch (e) {}
    const defaultPreview = () => {
      const src = specialBrandIcon() || $('#brandDefault');
      const c = src.cloneNode(true);
      c.removeAttribute('id');
      c.classList.remove('hidden');
      return c;
    };
    $('#logoPreview').replaceChildren(u.logo ? h('img', { src: u.logo, alt: '' }) : defaultPreview());
    $('#faviconPreview').replaceChildren(h('img', { src: favUrl, alt: '' }));
    $$('#faviconPreview svg, #logoPreview svg').forEach((s) => s.classList.remove('hidden'));
  }
  $$('[data-brand]').forEach((inp) => inp.addEventListener('change', async () => {
    const file = inp.files[0];
    inp.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) return toast('Images must be 512 KB or smaller', true);
    const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    try {
      const r = await api('POST', '/api/branding/' + inp.dataset.brand, { dataUrl });
      if (state.settings) state.settings.branding = r.branding;
      applyBranding(r.branding);
      toast(inp.dataset.brand === 'logo' ? 'Logo updated' : 'Favicon updated');
    } catch (err) { toast(err.message, true); }
  }));
  $$('[data-brand-remove]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const r = await api('DELETE', '/api/branding/' + b.dataset.brandRemove);
      if (state.settings) state.settings.branding = r.branding;
      applyBranding(r.branding);
      toast('Reset to the default icon');
    } catch (err) { toast(err.message, true); }
  }));

  // ---------- adjustable layout ----------
  const LAYOUT_DEFAULTS = { sb: 260, list: 420, font: 16.5, width: '780px', density: 'comfortable', thumbs: true, collapsed: false, mode: 'list' };
  let L = { ...LAYOUT_DEFAULTS };
  try { L = { ...LAYOUT_DEFAULTS, ...JSON.parse(localStorage.getItem('sf-layout') || '{}') }; } catch (e) {}

  function applyLayout(save = true) {
    const s = root.style;
    s.setProperty('--sb-w', L.sb + 'px');
    s.setProperty('--list-w', L.list + 'px');
    s.setProperty('--reader-size', L.font + 'px');
    s.setProperty('--reader-max', L.width);
    root.classList.toggle('sb-collapsed', !!L.collapsed);
    root.dataset.density = L.density;
    root.classList.toggle('no-thumbs', !L.thumbs);
    root.classList.toggle('cards-view', L.mode === 'cards');
    $$('#viewModeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === L.mode));
    $('#setViewMode').value = L.mode;
    $('#collapseBtn .ico').classList.toggle('flip', !!L.collapsed);
    $$('#densitySeg button').forEach((b) => b.classList.toggle('on', b.dataset.density === L.density));
    $('#thumbToggle').checked = !!L.thumbs;
    $('#setDensity').value = L.density; $('#setFont').value = L.font; $('#setWidth').value = L.width; $('#setThumbs').checked = !!L.thumbs;
    if (save) try { localStorage.setItem('sf-layout', JSON.stringify(L)); } catch (e) {}
  }

  function setupSplitters() {
    const drag = (el, onMove, onReset) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        el.classList.add('drag'); document.body.classList.add('resizing');
        const move = (ev) => { onMove(ev.clientX); applyLayout(false); };
        const up = () => {
          el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
          el.classList.remove('drag'); document.body.classList.remove('resizing'); applyLayout();
        };
        el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
      });
      el.addEventListener('dblclick', () => { onReset(); applyLayout(); });
    };
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    drag($('#split1'), (x) => { L.sb = Math.round(clamp(x, 170, 480)); }, () => { L.sb = LAYOUT_DEFAULTS.sb; });
    drag($('#split2'), (x) => {
      const left = L.collapsed ? 0 : L.sb;
      L.list = Math.round(clamp(x - left, 260, Math.max(300, window.innerWidth - left - 340)));
    }, () => { L.list = LAYOUT_DEFAULTS.list; });
  }

  function toggleSidebar() { L.collapsed = !L.collapsed; applyLayout(); }
  function setFont(delta) { L.font = Math.max(13, Math.min(24, Number(L.font) + delta)); applyLayout(); }

  // ---------- state ----------
  const state = {
    feeds: [], totals: { all: 0, starred: 0, alerts: 0, later: 0 }, tags: {}, locales: [], alerts: [], folders: [],
    view: { type: 'all' }, filter: 'unread', sort: 'newest', q: '',
    items: [], total: 0, listError: null, selectedId: null, current: null,
    sel: new Set(), lastSelIdx: null,
    collapsed: {}, settings: null, panel: null, showFull: true,
    tutorialPending: false, setupDone: false, discover: null,
    cves: {
      enabled: true, loaded: false, loading: false, error: null, items: [], total: 0, stats: null,
      sources: {}, updatedAt: null, refreshing: false, current: null, totalCount: 0, kevCount: 0,
      filters: { severity: '', sort: 'newest', kev: false, ransomware: false, vendor: '', cwe: '', days: '' },
    },
    dash: { currentId: 'overview', editing: false, data: null, dragging: null, focusGrip: null, focusResize: null },
    intel: { data: null, loading: false, generating: false, generatingNano: false, error: null, generateError: null, articleId: null, scroll: 0, expanded: new Set() },
  };
  try {
    state.collapsed = JSON.parse(localStorage.getItem('sf-collapsed') || '{}');
    state.filter = localStorage.getItem('sf-filter') || 'unread';
    state.sort = localStorage.getItem('sf-sort') || 'newest';
    const savedDash = localStorage.getItem('sf-dashboard');
    if (savedDash) state.dash.currentId = savedDash;
  } catch (e) {}

  const feedById = (id) => state.feeds.find((f) => f.id === id);
  const SAVED_FEED_ID = 'f_saved_pages';
  const isSavedPage = (a) => !!a && a.feedId === SAVED_FEED_ID;
  // Colour of an alert, used everywhere an alert is shown so it stays consistent.
  const alertColor = (name) => {
    const rule = state.alerts.find((r) => r.name === name);
    return rule && /^#[0-9a-f]{6}$/i.test(rule.color || '') ? rule.color : 'var(--danger)';
  };
  // A blank workspace only has the built-in Saved pages pseudo-feed.
  const hasSubscriptions = () => state.feeds.some((f) => f.type !== 'saved');
  const categories = () => [...new Set([...state.folders, ...state.feeds.map((f) => f.category || 'Uncategorized')])].sort((a, b) => {
    const rank = (c) => (c === 'Saved' ? 3 : c === 'Monitored pages' ? 2 : c === 'Searches' ? 1 : 0);
    return rank(a) - rank(b) || a.localeCompare(b);
  });

  const LISTED_VIEWS = ['starred', 'alerts', 'later', 'hidden'];
  // ---------- saved searches (smart sidebar views) ----------
  const SAVED_SORTS = ['newest', 'oldest', 'priority'];
  const savedSearches = () => {
    const list = state.settings && state.settings.savedSearches;
    return Array.isArray(list) ? list : [];
  };
  const savedById = (id) => savedSearches().find((s) => s.id === id) || null;
  // The base list a saved view resolves to (all/feed/category/tag/alert/starred/…).
  function savedBase(s) {
    if (!s) return { type: 'all', id: undefined };
    const type = ['all', 'feed', 'category', 'tag', 'alert', 'starred', 'later', 'alerts', 'hidden'].includes(s.view) ? s.view : 'all';
    const id = ['feed', 'category', 'tag', 'alert'].includes(type) ? s.target : undefined;
    return { type, id };
  }
  function savedSummary(s) {
    const b = savedBase(s);
    const base = b.type === 'all' ? 'All articles' : b.type === 'feed' ? (feedById(b.id) || {}).title || 'Feed'
      : b.type === 'category' ? b.id : b.type === 'tag' ? '#' + b.id : b.type === 'alert' ? b.id
      : b.type === 'starred' ? 'Starred' : b.type === 'later' ? 'Read later' : b.type === 'alerts' ? 'Alerts' : 'Filtered out';
    const bits = [];
    if (s.q) bits.push(`Search: ${s.q}`);
    bits.push(base);
    if (s.unread && !['starred', 'later', 'hidden'].includes(b.type)) bits.push('Unread');
    if (s.sort && s.sort !== 'newest') bits.push(s.sort === 'oldest' ? 'Oldest first' : 'Priority first');
    return bits.join(' · ');
  }
  function applySavedState(s) {
    state.q = s.q || '';
    const si = $('#searchInput'); if (si) si.value = state.q;
    state.filter = s.unread ? 'unread' : 'all';
    state.sort = SAVED_SORTS.includes(s.sort) ? s.sort : 'newest';
    try { localStorage.setItem('sf-filter', state.filter); localStorage.setItem('sf-sort', state.sort); } catch (e) {}
  }
  function storeSavedSearches(list) {
    return api('PUT', '/api/settings', { savedSearches: list }).then((r) => {
      state.settings = state.settings || {};
      state.settings.savedSearches = (r.settings && r.settings.savedSearches) || list;
      return state.settings.savedSearches;
    });
  }
  async function saveCurrentSearch() {
    let base = state.view.type === 'saved' ? savedBase(savedById(state.view.id)) : { type: state.view.type, id: state.view.id };
    if (!['all', 'feed', 'category', 'tag', 'alert', 'starred', 'later', 'alerts', 'hidden'].includes(base.type)) {
      toast('Open an article list, search, feed, folder or tag first, then save it.', true);
      return;
    }
    if (savedSearches().length >= 40) {
      toast('You can keep up to 40 saved searches. Delete one before adding another.', true);
      return;
    }
    const q = state.q.trim();
    const unread = state.filter === 'unread';
    const label = base.type === 'all' ? 'All articles' : base.type === 'feed' ? (feedById(base.id) || {}).title || 'Feed'
      : base.type === 'category' ? base.id : base.type === 'tag' ? '#' + base.id : base.type === 'alert' ? base.id
      : base.type === 'starred' ? 'Starred' : base.type === 'later' ? 'Read later' : base.type === 'alerts' ? 'Alerts' : 'Filtered out';
    const defName = (q || label + (unread && !['starred', 'later', 'hidden'].includes(base.type) ? ' · Unread' : '')).slice(0, 60);
    const res = await dialog({
      title: 'Save search',
      message: 'Save the current search, filter, tag or feed as a smart view in the sidebar. It updates live as new articles arrive.',
      input: { label: 'Name', value: defName, placeholder: 'e.g. Critical ransomware this week' },
      buttons: [{ label: 'Save', value: 'ok', cls: 'primary' }],
    });
    if (!res || !res.value) return;
    const entry = {
      name: res.value.slice(0, 60),
      view: base.type,
      target: ['feed', 'category', 'tag', 'alert'].includes(base.type) && base.id != null ? String(base.id).slice(0, 120) : '',
      q: q.slice(0, 200),
      unread,
      sort: SAVED_SORTS.includes(state.sort) ? state.sort : 'newest',
    };
    try {
      const list = await storeSavedSearches([...savedSearches(), entry]);
      renderSidebar();
      const added = list[list.length - 1];
      toast('Saved search added to the sidebar');
      if (added) setView({ type: 'saved', id: added.id });
    } catch (e) { toast(e.message, true); }
  }
  async function renameSavedSearch(s) {
    const res = await dialog({
      title: 'Rename saved search',
      input: { label: 'Name', value: s.name, placeholder: 'Saved search name' },
      buttons: [{ label: 'Rename', value: 'ok', cls: 'primary' }],
    });
    if (!res || !res.value || res.value === s.name) return;
    const next = savedSearches().map((x) => (x.id === s.id ? { ...x, name: res.value.slice(0, 60) } : x));
    try {
      await storeSavedSearches(next);
      renderSidebar();
      if (state.view.type === 'saved' && state.view.id === s.id) $('#viewTitle').textContent = viewTitle();
      toast('Saved search renamed');
    } catch (e) { toast(e.message, true); }
  }
  async function deleteSavedSearch(s) {
    const next = savedSearches().filter((x) => x.id !== s.id);
    try {
      await storeSavedSearches(next);
      if (state.view.type === 'saved' && state.view.id === s.id) {
        state.q = ''; const si = $('#searchInput'); if (si) si.value = '';
        setView({ type: 'all' });
      } else renderSidebar();
      toast('Saved search removed');
    } catch (e) { toast(e.message, true); }
  }
  function savedMenu(s, e) {
    showMenu(e, [
      { head: s.name },
      { icon: 'bookmark', label: 'Open', fn: () => setView({ type: 'saved', id: s.id }) },
      { icon: 'edit', label: 'Rename…', fn: () => renameSavedSearch(s) },
      '-',
      { icon: 'trash', label: 'Delete saved search', cls: 'danger', fn: () => deleteSavedSearch(s) },
    ]);
  }

  function viewQuery() {
    const v = state.view, p = {};
    const base = v.type === 'saved' ? savedBase(savedById(v.id)) : v;
    const type = base.type, id = base.id;
    if (LISTED_VIEWS.includes(type)) p.view = type;
    if (type === 'feed') p.feedId = id;
    if (type === 'category') p.category = id;
    if (type === 'tag') p.tag = id;
    if (type === 'alert') p.alert = id;
    if (state.q) p.q = state.q;
    if (state.filter === 'unread' && !['starred', 'later', 'hidden'].includes(type)) p.unread = '1';
    p.sort = state.sort;
    return p;
  }

  function viewTitle() {
    const v = state.view;
    return ({ all: 'All articles', starred: 'Starred', alerts: 'Alerts', later: 'Read later', hidden: 'Filtered out', dashboard: 'Dashboard', intelligence: 'Article intelligence', cves: 'CVE tracker', 'cve-dashboard': 'CVE dashboard' })[v.type]
      || (v.type === 'category' ? v.id : v.type === 'tag' ? '#' + v.id : v.type === 'alert' ? v.id : v.type === 'feed' ? (feedById(v.id) || {}).title || 'Feed' : v.type === 'saved' ? (savedById(v.id) || {}).name || 'Saved search' : '');
  }

  // ---------- spotlights ----------
  function spotlight(el) {
    const sp = ((state.settings && state.settings.spotlights) || []).filter((s) => s.term);
    if (!el || !sp.length) return;
    const re = new RegExp('(' + sp.map((s) => escRe(s.term)).join('|') + ')', 'gi');
    const colorOf = (t) => (sp.find((s) => s.term.toLowerCase() === t.toLowerCase()) || sp[0]).color;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('mark,script,style,textarea,input,code,pre,button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const t = n.nodeValue;
      re.lastIndex = 0;
      if (!re.test(t)) continue;
      const frag = document.createDocumentFragment();
      let last = 0;
      t.replace(re, (m, _g, off) => {
        frag.append(t.slice(last, off), h('mark', { class: 'spot', style: `--spot:${colorOf(m)}` }, m));
        last = off + m.length;
        return m;
      });
      frag.append(t.slice(last));
      n.replaceWith(frag);
    }
  }

  // ---------- sidebar ----------
  async function loadFeeds() {
    const d = await api('GET', '/api/feeds');
    state.feeds = d.feeds; state.totals = d.totals; state.tags = d.tags || {}; state.locales = d.locales || [];
    state.alerts = d.alerts || []; state.folders = d.folders || [];
    state.tutorialPending = !!d.tutorialPending;
    state.cves.enabled = !!(d.cve && d.cve.enabled !== false);
    state.cves.totalCount = d.cve && d.cve.totals ? d.cve.totals.all || 0 : 0;
    state.cves.kevCount = d.cve && d.cve.totals ? d.cve.totals.kev || 0 : 0;
    renderSidebar();
    $('#catList').replaceChildren(...categories().map((c) => h('option', { value: c })));
    $('#tagList').replaceChildren(...Object.keys(state.tags).sort().map((t) => h('option', { value: t })));
    return d;
  }

  const TYPE_ICON = { search: 'search', monitor: 'eye', saved: 'bookmark' };
  function favicon(f) {
    const box = h('span', { class: 'fav' });
    if (TYPE_ICON[f.type]) { box.append(ico(TYPE_ICON[f.type])); return box; }
    const site = safeHttp(f.siteUrl) || safeHttp(f.url);
    if (site) {
      const img = h('img', { src: new URL(site).origin + '/favicon.ico', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => { box.textContent = (f.title || '?')[0].toUpperCase(); });
      box.append(img);
    }
    return box;
  }

  const isOn = (type, id) => state.view.type === type && (id === undefined || state.view.id === id);
  let dragFeedId = null;
  const feedCat = (id) => { const f = feedById(id); return f ? f.category || 'Uncategorized' : null; };
  const moreBtn = (fn) => h('button', { class: 'icon-btn more', title: 'Options (or right-click)', onclick: (e) => { e.stopPropagation(); fn(e); } }, ico('more'));

  function renderSidebar() {
    const nav = (type, icon, label, count, cls, menu) =>
      h('div', { class: 'nav-item' + (isOn(type) ? ' on' : ''), onclick: () => setView({ type }),
        oncontextmenu: menu ? (e) => { e.preventDefault(); e.stopPropagation(); menu(e); } : null },
        h('span', { class: 'i' }, icon), label, count ? h('span', { class: 'count ' + (cls || '') }, count) : null);

    const groups = {};
    for (const f of state.feeds) (groups[f.category || 'Uncategorized'] ||= []).push(f);

    const cats = categories().map((cat) => {
      const list = (groups[cat] || []).sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      const unread = list.reduce((n, f) => n + f.unread, 0);
      const dropProps = cat === 'Saved' ? {} : {
        ondragover: (e) => { if (dragFeedId && feedCat(dragFeedId) !== cat) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; e.currentTarget.classList.add('drop-target'); } },
        ondragleave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('drop-target'); },
        ondrop: (e) => {
          e.preventDefault();
          e.currentTarget.classList.remove('drop-target');
          const f = feedById(dragFeedId);
          if (f && feedCat(f.id) !== cat) moveFeed(f, cat);
        },
      };
      return h('div', { class: 'cat' + (state.collapsed[cat] ? ' collapsed' : '') + (list.length ? '' : ' empty'), ...dropProps },
        h('div', { class: 'cat-head' + (isOn('category', cat) ? ' on' : ''),
          oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); folderMenu(cat, e); },
          onclick: (e) => {
            if (e.target.closest('.caret')) toggleFolder(cat);
            else setView({ type: 'category', id: cat });
          } }, h('span', { class: 'caret' }, ico('chevron-down')), h('span', { class: 'name' }, cat), unread ? h('span', { class: 'count' }, unread) : null,
          moreBtn((e) => folderMenu(cat, e))),
        h('div', { class: 'cat-feeds' }, list.map((f) =>
          h('div', { class: 'feed-item' + (isOn('feed', f.id) ? ' on' : '') + (f.enabled || f.type === 'saved' ? '' : ' disabled'), title: f.error ? 'Error: ' + f.error : f.url + '\nDrag onto a folder to move it',
            draggable: f.type === 'saved' ? null : 'true',
            ondragstart: (e) => { dragFeedId = f.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', f.title || f.url); e.currentTarget.classList.add('dragging'); document.body.classList.add('dragging-feed'); },
            ondragend: (e) => { dragFeedId = null; e.currentTarget.classList.remove('dragging'); document.body.classList.remove('dragging-feed'); $$('.drop-target').forEach((x) => x.classList.remove('drop-target')); },
            onclick: () => setView({ type: 'feed', id: f.id }), oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); feedMenu(f, e); } },
            favicon(f), h('span', { class: 'name' }, f.title || f.url),
            f.boost ? h('span', { class: 'boost', title: 'Boosted: checked every 5 minutes' }, ico('bolt')) : null,
            f.auth ? h('span', { class: 'boost', title: 'Password-protected' }, ico('lock')) : null,
            f.error ? h('span', { class: 'err-dot' }, '!') : null,
            f.unread ? h('span', { class: 'count' }, f.unread) : null,
            moreBtn((e) => feedMenu(f, e))))));
    });

    const alerts = state.alerts.map((r) =>
      h('div', { class: 'nav-item alert-item' + (isOn('alert', r.name) ? ' on' : '') + (r.enabled ? '' : ' off'),
        title: (r.mode === 'all' ? 'All of: ' : 'Any of: ') + r.terms.join(', ') + (r.exclude && r.exclude.length ? '\nNot: ' + r.exclude.join(', ') : ''),
        onclick: () => setView({ type: 'alert', id: r.name }),
        oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); alertMenu(r, e); } },
        h('span', { class: 'alert-dot', style: `background:${alertColor(r.name)}` }), h('span', { class: 'name' }, r.name),
        r.unread ? h('span', { class: 'count' }, r.unread) : null,
        moreBtn((e) => alertMenu(r, e))));

    const tags = Object.entries(state.tags).sort((a, b) => b[1] - a[1]);
    $('#sidebar').replaceChildren(
      nav('dashboard', ico('dashboard'), 'Dashboard'),
      nav('all', ico('newspaper'), 'All articles', state.totals.all),
      nav('intelligence', ico('sparkle'), 'Article intelligence', state.intel.data && state.intel.data.cached ? (state.intel.data.stories.length || '') : '', null, intelligenceMenu),
      ...(state.cves.enabled ? [
        nav('cves', ico('bug'), 'CVE tracker', state.cves.totalCount || ''),
        nav('cve-dashboard', ico('shield'), 'CVE dashboard', null, null, cveDashboardMenu),
      ] : []),
      nav('alerts', ico('flag'), 'All alerts', state.totals.alerts, 'alert'),
      nav('starred', ico('star'), 'Starred', state.totals.starred),
      nav('later', ico('bookmark'), 'Read later', state.totals.later),
      h('div', { class: 'section-title' }, 'Alerts', h('button', { class: 'icon-btn', title: 'New alert', onclick: () => openAlert() }, ico('plus'))),
      ...alerts,
      h('div', { class: 'section-title' }, 'Feeds',
        h('button', { class: 'icon-btn', title: 'New folder', onclick: () => newFolder() }, ico('folder-plus')),
        h('button', { class: 'icon-btn', title: 'Add feed', style: 'margin-left:0', onclick: () => openAdd('rss') }, ico('plus'))),
      ...(!hasSubscriptions() ? [h('div', { class: 'sidebar-empty' },
        h('b', null, 'Your feed list is empty'),
        'Add the sources you care about, or take the quick tour.',
        h('div', { class: 'se-actions' },
          h('button', { class: 'btn small primary', onclick: () => openAdd('rss') }, ico('plus'), 'Add feed'),
          h('button', { class: 'btn small', onclick: () => openTour(0) }, ico('cap'), 'Tutorial')))] : []),
      ...cats,
      ...(tags.length ? [h('div', { class: 'section-title' }, 'Tags')] : []),
      ...tags.map(([t, n]) => h('div', { class: 'nav-item' + (isOn('tag', t) ? ' on' : ''), onclick: () => setView({ type: 'tag', id: t }) },
        h('span', { class: 'tag-dot' }, '#'), t, h('span', { class: 'count' }, n))),
      h('div', { class: 'section-title' }, 'Saved searches',
        h('button', { class: 'icon-btn', title: 'Save current search, filter, tag or feed', 'aria-label': 'Save current search', onclick: () => saveCurrentSearch() }, ico('plus'))),
      ...(savedSearches().length
        ? savedSearches().map((s) => h('div', { class: 'nav-item saved-item' + (isOn('saved', s.id) ? ' on' : ''), title: savedSummary(s),
          onclick: () => setView({ type: 'saved', id: s.id }),
          oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); savedMenu(s, e); } },
          h('span', { class: 'i' }, ico('bookmark')), h('span', { class: 'name' }, s.name),
          moreBtn((e) => savedMenu(s, e))))
        : [h('div', { class: 'sidebar-hint muted small' }, 'Use + or “Save search” to keep the current search, filter, tag or feed here as a smart view.')]),
      h('div', { class: 'sidebar-sep' }),
      nav('hidden', ico('eye-off'), 'Filtered out'),
      h('div', { class: 'sidebar-sep sb-mobile-sep' }),
      h('div', { class: 'sb-mobile-tools' },
        state.me ? h('button', { type: 'button', class: 'nav-item sb-mobile-item', id: 'sbProfileBtn', onclick: () => openMobileProfile() }, h('span', { class: 'i' }, ico('users')), 'Profile') : null,
        h('button', { type: 'button', class: 'nav-item sb-mobile-item', id: 'sbSettingsBtn', onclick: () => { document.body.classList.remove('nav-open'); openSettings().catch(() => {}); } }, h('span', { class: 'i' }, ico('settings')), 'Settings')),
    );
  }

  function openMobileProfile() {
    document.body.classList.remove('nav-open');
    const me = state.me || {};
    $('#profileModalName').textContent = me.name || me.email || 'Signed in';
    $('#profileModalEmail').textContent = me.email || '';
    $('#profileModalRole').textContent = me.owner ? 'Owner \u00b7 admin' : me.role === 'admin' ? 'Admin' : 'Member';
    $('#profileModalSession').textContent = '';
    $('#profileAndroidIntroBtn').classList.toggle('hidden', !isAndroidApp());
    $('#profileSignOutBtn').classList.toggle('hidden', !state.authEnabled);
    openModal('#profileModal');
    playMobileSlide('#profileModal');
    api('GET', '/api/me').then((r) => {
      const el = $('#profileModalSession');
      if (el) el.textContent = r.sessionExpires ? `Signed in until ${new Date(r.sessionExpires).toLocaleString()}` : '';
    }).catch(() => {});
  }

  function toggleFolder(cat) {
    state.collapsed[cat] = !state.collapsed[cat];
    try { localStorage.setItem('sf-collapsed', JSON.stringify(state.collapsed)); } catch (err) {}
    renderSidebar();
  }

  // ---------- dialogs ----------
  // dialog({ title, message, input: { label, value, placeholder }, buttons: [{ label, value, cls }] }) -> Promise<{ value, button } | null>
  function dialog({ title, message, input, buttons }) {
    return new Promise((resolve) => {
      const modal = $('#dialogModal'), form = $('#dlgForm'), inp = $('#dlgInput');
      const btns = buttons || [{ label: 'OK', value: 'ok', cls: 'primary' }];
      $('#dlgTitle').textContent = title || '';
      $('#dlgMsg').textContent = message || '';
      $('#dlgMsg').classList.toggle('hidden', !message);
      $('#dlgLabel').classList.toggle('hidden', !input);
      if (input) { $('#dlgLabel span').textContent = input.label || ''; inp.value = input.value || ''; inp.placeholder = input.placeholder || ''; }
      let done = false;
      const obs = new MutationObserver(() => { if (modal.classList.contains('hidden')) finish(null); });
      function finish(v) {
        if (done) return;
        done = true;
        obs.disconnect();
        form.onsubmit = null;
        modal.classList.add('hidden');
        resolve(v);
      }
      $('#dlgButtons').replaceChildren(
        h('button', { type: 'button', class: 'btn', onclick: () => finish(null) }, 'Cancel'),
        ...btns.map((b, i) => h('button', {
          type: i === btns.length - 1 ? 'submit' : 'button', class: 'btn ' + (b.cls || ''),
          onclick: i === btns.length - 1 ? null : () => finish({ button: b.value, value: inp.value.trim() }),
        }, b.label)));
      form.onsubmit = (e) => {
        e.preventDefault();
        if (input && !inp.value.trim()) return inp.focus();
        finish({ button: btns[btns.length - 1].value, value: inp.value.trim() });
      };
      modal.classList.remove('hidden');
      obs.observe(modal, { attributes: true, attributeFilter: ['class'] });
      setTimeout(() => (input ? inp.select() : $('#dlgButtons button:last-child').focus()), 30);
    });
  }

  // ---------- context menus ----------
  function showMenu(e, items) {
    const m = $('#ctxMenu');
    m.replaceChildren(...items.filter(Boolean).map((it) => {
      if (it === '-') return h('div', { class: 'sep' });
      if (it.head) return h('div', { class: 'head' }, it.head);
      return h('button', { class: 'opt ' + (it.cls || ''), onclick: (ev) => { ev.stopPropagation(); if (!it.keepOpen) m.classList.add('hidden'); it.fn(); } }, it.icon ? ico(it.icon) : null, it.label);
    }));
    m.classList.remove('hidden');
    const rect = e.target && e.target.getBoundingClientRect ? e.target.getBoundingClientRect() : { right: 100, bottom: 100 };
    const x = e.clientX || rect.right, y = e.clientY || rect.bottom;
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
  }

  const act = (fn) => async (...args) => { try { await fn(...args); } catch (err) { toast(err.message, true); } };

  function feedMenu(f, e) {
    const saved = f.type === 'saved';
    showMenu(e, [
      { head: f.title || f.url },
      !saved && { icon: 'refresh', label: 'Refresh now', fn: act(async () => { const r = await api('POST', `/api/feeds/${f.id}/refresh`); toast(`${r.newCount} new`); await reloadAll(); }) },
      { icon: 'check', label: 'Mark all read', fn: act(async () => { await api('POST', '/api/articles/mark-read', { feedId: f.id }); await reloadAll(); }) },
      saved && { icon: 'trash', label: 'Delete all saved pages', cls: 'danger', fn: deleteAllSavedPages },
      !saved && { icon: 'bolt', label: f.boost ? 'Remove boost' : 'Boost (every 5 min)', fn: act(async () => { await api('PATCH', '/api/feeds/' + f.id, { boost: !f.boost }); loadFeeds(); }) },
      !saved && { icon: f.enabled ? 'pause' : 'play', label: f.enabled ? 'Pause feed' : 'Resume feed', fn: act(async () => { await api('PATCH', '/api/feeds/' + f.id, { enabled: !f.enabled }); loadFeeds(); }) },
      '-',
      !saved && { icon: 'folder', label: 'Move to folder…', keepOpen: true, fn: () => moveMenu(f, e) },
      { icon: 'edit', label: 'Rename / edit…', fn: () => openEdit(f) },
      f.type === 'search' || f.type === 'rss' ? { icon: 'flag', label: 'Create alert for this feed…', fn: () => openAlert(null, { name: f.title, feedId: f.id, terms: f.query ? [f.query] : [] }) } : null,
      f.siteUrl && { icon: 'external', label: 'Open website', fn: () => window.open(f.siteUrl, '_blank', 'noopener') },
      !saved && { icon: 'plus', label: 'Add another feed to “' + (f.category || 'Uncategorized') + '”…', fn: () => openAdd('rss', f.category) },
      !saved && '-',
      !saved && { icon: 'trash', label: 'Unsubscribe / delete feed', cls: 'danger', fn: () => deleteFeed(f) },
    ]);
  }

  function moveMenu(f, e) {
    const cur = f.category || 'Uncategorized';
    showMenu(e, [
      { head: 'Move “' + (f.title || '') + '” to' },
      ...categories().filter((c) => c !== cur && c !== 'Saved').map((c) => ({ icon: 'folder', label: c, fn: () => moveFeed(f, c) })),
      '-',
      { icon: 'folder-plus', label: 'New folder…', fn: async () => { const name = await newFolder(true); if (name) moveFeed(f, name); } },
    ]);
  }

  const moveFeed = act(async (f, cat) => { await api('PATCH', '/api/feeds/' + f.id, { category: cat }); toast(`Moved to ${cat}`); await loadFeeds(); });

  function folderMenu(cat, e) {
    const special = cat === 'Saved';
    showMenu(e, [
      { head: cat },
      !special && { icon: 'plus', label: 'Add feed here…', fn: () => openAdd('rss', cat) },
      !special && { icon: 'download', label: 'Bulk add feeds here…', fn: () => openAdd('bulk', cat) },
      !special && { icon: 'search', label: 'Add news search here…', fn: () => openAdd('search', cat) },
      !special && { icon: 'eye', label: 'Monitor a page here…', fn: () => openAdd('monitor', cat) },
      { icon: 'flag', label: 'Create alert for this folder…', fn: () => openAlert(null, { name: cat + ' alert', category: cat }) },
      '-',
      { icon: 'check', label: 'Mark all read', fn: act(async () => { await api('POST', '/api/articles/mark-read', { category: cat }); await reloadAll(); }) },
      special && { icon: 'trash', label: 'Delete all saved pages', cls: 'danger', fn: deleteAllSavedPages },
      !special && { icon: 'refresh', label: 'Refresh folder', fn: act(async () => {
        for (const f of state.feeds.filter((x) => (x.category || 'Uncategorized') === cat && x.type !== 'saved')) await api('POST', `/api/feeds/${f.id}/refresh`);
        toast('Folder refreshed'); await reloadAll();
      }) },
      { icon: 'chevron-down', label: state.collapsed[cat] ? 'Expand' : 'Collapse', fn: () => toggleFolder(cat) },
      '-',
      { icon: 'folder-plus', label: 'New folder…', fn: () => newFolder() },
      !special && { icon: 'edit', label: 'Rename folder…', fn: () => renameFolder(cat) },
      !special && { icon: 'trash', label: 'Delete folder…', cls: 'danger', fn: () => deleteFolder(cat) },
    ]);
  }

  function alertMenu(r, e) {
    showMenu(e, [
      { head: r.name },
      { icon: 'edit', label: 'Edit alert…', fn: () => openAlert(r) },
      { icon: 'check', label: 'Mark all read', fn: act(async () => { await api('POST', '/api/articles/mark-read', { alert: r.name }); await reloadAll(); }) },
      { icon: r.enabled ? 'pause' : 'play', label: r.enabled ? 'Disable' : 'Enable', fn: act(async () => { await api('PUT', '/api/alert-rules/' + r.id, { ...r, enabled: !r.enabled }); await reloadAll(); }) },
      { icon: 'copy', label: 'Duplicate…', fn: () => openAlert(null, { ...r, id: undefined, name: r.name + ' copy' }) },
      '-',
      { icon: 'plus', label: 'New alert…', fn: () => openAlert() },
      { icon: 'trash', label: 'Delete alert', cls: 'danger', fn: () => deleteAlert(r) },
    ]);
  }

  function intelligenceMenu(e) {
    const stories = state.intel.data && Array.isArray(state.intel.data.stories) ? state.intel.data.stories : [];
    const generating = state.intel.generating;
    showMenu(e, [
      { head: 'Article intelligence' },
      { icon: 'sparkle', label: generating ? 'Generating headlines…' : (stories.length ? 'Regenerate headlines' : 'Generate headlines'), fn: () => {
        if (state.intel.generating) return;
        if (state.view.type !== 'intelligence') setView({ type: 'intelligence' });
        generateIntelligence(false, false, makeCancelToken());
      } },
    ]);
  }

  function cveDashboardMenu(e) {
    showMenu(e, [
      { head: 'CVE dashboard' },
      { icon: 'sparkle', label: 'AI CVE briefing', fn: () => openCveAi({ focus: 'priority' }) },
    ]);
  }

  function sidebarMenu(e) {
    showMenu(e, [
      { icon: 'plus', label: 'Add feed…', fn: () => openAdd('rss') },
      { icon: 'download', label: 'Bulk add URLs…', fn: () => openAdd('bulk') },
      { icon: 'search', label: 'Add news search…', fn: () => openAdd('search') },
      { icon: 'flag', label: 'New alert…', fn: () => openAlert() },
      { icon: 'folder-plus', label: 'New folder…', fn: () => newFolder() },
      '-',
      { icon: 'refresh', label: 'Refresh all', fn: refreshAll },
      { icon: 'download', label: 'Import / export OPML…', fn: () => openAdd('opml') },
    ]);
  }
  $('#sidebar').addEventListener('contextmenu', (e) => { e.preventDefault(); sidebarMenu(e); });

  async function newFolder(quiet) {
    const r = await dialog({ title: 'New folder', input: { label: 'Folder name', placeholder: 'e.g. Vendors' }, buttons: [{ label: 'Create', value: 'ok', cls: 'primary' }] });
    if (!r) return null;
    try {
      const f = await api('POST', '/api/folders', { name: r.value });
      if (!quiet) toast('Folder created. Right-click it to add feeds.');
      await loadFeeds();
      return f.name;
    } catch (err) { toast(err.message, true); return null; }
  }
  async function renameFolder(cat) {
    const r = await dialog({ title: 'Rename folder', input: { label: 'New name', value: cat }, buttons: [{ label: 'Rename', value: 'ok', cls: 'primary' }] });
    if (!r || r.value === cat) return;
    try {
      await api('PATCH', '/api/folders', { from: cat, to: r.value });
      if (state.collapsed[cat]) { state.collapsed[r.value] = true; delete state.collapsed[cat]; }
      if (isOn('category', cat)) state.view = { type: 'category', id: r.value };
      await reloadAll();
    } catch (err) { toast(err.message, true); }
  }
  async function deleteFolder(cat) {
    const n = state.feeds.filter((f) => (f.category || 'Uncategorized') === cat).length;
    const r = await dialog({
      title: `Delete folder “${cat}”?`,
      message: n
        ? `It contains ${n} feed(s). Keep them (they move to Uncategorized) or unsubscribe from them as well. Starred and read-later articles are always kept.`
        : 'The folder is empty.',
      buttons: n
        ? [{ label: 'Delete folder + feeds', value: 'delete', cls: 'danger' }, { label: 'Delete folder, keep feeds', value: 'move', cls: 'primary' }]
        : [{ label: 'Delete', value: 'move', cls: 'danger' }],
    });
    if (!r) return;
    try {
      await api('DELETE', '/api/folders', { name: cat, mode: r.button });
      if (isOn('category', cat)) state.view = { type: 'all' };
      toast('Folder deleted');
      await reloadAll();
    } catch (err) { toast(err.message, true); }
  }
  async function deleteAlert(r) {
    const ok = await dialog({ title: `Delete alert "${r.name}"?`, message: 'Articles stay in your feeds; they just stop being flagged by this alert.', buttons: [{ label: 'Delete', value: 'ok', cls: 'danger' }] });
    if (!ok) return;
    try {
      await api('DELETE', '/api/alert-rules/' + r.id);
      $('#alertModal').classList.add('hidden');
      if (isOn('alert', r.name)) state.view = { type: 'alerts' };
      toast('Alert deleted');
      await reloadAll();
    } catch (err) { toast(err.message, true); }
  }
  function resetReaderAfterDelete() {
    state.current = null;
    state.selectedId = null;
    document.body.classList.remove('reading');
    stopSpeech();
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    $('#readerPane').replaceChildren(emptyReader);
  }
  async function deleteAllSavedPages() {
    const ok = await dialog({
      title: 'Delete all saved pages?',
      message: 'Every saved page will be permanently removed from Saved pages and Read later. Your feeds and other articles are not affected.',
      buttons: [{ label: 'Delete all', value: 'ok', cls: 'danger' }],
    });
    if (!ok) return;
    try {
      const wasReadingSaved = isSavedPage(state.current);
      const r = await api('DELETE', '/api/saved');
      if (wasReadingSaved) resetReaderAfterDelete();
      state.sel.clear();
      toast(`Deleted ${r.count} saved page(s)`);
      await reloadAll();
    } catch (err) { toast(err.message, true); }
  }

  // ---------- alert editor ----------
  let editingAlert = null, previewTimer = null;
  const ALERT_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899'];
  function alertFromForm() {
    const f = $('#alertForm');
    const split = (v) => v.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    const scope = f.scope.value;
    return {
      ...(editingAlert || {}),
      name: f.elements.name.value.trim(), color: f.color.value, enabled: f.enabled.checked,
      terms: split(f.terms.value), exclude: split(f.exclude.value), mode: f.mode.value, field: f.field.value,
      category: scope.startsWith('cat:') ? scope.slice(4) : null, feedId: scope.startsWith('feed:') ? scope.slice(5) : null,
      actions: { alert: true, email: f.email.checked, desktop: f.desktop.checked, star: f.star.checked, readLater: f.readLater.checked, tag: f.tag.value.trim().toLowerCase() || null },
    };
  }
  async function previewAlert() {
    const out = $('#alertPreview');
    const a = alertFromForm();
    if (!a.terms.length) { out.replaceChildren(h('span', { class: 'muted' }, 'Add some words to see which current articles would match.')); return; }
    try {
      const r = await api('POST', '/api/alert-rules/preview', a);
      out.replaceChildren(h('b', null, `${r.count} current article(s) match`),
        ...(r.items.length ? [h('ul', null, r.items.map((it) => h('li', null, it.title, h('span', { class: 'muted' }, ` · ${it.feedTitle || ''} · ${ago(it.published)}`))))] : []));
    } catch (err) { out.replaceChildren(h('span', { class: 'err-text' }, err.message)); }
  }
  function openAlert(rule, preset) {
    editingAlert = rule ? { ...rule } : null;
    const r = rule || { enabled: true, mode: 'any', field: 'any', terms: [], exclude: [], color: ALERT_COLORS[state.alerts.length % ALERT_COLORS.length], actions: { email: true, desktop: true }, ...(preset || {}) };
    if (!rule && !(r.terms || []).length && state.q) r.terms = [state.q];
    const f = $('#alertForm');
    $('#alertTitle').textContent = rule ? 'Edit alert' : 'New alert';
    f.elements.name.value = r.name || ''; f.color.value = r.color || '#ef4444'; f.enabled.checked = r.enabled !== false;
    f.terms.value = (r.terms || []).join('\n'); f.exclude.value = (r.exclude || []).join(', ');
    f.mode.value = r.mode || 'any'; f.field.value = r.field || 'any';
    const acts = r.actions || {};
    f.email.checked = acts.email !== false; f.desktop.checked = acts.desktop !== false;
    f.star.checked = !!acts.star; f.readLater.checked = !!acts.readLater; f.tag.value = acts.tag || '';
    $('#alertScope').replaceChildren(
      h('option', { value: '' }, 'All feeds'),
      h('optgroup', { label: 'Folder' }, categories().map((c) => h('option', { value: 'cat:' + c }, c))),
      h('optgroup', { label: 'Single feed' }, state.feeds.slice().sort((a, b) => (a.title || '').localeCompare(b.title || '')).map((x) => h('option', { value: 'feed:' + x.id }, x.title || x.url))));
    f.scope.value = r.feedId ? 'feed:' + r.feedId : r.category ? 'cat:' + r.category : '';
    $('#deleteAlertBtn').classList.toggle('hidden', !rule);
    openModal('#alertModal');
    setTimeout(() => (f.elements.name.value ? f.terms : f.elements.name).focus(), 40);
    previewAlert();
  }
  $('#alertForm').addEventListener('input', () => { clearTimeout(previewTimer); previewTimer = setTimeout(previewAlert, 400); });
  $('#alertForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = alertFromForm();
    if (!a.name) a.name = a.terms[0] || 'Alert';
    await busy(e.submitter, async () => {
      try {
        const saved = editingAlert ? await api('PUT', '/api/alert-rules/' + editingAlert.id, a) : await api('POST', '/api/alert-rules', a);
        closeModal(e.target);
        toast(editingAlert ? 'Alert updated' : 'Alert created');
        await loadFeeds();
        setView({ type: 'alert', id: saved.name });
      } catch (err) { toast(err.message, true); }
    });
  });
  $('#deleteAlertBtn').addEventListener('click', () => editingAlert && deleteAlert(editingAlert));

  // ---------- article list ----------
  // ---------- feed discovery (search bar) ----------
  let discoverSeq = 0;
  function syncDiscover(q) {
    q = String(q || '').trim();
    if (q.length < 2) {
      discoverSeq++;
      state.discover = null;
      return;
    }
    if (state.discover && state.discover.q === q) return;
    const token = ++discoverSeq;
    state.discover = { q, token, loading: true, error: null, items: [], expanded: false };
    api('GET', '/api/feeds/discover?q=' + encodeURIComponent(q))
      .then((d) => {
        if (!state.discover || state.discover.token !== token || state.q !== q) return;
        state.discover.loading = false;
        state.discover.items = Array.isArray(d.feeds) ? d.feeds : [];
        if (state.view.type !== 'dashboard') renderList();
      })
      .catch((e) => {
        if (!state.discover || state.discover.token !== token || state.q !== q) return;
        state.discover.loading = false;
        state.discover.error = e.message || 'Could not search for feeds';
        if (state.view.type !== 'dashboard') renderList();
      });
  }

  const fdHost = (u) => { try { return new URL(u).hostname.replace(/^www\./i, ''); } catch (e) { return ''; } };

  function discoverBlock() {
    const d = state.discover;
    if (!d || !d.q || state.view.type === 'dashboard') return null;
    const box = h('div', { class: 'feed-discover', role: 'region', 'aria-label': 'New RSS feeds' });
    box.append(h('div', { class: 'fd-head' },
      ico('rss'),
      h('b', null, 'New RSS feeds'),
      h('span', { class: 'muted small' }, `for “${d.q}”`),
      (!d.loading && !d.error) ? h('span', { class: 'fd-count muted small' }, `${d.items.length} found`) : null));
    if (d.loading) {
      box.append(h('div', { class: 'fd-note muted small' }, 'Searching for feeds…'));
      return box;
    }
    if (d.error) {
      box.append(h('div', { class: 'fd-note muted small' },
        h('span', null, d.error),
        h('button', { type: 'button', class: 'btn small', onclick: () => { state.discover = null; syncDiscover(state.q); renderList(); } }, ico('refresh'), 'Try again')));
      return box;
    }
    if (!d.items.length) {
      box.append(h('div', { class: 'fd-note muted small' }, 'No new feeds found. Try a site name, topic or feed URL.'));
      return box;
    }
    const shown = d.expanded ? d.items : d.items.slice(0, 4);
    for (const f of shown) {
      const fav = h('span', { class: 'fd-fav' });
      if (safeHttp(f.icon)) {
        const im = h('img', { src: f.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
        im.addEventListener('error', () => { im.remove(); fav.append(ico('rss')); });
        fav.append(im);
      } else fav.append(ico('rss'));
      const title = f.website
        ? h('a', { href: f.website, target: '_blank', rel: 'noopener noreferrer', title: 'Open website' }, f.title)
        : f.title;
      const meta = [fdHost(f.website || f.url)];
      if (f.subscribers) meta.push(` · ${f.subscribers.toLocaleString('en-GB')} followers`);
      if (f.topics && f.topics.length) meta.push(` · ${f.topics.slice(0, 2).join(', ')}`);
      const add = h('button', { type: 'button', class: 'btn small fd-add' + (f.subscribed ? '' : ' primary'), disabled: !!f.subscribed, title: f.subscribed ? 'Already in your feeds' : `Subscribe to ${f.title}` },
        ico(f.subscribed ? 'check' : 'plus'), f.subscribed ? 'Added' : 'Add');
      if (!f.subscribed) add.addEventListener('click', () => addDiscoveredFeed(f, add));
      box.append(h('div', { class: 'fd-item' + (f.subscribed ? ' added' : '') },
        fav,
        h('div', { class: 'fd-main' },
          h('div', { class: 'fd-title' }, title),
          f.description ? h('div', { class: 'fd-desc' }, f.description) : null,
          h('div', { class: 'fd-meta' }, ...meta)),
        add));
    }
    if (d.items.length > 4) {
      box.append(h('button', { type: 'button', class: 'btn small fd-more', onclick: () => { d.expanded = !d.expanded; renderList(); } },
        d.expanded ? 'Show fewer' : `Show all ${d.items.length} feeds`));
    }
    return box;
  }

  function markDiscoveredAdded(f, btn) {
    f.subscribed = true;
    if (!btn) return;
    btn.classList.remove('busy', 'primary');
    btn.disabled = true;
    btn.title = 'Already in your feeds';
    btn.replaceChildren(ico('check'), 'Added');
    const item = btn.closest('.fd-item');
    if (item) item.classList.add('added');
  }

  async function addDiscoveredFeed(f, btn) {
    btn.disabled = true; btn.classList.add('busy');
    btn.replaceChildren(ico('refresh'), 'Adding…');
    try {
      await api('POST', '/api/feeds', { url: f.url, title: f.title });
      markDiscoveredAdded(f, btn);
      toast(`Added ${f.title}`);
      await loadFeeds();
    } catch (e) {
      if (/already subscribed/i.test(e.message || '')) {
        markDiscoveredAdded(f, btn);
        toast('You already follow that feed');
      } else {
        btn.disabled = false; btn.classList.remove('busy');
        btn.replaceChildren(ico('plus'), 'Add');
        toast(e.message, true);
      }
    }
  }

  let listReq = 0;
  async function loadArticles(append) {
    if (['dashboard', 'cves', 'cve-dashboard', 'intelligence'].includes(state.view.type)) return;
    syncDiscover(state.q);
    const my = ++listReq;
    const p = new URLSearchParams({ ...viewQuery(), offset: append ? state.items.length : 0, limit: 60 });
    let d;
    try { d = await api('GET', '/api/articles?' + p); }
    catch (e) {
      if (my !== listReq) return;
      state.listError = e.message;
      if (!append) { state.items = []; state.total = 0; state.sel.clear(); state.lastSelIdx = null; }
      renderList();
      return;
    }
    if (my !== listReq) return;
    state.listError = null;
    state.items = append ? state.items.concat(d.items) : d.items;
    state.total = d.total;
    if (!append) { state.sel.clear(); state.lastSelIdx = null; }
    renderList();
  }

  function toggleSel(id, shift) {
    const idx = state.items.findIndex((x) => x.id === id);
    const on = !state.sel.has(id);
    if (shift && state.lastSelIdx != null && idx !== -1) {
      const [a, b] = [Math.min(idx, state.lastSelIdx), Math.max(idx, state.lastSelIdx)];
      for (let i = a; i <= b; i++) on ? state.sel.add(state.items[i].id) : state.sel.delete(state.items[i].id);
    } else on ? state.sel.add(id) : state.sel.delete(id);
    state.lastSelIdx = idx;
    renderList();
  }

  function renderBulk() {
    const n = state.sel.size;
    const cveView = state.view.type === 'cves' || state.view.type === 'cve-dashboard';
    $('#bulkBar').classList.toggle('hidden', !n || cveView);
    $('#listTools').classList.toggle('hidden', !!n || cveView);
    $('#cveTools').classList.toggle('hidden', state.view.type !== 'cves');
    $('#bulkCount').textContent = `${n} selected`;
    let allSaved = n > 0;
    if (allSaved) for (const id of state.sel) { const it = state.items.find((x) => x.id === id); if (!it || !isSavedPage(it)) { allSaved = false; break; } }
    const delBtn = $('#bulkDeleteBtn');
    if (delBtn) delBtn.classList.toggle('hidden', !allSaved);
    $('#articleList').classList.toggle('selecting', !!n);
    const all = $('#selectAll');
    all.checked = n > 0 && n === state.items.length;
    all.indeterminate = n > 0 && n < state.items.length;
  }

  // Every matching alert gets its own bubble in its own colour (never joined with "+").
  function alertBadges(matches) {
    if (!matches || !matches.length) return null;
    return h('span', { class: 'alert-badges' }, matches.map((name) =>
      h('span', { class: 'badge kw alert-chip', title: 'Alert: ' + name, style: `--alert-c:${alertColor(name)}` }, ico('flag'), name)));
  }

  function blankWorkspace() {
    const logo = $('#brandDefault').cloneNode(true);
    logo.removeAttribute('id'); logo.classList.remove('hidden'); logo.setAttribute('aria-hidden', 'true');
    const quick = (iconName, title, desc, fn) => h('button', { type: 'button', onclick: fn },
      h('span', { class: 'qi' }, ico(iconName)), h('span', null, h('b', null, title), h('span', null, desc)));
    return h('div', { class: 'blank-state' },
      h('div', { class: 'blank-hero' },
        h('div', { class: 'blank-logo' }, logo),
        h('h3', null, 'Your workspace is ready'),
        h('p', null, 'It starts blank on purpose — add only the sources you want to follow. Pick a way to begin, or take the short tour.')),
      h('div', { class: 'blank-actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => openAdd('rss') }, ico('plus'), 'Add a feed'),
        h('button', { type: 'button', class: 'btn', onclick: () => openAdd('catalog') }, 'Browse the catalogue'),
        h('button', { type: 'button', class: 'btn', onclick: () => openTour(0) }, ico('cap'), 'Take the tour')),
      h('div', { class: 'blank-quick' },
        quick('download', 'Bulk add URLs', 'Paste a list, or upload TXT, CSV or OPML — and file them into a folder.', () => openAdd('bulk')),
        quick('search', 'Follow a news search', 'Track a topic across Google News or Bing News.', () => openAdd('search')),
        quick('books', 'Built-in security sources', 'Add 25+ curated cyber security feeds in one click.', addDefaultSources)),
      h('div', { class: 'blank-links' },
        h('button', { type: 'button', class: 'link-btn', onclick: () => openAdd('opml') }, 'Import OPML'),
        h('button', { type: 'button', class: 'link-btn', onclick: () => openAdd('builder') }, 'Build a web feed'),
        h('button', { type: 'button', class: 'link-btn', onclick: () => openAdd('monitor') }, 'Monitor a page'),
        h('button', { type: 'button', class: 'link-btn', onclick: () => openAdd('save') }, 'Save a page')));
  }

  function renderList() {
    $('#viewTitle').textContent = viewTitle();
    $('#viewCount').textContent = state.total ? `${state.total}` : '';
    $$('#filterSeg button').forEach((b) => b.classList.toggle('on', b.dataset.filter === state.filter));
    $$('#sortSeg button').forEach((b) => b.classList.toggle('on', b.dataset.sort === state.sort));
    renderBulk();
    const list = $('#articleList');
    const disc = discoverBlock();
    if (!state.items.length) {
      if (state.listError) {
        const offlineErr = navigator.onLine === false || netDown || /offline|reach|not saved/i.test(state.listError);
        list.replaceChildren(h('div', { class: 'list-empty offline-empty' },
          h('div', { class: 'offline-empty-ico' }, ico('wifi-off')),
          h('p', null, offlineErr ? state.listError : 'Could not load articles: ' + state.listError),
          h('button', { type: 'button', class: 'btn', onclick: () => loadArticles() }, ico('refresh'), 'Try again')));
        return;
      }
      if (!state.q && !hasSubscriptions() && state.view.type === 'all') {
        list.replaceChildren(blankWorkspace());
        return;
      }
      const msg = state.q ? 'No articles match your search.'
        : state.view.type === 'later' ? 'Nothing saved for later. Press l on an article, or use Add → Save page.'
        : state.view.type === 'hidden' ? 'Nothing has been filtered out.'
        : state.filter === 'unread' && !['starred', 'later'].includes(state.view.type) ? 'All caught up. No unread articles here.' : 'No articles yet.';
      list.replaceChildren(...(disc ? [disc] : []), h('div', { class: 'list-empty' }, msg));
      return;
    }
    const rows = state.items.map((a) => {
      const img = safeHttp(a.image) ? h('img', { class: 'thumb', src: a.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null;
      if (img) img.addEventListener('error', () => img.remove());
      const checked = state.sel.has(a.id);
      const title = h('div', { class: 'art-title' }, ...(a.video ? [ico('play'), ' '] : []), a.title);
      spotlight(title);
      return h('div', { class: 'art' + (a.read ? '' : ' unread') + (a.id === state.selectedId ? ' on' : '') + (checked ? ' checked' : ''), dataset: { id: a.id }, onclick: (e) => {
          if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); toggleSel(a.id, e.shiftKey); } else openArticle(a.id);
        } },
        h('span', { class: 'sel-wrap' }, h('input', { type: 'checkbox', class: 'sel', checked, title: 'Select (x). Shift-click selects a range', onclick: (e) => { e.stopPropagation(); e.preventDefault(); toggleSel(a.id, e.shiftKey); } })),
        h('div', { class: 'art-main' },
          h('div', { class: 'art-meta' },
            h('span', { class: 'src' }, a.feedTitle || ''), '·', h('time', { datetime: a.published, title: new Date(a.published).toLocaleString() }, ago(a.published)),
            a.starred ? h('span', { class: 'star-on' }, ico('star', 'fill')) : null,
            a.readLater ? h('span', { title: 'Read later' }, ico('bookmark')) : null,
            a.hasNote ? h('span', { title: 'Has notes' }, ico('note')) : null,
            a.severity ? h('span', { class: 'badge sev-' + a.severity }, a.severity) : null,
            alertBadges(a.matches),
            a.tags && a.tags.length ? h('span', { class: 'art-tags' }, a.tags.slice(0, 3).map((t) => h('span', { class: 'chip' }, '#' + t))) : null),
          title,
          h('div', { class: 'art-sum' }, a.summary)),
        img);
    });
    if (state.items.length < state.total) rows.push(h('button', { class: 'btn load-more', onclick: () => loadArticles(true) }, `Load more (${state.total - state.items.length})`));
    const top = list.scrollTop;
    list.replaceChildren(...(disc ? [disc] : []), ...rows);
    list.scrollTop = top;
  }

  function updateRow(a) {
    const i = state.items.findIndex((x) => x.id === a.id);
    if (i !== -1) state.items[i] = { ...state.items[i], ...a };
    renderList();
  }

  async function bulk(action) {
    const ids = [...state.sel];
    if (!ids.length) return;
    if (action === 'clear') { state.sel.clear(); return renderList(); }
    if (action === 'report') return openReport(ids);
    let value;
    if (action === 'tag') {
      value = prompt('Tag to add to the selected articles:', '');
      if (!value || !value.trim()) return;
    }
    if (action === 'delete') {
      const ok = await dialog({
        title: `Delete ${ids.length} saved page(s)?`,
        message: 'The selected saved pages will be permanently removed from Saved pages and Read later.',
        buttons: [{ label: 'Delete', value: 'ok', cls: 'danger' }],
      });
      if (!ok) return;
    }
    try {
      const r = await api('POST', '/api/articles/bulk', { ids, action, value });
      if (action === 'delete') {
        if (ids.includes(state.selectedId)) resetReaderAfterDelete();
        toast(`Deleted ${r.count} saved page(s)`);
      } else toast(`${r.count} article(s) updated`);
      state.sel.clear();
      await reloadAll();
    } catch (e) { toast(e.message, true); }
  }

  // ---------- reader ----------
  // Close the article (card-view panel / mobile reader). The article stays selected in the list.
  function closeReader() {
    if (state.view.type === 'dashboard') return;
    if (state.view.type === 'intelligence' && state.intel.articleId) {
      state.intel.articleId = null;
      state.selectedId = null;
      state.current = null;
      document.body.classList.remove('reading');
      stopSpeech();
      $$('.ai-menu .popover').forEach((p) => p.classList.add('hidden'));
      try { history.replaceState(null, '', '#intelligence'); } catch (e) {}
      renderIntelligence();
      const pane = $('#readerPane');
      if (pane) pane.scrollTop = state.intel.scroll || 0;
      return;
    }
    document.body.classList.remove('reading');
    stopSpeech();
    $$('.ai-menu .popover').forEach((p) => p.classList.add('hidden'));
  }
  $('#cardsBackdrop').addEventListener('click', closeReader);
  async function openArticle(id) {
    stopSpeech();
    state.selectedId = id;
    state.panel = null;
    $$('.art').forEach((el) => el.classList.toggle('on', el.dataset.id === id));
    document.body.classList.add('reading');
    let a;
    try { a = await api('GET', '/api/articles/' + id); } catch (e) { return toast(e.message, true); }
    if (state.selectedId !== id) return;
    state.current = a;
    state.showFull = true;
    try { history.replaceState(null, '', '#article/' + encodeURIComponent(id)); } catch (e) {}
    renderReader(a);
    $('#readerPane').scrollTop = 0;
    if (!a.read) {
      a.read = true;
      // Update the list and counts straight away so reading works offline. The server
      // is told in the background, or queued and sent when the connection returns.
      updateRow(a);
      adjustCounts(a.feedId, -1, a.matches);
      if (navigator.onLine === false || netDown) queueRead(id);
      else api('PATCH', '/api/articles/' + id, { read: true }).catch(() => queueRead(id));
    }
    const f = feedById(a.feedId);
    if (f && f.autoFull && !a.fullContent && a.link) loadFull(true);
  }

  function adjustCounts(feedId, delta, matches) {
    const f = feedById(feedId);
    if (f) f.unread = Math.max(0, f.unread + delta);
    state.totals.all = Math.max(0, state.totals.all + delta);
    if (matches && matches.length) state.totals.alerts = Math.max(0, state.totals.alerts + delta);
    renderSidebar();
  }

  // Renders: by “model” · Provider
  function modelTag(x, prefix = 'by') {
    if (!x) return null;
    if (!x.model) return h('span', { class: 'model-tag' }, '(model not recorded)');
    return h('span', { class: 'model-tag', title: 'Model that produced this output' }, prefix + ' ', h('q', null, x.model), x.providerLabel ? ' · ' + x.providerLabel : '');
  }
  const modelText = (x) => (x && x.model ? `“${x.model}”${x.providerLabel ? ` (${x.providerLabel})` : ''}` : 'model not recorded');
  function currentModelText() {
    const s = state.settings && state.settings.ai;
    if (!s) return 'AI';
    const prof = (s.profiles || {})[s.provider] || {};
    const prov = (state.aiProviders || []).find((p) => p.id === s.provider);
    if (s.preferNano === true || s.provider === 'nano') return '"Gemini Nano" (on-device)';
    const model = prof.model || (prov && prov.id === 'anthropic' ? 'claude-opus-5-5' : '');
    return model ? `“${model}”${prov ? ` (${prov.label})` : ''}` : (prov ? prov.label : 'AI');
  }

  function aiCard(ai, a) {
    if (!ai) return null;
    const list = (title, arr, cls) => arr && arr.length ? h('div', null, h('b', null, title), h('ul', { class: cls }, arr.map((x) => h('li', null, x)))) : null;
    const m = ai.mentions || {};
    const mentionChips = ['companies', 'products', 'people', 'places'].flatMap((k) => (m[k] || []).map((n) =>
      h('button', { type: 'button', class: 'chip suggest', title: `${k}: search for "${n}"`, onclick: () => { $('#searchInput').value = n; state.q = n; setView({ type: 'all' }); } }, n)));
    const suggested = (ai.tags || []).filter((t) => !(a.tags || []).includes(t));
    return h('div', { class: 'ai-card' },
      h('h4', null, ico('sparkle'), 'AI analysis', ai.severity ? h('span', { class: 'badge sev-' + ai.severity }, ai.severity) : null,
        ai.category ? h('span', { class: 'muted small' }, ai.category) : null,
        h('span', { class: 'muted small', style: 'margin-left:auto' }, modelTag(ai), ' · ', ago(ai.analyzedAt) + ' ago')),
      h('p', { class: 'sum' }, ai.summary),
      ai.relevance ? h('p', { class: 'muted small' }, ai.relevance) : null,
      h('div', { class: 'ai-grid' },
        list('Threat actors', ai.threat_actors), list('CVEs', ai.cves), list('Affected', ai.affected),
        list('Recommended actions', ai.recommendations), list('Indicators (IOCs)', ai.iocs, 'iocs')),
      mentionChips.length ? h('div', { style: 'margin-top:10px' }, h('b', { class: 'muted small' }, 'MENTIONS '), h('div', { class: 'mentions' }, mentionChips)) : null,
      suggested.length ? h('div', { style: 'margin-top:10px' }, h('b', { class: 'muted small' }, 'SUGGESTED TAGS '),
        h('div', { class: 'mentions' }, suggested.map((t) => h('button', { type: 'button', class: 'chip suggest', title: 'Add tag', onclick: () => setTags([...(a.tags || []), t]) }, '+ #' + t)))) : null);
  }

  const ASK_PRESETS = [
    'Summarise in 3 bullet points',
    'Explain this to a non-technical executive',
    'What should our SOC do about this today?',
    'List all CVEs, IOCs and affected products as a table',
    'Is this relevant to the financial services sector? Why?',
  ];
  const LANGS = ['English', 'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Dutch', 'Polish', 'Romanian', 'Ukrainian', 'Russian', 'Turkish', 'Arabic', 'Hebrew', 'Hindi', 'Chinese (Simplified)', 'Japanese', 'Korean'];

  function askPanel(a) {
    const input = h('input', { type: 'text', placeholder: 'Ask anything about this article.' });
    const out = h('div');
    const go = async (q, btn, forceNano, token) => {
      q = (q || input.value).trim();
      if (!q) return;
      const activeToken = token || makeCancelToken();
      const cancelUi = token ? { remove() {} } : attachCancelButton(btn, () => activeToken.cancel());
      out.replaceChildren(aiLoading(`Asking ${forceNano ? onDeviceModelText : currentModelText()}.`));
      btn.disabled = true;
      try {
        const r = await (forceNano ? apiNano : api)('POST', `/api/articles/${a.id}/ask`, { question: q }, { signal: activeToken.signal });
        a.qa = r.qa; input.value = ''; renderQa(); return true;
      } catch (e) {
        if (isCancelledError(e)) { renderQa(); return false; }
        out.replaceChildren(h('p', { class: 'err-text' }, e.message)); return false;
      } finally { btn.disabled = false; cancelUi.remove(); }
    };
    const btn = h('button', { class: 'btn primary', type: 'button' }, ico('sparkle'), 'Ask');
    const askNanoBtn = nanoGenerateButton({ id: 'askNanoBtn', title: 'Ask this question with Gemini Nano', run: (b, token) => go(null, askNanoBtn, true, token) });
    btn.addEventListener('click', () => go(null, btn));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(null, btn); });
    const renderQa = () => out.replaceChildren(...(a.qa || []).map((x) => h('div', { class: 'qa-item' }, h('div', { class: 'q' }, 'Q: ' + x.q), mdEl(x.a), h('div', null, modelTag(x, 'Answered by')))));
    renderQa();
    setTimeout(() => input.focus(), 30);
    return h('div', { class: 'panel' },
      h('h4', null, ico('message'), 'Ask AI', h('button', { class: 'icon-btn small-ico x', title: 'Close panel', onclick: () => { state.panel = null; renderReader(a); } }, ico('close'))),
      h('div', { class: 'ask-row' }, input, btn, askNanoBtn),
      h('div', { class: 'presets' }, ASK_PRESETS.map((p) => h('button', { type: 'button', class: 'chip suggest', onclick: (e) => go(p, btn) }, p))),
      out);
  }

  function translatePanel(a) {
    const sel = h('select', null, LANGS.map((l) => h('option', { value: l }, l)));
    try { sel.value = localStorage.getItem('sf-lang') || 'English'; } catch (e) {}
    const trHead = (t) => h('p', { class: 'muted small' }, `Translated to ${t.lang} `, modelTag(t));
    const out = h('div', null, a.translation ? [trHead(a.translation), mdEl(a.translation.markdown)] : null);
    const restoreTranslation = () => out.replaceChildren(...(a.translation ? [trHead(a.translation), mdEl(a.translation.markdown)] : []));
    const runTranslate = async (forceNano, token, anchorBtn) => {
      try { localStorage.setItem('sf-lang', sel.value); } catch (e) {}
      const activeToken = token || makeCancelToken();
      const cancelUi = token ? { remove() {} } : attachCancelButton(anchorBtn, () => activeToken.cancel());
      out.replaceChildren(aiLoading(`Translating to ${sel.value} with ${forceNano ? onDeviceModelText : currentModelText()}.`));
      anchorBtn.disabled = true;
      try {
        a.translation = await (forceNano ? apiNano : api)('POST', `/api/articles/${a.id}/translate`, { lang: sel.value }, { signal: activeToken.signal });
        out.replaceChildren(trHead(a.translation), mdEl(a.translation.markdown));
        return true;
      } catch (e) {
        if (isCancelledError(e)) { restoreTranslation(); return false; }
        out.replaceChildren(h('p', { class: 'err-text' }, e.message)); return false;
      } finally { anchorBtn.disabled = false; cancelUi.remove(); }
    };
    const btn = h('button', { class: 'btn primary', type: 'button' }, ico('sparkle'), 'Translate');
    const trNanoBtn = nanoGenerateButton({ id: 'translateNanoBtn', title: 'Translate this article with Gemini Nano', run: (b, token) => runTranslate(true, token, trNanoBtn) });
    btn.addEventListener('click', () => runTranslate(false, null, btn));
    return h('div', { class: 'panel' },
      h('h4', null, ico('globe'), 'Translate', h('button', { class: 'icon-btn small-ico x', title: 'Close panel', onclick: () => { state.panel = null; renderReader(a); } }, ico('close'))),
      h('div', { class: 'ask-row' }, sel, btn, trNanoBtn), out);
  }

  function ttsPanel() {
    const voices = speechSynthesis.getVoices();
    const vSel = h('select', { title: 'Voice' }, h('option', { value: '' }, 'Default voice'), voices.map((v) => h('option', { value: v.name }, `${v.name} (${v.lang})`)));
    vSel.value = tts.voice || '';
    vSel.addEventListener('change', () => { tts.voice = vSel.value; restartSpeech(); });
    const rSel = h('select', { title: 'Speed' }, [0.8, 1, 1.2, 1.4, 1.7, 2].map((r) => h('option', { value: r }, r + '×')));
    rSel.value = String(tts.rate);
    rSel.addEventListener('change', () => { tts.rate = Number(rSel.value); restartSpeech(); });
    return h('div', { class: 'panel' },
      h('h4', null, ico('volume'), 'Listen', h('button', { class: 'icon-btn small-ico x', title: 'Stop and close', onclick: () => stopSpeech(true) }, ico('close'))),
      h('div', { class: 'tts-bar' },
        h('button', { class: 'btn', type: 'button', onclick: () => { if (speechSynthesis.paused) speechSynthesis.resume(); else if (speechSynthesis.speaking) speechSynthesis.pause(); else startSpeech(); renderReader(state.current); } },
          speechSynthesis.speaking && !speechSynthesis.paused ? ico('pause') : ico('play'), speechSynthesis.speaking && !speechSynthesis.paused ? 'Pause' : 'Play'),
        h('button', { class: 'btn', type: 'button', onclick: () => { speechSynthesis.cancel(); tts.active = true; renderReader(state.current); } }, ico('stop'), 'Stop'),
        rSel, vSel));
  }

  // Keep the article AI menu inside the viewport, including when the button wraps on mobile.
  function toggleAiMenu(btn, menu) {
    if (!menu.classList.contains('hidden')) { menu.classList.add('hidden'); return; }
    menu.classList.remove('hidden');
    const margin = 8;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const width = Math.min(280, vw - margin * 2);
    const r = btn.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.right = 'auto';
    menu.style.width = width + 'px';
    menu.style.maxHeight = Math.max(140, vh - margin * 2) + 'px';
    menu.style.overflowY = 'auto';
    const h = menu.offsetHeight;
    const left = Math.max(margin, Math.min(r.right - width, vw - margin - width));
    let top = r.bottom + 6;
    if (top + h > vh - margin) top = Math.max(margin, r.top - h - 6);
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
  }

  function renderReader(a) {
    if (!a || state.view.type === 'dashboard') return;
    const link = safeHttp(a.link);
    const f = feedById(a.feedId);
    const full = state.showFull && a.fullContent;
    const content = h('div', { class: 'content' });
    content.innerHTML = (full ? a.fullContent : a.content) || ''; // sanitised server-side (sanitize-html)
    if (!content.innerHTML) content.append(h('p', null, a.summary || ''));
    const hero = !a.video && safeHttp(a.image) && !/<img/i.test((full ? a.fullContent : a.content) || '') ? h('img', { class: 'hero', src: a.image, alt: '', referrerpolicy: 'no-referrer' }) : null;
    if (hero) hero.addEventListener('error', () => hero.remove());
    const video = a.video && /^[\w-]{11}$/.test(a.video)
      ? h('div', { class: 'video-embed' }, h('iframe', { src: `https://www.youtube-nocookie.com/embed/${a.video}`, title: 'Video', allow: 'encrypted-media; picture-in-picture', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' }))
      : null;
    const title = h('h1', null, link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, a.title) : a.title);

    // AI dropdown
    const aiMenu = h('div', { class: 'popover hidden' },
      h('button', { class: 'opt', onclick: () => { aiMenu.classList.add('hidden'); analyze(); } }, ico('sparkle'), 'Analyse'),
      h('button', { class: 'opt', onclick: () => { aiMenu.classList.add('hidden'); state.panel = 'ask'; renderReader(a); } }, ico('message'), 'Ask a question…'),
      h('button', { class: 'opt', onclick: () => { aiMenu.classList.add('hidden'); state.panel = 'translate'; renderReader(a); } }, ico('globe'), 'Translate…'));
    const aiBtn = h('button', { class: 'btn primary', id: 'analyzeBtn', onclick: (e) => { e.stopPropagation(); toggleAiMenu(aiBtn, aiMenu); } }, ico('sparkle'), 'AI', ico('chevron-down'));

    // tags
    const tagInput = h('input', { type: 'text', placeholder: '+ tag', list: 'tagList', onkeydown: (e) => {
      if (e.key === 'Enter' && e.target.value.trim()) { setTags([...(a.tags || []), e.target.value.trim().toLowerCase()]); }
    } });
    const tagsRow = h('div', { class: 'reader-tags' },
      (a.tags || []).map((t) => h('span', { class: 'chip tagchip' }, '#' + t, h('button', { title: 'Remove tag', onclick: () => setTags(a.tags.filter((x) => x !== t)) }, '×'))),
      tagInput);

    // notes
    const noteBox = h('textarea', { placeholder: 'Your notes on this article (saved automatically, searchable, included in AI reports)…' });
    noteBox.value = a.note || '';
    const noteStatus = h('span', { class: 'muted' }, a.note ? 'Saved' : '');
    let noteTimer;
    noteBox.addEventListener('input', () => {
      noteStatus.textContent = 'Editing…';
      clearTimeout(noteTimer);
      noteTimer = setTimeout(async () => {
        try { const r = await api('PATCH', '/api/articles/' + a.id, { note: noteBox.value }); a.note = noteBox.value; noteStatus.textContent = 'Saved'; updateRow(r); }
        catch (e) { noteStatus.textContent = 'Not saved: ' + e.message; }
      }, 700);
    });

    const panels = [];
    if (state.panel === 'ask') panels.push(askPanel(a));
    if (state.panel === 'translate') panels.push(translatePanel(a));
    if (tts.active) panels.push(ttsPanel());

    const article = h('article', { class: 'reader' },
      h('div', { class: 'reader-meta' },
        h('span', null, a.feedTitle || ''), '·', h('time', null, new Date(a.published).toLocaleString()),
        a.author ? h('span', null, '· ' + a.author) : null,
        alertBadges(a.matches),
        a.hidden ? h('span', { class: 'badge kw' }, a.duplicate ? 'Duplicate (hidden)' : 'Filtered out') : null),
      title,
      h('div', { class: 'reader-actions' },
        h('button', { class: 'btn back', title: 'Close (Esc)', onclick: closeReader }, ...(root.classList.contains('cards-view') ? [ico('close'), 'Close'] : [ico('arrow-left'), 'Back'])),
        link ? h('a', { class: 'btn', href: link, target: '_blank', rel: 'noopener noreferrer', title: 'Open original (v)' }, ico('external'), 'Open') : null,
        h('button', { class: 'btn' + (a.starred ? ' on' : ''), onclick: toggleStar, title: 'Star (s)' }, ico('star', a.starred ? 'fill' : ''), a.starred ? 'Starred' : 'Star'),
        h('button', { class: 'btn' + (a.readLater ? ' on' : ''), onclick: toggleLater, title: 'Read later (l)' }, ico('bookmark', a.readLater ? 'fill' : ''), a.readLater ? 'Saved' : 'Later'),
        h('button', { class: 'btn', onclick: toggleRead, title: 'Mark read/unread (m)' }, ico(a.read ? 'circle' : 'dot'), a.read ? 'Unread' : 'Read'),
        link && !a.video ? h('button', { class: 'btn' + (full ? ' on' : ''), id: 'fullBtn', onclick: () => loadFull(), title: 'Load the full article from the website (f)' }, ico('download'), full ? 'Full article' : 'Load full') : null,
        h('button', { class: 'btn' + (tts.active ? ' on' : ''), onclick: () => { if (tts.active) stopSpeech(true); else { tts.active = true; startSpeech(); renderReader(a); } }, title: 'Listen (text-to-speech)', 'aria-label': 'Listen (text-to-speech)' }, ico('volume')),
        h('button', { class: 'btn', onclick: () => setFont(-1), title: 'Smaller text' }, 'A−'),
        h('button', { class: 'btn', onclick: () => setFont(1), title: 'Larger text' }, 'A+'),
        a.hidden ? h('button', { class: 'btn', onclick: async () => { await api('PATCH', '/api/articles/' + a.id, { hidden: false }); a.hidden = false; reloadAll(); renderReader(a); } }, 'Unhide') : null,
        isSavedPage(a) ? h('button', { class: 'btn danger', id: 'deleteSavedBtn', onclick: deleteCurrent, title: 'Delete this saved page' }, ico('trash'), 'Delete') : null,
        nanoGenerateButton({ id: 'analyzeNanoBtn', title: 'Analyse this article with Gemini Nano', run: (btn, token) => runAnalyze(true, token) }),
        h('span', { class: 'ai-menu' }, aiBtn, aiMenu)),
      tagsRow,
      h('div', { id: 'aiSlot' }, aiCard(a.ai, a)),
      ...panels,
      a.fullContent ? h('div', { class: 'content-switch' }, full ? 'Showing the full article' : 'Showing the feed version', '·',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); state.showFull = !state.showFull; renderReader(a); } }, full ? 'Show feed version' : 'Show full article')) : null,
      video, hero, content,
      h('div', { class: 'panel notes', style: 'margin-top:28px' }, h('h4', null, ico('note'), 'Notes', noteStatus), noteBox));
    spotlight(title);
    spotlight(content);
    $('#readerPane').replaceChildren(article);
  }

  async function setTags(tags) {
    const a = state.current; if (!a) return;
    try {
      const r = await api('PATCH', '/api/articles/' + a.id, { tags });
      a.tags = r.tags; updateRow(r); renderReader(a); loadFeeds();
    } catch (e) { toast(e.message, true); }
  }

  async function patchCurrent(fields) {
    const a = state.current; if (!a) return null;
    Object.assign(a, fields);
    const r = await api('PATCH', '/api/articles/' + a.id, fields);
    updateRow(r); renderReader(a);
    return r;
  }
  async function toggleStar() { const a = state.current; if (!a) return; await patchCurrent({ starred: !a.starred }); state.totals.starred += a.starred ? 1 : -1; renderSidebar(); }
  async function toggleLater() { const a = state.current; if (!a) return; await patchCurrent({ readLater: !a.readLater }); state.totals.later += a.readLater ? 1 : -1; renderSidebar(); toast(a.readLater ? 'Saved to Read later' : 'Removed from Read later'); }
  async function toggleRead() { const a = state.current; if (!a) return; await patchCurrent({ read: !a.read }); adjustCounts(a.feedId, a.read ? -1 : 1, a.matches); }
  async function deleteCurrent() {
    const a = state.current; if (!isSavedPage(a)) return;
    const ok = await dialog({
      title: 'Delete saved page?',
      message: `"${a.title}" will be permanently removed from Saved pages and Read later.`,
      buttons: [{ label: 'Delete', value: 'ok', cls: 'danger' }],
    });
    if (!ok) return;
    try {
      await api('DELETE', '/api/articles/' + a.id);
      resetReaderAfterDelete();
      toast('Saved page deleted');
      await reloadAll();
    } catch (e) { toast(e.message, true); }
  }

  async function loadFull(quiet) {
    const a = state.current; if (!a) return;
    if (a.fullContent) { state.showFull = !state.showFull; return renderReader(a); }
    await busy($('#fullBtn'), async () => {
      try {
        const r = await api('POST', `/api/articles/${a.id}/full`);
        a.fullContent = r.fullContent; state.showFull = true;
        if (state.current && state.current.id === a.id) renderReader(a);
      } catch (e) { if (!quiet) toast('Could not load full article: ' + e.message, true); }
    });
  }

  async function runAnalyze(forceNano, token) {
    const a = state.current; if (!a) return;
    const activeToken = token || makeCancelToken();
    const cancelUi = token ? { remove() {} } : attachCancelButton($('#analyzeBtn'), () => activeToken.cancel());
    $('#aiSlot').replaceChildren(aiLoading(`Analysing with ${forceNano ? onDeviceModelText : currentModelText()}.`, 'ai-card'));
    try {
      a.ai = await (forceNano ? apiNano : api)('POST', `/api/articles/${a.id}/analyze`, undefined, { signal: activeToken.signal });
      if (state.current && state.current.id === a.id) renderReader(a);
      updateRow({ id: a.id, severity: a.ai.severity });
      return true;
    } catch (e) {
      if (isCancelledError(e)) { if (state.current && state.current.id === a.id) renderReader(a); return false; }
      $('#aiSlot').replaceChildren();
      toast(e.message, true);
      return false;
    } finally { cancelUi.remove(); }
  }
  async function analyze() {
    const a = state.current; if (!a) return;
    await busy($('#analyzeBtn'), () => runAnalyze(false), true);
  }

  // ---------- text to speech ----------
  const tts = { active: false, rate: 1, voice: '' };
  try { Object.assign(tts, JSON.parse(localStorage.getItem('sf-tts') || '{}'), { active: false }); } catch (e) {}
  function startSpeech() {
    const a = state.current; if (!a || !('speechSynthesis' in window)) return toast('Text-to-speech is not supported in this browser', true);
    speechSynthesis.cancel();
    try { localStorage.setItem('sf-tts', JSON.stringify({ rate: tts.rate, voice: tts.voice })); } catch (e) {}
    const text = a.title + '. ' + htmlToText((state.showFull && a.fullContent) || a.content || a.summary);
    const chunks = [];
    let cur = '';
    for (const s of text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*\s*/g) || []) {
      if ((cur + s).length > 220 && cur) { chunks.push(cur); cur = ''; }
      cur += s;
    }
    if (cur) chunks.push(cur);
    const voice = speechSynthesis.getVoices().find((v) => v.name === tts.voice);
    chunks.forEach((c, i) => {
      const u = new SpeechSynthesisUtterance(c);
      u.rate = tts.rate;
      if (voice) u.voice = voice;
      if (i === chunks.length - 1) u.onend = () => { if (state.current === a) renderReader(a); };
      speechSynthesis.speak(u);
    });
  }
  function restartSpeech() { if (speechSynthesis.speaking) startSpeech(); }
  function stopSpeech(rerender) {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    tts.active = false;
    if (rerender && state.current) renderReader(state.current);
  }
  if ('speechSynthesis' in window) speechSynthesis.addEventListener('voiceschanged', () => { if (tts.active && state.current) renderReader(state.current); });

  // ---------- CVE tracker & dashboard ----------
  let cveReq = 0, cvePollTimer = 0, cvePollTries = 0, cveAiPreset = null, lastCveAi = '';
  const CVE_FILTER_DEFAULTS = { severity: '', sort: 'newest', kev: false, ransomware: false, vendor: '', cwe: '', days: '' };
  const cveSevClass = (s) => (['Critical', 'High', 'Medium', 'Low'].includes(s) ? 'sev-' + s : 'sev-Unknown');
  const cveNum = (n) => (n == null || !Number.isFinite(Number(n)) ? '' : Number(n).toFixed(1));
  const cveDate = (iso) => {
    if (!iso) return '';
    const d = new Date(String(iso).length === 10 ? iso + 'T12:00:00' : iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
  };
  function cveBadges(c) {
    const out = [h('span', { class: 'badge ' + cveSevClass(c.severity) }, c.severity && c.severity !== 'Unknown' ? c.severity : 'Unrated')];
    if (c.score != null) out.push(h('span', { class: 'badge cve-score', title: 'CVSS base score' }, 'CVSS ' + cveNum(c.score)));
    if (c.kev) out.push(h('span', { class: 'badge cve-kev', title: c.kevAdded ? `CISA KEV: added ${c.kevAdded}${c.kevDue ? `, remediation due ${c.kevDue}` : ''}` : 'In CISA Known Exploited Vulnerabilities' }, 'KEV'));
    if (c.ransomware) out.push(h('span', { class: 'badge cve-ransom', title: 'Known to be used in ransomware campaigns (CISA KEV)' }, 'Ransomware'));
    return h('span', { class: 'cve-badges' }, ...out);
  }
  function cveEmptyReader() {
    return h('div', { class: 'empty-reader cve-empty' },
      h('div', { class: 'big' }, ico('bug')),
      h('p', null, 'Select a CVE to see details.'),
      h('p', { class: 'muted small' }, 'Recent CVEs from NVD are combined with CISA\'s Known Exploited Vulnerabilities (KEV) catalogue. Use the buttons above the list to filter by severity, KEV status or ransomware use, or open the CVE dashboard for trends.'));
  }
  const cveHasFilters = () => { const f = state.cves.filters; return !!(state.q || f.severity || f.kev || f.ransomware || f.vendor || f.cwe || f.days); };
  function syncCveControls() {
    const sev = $('#cveSev'); if (!sev) return;
    const f = state.cves.filters;
    sev.value = f.severity || '';
    $('#cveSort').value = f.sort || 'newest';
    $('#cveKev').checked = !!f.kev;
    $('#cveRansom').checked = !!f.ransomware;
  }
  function renderCveActive() {
    const box = $('#cveActive'); if (!box) return;
    const f = state.cves.filters, chips = [];
    const add = (label, clear) => chips.push(h('span', { class: 'cve-chip' }, label,
      h('button', { type: 'button', title: 'Remove filter', 'aria-label': 'Remove filter ' + label, onclick: () => { clear(); syncCveControls(); loadCves(); } }, '\u00d7')));
    if (state.q) add('Search: ' + state.q, () => { state.q = ''; $('#searchInput').value = ''; });
    if (f.vendor) add('Vendor: ' + f.vendor, () => { f.vendor = ''; });
    if (f.cwe) add('Weakness: ' + f.cwe, () => { f.cwe = ''; });
    if (f.days) add('Last ' + f.days + ' days', () => { f.days = ''; });
    box.replaceChildren(...chips);
  }
  function cveQueryParams(offset) {
    const f = state.cves.filters;
    const p = { sort: f.sort || 'newest', offset: String(offset || 0), limit: '100' };
    if (state.q) p.q = state.q;
    if (f.severity) p.severity = f.severity;
    if (f.kev) p.kev = '1';
    if (f.ransomware) p.ransomware = '1';
    if (f.vendor) p.vendor = f.vendor;
    if (f.cwe) p.cwe = f.cwe;
    if (f.days) p.days = String(f.days);
    return p;
  }
  const cveWhen = (iso) => { const a = ago(iso); return a === 'now' ? 'just now' : `${a} ago`; };
  function cveUpdatedText() {
    const c = state.cves;
    const errs = Object.entries(c.sources || {}).filter(([, s]) => s && s.error).map(([k]) => (k === 'nvd' ? 'NVD' : 'CISA KEV'));
    let t = c.updatedAt ? `CVE data updated ${cveWhen(c.updatedAt)}` : 'CVE data has not been fetched yet';
    if (errs.length) t += ` \u00b7 ${errs.join(' & ')} unavailable`;
    return t;
  }
  function cveSetView(next) { setView(next); }

  async function loadCves(append) {
    const c = state.cves;
    if (!c.enabled) return;
    const my = ++cveReq;
    const offset = append ? c.items.length : 0;
    c.loading = true;
    if (!append) {
      if (state.view.type === 'cves') renderCveList();
      else return;
    } else if (state.view.type === 'cves') {
      const btn = $('.load-more'); if (btn) { btn.disabled = true; btn.textContent = 'Loading\u2026'; }
    }
    let d;
    try {
      d = await api('GET', '/api/cves?' + new URLSearchParams(cveQueryParams(offset)));
    } catch (e) {
      if (my !== cveReq) return;
      c.loading = false; c.error = e.message;
      if (state.view.type === 'cves') renderCveList();
      return;
    }
    if (my !== cveReq || state.view.type !== 'cves') return;
    c.loading = false; c.error = null; c.loaded = true;
    c.items = append ? c.items.concat(d.items || []) : (d.items || []);
    c.total = d.total || 0;
    c.refreshing = !!d.refreshing;
    c.updatedAt = d.updatedAt || null;
    c.sources = d.sources || {};
    if (d.totals) { c.totalCount = d.totals.all || 0; c.kevCount = d.totals.kev || 0; }
    if (d.enabled === false) {
      c.enabled = false; renderSidebar(); return setView({ type: 'all' });
    }
    if (c.refreshing) {
      if (cvePollTries++ < 30) {
        clearTimeout(cvePollTimer);
        cvePollTimer = setTimeout(() => { if (state.view.type === 'cves') loadCves(); }, 2500);
      }
    } else cvePollTries = 0;
    renderCveList();
  }

  function cveRow(c) {
    const sub = [];
    const who = [c.vendor, c.product].filter(Boolean).join(' ');
    if (who) sub.push(who);
    if (c.kev && c.kevAdded) sub.push('KEV added ' + cveDate(c.kevAdded));
    if (c.cwes && c.cwes.length) sub.push(c.cwes.slice(0, 3).join(' '));
    if (c.published) sub.push(cveDate(c.published));
    return h('div', {
      class: 'cve-row' + (state.cves.current && state.cves.current.id === c.id ? ' on' : ''), dataset: { cve: c.id }, role: 'button', tabindex: '0',
      onclick: () => openCve(c.id),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCve(c.id); } },
    },
      h('div', { class: 'cve-meta' }, h('span', { class: 'cve-id' }, c.id), cveBadges(c)),
      h('div', { class: 'cve-desc' }, c.description),
      sub.length ? h('div', { class: 'cve-sub muted small' }, sub.flatMap((x, i) => [i ? h('span', { class: 'sep' }, '\u00b7') : null, h('span', null, x)])) : null);
  }

  function renderCveList() {
    const c = state.cves;
    $('#viewTitle').textContent = 'CVE tracker';
    $('#viewCount').textContent = c.loaded && c.total ? String(c.total) : '';
    renderBulk();
    renderCveActive();
    const list = $('#articleList');
    if (c.error) {
      list.replaceChildren(h('div', { class: 'list-empty' },
        h('p', null, c.error),
        h('div', { class: 'cve-empty-actions' }, h('button', { class: 'btn', onclick: () => loadCves() }, ico('refresh'), 'Try again'))));
      return;
    }
    if (!c.loaded || (c.loading && !c.items.length)) {
      list.replaceChildren(h('div', { class: 'ai-loading' }, h('span', { class: 'spinner' }), 'Fetching CVE data from NVD and CISA KEV. This can take a moment.'));
      return;
    }
    if (!c.items.length) {
      list.replaceChildren(h('div', { class: 'list-empty' },
        h('p', null, cveHasFilters() ? 'No CVEs match these search or filter settings.' : 'No CVE data yet. Fetch the latest CVEs from NVD and CISA KEV.'),
        h('div', { class: 'cve-empty-actions' },
          cveHasFilters() ? h('button', { class: 'btn', onclick: () => { state.q = ''; $('#searchInput').value = ''; state.cves.filters = { ...CVE_FILTER_DEFAULTS }; syncCveControls(); loadCves(); } }, 'Clear filters') : null,
          h('button', { class: 'btn primary', onclick: () => refreshCves(true) }, ico('refresh'), c.loaded ? 'Refresh CVE data' : 'Fetch CVE data'))));
      return;
    }
    const parts = [h('div', { class: 'cve-list-top muted small' }, cveUpdatedText(), c.refreshing ? ' \u00b7 Updating\u2026' : '')];
    for (const item of c.items) parts.push(cveRow(item));
    if (c.items.length < c.total) parts.push(h('button', { class: 'btn load-more', onclick: () => loadCves(true) }, `Load more (${c.total - c.items.length})`));
    const top = list.scrollTop;
    list.replaceChildren(...parts);
    list.scrollTop = top;
  }

  async function openCve(id) {
    id = String(id || '').toUpperCase();
    stopSpeech();
    let d;
    try { d = await api('GET', '/api/cves/' + encodeURIComponent(id)); } catch (e) { return toast(e.message, true); }
    if (state.view.type !== 'cves') return;
    state.cves.current = d.item;
    renderCveList();
    renderCveDetail(d.item);
    document.body.classList.add('reading');
    $('#readerPane').scrollTop = 0;
  }

  function closeCveReader() {
    document.body.classList.remove('reading');
    state.cves.current = null;
    if (state.view.type === 'cves') {
      const pane = $('#readerPane');
      if (pane) { pane.replaceChildren(cveEmptyReader()); pane.scrollTop = 0; }
      renderCveList();
    }
  }

  function copyText(text, label) {
    const done = () => toast(label || 'Copied');
    try { navigator.clipboard.writeText(text).then(done).catch(() => toast('Could not copy to the clipboard', true)); } catch (e) { toast('Could not copy to the clipboard', true); }
  }

  function renderCveDetail(c) {
    const pane = $('#readerPane');
    const kv = (k, v) => (v == null || v === '' ? null : h('div', { class: 'cve-kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)));
    const kevDate = c.kevAdded ? cveDate(c.kevAdded) + (c.kevAdded.length === 10 ? ` (${c.kevAdded})` : '') : '';
    pane.replaceChildren(h('article', { class: 'reader cve-detail' },
      h('div', { class: 'reader-actions' },
        h('button', { class: 'btn back', title: 'Close (Esc)', onclick: closeCveReader }, ico('arrow-left'), 'Back'),
        h('button', { class: 'btn primary', onclick: () => openCveAi({ ids: [c.id] }) }, ico('sparkle'), 'AI triage'),
        h('button', { class: 'btn', onclick: () => copyText(c.id, 'Copied ' + c.id) }, ico('copy'), 'Copy ID'),
        h('a', { class: 'btn', href: c.url, target: '_blank', rel: 'noopener noreferrer', title: 'Open on NVD' }, ico('external'), 'NVD'),
        h('button', { class: 'btn', onclick: () => { $('#searchInput').value = c.id; state.q = c.id; setView({ type: 'all' }); } }, ico('search'), 'News')),
      h('div', { class: 'reader-meta' }, h('span', { class: 'cve-id' }, c.id), cveBadges(c)),
      h('h1', { class: 'cve-title' }, c.kevName || c.id),
      c.description ? h('p', { class: 'cve-lead' }, c.description) : null,
      h('div', { class: 'cve-facts' },
        kv('Severity', c.severity === 'Unknown' ? 'Unrated' : c.severity),
        kv('CVSS score', c.score != null ? `${cveNum(c.score)}${c.metricVersion ? ' (CVSS ' + c.metricVersion + ')' : ''}` : ''),
        kv('Published', cveDate(c.published)),
        kv('Last modified', c.modified ? cveDate(c.modified) : ''),
        kv('Vendor', c.vendor),
        kv('Product', c.product),
        kv('Weakness', c.cwes && c.cwes.length ? c.cwes.join(', ') : ''),
        kv('Status', c.status)),
      c.kev ? h('section', { class: 'cve-kev-box' },
        h('h3', null, ico('warning'), 'CISA Known Exploited Vulnerability'),
        kv('Added to KEV', kevDate),
        kv('Remediation due', c.kevDue ? cveDate(c.kevDue) + ` (${c.kevDue})` : ''),
        kv('Ransomware use', c.ransomware ? 'Known' : 'Not known'),
        kv('Required action', c.kevAction),
        c.kevNotes ? h('div', { class: 'cve-kv cve-kev-notes' }, h('span', { class: 'k' }, 'Notes'), h('span', { class: 'v' }, c.kevNotes)) : null) : null,
      c.affected && c.affected.length ? h('section', { class: 'cve-section' }, h('h3', null, 'Affected products & vendors'),
        h('div', { class: 'cve-chips' }, ...c.affected.map((a) => h('span', { class: 'chip' }, a)))) : null,
      c.references && c.references.length ? h('section', { class: 'cve-section' }, h('h3', null, 'References'),
        h('ul', { class: 'cve-refs' }, ...c.references.map((u) => h('li', null, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, u))))) : null,
      h('div', { class: 'row-start wrap cve-actions' },
        h('button', { class: 'btn primary', onclick: () => openCveAi({ ids: [c.id] }) }, ico('sparkle'), 'AI triage this CVE'),
        h('button', { class: 'btn', onclick: () => { $('#searchInput').value = c.id; state.q = c.id; setView({ type: 'all' }); } }, ico('search'), 'News mentioning ' + c.id),
        h('button', { class: 'btn', onclick: () => setView({ type: 'cve-dashboard' }) }, ico('shield'), 'CVE dashboard'))));
  }

  function gotoCves(patch, id) {
    state.cves.current = null;
    state.cves.filters = { ...CVE_FILTER_DEFAULTS, ...(patch || {}) };
    if (patch && patch.q !== undefined) { state.q = patch.q; $('#searchInput').value = patch.q; }
    else { state.q = ''; $('#searchInput').value = ''; }
    syncCveControls();
    setView({ type: 'cves', keepQ: true });
    if (id) openCve(id);
  }

  async function refreshCves(showToast) {
    if (state.cves.busy) return;
    state.cves.busy = true;
    const btns = [$('#cveRefreshBtn'), $('#cveDashRefreshBtn')].filter(Boolean);
    btns.forEach((b) => { b.disabled = true; b.classList.add('busy'); });
    try {
      const r = await api('POST', '/api/cves/refresh');
      state.cves.refreshing = false;
      const errs = r.errors || [];
      if (showToast) {
        if (errs.length && !r.refreshed) toast('CVE refresh failed: ' + errs.join('; '), true);
        else if (errs.length) toast('CVE data updated, but ' + errs.join('; '), true);
        else toast(`CVE data updated (${r.items || 0} entries)`);
      }
      if (state.view.type === 'cves') {
        await loadCves();
        const cur = state.cves.current;
        if (cur) openCve(cur.id);
      } else if (state.view.type === 'cve-dashboard') {
        await renderCveDashboard();
      }
      loadFeeds().catch(() => {});
    } catch (e) { toast(e.message, true); }
    finally {
      state.cves.busy = false;
      btns.forEach((b) => { b.disabled = false; b.classList.remove('busy'); });
    }
  }

  function cveDashList(items, emptyText, withBadges) {
    if (!items || !items.length) return h('p', { class: 'empty-note' }, emptyText);
    return h('div', { class: 'cve-dash-list' }, items.map((c) => h('button', {
      type: 'button', class: 'cve-dash-item', title: 'Open ' + c.id, onclick: () => gotoCves({}, c.id),
    },
      h('span', { class: 'cve-id' }, c.id),
      h('span', { class: 't' }, [c.vendor, c.product].filter(Boolean).join(' ') || (c.description || '').slice(0, 70)),
      withBadges && c.kev
        ? h('span', { class: 'm' }, (c.kevAdded ? 'KEV ' + cveDate(c.kevAdded) : 'KEV') + (c.ransomware ? ' \u00b7 Ransomware' : ''))
        : h('span', { class: 'm' }, [c.severity, c.score != null ? 'CVSS ' + cveNum(c.score) : '', cveDate(c.published)].filter(Boolean).join(' \u00b7 ')))));
  }

  async function renderCveDashboard() {
    if (!state.cves.enabled) return setView({ type: 'all' });
    const pane = $('#readerPane');
    if (!state.cves.stats) pane.replaceChildren(h('div', { class: 'dashboard' }, h('div', { class: 'ai-loading' }, h('span', { class: 'spinner' }), 'Loading CVE dashboard.')));
    let s;
    try { s = await api('GET', '/api/cves/stats'); } catch (e) {
      if (state.view.type === 'cve-dashboard') pane.replaceChildren(h('div', { class: 'dashboard' }, h('h1', null, 'CVE dashboard'), h('p', { class: 'err-text' }, e.message), h('button', { class: 'btn', onclick: () => renderCveDashboard() }, ico('refresh'), 'Try again')));
      return;
    }
    if (state.view.type !== 'cve-dashboard') return;
    state.cves.stats = s;
    state.cves.updatedAt = s.updatedAt || state.cves.updatedAt || null;
    state.cves.sources = s.sources || state.cves.sources || {};
    if (s.totals) { state.cves.totalCount = s.totals.all || 0; state.cves.kevCount = s.totals.kev || 0; }
    if (s.refreshing) {
      if (cvePollTries++ < 30) { clearTimeout(cvePollTimer); cvePollTimer = setTimeout(() => { if (state.view.type === 'cve-dashboard') renderCveDashboard(); }, 2500); }
    } else cvePollTries = 0;
    const t = s.totals || {};
    const tile = (v, k, fn) => h('div', { class: 'tile' + (fn ? ' link' : ''), onclick: fn || null }, h('div', { class: 'v' }, Number(v || 0).toLocaleString()), h('div', { class: 'k' }, k));
    const hbars = (rows, onClick, cls, nameFn) => {
      if (!rows || !rows.length) return h('p', { class: 'empty-note' }, 'Nothing yet.');
      const max = Math.max(...rows.map((r) => r.count), 1);
      return h('div', { class: 'hbars' }, rows.map((r) => h('div', { class: 'hbar ' + (cls || '') + (onClick ? ' link' : ''), title: `${nameFn ? nameFn(r) : r.name}: ${r.count}`, onclick: onClick ? () => onClick(r) : null },
        h('span', { class: 'name' }, nameFn ? nameFn(r) : r.name),
        h('span', { class: 'track' }, h('span', { class: 'fill' + (cls === 'sev-row' ? ' sev-' + r.name : ''), style: `width:${(r.count / max) * 100}%` })),
        h('span', { class: 'n' }, r.count))));
    };
    const months = s.months || [];
    const maxMonth = Math.max(...months.map((m) => m.count), 1);
    const cols = h('div', { class: 'cols', role: 'img', 'aria-label': 'CISA KEV additions by month, last 12 months' }, months.map((m) => {
      const pct = (m.count / maxMonth) * 100;
      return h('div', { class: 'c', style: `--h:${pct}%`, title: `${m.key}: ${m.count} KEV addition(s)` },
        h('span', { class: 'plot' }, h('span', { class: 'val' }, m.count || ''), h('span', { class: 'bar' })),
        h('span', { class: 'lbl' }, m.label));
    }));
    const p30 = (s.published30 && s.published30.severities) || [];
    const p30max = Math.max(1, ...p30.flatMap((r) => [Number(r.nvd) || 0, Number(r.kev) || 0]));
    const mbar = (row, key, sourceName) => {
      const v = Number(row[key]) || 0;
      const hPct = Math.min(100, (v / p30max) * 100);
      const label = `${sourceName}: ${v} ${row.name} severity CVE${v === 1 ? '' : 's'} published in the last 30 days`;
      return h('button', {
        type: 'button', class: 'mbar-btn ' + key, style: `--h:${hPct}%`, title: label, 'aria-label': label,
        onclick: () => gotoCves(key === 'kev' ? { severity: row.name, kev: true, days: 30 } : { severity: row.name, days: 30 }),
      }, h('span', { class: 'val' }, v || ''), h('span', { class: 'mbar' }));
    };
    const publishedChart = p30.length ? h('div', { class: 'mbars-wrap' },
      h('div', { class: 'mlegend', 'aria-hidden': 'true' },
        h('span', { class: 'mlegend-item' }, h('span', { class: 'sw nvd' }), 'NVD'),
        h('span', { class: 'mlegend-item' }, h('span', { class: 'sw kev' }), 'CISA KEV')),
      h('div', { class: 'mbars', role: 'group', 'aria-label': 'CVEs published in the last 30 days by severity and source' },
        p30.map((row) => h('div', { class: 'mgroup' },
          h('div', { class: 'mpair' }, mbar(row, 'nvd', 'NVD'), mbar(row, 'kev', 'CISA KEV')),
          h('div', { class: 'mlbl' }, row.name))))) : h('p', { class: 'empty-note' }, 'No CVE data yet.');
    const srcLine = (name, src) => h('div', { class: 'cve-source' }, h('b', null, name),
      src && src.fetchedAt
        ? h('span', { class: src.error ? 'bad' : 'ok' }, (src.error ? 'Last attempt failed: ' + src.error : `${src.count || 0} entries`) + ` \u00b7 fetched ${cveWhen(src.fetchedAt)}`)
        : h('span', { class: 'bad' }, src && src.error ? 'Failed: ' + src.error : 'Not fetched yet'));
    pane.replaceChildren(h('div', { class: 'dashboard cve-dashboard' },
      h('div', { class: 'dash-head' },
        h('div', null, h('h1', null, 'CVE dashboard'), h('p', { class: 'muted small', style: 'margin:2px 0 0' }, cveUpdatedText())),
        h('div', { class: 'dash-actions' },
          h('button', { class: 'btn', id: 'cveDashRefreshBtn', onclick: () => refreshCves(true) }, ico('refresh'), 'Refresh data'),
          h('button', { class: 'btn primary', id: 'cveDashAiBtn', onclick: () => openCveAi({ focus: 'priority' }) }, ico('sparkle'), 'AI CVE briefing'))),
      h('div', { class: 'tiles' },
        tile(t.all, 'CVEs tracked', () => gotoCves({})),
        tile(t.kev, 'Actively exploited (KEV)', () => gotoCves({ kev: true, sort: 'kev' })),
        tile(t.ransomware, 'Ransomware-linked KEV', () => gotoCves({ kev: true, ransomware: true })),
        tile(t.critical, 'Critical severity', () => gotoCves({ severity: 'Critical' })),
        tile(t.high, 'High severity', () => gotoCves({ severity: 'High' })),
        tile(t.kevLast30, 'KEV added in 30 days', () => gotoCves({ kev: true, sort: 'kev' })),
        tile(t.last7, 'Published in 7 days')),
      h('div', { class: 'cards' },
        h('div', { class: 'card wide' }, h('h3', null, 'CISA KEV additions (last 12 months)'), cols),
        h('div', { class: 'card wide' }, h('h3', null, 'CVEs published in the last 30 days by severity & source'), publishedChart,
          h('p', { class: 'hint', style: 'margin:8px 0 0' }, 'Low, Medium, High and Critical CVEs published in the last 30 days. NVD bars count all CVEs from NVD; CISA KEV bars count those also listed as known-exploited. Click a bar to open the matching CVEs.')),
        h('div', { class: 'card' }, h('h3', null, 'Severity mix'), hbars(s.severity || [], (r) => gotoCves({ severity: r.name === 'Unknown' ? 'Unknown' : r.name }), 'sev-row')),
        h('div', { class: 'card' }, h('h3', null, 'Top vendors'), hbars((s.vendors || []).slice(0, 8), (r) => gotoCves({ vendor: r.name }))),
        h('div', { class: 'card' }, h('h3', null, 'Top products'), hbars((s.products || []).slice(0, 8), (r) => gotoCves({ q: r.name }))),
        h('div', { class: 'card' }, h('h3', null, 'Top weaknesses (CWE)'), hbars((s.cwes || []).slice(0, 8), (r) => gotoCves({ cwe: r.name }))),
        h('div', { class: 'card' }, h('h3', null, 'Data sources'),
          srcLine('CISA KEV', (s.sources || {}).kev),
          srcLine('NVD', (s.sources || {}).nvd),
          h('p', { class: 'hint', style: 'margin:8px 0 0' }, 'Recent NVD CVEs (last 30 days) plus every entry in CISA\'s Known Exploited Vulnerabilities catalogue. Cached on this server for 6 hours; updates automatically when stale.')),
        h('div', { class: 'card' }, h('h3', null, 'Recently added to CISA KEV'), cveDashList(s.recentKev, 'No KEV entries yet. Refresh the CVE data to fetch the CISA KEV catalogue.', true)),
        h('div', { class: 'card' }, h('h3', null, 'Latest critical & high CVEs'), cveDashList(s.recentCritical, 'No critical or high severity CVEs yet.', false)))));
  }

  function openCveAi(preset) {
    cveAiPreset = preset || {};
    const focus = $('#cveAiFocus');
    if (cveAiPreset.ids && cveAiPreset.ids.length) {
      $('#cveAiInfo').textContent = `AI triage of ${cveAiPreset.ids.join(', ')} using the CVE tracker data (NVD + CISA KEV).`;
      focus.disabled = true;
    } else {
      $('#cveAiInfo').textContent = 'AI triage of CVE data from the tracker (NVD + CISA KEV), sent to your configured AI provider.';
      focus.disabled = false;
      focus.value = cveAiPreset.focus || (cveHasFilters() ? 'filter' : 'priority');
    }
    $('#cveAiOut').replaceChildren();
    $('#cveAiCopy').disabled = true;
    lastCveAi = '';
    const bo = (state.settings && state.settings.briefingOptions) || {};
    $('#cveAiStyle').value = ['executive', 'technical', 'threat', 'actions'].includes(bo.style) ? bo.style : 'standard';
    $('#cveAiLength').value = ['concise', 'detailed'].includes(bo.length) ? bo.length : 'standard';
    openModal('#cveAiModal');
  }

  function cveAiRequestBody() {
    const body = { style: $('#cveAiStyle').value, length: $('#cveAiLength').value, instructions: $('#cveAiInstr').value.trim() };
    if (cveAiPreset && cveAiPreset.ids && cveAiPreset.ids.length) { body.ids = cveAiPreset.ids; return body; }
    const focus = $('#cveAiFocus').value, f = state.cves.filters;
    if (focus === 'kev') body.kev = true;
    else if (focus === 'ransomware') { body.kev = true; body.ransomware = true; }
    else if (focus === 'critical') { body.severity = 'Critical,High'; body.sort = 'severity'; }
    else if (focus === 'filter') {
      if (state.q) body.q = state.q;
      if (f.severity) body.severity = f.severity;
      if (f.kev) body.kev = true;
      if (f.ransomware) body.ransomware = true;
      if (f.vendor) body.vendor = f.vendor;
      if (f.cwe) body.cwe = f.cwe;
      if (f.days) body.days = f.days;
    }
    return body;
  }

  async function generateCveBriefing(forceNano, token) {
    const out = $('#cveAiOut');
    const signal = token && token.signal;
    out.replaceChildren(aiLoading(`Generating with ${forceNano ? onDeviceModelText : currentModelText()}.`));
    try {
      const r = await (forceNano ? apiNano : api)('POST', '/api/cves/ai', cveAiRequestBody(), { signal });
      out.innerHTML = renderMarkdown(r.markdown || '');
      lastCveAi = r.markdown || '';
      $('#cveAiCopy').disabled = !lastCveAi;
      return true;
    } catch (err) {
      if (isCancelledError(err)) { out.replaceChildren(h('p', { class: 'muted small' }, 'Cancelled')); return false; }
      out.replaceChildren(h('p', { class: 'err-text' }, err.message)); return false;
    }
  }
  $('#cveAiGo').addEventListener('click', (e) => {
    const token = makeCancelToken();
    const cancelUi = attachCancelButton(e.currentTarget, () => token.cancel());
    busy(e.currentTarget, () => generateCveBriefing(false, token), true).finally(() => cancelUi.remove());
  });
  $('#cveAiGo').after(nanoGenerateButton({ id: 'cveAiNanoGo', title: 'Generate this CVE briefing with Gemini Nano', run: (btn, token) => generateCveBriefing(true, token) }));
  $('#cveAiCopy').addEventListener('click', () => { if (lastCveAi) copyText(lastCveAi, 'Copied CVE briefing'); });
  $('#cveSev').addEventListener('change', (e) => { state.cves.filters.severity = e.target.value; loadCves(); });
  $('#cveSort').addEventListener('change', (e) => { state.cves.filters.sort = e.target.value; loadCves(); });
  $('#cveKev').addEventListener('change', (e) => { state.cves.filters.kev = e.target.checked; loadCves(); });
  $('#cveRansom').addEventListener('change', (e) => { state.cves.filters.ransomware = e.target.checked; loadCves(); });
  $('#cveRefreshBtn').addEventListener('click', () => refreshCves(true));
  $('#cveDashBtn').addEventListener('click', () => setView({ type: 'cve-dashboard' }));

  // ---------- dashboard ----------
  const dashboards = () => (state.settings && Array.isArray(state.settings.dashboards) ? state.settings.dashboards : []);
  const currentDashboard = () => dashboards().find((d) => d.id === state.dash.currentId) || null;
  const genId = (prefix) => prefix + Array.from({ length: 8 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const DASH_CVE_TITLES = { all: 'All CVEs', critical: 'Critical CVEs', high: 'High CVEs', kev: 'Known exploited (KEV)', ransomware: 'Ransomware-linked CVEs', last7: 'New CVEs this week' };
  const DASH_CVE_LABELS = { all: 'tracked', critical: 'critical', high: 'high', kev: 'known exploited', ransomware: 'ransomware-linked', last7: 'new this week' };
  // Tiles snap to a 12-column grid on wide screens and 6 columns on tablets.
  // Any width from 2 to 12 columns and any height from 1 to 6 rows is allowed.
  const DASH_W_MIN = 2, DASH_W_MAX = 12, DASH_H_MIN = 1, DASH_H_MAX = 6;
  const DASH_W_LABELS = { 2: '1/6', 3: '1/4', 4: '1/3', 5: '5/12', 6: '1/2', 8: '2/3', 9: '3/4', 10: '5/6', 12: 'Full' };
  const DASH_H_LABELS = { 1: 'Compact', 2: 'Tall', 3: '3 rows', 4: '4 rows', 5: '5 rows', 6: '6 rows' };
  const DASH_CHART_STYLES = ['auto', 'bar', 'line', 'donut'];
  const dashW = (v) => { const n = Number(v); return Number.isInteger(n) && n >= DASH_W_MIN && n <= DASH_W_MAX ? n : 4; };
  const dashH = (v) => { const n = Number(v); return Number.isInteger(n) && n >= DASH_H_MIN && n <= DASH_H_MAX ? n : 1; };
  const dashW6 = (w) => Math.max(1, Math.min(6, Math.round(w / 2)));
  function dashChartTarget(ref, data) {
    if (ref === 'cve-severity') return data.cves && data.cves.enabled ? () => gotoCves({}) : null;
    if (ref === 'alerts' || ref === 'alerts-day') return () => setView({ type: 'alerts' });
    return () => setView({ type: 'all' });
  }
  function dashCvePatch(ref) {
    if (ref === 'critical') return { severity: 'Critical' };
    if (ref === 'high') return { severity: 'High' };
    if (ref === 'kev') return { kev: true, sort: 'kev' };
    if (ref === 'ransomware') return { kev: true, ransomware: true };
    if (ref === 'last7') return { days: 7 };
    return {};
  }

  let dashSaveChain = Promise.resolve();
  // Dashboard edits are saved straight away as personal settings. The local list is the
  // source of truth while dragging/resizing; the server re-validates every tile on save.
  function persistDashboards() {
    const payload = JSON.parse(JSON.stringify(dashboards()));
    dashSaveChain = dashSaveChain
      .then(() => api('PUT', '/api/settings', { dashboards: payload }))
      .catch((err) => { toast('Could not save dashboard: ' + err.message, true); });
    return dashSaveChain;
  }

  function dashTabs() {
    const tab = (id, label, iconName) => h('button', {
      type: 'button', class: 'dash-tab' + (state.dash.currentId === id ? ' on' : ''), 'aria-pressed': state.dash.currentId === id ? 'true' : 'false',
      title: label, onclick: () => selectDashboard(id),
    }, ico(iconName), h('span', null, label));
    return h('div', { class: 'dash-tabs', role: 'group', 'aria-label': 'Dashboards' },
      tab('overview', 'Overview', 'dashboard'),
      ...dashboards().map((d) => tab(d.id, d.name, 'grid')),
      h('button', { type: 'button', class: 'dash-tab dash-new', title: 'New dashboard', 'aria-label': 'New dashboard', onclick: createDashboard }, ico('plus'), h('span', null, 'New dashboard')));
  }

  function selectDashboard(id) {
    if (state.dash.currentId === id) return;
    state.dash.currentId = id;
    state.dash.editing = false;
    try { localStorage.setItem('sf-dashboard', id); } catch (e) {}
    const pane = $('#readerPane');
    if (pane) pane.scrollTop = 0;
    renderDashboard();
  }

  async function createDashboard() {
    const res = await dialog({
      title: 'New dashboard',
      message: 'Pick a short name. You can add tiles for folders, feeds, alerts and CVEs next.',
      input: { label: 'Dashboard name', value: '', placeholder: 'e.g. SOC overview' },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Create dashboard', value: 'ok', cls: 'primary' }],
    });
    if (!res) return;
    const name = String(res.value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) return toast('Enter a dashboard name', true);
    if (dashboards().some((d) => d.name.toLowerCase() === name.toLowerCase())) return toast('A dashboard with that name already exists', true);
    if (dashboards().length >= 20) return toast('You have reached the limit of 20 dashboards', true);
    const d = { id: genId('d_'), name, tiles: [] };
    state.settings.dashboards = [...dashboards(), d];
    state.dash.currentId = d.id;
    state.dash.editing = false;
    try { localStorage.setItem('sf-dashboard', d.id); } catch (e) {}
    persistDashboards();
    const pane = $('#readerPane');
    if (pane) pane.scrollTop = 0;
    renderDashboard();
    toast('Dashboard created');
  }

  async function renameDashboard() {
    const d = currentDashboard();
    if (!d) return;
    const res = await dialog({
      title: 'Rename dashboard',
      input: { label: 'Dashboard name', value: d.name },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', cls: 'primary' }],
    });
    if (!res) return;
    const name = String(res.value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) return toast('Enter a dashboard name', true);
    const cur = currentDashboard();
    if (!cur) return;
    if (dashboards().some((x) => x.id !== cur.id && x.name.toLowerCase() === name.toLowerCase())) return toast('A dashboard with that name already exists', true);
    cur.name = name;
    persistDashboards();
    renderDashboard();
    toast('Dashboard renamed');
  }

  async function deleteDashboard() {
    const d = currentDashboard();
    if (!d) return;
    const res = await dialog({
      title: `Delete dashboard "${d.name}"?`,
      message: 'Its tiles are removed. Your feeds, folders, alerts and CVEs are not affected.',
      buttons: [{ label: 'Cancel', value: null }, { label: 'Delete dashboard', value: 'ok', cls: 'danger' }],
    });
    if (!res) return;
    state.settings.dashboards = dashboards().filter((x) => x.id !== d.id);
    state.dash.currentId = 'overview';
    state.dash.editing = false;
    try { localStorage.setItem('sf-dashboard', 'overview'); } catch (e) {}
    persistDashboards();
    renderDashboard();
    toast('Dashboard deleted');
  }

  // ---- add-tile modal ----
  function populateDashTileRefs() {
    const type = $('#dashTileType').value;
    const data = state.dash.data || {};
    const ref = $('#dashTileRef');
    const opts = [];
    let hint = 'Tiles snap to a 12-column grid. You can drag, resize and remove them at any time.';
    if (type === 'feed') {
      const feeds = (data.feeds || []).slice().sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.title || '').localeCompare(b.title || ''));
      for (const f of feeds) opts.push(h('option', { value: f.id }, `${f.title} — ${f.unread} unread, ${f.category}`));
      if (!feeds.length) { opts.push(h('option', { value: '' }, 'No feeds yet')); hint = 'Add a feed or subscribe to a source first, then come back to add its tile.'; }
    } else if (type === 'folder') {
      const folders = (data.folders || []).slice().sort((a, b) => a.name.localeCompare(b.name));
      for (const f of folders) opts.push(h('option', { value: f.name }, `${f.name} — ${f.unread} unread, ${f.feedCount} feed${f.feedCount === 1 ? '' : 's'}`));
      if (!folders.length) { opts.push(h('option', { value: '' }, 'No folders yet')); hint = 'Create a folder and move feeds into it first, then add a folder tile.'; }
    } else if (type === 'alert') {
      const alerts = (data.alerts || []).slice().sort((a, b) => a.name.localeCompare(b.name));
      for (const a of alerts) opts.push(h('option', { value: a.name }, `${a.name} - ${a.unread} unread, ${a.total} matched${a.enabled === false ? ' (paused)' : ''}`));
      if (!alerts.length) { opts.push(h('option', { value: '' }, 'No alert rules yet')); hint = 'Create an alert rule (a rule with the Alert action) first, then add an alert tile.'; }
    } else if (type === 'chart') {
      const charts = data.charts || {};
      for (const key of ['articles-day', 'alerts-day', 'top-sources', 'unread-feeds', 'unread-folders', 'alerts', 'cve-severity', 'ai-severity', 'tags', 'mentions']) {
        const c = charts[key];
        if (!c) continue;
        const total = c.kind === 'time'
          ? (c.points || []).reduce((n, p) => n + (Number(p.count) || 0), 0)
          : (c.items || []).reduce((n, i) => n + (Number(i.count) || 0), 0);
        opts.push(h('option', { value: key }, `${c.title} - ${total} ${c.kind === 'time' ? 'in the last 30 days' : 'total'}`));
      }
      if (!opts.length) { opts.push(h('option', { value: '' }, 'No chart data yet')); hint = 'Charts appear once your feeds have articles.'; }
      else hint = 'Charts update with your articles. Drag a tile edge in Edit layout to resize it.';
      $('#dashTileH').value = '3';
    } else {
      const c = data.cves || {};
      if (!c.enabled) {
        opts.push(h('option', { value: '' }, 'CVE tracker is turned off'));
        hint = 'Turn on the CVE tracker in Settings → General to use CVE tiles.';
      } else {
        const t = c.totals || {};
        const counts = { all: t.all, critical: t.critical, high: t.high, kev: t.kev, ransomware: t.ransomware, last7: t.last7 };
        for (const key of ['kev', 'ransomware', 'critical', 'high', 'last7', 'all']) opts.push(h('option', { value: key }, `${DASH_CVE_TITLES[key]} — ${counts[key] || 0}`));
      }
    }
    ref.replaceChildren(...opts);
    if (type === 'cve' && opts.some((o) => o.value === 'kev')) ref.value = 'kev';
    const styleWrap = $('#dashTileStyleWrap');
    if (styleWrap) styleWrap.classList.toggle('hidden', type !== 'chart');
    const hasChoice = !!ref.value;
    ref.disabled = !hasChoice;
    $('#dashTileHint').textContent = hint;
    $('#dashTileAdd').disabled = !hasChoice;
  }

  async function openDashTileModal() {
    const d = currentDashboard();
    if (!d) return;
    if (!state.dash.data) {
      try { state.dash.data = await api('GET', '/api/dashboard-data'); } catch (e) { return toast(e.message, true); }
    }
    const cur = currentDashboard();
    if (!cur) return;
    $('#dashTileTitle').textContent = 'Add a tile to ' + cur.name;
    populateDashTileRefs();
    openModal('#dashTileModal');
  }

  function addTileFromModal() {
    const d = currentDashboard();
    if (!d) return;
    const type = $('#dashTileType').value;
    const ref = $('#dashTileRef').value;
    if (!ref) return toast('Choose what to show in this tile', true);
    if (type === 'cve' && !(state.dash.data && state.dash.data.cves && state.dash.data.cves.enabled)) return toast('Turn on the CVE tracker in Settings → General first', true);
    const w = dashW($('#dashTileW').value);
    const hgt = dashH($('#dashTileH').value);
    const style = type === 'chart' && DASH_CHART_STYLES.includes($('#dashTileStyle').value) ? $('#dashTileStyle').value : 'auto';
    const tiles = d.tiles || (d.tiles = []);
    if (tiles.length >= 60) return toast('This dashboard already has 60 tiles - the maximum', true);
    if (type === 'chart' && !((state.dash.data || {}).charts || {})[ref]) return toast('That chart is not available yet', true);
    if (tiles.some((t) => t.type === type && t.ref === ref && (type !== 'chart' || (t.style || 'auto') === style))) return toast('That tile is already on this dashboard', true);
    tiles.push(type === 'chart' ? { id: genId('t_'), type, ref, w, h: hgt, style } : { id: genId('t_'), type, ref, w, h: hgt });
    $('#dashTileModal').classList.add('hidden');
    persistDashboards();
    renderDashboard();
    toast('Tile added');
  }

  // ---- tile mutations ----
  function setTileSize(dashId, tileId, patch) {
    const d = dashboards().find((x) => x.id === dashId);
    const t = d && (d.tiles || []).find((x) => x.id === tileId);
    if (!t) return;
    if (patch.w !== undefined) { const w = Number(patch.w); if (Number.isInteger(w) && w >= DASH_W_MIN && w <= DASH_W_MAX) t.w = w; }
    if (patch.h !== undefined) { const h = Number(patch.h); if (Number.isInteger(h) && h >= DASH_H_MIN && h <= DASH_H_MAX) t.h = h; }
    if (patch.style !== undefined && t.type === 'chart' && DASH_CHART_STYLES.includes(patch.style)) t.style = patch.style;
    persistDashboards();
    renderDashboard();
  }

  function removeTile(dashId, tileId) {
    const d = dashboards().find((x) => x.id === dashId);
    if (!d) return;
    d.tiles = (d.tiles || []).filter((t) => t.id !== tileId);
    persistDashboards();
    renderDashboard();
    toast('Tile removed');
  }

  // Move a tile into the slot of the tile it was dropped on (or to the end of the grid).
  function reorderTiles(dashId, tileId, targetId, toEnd) {
    const d = dashboards().find((x) => x.id === dashId);
    if (!d || !Array.isArray(d.tiles)) return false;
    const from = d.tiles.findIndex((t) => t.id === tileId);
    if (from < 0) return false;
    if (targetId) {
      const to = d.tiles.findIndex((t) => t.id === targetId);
      if (to < 0 || to === from) return false;
      const [t] = d.tiles.splice(from, 1);
      const at = d.tiles.findIndex((x) => x.id === targetId);
      d.tiles.splice(from < to ? at + 1 : at, 0, t);
    } else if (toEnd) {
      if (from === d.tiles.length - 1) return false;
      const [t] = d.tiles.splice(from, 1);
      d.tiles.push(t);
    } else return false;
    persistDashboards();
    return true;
  }

  function shiftTile(dashId, tileId, delta) {
    const d = dashboards().find((x) => x.id === dashId);
    if (!d || !Array.isArray(d.tiles)) return false;
    const i = d.tiles.findIndex((t) => t.id === tileId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= d.tiles.length) return false;
    [d.tiles[i], d.tiles[j]] = [d.tiles[j], d.tiles[i]];
    persistDashboards();
    return true;
  }

  // Pointer-based drag and drop (mouse, pen and touch). Works from the grip handle in edit mode.
  function startTileDrag(e, dashId, tileId) {
    if (e.button != null && e.button !== 0) return;
    const grip = e.currentTarget;
    const tileEl = grip.closest('.dash-tile');
    const grid = tileEl && tileEl.closest('.dash-grid');
    if (!tileEl || !grid) return;
    e.preventDefault();
    const rect = tileEl.getBoundingClientRect();
    const offX = e.clientX - rect.left, offY = e.clientY - rect.top;
    const startX = e.clientX, startY = e.clientY;
    const pane = $('#readerPane');
    const ghost = tileEl.cloneNode(true);
    ghost.classList.remove('edit');
    ghost.classList.add('dash-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    document.body.append(ghost);
    tileEl.classList.add('dash-drag-src');
    document.body.classList.add('dash-dragging');
    let moved = false, dropTile = null;
    const findDrop = (x, y) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return { tile: null, overGrid: false };
      const t = el.closest('.dash-tile');
      if (t && t !== tileEl && grid.contains(t)) return { tile: t, overGrid: true };
      return { tile: null, overGrid: !!el.closest('.dash-grid') };
    };
    const autoScroll = (y) => {
      if (!pane) return;
      const pr = pane.getBoundingClientRect();
      const margin = 64;
      if (y < pr.top + margin) pane.scrollTop -= Math.ceil((pr.top + margin - y) / 3);
      else if (y > pr.bottom - margin) pane.scrollTop += Math.ceil((y - (pr.bottom - margin)) / 3);
    };
    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
      moved = true;
      ghost.style.left = (ev.clientX - offX) + 'px';
      ghost.style.top = (ev.clientY - offY) + 'px';
      autoScroll(ev.clientY);
      const info = findDrop(ev.clientX, ev.clientY);
      if (dropTile !== info.tile) {
        if (dropTile) dropTile.classList.remove('dash-drop');
        dropTile = info.tile;
        if (dropTile) dropTile.classList.add('dash-drop');
      }
    };
    const finish = (ev, cancelled) => {
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onCancel);
      try { grip.releasePointerCapture(e.pointerId); } catch (err) {}
      ghost.remove();
      tileEl.classList.remove('dash-drag-src');
      document.body.classList.remove('dash-dragging');
      if (dropTile) { dropTile.classList.remove('dash-drop'); dropTile = null; }
      if (!moved || cancelled) return;
      const info = findDrop(ev.clientX, ev.clientY);
      const targetId = info.tile ? info.tile.dataset.id : null;
      if (reorderTiles(dashId, tileId, targetId, !targetId && info.overGrid)) {
        state.dash.focusGrip = tileId;
        renderDashboard();
      }
    };
    const onUp = (ev) => finish(ev, false);
    const onCancel = (ev) => finish(ev, true);
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onCancel);
    try { grip.setPointerCapture(e.pointerId); } catch (err) {}
  }

  // Pointer-based resize from the right, bottom and corner handles. Sizes snap to the
  // grid columns and row height; the tile updates live, then saves on release.
  function startTileResize(e, dashId, tileId, dir) {
    if (e.button != null && e.button !== 0) return;
    const handle = e.currentTarget;
    const tileEl = handle.closest('.dash-tile');
    const grid = tileEl && tileEl.closest('.dash-grid');
    const d = dashboards().find((x) => x.id === dashId);
    const tile = d && (d.tiles || []).find((x) => x.id === tileId);
    if (!tileEl || !grid || !tile) return;
    e.preventDefault();
    e.stopPropagation();
    const pane = $('#readerPane');
    const startW = dashW(tile.w), startH = dashH(tile.h);
    let width = startW, height = startH, touched = false;
    const startX = e.clientX, startY = e.clientY;
    const gs = getComputedStyle(grid);
    const colGap = parseFloat(gs.columnGap) || 14;
    const rowGap = parseFloat(gs.rowGap) || 14;
    const rowH = parseFloat(gs.gridAutoRows) || 112;
    const cols = Math.max(1, gs.gridTemplateColumns.split(' ').filter(Boolean).length);
    const colW = (grid.getBoundingClientRect().width - colGap * (cols - 1)) / cols;
    const startCols = Math.max(1, Math.min(cols, Math.round((startW / 12) * cols)));
    const startWidthPx = startCols * colW + (startCols - 1) * colGap;
    const startHeightPx = startH * rowH + (startH - 1) * rowGap;
    const canW = dir !== 's' && cols > 1;
    const canH = dir !== 'e';
    const badge = h('span', { class: 'dash-resize-badge', 'aria-hidden': 'true' }, startW + ' × ' + startH);
    tileEl.append(badge);
    tileEl.classList.add('dash-resizing');
    document.body.classList.add('dash-resizing-body');
    const apply = () => {
      tileEl.style.setProperty('--w', String(width));
      tileEl.style.setProperty('--w6', String(dashW6(width)));
      tileEl.style.setProperty('--h', String(height));
      tileEl.dataset.w = String(width);
      tileEl.dataset.h = String(height);
      badge.textContent = width + ' × ' + height;
    };
    const onMove = (ev) => {
      if (!touched && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      touched = true;
      let changed = false;
      // Sizes follow the pointer movement from the edge that started the drag, so a tile
      // that wraps to another grid slot while growing still tracks the pointer cleanly.
      if (canW) {
        const spanCols = Math.round((startWidthPx + (ev.clientX - startX) + colGap) / (colW + colGap));
        const nextW = Math.max(DASH_W_MIN, Math.min(DASH_W_MAX, Math.round((spanCols / cols) * 12)));
        if (nextW !== width) { width = nextW; changed = true; }
      }
      if (canH) {
        const spanRows = Math.round((startHeightPx + (ev.clientY - startY) + rowGap) / (rowH + rowGap));
        const nextH = Math.max(DASH_H_MIN, Math.min(DASH_H_MAX, spanRows));
        if (nextH !== height) { height = nextH; changed = true; }
      }
      if (changed) apply();
      if (pane) {
        const pr = pane.getBoundingClientRect(), m = 46;
        if (ev.clientY > pr.bottom - m) pane.scrollTop += Math.ceil((ev.clientY - (pr.bottom - m)) / 2);
        else if (ev.clientY < pr.top + m) pane.scrollTop -= Math.ceil((pr.top + m - ev.clientY) / 2);
      }
    };
    const finish = (ev, cancelled) => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
      try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
      badge.remove();
      tileEl.classList.remove('dash-resizing');
      document.body.classList.remove('dash-resizing-body');
      if (!touched) return;
      if (!cancelled && (width !== startW || height !== startH)) {
        state.dash.focusResize = { id: tileId, dir };
        setTileSize(dashId, tileId, { w: width, h: height });
      } else {
        renderDashboard();
      }
    };
    const onUp = (ev) => finish(ev, false);
    const onCancel = (ev) => finish(ev, true);
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
    try { handle.setPointerCapture(e.pointerId); } catch (err) {}
  }

  // ---- tile rendering ----
  function dashTileModel(tile, data) {
    const type = tile.type, ref = tile.ref;
    const cveData = data.cves || {};
    if (type === 'feed') {
      const f = (data.feeds || []).find((x) => x.id === ref);
      if (!f) return { title: 'Feed removed', icon: 'rss', kind: 'Feed', missing: true, value: '—', label: 'no longer exists', latest: [], go: null };
      const n = Number(f.unread) || 0;
      return {
        title: f.title || 'Feed', icon: 'rss', kind: 'Feed', value: n, label: n === 1 ? 'unread article' : 'unread articles',
        sub: f.error ? 'feed error' : `${Number(f.total) || 0} total`, error: f.error || '', latest: f.latest || [],
        go: () => setView({ type: 'feed', id: f.id }),
      };
    }
    if (type === 'folder') {
      const f = (data.folders || []).find((x) => x.name === ref);
      if (!f) return { title: ref || 'Folder', icon: 'folder', kind: 'Folder', missing: true, value: '—', label: 'folder not found', latest: [], go: null };
      const n = Number(f.unread) || 0;
      return {
        title: f.name, icon: 'folder', kind: 'Folder', value: n, label: n === 1 ? 'unread article' : 'unread articles',
        sub: `${Number(f.total) || 0} total · ${Number(f.feedCount) || 0} feed${Number(f.feedCount) === 1 ? '' : 's'}`, latest: f.latest || [],
        go: () => setView({ type: 'category', id: f.name }),
      };
    }
    if (type === 'alert') {
      const a = (data.alerts || []).find((x) => x.name === ref);
      if (!a) return { title: ref || 'Alert', icon: 'flag', kind: 'Alert', missing: true, value: '—', label: 'alert not found', latest: [], go: null };
      const n = Number(a.unread) || 0;
      return {
        title: a.name, icon: 'flag', kind: 'Alert', accent: /^#[0-9a-f]{6}$/i.test(a.color || '') ? a.color : null,
        value: n, label: n === 1 ? 'unread match' : 'unread matches', sub: `${Number(a.total) || 0} matched${a.enabled === false ? ' · paused' : ''}`, latest: a.latest || [],
        go: () => { $('#searchInput').value = ''; state.q = ''; setView({ type: 'alert', id: a.name }); },
      };
    }
    if (type === 'chart') {
      const c = (data.charts || {})[ref];
      if (!c) return { title: 'Chart unavailable', icon: 'chart', kind: 'Chart', missing: true, value: '-', label: 'no data', latest: [], go: null };
      const style = DASH_CHART_STYLES.includes(tile.style) ? tile.style : 'auto';
      const isTime = c.kind === 'time';
      const points = isTime ? (c.points || []) : [];
      const items = isTime ? [] : (c.items || []);
      const total = isTime ? points.reduce((n, p) => n + (Number(p.count) || 0), 0) : items.reduce((n, i) => n + (Number(i.count) || 0), 0);
      const quiet = isTime ? !points.some((p) => Number(p.count) > 0) : !items.some((i) => Number(i.count) > 0);
      return {
        title: c.title || 'Chart', icon: 'chart', kind: isTime ? '30 days' : 'Breakdown',
        chart: c.kind, points, items, style, quiet, total, latest: [], go: dashChartTarget(ref, data),
        value: total, label: isTime ? 'in the last 30 days' : 'total',
      };
    }
    const title = DASH_CVE_TITLES[ref] || 'CVEs';
    if (!cveData.enabled) return { title, icon: 'shield', kind: 'CVE', cve: true, missing: true, value: '—', label: 'CVE tracker is off', latest: [], go: null };
    const preset = (cveData.presets || {})[ref] || { count: 0, items: [] };
    return {
      title, icon: 'shield', kind: 'CVE', cve: true, value: Number(preset.count) || 0, label: DASH_CVE_LABELS[ref] || 'CVEs',
      sub: cveData.updatedAt ? 'updated ' + ago(cveData.updatedAt) + ' ago' : '', latest: preset.items || [],
      go: () => gotoCves(dashCvePatch(ref)),
    };
  }

  function dashArtRow(b, editing) {
    return h('button', {
      type: 'button', class: 'dash-art' + (b.read ? ' read' : ''), title: (b.title || 'Untitled') + (b.feedTitle ? ' — ' + b.feedTitle : ''),
      onclick: (e) => {
        e.stopPropagation();
        if (editing) return;
        const target = feedById(b.feedId) ? { type: 'feed', id: b.feedId } : { type: 'all' };
        setView(target);
        openArticle(b.id);
      },
    }, h('span', { class: 'dash-dot' }), h('span', { class: 'dash-art-title' }, b.title || 'Untitled'), h('span', { class: 'dash-art-time' }, b.published ? ago(b.published) : ''));
  }

  function dashCveRow(c, cveRef, editing) {
    const sev = c.severity && c.severity !== 'Unknown' ? c.severity : 'Unknown';
    return h('button', {
      type: 'button', class: 'dash-art', title: c.id + (c.description ? ' — ' + c.description : ''),
      onclick: (e) => {
        e.stopPropagation();
        if (editing) return;
        gotoCves(dashCvePatch(cveRef), c.id);
      },
    }, h('span', { class: 'badge ' + cveSevClass(sev) }, sev === 'Unknown' ? 'Unrated' : sev), h('span', { class: 'dash-cve-id' }, c.id), h('span', { class: 'dash-art-time' }, c.published ? ago(c.published) : ''));
  }

  const DASH_CHART_COLORS = ['#4f8cff', '#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];
  const DASH_SEV_COLORS = { Critical: '#dc2626', High: '#f97316', Medium: '#eab308', Low: '#3b82f6', Informational: '#64748b', Unknown: '#94a3b8' };
  const chartColor = (item, i) => (/^#[0-9a-f]{6}$/i.test((item && item.color) || '') ? item.color : DASH_SEV_COLORS[item && item.name] || DASH_CHART_COLORS[i % DASH_CHART_COLORS.length]);
  const chartDate = (d, opts) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, opts || { day: 'numeric', month: 'short' });

  function dashChartAxis(points) {
    if (!points.length) return null;
    return h('span', { class: 'dc-axis' },
      h('span', null, chartDate(points[0].date)),
      h('span', null, chartDate(points[Math.floor(points.length / 2)].date)),
      h('span', null, chartDate(points[points.length - 1].date)));
  }

  function dashTimeChart(points, style, hgt) {
    if (!points.length) return h('span', { class: 'dash-none' }, 'No data yet.');
    const total = points.reduce((n, p) => n + (Number(p.count) || 0), 0);
    const max = Math.max(...points.map((p) => Number(p.count) || 0), 1);
    if (style === 'line') {
      const step = 100 / Math.max(1, points.length - 1);
      const xy = points.map((p, i) => `${(i * step).toFixed(2)},${(38 - ((Number(p.count) || 0) / max) * 34).toFixed(2)}`).join(' ');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'dash-chart-line');
      svg.setAttribute('viewBox', '0 0 100 40');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `Line chart: ${total} in the last 30 days`);
      const area = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      area.setAttribute('points', `0,40 ${xy} 100,40`);
      area.setAttribute('class', 'dash-chart-area');
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      line.setAttribute('points', xy);
      line.setAttribute('class', 'dash-chart-stroke');
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(area, line);
      return h('div', { class: 'dash-chart-time line' }, h('span', { class: 'dc-line' }, svg), dashChartAxis(points));
    }
    const cols = points.map((p) => {
      const date = new Date(p.date + 'T12:00:00');
      return h('span', {
        class: 'dc-col' + (Number(p.count) ? '' : ' zero'),
        title: `${date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${Number(p.count) || 0}`,
      }, h('span', { class: 'dc-bar', style: `height:${((Number(p.count) || 0) / max) * 100}%` }));
    });
    return h('div', { class: 'dash-chart-time bars' + (hgt === 1 ? ' mini' : '') },
      h('span', { class: 'dc-plot', role: 'img', 'aria-label': `Bar chart: ${total} in the last 30 days` }, cols),
      dashChartAxis(points));
  }

  function dashBreakdownChart(items, style, hgt) {
    const rows = items.filter((i) => Number(i.count) > 0);
    if (!rows.length) return h('span', { class: 'dash-none' }, 'No data yet.');
    const total = rows.reduce((n, i) => n + (Number(i.count) || 0), 0);
    if (style === 'donut') {
      const R = 15.9155, CIRC = 2 * Math.PI * R;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'dash-chart-donut');
      svg.setAttribute('viewBox', '0 0 42 42');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `Donut chart of ${rows.length} groups, ${total} total`);
      const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      track.setAttribute('cx', '21'); track.setAttribute('cy', '21'); track.setAttribute('r', String(R));
      track.setAttribute('class', 'dash-donut-track');
      svg.append(track);
      let offset = 0;
      rows.forEach((it, i) => {
        const seg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        const len = (Number(it.count) / total) * CIRC;
        seg.setAttribute('cx', '21'); seg.setAttribute('cy', '21'); seg.setAttribute('r', String(R));
        seg.setAttribute('class', 'dash-donut-seg');
        seg.setAttribute('fill', 'none');
        seg.setAttribute('stroke', chartColor(it, i));
        seg.setAttribute('stroke-width', '7');
        seg.setAttribute('stroke-dasharray', `${len} ${CIRC - len}`);
        seg.setAttribute('stroke-dashoffset', String(-offset));
        const ttl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        ttl.textContent = `${it.name}: ${it.count}`;
        seg.append(ttl);
        svg.append(seg);
        offset += len;
      });
      const legend = h('div', { class: 'dash-donut-legend' }, rows.slice(0, hgt >= 3 ? 8 : 4).map((it, i) => h('span', { class: 'dl-row', title: `${it.name}: ${it.count}` },
        h('span', { class: 'dl-dot', style: `background:${chartColor(it, i)}` }), h('span', { class: 'dl-name' }, it.name), h('span', { class: 'dl-n' }, String(it.count)))));
      return h('div', { class: 'dash-chart-breakdown donut' + (hgt === 1 ? ' mini' : '') }, h('span', { class: 'dash-donut' }, svg), legend);
    }
    const list = rows.slice(0, hgt >= 3 ? 8 : hgt === 2 ? 5 : 3);
    const max = Math.max(...list.map((i) => Number(i.count) || 0), 1);
    return h('div', { class: 'dash-chart-breakdown bars' + (hgt === 1 ? ' mini' : '') }, list.map((it, i) => h('span', { class: 'db-row', title: `${it.name}: ${it.count}` },
      h('span', { class: 'db-name' }, it.name),
      h('span', { class: 'db-track' }, h('span', { class: 'db-fill', style: `width:${((Number(it.count) || 0) / max) * 100}%;background:${chartColor(it, i)}` })),
      h('span', { class: 'db-n' }, String(it.count)))));
  }

  function renderDashTile(tile, d, data, editing) {
    const m = dashTileModel(tile, data);
    const w = dashW(tile.w);
    const hgt = dashH(tile.h);
    const isChart = tile.type === 'chart';
    let bodyEl = null;
    if (isChart) {
      bodyEl = h('div', { class: 'dash-chart' },
        (m.missing || m.quiet)
          ? h('span', { class: 'dash-none' }, m.missing ? 'This chart is unavailable.' : 'No data yet.')
          : (m.chart === 'time' ? dashTimeChart(m.points, m.style, hgt) : dashBreakdownChart(m.items, m.style, hgt)));
    } else if (m.missing) {
      bodyEl = h('span', { class: 'dash-empty-tile' }, ico('warning'), 'This item is no longer available. Remove the tile or open Edit layout.');
    } else if (m.latest && m.latest.length) {
      bodyEl = h('div', { class: 'dash-latest' }, m.latest.slice(0, hgt >= 3 ? 8 : 5).map((b) => (m.cve ? dashCveRow(b, tile.ref, editing) : dashArtRow(b, editing))));
    } else if (hgt >= 2) {
      bodyEl = h('span', { class: 'dash-none' }, m.cve ? 'No matching CVEs.' : 'No articles yet.');
    }
    const main = h('div', { class: 'dash-tile-main' },
      h('div', { class: 'dash-tile-head' },
        h('span', { class: 'dash-tile-ico' }, ico(m.icon)),
        h('span', { class: 'dash-tile-title', title: m.title }, m.title),
        h('span', { class: 'dash-tile-kind' }, m.kind)),
      h('div', { class: 'dash-tile-metric' },
        h('b', null, typeof m.value === 'number' ? m.value.toLocaleString() : m.value),
        h('span', null, m.label),
        m.sub ? h('em', { class: m.error ? 'err' : '', title: m.error || m.sub }, m.sub) : null),
      bodyEl);
    const attrs = {
      class: 'dash-tile' + (isChart ? ' chart-tile' : '') + (editing ? ' edit' : '') + (m.missing ? ' missing' : ''),
      dataset: { id: tile.id, w: String(w), h: String(hgt), type: tile.type },
      style: `--w:${w};--w6:${dashW6(w)};--h:${hgt}` + (m.accent ? `;--tile-accent:${m.accent}` : ''),
    };
    if (!editing && m.go) {
      attrs.role = 'button';
      attrs.tabindex = '0';
      attrs['aria-label'] = `${m.title}: ${m.value} ${m.label}. Open`;
      attrs.onclick = () => m.go();
      attrs.onkeydown = (e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); m.go(); }
      };
    }
    const el = h('article', attrs, main);
    if (editing) {
      const widthSel = h('select', { 'aria-label': 'Width of ' + m.title, title: 'Tile width', onchange: (e) => setTileSize(d.id, tile.id, { w: Number(e.target.value) }) },
        Array.from({ length: DASH_W_MAX - DASH_W_MIN + 1 }, (_, i) => DASH_W_MIN + i).map((v) => h('option', { value: String(v), selected: w === v ? true : null }, DASH_W_LABELS[v] || `${v}/12`)));
      const heightSel = h('select', { 'aria-label': 'Height of ' + m.title, title: 'Tile height', onchange: (e) => setTileSize(d.id, tile.id, { h: Number(e.target.value) }) },
        Array.from({ length: DASH_H_MAX - DASH_H_MIN + 1 }, (_, i) => DASH_H_MIN + i).map((v) => h('option', { value: String(v), selected: hgt === v ? true : null }, DASH_H_LABELS[v] || `${v} rows`)));
      const grip = h('button', {
        type: 'button', class: 'dash-drag', title: 'Drag to rearrange. Arrow keys also move the tile.', 'aria-label': 'Drag to rearrange tile ' + m.title,
        onpointerdown: (e) => startTileDrag(e, d.id, tile.id),
        onkeydown: (e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault();
          const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
          if (shiftTile(d.id, tile.id, delta)) {
            state.dash.focusGrip = tile.id;
            renderDashboard();
          }
        },
      }, ico('grip'));
      el.append(h('div', { class: 'dash-tile-tools' },
        grip, widthSel, heightSel,
        h('button', { type: 'button', class: 'icon-btn', title: 'Remove tile', 'aria-label': 'Remove tile ' + m.title, onclick: () => removeTile(d.id, tile.id) }, ico('trash'))));
      const resizeHandle = (dir, axis, label) => h('button', {
        type: 'button', class: 'dash-resize ' + dir, dataset: { dir }, title: label, 'aria-label': label,
        onpointerdown: (e) => startTileResize(e, d.id, tile.id, dir),
        onkeydown: (e) => {
          const keys = axis === 'w' ? ['ArrowLeft', 'ArrowRight'] : axis === 'h' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
          if (!keys.includes(e.key)) return;
          e.preventDefault();
          const patch = {};
          if (e.key === 'ArrowLeft') patch.w = Math.max(DASH_W_MIN, w - 1);
          if (e.key === 'ArrowRight') patch.w = Math.min(DASH_W_MAX, w + 1);
          if (e.key === 'ArrowUp') patch.h = Math.max(DASH_H_MIN, hgt - 1);
          if (e.key === 'ArrowDown') patch.h = Math.min(DASH_H_MAX, hgt + 1);
          if (!Object.keys(patch).length) return;
          state.dash.focusResize = { id: tile.id, dir };
          setTileSize(d.id, tile.id, patch);
        },
      });
      el.append(h('div', { class: 'dash-resize-handles', 'aria-hidden': 'false' },
        resizeHandle('e', 'w', 'Resize width of ' + m.title),
        resizeHandle('s', 'h', 'Resize height of ' + m.title),
        resizeHandle('se', 'both', 'Resize ' + m.title)));
    }
    return el;
  }

  function renderCustomDashboard(d, data) {
    const tiles = Array.isArray(d.tiles) ? d.tiles : [];
    const editing = !!state.dash.editing;
    const header = h('div', { class: 'dash-head' },
      h('div', null,
        h('h1', null, d.name),
        h('p', { class: 'muted small' }, `${tiles.length} tile${tiles.length === 1 ? '' : 's'} · updated ${new Date().toLocaleTimeString()}`)),
      h('div', { class: 'dash-actions' },
        h('button', { type: 'button', class: 'btn', onclick: openDashTileModal }, ico('plus'), 'Add tile'),
        h('button', { type: 'button', class: 'btn' + (editing ? ' primary' : ''), 'aria-pressed': editing ? 'true' : 'false', onclick: () => { state.dash.editing = !state.dash.editing; renderDashboard(); } }, ico('sliders'), editing ? 'Done editing' : 'Edit layout'),
        h('button', { type: 'button', class: 'icon-btn', title: 'Rename dashboard', 'aria-label': 'Rename dashboard', onclick: renameDashboard }, ico('edit')),
        h('button', { type: 'button', class: 'icon-btn', title: 'Delete dashboard', 'aria-label': 'Delete dashboard', onclick: deleteDashboard }, ico('trash'))));
    let body;
    if (!tiles.length) {
      body = h('div', { class: 'dash-empty' },
        h('div', { class: 'dash-empty-ico' }, ico('grid')),
        h('h3', null, 'Build your own view'),
        h('p', { class: 'muted small' }, 'Add tiles for the folders, feeds, alerts, CVEs and custom charts you care about. Tiles snap to a 12-column grid - drag, resize or remove them whenever you like.'),
        h('button', { type: 'button', class: 'btn primary', onclick: openDashTileModal }, ico('plus'), 'Add your first tile'));
    } else {
      body = h('div', null,
        editing ? h('div', { class: 'dash-editbar' }, ico('grip'), h('span', null, 'Drag a tile by its handle to rearrange, or drag its right side, bottom side or corner to resize it. Arrow keys also move or resize a focused handle. Changes save automatically.')) : null,
        h('div', { class: 'dash-grid', 'aria-label': d.name + ' tiles' }, tiles.map((t) => renderDashTile(t, d, data, editing))));
    }
    return h('div', { class: 'dashboard custom-dashboard' }, dashTabs(), header, body);
  }

  function renderOverview(s) {
    const tile = (v, k, view) => h('div', { class: 'tile' + (view ? ' link' : ''), onclick: view ? () => setView(view) : null }, h('div', { class: 'v' }, v.toLocaleString()), h('div', { class: 'k' }, k));
    const hbars = (rows, onClick, cls) => {
      if (!rows.length) return h('p', { class: 'empty-note' }, 'Nothing yet.');
      const max = Math.max(...rows.map((r) => r.count), 1);
      return h('div', { class: 'hbars' }, rows.map((r) => h('div', { class: 'hbar ' + (cls || '') + (onClick ? ' link' : ''), title: `${r.name}: ${r.count}`, onclick: onClick ? () => onClick(r) : null },
        h('span', { class: 'name' }, r.name), h('span', { class: 'track' }, h('span', { class: 'fill' + (cls === 'sev-row' ? ' sev-' + r.name : ''), style: `width:${(r.count / max) * 100}%` + (r.color ? `;background:${r.color}` : '') })), h('span', { class: 'n' }, r.count))));
    };
    const maxDay = Math.max(...s.days.map((d) => d.count), 1);
    const cols = h('div', { class: 'cols', role: 'img', 'aria-label': 'Articles per day, last 14 days' }, s.days.map((d) => {
      const date = new Date(d.date + 'T12:00:00');
      const hPct = (d.count / maxDay) * 100;
      return h('div', { class: 'c', style: `--h:${hPct}%`, title: `${date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.count} articles, ${d.alerts} alerts` },
        h('span', { class: 'plot' },
          h('span', { class: 'val' }, d.count || ''),
          h('span', { class: 'bar' })),
        h('span', { class: 'lbl' }, date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })));
    }));
    const feedByTitle = (name) => state.feeds.find((f) => f.title === name);
    return h('div', { class: 'dashboard' },
      dashTabs(),
      h('h1', null, 'Dashboard'),
      h('p', { class: 'muted small' }, `${s.totals.feeds} sources · updated ${new Date().toLocaleTimeString()}`),
      !hasSubscriptions() ? h('div', { class: 'card wide dash-start' },
        h('h3', null, 'Start with a few sources'),
        h('p', { class: 'muted small' }, 'Your workspace is empty. Add a feed, bulk-paste URLs, browse the catalogue, or take the short tutorial.'),
        h('div', { class: 'row-start wrap' },
          h('button', { class: 'btn primary', onclick: () => openAdd('rss') }, ico('plus'), 'Add a feed'),
          h('button', { class: 'btn', onclick: () => openAdd('bulk') }, 'Bulk add URLs'),
          h('button', { class: 'btn', onclick: () => openAdd('catalog') }, 'Browse catalogue'),
          h('button', { class: 'btn', onclick: () => openTour(0) }, ico('cap'), 'Take the tour'))) : null,
      h('div', { class: 'tiles' },
        tile(s.totals.unread, 'Unread', { type: 'all' }),
        tile(s.totals.last24, 'Published in the last 24h'),
        tile(state.totals.alerts, 'Unread alerts', { type: 'alerts' }),
        tile(state.totals.starred, 'Starred', { type: 'starred' }),
        tile(state.totals.later, 'Read later', { type: 'later' }),
        tile(s.totals.analysed, 'AI-analysed'),
        tile(s.totals.hidden, 'Filtered out', { type: 'hidden' }),
        tile(s.totals.errors, 'Feeds with errors')),
      h('div', { class: 'cards' },
        h('div', { class: 'card wide' }, h('h3', null, 'Articles per day (last 14 days)'), cols),
        h('div', { class: 'card' }, h('h3', null, 'Top sources (7 days)'), hbars(s.sources, (r) => { const f = feedByTitle(r.name); if (f) setView({ type: 'feed', id: f.id }); })),
        h('div', { class: 'card' }, h('h3', null, 'Alerts'), hbars(s.keywords.map((r) => ({ ...r, color: alertColor(r.name) })), (r) => { $('#searchInput').value = ''; state.q = ''; setView({ type: 'alert', id: r.name }); })),
        h('div', { class: 'card' }, h('h3', null, 'AI severity'), s.totals.analysed ? hbars(s.severity, null, 'sev-row') : h('p', { class: 'empty-note' }, 'Analyse articles with AI to see severity here.')),
        h('div', { class: 'card' }, h('h3', null, 'Most-mentioned companies & products'), s.mentions.length ? hbars(s.mentions, (r) => { $('#searchInput').value = r.name; state.q = r.name; state.filter = 'all'; try { localStorage.setItem('sf-filter', 'all'); } catch (err) {} setView({ type: 'all' }); }) : h('p', { class: 'empty-note' }, 'Mentions come from AI analysis.')),
        h('div', { class: 'card' }, h('h3', null, 'Tags'), hbars(s.tags, (r) => setView({ type: 'tag', id: r.name }))),
        s.feedErrors.length ? h('div', { class: 'card' }, h('h3', null, 'Feeds with errors'),
          h('div', { class: 'hbars' }, s.feedErrors.map((e) => h('div', { class: 'hbar link', style: 'grid-template-columns:1fr', onclick: () => { const f = feedById(e.id); if (f) openEdit(f); } },
            h('span', { class: 'name' }, h('b', null, e.title), ' · ', h('span', { class: 'muted' }, e.error)))))) : null));
  }

  async function renderDashboard() {
    const pane = $('#readerPane');
    if (state.dash.currentId !== 'overview' && !currentDashboard()) {
      state.dash.currentId = 'overview';
      state.dash.editing = false;
    }
    const token = (state.dash.renderToken = (state.dash.renderToken || 0) + 1);
    const cur = currentDashboard();
    pane.replaceChildren(h('div', { class: 'dashboard' + (cur ? ' custom-dashboard' : '') },
      dashTabs(),
      h('div', { class: 'ai-loading' }, h('span', { class: 'spinner' }), 'Loading dashboard.')));
    const finish = (el) => {
      if (state.view.type !== 'dashboard' || state.dash.renderToken !== token) return;
      pane.replaceChildren(el);
      pane.scrollTop = 0;
      const focusId = state.dash.focusGrip;
      state.dash.focusGrip = null;
      if (focusId) {
        const btn = pane.querySelector(`.dash-tile[data-id="${CSS.escape(focusId)}"] .dash-drag`);
        if (btn) btn.focus();
      }
      const fr = state.dash.focusResize;
      state.dash.focusResize = null;
      if (fr) {
        const btn = pane.querySelector(`.dash-tile[data-id="${CSS.escape(fr.id)}"] .dash-resize[data-dir="${fr.dir}"]`);
        if (btn) btn.focus();
      }
    };
    if (!cur) {
      let s;
      try { s = await api('GET', '/api/stats'); } catch (e) { return toast(e.message, true); }
      finish(renderOverview(s));
      return;
    }
    let data;
    try { data = await api('GET', '/api/dashboard-data'); } catch (e) { return toast(e.message, true); }
    state.dash.data = data;
    if (state.dash.currentId !== cur.id) return;
    finish(renderCustomDashboard(cur, data));
  }

  // Wire the add-tile modal once.
  $('#dashTileType').addEventListener('change', populateDashTileRefs);
  $('#dashTileCancel').addEventListener('click', () => $('#dashTileModal').classList.add('hidden'));
  $('#dashTileForm').addEventListener('submit', (e) => { e.preventDefault(); addTileFromModal(); });

  // ---------- Article intelligence ----------
  let intelReq = 0;
  async function loadIntelligence() {
    const my = ++intelReq;
    state.intel.loading = true;
    try {
      const d = await api('GET', '/api/intelligence');
      if (my !== intelReq) return;
      state.intel.data = d;
      state.intel.error = null;
    } catch (e) {
      if (my !== intelReq) return;
      state.intel.error = e.message;
    }
    state.intel.loading = false;
    renderSidebar();
    if (state.view.type === 'intelligence' && !state.intel.articleId) renderIntelligence();
  }

  let intelActiveToken = null;
  async function generateIntelligence(forceNano = false, animateMorph = false, token = null) {
    if (state.intel.generating) return;
    const activeToken = token || makeCancelToken();
    intelActiveToken = activeToken;
    state.intel.generating = true;
    state.intel.generatingNano = !!forceNano;
    state.intel.generateError = null;
    const done = () => { state.intel.generating = false; state.intel.generatingNano = false; if (intelActiveToken === activeToken) intelActiveToken = null; };
    // Let the Nano button's CSS morph play before the view re-renders.
    if (forceNano && animateMorph) await new Promise((r) => setTimeout(r, 260));
    if (activeToken.cancelled) { done(); if (state.view.type === 'intelligence') renderIntelligence(); return; }
    renderIntelligence(true);
    try {
      const r = await (forceNano ? apiNano : api)('POST', '/api/intelligence/generate', {}, { signal: activeToken.signal });
      state.intel.data = r;
      state.intel.error = null;
      done();
      renderSidebar();
      if (state.view.type === 'intelligence' && !state.intel.articleId) renderIntelligence(true);
      if (state.view.type === 'intelligence' && !state.intel.articleId) popExplosion($('#intelGenerateNanoBtn') || $('#intelGenerateBtn'));
      toast(`Article intelligence updated: ${r.storyCount || 0} combined ${r.storyCount === 1 ? 'story' : 'stories'}`);
    } catch (e) {
      done();
      if (isCancelledError(e)) { if (state.view.type === 'intelligence') renderIntelligence(); return; }
      state.intel.generateError = e.message;
      if (state.view.type === 'intelligence') renderIntelligence();
      toast(e.message, true);
    }
  }

  function intelFreqLabel(sc) {
    const c = sc || {};
    let base;
    if (c.frequency === 'custom') {
      const h = Math.min(720, Math.max(1, Math.round(Number(c.customHours) || 24)));
      base = `every ${h} ${h === 1 ? 'hour' : 'hours'}`;
    } else {
      base = ({ '6h': 'every 6 hours', '12h': 'every 12 hours', daily: 'daily', '2d': 'every 2 days', weekly: 'weekly' })[c.frequency] || 'daily';
    }
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(c.time || '')) ? c.time : '08:00';
    return `${base} at ${time}`;
  }

  function intelStoryCard(s) {
    const members = s.articles || [];
    const count = s.articleCount || members.length;
    const open = state.intel.expanded.has(s.id);
    const panelId = 'intelArts_' + s.id;
    const toggleLabel = (isOpen) => `${isOpen ? 'Hide' : 'Show'} ${count} source ${count === 1 ? 'article' : 'articles'}`;
    const panel = h('div', { class: 'intel-arts', id: panelId, hidden: !open ? true : null }, members.map((a) => {
      const meta = [a.feedTitle || '', a.published ? ago(a.published) + ' ago' : ''].filter(Boolean).join(' \u00b7 ');
      return h('button', {
        type: 'button', class: 'intel-art' + (a.read ? ' read' : ''),
        title: 'Open: ' + (a.title || ''),
        onclick: () => {
          const pane = $('#readerPane');
          state.intel.scroll = pane ? pane.scrollTop : 0;
          state.intel.articleId = a.id;
          openArticle(a.id);
        },
      },
        h('span', { class: 'intel-art-main' },
          h('span', { class: 'intel-art-title' }, a.title || 'Untitled'),
          h('span', { class: 'intel-art-meta' }, meta)),
        a.severity ? h('span', { class: 'badge sev-' + a.severity }, a.severity) : null,
        a.matches && a.matches.length ? h('span', { class: 'intel-art-flag', title: 'Alert: ' + a.matches.join(', '), 'aria-label': 'Triggered alert: ' + a.matches.join(', ') }, ico('flag')) : null);
    }));
    const toggle = h('button', {
      type: 'button', class: 'intel-toggle' + (open ? ' open' : ''),
      'aria-expanded': open ? 'true' : 'false', 'aria-controls': panelId,
      onclick: () => {
        const next = !state.intel.expanded.has(s.id);
        if (next) state.intel.expanded.add(s.id); else state.intel.expanded.delete(s.id);
        toggle.setAttribute('aria-expanded', next ? 'true' : 'false');
        toggle.classList.toggle('open', next);
        toggle.querySelector('.intel-toggle-label').textContent = toggleLabel(next);
        panel.hidden = !next;
      },
    }, ico('chevron-down'), h('span', { class: 'intel-toggle-label' }, toggleLabel(open)));
    return h('section', { class: 'intel-story', 'aria-labelledby': 'intelStory_' + s.id, 'data-story': s.id },
      h('div', { class: 'intel-story-head' },
        h('h2', { id: 'intelStory_' + s.id }, s.title),
        h('div', { class: 'intel-story-meta' },
          h('span', { class: 'badge intel-count' }, ico('sparkle'), `${count} ${count === 1 ? 'article' : 'articles'}`),
          s.newest ? h('span', { class: 'muted small' }, ago(s.newest) + ' ago') : null)),
      s.alerts && s.alerts.length ? h('div', { class: 'intel-alerts' }, alertBadges(s.alerts)) : null,
      s.summary ? h('p', { class: 'intel-summary' }, s.summary) : null,
      toggle, panel);
  }

  function renderIntelligence(resetScroll) {
    if (state.view.type !== 'intelligence' || state.intel.articleId) return;
    const pane = $('#readerPane');
    const top = resetScroll ? 0 : pane.scrollTop;
    const d = state.intel.data;
    if (!d && state.intel.loading) {
      pane.replaceChildren(h('div', { class: 'dashboard intel-dashboard' },
        h('div', { class: 'ai-loading' }, h('span', { class: 'spinner' }), 'Loading Article intelligence.')));
      return;
    }
    if (!d && state.intel.error) {
      pane.replaceChildren(h('div', { class: 'dashboard intel-dashboard' },
        h('div', { class: 'dash-head' }, h('div', null, h('h1', null, 'Article intelligence'))),
        h('p', { class: 'err-text' }, state.intel.error),
        h('button', { type: 'button', class: 'btn', onclick: () => loadIntelligence() }, ico('refresh'), 'Try again')));
      return;
    }
    const data = d || { stories: [], storyCount: 0, articleCount: 0, totalArticles: 0, newArticles: 0, aiEnabled: false, aiReady: false };
    const stories = data.stories || [];
    const generating = state.intel.generating;
    const generatingNano = !!state.intel.generatingNano && generating;
    const canGenerate = !!data.aiReady && !!data.totalArticles && !generating;
    const canGenerateNano = !!data.aiEnabled && !!data.totalArticles && !generating && !!window.sfNano;
    const genLabel = generating ? 'Generating\u2026' : (stories.length ? 'Regenerate headlines' : 'Generate headlines');
    const intelNanoBtn = (id = 'intelGenerateNanoBtn') => {
      const b = nanoGenerateButton({
        id,
        title: 'Generate Article intelligence with Gemini Nano',
        disabled: () => state.intel.generating || !canGenerateNano,
        run: (btn, token) => generateIntelligence(true, true, token),
      });
      if (generatingNano) { b.classList.add('generating'); b.setAttribute('aria-busy', 'true'); }
      return b;
    };
    const whyDisabled = !data.totalArticles
      ? 'Articles will appear here once your feeds have fetched them.'
      : !data.aiReady
        ? (data.aiEnabled === false ? 'AI features are disabled. Enable them in Settings \u2192 AI.' : 'AI is not configured. Add a provider in Settings \u2192 AI.')
        : '';
    const meta = [];
    if (data.cached && data.at) meta.push(`Generated ${ago(data.at)} ago (${new Date(data.at).toLocaleString()})`);
    if (data.cached && data.model) meta.push(`by "${data.model}"${data.providerLabel ? ` (${data.providerLabel})` : ''}`);
    if (data.cached) meta.push(`${data.articleCount || 0} of ${data.totalArticles || 0} articles grouped into ${stories.length} ${stories.length === 1 ? 'story' : 'stories'}`);
    if (data.schedule && data.schedule.enabled) meta.push(`Auto headlines ${intelFreqLabel(data.schedule)}${data.schedule.nextRunAt ? `, next ${new Date(data.schedule.nextRunAt).toLocaleString()}` : ''}`);
    const head = h('div', { class: 'dash-head' },
      h('div', null,
        h('h1', null, 'Article intelligence'),
        h('p', { class: 'muted small', style: 'margin:2px 0 0' }, 'AI-combined headlines for similar articles and alerts from All articles.')),
      h('div', { class: 'dash-actions' },
        h('button', { type: 'button', class: 'btn primary' + (generating && !generatingNano ? ' busy ai-busy' : ''), id: 'intelGenerateBtn', disabled: !canGenerate, 'aria-busy': generating && !generatingNano ? 'true' : null, onclick: () => generateIntelligence(false, false, makeCancelToken()) },
          ico('sparkle'), genLabel),
        intelNanoBtn(),
        generating ? h('button', { type: 'button', class: 'btn small cancel-ai-btn', title: 'Cancel Article intelligence generation', onclick: () => { if (intelActiveToken) intelActiveToken.cancel(); } }, ico('close'), 'Cancel') : null));
    const status = [];
    if (meta.length) status.push(h('p', { class: 'intel-meta muted small' }, meta.join(' \u00b7 ')));
    if (data.cached && data.newArticles > 0) status.push(h('p', { class: 'intel-new' }, ico('refresh'), `${data.newArticles} new ${data.newArticles === 1 ? 'article' : 'articles'} since these headlines were generated. Regenerate to include them.`));
    if (whyDisabled) status.push(h('p', { class: 'intel-note muted small' }, whyDisabled));
    if (state.intel.generateError) status.push(h('p', { class: 'err-text' }, state.intel.generateError));

    let body;
    if (generating && !stories.length) {
      body = h('div', { class: 'intel-empty' }, aiLoading(`Generating combined headlines with ${generatingNano ? onDeviceModelText : currentModelText()}. This can take a minute.`));
    } else if (!stories.length) {
      body = h('div', { class: 'intel-empty' },
        h('div', { class: 'dash-empty-ico' }, ico('sparkle')),
        h('h3', null, data.totalArticles ? 'No headlines generated yet' : 'No articles to group yet'),
        h('p', { class: 'muted' }, data.totalArticles
          ? `Article intelligence groups similar items from All articles (${data.totalArticles} available) and asks AI for one combined title and summary per group.`
          : 'Once your feeds fetch articles, they will appear in All articles and can be combined here.'),
        (canGenerate || canGenerateNano) ? h('div', { class: 'row-start', style: 'justify-content:center;gap:8px;flex-wrap:wrap' },
          canGenerate ? h('button', { type: 'button', class: 'btn primary', onclick: () => generateIntelligence(false, false, makeCancelToken()) }, ico('sparkle'), 'Generate headlines') : null,
          canGenerateNano ? intelNanoBtn('intelEmptyNanoBtn') : null) : null);
    } else {
      body = h('div', { class: 'intel-stories' + (generating ? ' is-busy' : ''), 'aria-busy': generating ? 'true' : null },
        generating ? h('div', { class: 'intel-working' }, h('span', { class: 'spinner' }), h('span', { class: 'ai-shimmer' }, `Regenerating with ${generatingNano ? onDeviceModelText : currentModelText()}\u2026${generatingNano || (window.sfNano && window.sfNano.active()) ? ' This could take a while...' : ''}`),
          h('button', { type: 'button', class: 'btn small cancel-ai-btn', style: 'margin-left:auto', onclick: () => { if (intelActiveToken) intelActiveToken.cancel(); } }, ico('close'), 'Cancel')) : null,
        stories.map(intelStoryCard));
    }
    pane.replaceChildren(h('div', { class: 'dashboard intel-dashboard' }, head, ...status, body));
    pane.scrollTop = top;
  }

  // ---------- navigation ----------
  function setView(v) {
    const prev = state.view.type;
    if (v.type === 'saved') {
      const s = savedById(v.id);
      if (!s) { toast('That saved search no longer exists.', true); v = { type: 'all' }; }
      else applySavedState(s);
    }
    if ((v.type === 'cves' || v.type === 'cve-dashboard') && !state.cves.enabled) {
      toast('The CVE tracker is turned off. Turn it on in Settings → General.', true);
      v = { type: 'all' };
    }
    state.view = v;
    state.selectedId = null;
    state.current = null;
    if (v.type !== 'cves') state.cves.current = null;
    stopSpeech();
    document.body.classList.remove('nav-open');
    root.classList.toggle('dash', v.type === 'dashboard' || v.type === 'cve-dashboard' || v.type === 'intelligence');
    renderSidebar();
    if (v.type === 'dashboard') {
      document.body.classList.add('reading');
      try { history.replaceState(null, '', '#dashboard'); } catch (e) {}
      return renderDashboard();
    }
    if (v.type === 'cve-dashboard') {
      document.body.classList.add('reading');
      try { history.replaceState(null, '', '#cve-dashboard'); } catch (e) {}
      return renderCveDashboard();
    }
    if (v.type === 'intelligence') {
      document.body.classList.add('reading');
      try { history.replaceState(null, '', '#intelligence'); } catch (e) {}
      state.intel.articleId = null;
      state.intel.generateError = null;
      state.intel.expanded = new Set();
      const pane = $('#readerPane');
      if (pane) pane.scrollTop = 0;
      renderIntelligence();
      loadIntelligence().catch(() => {});
      return;
    }
    document.body.classList.remove('reading');
    try { history.replaceState(null, '', v.type === 'saved' ? '#saved/' + encodeURIComponent(v.id) : location.pathname); } catch (e) {}
    if (v.type === 'cves') {
      if (!['cves', 'cve-dashboard'].includes(prev) && !v.keepQ) { state.q = ''; const si = $('#searchInput'); if (si) si.value = ''; }
      $('#readerPane').replaceChildren(cveEmptyReader());
      $('#articleList').scrollTop = 0;
      syncCveControls();
      return loadCves();
    }
    $('#readerPane').replaceChildren(emptyReader);
    $('#articleList').scrollTop = 0;
    loadArticles();
  }

  async function reloadAll() {
    await loadFeeds();
    if ((state.view.type === 'cves' || state.view.type === 'cve-dashboard') && !state.cves.enabled) return setView({ type: 'all' });
    if (state.view.type === 'dashboard') renderDashboard();
    else if (state.view.type === 'cve-dashboard') renderCveDashboard();
    else if (state.view.type === 'intelligence') loadIntelligence().catch(() => {});
    else if (state.view.type === 'cves') loadCves();
    else await loadArticles();
  }

  function move(dir) {
    if (!state.items.length || ['dashboard', 'cves', 'cve-dashboard', 'intelligence'].includes(state.view.type)) return;
    let i = state.items.findIndex((x) => x.id === state.selectedId);
    i = i === -1 ? 0 : Math.min(state.items.length - 1, Math.max(0, i + dir));
    openArticle(state.items[i].id);
    const el = $(`.art[data-id="${CSS.escape(state.items[i].id)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  // ---------- modals ----------
  function playMobileSlide(modalSel) {
    if (!(window.matchMedia && window.matchMedia('(max-width: 820px)').matches)) return;
    const card = $(modalSel + ' .modal-card');
    if (!card) return;
    card.classList.remove('slide-in');
    void card.offsetWidth;
    requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('slide-in')));
  }
  function openModal(id) {
    $(id).classList.remove('hidden');
    // Do not auto-focus fields in Settings: on phones focus opens the keyboard and resizes
    // the viewport mid-slide (and General's first fields are numeric inputs).
    if (id === '#settingsModal') return;
    const f = $(id + ' .pane.on input:not([readonly]):not([type=checkbox]), ' + id + ' form > label > input');
    if (f) setTimeout(() => f.focus({ preventScroll: true }), 30);
  }
  function closeModal(el) { el.closest('.modal').classList.add('hidden'); }
  $$('.modal').forEach((m) => {
    m.addEventListener('mousedown', (e) => { if (e.target === m) m.classList.add('hidden'); });
    $$('.close', m).forEach((b) => b.addEventListener('click', () => closeModal(b)));
  });
  $$('.tabs').forEach((tabs) => {
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]'); if (!b) return;
      const card = tabs.closest('.modal-card');
      $$('button', tabs).forEach((x) => x.classList.toggle('on', x === b));
      $$('[data-pane]', card).forEach((p) => p.classList.toggle('on', p.dataset.pane === b.dataset.tab));
      if (b.dataset.tab === 'catalog') loadCatalog();
      if (['auth', 'team', 'notifications'].includes(b.dataset.tab)) loadTeam();
      if (card.querySelector('#addBuilderForm')) card.classList.toggle('builder-tab', b.dataset.tab === 'builder');
      if (b.dataset.tab === 'builder') { const body = card.querySelector('.modal-body'); if (body) body.scrollTop = 0; }
      const sf = card.querySelector('#settingsForm');
      if (sf) {
        sf.classList.toggle('team-tab', b.dataset.tab === 'team');
        sf.classList.toggle('auth-tab', b.dataset.tab === 'auth');
      }
    });
  });
  const selectTab = (modal, tab) => { const b = $(`${modal} .tabs button[data-tab="${tab}"]`); if (b) b.click(); };

  function fillLocales() {
    const opts = () => state.locales.map((l) => h('option', { value: l }, l));
    $('#localeSel').replaceChildren(...opts());
    $('#defLocaleSel').replaceChildren(...opts());
    if (state.settings) { $('#localeSel').value = state.settings.searchLocale; $('#defLocaleSel').value = state.settings.searchLocale; }
  }

  const ADD_DEFAULT_FOLDER = { addRssForm: '', addBuilderForm: 'Web feeds', addSearchForm: 'Searches', addSocialForm: 'Social', addMonitorForm: 'Monitored pages' };
  function syncBulkFolder(focus) {
    const sel = $('#bulkFolder'), wrap = $('#bulkNewFolderWrap'), inp = $('#bulkNewFolder');
    if (!sel) return;
    const isNew = sel.value === '__new__';
    wrap.classList.toggle('hidden', !isNew);
    if (isNew && focus) inp.focus();
  }
  function fillBulkFolders(category) {
    const sel = $('#bulkFolder'), inp = $('#bulkNewFolder');
    if (!sel) return;
    const cats = categories().filter((c) => c !== 'Saved');
    sel.replaceChildren(
      h('option', { value: '' }, 'No folder (Uncategorized)'),
      ...cats.map((c) => h('option', { value: c }, c)),
      h('option', { value: '__new__' }, 'New folder…'),
    );
    inp.value = '';
    if (category && cats.includes(category)) sel.value = category;
    else if (category) { sel.value = '__new__'; inp.value = category; }
    else sel.value = '';
    syncBulkFolder(false);
  }
  const QUICK_ADD_ACTIONS = [
    { id: 'find', label: 'Search content', icon: 'search' },
    { id: 'rss', label: 'Add feed', icon: 'plus' },
    { id: 'builder', label: 'Web feed builder', icon: 'newspaper' },
    { id: 'search', label: 'News search', icon: 'search' },
    { id: 'save', label: 'Save page', icon: 'bookmark' },
    { id: 'monitor', label: 'Monitor page', icon: 'eye' },
    { id: 'social', label: 'Social & video', icon: 'users' },
    { id: 'bulk', label: 'Bulk add URLs', icon: 'download' },
    { id: 'catalog', label: 'Catalogue', icon: 'books' },
    { id: 'opml', label: 'Import OPML', icon: 'download' },
  ];
  function applyQuickAdd() {
    const fab = $('#quickAddFab');
    if (!fab) return;
    const q = (state.settings && state.settings.quickAdd) || {};
    const action = QUICK_ADD_ACTIONS.find((a) => a.id === q.action) || QUICK_ADD_ACTIONS[0];
    const enabled = q.enabled !== false;
    fab.dataset.action = action.id;
    fab.classList.toggle('hidden', !enabled);
    const label = action.id === 'find' ? action.label : 'Quick add: ' + action.label;
    fab.title = label;
    fab.setAttribute('aria-label', label);
    const use = fab.querySelector('use');
    if (use) use.setAttribute('href', '#i-' + action.icon);
    root.classList.toggle('has-fab', enabled);
  }
  function openContentSearch() {
    closeReader();
    document.body.classList.remove('nav-open');
    const input = $('#searchInput');
    if (!input) return;
    const visible = !!(input.offsetWidth || input.offsetHeight || input.getClientRects().length) && getComputedStyle(input).visibility !== 'hidden';
    if (!visible) { openPalette(); return; }
    if (['dashboard', 'cve-dashboard', 'intelligence', 'cves'].includes(state.view.type)) {
      state.q = '';
      input.value = '';
      setView({ type: 'all' });
    }
    input.focus();
    input.select();
  }
  function openAdd(tab, category) {
    fillLocales();
    for (const [id, def] of Object.entries(ADD_DEFAULT_FOLDER)) { const inp = $(`#${id} [name=category]`); if (inp) inp.value = category || def; }
    fillBulkFolders(category);
    const modal = $('#addModal');
    if (tab === 'builder') builderReset();
    openModal('#addModal');
    selectTab('#addModal', tab || 'rss');
    modal.scrollTop = 0;
    if (tab === 'bulk') setTimeout(() => { if (!modal.classList.contains('hidden')) $('#bulkUrls').focus({ preventScroll: true }); }, 40);
    if (tab === 'builder') setTimeout(() => { if (!modal.classList.contains('hidden') && !$('#builderUrl').value.trim()) $('#builderUrl').focus({ preventScroll: true }); }, 40);
    if (category) $('#addTitle').textContent = `Add to “${category}”`; else $('#addTitle').textContent = 'Add source';
  }

  async function loadCatalog() {
    const list = await api('GET', '/api/catalog');
    $('#catalogList').replaceChildren(...list.map((c) => {
      const cb = h('input', { type: 'checkbox', checked: c.subscribed, disabled: c.subscribed });
      cb.addEventListener('change', async () => {
        cb.disabled = true;
        try { await api('POST', '/api/feeds', c); toast('Subscribed to ' + c.title); reloadAll(); }
        catch (e) { cb.checked = false; cb.disabled = false; toast(e.message, true); }
      });
      return h('label', { class: 'check' }, cb, c.title, h('span', { class: 'cat-tag' }, c.category));
    }));
  }

  function formHandler(sel, fn) {
    $(sel).addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      await busy(e.submitter, async () => {
        try { await fn(fd, e.target); } catch (err) { toast(err.message, true); }
      });
    });
  }
  const authOf = (fd) => (fd.authUser ? { user: fd.authUser, pass: fd.authPass || '' } : undefined);

  formHandler('#addRssForm', async (fd, form) => {
    const f = await api('POST', '/api/feeds', { url: fd.url, title: fd.title, category: fd.category, auth: authOf(fd) });
    toast('Added ' + f.title); form.reset(); closeModal(form);
    await loadFeeds(); setView({ type: 'feed', id: f.id });
  });
  formHandler('#addSearchForm', async (fd, form) => {
    const f = await api('POST', '/api/searches', fd);
    toast('Search feed created'); form.reset(); closeModal(form);
    await loadFeeds(); setView({ type: 'feed', id: f.id });
  });
  formHandler('#addSocialForm', async (fd, form) => {
    const f = await api('POST', '/api/social', fd);
    toast('Following ' + f.title); form.value.value = ''; closeModal(form);
    await loadFeeds(); setView({ type: 'feed', id: f.id });
  });
  formHandler('#addMonitorForm', async (fd, form) => {
    const f = await api('POST', '/api/monitors', { url: fd.url, title: fd.title, category: fd.category, watch: fd.watch, auth: authOf(fd) });
    toast(`Monitoring ${f.title}. You'll get an article when it changes.`); form.reset(); closeModal(form);
    await loadFeeds();
  });
  formHandler('#savePageForm', async (fd, form) => {
    const r = await api('POST', '/api/saved', { url: fd.url });
    toast('Saved: ' + r.title); form.reset(); closeModal(form);
    await loadFeeds(); setView({ type: 'later' }); openArticle(r.id);
  });
  formHandler('#opmlForm', async (fd, form) => {
    const file = form.file.files[0];
    const text = file ? await file.text() : form.text.value.trim();
    if (!text) throw new Error('Choose a file or paste OPML');
    const r = await api('POST', '/api/opml', { text });
    toast(`Imported ${r.added} of ${r.found} feeds. Fetching now…`); form.reset(); closeModal(form);
    await loadFeeds(); setTimeout(reloadAll, 8000);
  });

  // ---------- web feed builder (click page elements to create a feed) ----------
  const BUILDER_CSS = `
    :host { display: block; }
    .sf-page { margin: 0; padding: 12px 14px 18px; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #16181d; background: #fff; }
    .sf-page, .sf-page * { box-sizing: border-box; cursor: crosshair; }
    .sf-page img { max-width: 100%; height: auto; }
    .sf-page a { color: #1d4ed8; text-decoration: underline; }
    .sf-page h1, .sf-page h2, .sf-page h3 { line-height: 1.25; margin: 0 0 8px; }
    .sf-page table { border-collapse: collapse; max-width: 100%; }
    .sf-page td, .sf-page th { border: 1px solid #d7dae0; padding: 4px 6px; }
    .sf-page .sf-hover { outline: 2px solid #2563eb !important; outline-offset: 2px !important; background-color: rgba(37, 99, 235, .10) !important; cursor: pointer !important; }
    .sf-page .sf-sel { outline: 2px solid #d97706 !important; outline-offset: 2px !important; background-color: rgba(245, 158, 11, .16) !important; }
    .sf-page .sf-hover.sf-sel { outline-color: #d97706 !important; }
  `;
  const builder = {
    page: null, auth: null, loadedInput: '', mode: 'items', pick: null, lastClick: null,
    preview: null, previewOk: false, reqId: 0, root: null, hoverNodes: [], hoverTarget: null, hoverRaf: 0,
  };

  function builderStatus(text, isErr) {
    const el = $('#builderStatus');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('err', !!isErr);
  }
  function builderModeHint() {
    const el = $('#builderModeHint');
    if (!el) return;
    if (builder.mode === 'changes') el.textContent = 'Click the part of the page to watch. A new article is created whenever its text changes.';
    else if (builder.pick) {
      el.textContent = builder.pick.count > 1
        ? `${builder.pick.count} repeating elements selected. Click another element to change the selection.`
        : '1 element selected. Tip: click an article card, list row or headline that repeats on the page.';
    } else el.textContent = 'Click a repeating element - such as an article card, list row or headline - in the page preview.';
  }
  function builderSyncControls() {
    const loaded = !!builder.page;
    const url = $('#builderUrl') ? $('#builderUrl').value.trim() : '';
    const stale = loaded && url !== builder.loadedInput;
    const ok = loaded && !stale && !!builder.pick && builder.previewOk;
    const submit = $('#builderSubmit');
    if (submit) {
      submit.disabled = !ok;
      submit.textContent = builder.mode === 'changes' ? 'Start monitoring' : 'Create web feed';
    }
    $$('.builder-modes .btn').forEach((b) => {
      const on = b.dataset.bmode === builder.mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    builderModeHint();
  }
  function builderClearPreview(message) {
    builder.preview = null;
    builder.previewOk = false;
    const out = $('#builderPreview');
    if (out) out.replaceChildren(h('p', { class: 'muted small' }, message || 'Click an element in the page preview to see the feed it would create.'));
    const info = $('#builderPreviewInfo');
    if (info) info.textContent = '';
    builderSyncControls();
  }
  function builderRenderPreview(r) {
    const out = $('#builderPreview'), info = $('#builderPreviewInfo');
    if (!out) return;
    if (r.mode === 'changes') {
      if (info) info.textContent = `${r.lineCount} line${r.lineCount === 1 ? '' : 's'} watched`;
      const lines = String(r.text || '').split('\n').filter(Boolean);
      out.replaceChildren(
        h('p', { class: 'muted small builder-lead' }, `Watching this area on ${r.url}. A new article is created whenever its text changes${r.lineCount ? '' : ' (the area is currently empty)'}.`),
        h('pre', { class: 'builder-watchtext' }, lines.slice(0, 40).join('\n') || '(no text in this area)'));
      builder.preview = r;
      builder.previewOk = true;
      builderSyncControls();
      return;
    }
    const items = r.items || [];
    if (info) info.textContent = `${r.total > items.length ? `First ${items.length} of ${r.total}` : `${items.length}`} item${items.length === 1 ? '' : 's'}`;
    let host = '';
    try { host = new URL(r.url).hostname; } catch (e) {}
    const rows = items.map((it) => {
      let linkHost = '';
      try { linkHost = new URL(it.link).hostname; } catch (e) {}
      return h('div', { class: 'builder-item' },
        it.image ? h('img', { class: 'builder-item-img', src: it.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
        h('div', { class: 'builder-item-main' },
          h('a', { class: 'builder-item-title', href: it.link, target: '_blank', rel: 'noopener noreferrer' }, it.title),
          it.summary ? h('p', { class: 'builder-item-sum' }, it.summary) : null,
          h('div', { class: 'builder-item-meta muted small' },
            [it.published ? new Date(it.published).toLocaleString() : 'Dated when first seen', linkHost && linkHost !== host ? linkHost : ''].filter(Boolean).join(' · '))));
    });
    out.replaceChildren(
      h('p', { class: 'muted small builder-lead' }, `Live preview from ${host || r.url}.${r.total > items.length ? ` Showing the first ${items.length} of ${r.total} items.` : ''} New items are added whenever the page changes.`),
      ...(rows.length ? rows : [h('p', { class: 'muted small' }, 'No items matched this selection.')]));
    builder.preview = r;
    builder.previewOk = rows.length > 0;
    builderSyncControls();
  }

  // CSS selector helpers. Selectors are computed against the cleaned page (shadow DOM)
  // and re-run on the same cleaned HTML on the server, so they always match.
  function builderSeg(el) {
    const tag = el.tagName.toLowerCase();
    const classes = [...el.classList].filter((c) => /^[A-Za-z_][\w-]*$/.test(c) && !c.startsWith('sf-')).slice(0, 4);
    return tag + classes.map((c) => '.' + CSS.escape(c)).join('');
  }
  function builderNthSeg(el) {
    let n = 1;
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) n++;
    return `${builderSeg(el)}:nth-of-type(${n})`;
  }
  function builderUniquePath(el, root) {
    const parts = [];
    let cur = el;
    while (cur && cur !== root && cur.nodeType === 1) {
      const id = cur.getAttribute('id');
      if (id && /^[A-Za-z][\w-]*$/.test(id)) {
        try { if (root.querySelectorAll('#' + CSS.escape(id)).length === 1) { parts.unshift('#' + CSS.escape(id)); break; } } catch (e) {}
      }
      parts.unshift(builderNthSeg(cur));
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }
  const builderSig = (x) => x.tagName + '|' + [...x.classList].filter((c) => !c.startsWith('sf-')).sort().join('.');
  function builderSiblings(el, root) {
    const parent = el.parentElement;
    if (!parent || el === root) return [el];
    const want = builderSig(el);
    return [...parent.children].filter((x) => builderSig(x) === want);
  }
  function builderCandidate(clicked, root, mode) {
    if (mode === 'changes') return { selector: builderUniquePath(clicked, root), count: 1, nodes: [clicked] };
    let cur = clicked;
    for (let depth = 0; cur && cur !== root && cur.nodeType === 1 && depth < 9; depth++, cur = cur.parentElement) {
      const parent = cur.parentElement;
      if (parent) {
        const sibs = builderSiblings(cur, root);
        if (sibs.length >= 2 && sibs.length <= 150) {
          const sel = (parent === root ? '' : builderUniquePath(parent, root) + ' > ') + builderSeg(cur);
          let matched = [];
          try { matched = [...root.querySelectorAll(sel)]; } catch (e) {}
          if (matched.length >= 2 && matched.length <= 200 && matched.includes(cur)) return { selector: sel, count: matched.length, nodes: matched };
        }
      }
      if (depth <= 2) {
        const groups = new Map();
        for (const ch of cur.children) {
          const s = builderSig(ch);
          if (!groups.has(s)) groups.set(s, []);
          groups.get(s).push(ch);
        }
        let best = null;
        for (const arr of groups.values()) if (arr.length >= 2 && (!best || arr.length > best.length)) best = arr;
        if (best && best.length >= 2 && best.length <= 150) {
          const sel = builderUniquePath(cur, root) + ' > ' + builderSeg(best[0]);
          let matched = [];
          try { matched = [...root.querySelectorAll(sel)]; } catch (e) {}
          if (matched.length >= 2 && matched.length <= 200) return { selector: sel, count: matched.length, nodes: matched };
        }
      }
    }
    return { selector: builderUniquePath(clicked, root), count: 1, nodes: [clicked] };
  }
  function builderEnsureShadow() {
    const host = $('#builderFrame');
    const sh = host.shadowRoot || host.attachShadow({ mode: 'open' });
    if (!sh.__sfWired) {
      sh.__sfWired = true;
      sh.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!builder.root) return;
        const t = e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
        if (!t || !builder.root.contains(t)) return;
        builder.lastClick = t;
        builderApplySelection(t);
      }, true);
      sh.addEventListener('mousemove', (e) => {
        if (!builder.root || builder.hoverRaf) return;
        const t = e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
        if (!t || !builder.root.contains(t) || t === builder.hoverTarget) return;
        builder.hoverTarget = t;
        builder.hoverRaf = requestAnimationFrame(() => {
          builder.hoverRaf = 0;
          const target = builder.hoverTarget;
          if (!target || !builder.root || !builder.root.contains(target)) return;
          const cand = builderCandidate(target, builder.root, builder.mode === 'changes' ? 'changes' : 'items');
          for (const n of builder.root.querySelectorAll('.sf-hover')) n.classList.remove('sf-hover');
          for (const n of cand.nodes.slice(0, 80)) n.classList.add('sf-hover');
        });
      });
      const clearHover = () => {
        builder.hoverTarget = null;
        if (builder.root) for (const n of builder.root.querySelectorAll('.sf-hover')) n.classList.remove('sf-hover');
      };
      sh.addEventListener('mouseleave', clearHover);
      sh.addEventListener('pointerleave', clearHover);
    }
    return sh;
  }
  function builderApplySelection(clicked) {
    if (!builder.root || !clicked) return;
    const cand = builderCandidate(clicked, builder.root, builder.mode);
    if (!cand || !cand.selector) return;
    builder.pick = cand;
    for (const n of builder.root.querySelectorAll('.sf-hover, .sf-sel')) n.classList.remove('sf-hover', 'sf-sel');
    for (const n of cand.nodes.slice(0, 200)) n.classList.add('sf-sel');
    builderModeHint();
    builderRequestPreview();
  }
  async function builderRequestPreview() {
    if (!builder.page || !builder.pick) return;
    const id = ++builder.reqId;
    builder.previewOk = false;
    builderSyncControls();
    const info = $('#builderPreviewInfo');
    if (info) info.textContent = 'Updating...';
    const out = $('#builderPreview');
    if (out) out.replaceChildren(h('div', { class: 'ai-loading' }, h('span', { class: 'spinner' }), 'Building feed preview...'));
    const body = { url: builder.page.url, mode: builder.mode };
    if (builder.mode === 'items') body.pick = { item: builder.pick.selector };
    else body.selector = builder.pick.selector;
    if (builder.auth) body.auth = builder.auth;
    try {
      const r = await api('POST', '/api/webfeed/preview', body);
      if (id !== builder.reqId || !builder.pick) return;
      builderRenderPreview(r);
    } catch (err) {
      if (id !== builder.reqId) return;
      builder.preview = null;
      builder.previewOk = false;
      if (info) info.textContent = '';
      if (out) out.replaceChildren(h('div', { class: 'builder-error' }, ico('warning'), h('span', null, err.message)));
      builderSyncControls();
    }
  }
  async function builderLoadPage() {
    const form = $('#addBuilderForm');
    const fd = Object.fromEntries(new FormData(form));
    const url = String(fd.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return toast('Enter a full http(s) URL', true);
    const btn = $('#builderLoad');
    builderStatus('Loading page...');
    await busy(btn, async () => {
      try {
        const body = { url };
        const auth = authOf(fd);
        if (auth) body.auth = auth;
        const r = await api('POST', '/api/webfeed/preview', body);
        builder.reqId++;
        builder.page = r;
        builder.auth = auth || null;
        builder.loadedInput = url;
        builder.pick = null;
        builder.lastClick = null;
        builder.hoverTarget = null;
        builder.previewOk = false;
        const host = $('#builderFrame');
        const sh = builderEnsureShadow();
        const style = document.createElement('style');
        style.textContent = BUILDER_CSS;
        const root = document.createElement('div');
        root.className = 'sf-page';
        root.innerHTML = r.html || '';
        sh.replaceChildren(style, root);
        builder.root = root;
        host.scrollTop = 0;
        const stage = $('#builderStage');
        if (stage) stage.classList.remove('hidden');
        const titleInput = $('#builderTitle');
        if (titleInput && !titleInput.value.trim()) titleInput.value = r.title || '';
        const pageInfo = $('#builderPageInfo');
        if (pageInfo) { try { pageInfo.textContent = new URL(r.url).hostname; pageInfo.title = r.url; } catch (e) { pageInfo.textContent = ''; } }
        builderStatus('Page loaded. Click an element to select it.');
        builderClearPreview('Click an element in the page preview to see the feed it would create.');
      } catch (err) {
        builderStatus(err.message, true);
        toast(err.message, true);
      }
    });
  }
  function builderReset() {
    builder.reqId++;
    builder.mode = 'items';
    builder.page = null;
    builder.auth = null;
    builder.loadedInput = '';
    builder.pick = null;
    builder.lastClick = null;
    builder.hoverTarget = null;
    const host = $('#builderFrame');
    if (host && host.shadowRoot) host.shadowRoot.replaceChildren();
    builder.root = null;
    builderStatus('');
    const stage = $('#builderStage');
    if (stage) stage.classList.add('hidden');
    const pageInfo = $('#builderPageInfo');
    if (pageInfo) pageInfo.textContent = '';
    builderClearPreview();
  }

  $$('.builder-modes .btn').forEach((b) => b.addEventListener('click', () => {
    const mode = b.dataset.bmode === 'changes' ? 'changes' : 'items';
    if (builder.mode === mode) return;
    builder.mode = mode;
    builder.pick = null;
    builder.preview = null;
    builder.previewOk = false;
    if (builder.root) for (const n of builder.root.querySelectorAll('.sf-hover, .sf-sel')) n.classList.remove('sf-hover', 'sf-sel');
    if (builder.lastClick && builder.root && builder.root.contains(builder.lastClick)) builderApplySelection(builder.lastClick);
    else builderClearPreview();
    builderSyncControls();
  }));
  $('#builderLoad').addEventListener('click', builderLoadPage);
  $('#builderUrl').addEventListener('input', () => {
    if (!builder.page) return;
    const stale = $('#builderUrl').value.trim() !== builder.loadedInput;
    builderStatus(stale ? 'Page changed. Click Load page to refresh the preview.' : 'Page loaded. Click an element to select it.', false);
    builderSyncControls();
  });
  $('#toBuilder').addEventListener('click', () => {
    const src = $('#addRssForm [name=url]').value.trim();
    selectTab('#addModal', 'builder');
    if (src) {
      $('#builderUrl').value = src;
      builderLoadPage();
    } else setTimeout(() => $('#builderUrl').focus(), 40);
  });
  formHandler('#addBuilderForm', async (fd, form) => {
    if (!builder.page || builder.loadedInput !== String(fd.url || '').trim()) throw new Error('Load the page first');
    if (!builder.pick || !builder.previewOk) throw new Error(builder.mode === 'changes' ? 'Click the part of the page to watch first' : 'Click the element that repeats for each feed item first');
    const payload = {
      url: builder.page.url,
      title: String(fd.title || '').trim(),
      category: String(fd.category || '').trim() || 'Web feeds',
      auth: builder.auth || undefined,
      mode: builder.mode,
    };
    if (builder.mode === 'items') payload.pick = { item: builder.pick.selector };
    else payload.selector = builder.pick.selector;
    const f = await api('POST', '/api/monitors', payload);
    toast(builder.mode === 'items'
      ? `Web feed created: ${f.title}`
      : `Monitoring ${f.title}. You'll get an article when the selected area changes.`);
    builderReset();
    form.reset();
    closeModal(form);
    await loadFeeds();
    setView({ type: 'feed', id: f.id });
  });
  builderSyncControls();

  let bulkPollTimer;
  function pollBulkRefresh() {
    clearInterval(bulkPollTimer);
    let tries = 0;
    bulkPollTimer = setInterval(async () => {
      const d = await loadFeeds().catch(() => null);
      if (state.view.type !== 'dashboard') await loadArticles().catch(() => {});
      if (++tries > 40 || (d && !d.refreshing)) clearInterval(bulkPollTimer);
    }, 3000);
  }
  async function addDefaultSources() {
    try {
      const r = await api('POST', '/api/restore-defaults');
      if (!r.added) return toast('The built-in cyber sources are already in your workspace');
      toast(`Added ${r.added} built-in source${r.added === 1 ? '' : 's'}. Fetching now…`);
      await loadFeeds();
      if (state.view.type === 'dashboard') renderDashboard(); else await loadArticles().catch(() => {});
      pollBulkRefresh();
    } catch (err) { toast(err.message, true); }
  }
  $('#bulkFolder').addEventListener('change', () => syncBulkFolder(true));
  $('#bulkFile').addEventListener('change', async () => {
    const input = $('#bulkFile'), file = input.files && input.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const box = $('#bulkUrls');
      if (/<opml|<outline\b/i.test(text)) {
        let urls = [];
        try {
          const doc = new DOMParser().parseFromString(text, 'text/xml');
          urls = $$('outline[xmlUrl]', doc).map((o) => o.getAttribute('xmlUrl')).filter((u) => /^https?:\/\//i.test(u || ''));
        } catch (e) {}
        if (!urls.length) urls = [...text.matchAll(/xmlUrl\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].replace(/&amp;/g, '&')).filter((u) => /^https?:\/\//i.test(u));
        if (!urls.length) throw new Error('No feed URLs found in that OPML file');
        box.value = [...new Set(urls)].join('\n');
        toast(`Loaded ${urls.length} URL${urls.length === 1 ? '' : 's'} from the OPML file`);
      } else {
        if (!text.trim()) throw new Error('That file is empty');
        box.value = text.trim();
        toast(`Loaded ${file.name} into the box below`);
      }
    } catch (err) { toast('Could not read that file: ' + err.message, true); }
  });
  formHandler('#bulkForm', async (fd, form) => {
    const mode = $('#bulkFolder').value;
    const folder = mode === '__new__' ? $('#bulkNewFolder').value.trim() : mode;
    if (!String(fd.urls || '').trim()) throw new Error('Paste at least one RSS feed URL or choose a file');
    if (mode === '__new__' && !folder) throw new Error('Enter a name for the new folder');
    const r = await api('POST', '/api/feeds/bulk', { text: fd.urls, folder });
    const bits = [];
    if (r.added) bits.push(`Added ${r.added} feed${r.added === 1 ? '' : 's'}${r.folder ? ` to “${r.folder}”` + (r.createdFolder ? ' (new folder)' : '') : ''}`);
    if (r.moved) bits.push(`${r.added ? 'moved' : 'Moved'} ${r.moved} existing feed${r.moved === 1 ? '' : 's'} to “${r.folder}”`);
    if (!r.added && !r.moved) bits.push('No new feeds added');
    const unchanged = (r.duplicates || 0) - (r.moved || 0);
    if (unchanged > 0) bits.push(`${unchanged} already subscribed`);
    if (r.invalidCount) bits.push(`${r.invalidCount} invalid line${r.invalidCount === 1 ? '' : 's'} skipped`);
    toast(bits.join(' · ') + (r.added ? '. Fetching now…' : ''));
    if (!r.added && !r.moved) return;
    form.reset();
    syncBulkFolder(false);
    closeModal(form);
    await loadFeeds();
    if (r.folder) setView({ type: 'category', id: r.folder });
    if (r.added) pollBulkRefresh();
  });

  const SOCIAL = {
    bluesky: ['Handle', 'e.g. cisa.gov or someone.bsky.social', 'Follows the public posts of a Bluesky account.'],
    mastodon: ['Account', 'e.g. @user@infosec.exchange', 'Follows a Mastodon account’s public posts.'],
    reddit: ['Subreddit', 'e.g. netsec or cybersecurity', 'Follows new posts in a subreddit.'],
    youtube: ['Channel', 'e.g. @JohnHammond010 or a channel URL', 'Follows a channel’s new videos (they play inside this app).'],
  };
  const syncSocial = () => { const [l, p, hint] = SOCIAL[$('#socialNet').value]; $('#socialLbl').textContent = l; $('#socialVal').placeholder = p; $('#socialHint').textContent = hint; };
  $('#socialNet').addEventListener('change', syncSocial);
  syncSocial();

  const bm = $('#bookmarklet');
  bm.href = `javascript:void(location.href='${location.origin}/#save='+encodeURIComponent(location.href))`;
  bm.addEventListener('click', (e) => { e.preventDefault(); toast('Drag this button to your bookmarks bar'); });

  let editing = null;
  function openEdit(f) {
    editing = f;
    const form = $('#editForm');
    form.title.value = f.title || ''; form.category.value = f.category || ''; form.url.value = f.url;
    form.enabled.checked = f.enabled; form.boost.checked = !!f.boost; form.autoFull.checked = !!f.autoFull;
    form.watch.value = f.watch || '';
    form.authUser.value = (f.auth && f.auth.user) || ''; form.authPass.value = (f.auth && f.auth.pass) || '';
    $('[data-only="monitor"]', form).classList.toggle('hidden', f.type !== 'monitor');
    $('#editWatchLabel').classList.toggle('hidden', f.type !== 'monitor' || f.mode === 'items');
    $('#editWebFeedNote').classList.toggle('hidden', !(f.type === 'monitor' && f.mode === 'items'));
    form.enabled.closest('label').classList.toggle('hidden', f.type === 'saved');
    form.boost.closest('label').classList.toggle('hidden', f.type === 'saved');
    $('#deleteFeedBtn').classList.toggle('hidden', f.type === 'saved');
    $('#editErr').textContent = f.error ? 'Last error: ' + f.error : '';
    openModal('#editModal');
  }
  $('#editForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      await api('PATCH', '/api/feeds/' + editing.id, {
        title: form.title.value, category: form.category.value, enabled: form.enabled.checked,
        boost: form.boost.checked, autoFull: form.autoFull.checked,
        watch: editing.type === 'monitor' ? form.watch.value : undefined,
        auth: { user: form.authUser.value, pass: form.authPass.value },
      });
      closeModal(form); await reloadAll();
    } catch (err) { toast(err.message, true); }
  });
  async function deleteFeed(f) {
    if (!confirm(`Unsubscribe from "${f.title}"? Its unstarred articles will be removed.`)) return;
    try {
      await api('DELETE', '/api/feeds/' + f.id);
      $('#editModal').classList.add('hidden');
      if (isOn('feed', f.id)) state.view = { type: 'all' };
      await reloadAll(); toast('Unsubscribed');
    } catch (err) { toast(err.message, true); }
  }
  $('#deleteFeedBtn').addEventListener('click', () => editing && deleteFeed(editing));

  // ---------- settings ----------
  const getPath = (o, p) => p.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
  function setPath(o, p, v) { const ks = p.split('.'); let x = o; ks.slice(0, -1).forEach((k) => (x = x[k] ||= {})); x[ks.at(-1)] = v; }
  const LIST_FIELDS = ['email.keywords', 'filters.mute'];
  let rulesDraft = [], spotsDraft = [];

  function renderRules() {
    const cats = categories();
    $('#rulesList').replaceChildren(...(rulesDraft.length ? rulesDraft.map((r, i) => {
      const bind = (el, fn) => { el.addEventListener('input', () => fn(el)); el.addEventListener('change', () => fn(el)); return el; };
      const act = (key, label, iconName) => h('label', { class: 'check' }, bind(h('input', { type: 'checkbox', checked: !!r.actions[key] }), (el) => (r.actions[key] = el.checked)), ico(iconName), label);
      return h('div', { class: 'rule' },
        h('div', { class: 'rule-head' },
          h('label', { class: 'check', title: 'Enabled' }, bind(h('input', { type: 'checkbox', checked: r.enabled !== false }), (el) => (r.enabled = el.checked))),
          bind(h('input', { type: 'text', value: r.name || '', placeholder: 'Rule name' }), (el) => (r.name = el.value)),
          h('button', { type: 'button', class: 'icon-btn small-ico', title: 'Delete rule', onclick: () => { rulesDraft.splice(i, 1); renderRules(); } }, ico('close'))),
        h('div', { class: 'grid3' },
          h('label', null, 'When text contains (comma-separated)', bind(h('input', { type: 'text', value: (r.terms || []).join(', '), placeholder: 'e.g. fortinet, fortigate' }), (el) => (r.terms = el.value.split(',').map((s) => s.trim()).filter(Boolean)))),
          h('label', null, 'Look in', bind(h('select', null, h('option', { value: 'any' }, 'Title + summary'), h('option', { value: 'title' }, 'Title only')), (el) => (r.field = el.value))),
          h('label', null, 'In folder', bind(h('select', null, h('option', { value: '' }, 'Any folder'), cats.map((c) => h('option', { value: c }, c))), (el) => (r.category = el.value || null)))),
        h('div', { class: 'rule-acts' },
          h('span', { class: 'muted small' }, 'Then:'),
          h('label', { class: 'check' }, 'Tag #', bind(h('input', { type: 'text', value: r.actions.tag || '', list: 'tagList', placeholder: 'tag' }), (el) => (r.actions.tag = el.value.trim().toLowerCase()))),
          act('alert', 'Alert', 'flag'), act('star', 'Star', 'star'), act('readLater', 'Read later', 'bookmark'), act('markRead', 'Mark read', 'check'), act('hide', 'Hide', 'eye-off')));
    }) : [h('p', { class: 'empty-note' }, 'No rules yet.')]));
    $$('#rulesList .rule').forEach((el, i) => {
      const sels = $$('select', el);
      sels[0].value = rulesDraft[i].field || 'any';
      sels[1].value = rulesDraft[i].category || '';
    });
  }
  $('#addRuleBtn').addEventListener('click', () => {
    rulesDraft.push({ name: '', enabled: true, field: 'any', terms: [], category: null, actions: { tag: '', alert: true } });
    renderRules();
  });

  function renderSpots() {
    $('#spotList').replaceChildren(...spotsDraft.map((s, i) => h('div', { class: 'spot-row' },
      h('input', { type: 'color', value: s.color, oninput: (e) => (s.color = e.target.value) }),
      h('input', { type: 'text', value: s.term, placeholder: 'term or phrase', oninput: (e) => (s.term = e.target.value) }),
      h('button', { type: 'button', class: 'icon-btn small-ico', title: 'Delete term', onclick: () => { spotsDraft.splice(i, 1); renderSpots(); } }, ico('close')))));
  }
  const SPOT_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899'];
  $('#addSpotBtn').addEventListener('click', () => { spotsDraft.push({ term: '', color: SPOT_COLORS[spotsDraft.length % SPOT_COLORS.length] }); renderSpots(); });

  // ---- AI provider profiles (one endpoint/model/key per provider)
  let aiDraft = {}, aiCur = null;
  const provInfo = (id) => (state.aiProviders || []).find((p) => p.id === id) || {};
  function aiStoreInputs() {
    if (!aiCur) return;
    aiDraft[aiCur] = { ...(aiDraft[aiCur] || {}), endpoint: $('#aiEndpoint').value.trim(), model: $('#aiModel').value.trim(), apiVersion: $('#aiVersion').value.trim(), apiKey: $('#aiKey').value };
  }
  function syncNanoProvider() {
    const ai = state.settings && state.settings.ai;
    if (window.sfNano) window.sfNano.setActive(!!(ai && ai.enabled && (ai.preferNano === true || ai.provider === 'nano')));
  }
  function nanoHintText() {
    const native = !!(window.sfNano && window.sfNano.isNative && window.sfNano.isNative());
    return 'Optional. When Gemini Nano is available on this ' + (native ? 'Android device (ML Kit GenAI / AICore)' : 'device (Chrome built-in AI)') +
      ', interactive AI actions (analysis, Q&A, translation, briefings, reports, Article intelligence and Test connection) run locally with no server AI request, and the separate Generate with Gemini Nano buttons appear next to AI actions. If Gemini Nano is not available, the server-side AI provider above is used. Background tasks (digest emails, scheduled Article intelligence, automatic alert analysis) always use the server-side provider.';
  }
  function syncNanoBox() {
    const prefer = $('#aiPreferNano');
    const box = $('#aiNanoBox');
    const hint = $('#aiNanoHint');
    if (hint) hint.textContent = nanoHintText();
    if (!box) return;
    const on = !!(prefer && prefer.checked);
    box.classList.toggle('hidden', !on);
    if (on) refreshNanoStatus();
  }
  async function refreshNanoStatus() {
    const st = $('#aiNanoStatus'), btn = $('#aiNanoBtn');
    if (!st) return;
    if (!window.sfNano) { st.textContent = 'On-device AI script is not loaded.'; if (btn) btn.disabled = true; return; }
    try {
      const info = await window.sfNano.describe();
      st.textContent = info.text;
      if (btn) { btn.disabled = !info.supported; btn.textContent = info.state === 'downloadable' ? 'Download Gemini Nano' : info.state === 'downloading' ? 'Downloading…' : 'Check Gemini Nano'; }
    } catch (e) { st.textContent = e.message || 'Could not check Gemini Nano.'; }
  }
  function aiLoadInputs(id) {
    aiCur = id;
    const p = provInfo(id), d = aiDraft[id] || {};
    const isAzure = (p.kind || '').startsWith('azure') || id === 'openai-v1';
    $('#aiEndpoint').value = d.endpoint || '';
    $('#aiEndpoint').placeholder = p.endpoint || p.endpointHint || 'https://…';
    $('#aiModel').value = d.model || '';
    $('#aiModel').placeholder = p.model || 'model name';
    $('#aiModelLabel').textContent = isAzure ? 'Deployment name' : 'Model';
    $('#aiVersion').value = d.apiVersion || '';
    $('#aiVersion').placeholder = p.apiVersion || '';
    $('#aiVersionRow').classList.toggle('hidden', !p.apiVersion);
    $('#aiKey').value = d.apiKey || '';
    $('#aiKey').placeholder = p.key ? (d.apiKey ? '' : 'paste your API key') : 'usually not needed for local servers (optional)';
    $('#aiKeyLabel').textContent = p.key ? 'API key' : 'API key (optional)';
    $('#aiModelsBtn').classList.toggle('hidden', !p.modelList);
    $('#aiModelList').replaceChildren();
    $('#aiProviderHint').textContent = p.local
      ? `Runs on your own machine or network. Default address: ${p.endpoint}. Start the server, then click “Fetch models”.`
      : p.endpoint ? `Leave the endpoint blank to use ${p.endpoint}, or enter a proxy/gateway URL.`
      : `Paste your resource endpoint, e.g. ${p.endpointHint}. A full …/chat/completions URL is also accepted.`;
    syncNanoBox();
    $('#aiStatus').textContent = '';
  }
  function buildProviderSelect() {
    const groups = {};
    for (const p of state.aiProviders || []) (groups[p.group] ||= []).push(p);
    $('#aiProvider').replaceChildren(...Object.entries(groups).map(([g, list]) =>
      h('optgroup', { label: g }, list.map((p) => h('option', { value: p.id }, p.label)))));
  }
  $('#aiProvider').addEventListener('change', (e) => { aiStoreInputs(); aiLoadInputs(e.target.value); });
  const aiPreferNano = $('#aiPreferNano');
  if (aiPreferNano) aiPreferNano.addEventListener('change', syncNanoBox);
  const aiNanoBtn = $('#aiNanoBtn');
  if (aiNanoBtn) aiNanoBtn.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    if (!window.sfNano) { toast('On-device AI script is not loaded', true); return false; }
    try { await window.sfNano.ensureModel(); toast('Gemini Nano is ready'); return true; }
    catch (err) { toast(err.message, true); return false; }
  }, true));
  $('#aiModelsBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      await saveSettings();
      const r = await api('POST', '/api/ai/models');
      $('#aiModelList').replaceChildren(...r.models.map((m) => h('option', { value: m })));
      $('#aiStatus').textContent = r.models.length ? `${r.models.length} models found: click the Model box to pick one` : 'No models returned';
      if (r.models.length) $('#aiModel').focus();
    } catch (err) { $('#aiStatus').textContent = ''; toast(err.message, true); }
  }));

  async function openSettings(tab) {
    const sres = await api('GET', '/api/settings');
    const { settings, aiProviders } = sres;
    applyMe(sres);
    state.setupDone = !!sres.setupDone;
    state.aiProviders = aiProviders || [];
    buildProviderSelect();
    state.settings = settings;
    syncNanoProvider();
    setBirthdaySelects(settings.birthday);
    const form = $('#settingsForm');
    for (const el of form.elements) {
      if (!el.name) continue;
      const v = getPath(settings, el.name);
      if (el.type === 'checkbox') el.checked = !!v;
      else if (LIST_FIELDS.includes(el.name)) el.value = (v || []).join('\n');
      else el.value = v == null ? '' : v;
    }
    syncTerminalFontsBtn();
    fillLocales();
    applyBranding(settings.branding);
    aiDraft = JSON.parse(JSON.stringify(settings.ai.profiles || {}));
    $('#aiProvider').value = settings.ai.provider;
    aiLoadInputs(settings.ai.provider);
    rulesDraft = JSON.parse(JSON.stringify(settings.rules || []));
    spotsDraft = JSON.parse(JSON.stringify(settings.spotlights || []));
    renderRules(); renderSpots();
    $('#notifyToggle').checked = notifyEnabled();
    refreshPushUi().catch(() => {});
    $('#autoPairBox').classList.add('hidden');
    $('#autoOpenAppBtn').classList.add('hidden');
    refreshAutoDevices().catch(() => {});
    $('#settingsMsg').textContent = '';
    syncDigestDay();
    refreshOfflineUi();
    intelRuntime = null;
    syncIntelSchedule();
    api('GET', '/api/intelligence').then((r) => { intelRuntime = (r && r.schedule) || null; syncIntelSchedule(); }).catch(() => {});
    applyLayout(false);
    const resetScroll = () => { const b = $('#settingsModal .modal-body'); if (b) b.scrollTop = 0; };
    // Admins: load authentication/team fields (including the admin email & app address in
    // Notifications) before showing, so Save has current values to compare against.
    if (root.classList.contains('is-admin')) {
      try { renderTeam(await api('GET', '/api/team')); } catch (e) {}
    }
    // Prepare the tab and scroll position before showing, so Settings renders as one slide
    // (same mechanism as the profile sheet) with no scroll snap during the animation.
    if (tab) selectTab('#settingsModal', tab);
    else { const firstTab = $('#settingsModal .tabs button[data-tab]'); if (firstTab) firstTab.click(); }
    resetScroll();
    openModal('#settingsModal');
    resetScroll();
    playMobileSlide('#settingsModal');
  }

  async function refreshAutoDevices() {
    const box = $('#autoDevices');
    if (!box) return;
    const r = await api('GET', '/api/auto/devices');
    const list = r.devices || [];
    if (!list.length) {
      box.replaceChildren(h('span', { class: 'muted small' }, 'No Android Auto devices connected yet.'));
      return;
    }
    box.replaceChildren(...list.map((d) => h('div', { class: 'row-start', style: 'margin-top:4px;gap:8px;align-items:center' },
      h('span', null, h('b', null, d.label), ' · connected ', ago(d.created)),
      h('button', { type: 'button', class: 'btn small', onclick: (e) => busy(e.currentTarget, async () => {
        try {
          await api('DELETE', '/api/auto/devices/' + encodeURIComponent(d.id));
          toast('Android Auto device removed');
          refreshAutoDevices().catch(() => {});
        } catch (err) { toast(err.message, true); }
      }) }, 'Remove'))));
  }
  $('#autoPairBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      const r = await api('POST', '/api/auto/pairing');
      $('#autoPairCode').textContent = r.code;
      const link = $('#autoOpenAppBtn');
      link.href = r.deepLink;
      link.classList.remove('hidden');
      $('#autoPairBox').classList.remove('hidden');
      toast('Pairing code created - valid for 10 minutes');
    } catch (err) { toast(err.message, true); }
  }));

  function syncDigestDay() {
    const wrap = $('#digestDayWrap');
    const sel = $('#emailFrequency');
    if (wrap && sel) wrap.classList.toggle('hidden', sel.value !== 'weekly');
  }
  $('#emailFrequency').addEventListener('change', syncDigestDay);

  // Automatic Article intelligence headlines live in Settings -> AI.
  let intelRuntime = null;
  function syncIntelSchedule() {
    const freq = $('#intelAutoFreq');
    if (!freq) return;
    const wrap = $('#intelAutoHoursWrap');
    if (wrap) wrap.classList.toggle('hidden', freq.value !== 'custom');
    const hint = $('#intelScheduleHint');
    if (!hint) return;
    const enabled = $('#intelAutoEnabled').checked;
    const timeEl = $('#intelAutoTime');
    const time = timeEl && timeEl.value ? timeEl.value : ((intelRuntime && intelRuntime.time) || '08:00');
    const label = intelFreqLabel({ frequency: freq.value, customHours: $('#intelAutoHours').value, time });
    const lines = [];
    if (!enabled) lines.push('Off \u2014 headlines are generated only when you press Generate headlines on the Article intelligence page.');
    else {
      lines.push(`Runs ${label}.`);
      if (intelRuntime && intelRuntime.nextRunAt) lines.push(`Next run: ${new Date(intelRuntime.nextRunAt).toLocaleString()}.`);
      if (intelRuntime && intelRuntime.lastAutoAt) lines.push(`Last automatic run: ${new Date(intelRuntime.lastAutoAt).toLocaleString()}.`);
      lines.push('Uses this AI connection and counts toward this workspace\u2019s daily AI allowance.');
    }
    hint.textContent = lines.join(' ');
  }
  $('#intelAutoFreq').addEventListener('change', syncIntelSchedule);
  $('#intelAutoEnabled').addEventListener('change', syncIntelSchedule);
  $('#intelAutoHours').addEventListener('input', syncIntelSchedule);
  if ($('#intelAutoTime')) { $('#intelAutoTime').addEventListener('change', syncIntelSchedule); $('#intelAutoTime').addEventListener('input', syncIntelSchedule); }

  // ---------- birthday picker (month + day only, never the year) ----------
  const BDAY_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const BDAY_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // Feb 29 allowed
  function updateBirthdayDays(selected) {
    const m = Number($('#birthdayMonth').value) || 0;
    const dSel = $('#birthdayDay');
    const max = m ? BDAY_DAYS[m - 1] : 31;
    const keep = selected != null ? String(selected) : dSel.value;
    dSel.replaceChildren(h('option', { value: '' }, 'Day'), ...Array.from({ length: max }, (_, i) => h('option', { value: pad2(i + 1) }, String(i + 1))));
    dSel.value = keep && Number(keep) <= max ? pad2(Number(keep)) : '';
  }
  function setBirthdaySelects(md) {
    const [m, d] = String(md || '').split('-');
    $('#birthdayMonth').replaceChildren(h('option', { value: '' }, 'Month'), ...BDAY_MONTHS.map((name, i) => h('option', { value: pad2(i + 1) }, name)));
    $('#birthdayMonth').value = m && Number(m) >= 1 && Number(m) <= 12 ? pad2(Number(m)) : '';
    updateBirthdayDays(d || '');
  }
  setBirthdaySelects('');
  $('#birthdayMonth').addEventListener('change', () => updateBirthdayDays(''));
  $('#birthdayClearBtn').addEventListener('click', async () => {
    setBirthdaySelects('');
    try {
      const r = await api('PUT', '/api/settings', { birthday: '' });
      state.settings = r.settings;
      syncSeasonalTheme();
      toast('Birthday cleared');
    } catch (err) { toast(err.message, true); }
  });
  // ---------- seasonal theme prompt (December Christmas offer) ----------
  $('#xmasUse').addEventListener('click', () => {
    const t = seasonalToday();
    setXmasPromptAction(t.year, 'used');
    $('#xmasPrompt').classList.add('hidden');
    chooseTheme('christmas');
    toast('Christmas theme on — switch back any time in Settings → Appearance');
  });
  $('#xmasDismiss').addEventListener('click', () => {
    setXmasPromptAction(seasonalToday().year, 'dismissed');
    $('#xmasPrompt').classList.add('hidden');
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncSeasonalTheme(); });
  setInterval(() => { if (!document.hidden) syncSeasonalTheme(); }, 15 * 60 * 1000);

  function collectSettings() {
    const out = {};
    const admin = root.classList.contains('is-admin');
    for (const el of $('#settingsForm').elements) {
      if (!el.name) continue;
      if (!admin && el.closest('[data-admin-only]')) continue;
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (LIST_FIELDS.includes(el.name)) v = el.value.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
      setPath(out, el.name, v);
    }
    out.rules = rulesDraft.filter((r) => r.terms && r.terms.length);
    aiStoreInputs();
    out.ai = { ...(out.ai || {}), profiles: aiDraft };
    out.spotlights = spotsDraft.filter((s) => s.term.trim());
    const bm = $('#birthdayMonth').value, bd = $('#birthdayDay').value;
    if (!!bm !== !!bd) throw new Error('Choose both a birthday month and day, or clear the birthday');
    out.birthday = bm && bd ? `${bm}-${bd}` : '';
    return out;
  }

  async function saveSettings() {
    const r = await api('PUT', '/api/settings', collectSettings());
    // Admin email & app address live in Notifications -> Email; save them with the same button
    // when an admin has changed either value.
    if (root.classList.contains('is-admin') && $('#ownerEmail') && $('#publicUrl')) {
      if (!teamState) { try { renderTeam(await api('GET', '/api/team')); } catch (e) {} }
      const owner = (teamState && teamState.users ? teamState.users.find((u) => u.owner) : null) || {};
      const emailVal = $('#ownerEmail').value.trim();
      const urlVal = $('#publicUrl').value.trim();
      const emailChanged = emailVal !== (owner.email || '');
      const urlChanged = urlVal !== ((teamState && teamState.auth && teamState.auth.publicUrl) || '');
      if (emailChanged || urlChanged) {
        const body = { publicUrl: urlVal };
        if (emailVal) body.ownerEmail = emailVal;
        const t = await api('PUT', '/api/team/auth', body);
        teamState = t;
        const newOwner = t.users.find((u) => u.owner) || {};
        $('#ownerEmail').value = newOwner.email || '';
        $('#publicUrl').value = t.auth.publicUrl || '';
        $('#publicUrl').placeholder = t.suggestedUrl;
      }
    }
    state.settings = r.settings;
    syncNanoProvider();
    syncNanoButtons();
    refreshNanoButtonSupport();
    applyQuickAdd();
    syncSeasonalTheme();
    applyFonts(r.settings.fonts, true);
    applyAppName(r.settings.appName, true);
    rulesDraft = JSON.parse(JSON.stringify(r.settings.rules)); renderRules();
    $('#customCss').href = 'custom.css?v=' + Date.now();
    $('#settingsMsg').textContent = 'Saved ' + new Date().toLocaleTimeString();
    try {
      const ir = await api('GET', '/api/intelligence');
      state.intel.data = ir;
      intelRuntime = (ir && ir.schedule) || null;
      renderSidebar();
      if (state.view.type === 'intelligence' && !state.intel.articleId) renderIntelligence();
      syncIntelSchedule();
    } catch (e) {}
    return r;
  }

  $('#settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await saveSettings(); toast('Settings saved'); reloadAll(); if (state.current) renderReader(state.current); } catch (err) { toast(err.message, true); }
  });
  $('#applyRulesBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try { await saveSettings(); const r = await api('POST', '/api/rules/apply'); toast(`Rules applied: ${r.changed} article(s) changed`); reloadAll(); } catch (err) { toast(err.message, true); }
  }));
  $('#testEmailBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try { await saveSettings(); await api('POST', '/api/email/test'); toast('Test email sent'); } catch (err) { toast(err.message, true); }
  }));
  $('#previewEmailBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      await saveSettings();
      const r = await api('POST', '/api/email/preview');
      $('#emailPreviewSubject').textContent = r.subject || '';
      $('#emailPreviewFrame').srcdoc = r.html || '';
      openModal('#emailPreviewModal');
    } catch (err) { toast(err.message, true); }
  }));
  $('#digestNowBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      await saveSettings();
      const r = await api('POST', '/api/email/digest-now');
      toast(r.skipped ? 'Digest skipped: ' + r.skipped : r.sent ? `Digest sent (${r.count} items)` : 'Nothing new since last digest');
    } catch (err) { toast(err.message, true); }
  }));
  $('#testAiBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try { await saveSettings(); const r = await api('POST', '/api/ai/test'); toast(`AI connected ✓ ${modelText(r)} replied: ${r.reply}`); return true; } catch (err) { toast(err.message, true); return false; }
  }, true));
  $('#restoreBtn').addEventListener('click', (e) => busy(e.currentTarget, addDefaultSources));

  // layout controls (apply instantly, stored per browser)
  $('#setDensity').addEventListener('change', (e) => { L.density = e.target.value; applyLayout(); });
  $('#setFont').addEventListener('input', (e) => { L.font = Number(e.target.value); applyLayout(); });
  $('#setWidth').addEventListener('change', (e) => { L.width = e.target.value; applyLayout(); });
  $('#setThumbs').addEventListener('change', (e) => { L.thumbs = e.target.checked; applyLayout(); });
  const setMode = (m) => {
    L.mode = m === 'cards' ? 'cards' : 'list';
    applyLayout();
    // Card view always starts with the article panel closed; list view shows the open article inline.
    if (L.mode === 'cards' && state.view.type !== 'dashboard') closeReader();
    if (state.current) renderReader(state.current); // refresh the Back / Close label
  };
  $('#setViewMode').addEventListener('change', (e) => setMode(e.target.value));
  $('#viewModeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
  $('#densitySeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { L.density = b.dataset.density; applyLayout(); } });
  $('#thumbToggle').addEventListener('change', (e) => { L.thumbs = e.target.checked; applyLayout(); });
  $('#resetLayoutBtn').addEventListener('click', () => { L = { ...LAYOUT_DEFAULTS }; applyLayout(); });
  $('#collapseBtn').addEventListener('click', toggleSidebar);
  $('#sortSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.sort = b.dataset.sort;
    try { localStorage.setItem('sf-sort', state.sort); } catch (err) {}
    loadArticles();
  });

  // ---------- notifications: live desktop + Web Push ----------
  const notifyEnabled = () => { try { return localStorage.getItem('sf-notify') === '1' && 'Notification' in window && Notification.permission === 'granted'; } catch (e) { return false; } };
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let alertSince = new Date().toISOString();
  let pushState = { active: false, devices: 0 };

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function b64urlFromBuffer(buf) {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function subscriptionJson(sub) {
    if (typeof sub.toJSON === 'function') return sub.toJSON();
    return {
      endpoint: sub.endpoint,
      expirationTime: sub.expirationTime || null,
      keys: { p256dh: b64urlFromBuffer(sub.getKey('p256dh')), auth: b64urlFromBuffer(sub.getKey('auth')) },
    };
  }
  function sameApplicationKey(sub, keyB64) {
    try {
      const applied = sub && sub.options && sub.options.applicationServerKey;
      if (!applied || !keyB64) return true;
      const want = urlBase64ToUint8Array(keyB64);
      const got = new Uint8Array(applied);
      if (got.length !== want.length) return false;
      for (let i = 0; i < got.length; i++) if (got[i] !== want[i]) return false;
      return true;
    } catch (e) { return true; }
  }
  function waitForSw() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The notification service did not start. Reload the page and try again.')), 15000);
      navigator.serviceWorker.ready.then((reg) => { clearTimeout(timer); resolve(reg); }, (err) => { clearTimeout(timer); reject(err); });
    });
  }
  async function ensureSw() {
    if (!pushSupported()) throw new Error('This browser does not support push notifications.');
    if (!window.isSecureContext) throw new Error('Push notifications need HTTPS (or localhost).');
    await registerAppSw();
    return waitForSw();
  }
  async function currentPushSubscription() {
    if (!pushSupported() || !window.isSecureContext) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      return reg ? await reg.pushManager.getSubscription() : null;
    } catch (e) { return null; }
  }
  async function refreshPushUi() {
    const toggle = $('#pushToggle'), testBtn = $('#pushTestBtn'), status = $('#pushStatus');
    if (!toggle) return;
    const appBtn = $('#pushAppSettingsBtn'), help = $('#pushHelp');
    const toggleLabel = toggle.closest('label');
    if (toggleLabel) toggleLabel.classList.toggle('hidden', isAndroidApp());
    if (testBtn) testBtn.classList.toggle('hidden', isAndroidApp());
    if (help && !help.dataset.defaultText) help.dataset.defaultText = help.textContent;
    if (!pushSupported() || !window.isSecureContext) {
      pushState = { active: false, devices: 0 };
      toggle.checked = false; toggle.disabled = true; testBtn.disabled = true;
      if (isAndroidApp()) {
        status.textContent = 'You are using the mobile app.';
        if (help) help.textContent = 'Manage app notifications in your notification settings.';
        if (appBtn) appBtn.classList.toggle('hidden', !(window.SarecurityApp && typeof window.SarecurityApp.openNotificationSettings === 'function'));
      } else {
        status.textContent = !window.isSecureContext ? 'Push notifications need HTTPS (or localhost).' : 'This browser does not support push notifications.';
        if (help) help.textContent = help.dataset.defaultText;
        if (appBtn) appBtn.classList.add('hidden');
      }
      return;
    }
    if (appBtn) appBtn.classList.add('hidden');
    if (help) help.textContent = help.dataset.defaultText;
    const blocked = Notification.permission === 'denied';
    const sub = await currentPushSubscription();
    let sres = { devices: 0, subscribed: false }, err = null;
    try { sres = await api('POST', '/api/push/status', { endpoint: sub ? sub.endpoint : '' }); }
    catch (e) { err = e; }
    const active = !blocked && !!(sub && sres.subscribed);
    pushState = { active, devices: sres.devices || 0 };
    const n = pushState.devices;
    const countText = `${n} device${n === 1 ? '' : 's'} subscribed`;
    toggle.checked = active;
    toggle.disabled = blocked || !!err;
    testBtn.disabled = !active;
    if (blocked) status.textContent = 'Notifications are blocked. Allow them for this site in your browser, or for the Sarecurity app in Android settings, then turn this on again.';
    else if (err) status.textContent = 'Could not check push notifications: ' + err.message;
    else if (active) status.textContent = `On for this device. ${countText}.`;
    else status.textContent = `Off for this device.${n ? ' ' + countText + '.' : ''}`;
  }
  async function enablePush() {
    if (!pushSupported()) throw new Error('This browser does not support push notifications.');
    if (!window.isSecureContext) throw new Error('Push notifications need HTTPS (or localhost).');
    if (Notification.permission === 'denied') throw new Error('Notifications are blocked. Allow them for this site in your browser, or for the Sarecurity app in Android settings.');
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notification permission was not granted.');
    const kres = await api('GET', '/api/push/key');
    const reg = await ensureSw();
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameApplicationKey(sub, kres.publicKey)) {
      try { await sub.unsubscribe(); } catch (e) {}
      sub = null;
    }
    let created = false;
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(kres.publicKey) });
      created = true;
    }
    try { await api('POST', '/api/push/subscribe', { subscription: subscriptionJson(sub) }); }
    catch (err) {
      if (created) { try { await sub.unsubscribe(); } catch (e) {} }
      throw err;
    }
    pushState.active = true;
    let testRes = null;
    try { testRes = await api('POST', '/api/push/test', { endpoint: sub.endpoint }); } catch (e) { testRes = { error: e.message }; }
    if (testRes && testRes.subscribed === false) {
      try { await sub.unsubscribe(); } catch (e) {}
      pushState.active = false;
      await refreshPushUi().catch(() => {});
      throw new Error('This device’s push subscription was rejected by the push service. Turn push notifications on again.');
    }
    await refreshPushUi().catch(() => {});
    if (testRes && testRes.sent > 0) toast('Push notifications are on. Test notification sent.');
    else toast('Push notifications are on, but the test notification could not be delivered. Use "Send test notification" to try again.', true);
  }
  async function removeCurrentPush({ silent = false } = {}) {
    let sub = null;
    try { sub = await currentPushSubscription(); } catch (e) {}
    if (sub) {
      let serverErr = null;
      try { await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }); } catch (e) { serverErr = e; }
      try { await sub.unsubscribe(); } catch (e) {}
      if (serverErr && !silent) throw serverErr;
    }
    if (!silent) {
      pushState.active = false;
      alertSince = new Date().toISOString();
      await refreshPushUi().catch(() => {});
      toast('Push notifications are off for this device.');
    }
  }
  async function initPush() {
    if (!pushSupported() || !window.isSecureContext) { await refreshPushUi(); return; }
    try { await ensureSw(); } catch (e) { console.warn('Service worker registration failed:', e); }
    await refreshPushUi().catch(() => {});
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (ev) => {
      const d = ev.data || {};
      // A push notification action (Mark read / Save later) updated an article while the app was open.
      if (d.type === 'sf-article-updated' && typeof d.id === 'string') {
        const fields = d.fields && typeof d.fields === 'object' ? d.fields : {};
        const row = state.items.find((x) => x.id === d.id);
        const changed = {};
        if (fields.read === true && row && !row.read) { changed.read = true; adjustCounts(row.feedId, -1, row.matches); }
        if (fields.readLater === true && row && !row.readLater) { changed.readLater = true; state.totals.later = (state.totals.later || 0) + 1; renderSidebar(); }
        if (Object.keys(changed).length) updateRow({ id: d.id, ...changed });
        if (state.current && state.current.id === d.id) {
          let dirty = false;
          if (changed.read) { state.current.read = true; dirty = true; }
          if (changed.readLater) { state.current.readLater = true; dirty = true; }
          if (dirty) renderReader(state.current);
        }
        return;
      }
      if (d.type !== 'sf-open' || typeof d.url !== 'string') return;
      const m = d.url.match(/^\/#article\/(.+)$/);
      if (m) { try { openArticle(decodeURIComponent(m[1])); } catch (e) {} }
    });
  }
  $('#pushToggle').addEventListener('change', async (e) => {
    const on = e.target.checked;
    e.target.disabled = true;
    try {
      if (on) await enablePush();
      else await removeCurrentPush();
    } catch (err) {
      e.target.checked = !!pushState.active;
      toast(err.message || String(err), true);
    } finally {
      await refreshPushUi().catch(() => {});
    }
  });
  const pushAppSettingsBtn = $('#pushAppSettingsBtn');
  if (pushAppSettingsBtn) pushAppSettingsBtn.addEventListener('click', () => {
    try { if (window.SarecurityApp && typeof window.SarecurityApp.openNotificationSettings === 'function') window.SarecurityApp.openNotificationSettings(); } catch (e) {}
  });
  $('#pushTestBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const sub = await currentPushSubscription();
      if (!sub) throw new Error('Turn on push notifications for this device first.');
      const r = await api('POST', '/api/push/test', { endpoint: sub.endpoint });
      if (r.subscribed === false) {
        try { await sub.unsubscribe(); } catch (err) {}
        throw new Error('This device’s push subscription had expired. Turn push notifications off and on again.');
      }
      if (r.sent > 0) toast('Test notification sent. Check your device.');
      else if (r.removed) throw new Error('This device’s push subscription had expired. Turn push notifications off and on again.');
      else throw new Error('The test notification could not be delivered. Check your connection and try again.');
    } catch (err) { toast(err.message || String(err), true); }
    finally { await refreshPushUi().catch(() => {}); }
  });
  $('#notifyToggle').addEventListener('change', async (e) => {
    if (!e.target.checked) { try { localStorage.setItem('sf-notify', '0'); } catch (err) {} return; }
    if (!('Notification' in window)) { e.target.checked = false; return toast('This browser does not support notifications', true); }
    const p = await Notification.requestPermission();
    if (p !== 'granted') { e.target.checked = false; return toast('Notification permission was not granted', true); }
    try { localStorage.setItem('sf-notify', '1'); } catch (err) {}
    new Notification(APP(), { body: 'Desktop notifications are on. You will be notified about new alerts.' });
  });
  async function pollAlerts() {
    // When push is active, the service worker shows alerts (even while the app is open).
    if (pushState.active || !notifyEnabled()) return;
    try {
      const r = await api('GET', '/api/alerts?since=' + encodeURIComponent(alertSince));
      alertSince = r.now;
      for (const a of r.items.slice().reverse()) {
        const meta = [a.feedTitle, ...(a.matches || [])].filter(Boolean).join(' · ');
        const n = new Notification(a.title || 'New alert', { body: meta || 'New article matches one of your alert rules.', tag: a.id });
        n.onclick = () => { window.focus(); openArticle(a.id); n.close(); };
      }
      if (r.items.length) loadFeeds();
    } catch (e) {}
  }

  // ---------- AI briefing & reports ----------
  let lastBrief = '', briefMode = 'briefing', reportIds = [];
  const BRIEF_PRESETS = ['1', '3', '6', '12', '24', '48', '72', '168', '336', '720'];
  const BRIEF_UNIT_HOURS = { hours: 1, days: 24, weeks: 168 };
  const BRIEF_WINDOW_MAX = 8760; // up to 365 days
  const BRIEF_STYLE_LABELS = { executive: 'Executive', technical: 'Technical', threat: 'Threat intelligence', actions: 'Actions first' };
  const BRIEF_LENGTH_LABELS = { concise: 'Concise', detailed: 'Detailed' };
  const BRIEF_OPTION_DEFAULTS = { hours: 24, maxItems: 60, style: 'standard', length: 'standard', unreadOnly: false };
  function briefDuration(hours) {
    hours = Math.min(BRIEF_WINDOW_MAX, Math.max(1, Math.round(Number(hours) || 24)));
    if (hours % 24 === 0) { const d = hours / 24; return `${d} day${d === 1 ? '' : 's'}`; }
    return `${hours} hour${hours === 1 ? '' : 's'}`;
  }
  function briefCustomMax() {
    const unit = $('#briefCustomUnit').value || 'hours';
    return Math.floor(BRIEF_WINDOW_MAX / (BRIEF_UNIT_HOURS[unit] || 1));
  }
  function readBriefWindow() {
    const preset = $('#briefWindow').value;
    if (preset !== 'custom') {
      const h = Math.round(Number(preset));
      if (!Number.isFinite(h) || h < 1) return { error: 'Choose a window' };
      return { hours: Math.min(BRIEF_WINDOW_MAX, h) };
    }
    const n = Number($('#briefCustomNum').value);
    const unit = $('#briefCustomUnit').value || 'hours';
    const max = briefCustomMax();
    if (!Number.isInteger(n) || n < 1 || n > max) return { error: `Enter a custom window as a whole number from 1 to ${max} ${unit}` };
    return { hours: n * (BRIEF_UNIT_HOURS[unit] || 1) };
  }
  function syncBriefWindowUi() {
    const custom = $('#briefWindow').value === 'custom';
    $('#briefCustomWrap').classList.toggle('hidden', !custom);
    $('#briefCustomNum').max = String(briefCustomMax());
    const hint = $('#briefWindowHint');
    const w = readBriefWindow();
    if (w.error) { hint.textContent = w.error; return; }
    const since = new Date(Date.now() - w.hours * 3600000);
    let text = `Covers articles published since ${since.toLocaleString()} (last ${briefDuration(w.hours)}).`;
    const keep = Number(state.settings && state.settings.retentionDays) || 0;
    if (keep && w.hours > keep * 24) text += ` Older articles may be gone: your retention setting keeps ${keep} day${keep === 1 ? '' : 's'}.`;
    hint.textContent = text;
  }
  function setBriefFreeControls(o) {
    o = o || {};
    const hours = Math.min(BRIEF_WINDOW_MAX, Math.max(1, Math.round(Number(o.hours) || BRIEF_OPTION_DEFAULTS.hours)));
    const preset = String(hours);
    if (BRIEF_PRESETS.includes(preset)) {
      $('#briefWindow').value = preset;
    } else {
      $('#briefWindow').value = 'custom';
      let unit = 'hours', n = hours;
      if (hours % 168 === 0 && hours / 168 <= 52) { unit = 'weeks'; n = hours / 168; }
      else if (hours % 24 === 0 && hours / 24 <= 365) { unit = 'days'; n = hours / 24; }
      $('#briefCustomUnit').value = unit;
      $('#briefCustomNum').value = String(n);
    }
    $('#briefCustomNum').max = String(briefCustomMax());
    $('#briefMax').value = String(Math.min(60, Math.max(1, Math.round(Number(o.maxItems) || BRIEF_OPTION_DEFAULTS.maxItems))));
    $('#briefStyle').value = Object.prototype.hasOwnProperty.call(BRIEF_STYLE_LABELS, o.style) ? o.style : 'standard';
    $('#briefLength').value = Object.prototype.hasOwnProperty.call(BRIEF_LENGTH_LABELS, o.length) ? o.length : 'standard';
    $('#briefUnread').checked = !!o.unreadOnly;
    syncBriefWindowUi();
  }
  function openBriefing() {
    briefMode = 'briefing';
    $('#briefTitle').textContent = 'AI briefing';
    $('#briefControls').classList.remove('hidden'); $('#reportControls').classList.add('hidden');
    $('#briefInstr').value = (state.settings && state.settings.briefingPrompt) || '';
    setBriefFreeControls(state.settings && state.settings.briefingOptions);
    $('#briefOut').replaceChildren(); $('#briefCopy').disabled = true;
    openModal('#briefingModal');
  }
  $('#briefWindow').addEventListener('change', syncBriefWindowUi);
  $('#briefCustomUnit').addEventListener('change', syncBriefWindowUi);
  $('#briefCustomNum').addEventListener('input', syncBriefWindowUi);
  function openReport(ids) {
    briefMode = 'report'; reportIds = ids.slice(0, 60);
    $('#briefTitle').textContent = 'Intelligence report';
    $('#briefControls').classList.add('hidden'); $('#reportControls').classList.remove('hidden');
    $('#reportInfo').textContent = `${reportIds.length} selected article(s)${ids.length > 60 ? ' (first 60 used)' : ''}. Your notes on them are included.`;
    $('#briefOut').replaceChildren(); $('#briefCopy').disabled = true;
    openModal('#briefingModal');
  }
  $('#briefingBtn').addEventListener('click', openBriefing);
  async function generateBrief(forceNano, token) {
    const out = $('#briefOut');
    const signal = token && token.signal;
    out.replaceChildren(aiLoading(`Generating with ${forceNano ? onDeviceModelText : currentModelText()}.`));
    try {
      const post = forceNano ? apiNano : api;
      let r;
      if (briefMode === 'report') {
        r = await post('POST', '/api/ai/report', { ids: reportIds, instructions: $('#reportInstr').value }, { signal });
      } else {
        const win = readBriefWindow();
        if (win.error) throw new Error(win.error);
        const maxRaw = Number($('#briefMax').value);
        if (!Number.isInteger(maxRaw) || maxRaw < 1 || maxRaw > 60) throw new Error('Max articles must be a whole number from 1 to 60');
        const options = {
          hours: win.hours,
          maxItems: maxRaw,
          style: $('#briefStyle').value,
          length: $('#briefLength').value,
          unreadOnly: $('#briefUnread').checked,
        };
        const scope = $('#briefScope').value;
        const body = { ...options };
        if (scope === 'view') Object.assign(body, viewQuery(), { sort: undefined });
        else if (scope === 'alerts' || scope === 'starred' || scope === 'later') body.view = scope;
        if (options.unreadOnly) body.unread = true; else delete body.unread;
        const prompt = $('#briefInstr').value.trim();
        body.instructions = prompt;
        const savedPrompt = (state.settings && state.settings.briefingPrompt) || '';
        const savedOpts = { ...BRIEF_OPTION_DEFAULTS, ...((state.settings && state.settings.briefingOptions) || {}) };
        const optionsChanged = Object.keys(options).some((k) => options[k] !== savedOpts[k]);
        const payload = {};
        if (prompt !== savedPrompt) payload.briefingPrompt = prompt;
        if (optionsChanged) payload.briefingOptions = options;
        if (Object.keys(payload).length) {
          try {
            const sr = await api('PUT', '/api/settings', payload);
            if (sr.settings) state.settings = sr.settings;
          } catch (err) { toast('Briefing options not saved: ' + err.message, true); }
        }
        r = await post('POST', '/api/ai/briefing', body, { signal });
      }
      lastBrief = `> Generated by ${modelText(r)} on ${new Date().toLocaleString()}\n\n${r.markdown}`;
      out.innerHTML = renderMarkdown(r.markdown, r.items); // escaped by renderMarkdown
      const metaBits = [];
      if (r.window) {
        metaBits.push(r.window.used < r.window.total ? `${r.window.used} of ${r.window.total} matching articles` : `${r.window.used} article${r.window.used === 1 ? '' : 's'}`);
        metaBits.push(`last ${briefDuration(r.window.hours)}`);
        if (BRIEF_STYLE_LABELS[r.window.style]) metaBits.push(BRIEF_STYLE_LABELS[r.window.style]);
        if (BRIEF_LENGTH_LABELS[r.window.length]) metaBits.push(BRIEF_LENGTH_LABELS[r.window.length]);
      }
      out.prepend(h('p', { class: 'model-tag' }, modelTag(r, 'Generated by'), (metaBits.length ? ' \u00b7 ' + metaBits.join(' \u00b7 ') : '') + ' \u00b7 ' + new Date().toLocaleString()));
      out.append(h('div', { class: 'refs' }, h('b', null, 'Sources'), h('ol', null, r.items.map((it) =>
        h('li', null, safeHttp(it.link) ? h('a', { href: it.link, target: '_blank', rel: 'noopener noreferrer' }, it.title) : it.title, h('span', { class: 'muted' }, ' \u00b7 ' + (it.feedTitle || '')))))));
      $('#briefCopy').disabled = false;
      return true;
    } catch (err) {
      if (isCancelledError(err)) { out.replaceChildren(h('p', { class: 'muted small' }, 'Cancelled')); return false; }
      out.replaceChildren(h('p', { class: 'err-text' }, err.message));
      if (/disabled|not configured/i.test(err.message)) out.append(h('button', { class: 'btn', onclick: () => { closeModal(out); openSettings('ai'); } }, 'Open AI settings'));
      return false;
    }
  }
  $('#briefGo').addEventListener('click', (e) => {
    const token = makeCancelToken();
    const cancelUi = attachCancelButton(e.currentTarget, () => token.cancel());
    busy(e.currentTarget, () => generateBrief(false, token), true).finally(() => cancelUi.remove());
  });
  $('#briefGo').after(nanoGenerateButton({ id: 'briefNanoGo', title: 'Generate this briefing or report with Gemini Nano', run: (btn, token) => generateBrief(true, token) }));
  $('#briefCopy').addEventListener('click', () => navigator.clipboard.writeText(lastBrief).then(() => toast('Copied as Markdown')));

  // ---------- top bar & list tools ----------
  async function refreshAll() {
    const btn = $('#refreshBtn');
    if (btn.disabled) return false;
    return busy(btn, async () => {
      try { const r = await api('POST', '/api/refresh'); toast(r.newCount ? `${r.newCount} new article(s)` : 'Up to date'); await reloadAll(); warmOfflineCache(true).catch(() => {}); return true; }
      catch (e) { toast(e.message, true); return false; }
    });
  }
  $('#refreshBtn').addEventListener('click', refreshAll);
  $('#offlineRetry').addEventListener('click', (e) => busy(e.currentTarget, retryOffline));
  window.addEventListener('offline', () => { updateOfflineBar(); refreshOfflineUi(); });
  window.addEventListener('online', async () => {
    netDown = false;
    updateOfflineBar();
    await flushPendingReads().catch(() => {});
    try { await reloadAll(); } catch (e) {}
    warmOfflineCache(true).catch(() => {});
    refreshOfflineUi();
  });
  $('#offlineSave').addEventListener('change', (e) => {
    try { localStorage.setItem('sf-offline-save', e.target.checked ? '1' : '0'); } catch (err) {}
    if (e.target.checked) { offlineWarmDoneAt = 0; warmOfflineCache(true).catch(() => {}); }
    else refreshOfflineUi();
  });
  $('#offlineClearBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      await clearOfflineData();
      toast('Offline articles cleared from this device');
      await refreshOfflineUi();
    } catch (err) { toast('Could not clear offline articles: ' + err.message, true); }
  }));

  // ---------- pull to refresh (touch and mouse drag, mobile and desktop) ----------
  const ptrEl = $('#ptr'), ptrLabel = $('#ptrLabel');
  const PTR_THRESHOLD = 62, PTR_MAX = 92;
  let ptrState = null, ptrBusy = false, ptrClickGuard = false, ptrClickTimer = 0;
  function ptrSet(dist, ready) {
    ptrEl.classList.add('show', 'pulling');
    ptrEl.classList.toggle('ready', ready);
    ptrLabel.textContent = ready ? 'Release to refresh' : 'Pull to refresh';
    ptrEl.style.transform = `translate(-50%, ${Math.round(dist - 48)}px)`;
  }
  function ptrCancel() {
    ptrEl.classList.remove('pulling', 'ready', 'loading');
    ptrEl.style.transform = '';
    ptrEl.classList.remove('show');
    ptrLabel.textContent = 'Pull to refresh';
    ptrState = null;
    document.body.classList.remove('ptr-pulling');
  }
  async function ptrRun() {
    ptrState = null; ptrBusy = true;
    document.body.classList.remove('ptr-pulling');
    ptrEl.classList.remove('pulling', 'ready');
    ptrEl.classList.add('show', 'loading');
    ptrEl.style.transform = 'translate(-50%, 8px)';
    ptrLabel.textContent = 'Refreshing…';
    let ok = true;
    try { ok = await refreshAll(); }
    finally {
      ptrBusy = false;
      ptrLabel.textContent = ok ? 'Updated' : 'Refresh failed';
      ptrEl.classList.remove('loading');
      ptrEl.classList.add('show');
      ptrEl.style.transform = 'translate(-50%, 8px)';
      setTimeout(() => { if (!ptrBusy && !ptrEl.classList.contains('pulling')) ptrCancel(); }, 450);
    }
  }
  function ptrGuardClick() {
    ptrClickGuard = true;
    clearTimeout(ptrClickTimer);
    ptrClickTimer = setTimeout(() => { ptrClickGuard = false; }, 450);
  }
  function ptrStartOn(el, x, y, source) {
    if (ptrBusy || ptrState || el.scrollTop > 0) return;
    ptrState = { el, x, y, pulling: false, dist: 0, source };
  }
  function ptrMoveTo(x, y, cancelable, preventDefault) {
    const st = ptrState;
    if (!st || ptrBusy) return;
    const dx = x - st.x, dy = y - st.y;
    if (!st.pulling) {
      if (dy < 8) { if (dy < -4 || Math.abs(dx) > Math.abs(dy)) ptrState = null; return; }
      if (Math.abs(dx) > Math.abs(dy) || st.el.scrollTop > 0) { ptrState = null; return; }
      st.pulling = true;
      ptrEl.classList.add('show');
      if (st.source === 'mouse') {
        document.body.classList.add('ptr-pulling');
        const sel = window.getSelection && window.getSelection();
        if (sel && !sel.isCollapsed) sel.removeAllRanges();
      }
    }
    if (preventDefault && cancelable) preventDefault();
    ptrGuardClick();
    st.dist = Math.min(PTR_MAX, (dy - 8) * 0.55);
    ptrSet(st.dist, st.dist >= PTR_THRESHOLD);
  }
  function ptrFinish() {
    const st = ptrState;
    if (!st) return;
    if (!st.pulling) { ptrState = null; return; }
    ptrGuardClick();
    if (st.dist >= PTR_THRESHOLD) ptrRun(); else ptrCancel();
  }
  function ptrStart(e) {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    ptrStartOn(e.currentTarget, t.clientX, t.clientY, 'touch');
  }
  function ptrMove(e) {
    if (!ptrState || e.touches.length !== 1) { if (ptrState && ptrState.pulling) ptrCancel(); else ptrState = null; return; }
    const t = e.touches[0];
    ptrMoveTo(t.clientX, t.clientY, e.cancelable, () => e.preventDefault());
  }
  function ptrEnd() { ptrFinish(); }
  function ptrCancelEvent() {
    if (ptrState && ptrState.pulling) ptrCancel(); else ptrState = null;
  }
  const PTR_MOUSE_IGNORE = 'input, textarea, select, button, a, label, summary, [contenteditable], .sel-wrap, .content';
  function ptrMouseDown(e) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (e.target.closest(PTR_MOUSE_IGNORE)) return;
    ptrStartOn(e.currentTarget, e.clientX, e.clientY, 'mouse');
  }
  function ptrMouseMove(e) {
    if (!ptrState || ptrState.source !== 'mouse') return;
    if ((e.buttons & 1) === 0) { ptrCancelEvent(); return; }
    ptrMoveTo(e.clientX, e.clientY, e.cancelable, () => e.preventDefault());
  }
  function ptrMouseUp() {
    if (!ptrState || ptrState.source !== 'mouse') return;
    ptrFinish();
  }
  for (const sel of ['#articleList', '#readerPane']) {
    const el = $(sel);
    el.addEventListener('touchstart', ptrStart, { passive: true });
    el.addEventListener('touchmove', ptrMove, { passive: false });
    el.addEventListener('touchend', ptrEnd, { passive: true });
    el.addEventListener('touchcancel', ptrCancelEvent, { passive: true });
    el.addEventListener('mousedown', ptrMouseDown);
  }
  document.addEventListener('mousemove', ptrMouseMove);
  document.addEventListener('mouseup', ptrMouseUp);
  window.addEventListener('blur', () => { if (ptrState && ptrState.source === 'mouse') ptrCancelEvent(); });
  document.addEventListener('dragstart', (e) => { if (ptrState && ptrState.pulling) e.preventDefault(); });
  document.addEventListener('click', (e) => {
    if (!ptrClickGuard) return;
    ptrClickGuard = false; clearTimeout(ptrClickTimer);
    e.preventDefault(); e.stopPropagation();
  }, true);
  $('#addBtn').addEventListener('click', () => openAdd('rss'));
  $('#quickAddFab').addEventListener('click', () => {
    const id = $('#quickAddFab').dataset.action || 'find';
    const action = QUICK_ADD_ACTIONS.find((a) => a.id === id) || QUICK_ADD_ACTIONS[0];
    if (action.id === 'find') openContentSearch();
    else openAdd(action.id);
  });
  $('#settingsBtn').addEventListener('click', () => openSettings());
  const userThemeToggle = $('#userThemeToggle');
  if (userThemeToggle) userThemeToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const closed = $('#themeMenu').classList.toggle('hidden');
    userThemeToggle.setAttribute('aria-expanded', String(!closed));
  });
  $('#viewOptBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#viewOptMenu').classList.toggle('hidden'); });
  $('#menuBtn').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  $('#readerPane').addEventListener('scroll', () => { $$('.ai-menu .popover').forEach((p) => p.classList.add('hidden')); }, { passive: true });
  window.addEventListener('resize', () => { $$('.ai-menu .popover').forEach((p) => p.classList.add('hidden')); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#userWrap')) $('#userMenu').classList.add('hidden');
    if (!e.target.closest('#viewOptMenu') && !e.target.closest('#viewOptBtn')) $('#viewOptMenu').classList.add('hidden');
    if (!e.target.closest('.ai-menu')) $$('.ai-menu .popover').forEach((p) => p.classList.add('hidden'));
    if (!e.target.closest('#ctxMenu') && !e.target.closest('.more')) $('#ctxMenu').classList.add('hidden');
    // Use the event path as well as closest(): collapsing a folder re-renders the
    // sidebar, so by the time the click bubbles here the original target may be detached.
    const clickPath = e.composedPath ? e.composedPath() : [];
    const inSidebar = !!e.target.closest('#sidebar') || clickPath.includes($('#sidebar'));
    if (document.body.classList.contains('nav-open') && !inSidebar && !e.target.closest('#menuBtn')) document.body.classList.remove('nav-open');
  });

  let searchTimer;
  $('#searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.q = e.target.value.trim();
      if (state.view.type === 'dashboard' || state.view.type === 'intelligence') setView({ type: 'all' });
      else if (state.view.type === 'cve-dashboard') { state.cves.filters = { ...CVE_FILTER_DEFAULTS }; syncCveControls(); setView({ type: 'cves', keepQ: true }); }
      else if (state.view.type === 'cves') loadCves();
      else loadArticles();
    }, 250);
  });

  $('#filterSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.filter = b.dataset.filter;
    try { localStorage.setItem('sf-filter', state.filter); } catch (err) {}
    loadArticles();
  });

  $('#selectAll').addEventListener('change', (e) => {
    if (e.target.checked) state.items.forEach((a) => state.sel.add(a.id)); else state.sel.clear();
    renderList();
  });
  $('#bulkBar').addEventListener('click', (e) => { const b = e.target.closest('[data-bulk]'); if (b) bulk(b.dataset.bulk); });

  $('#markAllBtn').addEventListener('click', async () => {
    if (!confirm(`Mark all ${state.total} article(s) in "${viewTitle()}" as read?`)) return;
    try { const r = await api('POST', '/api/articles/mark-read', viewQuery()); toast(`Marked ${r.count} as read`); await reloadAll(); }
    catch (e) { toast(e.message, true); }
  });

  // ---------- signed-in person & team ----------
  const initials = (u) => {
    const src = (u.name || u.email || '?').trim();
    const parts = src.split(/[\s@._-]+/).filter(Boolean);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
  };
  function applyMe(r) {
    state.me = r.me || null;
    state.authEnabled = !!r.authEnabled;
    const admin = !state.me || state.me.role === 'admin';
    root.classList.toggle('is-admin', admin);
    $('#userWrap').classList.toggle('hidden', !state.me);
    $('#signOutBtn').classList.toggle('hidden', !state.authEnabled);
    if (state.me) {
      $('#userBtn').textContent = initials(state.me);
      $('#userBtn').title = `${state.me.name || ''} <${state.me.email}>`;
      $('#userName').textContent = state.me.name || state.me.email;
      $('#userEmail').textContent = state.me.email || '';
      $('#userRole').textContent = state.me.owner ? 'Owner · admin' : state.me.role === 'admin' ? 'Admin' : 'Member';
      if (state.me.email) $('#emailTo').placeholder = `${state.me.email} (your sign-in address)`;
      const no2fa = state.authEnabled && !state.me.has2fa;
      $('#mfaWarn').classList.toggle('hidden', !no2fa);
      $('#userBtn').classList.toggle('warn', no2fa);
      if (no2fa) $('#userBtn').title += ' · two-factor is off (strongly recommended)';
    }
  }
  $('#userBtn').addEventListener('click', async (e) => {
    e.stopPropagation();
    const m = $('#userMenu');
    m.classList.toggle('hidden');
    if (!m.classList.contains('hidden')) {
      try {
        const r = await api('GET', '/api/me');
        $('#userSession').textContent = r.sessionExpires ? `Signed in until ${new Date(r.sessionExpires).toLocaleString()}` : '';
      } catch (err) {}
    }
  });
  $('#profileModal .close').addEventListener('click', () => closeModal($('#profileModal .close')));
  $('#profileThemeBtn').addEventListener('click', () => { closeModal($('#profileThemeBtn')); openSettings('appearance').catch(() => {}); });
  $('#profileTourBtn').addEventListener('click', () => { closeModal($('#profileTourBtn')); openTour(0); });
  $('#profileAndroidIntroBtn').addEventListener('click', () => { closeModal($('#profileAndroidIntroBtn')); openAndroidIntro(0); });
  $('#profileEditNameBtn').addEventListener('click', () => { closeModal($('#profileEditNameBtn')); $('#editNameBtn').click(); });
  $('#profileTeamBtn').addEventListener('click', () => { closeModal($('#profileTeamBtn')); $('#teamBtn').click(); });
  $('#profileSignOutBtn').addEventListener('click', () => { closeModal($('#profileSignOutBtn')); $('#signOutBtn').click(); });
  $('#signOutBtn').addEventListener('click', async () => {
    await removeCurrentPush({ silent: true }).catch(() => {});
    try { await api('POST', '/api/auth/logout'); } catch (e) {}
    await clearOfflineData();
    location.href = '/login';
  });
  $('#editNameBtn').addEventListener('click', async () => {
    $('#userMenu').classList.add('hidden');
    const r = await dialog({ title: 'Your display name', input: { label: 'Name', value: (state.me && state.me.name) || '' }, buttons: [{ label: 'Save', value: 'ok', cls: 'primary' }] });
    if (!r) return;
    try { const out = await api('PATCH', '/api/me', { name: r.value }); applyMe({ me: out.user, authEnabled: state.authEnabled }); toast('Name updated'); }
    catch (err) { toast(err.message, true); }
  });
  $('#teamBtn').addEventListener('click', () => { $('#userMenu').classList.add('hidden'); openSettings('auth'); });

  let teamState = null;
  async function loadTeam() {
    try { renderTeam(await api('GET', '/api/team')); } catch (err) { toast(err.message, true); }
  }
  function renderTeam(t) {
    teamState = t;
    const a = t.auth;
    const owner = t.users.find((u) => u.owner) || {};
    $('#authEnabled').checked = !!a.enabled;
    $('#methodEmail').checked = !!(a.methods && a.methods.email);
    $('#methodPassword').checked = !!(a.methods && a.methods.password);
    $('#require2fa').checked = !!a.require2fa;
    const ownerU = t.users.find((u) => u.owner) || {};
    $('#ownerPwHint').innerHTML = ownerU.hasPassword ? '' : 'You have not set a password yet. <a href="/account">Set one in Account security</a> before switching on password sign-in.';
    $('#ownerEmail').value = owner.email || '';
    $('#publicUrl').value = a.publicUrl || '';
    $('#publicUrl').placeholder = t.suggestedUrl;
    $('#sessionHours').value = a.sessionHours;
    $('#linkMinutes').value = a.linkMinutes;
    $('#newUserTemplate').value = a.newUserTemplate === 'owner' ? 'owner' : 'blank';
    $('#allowedEmails').value = (a.allowedEmails || []).join('\n');
    $('#allowedDomains').value = (a.allowedDomains || []).join('\n');
    const st = $('#teamStatus');
    const activeMethods = [];
    if (a.methods && a.methods.email) activeMethods.push('email link / code');
    if (a.methods && a.methods.password) activeMethods.push('username + password');
    const passkeyMembers = t.users.filter((u) => !u.disabled && u.passkeys > 0).length;
    if (passkeyMembers > 0) activeMethods.push(`passkey (${passkeyMembers} member${passkeyMembers === 1 ? '' : 's'})`);
    const emailSmtpWarning = !!(a.methods && a.methods.email && !t.smtpConfigured);
    st.className = 'team-status ' + (a.enabled ? (emailSmtpWarning ? 'warn' : 'on') : t.smtpConfigured ? '' : 'warn');
    if (a.forcedOff) {
      st.textContent = 'Sign-in is switched off by the AUTH_DISABLED setting on the server, so everyone is the owner.';
    } else if (a.enabled) {
      const bits = [
        `Methods: ${activeMethods.length ? activeMethods.join(', ') : 'none'}`,
        `2FA: ${a.require2fa ? 'required' : 'optional'}`,
        `${t.users.length} team member${t.users.length === 1 ? '' : 's'}`,
        `Sessions last ${a.sessionHours} hours`,
      ];
      if (emailSmtpWarning) bits.push('Email delivery: SMTP not configured');
      st.textContent = `Sign-in is ON. ${bits.join(' · ')}.`;
    } else if (t.smtpConfigured) {
      st.textContent = 'Sign-in is OFF: anyone who can reach this server uses the owner\'s workspace. Turn it on below before sharing with your team.';
    } else {
      st.textContent = 'Sign-in is OFF. First set up the SMTP server in Settings → Notifications → Email, because sign-in links are sent by email.';
    }
    const inviteReady = !!t.smtpConfigured;
    const inviteBtn = $('#inviteBtn'), inviteEmail = $('#inviteEmail'), inviteHint = $('#inviteSmtpHint');
    if (inviteBtn) inviteBtn.disabled = !inviteReady;
    if (inviteEmail) inviteEmail.disabled = !inviteReady;
    if (inviteHint) inviteHint.classList.toggle('hidden', inviteReady);
    const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');
    $('#teamList').replaceChildren(...t.users.map((u) => {
      const isMe = u.id === t.me;
      const actions = [
        !u.owner && !isMe && { icon: u.role === 'admin' ? 'arrow-down' : 'arrow-up', label: u.role === 'admin' ? 'Make member' : 'Make admin', fn: () => teamPatch(u, { role: u.role === 'admin' ? 'member' : 'admin' }) },
        u.activeSessions && { icon: 'logout', label: 'Sign out everywhere', fn: () => teamPost(u, 'signout') },
        !isMe && { icon: 'key', label: 'Set a temporary password…', fn: () => teamResetPassword(u) },
        u.has2fa && { icon: 'phone-off', label: 'Reset two-factor (lost device)…', fn: () => teamReset2fa(u) },
        !u.owner && !isMe && { icon: u.disabled ? 'play' : 'pause', label: u.disabled ? 'Re-enable' : 'Disable', fn: () => teamPatch(u, { disabled: !u.disabled }) },
        !u.owner && !isMe && '-',
        !u.owner && !isMe && { icon: 'trash', label: 'Remove (deletes their feeds & data)', cls: 'danger', fn: () => teamRemove(u) },
      ].filter(Boolean);
      return h('div', { class: 'team-row' + (u.disabled ? ' off' : '') },
        h('div', { class: 'who' },
          h('b', null, (u.name || u.email || 'Owner') + (isMe ? ' (you)' : ''), h('span', { class: 'role-badge' + (u.role === 'admin' ? ' admin' : ''), style: 'display:inline' }, u.owner ? 'owner' : u.role),
            h('span', { class: 'mfa-badge ' + (u.has2fa ? 'on' : 'off'), style: 'display:inline', title: u.has2fa ? [u.totp && 'authenticator app', u.passkeys && `${u.passkeys} passkey(s)`].filter(Boolean).join(' + ') : 'No second factor: strongly recommended' }, u.has2fa ? '2FA ✓' : 'no 2FA')),
          h('span', null, [u.username && '@' + u.username, u.email || (u.username ? '' : 'no email set yet'), u.hasPassword && 'password set', u.mustChangePassword && 'must change password'].filter(Boolean).join(' · '))),
        h('div', { class: 'meta' }, `${u.feeds} feeds · ${u.articles} articles`, h('br'), `Last sign-in: ${fmt(u.lastLogin)}`, u.activeSessions ? ` · ${u.activeSessions} active` : '', u.disabled ? ' · disabled' : '',
          h('br'), `AI requests: ${u.aiToday || 0} today${u.role !== 'admin' && t.ai && t.ai.memberDailyLimit > 0 ? ` / ${t.ai.memberDailyLimit}` : ''} · ${u.aiLast7 || 0} in 7 days${u.role !== 'admin' && t.ai && t.ai.memberAccess === false ? ' · AI off for members' : ''}`),
        actions.length ? h('button', { type: 'button', class: 'icon-btn small-ico', title: 'Actions', onclick: (e) => { e.stopPropagation(); showMenu(e, actions); } }, ico('more')) : h('span'));
    }));
  }
  async function teamPatch(u, body) {
    try { renderTeam(await api('PATCH', `/api/team/users/${u.id}`, body)); toast('Updated'); } catch (err) { toast(err.message, true); }
  }
  async function teamPost(u, what) {
    try { const r = await api('POST', `/api/team/users/${u.id}/${what}`); renderTeam(r); toast(`Signed out of ${r.signedOut} session(s)`); } catch (err) { toast(err.message, true); }
  }
  const genPassword = () => {
    const words = ['amber', 'river', 'falcon', 'lantern', 'meadow', 'copper', 'harbor', 'violet', 'summit', 'orchid', 'pepper', 'glacier', 'canyon', 'velvet', 'ember', 'willow', 'tundra', 'saffron', 'quartz', 'cobalt'];
    const pick = () => words[crypto.getRandomValues(new Uint32Array(1))[0] % words.length];
    return `${pick()}-${pick()}-${pick()}-${crypto.getRandomValues(new Uint32Array(1))[0] % 90 + 10}`;
  };
  async function teamResetPassword(u) {
    const r = await dialog({ title: `Temporary password for ${u.name || u.email || u.username}`, message: 'They will be signed out and must choose their own password at their next sign-in. Share it with them privately.', input: { label: 'Temporary password', value: genPassword() }, buttons: [{ label: 'Set password', value: 'ok', cls: 'primary' }] });
    if (!r) return;
    try { renderTeam(await api('POST', `/api/team/users/${u.id}/password`, { password: r.value })); toast('Temporary password set'); } catch (err) { toast(err.message, true); }
  }
  async function teamReset2fa(u) {
    const ok = await dialog({ title: `Reset two-factor for ${u.name || u.email || u.username}?`, message: 'Removes their authenticator app, passkeys and recovery codes and signs them out. Only do this after confirming who they are (e.g. they lost their phone).', buttons: [{ label: 'Reset two-factor', value: 'ok', cls: 'danger' }] });
    if (!ok) return;
    try { renderTeam(await api('POST', `/api/team/users/${u.id}/reset-2fa`)); toast('Two-factor reset'); } catch (err) { toast(err.message, true); }
  }
  $('#genPw').addEventListener('click', () => { $('#newPassword').value = genPassword(); });
  $('#addPersonBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      const r = await api('POST', '/api/team/users', { name: $('#newName').value, username: $('#newUsername').value.trim() || undefined, email: $('#newEmail').value.trim() || undefined, password: $('#newPassword').value || undefined, role: $('#newRole').value });
      renderTeam(r);
      ['#newName', '#newUsername', '#newEmail', '#newPassword'].forEach((s) => ($(s).value = ''));
      toast(`${r.created.name} added. Share their username and temporary password privately.`);
    } catch (err) { toast(err.message, true); }
  }));

  async function teamRemove(u) {
    const ok = await dialog({ title: `Remove ${u.name || u.email}?`, message: 'This signs them out, removes them from the allowed list and permanently deletes their feeds, articles, notes and settings.', buttons: [{ label: 'Remove', value: 'ok', cls: 'danger' }] });
    if (!ok) return;
    try { renderTeam(await api('DELETE', `/api/team/users/${u.id}`)); toast('Removed'); } catch (err) { toast(err.message, true); }
  }
  $('#saveAuthBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const turningOn = $('#authEnabled').checked && !(teamState && teamState.auth.enabled);
    try {
      const t = await api('PUT', '/api/team/auth', {
        enabled: $('#authEnabled').checked,
        methods: { email: $('#methodEmail').checked, password: $('#methodPassword').checked },
        require2fa: $('#require2fa').checked,
        ownerEmail: $('#ownerEmail').value.trim() || undefined,
        publicUrl: $('#publicUrl').value.trim(),
        sessionHours: $('#sessionHours').value,
        linkMinutes: $('#linkMinutes').value,
        allowedEmails: $('#allowedEmails').value,
        allowedDomains: $('#allowedDomains').value,
      });
      renderTeam(t);
      const r = await api('GET', '/api/settings');
      applyMe(r);
      toast(turningOn ? ($('#methodEmail').checked ? 'Sign-in is ON. A confirmation email was sent to you.' : 'Sign-in is ON.') : 'Authentication settings saved');
    } catch (err) {
      $('#authEnabled').checked = !!(teamState && teamState.auth.enabled);
      toast(err.message, true);
    }
  }));
  $('#saveTeamBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      const t = await api('PUT', '/api/team/auth', { newUserTemplate: $('#newUserTemplate').value });
      renderTeam(t);
      toast('Team settings saved');
    } catch (err) { toast(err.message, true); }
  }));
  $('#inviteBtn').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const email = $('#inviteEmail').value.trim();
    if (!email) return toast('Enter an email address', true);
    try {
      const r = await api('POST', '/api/team/invite', { email });
      renderTeam(r);
      $('#inviteEmail').value = '';
      toast(r.sent ? `Invite sent to ${r.invited}` : `${r.invited} can now sign in (turn on email sign-in to send invites)`);
    } catch (err) { toast(err.message, true); }
  }));

  // ---------- command palette (Ctrl/⌘+K) ----------
  const palette = { open: false, items: [], active: 0, query: '', seq: 0, articles: [], loading: false, lastFocus: null, timer: 0 };
  let paletteHistActive = 0, paletteHistSeq = 0;

  // Simple fuzzy score: whole-token matches score highest, subsequence matches still count.
  function paletteScore(text, q) {
    if (!q) return 1;
    const hay = String(text || '').toLowerCase();
    let score = 0;
    for (const tok of q.toLowerCase().split(/\s+/).filter(Boolean)) {
      const i = hay.indexOf(tok);
      if (i === -1) {
        let at = 0;
        for (const ch of tok) { at = hay.indexOf(ch, at); if (at === -1) return 0; at++; }
        score += 1;
      } else {
        score += 12 + Math.max(0, 10 - i / 3) + Math.min(8, tok.length);
        if (i === 0) score += 8;
      }
    }
    return score;
  }

  function paletteCommands() {
    const out = [];
    const add = (group, label, sub, icon, run, keywords, hint) => out.push({ group, label, sub: sub || '', icon: icon || 'search', run, keywords: keywords || '', hint: hint || '' });
    const admin = root.classList.contains('is-admin');
    const isList = ['all', 'feed', 'category', 'tag', 'alert', 'saved', 'starred', 'later', 'alerts', 'hidden'].includes(state.view.type);
    const clearQ = () => { state.q = ''; const si = $('#searchInput'); if (si) si.value = ''; };
    add('Go to', 'Dashboard', 'Overview, trends and feed health', 'dashboard', () => setView({ type: 'dashboard' }));
    add('Go to', 'All articles', 'Every article in your feeds', 'newspaper', () => { clearQ(); setView({ type: 'all' }); }, 'inbox home');
    add('Go to', 'Article intelligence', 'AI-combined headlines and alert stories', 'sparkle', () => setView({ type: 'intelligence' }), 'headlines ai stories');
    if (state.cves.enabled) {
      add('Go to', 'CVE tracker', 'Latest vulnerabilities, KEV and ransomware flags', 'bug', () => setView({ type: 'cves' }), 'vulnerability nvd cisa');
      add('Go to', 'CVE dashboard', 'Charts and trends for CVEs', 'shield', () => setView({ type: 'cve-dashboard' }), 'vulnerability');
    }
    add('Go to', 'All alerts', 'Articles flagged by your alert rules', 'flag', () => { clearQ(); setView({ type: 'alerts' }); }, 'flagged');
    add('Go to', 'Starred', 'Articles you starred', 'star', () => setView({ type: 'starred' }), 'favourites favorites');
    add('Go to', 'Read later', 'Your reading list', 'bookmark', () => setView({ type: 'later' }), 'bookmarks saved');
    add('Go to', 'Filtered out', 'Articles hidden by rules or manually', 'eye-off', () => setView({ type: 'hidden' }), 'hidden muted');
    savedSearches().forEach((s) => add('Saved searches', s.name, savedSummary(s), 'bookmark', () => setView({ type: 'saved', id: s.id }), 'smart view saved search'));
    const curDash = state.dash && state.dash.currentId;
    (Array.isArray(state.settings && state.settings.dashboards) ? state.settings.dashboards : []).forEach((d) => add('Dashboards', d.name || 'Dashboard', 'Custom dashboard', 'chart', () => {
      state.dash.currentId = d.id;
      try { localStorage.setItem('sf-dashboard', d.id); } catch (e) {}
      setView({ type: 'dashboard' });
    }, 'tiles custom', curDash === d.id ? 'current' : ''));
    categories().forEach((c) => add('Folders', c, 'Folder', 'folder', () => setView({ type: 'category', id: c }), 'category'));
    state.feeds.forEach((f) => add('Feeds', f.title || f.url, (f.category || 'Uncategorized') + (f.unread ? ` · ${f.unread} unread` : ''),
      f.type === 'saved' ? 'bookmark' : f.type === 'search' ? 'search' : f.type === 'monitor' ? 'eye' : 'rss',
      () => setView({ type: 'feed', id: f.id }), `${f.url || ''} ${f.category || ''}`));
    add('Actions', 'Refresh all feeds', 'Fetch new articles now', 'refresh', () => refreshAll(), 'reload sync', 'r');
    add('Actions', 'Generate headlines', 'Run Article intelligence on All articles now', 'sparkle', () => { setView({ type: 'intelligence' }); generateIntelligence(); }, 'article intelligence ai combined');
    add('Actions', 'AI briefing', 'Summarise recent articles with AI', 'sparkle', () => openBriefing(), 'summary digest report');
    add('Actions', 'Add feed or source…', 'RSS, website, news search, social, monitor, catalogue…', 'plus', () => openAdd('rss'), 'subscribe rss');
    add('Actions', 'Save page…', 'Clip a web page into Saved pages and Read later', 'bookmark', () => openAdd('save'), 'clip bookmark');
    add('Actions', 'Save current search…', 'Keep the current search, filter, tag or feed as a sidebar smart view', 'plus', () => saveCurrentSearch(), 'smart view saved search bookmark');
    add('Actions', 'New alert…', 'Flag articles that match words or phrases', 'flag', () => openAlert(), 'keyword monitor');
    add('Actions', 'New folder…', 'Group feeds together', 'folder-plus', () => newFolder(), 'category');
    if (isList) add('Actions', 'Mark all in view read', 'Mark every article in the current list as read', 'check', () => { const b = $('#markAllBtn'); if (b) b.click(); }, 'read clear');
    add('Actions', 'Toggle sidebar', 'Show or hide the sidebar', 'panel', () => toggleSidebar(), 'layout collapse', '[');
    add('Actions', 'Clear search', 'Clear the search box and show All articles', 'close', () => { clearQ(); setView({ type: 'all' }); }, 'reset');
    add('Settings', 'Appearance settings', 'Theme, fonts, layout and reading width', 'theme', () => openSettings('appearance'), 'theme dark light font layout');
    add('Settings', 'Alert Rules', 'Sort, tag, star or hide articles automatically', 'sliders', () => openSettings('rules'), 'automation mute dedupe rules');
    add('Settings', 'Offline reading', 'Save recent articles on this device', 'books', () => openSettings('general'), 'offline cache');
    add('Settings', 'Email alerts & digest', 'Instant alerts, daily digest and digest design', 'mail', () => openSettings('notifications'), 'email digest smtp');
    if (admin) add('Settings', 'AI settings', 'Providers, models, automatic headlines and briefing options', 'sparkle', () => openSettings('ai'), 'openai anthropic model intelligence schedule');
    add('Settings', 'General settings', 'App name, refresh interval, quick add, CVE tracker, birthday', 'settings', () => openSettings('general'), 'general quick add');
    if (!(window.matchMedia && window.matchMedia('(max-width: 820px)').matches)) add('Help', 'Keyboard shortcuts', 'View all keyboard shortcuts', 'keyboard', () => openShortcuts(), 'keys help ctrl /');
    if (admin) add('Settings', 'Authentication', 'Sign-in methods, 2FA, sessions and allowlist', 'shield', () => openSettings('auth'), 'sign in login allowlist sessions 2fa security');
    if (admin) add('Settings', 'Team', 'Members, invites and new member defaults', 'users', () => openSettings('team'), 'users invite team members roles');
    if (admin) add('Settings', 'Run setup wizard', 'Open the first-run setup wizard', 'sparkle', () => openWebSetup(0, false), 'setup onboarding configure wizard');
    return out;
  }

  function paletteItems() {
    const q = palette.query.trim();
    const all = paletteCommands();
    let cmds;
    if (!q) cmds = all;
    else {
      cmds = all
        .map((c) => ({ c, score: paletteScore(c.label, q) * 2 + paletteScore(`${c.sub} ${c.keywords} ${c.group}`, q) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 18)
        .map((x) => x.c);
    }
    const items = cmds.map((c) => ({ group: c.group, label: c.label, sub: c.sub, icon: c.icon, hint: c.hint, run: c.run }));
    if (q.length >= 2) {
      if (palette.loading && !palette.articles.length) items.push({ kind: 'note', group: 'Articles', label: 'Searching articles…' });
      else if (palette.articles.length) {
        palette.articles.forEach((a) => items.push({
          group: 'Articles', label: a.title || '(untitled)',
          sub: [a.feedTitle, a.published ? ago(a.published) : ''].filter(Boolean).join(' · '),
          icon: 'newspaper', run: () => openPaletteArticle(a.id),
        }));
      }
    }
    return items;
  }

  function markPaletteActive() {
    const rows = $$('#paletteList .palette-item');
    rows.forEach((el, i) => {
      const on = i === palette.active;
      el.classList.toggle('on', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
    const input = $('#paletteInput');
    if (input) input.setAttribute('aria-activedescendant', rows.length ? 'paletteItem' + palette.active : '');
    if (!rows.length && input) input.removeAttribute('aria-activedescendant');
  }

  function renderPalette() {
    const listEl = $('#paletteList');
    if (!listEl) return;
    const q = palette.query.trim();
    const items = paletteItems();
    const selectable = items.filter((i) => i.kind !== 'note');
    palette.items = selectable;
    if (!selectable.length && !items.some((i) => i.kind === 'note')) {
      items.push({ kind: 'note', label: q ? `No commands or articles match “${q}”.` : 'Nothing to show yet.' });
    }
    if (palette.active >= selectable.length) palette.active = Math.max(0, selectable.length - 1);
    if (palette.active < 0) palette.active = 0;
    const frag = document.createDocumentFragment();
    let idx = -1, lastGroup = null;
    for (const it of items) {
      if (it.group && it.group !== lastGroup) {
        frag.append(h('div', { class: 'palette-group', role: 'presentation' }, it.group));
        lastGroup = it.group;
      }
      if (it.kind === 'note') { frag.append(h('div', { class: 'palette-note muted small' }, it.label)); continue; }
      idx++;
      const my = idx;
      frag.append(h('button', {
        type: 'button', class: 'palette-item' + (my === palette.active ? ' on' : ''), id: 'paletteItem' + my, role: 'option',
        'aria-selected': my === palette.active ? 'true' : 'false',
        onmouseenter: () => { if (palette.active !== my) { palette.active = my; markPaletteActive(); } },
        onclick: () => runPaletteItem(my),
      },
        h('span', { class: 'palette-ico', 'aria-hidden': 'true' }, ico(it.icon || 'search')),
        h('span', { class: 'palette-text' }, h('span', { class: 'palette-label' }, it.label), it.sub ? h('span', { class: 'palette-sub' }, it.sub) : null),
        it.hint ? h('kbd', { class: 'palette-hint' }, it.hint) : null));
    }
    listEl.replaceChildren(frag);
    listEl.scrollTop = 0;
    markPaletteActive();
  }

  function runPaletteItem(i) {
    const it = palette.items[i];
    if (!it) return;
    closePalette();
    try {
      const r = it.run();
      if (r && typeof r.catch === 'function') r.catch((err) => toast(err.message, true));
    } catch (err) { toast(err.message, true); }
  }

  function openPaletteArticle(id) {
    if (!id) return;
    if (state.view.type === 'intelligence') { state.intel.articleId = id; openArticle(id); return; }
    if (['dashboard', 'cves', 'cve-dashboard'].includes(state.view.type)) setView({ type: 'all' });
    openArticle(id);
  }

  function resetPalette() {
    if (!palette.open) return;
    palette.open = false;
    palette.seq++;
    clearTimeout(palette.timer);
    const lf = palette.lastFocus;
    palette.lastFocus = null;
    if (lf && typeof lf.focus === 'function' && document.contains(lf)) { try { lf.focus({ preventScroll: true }); } catch (e) {} }
  }
  function openPalette() {
    const modal = $('#paletteModal'), input = $('#paletteInput');
    if (!modal || !input) return;
    if (palette.open) { input.focus(); input.select(); return; }
    $$('.popover').forEach((p) => p.classList.add('hidden'));
    palette.open = true;
    palette.lastFocus = document.activeElement;
    palette.query = '';
    palette.active = 0;
    palette.articles = [];
    palette.loading = false;
    palette.items = [];
    palette.seq++;
    clearTimeout(palette.timer);
    input.value = '';
    modal.classList.remove('hidden');
    // Give the Android/WebView back button a history entry to consume, so pressing
    // back closes the palette instead of leaving the app.
    try {
      const histId = ++paletteHistSeq;
      history.pushState({ ...(history.state || {}), sfPalette: histId }, '');
      paletteHistActive = histId;
    } catch (e) {}
    renderPalette();
    playMobileSlide('#paletteModal');
    const mobileSlide = window.matchMedia && window.matchMedia('(max-width: 820px)').matches;
    setTimeout(() => { if (palette.open) input.focus({ preventScroll: true }); }, mobileSlide ? 230 : 20);
  }
  function closePalette(fromHistory) {
    const modal = $('#paletteModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    if (!fromHistory && paletteHistActive) {
      paletteHistActive = 0;
      try { history.back(); } catch (e) {}
    }
  }
  window.addEventListener('popstate', () => {
    if (!paletteHistActive) return;
    paletteHistActive = 0;
    const modal = $('#paletteModal');
    if (modal && !modal.classList.contains('hidden')) closePalette(true);
  });
  function togglePalette() {
    const modal = $('#paletteModal');
    if (modal && !modal.classList.contains('hidden')) closePalette();
    else openPalette();
  }
  new MutationObserver(() => { if (palette.open && $('#paletteModal').classList.contains('hidden')) resetPalette(); })
    .observe($('#paletteModal'), { attributes: true, attributeFilter: ['class'] });

  async function paletteSearchArticles(q) {
    const seq = ++palette.seq;
    let items = [];
    try {
      const p = new URLSearchParams({ q, sort: 'newest', offset: 0, limit: 8 });
      const d = await api('GET', '/api/articles?' + p);
      items = Array.isArray(d.items) ? d.items.slice(0, 8) : [];
    } catch (e) { items = []; }
    if (seq !== palette.seq || !palette.open) return;
    palette.articles = items;
    palette.loading = false;
    renderPalette();
  }

  $('#paletteInput').addEventListener('input', (e) => {
    palette.query = e.target.value;
    palette.active = 0;
    palette.seq++;
    clearTimeout(palette.timer);
    palette.articles = [];
    const q = palette.query.trim();
    if (q.length < 2) { palette.loading = false; renderPalette(); return; }
    palette.loading = true;
    renderPalette();
    palette.timer = setTimeout(() => paletteSearchArticles(q), 180);
  });
  $('#paletteInput').addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const n = palette.items.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (n) { palette.active = (palette.active + 1) % n; markPaletteActive(); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) { palette.active = (palette.active - 1 + n) % n; markPaletteActive(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runPaletteItem(palette.active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePalette();
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  });
  $('#paletteBtn').addEventListener('click', () => openPalette());

  // ---------- share target (PWA share sheet) ----------
  function parseShareTarget() {
    if (location.pathname !== '/share') return null;
    const sp = new URLSearchParams(location.search);
    const rawUrl = (sp.get('url') || '').trim();
    const text = (sp.get('text') || '').trim();
    const title = (sp.get('title') || '').trim();
    const firstUrl = (v) => {
      const m = String(v || '').match(/https?:\/\/[^\s<>"']+/i);
      if (!m) return '';
      const cleaned = m[0].replace(/[),.;!?…]+$/, '');
      try { const u = new URL(cleaned); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch (e) { return ''; }
    };
    return { url: firstUrl(rawUrl) || firstUrl(text), text: text.slice(0, 1000), title: title.slice(0, 300) };
  }
  function openShareTarget(info) {
    const body = $('#shareBody');
    if (!body) return;
    const urlInp = h('input', { type: 'url', value: info.url || '', placeholder: 'https://example.com/article', autocomplete: 'off' });
    const msg = h('div', { class: 'share-msg', role: 'alert' });
    const linkOf = () => {
      const raw = urlInp.value.trim();
      try { const u = new URL(raw); return /^https?:$/.test(u.protocol) ? u.href : null; } catch (e) { return null; }
    };
    const finish = () => {
      if (location.pathname !== '/share') return;
      try { history.replaceState(null, '', '/'); } catch (e) {}
    };
    const run = async (btn, fn) => {
      const href = linkOf();
      if (!href) { msg.textContent = 'Enter a full http:// or https:// link to share.'; urlInp.focus(); return; }
      await busy(btn, async () => {
        try { await fn(href); closeModal(body); finish(); }
        catch (err) { msg.textContent = err.message || String(err); }
      });
    };
    const savePage = async (href) => {
      const r = await api('POST', '/api/saved', { url: href });
      toast('Saved: ' + r.title);
      await loadFeeds();
      setView({ type: 'later' });
      openArticle(r.id);
    };
    const addFeed = async (href) => {
      const f = await api('POST', '/api/feeds', { url: href });
      toast('Added ' + f.title);
      await loadFeeds();
      setView({ type: 'feed', id: f.id });
    };
    const analyze = async (href) => {
      const r = await api('POST', '/api/saved', { url: href });
      await loadFeeds();
      setView({ type: 'later' });
      let aiErr = null;
      try { await api('POST', '/api/articles/' + encodeURIComponent(r.id) + '/analyze'); }
      catch (err) { aiErr = err.message || String(err); }
      await openArticle(r.id);
      if (aiErr) toast('Saved. AI analysis could not run: ' + aiErr, true);
      else toast('Saved and analysed: ' + r.title);
    };
    body.replaceChildren(
      h('p', { class: 'muted small', style: 'margin:0 0 8px' }, 'Choose what to do with the shared link.'),
      info.title ? h('div', { class: 'share-title' }, info.title) : null,
      h('label', null, 'Link', urlInp),
      info.text && info.text !== info.url && info.text !== info.title ? h('p', { class: 'share-text muted small' }, info.text) : null,
      msg,
      h('div', { class: 'share-actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: (e) => run(e.currentTarget, savePage) }, ico('bookmark'), 'Save page'),
        h('button', { type: 'button', class: 'btn', onclick: (e) => run(e.currentTarget, addFeed) }, ico('rss'), 'Add feed'),
        h('button', { type: 'button', class: 'btn', onclick: (e) => run(e.currentTarget, analyze) }, ico('sparkle'), 'Analyze with AI'),
        h('button', { type: 'button', class: 'btn', onclick: () => {
          const href = linkOf();
          if (!href) { msg.textContent = 'Enter a full http:// or https:// link to open.'; urlInp.focus(); return; }
          window.open(href, '_blank', 'noopener'); closeModal(body); finish();
        } }, ico('external'), 'Open link')),
      h('div', { class: 'row-end', style: 'margin-top:10px' },
        h('button', { type: 'button', class: 'btn', onclick: () => { closeModal(body); finish(); } }, 'Cancel')));
    $('#shareModal').classList.remove('hidden');
    setTimeout(() => { if (document.activeElement !== urlInp && !urlInp.value) urlInp.focus(); }, 30);
  }
  $('#saveSearchBtn').addEventListener('click', () => saveCurrentSearch());

  // ---------- keyboard shortcuts ----------
  function openShortcuts() {
    const menu = $('#userMenu'); if (menu) menu.classList.add('hidden');
    const modal = $('#shortcutsModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    setTimeout(() => {
      const b = modal.querySelector('.close');
      if (b && !modal.classList.contains('hidden')) b.focus({ preventScroll: true });
    }, 30);
  }
  $('#shortcutsBtn').addEventListener('click', openShortcuts);
  $('#shortcutsSettingsBtn').addEventListener('click', () => { closeModal($('#shortcutsSettingsBtn')); openShortcuts(); });
  $('#emptyShortcutsBtn').addEventListener('click', openShortcuts);

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key || '').toLowerCase() === 'k') {
      e.preventDefault();
      togglePalette();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key || '') === '/') {
      e.preventDefault();
      openShortcuts();
      return;
    }
    if (palette.open && e.key === 'Escape') {
      e.preventDefault();
      closePalette();
      return;
    }
    if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const open = $$('.modal:not(.hidden)');
    // Esc closes the innermost thing first: an open menu, then the card-view article panel.
    if (e.key === 'Escape' && !$$('.modal:not(.hidden)').length && $$('.popover:not(.hidden)').length) {
      $$('.popover').forEach((p) => p.classList.add('hidden'));
      return;
    }
    if (e.key === 'Escape' && root.classList.contains('cards-view') && document.body.classList.contains('reading') && !$$('.modal:not(.hidden)').length && state.view.type !== 'dashboard') {
      closeReader();
      return;
    }
    if (e.key === 'Escape' && state.view.type === 'cves' && state.cves.current && !$$('.modal:not(.hidden)').length) {
      closeCveReader();
      return;
    }
    if (e.key === 'Escape') {
      open.forEach((m) => m.classList.add('hidden'));
      $$('.popover').forEach((p) => p.classList.add('hidden'));
      if (!open.length && state.sel.size) { state.sel.clear(); renderList(); }
      return;
    }
    if (open.length) return;
    const k = e.key;
    if (k === 'j' || k === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (k === 'k' || k === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (k === 's') toggleStar();
    else if (k === 'l') toggleLater();
    else if (k === 'm') toggleRead();
    else if (k === 'a') analyze();
    else if (k === 'f') loadFull();
    else if (k === 'x' && state.selectedId) toggleSel(state.selectedId);
    else if (k === 'r') refreshAll();
    else if (k === '[') toggleSidebar();
    else if (k === 'v' && state.current && safeHttp(state.current.link)) window.open(state.current.link, '_blank', 'noopener');
    else if (k === '/') { e.preventDefault(); openContentSearch(); }
  });

  // ---------- tutorial ----------
  const TOUR = [
    {
      kicker: 'Welcome', title: 'Your workspace is ready',
      text: 'It starts blank on purpose — no feeds, no noise. You choose exactly what lands here, and everything in this workspace is yours alone.',
      points: ['Blank by default: only the sources you add', 'Your own folders, alerts, rules and theme', 'Nothing here changes your teammates’ workspaces'],
    },
    {
      kicker: 'Add sources', title: 'Bring in the news you care about',
      text: 'Click Add in the top bar and choose whichever way suits you best.',
      points: ['RSS / Website: paste a feed URL or any site address', 'Bulk URLs: paste a list or upload TXT, CSV or OPML, and optionally pick a folder', 'News search, Social & video, Monitor page and Save page', 'Catalogue: tick from 25+ built-in security sources'],
    },
    {
      kicker: 'Organise', title: 'Folders keep things tidy',
      text: 'Create folders in the sidebar with the New folder button, or pick one while adding sources. Right-click almost anything for more actions.',
      points: ['Drag feeds between folders whenever you like', 'Bulk add can file everything into an existing or new folder', 'Resize panes by dragging their edges; press [ to hide the sidebar'],
    },
    {
      kicker: 'Read', title: 'Read your way',
      text: 'Unread is the default view. Click an article to open it in the reader on the right; press f to fetch the full page.',
      points: ['j / k move between articles · s star · l read later · m read/unread', 'Add private notes and tags to any article', 'Search everything with /, switch Unread/All, or try Cards view'],
    },
    {
      kicker: 'Alerts & rules', title: 'Let alerts find the signal',
      text: 'Create alerts under Alerts in the sidebar to flag words or phrases that matter to you. Rules can sort, tag, star or hide articles automatically.',
      points: ['Alerts can email you, show desktop notifications and star articles', 'Alert Rules live in Settings → Alert Rules', 'The Dashboard shows trends, top sources and feed health'],
    },
    {
      kicker: 'Make it yours', title: 'Ready when you are',
      text: 'That’s everything you need to get going. Add your first feed below, or load the built-in security sources if you’d rather start with a full briefing.',
      points: ['Reopen this tutorial anytime from your profile menu or Settings → General', 'Pick a theme, fonts and reading layout in Settings → Appearance', 'If AI is switched on, try AI Briefing and article analysis'],
    },
  ];
  let tourStep = 0, tourOpen = false;

  function tourArt(i) {
    const logo = () => {
      const l = $('#brandDefault').cloneNode(true);
      l.removeAttribute('id'); l.classList.remove('hidden'); l.setAttribute('aria-hidden', 'true');
      return l;
    };
    if (i === 0) return [
      h('div', { class: 'ta-logo' }, logo()),
      h('div', { class: 'ta-title' }, 'Your workspace'),
      h('div', { class: 'ta-sub' }, 'Blank · private · ready'),
      h('div', { class: 'ta-stats' },
        h('div', { class: 'ta-stat' }, h('b', null, '0'), h('span', null, 'feeds')),
        h('div', { class: 'ta-stat' }, h('b', null, '0'), h('span', null, 'unread')),
        h('div', { class: 'ta-stat' }, h('b', null, '0'), h('span', null, 'alerts'))),
    ];
    if (i === 1) {
      const chip = (iconName, label, on) => h('div', { class: 'ta-chip' + (on ? ' on' : '') }, ico(iconName), label);
      return [
        h('div', { class: 'ta-chips' },
          chip('plus', 'RSS / Website', true), chip('download', 'Bulk URLs', true), chip('search', 'News search'), chip('grid', 'Catalogue'), chip('play', 'Social & video'), chip('eye', 'Monitor page')),
        h('div', { class: 'ta-sub', style: 'text-align:center;margin:2px 0 0' }, 'Pick any source type from Add'),
      ];
    }
    if (i === 2) {
      const folder = (name, n, on) => h('div', { class: 'ta-folder' + (on ? ' on' : '') }, ico('folder'), name, h('span', { class: 'n' }, n));
      return [
        folder('News', '3 feeds', true), folder('Research', '5 feeds'), folder('Vendors', '2 feeds'),
        h('div', { class: 'ta-sub', style: 'text-align:center;margin:4px 0 0' }, 'Drag a feed onto any folder'),
      ];
    }
    if (i === 3) {
      const row = (unread, width, star) => h('div', { class: 'ta-art-row' },
        h('span', { class: 'dot', style: unread ? null : 'opacity:.2' }),
        h('span', { class: 'bars' }, h('i', { style: `width:${width}%` }), h('i')),
        star ? h('span', { class: 'star' }, ico('star', 'fill')) : null);
      return [
        row(true, 92, false), row(false, 78, true), row(true, 86, false),
        h('div', { class: 'ta-keys' }, h('kbd', null, 'j'), h('kbd', null, 'k'), 'move', h('kbd', null, 's'), 'star', h('kbd', null, 'l'), 'later'),
      ];
    }
    if (i === 4) return [
      h('div', { class: 'ta-alert' },
        h('div', { class: 'hd' }, h('span', { class: 'alert-dot', style: 'background:#ef4444' }), 'ransomware'),
        h('div', { class: 'badges' }, h('span', null, ico('mail'), 'Email'), h('span', null, ico('bell'), 'Desktop'), h('span', null, ico('star'), 'Star'))),
      h('div', { class: 'ta-alert' },
        h('div', { class: 'hd' }, h('span', { class: 'alert-dot', style: 'background:#4f8cff' }), 'Rule: zero-day'),
        h('div', { class: 'badges' }, h('span', null, '# urgent'), h('span', null, ico('star'), 'Star'), h('span', null, 'Hide webinar'))),
      h('div', { class: 'ta-sub', style: 'text-align:center;margin:2px 0 0' }, 'Alerts flag; rules sort automatically'),
    ];
    return [
      h('div', { class: 'ta-swatches' }, ...THEMES.slice(0, 7).map((t) => h('i', { style: `background:${t.c[1]};border-color:${t.c[3]}`, title: t.name }))),
      h('div', { class: 'ta-folder on' }, ico('dashboard'), 'Dashboard', h('span', { class: 'n' }, 'stats')),
      h('div', { class: 'ta-folder' }, ico('grid'), 'Cards view', h('span', { class: 'n' }, 'layout')),
      h('div', { class: 'ta-folder' }, ico('sparkle'), 'AI briefing', h('span', { class: 'n' }, 'optional')),
    ];
  }

  function renderTour() {
    const step = TOUR[tourStep], last = tourStep === TOUR.length - 1;
    const modal = $('#tourModal');
    const blank = !hasSubscriptions();
    $('#tourKicker').textContent = `Step ${tourStep + 1} of ${TOUR.length} · ${step.kicker}`;
    $('#tourHead').textContent = step.title;
    $('#tourText').textContent = last && !blank
      ? 'That’s everything you need to get going. Reopen this tutorial anytime from your profile menu or Settings → General.'
      : step.text;
    $('#tourPoints').replaceChildren(...step.points.map((p) => h('li', null, p)));
    $('#tourArt').replaceChildren(...tourArt(tourStep));
    $('#tourDots').replaceChildren(...TOUR.map((_, i) => h('button', {
      type: 'button', class: 'tour-dot' + (i === tourStep ? ' on' : ''), role: 'tab', 'aria-label': `Step ${i + 1}`,
      'aria-selected': i === tourStep ? 'true' : 'false', onclick: () => { tourStep = i; renderTour(); },
    })));
    $('#tourBack').classList.toggle('hidden', tourStep === 0);
    $('#tourSkip').classList.toggle('hidden', last);
    $('#tourNext').classList.toggle('hidden', last);
    $('#tourDone').classList.toggle('hidden', !last);
    $('#tourCta').classList.toggle('hidden', !(last && blank));
    modal.scrollTop = 0;
    setTimeout(() => { const f = last ? $('#tourDone') : $('#tourNext'); if (tourOpen && f && !modal.classList.contains('hidden')) f.focus({ preventScroll: true }); }, 30);
  }

  function openTour(start) {
    tourStep = Math.max(0, Math.min(TOUR.length - 1, Number(start) || 0));
    tourOpen = true;
    renderTour();
    $('#tourModal').classList.remove('hidden');
  }

  function finishTour() {
    if (!tourOpen) return;
    tourOpen = false;
    if (state.tutorialPending) {
      state.tutorialPending = false;
      api('POST', '/api/onboarding/complete').catch(() => {});
    }
  }
  new MutationObserver(() => { if (tourOpen && $('#tourModal').classList.contains('hidden')) finishTour(); })
    .observe($('#tourModal'), { attributes: true, attributeFilter: ['class'] });

  $('#tourNext').addEventListener('click', () => { if (tourStep < TOUR.length - 1) { tourStep++; renderTour(); } });
  $('#tourBack').addEventListener('click', () => { if (tourStep > 0) { tourStep--; renderTour(); } });
  $('#tourSkip').addEventListener('click', () => $('#tourModal').classList.add('hidden'));
  $('#tourDone').addEventListener('click', () => $('#tourModal').classList.add('hidden'));
  $('#tourAdd').addEventListener('click', () => { closeModal($('#tourAdd')); openAdd('rss'); });
  $('#tourDefaults').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    closeModal(btn);
    busy(btn, addDefaultSources);
  });
  $('#tourBtn').addEventListener('click', () => { $('#userMenu').classList.add('hidden'); openTour(0); });
  $('#tourSettingsBtn').addEventListener('click', () => { closeModal($('#tourSettingsBtn')); openTour(0); });

  // ---------- Android-only first-run introduction ----------
  const ANDROID_INTRO_KEY = 'sf-android-intro-v1';
  function isAndroidApp() {
    try {
      if (window.SarecurityApp && typeof window.SarecurityApp.isAndroidApp === 'function' && window.SarecurityApp.isAndroidApp()) return true;
    } catch (e) {}
    if (/ SarecurityAndroid\b/.test(navigator.userAgent || '')) return true;
    return !!(window.SarecurityTheme || window.SarecurityPasskey);
  }
  root.classList.toggle('android-app', isAndroidApp());
  function androidIntroSeen() { try { return localStorage.getItem(ANDROID_INTRO_KEY) === '1'; } catch (e) { return false; } }
  const ANDROID_INTRO = [
    { kicker: 'Android app', title: 'A few extras made for Android', text: 'A quick look at the features that only appear in the Android app. You can skip this and change any of them later in Settings.', points: ['Notifications for alerts on your phone', 'Android Auto playback in the car', 'Multiple launcher app icons to choose from', 'Optional private AI with Gemini Nano'] },
    { kicker: 'Notifications', title: 'Stay on top of alerts', text: 'Allow notifications for the app so Android can show alerts when articles match your alert rules. You can change the permission any time in Android settings.', points: ['Review the notification permission below', 'Android asks once when the app first opens', 'Manage alerts in the sidebar under Alerts'] },
    { kicker: 'Android Auto', title: 'Listen in the car', text: 'Pair the app with Android Auto once and browse Latest news, Unread, Alerts and Saved pages on the car screen, with articles read aloud.', points: ['Open Settings -> General -> Android Auto', 'Tap Connect Android Auto to create a pairing code', 'Enable Unknown sources in Android Auto for sideloaded apps'] },
    { kicker: 'App icon', title: 'Choose your app icon', text: 'Pick the launcher icon you like best. You can change it again from Settings -> General.', points: ['22 theme colours to choose from'] },
    { kicker: 'Gemini Nano', title: 'Optional private AI on this device', text: 'Gemini Nano runs AI prompts locally on this Android device using ML Kit GenAI / AICore. It is optional: interactive AI actions fall back to your server-side AI provider whenever Nano is not ready, and background tasks always use the server-side provider.', points: ['Private and on-device: no server AI request for interactive prompts', 'Needs a supported Android device with AICore', 'You can also configure it later in Settings -> AI'] },
  ];
  let andIntroStep = 0, andIntroOpen = false, andIntroNano = false;

  function androidIntroArt(step) {
    const chip = (iconName, label, on) => h('div', { class: 'ta-chip' + (on ? ' on' : '') }, ico(iconName), label);
    if (step === 0) return [
      h('div', { class: 'ta-chips' }, chip('bell', 'Notifications', true), chip('play', 'Android Auto', true), chip('grid', 'App icon', true), chip('sparkle', 'Gemini Nano', true)),
      h('div', { class: 'ta-sub', style: 'text-align:center;margin:2px 0 0' }, 'Built into the Android app'),
    ];
    if (step === 1) return [
      h('div', { class: 'ta-alert' }, h('div', { class: 'hd' }, ico('bell'), 'New alert'), h('div', { class: 'badges' }, h('span', null, APP()), h('span', null, 'Alerts'))),
      h('div', { class: 'ta-sub', style: 'text-align:center;margin:2px 0 0' }, 'Allow notifications to stay informed'),
    ];
    if (step === 2) return [
      h('div', { class: 'ta-folder on' }, ico('play'), 'Latest news', h('span', { class: 'n' }, 'Read aloud')),
      h('div', { class: 'ta-folder' }, ico('bell'), 'Alerts', h('span', { class: 'n' }, 'In the car')),
      h('div', { class: 'ta-folder' }, ico('volume'), 'Android Auto', h('span', { class: 'n' }, 'Hands-free')),
    ];
    if (step === 3) return [
      h('div', { class: 'ta-swatches' }, ...THEMES.slice(0, 7).map((t) => h('i', { style: `background:${t.c[1]};border-color:${t.c[3]}`, title: t.name }))),
      h('div', { class: 'ta-folder on' }, ico('grid'), 'App icon'),
    ];
    return [
      h('div', { class: 'ta-chips' }, chip('sparkle', 'Gemini Nano', true), chip('lock', 'On-device', true)),
      h('div', { class: 'ta-sub', style: 'text-align:center;margin:2px 0 0' }, 'Private - optional - local'),
      h('div', { class: 'ta-folder on' }, ico('phone'), 'Android device', h('span', { class: 'n' }, 'AICore')),
    ];
  }

  function androidNotifAllowed() {
    try {
      if (window.SarecurityApp && typeof window.SarecurityApp.notificationsEnabled === 'function') return !!window.SarecurityApp.notificationsEnabled();
    } catch (e) {}
    return null;
  }

  function nanoChipSvg() {
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs, cls) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
      if (cls) n.setAttribute('class', cls);
      return n;
    };
    const svg = el('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' }, 'ng-chip');
    const gradId = 'ng-diamond-grad-' + (++nanoChipSeq);
    const defs = el('defs');
    const lg = el('linearGradient', { id: gradId, x1: '0%', y1: '100%', x2: '100%', y2: '0%' });
    [['0%', '#2f80ff'], ['55%', '#6c8cfa'], ['100%', '#b19cff']].forEach(([offset, color]) => lg.append(el('stop', { offset, 'stop-color': color })));
    defs.append(lg);
    svg.append(defs);
    const pins = el('g', null, 'ng-pins');
    [[24, 17, 24, 11], [32, 17, 32, 11], [40, 17, 40, 11],
     [24, 47, 24, 53], [32, 47, 32, 53], [40, 47, 40, 53],
     [17, 24, 11, 24], [17, 32, 11, 32], [17, 40, 11, 40],
     [47, 24, 53, 24], [47, 32, 53, 32], [47, 40, 53, 40]].forEach(([x1, y1, x2, y2]) =>
      pins.append(el('line', { x1, y1, x2, y2 }, 'ng-pin')));
    svg.append(pins);
    svg.append(el('rect', { x: 17, y: 17, width: 30, height: 30, rx: 6 }, 'ng-body'));
    svg.append(el('rect', { x: 24.5, y: 24.5, width: 15, height: 15, rx: 2.5 }, 'ng-die'));
    svg.append(el('rect', { x: 29.5, y: 29.5, width: 5, height: 5, rx: 1.8 }, 'ng-dot'));
    // Spinning AI diamond badge in the top-right foreground.
    const badge = el('g', { transform: 'translate(44.5 19.5)' });
    const spin = el('g', null, 'ng-ai-badge');
    // Large foreground diamond: about 25% of the CPU body area (22.4 x 20.4 diamond in a 30 x 30 body).
    spin.append(el('path', { d: 'M0 -10 C0.8 -4.6 4.6 -1.1 10 0 C4.6 1.1 0.8 4.6 0 10 C-0.8 4.6 -4.6 1.1 -10 0 C-4.6 -1.1 -0.8 -4.6 0 -10 Z', fill: `url(#${gradId})`, stroke: 'none', transform: 'scale(1.12)' }, 'ng-diamond'));
    badge.append(spin);
    svg.append(badge);
    return svg;
  }

  async function refreshAndroidIntroNano() {
    const st = $('#androidIntroNanoStatus'), dl = $('#androidIntroNanoDownload');
    if (!st) return;
    if (!window.sfNano) { st.textContent = 'Gemini Nano is not available in this app version.'; if (dl) dl.classList.add('hidden'); return; }
    try {
      const info = await window.sfNano.describe();
      if (!st.isConnected) return;
      st.textContent = info.text;
      if (dl) dl.classList.toggle('hidden', !(info.state === 'downloadable' && root.classList.contains('is-admin')));
    } catch (e) {
      if (!st.isConnected) return;
      st.textContent = e.message || 'Could not check Gemini Nano.';
      if (dl) dl.classList.add('hidden');
    }
  }

  async function saveAndroidIntroNano() {
    if (!root.classList.contains('is-admin') || !state.settings) return;
    const ai = state.settings.ai || {};
    const cur = !!(ai.enabled && (ai.preferNano === true || ai.provider === 'nano'));
    if (andIntroNano === cur) return;
    try {
      const body = andIntroNano ? { ai: { enabled: true, preferNano: true } } : { ai: { preferNano: false } };
      const r = await api('PUT', '/api/settings', body);
      state.settings = r.settings;
      syncNanoProvider();
      syncNanoButtons();
      refreshNanoButtonSupport();
      toast(andIntroNano ? 'Gemini Nano preference saved' : 'Gemini Nano preference turned off');
    } catch (e) { toast('Could not save Gemini Nano setting: ' + (e.message || e), true); }
  }

  function finishAndroidIntro(nextTour = true) {
    if (!andIntroOpen) return;
    andIntroOpen = false;
    $('#androidIntroModal').classList.add('hidden');
    try { localStorage.setItem(ANDROID_INTRO_KEY, '1'); } catch (e) {}
    saveAndroidIntroNano().finally(() => {
      if (!nextTour) return;
      if (root.classList.contains('is-admin') && !state.setupDone) openWebSetup(0, true);
      else if (state.tutorialPending) openTour(0);
    });
  }

  function renderAndroidIntro() {
    const modal = $('#androidIntroModal');
    const step = ANDROID_INTRO[andIntroStep], last = andIntroStep === ANDROID_INTRO.length - 1;
    $('#androidIntroKicker').textContent = `Step ${andIntroStep + 1} of ${ANDROID_INTRO.length} - ${step.kicker}`;
    $('#androidIntroHead').textContent = step.title;
    $('#androidIntroText').textContent = step.text;
    $('#androidIntroPoints').replaceChildren(...step.points.map((p) => h('li', null, p)));
    $('#androidIntroArt').replaceChildren(...androidIntroArt(andIntroStep));
    $('#androidIntroDots').replaceChildren(...ANDROID_INTRO.map((_, i) => h('button', {
      type: 'button', class: 'tour-dot' + (i === andIntroStep ? ' on' : ''), role: 'tab', 'aria-label': `Step ${i + 1}`,
      'aria-selected': i === andIntroStep ? 'true' : 'false', onclick: () => { andIntroStep = i; renderAndroidIntro(); },
    })));
    const acts = [];
    if (step.kicker === 'Notifications') {
      const ok = androidNotifAllowed();
      const status = ok === true ? 'Notifications are allowed on this device.' : ok === false ? 'Notifications are not allowed yet.' : 'Manage notifications in Android settings.';
      acts.push(h('div', { class: 'android-intro-status' + (ok === true ? ' ok' : '') }, ico(ok === true ? 'check' : 'bell'), status));
      if (window.SarecurityApp && typeof window.SarecurityApp.openNotificationSettings === 'function') {
        acts.push(h('button', { type: 'button', class: 'btn small', onclick: () => { try { window.SarecurityApp.openNotificationSettings(); } catch (e) {} } }, ico('bell'), 'Open notification settings'));
      }
    } else if (step.kicker === 'Android Auto') {
      acts.push(h('button', { type: 'button', class: 'btn primary', onclick: () => {
        finishAndroidIntro(false);
        openSettings('general').then(() => setTimeout(() => { const b = $('#autoPairBtn'); if (b) b.scrollIntoView({ block: 'center' }); }, 150)).catch(() => {});
      } }, ico('play'), 'Set up Android Auto'));
    } else if (step.kicker === 'App icon') {
      acts.push(h('button', { type: 'button', class: 'btn primary', onclick: () => {
        finishAndroidIntro(false);
        const a = document.createElement('a');
        a.href = 'sarecurity://icon';
        document.body.append(a);
        a.click();
        a.remove();
      } }, ico('grid'), 'Choose app icon'));
      acts.push(h('button', { type: 'button', class: 'btn', onclick: () => { andIntroStep++; renderAndroidIntro(); } }, 'Keep current icon'));
    } else if (step.kicker === 'Gemini Nano') {
      const admin = root.classList.contains('is-admin');
      if (admin) {
        const cb = h('input', { type: 'checkbox', id: 'androidIntroNanoCheck' });
        cb.checked = andIntroNano;
        cb.addEventListener('change', () => { andIntroNano = cb.checked; });
        acts.push(h('label', { class: 'check android-intro-check' }, cb, 'Use Gemini Nano on-device when available (optional)'));
      }
      acts.push(h('p', { class: 'hint android-intro-nano', id: 'androidIntroNanoStatus', style: 'flex-basis:100%;margin:0' }, 'Checking Gemini Nano…'));
      if (admin) {
        acts.push(h('button', { type: 'button', class: 'btn small hidden', id: 'androidIntroNanoDownload', onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          const st = $('#androidIntroNanoStatus');
          if (st) st.textContent = 'Preparing Gemini Nano. This could take a while...';
          try {
            await window.sfNano.ensureModel();
            andIntroNano = true;
            const c = $('#androidIntroNanoCheck'); if (c) c.checked = true;
            toast('Gemini Nano is ready');
          } catch (err) { toast(err.message || String(err), true); }
          finally { btn.disabled = false; refreshAndroidIntroNano(); }
        } }, ico('download'), 'Download Gemini Nano'));
      } else {
        acts.push(h('span', { class: 'hint', style: 'flex-basis:100%' }, 'Only a team admin can change this setting. Configure it in Settings -> AI.'));
      }
      acts.push(h('button', { type: 'button', class: 'btn small', onclick: () => { finishAndroidIntro(false); openSettings('ai').catch(() => {}); } }, ico('sliders'), 'Open AI settings'));
    }
    $('#androidIntroActions').replaceChildren(...acts);
    if (step.kicker === 'Gemini Nano') refreshAndroidIntroNano();
    $('#androidIntroBack').classList.toggle('hidden', andIntroStep === 0);
    $('#androidIntroSkip').classList.toggle('hidden', last);
    $('#androidIntroNext').classList.toggle('hidden', last);
    $('#androidIntroDone').classList.toggle('hidden', !last);
    modal.scrollTop = 0;
    setTimeout(() => { const f = last ? $('#androidIntroDone') : $('#androidIntroNext'); if (andIntroOpen && f && !modal.classList.contains('hidden')) f.focus({ preventScroll: true }); }, 30);
  }

  function openAndroidIntro(start = 0) {
    const ai = state.settings && state.settings.ai;
    andIntroNano = !!(ai && ai.enabled && (ai.preferNano === true || ai.provider === 'nano'));
    andIntroStep = Math.max(0, Math.min(ANDROID_INTRO.length - 1, Number(start) || 0));
    andIntroOpen = true;
    renderAndroidIntro();
    $('#androidIntroModal').classList.remove('hidden');
  }

  $('#androidIntroNext').addEventListener('click', () => { if (andIntroStep < ANDROID_INTRO.length - 1) { andIntroStep++; renderAndroidIntro(); } });
  $('#androidIntroBack').addEventListener('click', () => { if (andIntroStep > 0) { andIntroStep--; renderAndroidIntro(); } });
  $('#androidIntroSkip').addEventListener('click', () => finishAndroidIntro(true));
  $('#androidIntroDone').addEventListener('click', () => finishAndroidIntro(true));
  $('#androidIntroModal .close').addEventListener('click', () => finishAndroidIntro(true));
  const androidIntroBtn = $('#androidIntroBtn');
  if (androidIntroBtn) {
    androidIntroBtn.hidden = !isAndroidApp();
    androidIntroBtn.classList.toggle('hidden', !isAndroidApp());
    androidIntroBtn.addEventListener('click', () => { $('#userMenu').classList.add('hidden'); openAndroidIntro(0); });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && andIntroOpen && ANDROID_INTRO[andIntroStep] && ANDROID_INTRO[andIntroStep].kicker === 'Notifications') renderAndroidIntro();
  });

  // ---------- First-run admin setup wizard (web) ----------
  const WEB_SETUP_STEPS = [
    { id: 'welcome', kicker: 'Welcome', title: 'Welcome to setup', desc: 'Set up the essentials for your new workspace. You can skip any step now and change everything later in Settings.' },
    { id: 'branding', kicker: 'Branding', title: 'Name and appearance', desc: 'Choose how the app looks in the header, browser tab and emails. Fonts and more theme options are in Settings.' },
    { id: 'email', kicker: 'Email', title: 'Email and notifications', desc: 'Optional. Configure SMTP so Sarecurity can send alert emails, digests and sign-in links.' },
    { id: 'auth', kicker: 'Authentication', title: 'Sign-in and security', desc: 'Optional. Protect the workspace with sign-in now, or leave it off and enable it later.' },
    { id: 'ai', kicker: 'AI', title: 'AI assistance', desc: 'Optional. Connect an AI provider for summaries, briefings, analysis and Article intelligence.' },
    { id: 'sources', kicker: 'Sources', title: 'News sources', desc: 'Add or import feeds so your workspace starts filling with articles.' },
    { id: 'finish', kicker: 'Finish', title: 'Setup complete', desc: 'Review your choices and open the app or jump into Settings.' },
  ];
  const secretInputType = () => (window.CSS && CSS.supports && (CSS.supports('-webkit-text-security', 'disc') || CSS.supports('text-security', 'disc'))) ? 'text' : 'password';
  let webSetupDraft = null;
  let webSetupState = { open: false, step: 0, auto: false, error: '' };

  const wsHero = (title, text) => h('div', { class: 'web-setup-hero' }, ico('sparkle'),
    h('div', null, h('b', null, title), h('span', null, text)));
  const wsSelect = (id, options, value) => {
    const sel = h('select', { id }, ...options.map((o) => h('option', { value: o.value }, o.label)));
    sel.value = value;
    return sel;
  };
  const wsHiddenFile = (kind, label) => h('label', { class: 'btn small file-btn' }, label,
    h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/x-icon,.ico', hidden: true, onchange: (e) => uploadWebSetupBranding(kind, e.target) }));

  async function uploadWebSetupBranding(kind, input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) return toast('Images must be 512 KB or smaller', true);
    const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    try {
      const r = await api('POST', '/api/branding/' + kind, { dataUrl });
      if (state.settings) state.settings.branding = r.branding;
      applyBranding(r.branding);
      toast(kind === 'logo' ? 'Logo updated' : 'Favicon updated');
      if (webSetupState.open) renderWebSetup();
    } catch (err) { toast(err.message, true); }
  }

  async function openWebSetup(start = 0, auto = false) {
    if (!root.classList.contains('is-admin')) return;
    try {
      const [sres, team] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/team')]);
      applyMe(sres);
      state.setupDone = !!sres.setupDone;
      state.settings = sres.settings;
      state.aiProviders = sres.aiProviders || [];
      const s = sres.settings || {}, a = s.ai || {}, em = s.email || {}, es = em.smtp || {};
      const auth = team.auth || {}, owner = (team.users || []).find((u) => u.owner) || {};
      const prov = a.provider || 'openai';
      const prof = (a.profiles && a.profiles[prov]) || {};
      webSetupDraft = {
        appName: s.appName || '',
        theme: s.theme || 'dark',
        email: { enabled: !!em.enabled, mode: em.mode || 'instant', frequency: em.frequency || 'daily', to: em.to || '', from: em.from || '', smtp: { host: es.host || '', port: es.port || 587, secure: !!es.secure, user: es.user || '', pass: '' } },
        hasStoredSmtpPass: !!es.pass,
        auth: {
          enabled: !!auth.enabled, methods: { email: !!(auth.methods && auth.methods.email), password: !!(auth.methods && auth.methods.password) },
          require2fa: !!auth.require2fa, ownerEmail: owner.email || '', smtpConfigured: !!team.smtpConfigured,
        },
        password: '', password2: '',
        ai: { enabled: !!a.enabled, provider: prov, endpoint: prof.endpoint || '', model: prof.model || '', apiVersion: prof.apiVersion || '', apiKey: '', hasKey: !!prof.apiKey, preferNano: !!a.preferNano },
      };
      webSetupState = { open: true, step: Math.max(0, Math.min(WEB_SETUP_STEPS.length - 1, Number(start) || 0)), auto: !!auto, error: '' };
      renderWebSetup(true);
      $('#webSetupModal').classList.remove('hidden');
    } catch (err) { toast(err.message, true); }
  }

  function captureWebSetupDraft() {
    const d = webSetupDraft;
    if (!d) return;
    const el = (id) => document.getElementById(id);
    const app = el('wsAppName');
    if (app) { d.appName = app.value; d.theme = el('wsTheme').value; }
    if (el('wsSmtpHost')) {
      d.email.enabled = el('wsEmailEnabled').checked;
      d.email.mode = el('wsEmailMode').value;
      d.email.frequency = el('wsEmailFreq').value;
      d.email.to = el('wsEmailTo').value;
      d.email.from = el('wsEmailFrom').value;
      d.email.smtp.host = el('wsSmtpHost').value.trim();
      d.email.smtp.port = el('wsSmtpPort').value;
      d.email.smtp.secure = el('wsSmtpSecure').checked;
      d.email.smtp.user = el('wsSmtpUser').value.trim();
      d.email.smtp.pass = el('wsSmtpPass').value;
    }
    if (el('wsAuthEnabled')) {
      d.auth.enabled = el('wsAuthEnabled').checked;
      d.auth.methods.email = el('wsMethodEmail').checked;
      d.auth.methods.password = el('wsMethodPassword').checked;
      d.auth.require2fa = el('wsRequire2fa').checked;
      d.auth.ownerEmail = el('wsOwnerEmail').value.trim();
      const p1 = el('wsOwnerPassword'), p2 = el('wsOwnerPassword2');
      if (p1) { d.password = p1.value; d.password2 = p2.value; }
    }
    if (el('wsAiEnabled')) {
      d.ai.enabled = el('wsAiEnabled').checked;
      d.ai.provider = el('wsAiProvider').value;
      d.ai.endpoint = el('wsAiEndpoint').value.trim();
      d.ai.model = el('wsAiModel').value.trim();
      d.ai.apiKey = el('wsAiKey').value;
      d.ai.preferNano = el('wsAiPreferNano').checked;
    }
  }

  async function saveWebSetupStep(stepId) {
    const d = webSetupDraft;
    if (stepId === 'branding') {
      const r = await api('PUT', '/api/settings', { appName: d.appName.trim(), theme: d.theme });
      state.settings = r.settings;
      applyTheme(d.theme, false);
      applyAppName(r.settings.appName, true);
      applyBranding(r.settings.branding);
    } else if (stepId === 'email') {
      const smtp = { host: d.email.smtp.host, port: Number(d.email.smtp.port) || 587, secure: !!d.email.smtp.secure, user: d.email.smtp.user };
      if (d.email.smtp.pass) smtp.pass = d.email.smtp.pass;
      const r = await api('PUT', '/api/settings', {
        email: { enabled: !!d.email.enabled, mode: d.email.mode, frequency: d.email.frequency, to: d.email.to.trim(), from: d.email.from.trim(), smtp },
      });
      state.settings = r.settings;
      d.email.smtp.pass = '';
      d.hasStoredSmtpPass = !!(r.settings.email && r.settings.email.smtp && r.settings.email.smtp.pass);
      try {
        const t = await api('GET', '/api/team');
        d.auth.smtpConfigured = !!t.smtpConfigured;
        d.auth.enabled = !!t.auth.enabled;
        d.auth.ownerEmail = ((t.users || []).find((u) => u.owner) || {}).email || d.auth.ownerEmail;
      } catch (e) {}
    } else if (stepId === 'auth') {
      if (!(state.me && state.me.hasPassword) && (d.password || d.password2)) {
        if (d.password !== d.password2) throw new Error('The passwords do not match.');
        await api('POST', '/api/security/password', { password: d.password });
        if (state.me) state.me.hasPassword = true;
        d.password = ''; d.password2 = '';
      }
      const methods = { email: !!d.auth.methods.email, password: !!d.auth.methods.password };
      if (!methods.email && !methods.password) throw new Error('Choose at least one sign-in method.');
      const body = { enabled: !!d.auth.enabled, methods, require2fa: !!d.auth.require2fa };
      if (d.auth.ownerEmail) body.ownerEmail = d.auth.ownerEmail;
      const t = await api('PUT', '/api/team/auth', body);
      d.auth.smtpConfigured = !!t.smtpConfigured;
      d.auth.enabled = !!t.auth.enabled;
      d.auth.methods = { email: !!(t.auth.methods && t.auth.methods.email), password: !!(t.auth.methods && t.auth.methods.password) };
      d.auth.require2fa = !!t.auth.require2fa;
      d.auth.ownerEmail = ((t.users || []).find((u) => u.owner) || {}).email || d.auth.ownerEmail;
      state.authEnabled = !!t.auth.enabled;
      const so = $('#signOutBtn'); if (so) so.classList.toggle('hidden', !state.authEnabled);
      const sm = $('#mfaWarn'); if (sm && state.me) sm.classList.toggle('hidden', !(state.authEnabled && !state.me.has2fa));
    } else if (stepId === 'ai') {
      const provider = d.ai.provider;
      const profPayload = { endpoint: d.ai.endpoint, model: d.ai.model, apiVersion: d.ai.apiVersion || '' };
      if (d.ai.apiKey) profPayload.apiKey = d.ai.apiKey;
      const r = await api('PUT', '/api/settings', { ai: { enabled: !!d.ai.enabled, provider, preferNano: !!d.ai.preferNano, profiles: { [provider]: profPayload } } });
      state.settings = r.settings;
      const prof = (r.settings.ai && r.settings.ai.profiles && r.settings.ai.profiles[provider]) || {};
      d.ai.hasKey = !!prof.apiKey;
      d.ai.apiKey = '';
      syncNanoProvider();
      syncNanoButtons();
      refreshNanoButtonSupport();
    }
  }

  function renderWebSetup(skipCapture = false) {
    const d = webSetupDraft;
    if (!d) return;
    if (!skipCapture) captureWebSetupDraft();
    const idx = webSetupState.step;
    const step = WEB_SETUP_STEPS[idx];
    const body = $('#webSetupBody');
    if (!body) return;
    const nodes = [wsHero(step.title, step.desc)];
    if (webSetupState.error) nodes.push(h('p', { class: 'web-setup-error' }, webSetupState.error));

    if (step.id === 'welcome') {
      nodes.push(h('ul', { class: 'tour-points' },
        ...['Branding: app name, theme, logo and favicon', 'Email and notifications: SMTP for alerts, digests and sign-in links', 'Authentication: admin email, sign-in methods, password and 2FA', 'AI: connect a provider or skip and configure it later', 'Sources: add, import or keep the built-in security feeds'].map((x) => h('li', null, x))));
      nodes.push(h('p', { class: 'hint' }, 'Every step is optional. You can close this wizard or press Skip setup at any time; the app stays usable and you can run the wizard again from Settings -> General or your profile menu.'));
    } else if (step.id === 'branding') {
      const brand = (state.settings && state.settings.branding) || {};
      nodes.push(h('div', { class: 'web-setup-fields' },
        h('label', null, 'App name', h('input', { id: 'wsAppName', type: 'text', maxlength: '40', placeholder: 'Sarecurity', autocomplete: 'off', value: d.appName })),
        h('label', null, 'Theme', wsSelect('wsTheme', THEMES.map((t) => ({ value: t.id, label: t.name })), d.theme)),
        h('div', { class: 'web-setup-file-row' }, wsHiddenFile('logo', 'Upload logo'), wsHiddenFile('favicon', 'Upload favicon'),
          h('span', { class: 'muted small' }, `${brand.logo ? 'Custom logo set' : 'Default logo'} / ${brand.favicon ? 'Custom favicon set' : 'Default favicon'}`)),
        h('p', { class: 'hint' }, 'Images can be PNG, JPG, GIF, WebP, SVG or ICO up to 512 KB. Fonts and advanced appearance settings are in Settings -> Appearance.')));
    } else if (step.id === 'email') {
      const e = d.email;
      nodes.push(h('div', { class: 'web-setup-fields' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsEmailEnabled', checked: e.enabled }), 'Enable email notifications'),
        h('div', { class: 'web-setup-grid' },
          h('label', null, 'SMTP host', h('input', { id: 'wsSmtpHost', type: 'text', autocomplete: 'off', placeholder: 'smtp.example.com', value: e.smtp.host })),
          h('label', null, 'Port', h('input', { id: 'wsSmtpPort', type: 'number', min: '1', max: '65535', value: e.smtp.port })),
          h('label', null, 'SMTP username', h('input', { id: 'wsSmtpUser', type: 'text', autocomplete: 'off', value: e.smtp.user })),
          h('label', null, 'SMTP password', h('input', { id: 'wsSmtpPass', type: secretInputType(), class: 'secret-input', autocomplete: 'off', placeholder: d.hasStoredSmtpPass ? 'Saved - leave blank to keep' : 'SMTP password', value: e.smtp.pass }))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsSmtpSecure', checked: e.smtp.secure }), 'Use implicit TLS (port 465)'),
        h('div', { class: 'web-setup-grid' },
          h('label', null, 'From address', h('input', { id: 'wsEmailFrom', type: 'email', autocomplete: 'off', placeholder: 'Alerts <alerts@example.com>', value: e.from })),
          h('label', null, 'Send alerts to', h('input', { id: 'wsEmailTo', type: 'email', autocomplete: 'off', placeholder: (state.me && state.me.email) || 'you@example.com', value: e.to })),
          h('label', null, 'Email mode', wsSelect('wsEmailMode', [{ value: 'instant', label: 'Instant alerts' }, { value: 'digest', label: 'Digest only' }, { value: 'both', label: 'Instant alerts + digest' }], e.mode)),
          h('label', null, 'Digest frequency', wsSelect('wsEmailFreq', [{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }], e.frequency))),
        h('p', { class: 'hint' }, 'Optional. You can skip this and set up SMTP later in Settings -> Notifications -> Email.')));
    } else if (step.id === 'auth') {
      const a = d.auth;
      const hasPw = !!(state.me && state.me.hasPassword);
      nodes.push(h('div', { class: 'web-setup-fields' },
        h('label', null, 'Your admin email address', h('input', { id: 'wsOwnerEmail', type: 'email', autocomplete: 'off', placeholder: 'you@example.com', value: a.ownerEmail })),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsAuthEnabled', checked: a.enabled }), 'Require sign-in (turn authentication on)'),
        h('div', { class: 'rule-acts', style: 'margin:2px 0 4px' }, h('span', { class: 'muted small' }, 'Sign-in methods:'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsMethodEmail', checked: a.methods.email }), ' Email link / code'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsMethodPassword', checked: a.methods.password }), ' Username + password')),
        h('p', { class: 'hint' }, a.smtpConfigured ? 'SMTP is configured, so email sign-in can be enabled.' : 'Email sign-in needs SMTP configured first (set it up in the previous step or later in Settings -> Notifications). Password sign-in needs an admin password below or in Account security.'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsRequire2fa', checked: a.require2fa }), 'Require two-factor authentication (authenticator app or passkey) on every account'),
        hasPw ? h('p', { class: 'hint' }, 'Your admin password is already set. Manage it in Account security.') :
          h('div', { class: 'web-setup-grid' },
            h('label', null, 'Admin password (optional)', h('input', { id: 'wsOwnerPassword', type: secretInputType(), class: 'secret-input', autocomplete: 'off', placeholder: '12+ characters', value: d.password || '' })),
            h('label', null, 'Confirm password', h('input', { id: 'wsOwnerPassword2', type: secretInputType(), class: 'secret-input', autocomplete: 'off', placeholder: 'Repeat password', value: d.password2 || '' }))),
        h('p', { class: 'hint' }, 'Passkeys are managed per person in Account security. You can change authentication settings later in Settings -> Authentication.')));
    } else if (step.id === 'ai') {
      const a = d.ai;
      const providers = (state.aiProviders && state.aiProviders.length ? state.aiProviders : [{ id: 'openai', label: 'OpenAI' }]);
      const pi = (state.aiProviders || []).find((p) => p.id === a.provider) || {};
      const provSel = wsSelect('wsAiProvider', providers.map((p) => ({ value: p.id, label: p.label })), a.provider);
      provSel.addEventListener('change', () => {
        captureWebSetupDraft();
        const p = provSel.value;
        const prof = (state.settings && state.settings.ai && state.settings.ai.profiles && state.settings.ai.profiles[p]) || {};
        d.ai.provider = p;
        d.ai.endpoint = prof.endpoint || '';
        d.ai.model = prof.model || '';
        d.ai.apiVersion = prof.apiVersion || '';
        d.ai.apiKey = '';
        d.ai.hasKey = !!prof.apiKey;
        renderWebSetup(true);
      });
      nodes.push(h('div', { class: 'web-setup-fields' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsAiEnabled', checked: a.enabled }), 'Enable AI features'),
        h('div', { class: 'web-setup-grid' },
          h('label', null, 'Provider', provSel),
          h('label', null, 'Endpoint URL', h('input', { id: 'wsAiEndpoint', type: 'url', autocomplete: 'off', placeholder: pi.endpoint || pi.endpointHint || 'https://...', value: a.endpoint })),
          h('label', null, (pi.kind || '').startsWith('azure') ? 'Deployment name' : 'Model', h('input', { id: 'wsAiModel', type: 'text', autocomplete: 'off', placeholder: pi.model || 'model name', value: a.model })),
          h('label', null, 'API key', h('input', { id: 'wsAiKey', type: secretInputType(), class: 'secret-input', autocomplete: 'off', placeholder: a.hasKey ? 'Saved - leave blank to keep' : (pi.key ? 'Paste your API key' : 'Optional for local servers'), value: a.apiKey || '' }))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wsAiPreferNano', checked: a.preferNano }), 'Use Gemini Nano on-device when available (optional)'),
        h('p', { class: 'hint' }, 'Optional. You can skip this and configure AI later in Settings -> AI. Background tasks always use the server-side provider.')));
    } else if (step.id === 'sources') {
      const count = (state.feeds || []).filter((f) => f.type !== 'saved').length;
      nodes.push(h('div', { class: 'web-setup-summary' }, h('div', null, h('span', null, 'Current sources'), h('b', null, String(count)))));
      nodes.push(h('div', { class: 'web-setup-actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: async () => { await finishWebSetup('done', { noToast: true, noTutorial: true }); openAdd('rss'); } }, ico('plus'), 'Add a feed'),
        h('button', { type: 'button', class: 'btn', onclick: async () => { await finishWebSetup('done', { noToast: true, noTutorial: true }); addDefaultSources(); } }, ico('books'), 'Built-in security sources'),
        h('button', { type: 'button', class: 'btn', onclick: async () => { await finishWebSetup('done', { noToast: true, noTutorial: true }); openAdd('opml'); } }, ico('download'), 'Import OPML')));
      nodes.push(h('p', { class: 'hint' }, 'You can add more feeds at any time from the Add button or the sidebar.'));
    } else if (step.id === 'finish') {
      const count = (state.feeds || []).filter((f) => f.type !== 'saved').length;
      const themeName = (THEMES.find((t) => t.id === ((state.settings && state.settings.theme) || d.theme)) || {}).name || d.theme;
      const methods = [];
      if (d.auth.methods.email) methods.push('Email link / code');
      if (d.auth.methods.password) methods.push('Username + password');
      const pi = (state.aiProviders || []).find((p) => p.id === d.ai.provider) || {};
      nodes.push(h('div', { class: 'web-setup-summary' },
        h('div', null, h('span', null, 'App name'), h('b', null, (state.settings && state.settings.appName) || 'Sarecurity')),
        h('div', null, h('span', null, 'Theme'), h('b', null, themeName)),
        h('div', null, h('span', null, 'Email notifications'), h('b', null, d.email.enabled ? 'Enabled' : 'Skipped')),
        h('div', null, h('span', null, 'Sign-in'), h('b', null, d.auth.enabled ? (methods.join(', ') || 'On') : 'Off')),
        h('div', null, h('span', null, 'AI'), h('b', null, d.ai.enabled ? (pi.label || d.ai.provider) : 'Skipped')),
        h('div', null, h('span', null, 'Sources'), h('b', null, String(count)))));
      nodes.push(h('div', { class: 'web-setup-actions' },
        h('button', { type: 'button', class: 'btn', onclick: async () => { await finishWebSetup('done', { noToast: true, noTutorial: true }); openSettings('general').catch(() => {}); } }, ico('settings'), 'Open Settings'),
        h('button', { type: 'button', class: 'btn', onclick: async () => { await finishWebSetup('done', { noToast: true, noTutorial: true }); openSettings('appearance').catch(() => {}); } }, ico('theme'), 'Appearance')));
      nodes.push(h('p', { class: 'hint' }, 'You can run this wizard again from Settings -> General or your profile menu.'));
    }
    body.replaceChildren(...nodes);
    body.scrollTop = 0;
    const last = idx === WEB_SETUP_STEPS.length - 1;
    $('#webSetupDots').replaceChildren(...WEB_SETUP_STEPS.map((s, i) => h('button', {
      type: 'button', class: 'tour-dot' + (i === idx ? ' on' : ''), role: 'tab', 'aria-label': `Step ${i + 1}: ${s.kicker}`, 'aria-selected': i === idx ? 'true' : 'false',
      onclick: () => { if (i === idx) return; captureWebSetupDraft(); webSetupState.step = i; webSetupState.error = ''; renderWebSetup(true); },
    })));
    $('#webSetupSkip').classList.remove('hidden');
    $('#webSetupBack').classList.toggle('hidden', idx === 0);
    $('#webSetupNext').classList.toggle('hidden', last);
    $('#webSetupDone').classList.toggle('hidden', !last);
  }

  async function webSetupNextStep() {
    const btn = $('#webSetupNext');
    if (!webSetupState.open || btn.disabled) return;
    const step = WEB_SETUP_STEPS[webSetupState.step];
    captureWebSetupDraft();
    webSetupState.error = '';
    btn.disabled = true;
    try {
      await saveWebSetupStep(step.id);
      if (webSetupState.step < WEB_SETUP_STEPS.length - 1) {
        webSetupState.step++;
        renderWebSetup(true);
      } else {
        await finishWebSetup('done');
      }
    } catch (err) {
      webSetupState.error = err.message || String(err);
      renderWebSetup(true);
    } finally { btn.disabled = false; }
  }

  async function finishWebSetup(mode = 'done', opts = {}) {
    if (!webSetupState.open) return;
    if (mode === 'done') captureWebSetupDraft();
    const wasAuto = webSetupState.auto;
    webSetupState.open = false;
    $('#webSetupModal').classList.add('hidden');
    try { await api('POST', '/api/setup/complete'); state.setupDone = true; } catch (e) {}
    if (!opts.noToast) toast(mode === 'skip' ? 'Setup skipped. Run it again from Settings or your profile menu.' : 'Setup complete');
    if (wasAuto && !opts.noTutorial && state.tutorialPending) openTour(0);
  }

  if ($('#webSetupModal')) {
    $('#webSetupNext').addEventListener('click', webSetupNextStep);
    $('#webSetupBack').addEventListener('click', () => {
      if (webSetupState.step <= 0) return;
      captureWebSetupDraft();
      webSetupState.step--;
      webSetupState.error = '';
      renderWebSetup(true);
    });
    $('#webSetupSkip').addEventListener('click', () => finishWebSetup('skip'));
    $('#webSetupDone').addEventListener('click', () => finishWebSetup('done'));
    $('#webSetupModal .close').addEventListener('click', (e) => {
      e.preventDefault(); e.stopImmediatePropagation();
      finishWebSetup('skip');
    }, true);
    $('#webSetupModal').addEventListener('mousedown', (e) => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault(); e.stopImmediatePropagation();
      finishWebSetup('skip');
    }, true);
    const psb = $('#profileSetupBtn');
    if (psb) psb.addEventListener('click', () => { closeModal(psb); openWebSetup(0, false); });
    const swb = $('#setupWizardBtn');
    if (swb) swb.addEventListener('click', (e) => { closeModal(e.currentTarget); openWebSetup(0, false); });
  }

  // Native Android back button handler (called from SarecurityLauncherActivity.onBackPressed).
  // Closes the topmost overlay first; returns false when the app should navigate back/exit.
  window.__sfHandleBack = () => {
    try {
      const pal = $('#paletteModal');
      if (pal && !pal.classList.contains('hidden')) { closePalette(false); return true; }
      const visible = $$('.modal').filter((m) => !m.classList.contains('hidden'));
      if (visible.length) {
        const top = visible[visible.length - 1];
        const closeBtn = top.querySelector('.modal-head .close');
        if (closeBtn) closeBtn.click();
        else top.classList.add('hidden');
        return true;
      }
      if (document.body.classList.contains('nav-open')) { document.body.classList.remove('nav-open'); return true; }
      const ctx = $('#ctxMenu');
      if (ctx && !ctx.classList.contains('hidden')) { ctx.classList.add('hidden'); return true; }
      const viewMenu = $('#viewOptMenu');
      if (viewMenu && !viewMenu.classList.contains('hidden')) { viewMenu.classList.add('hidden'); return true; }
      const userMenu = $('#userMenu');
      if (userMenu && !userMenu.classList.contains('hidden')) { userMenu.classList.add('hidden'); return true; }
    } catch (e) {}
    return false;
  };

  // ---------- Offline Gemini Nano: local prompts, local parsing, queued sync ----------
  const LOCAL_NANO_STAMP = { model: 'Gemini Nano', provider: 'nano', providerLabel: 'Gemini Nano (on-device)' };
  const LOCAL_ANALYST =
    'You are a senior cyber threat intelligence analyst. You write precise, factual, concise analysis for a security operations team. ' +
    'Only use information in the supplied material; if something is not stated, say "Not stated" or leave the list empty. Never invent CVEs or IOCs.';
  const LOCAL_BRIEFING_ANALYST =
    'You are a helpful analyst who writes clear, precise, factual briefings for a professional audience. ' +
    'Only use information in the supplied material; if something is not stated, say "Not stated" or leave it out. Never invent facts, dates, figures, CVEs or indicators.';
  const LOCAL_CVE_ANALYST =
    'You are a senior vulnerability and threat intelligence analyst writing triage briefings for a security operations team. ' +
    'Only use the CVE data supplied below; never invent CVE IDs, CVSS scores, vendors, dates, exploit status or affected products. ' +
    'If a detail is not stated, say so or leave it out. Prefer actively exploited (CISA KEV) and ransomware-linked issues.';
  const LOCAL_INTEL_EDITOR =
    'You are a senior cyber threat intelligence editor. You write accurate, specific, headline-style titles that combine related news coverage and alert names. ' +
    'Only use facts in the supplied material; never invent facts, figures, dates, CVEs, products or quotes. Keep headlines neutral and informative.';
  const LOCAL_BRIEF_STYLES = ['standard', 'executive', 'technical', 'threat', 'actions'];
  const LOCAL_BRIEF_LENGTHS = ['concise', 'standard', 'detailed'];
  const LOCAL_BRIEF_STYLE_GUIDANCE = {
    executive: 'Write for a busy executive: lead with business impact and the bottom line, and keep technical jargon to a minimum.',
    technical: 'Write for a technical security audience: include technical specifics, affected products, exploitation details, CVEs and IOCs when they appear in the material.',
    threat: 'Focus on threat intelligence: threat actors, campaigns, malware, exploited vulnerabilities, indicators of compromise and affected sectors, when present.',
    actions: 'Put a prioritised Recommended actions section first, then explain the supporting findings.',
  };
  const LOCAL_BRIEF_LENGTH_GUIDANCE = {
    concise: 'Keep the briefing concise: at most 2-3 bullets per section and only the most important items.',
    detailed: 'Be thorough: give fuller detail and supporting specifics for each important item.',
  };
  const localArticleCache = new Map();
  const localJsonLoose = (s) => {
    const str = String(s || ''); const a = str.indexOf('{'), b = str.lastIndexOf('}');
    if (a === -1 || b <= a) return null;
    try { return JSON.parse(str.slice(a, b + 1)); } catch (e) { return null; }
  };
  const localJsonAny = (s) => {
    const text = String(s || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try { return JSON.parse(text); } catch (e) {}
    const obj = localJsonLoose(text); if (obj) return obj;
    const a = text.indexOf('['), b = text.lastIndexOf(']');
    if (a !== -1 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch (e) {} }
    return null;
  };
  const localArr = (v, n = 25) => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean).slice(0, n) : []);
  const localStamp = () => ({ ...LOCAL_NANO_STAMP });
  const localHeader = (a) => `Source: ${a.feedTitle || ''}\nTitle: ${a.title || ''}\nPublished: ${a.published || ''}\nLink: ${a.link || ''}`;
  const localBody = (a, max = 14000) => (htmlToText(a.fullContent) || htmlToText(a.content) || a.summary || '').slice(0, max);
  const localRef = (a) => ({ id: a.id, title: a.title, link: a.link, feedTitle: a.feedTitle });
  const localItemList = (articles) => articles.slice(0, 60).map((a, i) =>
    `${i + 1}. [${a.feedTitle || 'source'}] ${a.title || ''} (${String(a.published || '').slice(0, 10)})\n   ${((a.ai && a.ai.summary) || (htmlToText(a.fullContent) || htmlToText(a.content) || a.summary || '')).slice(0, 400)}${a.note ? `\n   Analyst note: ${String(a.note).slice(0, 300)}` : ''}`).join('\n');
  const localCveItemList = (cves) => cves.slice(0, 40).map((c, i) => {
    const bits = [
      `${i + 1}. ${c.id}`, c.kevName ? `(${c.kevName})` : '',
      `- Severity: ${c.severity || 'Unknown'}${c.score != null ? ` (CVSS ${c.score})` : ''}`,
      c.kev ? `- CISA KEV${c.kevAdded ? `, added ${c.kevAdded}` : ''}${c.kevDue ? `, remediation due ${c.kevDue}` : ''}${c.ransomware ? ', known ransomware campaign use' : ''}` : '',
      c.kevAction ? `- Required action: ${c.kevAction}` : '',
      (c.kevVendor || c.vendor || c.kevProduct || c.product) ? `- Vendor/product: ${[c.kevVendor || c.vendor, c.kevProduct || c.product].filter(Boolean).join(' ')}` : '',
      (c.affected && c.affected.length) ? `- Affected: ${c.affected.slice(0, 5).join('; ')}` : '',
      (c.cwes && c.cwes.length) ? `- Weakness: ${c.cwes.slice(0, 5).join(', ')}` : '',
      c.published ? `- Date: ${String(c.published).slice(0, 10)}` : '',
    ].filter(Boolean);
    return bits.join(' ') + `\n   ${String(c.description || '').slice(0, 420)}`;
  }).join('\n');
  function localReportMessages(articles, instructions, system) {
    const prompt = `${instructions || `Write an intelligence report in Markdown covering the ${articles.length} selected items.
Structure:
## Executive summary  (3-5 bullet points)
## Analysis  (group related items into themes)
## Indicators and vulnerabilities  (CVEs / IOCs only if they appear below)
## Recommended actions  (prioritised, numbered)`}
Reference items by their number in square brackets, e.g. [3]. Be concise; merge duplicate stories.

Items:
${localItemList(articles)}`;
    return [{ role: 'system', content: system || LOCAL_ANALYST }, { role: 'user', content: prompt }];
  }
  function localBriefingMessages(articles, scopeLabel, instructions, opts) {
    const own = String(instructions || '').trim().slice(0, 3000);
    const o = opts || {};
    const style = LOCAL_BRIEF_STYLES.includes(o.style) ? o.style : 'standard';
    const length = LOCAL_BRIEF_LENGTHS.includes(o.length) ? o.length : 'standard';
    const guide = [LOCAL_BRIEF_STYLE_GUIDANCE[style], LOCAL_BRIEF_LENGTH_GUIDANCE[length]].filter(Boolean).join(' ');
    const base = own || `Write a briefing in Markdown covering ${articles.length} recent items (${scopeLabel}).
Structure:
## Summary  (3-5 bullet points)
## Key points  (group related items into themes)
## Details  (specific names, figures, dates or identifiers only if they appear below)
## Recommended actions  (prioritised, numbered)`;
    return localReportMessages(articles, guide ? `${base}\n\n${guide}` : base, LOCAL_BRIEFING_ANALYST);
  }
  function localCveMessages(cves, instructions, opts) {
    const own = String(instructions || '').trim().slice(0, 3000);
    const o = opts || {};
    const style = LOCAL_BRIEF_STYLES.includes(o.style) ? o.style : 'standard';
    const length = LOCAL_BRIEF_LENGTHS.includes(o.length) ? o.length : 'standard';
    const guide = [LOCAL_BRIEF_STYLE_GUIDANCE[style], LOCAL_BRIEF_LENGTH_GUIDANCE[length]].filter(Boolean).join(' ');
    const base = own || `Write a vulnerability triage briefing in Markdown covering the ${cves.length} CVE entries below.
Structure:
## Executive summary  (3-5 bullet points)
## Highest priority  (ranked; explain why each matters, with CVE IDs)
## Actively exploited in the wild  (CISA KEV and ransomware-linked entries, if any)
## Recommended actions  (prioritised, numbered: patch, mitigate, detect, verify exposure)`;
    const prompt = `${base}${guide ? `\n\n${guide}` : ''}
Reference each entry by its number in square brackets, e.g. [3], and include its CVE ID the first time you mention it. Never invent CVEs, scores, dates or affected products that are not listed.

CVE entries:
${localCveItemList(cves)}`;
    return [{ role: 'system', content: LOCAL_CVE_ANALYST }, { role: 'user', content: prompt }];
  }
  function localIntelligenceMessages(clusters) {
    const list = clusters.slice(0, 40).map((c) => {
      const heads = (c.articles || []).slice(0, 8).map((a) => {
        const bits = [
          `[${a.feedTitle || 'source'}] ${a.title || ''}`,
          a.published ? `(${String(a.published).slice(0, 10)})` : '',
          a.severity ? `[severity: ${a.severity}]` : '',
          a.alerts && a.alerts.length ? `[alerts: ${a.alerts.join(', ')}]` : '',
        ].filter(Boolean).join(' ');
        return `   - ${bits}${a.summary ? `\n     ${String(a.summary).slice(0, 300)}` : ''}`;
      }).join('\n');
      return `${c.id}${c.alerts && c.alerts.length ? ` (alerts: ${c.alerts.join(', ')})` : ''}:\n${heads}`;
    }).join('\n\n');
    const prompt = `Below are ${clusters.length} story clusters built from the "All articles" list. Each cluster contains similar articles and the alert names they triggered. For every cluster write ONE combined headline and a short summary.

Return ONLY a JSON object with this exact shape, no markdown fences:
{"stories":[{"id":"<cluster id>","title":"<combined headline>","summary":"<1-2 sentence summary>"}]}

Rules:
- Include every cluster id exactly once, using the id shown before the colon.
- The headline must combine the shared story across all articles in the cluster rather than copying one article title. When alert names are relevant, weave them in naturally (for example, mention that coverage triggered a ransomware alert). Max 110 characters, no quotes or markdown.
- The summary is 1-2 concise factual sentences, max 320 characters, combining what the articles say. Mention alerts only when supported by the alert names given.
- Never invent names, numbers, CVEs, dates or claims. If details conflict or are missing, stay general.

Clusters:
${list}`;
    return [{ role: 'system', content: LOCAL_INTEL_EDITOR }, { role: 'user', content: prompt }];
  }
  function localParseAnalyzeResult(text) {
    const base = { ...localStamp(), analyzedAt: new Date().toISOString() };
    const j = localJsonLoose(text);
    if (!j) return { ...base, summary: text, severity: null, raw: true };
    const sev = ['Critical', 'High', 'Medium', 'Low', 'Informational'].find((s) => s.toLowerCase() === String(j.severity || '').toLowerCase()) || null;
    const m = j.mentions || {};
    return {
      ...base, summary: String(j.summary || ''), severity: sev, category: j.category ? String(j.category) : null,
      threat_actors: localArr(j.threat_actors), cves: localArr(j.cves), affected: localArr(j.affected), iocs: localArr(j.iocs, 50),
      recommendations: localArr(j.recommendations),
      mentions: { companies: localArr(m.companies), products: localArr(m.products), people: localArr(m.people), places: localArr(m.places) },
      tags: localArr(j.tags, 8).map((t) => t.toLowerCase().slice(0, 40)), relevance: j.relevance ? String(j.relevance) : null,
    };
  }
  function localParseIntelligenceResult(text) {
    const parsed = localJsonAny(text);
    const raw = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.stories) ? parsed.stories : []);
    const stories = raw.map((s) => ({
      id: String(s && s.id != null ? s.id : '').trim(),
      title: String(s && s.title != null ? s.title : '').replace(/\s+/g, ' ').trim().slice(0, 180),
      summary: String(s && s.summary != null ? s.summary : '').replace(/\s+/g, ' ').trim().slice(0, 500),
    })).filter((s) => s.id && s.title);
    return { stories, ...localStamp() };
  }
  async function localFindArticle(id) {
    if (state.current && state.current.id === id) return state.current;
    const row = (state.items || []).find((x) => x.id === id) || localArticleCache.get(id) || null;
    if (row && (row.content || row.fullContent)) return row;
    if (localArticleCache.has(id)) return localArticleCache.get(id);
    try {
      const r = await fetch('/api/articles/' + encodeURIComponent(id), { credentials: 'same-origin' });
      if (r.ok) { const a = await r.json(); localArticleCache.set(id, a); return a; }
    } catch (e) {}
    return row;
  }
  async function localCachedList(url) {
    try { const r = await fetch(url, { credentials: 'same-origin' }); if (r.ok) return await r.json(); } catch (e) {}
    return null;
  }
  async function localBriefingContext(b) {
    const numOr = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
    const hours = Math.min(8760, Math.max(1, Math.round(numOr(b.hours, 24))));
    const maxItems = Math.min(60, Math.max(1, Math.round(numOr(b.maxItems, 60))));
    const style = LOCAL_BRIEF_STYLES.includes(b.style) ? b.style : 'standard';
    const length = LOCAL_BRIEF_LENGTHS.includes(b.length) ? b.length : 'standard';
    const unreadOnly = b.unreadOnly === true || b.unread === true || b.unread === '1';
    const since = Date.now() - hours * 3600000;
    const data = await localCachedList('/api/articles?sort=newest&offset=0&limit=60');
    let source = (data && Array.isArray(data.items) && data.items.length) ? data.items.slice() : (state.items || []).slice();
    if (b.view === 'starred') source = source.filter((a) => a.starred);
    else if (b.view === 'later') source = source.filter((a) => a.readLater);
    else if (b.view === 'alerts') source = source.filter((a) => a.matches && a.matches.length);
    if (b.unread === '1' || b.unread === true || unreadOnly) source = source.filter((a) => !a.read);
    if (b.feedId) source = source.filter((a) => a.feedId === b.feedId);
    if (b.category) {
      const ids = new Set((state.feeds || []).filter((f) => (f.category || 'Uncategorized') === b.category).map((f) => f.id));
      source = source.filter((a) => ids.has(a.feedId));
    }
    if (b.tag) source = source.filter((a) => (a.tags || []).includes(b.tag));
    if (b.alert) source = source.filter((a) => (a.matches || []).includes(b.alert));
    if (b.q) { const q = String(b.q).toLowerCase(); source = source.filter((a) => String((a.title || '') + ' ' + (a.summary || '')).toLowerCase().includes(q)); }
    source = source.filter((a) => Date.parse(a.published) >= since).sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
    if (!source.length) throw new Error('No articles in that scope / time window (offline cache has the latest 60 articles)');
    const list = await Promise.all(source.slice(0, maxItems).map(async (it) => (it.content || it.fullContent) ? it : ((await localFindArticle(it.id)) || it)));
    const instructions = String(b.instructions || '').trim().slice(0, 3000) || (state.settings && state.settings.briefingPrompt) || '';
    return { all: source, list, hours, maxItems, style, length, since, instructions };
  }
  async function localReportContext(b) {
    const ids = Array.isArray(b.ids) ? b.ids.slice(0, 60) : [];
    const list = (await Promise.all(ids.map((id) => localFindArticle(id).catch(() => null)))).filter(Boolean);
    if (!list.length) throw new Error('Select at least one article (offline uses articles saved on this device)');
    const instructions = String(b.instructions || '').trim().slice(0, 3000);
    return { list, instructions };
  }
  async function localCveContext(b) {
    if (state.cves.enabled === false) throw new Error('The CVE tracker is turned off. Turn it on in Settings -> General.');
    let items = (state.cves.items || []).slice();
    if (!items.length) {
      const data = await localCachedList('/api/cves?sort=newest&offset=0&limit=100');
      items = (data && data.items) || [];
    }
    if (b.ids && b.ids.length) { const ids = new Set(b.ids); items = items.filter((c) => ids.has(c.id)); }
    else {
      if (b.kev) items = items.filter((c) => c.kev);
      if (b.ransomware) items = items.filter((c) => c.ransomware);
      if (b.severity) { const sev = new Set(String(b.severity).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)); items = items.filter((c) => sev.has(String(c.severity || '').toLowerCase())); }
      if (b.vendor) { const v = String(b.vendor).toLowerCase(); items = items.filter((c) => String((c.vendor || '') + ' ' + (c.kevVendor || '')).toLowerCase().includes(v)); }
      if (b.cwe) { const w = String(b.cwe).toLowerCase(); items = items.filter((c) => (c.cwes || []).some((x) => String(x).toLowerCase() === w)); }
      if (b.days) { const since = Date.now() - Number(b.days) * 86400000; items = items.filter((c) => Date.parse(c.published || 0) >= since); }
      if (b.q) { const q = String(b.q).toLowerCase(); items = items.filter((c) => JSON.stringify(c).toLowerCase().includes(q)); }
    }
    if (!items.length) throw new Error('No CVEs to brief yet. Refresh the CVE tracker or widen the filters.');
    const style = LOCAL_BRIEF_STYLES.includes(b.style) ? b.style : 'standard';
    const length = LOCAL_BRIEF_LENGTHS.includes(b.length) ? b.length : 'standard';
    const instructions = String(b.instructions || '').trim().slice(0, 3000);
    return { list: items.slice(0, 40), style, length, instructions };
  }
  function localBuildIntelClusters(articles) {
    const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have how in into is it its may might more most new no not of on or our out over said say says she should so some such than that the their them then there these they this those to too under up use used using was we were what when where which who will with would you your also after before about against between during through while report reports news article articles security critical high medium low vulnerability vulnerabilities flaw flaws patch patches update updates attack attacks attacker attackers exploit exploited exploitation issue issues fix fixes fixed bug bugs via vs year years').split(/\s+/));
    const tokens = (a) => { const an = a.ai || {}; const mentions = an.mentions ? Object.values(an.mentions).flat().join(' ') : ''; const text = [a.title || '', (a.tags || []).join(' '), (an.tags || []).join(' '), mentions, an.summary || '', a.summary || ''].join(' ').toLowerCase(); const out = new Set(); for (const m of text.matchAll(/[a-z0-9]+/g)) { const w = m[0]; if (w.length < 3 || /^\d+$/.test(w) || STOP.has(w)) continue; out.add(w); if (out.size >= 36) break; } return out; };
    const cvesOf = (a) => { const an = a.ai || {}; const text = [a.title || '', a.summary || '', an.summary || '', (an.cves || []).join(' ')].join(' '); return new Set((text.match(/\bCVE-\d{4}-\d{4,7}\b/gi) || []).map((x) => x.toUpperCase())); };
    const prep = (a) => ({ a, tokens: tokens(a), cves: cvesOf(a), alerts: new Set((a.matches || []).map((x) => String(x).toLowerCase())) });
    const sim = (x, y) => {
      const [small, big] = x.tokens.size <= y.tokens.size ? [x, y] : [y, x];
      let common = 0; for (const t of small.tokens) if (big.tokens.has(t)) common++;
      if (!common) return 0;
      let sc = 0, sa = 0; for (const c of x.cves) if (y.cves.has(c)) sc++; for (const n of x.alerts) if (y.alerts.has(n)) sa++;
      return common / Math.max(1, Math.min(x.tokens.size, y.tokens.size)) + Math.min(0.3, sa * 0.15) + Math.min(0.3, sc * 0.25);
    };
    const clusters = [];
    for (const a of articles.slice(0, 180)) {
      const cur = prep(a); let best = null, bestScore = 0;
      for (const cl of clusters) { if (cl.members.length >= 8) continue; for (const m of cl.members) { const s = sim(cur, m); if (s > bestScore) { bestScore = s; best = cl; } } }
      if (best && bestScore >= 0.34) best.members.push(cur); else clusters.push({ members: [cur] });
    }
    const shaped = clusters.map((cl) => {
      const members = cl.members.map((m) => m.a).sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
      const alerts = [...new Set(members.flatMap((a) => a.matches || []))];
      return { articles: members, alerts, newest: Date.parse(members[0] && members[0].published) || 0 };
    });
    const byNewest = (a, b) => (b.newest - a.newest) || (b.articles.length - a.articles.length);
    const multi = shaped.filter((c) => c.articles.length > 1).sort(byNewest);
    const alertSingles = shaped.filter((c) => c.articles.length === 1 && c.alerts.length).sort(byNewest);
    const singles = shaped.filter((c) => c.articles.length === 1 && !c.alerts.length).sort(byNewest);
    return [...multi, ...alertSingles, ...singles].slice(0, 30).map((c, i) => ({ id: 's' + (i + 1), ...c }));
  }
  const localStoryId = (ids) => {
    const s = [...ids].sort().join('|'); let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return 'st_' + h.toString(16).padStart(8, '0') + ('0000000000' + s.length.toString(16)).slice(-2);
  };
  async function localIntelContext() {
    const data = await localCachedList('/api/articles?sort=newest&offset=0&limit=60');
    let all = (data && Array.isArray(data.items) && data.items.length) ? data.items.slice() : (state.items || []).slice();
    all = all.sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
    if (!all.length) throw new Error('No articles in All articles yet (offline cache has the latest 60 articles)');
    const picked = localBuildIntelClusters(all);
    const payload = picked.map((c) => ({
      id: c.id, alerts: c.alerts,
      articles: c.articles.slice(0, 8).map((a) => ({
        title: a.title, feedTitle: a.feedTitle, published: a.published,
        summary: ((a.ai && a.ai.summary) || a.summary || '').slice(0, 320),
        severity: a.ai ? a.ai.severity : null, alerts: a.matches || [],
      })),
    }));
    return { all, picked, payload };
  }
  async function localNanoStart(feature, b) {
    b = b || {};
    if (feature === 'analyze') {
      const a = await localFindArticle(b.id);
      if (!a) throw new Error('This article is not saved for offline use.');
      const prompt = `Analyse this security news item and respond with ONLY a JSON object, no markdown fences, using exactly these keys:
{
  "summary": "2-4 sentence plain-English summary",
  "severity": "Critical | High | Medium | Low | Informational",
  "category": "e.g. Ransomware, Vulnerability, Data Breach, Phishing, APT, Malware, Policy, Other",
  "threat_actors": [], "cves": [], "affected": ["products, vendors or sectors"],
  "iocs": ["indicators of compromise explicitly mentioned"],
  "recommendations": ["concrete defensive actions"],
  "mentions": { "companies": [], "products": [], "people": [], "places": [] },
  "tags": ["3-6 short lowercase topic tags, e.g. ransomware, healthcare, microsoft"],
  "relevance": "one sentence on why a security team should or should not care"
}

${localHeader(a)}

Content:
${localBody(a)}`;
      return { messages: [{ role: 'system', content: LOCAL_ANALYST }, { role: 'user', content: prompt }], finish: (text) => localParseAnalyzeResult(text) };
    }
    if (feature === 'ask') {
      const a = await localFindArticle(b.id);
      if (!a) throw new Error('This article is not saved for offline use.');
      const question = String(b.question || '').trim().slice(0, 2000);
      if (!question) throw new Error('Enter a question');
      const content = `${localHeader(a)}\n\nContent:\n${localBody(a)}\n\n---\nQuestion / instruction: ${question}`;
      return { messages: [{ role: 'system', content: LOCAL_ANALYST + ' Answer in concise Markdown.' }, { role: 'user', content }], finish: (text) => {
        const answer = String(text || '').trim();
        const stamp = localStamp();
        const item = { q: question, a: answer, ...stamp, at: new Date().toISOString() };
        return { answer, ...stamp, qa: [item, ...(a.qa || [])].slice(0, 10) };
      } };
    }
    if (feature === 'translate') {
      const a = await localFindArticle(b.id);
      if (!a) throw new Error('This article is not saved for offline use.');
      const lang = String(b.lang || '').trim().slice(0, 40);
      if (!lang) throw new Error('Choose a language');
      const content = `Translate the following article into ${lang}. Start with the translated title as a "## " heading, then the body as paragraphs.\n\nTitle: ${a.title || ''}\n\n${localBody(a, 12000)}`;
      return { messages: [{ role: 'system', content: 'You are a professional translator. Translate faithfully, keep technical terms, CVE IDs, product names and IOCs unchanged. Output Markdown only.' }, { role: 'user', content }], finish: (text) => ({ lang, markdown: String(text || '').trim(), ...localStamp(), at: new Date().toISOString() }) };
    }
    if (feature === 'briefing') {
      const ctx = await localBriefingContext(b);
      return { messages: localBriefingMessages(ctx.list, `last ${ctx.hours} hours`, ctx.instructions || undefined, { style: ctx.style, length: ctx.length }), finish: (text) => ({
        markdown: String(text || '').trim(), ...localStamp(), items: ctx.list.map(localRef),
        window: { hours: ctx.hours, since: new Date(ctx.since).toISOString(), maxItems: ctx.maxItems, total: ctx.all.length, used: ctx.list.length, style: ctx.style, length: ctx.length },
      }) };
    }
    if (feature === 'report') {
      const ctx = await localReportContext(b);
      return { messages: localReportMessages(ctx.list, ctx.instructions || undefined, LOCAL_ANALYST), finish: (text) => ({ markdown: String(text || '').trim(), ...localStamp(), items: ctx.list.map(localRef) }) };
    }
    if (feature === 'cve-briefing') {
      const ctx = await localCveContext(b);
      return { messages: localCveMessages(ctx.list, ctx.instructions || undefined, { style: ctx.style, length: ctx.length }), finish: (text) => ({
        markdown: String(text || '').trim(), ...localStamp(),
        items: ctx.list.map((c) => ({ id: c.id, title: `${c.id} - ${(c.description || '').slice(0, 110)}`, link: c.url, kev: c.kev, severity: c.severity })),
        window: { used: ctx.list.length, style: ctx.style, length: ctx.length },
      }) };
    }
    if (feature === 'intelligence') {
      const ctx = await localIntelContext();
      return { messages: localIntelligenceMessages(ctx.payload), finish: (text) => {
        const result = localParseIntelligenceResult(text);
        const byId = new Map((result.stories || []).map((s) => [String(s.id), s]));
        if (!byId.size) throw new Error('AI did not return usable story titles. Try again.');
        const at = new Date().toISOString();
        const stories = ctx.picked.map((c) => {
          const got = byId.get(String(c.id)) || {};
          const first = c.articles[0];
          const ids = c.articles.map((a) => a.id);
          const title = String(got.title || '').trim().slice(0, 180) || String(first.title || 'Untitled story').slice(0, 180);
          const summary = String(got.summary || '').trim().slice(0, 500) || String((first.ai && first.ai.summary) || first.summary || '').trim().slice(0, 500);
          return { id: localStoryId(ids), title, summary, articleIds: ids, articles: c.articles, articleCount: c.articles.length, alerts: c.alerts.slice(0, 20), newest: first ? first.published : null };
        });
        return {
          cached: true, stories, storyCount: stories.length, articleCount: ctx.picked.reduce((n, c) => n + c.articles.length, 0),
          totalArticles: ctx.all.length, newArticles: 0, at, model: LOCAL_NANO_STAMP.model, provider: LOCAL_NANO_STAMP.provider,
          providerLabel: LOCAL_NANO_STAMP.providerLabel, schedule: (state.intel.data && state.intel.data.schedule) || null,
          aiEnabled: true, aiReady: true, generated: true,
        };
      } };
    }
    if (feature === 'test') return { messages: [{ role: 'user', content: 'Reply with exactly: OK' }], finish: (text) => ({ reply: String(text || '').slice(0, 200), ...localStamp() }) };
    throw new Error('Unknown Gemini Nano task');
  }
  window.sfNanoLocal = {
    start: localNanoStart,
    finish: async (feature, body, text) => { const task = await localNanoStart(feature, body); return task.finish(text); },
  };

  // ---------- boot ----------
  const emptyReader = $('.empty-reader');
  async function boot() {
    buildThemeUI();
    buildAppIconUI();
    applyLayout(false);
    setupSplitters();
    updateOfflineBar();
    // Register the service worker for push and offline mode, then warm the offline cache once it controls this page.
    registerAppSw().then(() => whenSwControls()).then((ok) => { if (ok) warmOfflineCache(false).catch(() => {}); }).catch(() => {});
    try {
      const sres = await api('GET', '/api/settings');
      const { settings, aiProviders } = sres;
      applyMe(sres);
      state.setupDone = !!sres.setupDone;
      state.settings = settings;
      syncNanoProvider();
      state.baseTheme = settings.theme || 'dark';
      state.aiProviders = aiProviders || [];
      applyBranding(settings.branding);
      applyAppName(settings.appName, true);
      applyQuickAdd();
      // Keep an automatic Birthday theme already applied by the inline head script for today.
      const auto = String(themeStorage.get('sf-theme-auto') || '').split(':');
      const todayStr = seasonalToday().date;
      if (auto[0] === 'birthday' && auto[1] === todayStr) {
        root.dataset.theme = 'birthday';
        updateThemeSelection('birthday');
      } else if (settings.theme && settings.theme !== root.dataset.theme) {
        applyTheme(settings.theme);
      }
      applyFonts(settings.fonts, true);
      syncSeasonalTheme();
      applyThemeColor();
      syncNanoButtons();
      refreshNanoButtonSupport();
    } catch (e) {}
    const d = await loadFeeds();
    loadIntelligence().catch(() => {});

    // PWA share target: /share?url=…&title=…&text=… (clean the address back to / first).
    const shareInfo = parseShareTarget();
    if (shareInfo) { try { history.replaceState(null, '', '/'); } catch (e) {} }

    const hash = location.hash;
    const save = hash.match(/^#save=(.+)$/);
    if (save) {
      const url = decodeURIComponent(save[1]);
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
      toast('Saving page…');
      try { const r = await api('POST', '/api/saved', { url }); toast('Saved: ' + r.title); await loadFeeds(); setView({ type: 'later' }); openArticle(r.id); }
      catch (e) { toast('Could not save page: ' + e.message, true); setView({ type: 'all' }); }
    } else if (hash === '#dashboard') {
      setView({ type: 'dashboard' });
    } else if (hash === '#intelligence') {
      setView({ type: 'intelligence' });
    } else if (hash.startsWith('#saved/')) {
      let sid = '';
      try { sid = decodeURIComponent(hash.slice('#saved/'.length)); } catch (e) {}
      setView({ type: 'saved', id: sid });
    } else {
      await loadArticles();
      const deep = hash.match(/^#article\/(.+)$/);
      if (deep) openArticle(decodeURIComponent(deep[1]));
    }

    // Android app: show the Android-only introduction on first launch, then the guided tour if pending.
    // Shared links open straight into the share sheet; otherwise offer the guided tour on first visit.
    if (shareInfo) openShareTarget(shareInfo);
    else if (isAndroidApp() && !androidIntroSeen()) openAndroidIntro(0);
    else if (root.classList.contains('is-admin') && !state.setupDone) openWebSetup(0, true);
    else if (state.tutorialPending) openTour(0);

    // First run: the server is fetching in the background; poll until done.
    if (d.refreshing || (!state.items.length && state.view.type === 'all' && hasSubscriptions())) {
      let tries = 0;
      const poll = setInterval(async () => {
        const r = await loadFeeds().catch(() => null);
        if (state.view.type !== 'dashboard') await loadArticles().catch(() => {});
        if (++tries > 20 || (r && !r.refreshing && state.items.length)) clearInterval(poll);
      }, 3000);
    }
    // Background: pick up server-side scheduled refreshes and alerts.
    initPush().catch(() => {});
    setInterval(() => { if (!document.hidden) loadFeeds().catch(() => {}); }, 60000);
    setInterval(pollAlerts, 60000);
  }
  // Respond to pasted links / back-forward between #dashboard and #article/<id>.
  window.addEventListener('hashchange', () => {
    const hsh = location.hash;
    const deep = hsh.match(/^#article\/(.+)$/);
    const savedDeep = hsh.match(/^#saved\/(.+)$/);
    if (hsh === '#dashboard' && state.view.type !== 'dashboard') { $$('.modal').forEach((m) => m.classList.add('hidden')); setView({ type: 'dashboard' }); }
    else if (hsh === '#cve-dashboard' && state.view.type !== 'cve-dashboard') { $$('.modal').forEach((m) => m.classList.add('hidden')); setView({ type: 'cve-dashboard' }); }
    else if (hsh === '#intelligence' && state.view.type !== 'intelligence') { $$('.modal').forEach((m) => m.classList.add('hidden')); setView({ type: 'intelligence' }); }
    else if (savedDeep) {
      let sid = '';
      try { sid = decodeURIComponent(savedDeep[1]); } catch (e) {}
      if (!(state.view.type === 'saved' && state.view.id === sid)) { $$('.modal').forEach((m) => m.classList.add('hidden')); setView({ type: 'saved', id: sid }); }
    }
    else if (deep && decodeURIComponent(deep[1]) !== state.selectedId) {
      $$('.modal').forEach((m) => m.classList.add('hidden'));
      if (state.view.type === 'intelligence') { state.intel.articleId = decodeURIComponent(deep[1]); openArticle(state.intel.articleId); return; }
      if (state.view.type === 'dashboard' || state.view.type === 'cve-dashboard') setView({ type: 'all' });
      openArticle(decodeURIComponent(deep[1]));
    }
  });

  boot().catch((e) => toast(e.message, true));
})();
