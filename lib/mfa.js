// Passwords, two-factor authentication (TOTP authenticator apps, passkeys) and recovery codes.
//
//  - Passwords: scrypt (N=2^15, r=8, p=1, 64-byte key, random 16-byte salt), compared in
//    constant time. Unknown users are checked against a dummy hash so timing doesn't reveal
//    which usernames exist.
//  - TOTP: RFC 6238 (SHA-1, 6 digits, 30 s), ±1 step for clock drift, and each code can be used
//    only once (the last accepted time step is remembered).
//  - Recovery codes: 10 one-time codes, stored only as SHA-256 hashes.
//  - Passkeys: WebAuthn via @simplewebauthn/server; challenges are single-use and expire after
//    5 minutes; signature counters are stored to detect cloned authenticators.
const crypto = require('crypto');
const QRCode = require('qrcode');
const webauthn = require('@simplewebauthn/server');
const store = require('./store');

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---- passwords ---------------------------------------------------------------
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };
const scrypt = (pw, salt, keylen, opts) =>
  new Promise((res, rej) => crypto.scrypt(pw, salt, keylen, opts, (e, k) => (e ? rej(e) : res(k))));
const scryptOpts = (N, r, p) => ({ N, r, p, maxmem: 128 * N * r * 2 });

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pw).normalize('NFKC'), salt, SCRYPT.keylen, scryptOpts(SCRYPT.N, SCRYPT.r, SCRYPT.p));
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${b64url(salt)}$${b64url(key)}`;
}

let dummyHash = null;
// Precompute so even the first check of an unknown account takes the same time as a real one.
setImmediate(() => hashPassword(crypto.randomBytes(16).toString('hex')).then((h) => { dummyHash = dummyHash || h; }).catch(() => {}));
async function verifyPassword(pw, stored) {
  if (!stored) {
    // Same work as a real check, so response time doesn't reveal unknown accounts.
    dummyHash = dummyHash || (await hashPassword(crypto.randomBytes(16).toString('hex')));
    await verifyPassword(pw, dummyHash);
    return false;
  }
  const [alg, N, r, p, salt, key] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(key, 'base64url');
  const got = await scrypt(String(pw).normalize('NFKC'), Buffer.from(salt, 'base64url'), want.length, scryptOpts(+N, +r, +p));
  return crypto.timingSafeEqual(got, want);
}

const COMMON = new Set(['password', 'password1', 'password12', 'password123', 'password1234', '123456789012', 'qwertyuiop12', 'qwerty123456',
  'letmein12345', 'welcome12345', 'iloveyou1234', 'administrator', 'changeme1234', 'passw0rd1234', 'p@ssw0rd1234', 'p@ssword1234',
  'abcdefghijkl', 'aaaaaaaaaaaa', '111111111111', '000000000000', 'football1234', 'monkey123456', 'sunshine1234', 'trustno1trustno1']);

// Returns an error message, or null if the password is acceptable.
function passwordProblem(pw, { email = '', username = '', name = '' } = {}) {
  const p = String(pw || '');
  if (p.length < 12) return 'Use at least 12 characters (a few random words works well).';
  if (p.length > 256) return 'That password is too long (256 characters at most).';
  const lower = p.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(p) || /^(0123456789|1234567890|abcdefghij)/.test(lower)) return 'That password is too common. Choose something less predictable.';
  for (const part of [email.split('@')[0], username, ...String(name).split(/\s+/)]) {
    if (part && part.length >= 4 && lower.includes(part.toLowerCase())) return "Don't include your name, username or email in your password.";
  }
  if (/sarecurity/i.test(p)) return "Don't include the app name in your password.";
  return null;
}

// ---- TOTP (RFC 6238) ---------------------------------------------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const s = String(str).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function hotp(key, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}
const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
const currentStep = (now = Date.now()) => Math.floor(now / 30000);

// Returns the matched time step (to store as "last used"), or null.
function verifyTotp(secret, code, lastStep = -1, now = Date.now()) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return null;
  const key = base32Decode(secret);
  const step = currentStep(now);
  for (const d of [-1, 0, 1]) {
    const s = step + d;
    if (s <= lastStep) continue; // each code works once
    if (safeEqual(hotp(key, s), c)) return s;
  }
  return null;
}

function totpUri(secret, account, issuer) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

async function qrDataUrl(text) {
  const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

// ---- recovery codes ------------------------------------------------------------
const RC_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no easily confused characters
function newRecoveryCodes(n = 10) {
  const codes = [];
  for (let i = 0; i < n; i++) {
    let c = '';
    for (let j = 0; j < 8; j++) c += RC_CHARS[crypto.randomInt(RC_CHARS.length)];
    codes.push(c.slice(0, 4) + '-' + c.slice(4));
  }
  return { codes, hashes: codes.map((c) => sha256(c.replace('-', ''))) };
}
// Removes and returns true if the code matches one of the user's unused recovery codes.
function useRecoveryCode(user, code) {
  const h = sha256(String(code || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
  const list = user.recoveryCodes || [];
  const i = list.findIndex((x) => safeEqual(x, h));
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

const has2fa = (u) => !!((u.totp && u.totp.enabled) || (u.passkeys && u.passkeys.length));
const mfaMethods = (u) => [...(u.totp && u.totp.enabled ? ['totp'] : []), ...(u.passkeys && u.passkeys.length ? ['passkey'] : []), ...((u.recoveryCodes || []).length ? ['recovery'] : [])];

// ---- passkeys (WebAuthn) ------------------------------------------------------
// The relying party is the host the browser is actually on; browsers enforce the match.
// Behind a proxy that terminates HTTPS, Express sees http:// unless TRUST_PROXY is set.
// If the configured public address is https:// for the same host, verify against that origin
// so passkeys keep working even when the proxy doesn't forward X-Forwarded-Proto.
function rp(req) {
  const host = req.get('host') || '';
  if (req.protocol !== 'https') {
    const pub = store.getSystem().auth && store.getSystem().auth.publicUrl;
    if (pub) {
      try {
        const u = new URL(pub);
        if (u.protocol === 'https:' && u.host.toLowerCase() === host.toLowerCase()) return { rpID: req.hostname, origin: u.origin };
      } catch {}
    }
  }
  return { rpID: req.hostname, origin: `${req.protocol}://${host}` };
}
// Android native passkeys (Credential Manager) use the signing-cert fingerprint as origin.
const ANDROID_PASSKEY_ORIGIN = 'android:apk-key-hash:eeYiNJPQrSabMZIyyZulv5KMuFKKOUyT9icBWGWBC4U';
const challenges = new Map(); // key -> { challenge, expires }
const putChallenge = (key, challenge) => challenges.set(key, { challenge, expires: Date.now() + 5 * 60000 });
function takeChallenge(key) {
  const c = challenges.get(key);
  challenges.delete(key);
  if (!c || c.expires < Date.now()) throw Object.assign(new Error('That passkey request expired. Please try again.'), { status: 400 });
  return c.challenge;
}

async function passkeyRegistrationOptions(req, user, appName) {
  const { rpID } = rp(req);
  const opts = await webauthn.generateRegistrationOptions({
    rpName: appName,
    rpID,
    userName: user.email || user.username || user.id,
    userDisplayName: user.name || user.email || user.username || '',
    userID: Buffer.from(user.id),
    attestationType: 'none',
    excludeCredentials: (user.passkeys || []).map((p) => ({ id: p.id, transports: p.transports })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });
  putChallenge('reg:' + user.id, opts.challenge);
  return opts;
}

async function passkeyRegister(req, user, response, name) {
  const { rpID, origin } = rp(req);
  const expectedChallenge = takeChallenge('reg:' + user.id);
  let v;
  try {
    v = await webauthn.verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: [origin, ANDROID_PASSKEY_ORIGIN], expectedRPID: rpID, requireUserVerification: false });
  } catch (e) {
    throw Object.assign(new Error('The passkey could not be verified: ' + e.message), { status: 400 });
  }
  if (!v.verified) throw Object.assign(new Error('The passkey could not be verified.'), { status: 400 });
  const c = v.registrationInfo.credential;
  const pk = {
    id: c.id,
    publicKey: b64url(c.publicKey),
    counter: c.counter,
    transports: c.transports || (response.response && response.response.transports) || [],
    name: String(name || '').replace(/[\u0000-\u001f<>"`]/g, '').trim().slice(0, 60) || 'Passkey',
    rpID,
    backedUp: !!v.registrationInfo.credentialBackedUp,
    created: new Date().toISOString(),
    lastUsed: null,
  };
  (user.passkeys ||= []).push(pk);
  return pk;
}

async function passkeyAuthOptions(req, user, key) {
  const { rpID } = rp(req);
  const opts = await webauthn.generateAuthenticationOptions({
    rpID,
    allowCredentials: (user.passkeys || []).map((p) => ({ id: p.id, transports: p.transports })),
    userVerification: 'preferred',
  });
  putChallenge('auth:' + key, opts.challenge);
  return opts;
}

// Passwordless passkey sign-in: no allowCredentials, so the browser offers discoverable
// passkeys for this site and tells us which credential was used.
async function passkeySignInOptions(req) {
  const { rpID } = rp(req);
  const opts = await webauthn.generateAuthenticationOptions({ rpID, userVerification: 'preferred' });
  const flowId = crypto.randomBytes(16).toString('base64url');
  putChallenge('auth:' + flowId, opts.challenge);
  return { ...opts, flowId };
}

async function passkeyVerify(req, user, key, response) {
  const { rpID, origin } = rp(req);
  const expectedChallenge = takeChallenge('auth:' + key);
  const pk = (user.passkeys || []).find((p) => p.id === (response && response.id));
  if (!pk) throw Object.assign(new Error('That passkey is not registered to this account.'), { status: 401 });
  let v;
  try {
    v = await webauthn.verifyAuthenticationResponse({
      response, expectedChallenge, expectedOrigin: [origin, ANDROID_PASSKEY_ORIGIN], expectedRPID: rpID, requireUserVerification: false,
      credential: { id: pk.id, publicKey: Buffer.from(pk.publicKey, 'base64url'), counter: pk.counter, transports: pk.transports },
    });
  } catch (e) {
    throw Object.assign(new Error('The passkey could not be verified: ' + e.message), { status: 401 });
  }
  if (!v.verified) throw Object.assign(new Error('The passkey could not be verified.'), { status: 401 });
  pk.counter = v.authenticationInfo.newCounter;
  pk.lastUsed = new Date().toISOString();
  return pk;
}

module.exports = {
  hashPassword, verifyPassword, passwordProblem,
  base32Encode, base32Decode, hotp, newTotpSecret, verifyTotp, totpUri, qrDataUrl, currentStep,
  newRecoveryCodes, useRecoveryCode, has2fa, mfaMethods,
  passkeyRegistrationOptions, passkeyRegister, passkeyAuthOptions, passkeySignInOptions, passkeyVerify,
};
