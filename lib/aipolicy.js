// Shared-AI access policy and per-person usage accounting.
//
// AI keys are team-wide, so an admin can switch members off or cap how many AI
// requests each member makes per day. Usage is stored in system.json (aiUsage)
// and pruned after 31 days. Admins are never capped, but their requests are counted.
const store = require('./store');

const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function shiftDay(n) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

const cfg = () => store.getSystem().ai || {};
const limit = () => Math.max(0, Math.min(100000, Math.round(Number(cfg().memberDailyLimit) || 0)));
const isAdmin = (user) => !!(user && (user.role === 'admin' || user.id === store.OWNER_ID));

function prune(sys) {
  const usage = sys.aiUsage;
  if (!usage || typeof usage !== 'object') return;
  const cutoff = shiftDay(-31);
  for (const k of Object.keys(usage)) if (k < cutoff) delete usage[k];
}

function usedOn(userId, day = dayKey()) {
  const sys = store.getSystem();
  const dayRec = sys.aiUsage && sys.aiUsage[day];
  return Number((dayRec && dayRec[userId] && dayRec[userId].requests) || 0);
}

function usedToday(userId) {
  return usedOn(userId, dayKey());
}

function usedLast7(userId) {
  const sys = store.getSystem();
  const usage = sys.aiUsage || {};
  let n = 0;
  for (let i = 0; i < 7; i++) {
    const dayRec = usage[shiftDay(-i)];
    n += Number((dayRec && dayRec[userId] && dayRec[userId].requests) || 0);
  }
  return n;
}

function canUse(userId) {
  const sys = store.getSystem();
  const user = (sys.users || []).find((u) => u.id === userId);
  if (!user) return { ok: false, status: 401, error: 'Please sign in.' };
  if (user.disabled) return { ok: false, status: 403, error: 'This account is disabled.' };
  if (isAdmin(user)) return { ok: true };
  if (cfg().memberAccess === false) {
    return { ok: false, status: 403, error: 'AI features are switched off for team members. Ask your team admin to allow shared AI access.' };
  }
  const max = limit();
  if (max > 0 && usedToday(userId) >= max) {
    return { ok: false, status: 429, error: `Daily AI limit reached (${max} request${max === 1 ? '' : 's'} per day). Try again tomorrow or ask your admin.` };
  }
  return { ok: true };
}

// Check access, then count one request for the user. Call once per AI operation.
function claim(userId, kind = 'ai') {
  const gate = canUse(userId);
  if (!gate.ok) return gate;
  const sys = store.getSystem();
  if (!sys.aiUsage || typeof sys.aiUsage !== 'object') sys.aiUsage = {};
  prune(sys);
  const day = dayKey();
  const dayRec = (sys.aiUsage[day] ||= {});
  const rec = (dayRec[userId] ||= { requests: 0, kinds: {} });
  rec.requests++;
  const k = String(kind || 'ai').slice(0, 40);
  rec.kinds[k] = (rec.kinds[k] || 0) + 1;
  store.save();
  return { ok: true };
}

function summaryFor(userId) {
  const user = (store.getSystem().users || []).find((u) => u.id === userId);
  return { today: usedToday(userId), last7: usedLast7(userId), limit: isAdmin(user) ? 0 : limit() };
}

module.exports = { dayKey, limit, canUse, claim, usedToday, usedLast7, summaryFor, isAdmin };
