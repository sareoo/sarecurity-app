/* Sign-in page: username + password, email link, or passkey; a password sign-in may add a second factor. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  let email = '';
  let resendAt = 0;
  let mfaToken = null;
  let methods = { email: true, password: false, passkey: true };

  // Only allow redirects back into this site.
  const nextUrl = (() => {
    const n = new URLSearchParams(location.search).get('next') || '/';
    return /^\/(?!\/)/.test(n) ? n : '/';
  })();

  const FIRST_STEPS = ['stepPassword', 'stepEmail', 'stepPasskey'];
  function availableMethods() {
    const out = [];
    if (methods.password) out.push('password');
    if (methods.email) out.push('email');
    if (methods.passkey && window.SFPasskey && SFPasskey.supported()) out.push('passkey');
    return out;
  }
  function step(id) {
    document.querySelectorAll('.step').forEach((s) => s.classList.toggle('on', s.id === id));
    const f = $('#' + id).querySelector('input:not([type=hidden])');
    if (f && f.offsetParent) setTimeout(() => f.focus(), 30);
    // Method tabs only make sense on the first screen of each method.
    const avail = availableMethods();
    $('#methodTabs').classList.toggle('hidden', avail.length < 2 || !FIRST_STEPS.includes(id));
    document.querySelectorAll('#methodTabs button').forEach((b) => {
      b.classList.toggle('hidden', !avail.includes(b.dataset.method));
      b.setAttribute('aria-pressed', b.classList.contains('on') ? 'true' : 'false');
    });
  }
  function showErr(id, msg) { const el = $(id); el.textContent = msg; el.classList.toggle('hidden', !msg); }

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
    return d;
  }

  async function busy(btn, fn) {
    const html = btn.innerHTML;
    btn.disabled = true; btn.textContent = 'Please wait…';
    try { await fn(); } finally { btn.disabled = false; btn.innerHTML = html; }
  }

  // After a successful step: either a second factor is needed, or we're in.
  function handle(result) {
    if (result.mfa) return startMfa(result);
    location.replace(result.next || nextUrl);
  }

  // ---- method tabs ----
  function showMethod(m) {
    const avail = availableMethods();
    if (!avail.includes(m)) m = avail[0] || 'email';
    document.querySelectorAll('#methodTabs button').forEach((b) => b.classList.toggle('on', b.dataset.method === m));
    step(m === 'password' ? 'stepPassword' : m === 'passkey' ? 'stepPasskey' : 'stepEmail');
    try { localStorage.setItem('sf-login-method', m); } catch (e) {}
  }
  $('#methodTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showMethod(b.dataset.method); });

  // ---- password ----
  $('#stepPassword').addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr('#pwErr', '');
    const btn = e.submitter || $('#stepPassword .btn');
    try {
      await busy(btn, async () => handle(await post('/api/auth/password', { identifier: $('#identifier').value.trim(), password: $('#password').value })));
    } catch (err) { showErr('#pwErr', err.message); $('#password').select(); }
  });

  // ---- passkey ----
  $('#pkSignInBtn').addEventListener('click', async () => {
    showErr('#pkErr', '');
    if (!SFPasskey.supported()) return showErr('#pkErr', SFPasskey.unsupportedReason());
    const btn = $('#pkSignInBtn');
    try {
      await busy(btn, async () => {
        const opts = await post('/api/auth/passkey/options', {});
        const { flowId, ...pub } = opts;
        const response = await SFPasskey.get(pub);
        handle(await post('/api/auth/passkey', { flowId, response }));
      });
    } catch (err) { showErr('#pkErr', err.message); }
  });

  // ---- second factor ----
  function startMfa(r) {
    mfaToken = r.mfaToken;
    const m = r.methods || [];
    const hasTotp = m.includes('totp'), hasPk = m.includes('passkey');
    $('#mfaTotp').classList.toggle('hidden', !hasTotp);
    $('#mfaPasskeyBtn').classList.toggle('hidden', !hasPk);
    $('#mfaRecovery').classList.add('hidden');
    $('#showRecovery').classList.toggle('hidden', !m.includes('recovery'));
    $('#mfaIntro').textContent = hasTotp && hasPk ? 'Enter the code from your authenticator app, or use your passkey.'
      : hasTotp ? 'Enter the 6-digit code from your authenticator app.' : 'Use your passkey to finish signing in.';
    if (hasPk && !SFPasskey.supported()) $('#mfaIntro').textContent += ' (' + SFPasskey.unsupportedReason() + ')';
    showErr('#mfaErr', '');
    $('#mfaCode').value = '';
    step('stepMfa');
    if (!hasTotp && hasPk && SFPasskey.supported()) usePasskey();
  }
  $('#mfaCode').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    if (e.target.value.length === 6) $('#stepMfa').requestSubmit();
  });
  $('#stepMfa').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#mfaTotp').classList.contains('hidden')) return;
    showErr('#mfaErr', '');
    try { await busy($('#mfaTotp .btn'), async () => handle(await post('/api/auth/mfa', { mfaToken, method: 'totp', code: $('#mfaCode').value }))); }
    catch (err) { showErr('#mfaErr', err.message); $('#mfaCode').select(); }
  });
  async function usePasskey() {
    showErr('#mfaErr', '');
    if (!SFPasskey.supported()) return showErr('#mfaErr', SFPasskey.unsupportedReason());
    try {
      await busy($('#mfaPasskeyBtn'), async () => {
        const options = await post('/api/auth/mfa/passkey-options', { mfaToken });
        const response = await SFPasskey.get(options);
        handle(await post('/api/auth/mfa/passkey', { mfaToken, response }));
      });
    } catch (err) { showErr('#mfaErr', err.message); }
  }
  $('#mfaPasskeyBtn').addEventListener('click', usePasskey);
  $('#showRecovery').addEventListener('click', () => { $('#mfaRecovery').classList.remove('hidden'); $('#mfaRecoveryCode').focus(); });
  $('#mfaRecoveryBtn').addEventListener('click', async (e) => {
    showErr('#mfaErr', '');
    try { await busy(e.currentTarget, async () => handle(await post('/api/auth/mfa', { mfaToken, method: 'recovery', code: $('#mfaRecoveryCode').value }))); }
    catch (err) { showErr('#mfaErr', err.message); }
  });
  $('#mfaRestart').addEventListener('click', () => { mfaToken = null; showMethod(methods.password ? 'password' : methods.email ? 'email' : 'passkey'); });

  // ---- email link ----
  async function requestLink(btn) {
    await busy(btn, async () => {
      await post('/api/auth/request', { email });
      resendAt = Date.now() + 30000;
      $('#sentTo').textContent = `If ${email} is allowed to sign in, a link and a 6-digit code are on their way. Open the link on this device, or type the code below.`;
      step('stepCode');
    });
  }

  $('#stepEmail').addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr('#emailErr', '');
    email = $('#email').value.trim().toLowerCase();
    try { await requestLink(e.submitter || $('#stepEmail .btn')); } catch (err) { showErr('#emailErr', err.message); }
  });

  $('#code').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    if (e.target.value.length === 6) $('#stepCode').requestSubmit();
  });

  $('#stepCode').addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr('#codeErr', '');
    const btn = $('#stepCode .btn');
    try { await busy(btn, async () => handle(await post('/api/auth/verify', { email, code: $('#code').value }))); }
    catch (err) { showErr('#codeErr', err.message); $('#code').select(); }
  });

  $('#resend').addEventListener('click', async (e) => {
    if (Date.now() < resendAt) { showErr('#codeErr', 'Please wait half a minute before asking for another email.'); return; }
    showErr('#codeErr', '');
    try { await requestLink(e.currentTarget); showErr('#codeErr', ''); } catch (err) { showErr('#codeErr', err.message); }
  });
  $('#changeEmail').addEventListener('click', () => step('stepEmail'));
  $('#backToEmail').addEventListener('click', () => step('stepEmail'));

  async function boot() {
    let st = {};
    try { st = await (await fetch('/api/auth/status')).json(); } catch (e) {}
    if (!st.enabled || st.user) return location.replace(nextUrl); // sign-in not required, or already signed in
    methods = { ...methods, ...(st.methods || {}) };
    const pkOk = !!(window.SFPasskey && SFPasskey.supported());
    $('#pkSignInBtn').disabled = !pkOk;
    const name = st.appName || 'Sarecurity';
    $('#appName').textContent = name;
    document.title = 'Sign in · ' + name;
    $('#foot').textContent = 'Made with love - Danny 💙';
    const b = st.branding || {};
    if (b.logo) { $('#logo').src = `/branding/logo?v=${b.logo.v}`; $('#logo').classList.remove('hidden'); $('#logoDefault').classList.add('hidden'); }
    const fav = b.favicon ? `/branding/favicon?v=${b.favicon.v}` : b.logo ? `/branding/logo?v=${b.logo.v}` : null;
    if (fav) $('#favicon').href = fav;
    if (methods.email) $('#forgotHint').textContent = 'Use the "Email link" tab to sign in, then set a new one.';

    // Sign-in link: #token=…&email=… (the fragment never reaches the server or its logs).
    const h = new URLSearchParams(location.hash.slice(1));
    const token = h.get('token');
    if (token) {
      email = (h.get('email') || '').toLowerCase();
      history.replaceState(null, '', location.pathname + location.search); // remove the token from the address bar
      $('#tokenFor').textContent = email ? `Sign in as ${email}?` : 'Sign in with the link from your email?';
      step('stepToken');
      $('#continueBtn').addEventListener('click', async (e) => {
        showErr('#tokenErr', '');
        try { await busy(e.currentTarget, async () => handle(await post('/api/auth/verify', { token }))); }
        catch (err) { showErr('#tokenErr', err.message); }
      });
      $('#email').value = email;
      return;
    }
    let preferred = null;
    try { preferred = localStorage.getItem('sf-login-method'); } catch (e) {}
    const avail = availableMethods();
    const fallback = methods.password ? 'password' : methods.email ? 'email' : avail[0] || 'email';
    showMethod(avail.includes(preferred) ? preferred : fallback);
  }
  boot();
})();
