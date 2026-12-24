/* Account security page: password, authenticator app (TOTP), passkeys, recovery codes. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const setup = new URLSearchParams(location.search).get('setup'); // password | 2fa | recommended
  let view = null;

  async function api(method, url, body) {
    const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && d.signIn) { location.href = '/login?next=/account'; throw new Error('Please sign in'); }
    if (!r.ok) throw new Error(d.error || 'Something went wrong');
    return d;
  }
  function msg(id, text, ok) {
    const el = $(id);
    el.textContent = text || '';
    el.className = 'msg ' + (ok ? 'ok' : 'err') + (text ? '' : ' hidden');
  }
  async function busy(btn, fn) {
    const t = btn.textContent;
    btn.disabled = true; btn.textContent = 'Please wait…';
    try { return await fn(); } finally { btn.disabled = false; btn.textContent = t; }
  }
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---- confirm dialog (current password, or authenticator code when there's no password) ----
  function confirmIdentity(action) {
    if (!view.hasPassword && !view.totp) return Promise.resolve({});
    return new Promise((resolve) => {
      const dlg = $('#confirmDlg'), input = $('#confirmInput');
      const usePw = view.hasPassword;
      $('#confirmText').textContent = `To ${action}, confirm with your ${usePw ? 'current password' : 'authenticator app'}.`;
      $('#confirmLabel span').textContent = usePw ? 'Current password' : '6-digit code';
      input.type = usePw ? 'password' : 'text';
      input.inputMode = usePw ? 'text' : 'numeric';
      input.value = '';
      dlg.returnValue = '';
      dlg.onclose = () => resolve(dlg.returnValue === 'ok' ? (usePw ? { password: input.value } : { code: input.value }) : null);
      dlg.showModal();
      input.focus();
    });
  }

  function showCodes(codes) {
    if (!codes || !codes.length) return Promise.resolve();
    $('#codesList').innerHTML = codes.map((c) => `<span>${esc(c)}</span>`).join('');
    const text = `${document.title}\nRecovery codes (each works once):\n\n${codes.join('\n')}\n`;
    $('#codesCopy').onclick = () => navigator.clipboard.writeText(codes.join('\n')).then(() => { $('#codesCopy').textContent = 'Copied ✓'; });
    $('#codesDownload').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = 'recovery-codes.txt';
      a.click();
      URL.revokeObjectURL(a.href);
    };
    return new Promise((resolve) => {
      const dlg = $('#codesDlg');
      $('#codesDone').onclick = () => dlg.close();
      dlg.onclose = resolve;
      dlg.showModal();
    });
  }

  // ---- render ----
  function render(v) {
    view = v;
    const u = v.user;
    const has2fa = v.totp || v.passkeys.length > 0;
    $('#whoami').textContent = [u.email && `Email: ${u.email}`, u.role === 'admin' ? (u.owner ? 'Owner · admin' : 'Admin') : 'Member'].filter(Boolean).join(' · ');
    if (document.activeElement !== $('#name')) $('#name').value = u.name || '';
    if (document.activeElement !== $('#username')) $('#username').value = u.username || '';
    $('#pwUser').value = u.username || u.email || '';

    // password
    $('#pwPill').textContent = v.hasPassword ? 'set' : 'not set';
    $('#pwPill').className = 'pill ' + (v.hasPassword ? 'on' : '');
    $('#curRow').classList.toggle('hidden', !v.hasPassword || u.mustChangePassword);
    $('#pwLead').textContent = u.mustChangePassword
      ? 'Your admin gave you a temporary password. Choose your own to continue.'
      : v.hasPassword ? 'Change the password you use to sign in.'
      : v.methods.password ? 'Set a password so you can sign in with your username or email and password.'
      : 'Password sign-in is currently switched off by your admin, but you can set one now for when it is turned on.';

    // 2FA
    $('#mfaPill').textContent = has2fa ? 'on' : 'off';
    $('#mfaPill').className = 'pill ' + (has2fa ? 'on' : 'off');
    $('#totpPill').textContent = v.totp ? 'on' : 'off';
    $('#totpPill').className = 'pill ' + (v.totp ? 'on' : '');
    $('#totpOff').classList.toggle('hidden', v.totp || !$('#totpSetup').classList.contains('hidden'));
    $('#totpOn').classList.toggle('hidden', !v.totp);
    if (v.totp) $('#totpSetup').classList.add('hidden');

    $('#pkPill').textContent = v.passkeys.length ? `${v.passkeys.length} added` : 'none';
    $('#pkPill').className = 'pill ' + (v.passkeys.length ? 'on' : '');
    $('#pkList').innerHTML = v.passkeys.map((p) => `<div class="pk-row"><b>${esc(p.name)}</b>${p.backedUp ? ' <span class="pill">synced</span>' : ''}
      <span class="meta">Added ${esc(fmt(p.created))}<br>Last used ${esc(fmt(p.lastUsed))}</span>
      <button class="btn small danger" data-remove="${esc(p.id)}">Remove</button></div>`).join('');
    const pkOk = SFPasskey.supported();
    $('#pkAddRow').classList.toggle('hidden', !pkOk);
    $('#pkUnsupported').classList.toggle('hidden', pkOk);
    $('#pkUnsupported').textContent = pkOk ? '' : SFPasskey.unsupportedReason();

    $('#rcBox').classList.toggle('hidden', !has2fa);
    $('#rcText').textContent = `You have ${v.recoveryCodesLeft} unused recovery code${v.recoveryCodesLeft === 1 ? '' : 's'}. Each lets you sign in once if you lose your phone or passkey.` +
      (v.recoveryCodesLeft <= 3 ? ' You are running low: generate new ones.' : '');

    // session
    const s = v.session;
    $('#sessionInfo').textContent = !v.authEnabled ? 'Sign-in is switched off, so no session is needed. Anyone who can open this app is treated as the owner.'
      : s ? `Signed in with ${s.method === 'password' ? 'your password' : s.method === 'email' ? 'an email link' : s.method === 'passkey' ? 'a passkey' : 'admin setup'}${s.mfa ? ` + ${s.mfa === 'totp' ? 'authenticator app' : s.mfa}` : ''}. This session ends ${fmt(s.expires)}.` : '';
    $('#signOut').classList.toggle('hidden', !v.authEnabled);

    // banner + whether the app is reachable yet
    const b = $('#banner');
    const restricted = v.restricted;
    $('#backBtn').classList.toggle('hidden', !!restricted);
    let html = '', cls = '';
    if (restricted === 'password') {
      cls = 'req';
      html = '<b>Choose a new password to continue</b>You signed in with a temporary password from your admin. Set your own below.';
    } else if (restricted === '2fa') {
      cls = 'req';
      html = '<b>Two-factor authentication is required</b>Your admin requires an authenticator app or a passkey on every account. Set one up below to continue.';
    } else if (!has2fa && v.authEnabled && (setup === 'recommended' || v.hasPassword)) {
      cls = 'warn';
      html = '<b><svg class="ico"><use href="#i-warning"></use></svg> Strongly recommended: protect your account</b>Your account is protected only by ' + (v.hasPassword ? 'a password' : 'your email') +
        '. Add an authenticator app or a passkey: it takes a minute and stops almost all account takeovers.' +
        (setup === 'recommended' ? '<div class="row-start"><a class="btn" href="/">Skip for now</a></div>' : '');
    } else if ((setup === 'password' || setup === '2fa') && !restricted) {
      cls = 'ok';
      html = '<b><svg class="ico"><use href="#i-check"></use></svg> All set</b>Your account is ready.<div class="row-start"><a class="btn primary" href="/">Continue to the app</a></div>';
    } else if (setup === 'recommended' && has2fa) {
      cls = 'ok';
      html = '<b><svg class="ico"><use href="#i-check"></use></svg> Your account is protected with two-factor authentication</b><div class="row-start"><a class="btn primary" href="/">Continue to the app</a></div>';
    }
    b.className = 'banner ' + cls + (html ? '' : ' hidden');
    b.innerHTML = html;
  }

  async function load() { render(await api('GET', '/api/security')); }

  // ---- profile ----
  $('#saveProfile').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      await api('PATCH', '/api/me', { name: $('#name').value.trim(), username: $('#username').value.trim() });
      msg('#profileMsg', 'Saved', true);
      await load();
    } catch (err) { msg('#profileMsg', err.message); }
  }));

  // ---- password ----
  // Rough strength estimate (the server still enforces the real rules).
  // Returns { level, label, hint } where level is one of: too-short, weak, fair, good, strong, very-strong.
  const COMMON = ['password', 'passw0rd', 'p@ssw0rd', 'qwerty', 'letmein', 'welcome', 'admin', 'changeme', 'iloveyou', 'monkey', 'dragon', 'football', 'sunshine', 'trustno1', 'abc123', '123456', 'sarecurity'];
  function strength(pw) {
    const n = [...pw].length;
    if (!n) return null;
    if (n < 12) return { level: 'too-short', label: 'Too short', hint: `${n}/12 characters` };
    const lower = pw.toLowerCase();
    const u = view && view.user ? view.user : {};
    const personal = [u.username, (u.email || '').split('@')[0], ...String(u.name || '').split(/\s+/)].filter((x) => x && x.length >= 4);
    if (personal.some((p) => lower.includes(p.toLowerCase()))) return { level: 'weak', label: 'Weak', hint: "contains your name or username" };
    if (COMMON.some((c) => lower.includes(c))) return { level: 'weak', label: 'Weak', hint: 'contains a very common password' };
    if (/^(.)\1+$/.test(pw) || /(.)\1{3,}/.test(pw)) return { level: 'weak', label: 'Weak', hint: 'too many repeated characters' };
    if (/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|asdf|zxcv)/.test(lower)) return { level: 'weak', label: 'Weak', hint: 'contains an easy sequence' };
    // Character-set entropy, with a bonus for passphrases of several real-looking words.
    let pool = 0;
    if (/[a-z]/.test(pw)) pool += 26;
    if (/[A-Z]/.test(pw)) pool += 26;
    if (/\d/.test(pw)) pool += 10;
    if (/[^a-zA-Z0-9\s]/.test(pw)) pool += 33;
    if (/\s/.test(pw)) pool += 1;
    const unique = new Set(pw).size;
    let bits = Math.min(n, unique * 2) * Math.log2(Math.max(pool, 2));
    const words = pw.split(/[\s\-_.,]+/).filter((w) => /^[a-zA-Z]{3,}$/.test(w));
    if (words.length >= 4) bits = Math.max(bits, 80);
    else if (words.length === 3) bits = Math.max(bits, 62);
    // "Summer2026!", "March2025" etc. are among the first guesses attackers try.
    if (/(spring|summer|autumn|fall|winter|january|february|march|april|may|june|july|august|september|october|november|december)\W*(19|20)\d\d/i.test(pw) && words.length < 3) {
      return { level: 'fair', label: 'Fair', hint: 'a season or month plus a year is easy to guess' };
    }
    if (bits < 50) return { level: 'weak', label: 'Weak', hint: 'make it longer or mix in more words' };
    if (bits < 62) return { level: 'fair', label: 'Fair', hint: 'longer is better: try four random words' };
    if (bits < 80) return { level: 'good', label: 'Good', hint: '' };
    if (bits < 100) return { level: 'strong', label: 'Strong', hint: '' };
    return { level: 'very-strong', label: 'Very strong', hint: '' };
  }
  function showStrength() {
    const el = $('#pwStrength');
    const s = strength($('#newPw').value);
    el.className = 'pw-strength' + (s ? ' ' + s.level : '');
    el.innerHTML = s ? `Strength: <b>${esc(s.label)}</b>${s.hint ? ` · ${esc(s.hint)}` : ''}` : '';
  }
  $('#newPw').addEventListener('input', showStrength);
  $('#pwForm').addEventListener('submit', (e) => {
    e.preventDefault();
    msg('#pwMsg', '');
    if ($('#newPw').value !== $('#newPw2').value) return msg('#pwMsg', 'The two new passwords do not match.');
    busy($('#pwBtn'), async () => {
      try {
        render(await api('POST', '/api/security/password', { current: $('#curPw').value, password: $('#newPw').value }));
        ['#curPw', '#newPw', '#newPw2'].forEach((s) => ($(s).value = ''));
        showStrength();
        msg('#pwMsg', 'Password saved. Other sessions have been signed out.', true);
      } catch (err) { msg('#pwMsg', err.message); }
    });
  });

  // ---- authenticator app ----
  $('#totpStart').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    msg('#totpMsg', '');
    try {
      const r = await api('POST', '/api/security/totp/setup');
      $('#qr').src = r.qr;
      $('#secret').textContent = r.secret.replace(/(.{4})/g, '$1 ').trim();
      $('#totpSetup').classList.remove('hidden');
      $('#totpOff').classList.add('hidden');
      $('#totpCode').value = '';
      $('#totpCode').focus();
    } catch (err) { msg('#totpMsg', err.message); }
  }));
  $('#totpCode').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); if (e.target.value.length === 6) $('#totpEnable').click(); });
  $('#totpEnable').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    msg('#totpMsg', '');
    try {
      const r = await api('POST', '/api/security/totp/enable', { code: $('#totpCode').value });
      $('#totpSetup').classList.add('hidden');
      render(r);
      msg('#totpMsg', 'Authenticator app turned on.', true);
      await showCodes(r.recoveryCodes);
    } catch (err) { msg('#totpMsg', err.message); $('#totpCode').select(); }
  }));
  $('#totpDisable').addEventListener('click', async (e) => {
    const c = await confirmIdentity('turn off the authenticator app');
    if (!c) return;
    busy(e.currentTarget, async () => {
      try { render(await api('POST', '/api/security/totp/disable', c)); msg('#totpMsg', 'Authenticator app turned off.', true); } catch (err) { msg('#totpMsg', err.message); }
    });
  });

  // ---- passkeys ----
  $('#pkAdd').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    msg('#pkMsg', '');
    try {
      const options = await api('POST', '/api/security/passkeys/options');
      const response = await SFPasskey.create(options);
      const r = await api('POST', '/api/security/passkeys', { response, name: $('#pkName').value.trim() });
      $('#pkName').value = '';
      render(r);
      msg('#pkMsg', 'Passkey added.', true);
      await showCodes(r.recoveryCodes);
    } catch (err) { msg('#pkMsg', err.message); }
  }));
  $('#pkList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    const c = await confirmIdentity('remove this passkey');
    if (!c) return;
    busy(btn, async () => {
      try { render(await api('DELETE', '/api/security/passkeys/' + encodeURIComponent(btn.dataset.remove), c)); msg('#pkMsg', 'Passkey removed.', true); } catch (err) { msg('#pkMsg', err.message); }
    });
  });

  // ---- recovery codes ----
  $('#rcNew').addEventListener('click', async (e) => {
    const c = await confirmIdentity('generate new recovery codes (the old ones stop working)');
    if (!c) return;
    busy(e.currentTarget, async () => {
      try { const r = await api('POST', '/api/security/recovery-codes', c); render(r); await showCodes(r.recoveryCodes); msg('#rcMsg', 'New codes generated; the old ones no longer work.', true); }
      catch (err) { msg('#rcMsg', err.message); }
    });
  });

  $('#signOut').addEventListener('click', async () => {
    try { await api('POST', '/api/auth/logout'); } catch (e) {}
    location.href = '/login';
  });

  // Branding / name
  fetch('/api/auth/status').then((r) => r.json()).then((st) => {
    document.title = `Account security · ${st.appName || 'Sarecurity'}`;
    const b = st.branding || {};
    const fav = b.favicon ? `/branding/favicon?v=${b.favicon.v}` : b.logo ? `/branding/logo?v=${b.logo.v}` : null;
    if (fav) $('#favicon').href = fav;
  }).catch(() => {});

  load().catch((e) => msg('#profileMsg', e.message));
})();
