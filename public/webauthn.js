/* Passkey (WebAuthn) helpers shared by the sign-in and account pages. */
(() => {
  'use strict';
  const toBuf = (b64url) => {
    const s = b64url.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '==='.slice((s.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  };
  const toB64url = (buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  function creationOptions(o) {
    if (PublicKeyCredential.parseCreationOptionsFromJSON) return PublicKeyCredential.parseCreationOptionsFromJSON(o);
    return {
      ...o,
      challenge: toBuf(o.challenge),
      user: { ...o.user, id: toBuf(o.user.id) },
      excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: toBuf(c.id) })),
    };
  }
  function requestOptions(o) {
    if (PublicKeyCredential.parseRequestOptionsFromJSON) return PublicKeyCredential.parseRequestOptionsFromJSON(o);
    return { ...o, challenge: toBuf(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: toBuf(c.id) })) };
  }
  function credentialJSON(cred) {
    if (typeof cred.toJSON === 'function') return cred.toJSON();
    const r = cred.response;
    const response = { clientDataJSON: toB64url(r.clientDataJSON) };
    if (r.attestationObject) {
      response.attestationObject = toB64url(r.attestationObject);
      response.transports = typeof r.getTransports === 'function' ? r.getTransports() : [];
    } else {
      response.authenticatorData = toB64url(r.authenticatorData);
      response.signature = toB64url(r.signature);
      if (r.userHandle) response.userHandle = toB64url(r.userHandle);
    }
    return {
      id: cred.id, rawId: toB64url(cred.rawId), type: cred.type, response,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
    };
  }
  function friendly(e) {
    if (e && e.name === 'NotAllowedError') return new Error('The passkey prompt was cancelled or timed out.');
    if (e && e.name === 'InvalidStateError') return new Error('This passkey is already registered on your account.');
    if (e && e.name === 'SecurityError') return new Error('Passkeys need this site to be opened over HTTPS (or on localhost).');
    return e;
  }

  // Browsers only allow passkeys on a domain name, never on a bare IP address.
  const isIpHost = /^(\d{1,3}\.){3}\d{1,3}$|^\[?[0-9a-f:]+\]?$/i.test(location.hostname);
  const nativeBridge = () => (window.SarecurityPasskey && typeof window.SarecurityPasskey.create === 'function' && typeof window.SarecurityPasskey.get === 'function') ? window.SarecurityPasskey : null;
  const nativeSupported = () => {
    const b = nativeBridge();
    if (!b) return false;
    try { return typeof b.isSupported !== 'function' || !!b.isSupported(); } catch (e) { return false; }
  };
  const nativePending = {};
  let nativeSeq = 0;
  window.__sfNativePasskeyResult = (id, ok, value) => {
    const p = nativePending[id];
    if (!p) return;
    delete nativePending[id];
    if (ok) p.resolve(String(value || ''));
    else p.reject(new Error(String(value || 'Passkey failed')));
  };
  function nativeCall(method, optionsJSON) {
    return new Promise((resolve, reject) => {
      const bridge = nativeBridge();
      if (!bridge) { reject(new Error('Native passkey bridge is not available.')); return; }
      const id = 'pk' + (++nativeSeq);
      nativePending[id] = { resolve, reject };
      const clean = { ...optionsJSON };
      delete clean.flowId;
      try { bridge[method](id, JSON.stringify(clean)); }
      catch (e) { delete nativePending[id]; reject(e); }
    });
  }
  function nativeFriendly(e) {
    const msg = String((e && e.message) || e || '');
    if (/cancel|dismiss|abort/i.test(msg)) return new Error('The passkey prompt was cancelled or timed out.');
    if (/already|exclude|duplicate/i.test(msg)) return new Error('This passkey is already registered on your account.');
    return new Error(msg || 'Passkey failed.');
  }

  window.SFPasskey = {
    // Passkeys need a secure context (HTTPS, or http://localhost) and a domain name, or the native Android bridge.
    supported: () => nativeSupported() || !!(window.PublicKeyCredential && window.isSecureContext && navigator.credentials && !isIpHost),
    unsupportedReason: () =>
      nativeBridge() && !nativeSupported() ? 'Passkeys on Android need Android 9 or later.'
      : isIpHost ? 'Passkeys need the app to be opened by its name (e.g. https://news.example.com or localhost), not an IP address.'
      : !window.isSecureContext ? 'Passkeys only work when the app is opened over HTTPS (or on localhost).'
      : 'This browser does not support passkeys.',
    async create(optionsJSON) {
      if (nativeBridge() && nativeSupported()) {
        try { return JSON.parse(await nativeCall('create', optionsJSON)); } catch (e) { throw nativeFriendly(e); }
      }
      try { return credentialJSON(await navigator.credentials.create({ publicKey: creationOptions(optionsJSON) })); } catch (e) { throw friendly(e); }
    },
    async get(optionsJSON) {
      if (nativeBridge() && nativeSupported()) {
        try { return JSON.parse(await nativeCall('get', optionsJSON)); } catch (e) { throw nativeFriendly(e); }
      }
      try { return credentialJSON(await navigator.credentials.get({ publicKey: requestOptions(optionsJSON) })); } catch (e) { throw friendly(e); }
    },
  };
})();
