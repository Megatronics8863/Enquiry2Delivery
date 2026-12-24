'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MEGATRONICS — Enquiry to Delivery + FMS — web server (runs on Render)
 *
 *  • Shows the login page until a person signs in with THEIR OWN user name
 *    + password (set in Setup → Staff; remembered 30 days on that device).
 *    Everything they do is saved under their name (no "I am" picker).
 *  • First time / emergency: user name "admin" + the SHOP PASSCODE opens
 *    the app for Setup only (to create the staff user names + passwords).
 *  • Serves the app page and the /api/<function> calls.
 *  • /health is used by the keep-awake ping (Render free plan sleeps
 *    after 15 minutes without visitors). It also touches the database so
 *    Supabase stays active.
 *  • Any error is caught and returned as a message — the server never
 *    crashes because of one bad request.
 *
 *  Settings come from Render → Environment:
 *    DATABASE_URL    Supabase connection string (Session pooler)
 *    APP_PASSCODE    shop passcode — only for the "admin" sign-in (Setup)
 *    SESSION_SECRET  long random text (Render can generate it)
 *    APP_URL         optional: https://your-app.onrender.com (used in WhatsApp messages)
 * ═══════════════════════════════════════════════════════════════════════
 */
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const zlib = require('zlib');
const { migrate, query } = require('./db');
const L = require('./lib');
const { API, seed, bump, stockChanged } = require('./app');
const IMS = require('./ims');
const CALLS = require('./calls');

const PORT = process.env.PORT || 3000;
const PASSCODE = String(process.env.APP_PASSCODE || '');
const SECRET = String(process.env.SESSION_SECRET || '');
const COOKIE = 'mgx_session';
const SESSION_DAYS = 30;

let DB_READY = false, DB_ERROR = '';

/** Folder with the pages: "public" (or "Public" if it was created with a capital P on GitHub). */
const fs = require('fs');
const PUBLIC = ['public', 'Public'].map((d) => path.join(__dirname, d)).find((d) => fs.existsSync(d)) || path.join(__dirname, 'public');
/** A file inside the pages folder, accepting either small or capital first letter (index.html / Index.html). */
function pageFile(name) {
  const a = path.join(PUBLIC, name), b = path.join(PUBLIC, name.charAt(0).toUpperCase() + name.slice(1));
  return fs.existsSync(a) ? a : b;
}

// ── Never crash on an unexpected error ────────────────────────────────
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e && e.message ? e.message : e));
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e && e.message ? e.message : e));

const app = express();
app.set('trust proxy', 1);                 // Render sits in front of us → real visitor IP
app.disable('x-powered-by');

// ── Security headers on every response ───────────────────────────────
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
                               "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  });
  next();
});

// ── Small helpers ────────────────────────────────────────────────────
function configProblem() {
  const miss = [];
  if (!process.env.DATABASE_URL) miss.push('DATABASE_URL');
  if (PASSCODE.length < 6) miss.push('APP_PASSCODE (at least 6 characters)');
  if (SECRET.length < 32) miss.push('SESSION_SECRET (at least 32 characters)');
  return miss.length ? 'Missing settings on Render → Environment: ' + miss.join(', ') : '';
}
function sign(text) { return crypto.createHmac('sha256', SECRET).update(text).digest('hex'); }
// Changing APP_PASSCODE logs every device out (its hash is part of the signature).
function passTag() { return crypto.createHash('sha256').update('pc:' + PASSCODE).digest('hex').slice(0, 16); }
/**
 * Session cookie = "<payload>.<signature>", payload = base64url JSON {u: username, a: admin, t: password time, e: expiry}.
 * Signed with SESSION_SECRET + the shop passcode tag → can not be made or changed by anyone else.
 */
function makeSession(o) {
  const payload = Buffer.from(JSON.stringify({ u: o.u || '', a: o.a ? 1 : 0, t: o.t || 0, e: Date.now() + SESSION_DAYS * 864e5 })).toString('base64url');
  return payload + '.' + sign(payload + '.' + passTag());
}
function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { return ''; } }
  }
  return '';
}
// staff sign-in details, kept 20 s in memory (a changed password / inactive person is signed out within 20 s)
const USERS = new Map();
const DUMMY_HASH = L.hashPin('not-a-real-password');
async function staffByUsername(un) {
  const c = USERS.get(un);
  if (c && c.until > Date.now()) return c.row;
  const row = (await query("select name, active, pass_hash, coalesce(extract(epoch from pass_at)*1000, 0)::bigint t from mgx.staff where lower(username)=$1 and username <> ''", [un])).rows[0] || null;
  USERS.set(un, { row, until: Date.now() + 20000 });
  return row;
}
/**
 * Who is signed in → { user: 'Santosh' } | { user: '', admin: true } | null (not signed in).
 * Staff sessions end when the person is made inactive, their user name changes or a new password is set.
 */
async function readSession(req) {
  if (configProblem()) return null;
  const v = readCookie(req, COOKIE), p = v.split('.');
  if (p.length !== 2 || !p[0] || !/^[0-9a-f]{64}$/.test(p[1])) return null;
  const want = Buffer.from(sign(p[0] + '.' + passTag()), 'hex'), got = Buffer.from(p[1], 'hex');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let o; try { o = JSON.parse(Buffer.from(p[0], 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!o || !(Number(o.e) > Date.now())) return null;
  if (o.a) return { user: '', admin: true };
  if (!o.u || !DB_READY) return null;
  let r; try { r = await staffByUsername(String(o.u)); } catch (e) { return null; }
  if (!r || !r.active || !r.pass_hash || Number(r.t) !== Number(o.t)) return null;
  return { user: r.name, admin: false };
}
function setSessionCookie(res, value, maxAgeSec) {
  res.setHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(value) + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + maxAgeSec);
}
function ctxOf(req) {
  const host = req.get('host') || '';
  return {
    ip: String(req.ip || '').slice(0, 60),
    device: String(req.get('user-agent') || '').slice(0, 160),
    appUrl: process.env.APP_URL || (host ? 'https://' + host : '')
  };
}

// ── Login attempt limit: 8 wrong passcodes per IP → 15 minutes blocked ──
const TRIES = new Map();
function loginBlocked(ip) { const t = TRIES.get(ip); return t && t.until > Date.now(); }
function loginWrong(ip) {
  const t = TRIES.get(ip) || { n: 0, until: 0 };
  t.n++; if (t.n >= 8) { t.until = Date.now() + 15 * 60000; t.n = 0; }
  TRIES.set(ip, t);
}
setInterval(() => { const now = Date.now(); for (const [k, t] of TRIES) if (t.until < now && t.n === 0) TRIES.delete(k); }, 3600e3).unref();

// ═══════════════════════════════════════════════════════════════════════
//  ROUTES
// ═══════════════════════════════════════════════════════════════════════

/** Keep-awake + status check (no login needed, shows no data). */
app.get('/health', async (req, res) => {
  try {
    await query('select 1');
    res.json({ ok: true, db: true, time: new Date().toISOString() });
  } catch (e) {
    res.json({ ok: true, db: false });   // server is up; database will be retried (200 so pings don't count as failures)
  }
});

app.get('/login', async (req, res) => {
  if (await readSession(req)) return res.redirect('/');
  res.sendFile(pageFile('login.html'));
});

/** Sign in: { username, password }. Staff → their own login. "admin" + shop passcode → Setup only. */
app.post('/login', express.json({ limit: '2kb' }), async (req, res) => {
  const ip = String(req.ip || '?'), dev = String(req.get('user-agent') || '').slice(0, 160);
  const logIt = (action, details, who) => query('insert into mgx.action_log(action, details, user_name, ip, device) values ($1,$2,$3,$4,$5)',
    [action, details, who || '', ip.slice(0, 60), dev]).catch(() => {});
  try {
    const problem = configProblem();
    if (problem) return res.status(500).json({ success: false, error: problem });
    if (loginBlocked(ip)) return res.status(429).json({ success: false, error: 'Too many wrong tries. Wait 15 minutes and try again.' });
    const un = String((req.body && req.body.username) || '').trim().toLowerCase().slice(0, 40);
    const pw = String((req.body && req.body.password) || '').slice(0, 100);
    if (!un || !pw) return res.status(400).json({ success: false, error: 'Enter your user name and password.' });
    const wrong = (why) => { loginWrong(ip); logIt('LOGIN_FAILED', why + ' (user name: ' + un + ')', ''); return res.status(401).json({ success: false, error: 'Wrong user name or password.' }); };
    if (un === 'admin') {
      const a = crypto.createHash('sha256').update(pw).digest(), b = crypto.createHash('sha256').update(PASSCODE).digest();
      if (!crypto.timingSafeEqual(a, b)) return wrong('Wrong admin passcode');
      TRIES.delete(ip);
      setSessionCookie(res, makeSession({ a: 1 }), SESSION_DAYS * 86400);
      logIt('LOGIN', 'Admin signed in (shop passcode) — Setup only', 'Admin');
      return res.json({ success: true, message: 'Signed in as Admin (Setup only).' });
    }
    if (!DB_READY) return res.status(503).json({ success: false, error: 'The app is starting — try again in a minute.' });
    USERS.delete(un);
    const r = await staffByUsername(un);
    if (!r || !r.pass_hash) { L.pinMatches(pw, DUMMY_HASH); return wrong('Unknown user name'); }   // same time as a real check
    if (!r.active) return wrong('Inactive staff');
    let ok = false; try { ok = await L.pinMatches(pw, r.pass_hash); } catch (e) { ok = false; }
    if (!ok) return wrong('Wrong password');
    TRIES.delete(ip);
    setSessionCookie(res, makeSession({ u: un, t: Number(r.t) }), SESSION_DAYS * 86400);
    logIt('LOGIN', r.name + ' signed in', r.name);
    res.json({ success: true, message: 'Welcome, ' + r.name + '!' });
  } catch (e) {
    res.status(500).json({ success: false, error: 'Could not sign in — try again.' });
  }
});

app.post('/logout', (req, res) => {
  setSessionCookie(res, '', 0);
  res.json({ success: true, message: 'Signed out.' });
});

/** Page assets (styles + screens code). They hold no data; all data needs sign-in. */
app.use('/assets', express.static(['assets', 'Assets'].map((d) => path.join(PUBLIC, d)).find((d) => fs.existsSync(d)) || path.join(PUBLIC, 'assets'), {
  index: false, etag: true, lastModified: true,
  // "no-cache" = the browser keeps the file but asks the server every time if it changed (tiny 304 answer when not).
  // So after an update every device gets the new screens at once — never old code with a new page.
  setHeaders: (res) => res.set('Cache-Control', 'no-cache')
}));

/**
 * Nodzo INSTANT LINK: POST /hook/nodzo/<secret>  body = one call or a list of calls (JSON).
 * No passcode cookie (machines call it) — the long secret in the link is the key.
 * Make a new link in Setup → Nodzo Calls if it ever leaks (the old one stops working).
 * Max 60 messages per minute per sender.
 */
const HOOK_HITS = new Map();
app.post('/hook/nodzo/:token', express.json({ limit: '1mb' }), express.urlencoded({ extended: false, limit: '1mb' }), async (req, res) => {
  try {
    const ip = String(req.ip || '?'), now = Date.now(), h = HOOK_HITS.get(ip) || { n: 0, t: now };
    if (now - h.t > 60000) { h.n = 0; h.t = now; }
    h.n++; HOOK_HITS.set(ip, h);
    if (h.n > 60) return res.status(429).json({ success: false, error: 'Too many messages — slow down.' });
    if (!DB_READY) return res.status(503).json({ success: false, error: 'Starting up — send again in a minute.' });
    const st = (await query("select value from mgx.settings where key='nz_hook_token'")).rows[0];
    const want = Buffer.from(String((st && st.value) || '')), got = Buffer.from(String(req.params.token || ''));
    if (!want.length || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.status(403).json({ success: false, error: 'Wrong link.' });
    const body = req.body && Object.keys(req.body).length ? req.body : null;
    if (!body) return res.status(400).json({ success: false, error: 'No call data in the message.' });
    const r = await CALLS.syncCalls({ ip: ip.slice(0, 60), device: 'instant link' }, 'Nodzo (instant)', null, body);
    if (r.success && r.counters && r.counters.calls) bump();
    res.status(r.success ? 200 : 500).json({ success: !!r.success, message: r.message || r.error });
  } catch (e) {
    console.error('[hook]', e.message);
    res.status(500).json({ success: false, error: 'Could not save the call — please send again.' });
  }
});

/**
 * IMS LIVE LINK: POST /hook/ims/<secret>  body {rows:[[headings…],[row 2…],…]} from the
 * "Stock-to-App" script in the IMS Google Sheet (sent every minute when stock changed).
 * Same protection as the Nodzo link: long secret, 60 messages / minute, nothing is deleted.
 */
app.post('/hook/ims/:token', express.json({ limit: '5mb' }), async (req, res) => {
  try {
    const ip = String(req.ip || '?'), now = Date.now(), h = HOOK_HITS.get('ims|' + ip) || { n: 0, t: now };
    if (now - h.t > 60000) { h.n = 0; h.t = now; }
    h.n++; HOOK_HITS.set('ims|' + ip, h);
    if (h.n > 60) return res.status(429).json({ success: false, error: 'Too many messages — slow down.' });
    if (!DB_READY) return res.status(503).json({ success: false, error: 'Starting up — send again in a minute.' });
    const st = (await query("select value from mgx.settings where key='ims_hook_token'")).rows[0];
    const want = Buffer.from(String((st && st.value) || '')), got = Buffer.from(String(req.params.token || ''));
    if (!want.length || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.status(403).json({ success: false, error: 'Wrong link.' });
    const r = await IMS.pushIms({ ip: ip.slice(0, 60), device: 'IMS sheet (live)' }, req.body);
    if (r.success && r.changed) stockChanged();
    res.status(r.success ? 200 : (/not ready|not read/i.test(r.error || '') ? 409 : 400)).json({ success: !!r.success, changed: r.changed || 0, message: r.message || r.error });
  } catch (e) {
    console.error('[ims hook]', e.message);
    res.status(500).json({ success: false, error: 'Could not save the stock — please send again.' });
  }
});

/** The app page. */
app.get('/', async (req, res) => {
  const problem = configProblem();
  if (problem) return res.status(500).send('<h3 style="font-family:sans-serif;color:#c53030">' + problem + '</h3>');
  if (!(await readSession(req))) return res.redirect('/login');
  res.set('Cache-Control', 'no-store');
  res.sendFile(pageFile('index.html'));
});

/**
 * API: POST /api/<function>  body {args:[...]}
 *  • must be signed in
 *  • must carry the X-FMS header (blocks forged requests from other sites)
 *  • only functions listed in app.js API can be called
 */
app.post('/api/:fn', express.json({ limit: '1mb' }), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (req.get('X-FMS') !== '1') return res.status(403).json({ success: false, error: 'Request refused.' });
    const sess = await readSession(req);
    if (!sess) return res.status(401).json({ success: false, error: 'Please sign in again.', login: true });
    const fn = String(req.params.fn || '');
    if (!Object.prototype.hasOwnProperty.call(API, fn)) return res.status(404).json({ success: false, error: 'Unknown action.' });
    if (!DB_READY) return res.status(503).json({ success: false, error: 'Database is not ready yet' + (DB_ERROR ? ': ' + DB_ERROR : '') + '. Try again in a minute.' });
    const args = Array.isArray(req.body && req.body.args) ? req.body.args.slice(0, 10) : [];
    // the signed-in person travels with this call: every save / log is done as them
    const result = await L.REQ.run(sess, () => API[fn](ctxOf(req), ...args));
    sendJson(req, res, result && typeof result === 'object' ? result : { success: false, error: 'No answer from server.' });
  } catch (e) {
    console.error('[api]', req.params.fn, e && e.message);
    res.status(500).json({ success: false, error: 'Something went wrong on the server — nothing was saved. Please try again.' });
  }
});

/** Send JSON; big answers are gzip-compressed (5–10× smaller → faster on mobile data). */
function sendJson(req, res, obj) {
  const body = JSON.stringify(obj);
  res.set('Content-Type', 'application/json; charset=utf-8');
  if (body.length > 2048 && /\bgzip\b/.test(req.get('accept-encoding') || '')) {
    zlib.gzip(body, { level: 6 }, (err, buf) => {
      if (err) return res.send(body);
      res.set('Content-Encoding', 'gzip'); res.set('Vary', 'Accept-Encoding');
      res.send(buf);
    });
  } else res.send(body);
}

// Bad JSON etc. → friendly message (never an HTML error page)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const tooBig = err && err.type === 'entity.too.large';
  res.status(tooBig ? 413 : 400).json({ success: false, error: tooBig ? 'Too much data in one save.' : 'Invalid request.' });
});
app.use((req, res) => res.status(404).send('Not found'));

// ═══════════════════════════════════════════════════════════════════════
//  START
// ═══════════════════════════════════════════════════════════════════════
async function prepareDb(attempt) {
  try {
    await migrate();
    const sd = await seed();
    if (!sd.success) throw new Error(sd.error);
    DB_READY = true; DB_ERROR = '';
    console.log('[db] tables ready');
    syncStockNow();
  } catch (e) {
    DB_ERROR = String(e.message || e).slice(0, 200);
    console.error('[db] not ready (attempt ' + attempt + '):', DB_ERROR);
    setTimeout(() => prepareDb(attempt + 1), Math.min(60000, 5000 * attempt));   // keep trying, never crash
  }
}

/**
 * Nodzo calls: read the sheet every minute (only if a link is saved in Setup).
 * Lists are refreshed only when something new came in.
 */
async function syncCallsNow() {
  try {
    const c = await CALLS.syncCalls({ ip: 'server', device: 'auto' }, 'Auto');
    if (c.success && c.counters && (c.counters.calls || c.counters.fmsStarted)) { bump(); console.log('[nodzo] ' + c.message); }
    else if (!c.success && !/not set/.test(c.error || '')) console.log('[nodzo] ' + c.error);
  } catch (e) { console.error('[nodzo]', e.message); }
}
setInterval(() => { if (DB_READY) syncCallsNow(); }, 60000).unref();

/** IMS stock (every 2 minutes) + quotation templates (every 10 minutes): read the Google Sheets (only if links are saved in Setup). */
async function syncStockNow(withTemplates) {
  try {
    const r = await IMS.syncIms({ ip: 'server', device: 'auto' }, 'Auto');
    if (r.success && r.changed) { stockChanged(); console.log('[ims] ' + r.message); }   // screens refresh only when stock changed
    else if (!/not set/.test(r.error || '')) console.log('[ims] ' + r.error);
    if (withTemplates === false) return;
    const t = await IMS.syncTemplates({ ip: 'server', device: 'auto' }, 'Auto');
    if (t.success) { bump(); console.log('[templates] ' + t.message); }
    else if (!/not set/.test(t.error || '')) console.log('[templates] ' + t.error);
  } catch (e) { console.error('[ims]', e.message); }
}
// IMS stock every 2 minutes (near-live; the IMS sheet gets its numbers from the linked sheet by IMPORTRANGE).
// Templates change rarely → every 10 minutes (every 5th round).
let stockRound = 0;
setInterval(() => { if (DB_READY) syncStockNow(stockRound++ % 5 === 0); }, 2 * 60000).unref();

if (require.main === module) {
  const problem = configProblem();
  if (problem) console.error('[config] ' + problem);
  app.listen(PORT, () => console.log('[server] Megatronics app listening on port ' + PORT));
  if (process.env.DATABASE_URL) prepareDb(1);
}

module.exports = { app, prepareDb };
