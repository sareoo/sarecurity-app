/* On-device Gemini Nano provider using Chrome's built-in AI Prompt API.
 * The server prepares prompts/data and stores results; this script runs the model
 * locally in the browser (window.LanguageModel, or the older window.ai.languageModel).
 * It is a no-op unless the user has selected the Gemini Nano provider in Settings. */
(() => {
  'use strict';
  const MODEL = 'Gemini Nano';
  // Offline fallback: local prompts/results handled in app.js, outbox synced when back online.
  const LABEL = 'Gemini Nano (on-device)';
  const API_OPTS = {
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }],
  };
  let active = false;

  const getApi = () => globalThis.LanguageModel || (globalThis.ai && globalThis.ai.languageModel) || null;
  const isLegacy = (LM) => !globalThis.LanguageModel && !!(globalThis.ai && globalThis.ai.languageModel);
  const isAndroid = () => /Android/i.test(navigator.userAgent || '');
  const nativeNano = () => (window.SarecurityNano && typeof window.SarecurityNano.checkStatus === 'function') ? window.SarecurityNano : null;
  const nativePending = {};
  let nativeSeq = 0;
  window.__sfNativeNanoResult = (id, ok, value) => {
    const p = nativePending[id];
    if (!p) return;
    delete nativePending[id];
    if (ok) p.resolve(String(value || ''));
    else p.reject(new Error(String(value || 'Gemini Nano failed')));
  };
  window.__sfNativeNanoProgress = (bytes) => {
    const n = Number(bytes) || 0;
    const mb = (n / 1048576).toFixed(1);
    setProgress(null);
    setStatus(`Downloading Gemini Nano... ${mb} MB (keep the app open and connected)`);
  };
  function nativeCall(method, ...args) {
    return new Promise((resolve, reject) => {
      const bridge = nativeNano();
      if (!bridge) { reject(new Error('Native Gemini Nano bridge is not available')); return; }
      const id = 'n' + (++nativeSeq);
      nativePending[id] = { resolve, reject };
      try { bridge[method](id, ...args); }
      catch (e) { delete nativePending[id]; reject(e); }
    });
  }
  const statusEl = () => document.getElementById('aiNanoStatus');
  const btnEl = () => document.getElementById('aiNanoBtn');
  const progEl = () => document.getElementById('aiNanoProgress');
  const barEl = () => document.getElementById('aiNanoProgressBar');

  function setStatus(text) {
    const el = statusEl();
    if (el) el.textContent = text;
  }

  function setProgress(pct) {
    const p = progEl(), b = barEl();
    if (!p || !b) return;
    p.classList.remove('hidden');
    if (pct == null) {
      p.classList.add('indeterminate');
      p.setAttribute('aria-valuenow', '0');
      return;
    }
    p.classList.remove('indeterminate');
    const v = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    b.style.width = v + '%';
    p.setAttribute('aria-valuenow', String(v));
  }

  function hideProgress() {
    const p = progEl(), b = barEl();
    if (p) { p.classList.add('hidden'); p.classList.remove('indeterminate'); p.setAttribute('aria-valuenow', '0'); }
    if (b) b.style.width = '0%';
  }

  async function availability() {
    if (nativeNano()) {
      try { return await nativeCall('checkStatus'); } catch (e) { return 'unavailable'; }
    }
    const LM = getApi();
    if (!LM) return 'unavailable';
    try {
      if (typeof LM.availability === 'function') {
        try { return await LM.availability(API_OPTS); } catch (e) { return await LM.availability(); }
      }
      if (typeof LM.capabilities === 'function') {
        const c = await LM.capabilities();
        const a = c && c.available;
        if (a === 'readily') return 'available';
        if (a === 'after-download') return 'downloadable';
        if (a === 'downloading') return 'downloading';
      }
    } catch (e) {}
    return 'unavailable';
  }

  function monitorDownload(onProgress) {
    return (m) => {
      if (!m || typeof m.addEventListener !== 'function') return;
      m.addEventListener('downloadprogress', (e) => {
        const loaded = Number(e && e.loaded) || 0;
        const total = Number(e && e.total) || 0;
        const pct = total > 0 ? Math.round((loaded / total) * 100) : Math.round(loaded * 100);
        setProgress(pct);
        setStatus(`Downloading Gemini Nano... ${pct}% (keep Chrome open and connected)`);
        if (onProgress) onProgress(pct);
      });
    };
  }

  async function createWithTimeout(LM, opts) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const started = Date.now();
    let timer = null;
    const note = setInterval(() => {
      const el = statusEl();
      if (!el || /Downloading/.test(el.textContent || '')) return;
      const secs = Math.round((Date.now() - started) / 1000);
      setStatus(`Preparing Gemini Nano… (${secs}s). Chrome may be downloading the model; on desktop check chrome://on-device-internals if this does not finish.`);
    }, 5000);
    try {
      return await Promise.race([
        LM.create({ ...opts, ...(ctrl ? { signal: ctrl.signal } : {}) }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            try { if (ctrl) ctrl.abort(); } catch (e) {}
            reject(new Error('Timed out waiting for Chrome to prepare Gemini Nano. On desktop Chrome, open chrome://on-device-internals to check the model download and requirements, then try again.'));
          }, 180000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      clearInterval(note);
    }
  }

  async function createSession(messages, onProgress) {
    const LM = getApi();
    if (!LM) throw new Error(isAndroid()
      ? 'Chrome on Android does not support the Gemini Nano Prompt API yet. Use a cloud/local AI provider on Android, or open the app in desktop Chrome 148+ for on-device Gemini Nano.'
      : 'Gemini Nano is not available in this browser. Use desktop Chrome 148+ with built-in AI enabled, or choose another AI provider.');
    const system = (messages || []).filter((m) => m && m.role === 'system').map((m) => m.content || '').join('\n\n');
    const rest = (messages || []).filter((m) => m && m.role !== 'system');
    const userText = rest.map((m) => m.role === 'assistant' ? `Assistant: ${m.content || ''}` : String(m.content || '')).join('\n\n');
    const legacy = isLegacy(LM);
    const promptOpts = system ? (legacy ? { systemPrompt: system } : { initialPrompts: [{ role: 'system', content: system }] }) : {};
    const monitor = monitorDownload((pct) => { if (onProgress) onProgress(pct); });
    setStatus('Starting Gemini Nano…');
    setProgress(null);
    let session;
    try {
      session = await createWithTimeout(LM, { ...API_OPTS, ...promptOpts, monitor });
    } catch (e) {
      if (e && /Timed out/.test(e.message)) { hideProgress(); throw e; }
      // Older Prompt API builds do not accept expectedInputs/expectedOutputs.
      setStatus('Starting Gemini Nano (compatibility mode)…');
      try { session = await createWithTimeout(LM, { ...promptOpts, monitor }); }
      catch (e2) { hideProgress(); throw e2; }
    }
    hideProgress();
    return { session, userText };
  }

  async function runMessages(messages, onProgress) {
    if (nativeNano()) {
      const system = (messages || []).filter((m) => m && m.role === 'system').map((m) => m.content || '').join('\n\n');
      const rest = (messages || []).filter((m) => m && m.role !== 'system');
      const userText = rest.map((m) => m.role === 'assistant' ? `Assistant: ${m.content || ''}` : String(m.content || '')).join('\n\n');
      setStatus('Running Gemini Nano on-device. This could take a while...');
      hideProgress();
      try { return (await nativeCall('generate', system, userText)).trim(); }
      catch (e) { hideProgress(); throw e; }
    }
    const { session, userText } = await createSession(messages, onProgress);
    try {
      setStatus('Running Gemini Nano on-device. This could take a while...');
      const text = await session.prompt(userText);
      return String(text || '').trim();
    } finally {
      try { if (session && typeof session.destroy === 'function') session.destroy(); } catch (e) {}
    }
  }

  async function describe() {
    if (nativeNano()) {
      const state = await availability();
      if (state === 'available') return { supported: true, state, text: 'Gemini Nano is ready on this Android device (ML Kit GenAI / AICore). Interactive AI actions run locally with no server AI request.' };
      if (state === 'downloadable') return { supported: true, state, text: 'Gemini Nano can be downloaded on this Android device via AICore. Tap Download Gemini Nano to start the download (Wi-Fi recommended).' };
      if (state === 'downloading') return { supported: true, state, text: 'Gemini Nano is downloading on this Android device. Keep the app open and connected until it finishes.' };
      return { supported: false, state: 'unavailable', text: 'Gemini Nano is not available on this Android device. ML Kit GenAI needs Android 8+ (API 26), a supported device with AICore and a locked bootloader; update AICore or restart the phone and try again. Interactive AI actions will fall back to the server-side AI provider above.' };
    }
    const LM = getApi();
    const androidNote = 'Chrome for Android (including the Android app/TWA) does not support the Gemini Nano Prompt API foundation model yet. Interactive AI actions will fall back to the server-side AI provider above, or open the app in desktop Chrome 148+ for on-device Gemini Nano.';
    if (!LM) {
      return { supported: false, state: 'unavailable', text: isAndroid()
        ? androidNote
        : 'Chrome built-in AI (Gemini Nano) is not available in this browser. Use desktop Chrome 148+ on Windows, macOS, Linux or Chromebook Plus with built-in AI enabled, or use the server-side AI provider above.' };
    }
    const state = await availability();
    if (state === 'available') return { supported: true, state, text: 'Gemini Nano is ready on this device. Interactive AI actions run locally with no server AI request.' };
    if (state === 'downloadable') return { supported: true, state, text: 'Gemini Nano is available to download (~2 GB) through Chrome. Click the button below (or run Test connection) to download it. Desktop Chrome needs ~22 GB free storage and a supported GPU/CPU.' };
    if (state === 'downloading') return { supported: true, state, text: 'Gemini Nano is downloading. Keep this page open and connected until it finishes.' };
    return { supported: false, state: 'unavailable', text: isAndroid()
      ? androidNote
      : 'Gemini Nano is not available on this device yet. Prompt API needs desktop Chrome 148+ on Windows/macOS/Linux/Chromebook Plus, ~22 GB free storage, and a supported GPU/CPU; check chrome://on-device-internals, or use the server-side AI provider above.' };
  }

  async function refreshStatus() {
    const info = await describe();
    setStatus(info.text);
    const btn = btnEl();
    if (btn) {
      btn.disabled = !info.supported;
      btn.textContent = info.state === 'downloadable' ? 'Download Gemini Nano' : info.state === 'downloading' ? 'Downloading…' : 'Check Gemini Nano';
    }
    if (info.state === 'downloading') setProgress(null);
    else if (info.state === 'available' || info.state === 'downloadable' || !info.supported) hideProgress();
    return info;
  }

  async function ensureModel() {
    if (nativeNano()) {
      const state = await availability();
      if (state === 'available') { await refreshStatus(); return true; }
      if (state === 'unavailable') { const info = await describe(); throw new Error(info.text); }
      setStatus('Preparing Gemini Nano...');
      setProgress(null);
      try {
        await nativeCall('download');
      } catch (e) {
        hideProgress();
        await refreshStatus().catch(() => {});
        throw e;
      }
      hideProgress();
      await refreshStatus();
      return true;
    }
    const LM = getApi();
    if (!LM) {
      const info = await refreshStatus();
      throw new Error(info.text);
    }
    // Start create() immediately from the click handler to keep Chrome's user activation.
    setStatus('Preparing Gemini Nano…');
    setProgress(null);
    let session;
    try {
      try { session = await createWithTimeout(LM, { ...API_OPTS, monitor: monitorDownload() }); }
      catch (e) {
        if (e && /Timed out/.test(e.message)) throw e;
        setStatus('Starting Gemini Nano (compatibility mode)…');
        session = await createWithTimeout(LM, { monitor: monitorDownload() });
      }
    } catch (e) {
      hideProgress();
      await refreshStatus().catch(() => {});
      throw e;
    } finally {
      try { if (session && typeof session.destroy === 'function') session.destroy(); } catch (e) {}
    }
    hideProgress();
    await refreshStatus();
    return true;
  }

  const abortErr = () => { const e = new Error('Cancelled'); e.cancelled = true; return e; };
  const checkAbort = (signal) => { if (signal && signal.aborted) throw abortErr(); };
  function raceAbort(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(abortErr());
    return new Promise((resolve, reject) => {
      const onAbort = () => { cleanup(); reject(abortErr()); };
      const cleanup = () => { try { signal.removeEventListener('abort', onAbort); } catch (e) {} };
      signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve(promise).then((v) => { cleanup(); resolve(v); }, (e) => { cleanup(); reject(e); });
    });
  }
  async function jsonFetch(url, body, signal) {
    checkAbort(signal);
    let r;
    try {
      const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) };
      if (signal) opts.signal = signal;
      r = await fetch(url, opts);
    } catch (e) {
      if ((e && e.name === 'AbortError') || (signal && signal.aborted)) throw abortErr();
      const err = new Error("You're offline.");
      err.offline = true;
      throw err;
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(data.error || `${r.status} ${r.statusText}`);
      if ((r.status === 503 && data.offline) || r.headers.get('X-Sf-Offline') === '1') err.offline = true;
      throw err;
    }
    return data;
  }

  const OUTBOX_KEY = 'sf-nano-outbox-v1';
  let flushingOutbox = false;
  function readOutbox() {
    try { const q = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); return Array.isArray(q) ? q : []; } catch (e) { return []; }
  }
  function writeOutbox(q) {
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(q.slice(-30))); } catch (e) {}
  }
  function queueOffline(feature, payload, text) {
    const q = readOutbox();
    q.push({ feature, body: payload, text, at: new Date().toISOString(), tries: 0 });
    writeOutbox(q);
  }
  async function flushOutbox() {
    if (flushingOutbox || navigator.onLine === false) return;
    const q = readOutbox();
    if (!q.length) return;
    flushingOutbox = true;
    try {
      while (q.length) {
        const item = q[0];
        try {
          await jsonFetch('/api/ai/nano/prepare', { feature: item.feature, body: item.body });
          await jsonFetch('/api/ai/nano/complete', { feature: item.feature, body: item.body, text: item.text });
          q.shift();
          writeOutbox(q);
          try { window.dispatchEvent(new CustomEvent('sf-nano-synced', { detail: { feature: item.feature, body: item.body } })); } catch (e) {}
        } catch (e) {
          if (e && e.offline) break;
          item.tries = (item.tries || 0) + 1;
          if (item.tries >= 3) { q.shift(); writeOutbox(q); continue; }
          writeOutbox(q);
          break;
        }
      }
    } finally { flushingOutbox = false; }
  }
  window.addEventListener('online', () => { flushOutbox().catch(() => {}); });
  setTimeout(() => { if (readOutbox().length) flushOutbox().catch(() => {}); }, 1800);

  async function localOffline(feature, payload, existingText, signal) {
    if (!window.sfNanoLocal) throw new Error('Offline Gemini Nano is not available.');
    checkAbort(signal);
    let text = existingText;
    if (text == null) {
      const task = await window.sfNanoLocal.start(feature, payload);
      checkAbort(signal);
      text = await raceAbort(runMessages(task.messages || []), signal);
    }
    checkAbort(signal);
    const result = await window.sfNanoLocal.finish(feature, payload, text);
    checkAbort(signal);
    queueOffline(feature, payload, text);
    return result;
  }

  async function handle(method, url, body, opts) {
    const force = !!(opts && opts.force);
    const signal = (opts && opts.signal) || null;
    if ((!active && !force) || method !== 'POST') return null;
    checkAbort(signal);
    let feature = null, payload = {};
    if (url === '/api/ai/test') feature = 'test';
    else if (url === '/api/ai/briefing' || url === '/api/ai/report') { feature = url.split('/').pop(); payload = body || {}; }
    else if (url === '/api/cves/ai') { feature = 'cve-briefing'; payload = body || {}; }
    else if (url === '/api/intelligence/generate') { feature = 'intelligence'; payload = body || {}; }
    else {
      const m = String(url || '').match(/^\/api\/articles\/([^/]+)\/(analyze|ask|translate)$/);
      if (!m) return null;
      feature = m[2];
      payload = { ...(body || {}), id: decodeURIComponent(m[1]) };
    }
    // Gemini Nano is optional: when it is not ready on this device, let the request go
    // to the normal server-side AI endpoint configured above it in Settings.
    const state = await availability();
    if (state !== 'available') {
      if (force) {
        const info = await describe().catch(() => null);
        throw new Error((info && info.text) || 'Gemini Nano is not available on this device.');
      }
      return null;
    }
    // Build prompts locally and run Nano whenever the server is unreachable.
    checkAbort(signal);
    if (navigator.onLine === false) return localOffline(feature, payload, null, signal);
    let text = null;
    try {
      const prep = await jsonFetch('/api/ai/nano/prepare', { feature, body: payload }, signal);
      checkAbort(signal);
      text = await raceAbort(runMessages(prep.messages || []), signal);
      checkAbort(signal);
    } catch (e) {
      if (e && e.offline) return localOffline(feature, payload, null, signal);
      throw e;
    }
    try {
      return await jsonFetch('/api/ai/nano/complete', { feature, body: payload, text }, signal);
    } catch (e) {
      if (e && e.offline) return localOffline(feature, payload, text, signal);
      throw e;
    }
  }

  window.sfNano = {
    MODEL, LABEL,
    isNative: () => !!nativeNano(),
    active: () => active,
    setActive(v) { active = !!v; if (active) refreshStatus().catch(() => {}); },
    availability,
    describe,
    refreshStatus,
    ensureModel,
    runMessages,
    handle,
    flushOffline: flushOutbox,
    offlineQueueCount: () => readOutbox().length,
    setProgress,
    hideProgress,
  };
})();
