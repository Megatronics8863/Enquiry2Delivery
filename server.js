'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MEGATRONICS — Enquiry to Delivery + FMS — web server (runs on Render)
 *
 *  • Shows the login page until the SHOP PASSCODE is entered once on a
 *    phone / computer (remembered for 30 days on that device).
 *  • Serves the app page and the /api/<function> calls.
 *  • /health is used by the keep-awake ping (Render free plan sleeps
 *    after 15 minutes without visitors). It also touches the database so
 *    Supabase stays active.
 *  • Any error is caught and returned as a message — the server never
 *    crashes because of one bad request.
 *
 *  Settings come from Render → Environment:
 *    DATABASE_URL    Supabase connection string (Session pooler)
 *    APP_PASSCODE    shop passcode staff type once per device
 *    SESSION_SECRET  long random text (Render can generate it)
 *    APP_URL         optional: https://your-app.onrender.com (used in WhatsApp messages)
 * ═══════════════════════════════════════════════════════════════════════
 */
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const zlib = require('zlib');
const { migrate, query } = require('./db');
const { API, seed, bump } = require('./app');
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
function makeSession() {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  return exp + '.' + sign(exp + '.' + passTag());
}
function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { return ''; } }
  }
  return '';
}
function isLoggedIn(req) {
  if (configProblem()) return false;
  const v = readCookie(req, COOKIE), p = v.split('.');
  if (p.length !== 2 || !/^\d+$/.test(p[0]) || Number(p[0]) < Date.now()) return false;
  const want = Buffer.from(sign(p[0] + '.' + passTag()), 'hex'), got = Buffer.from(p[1], 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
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

app.get('/login', (req, res) => {
  if (isLoggedIn(req)) return res.redirect('/');
  res.sendFile(pageFile('login.html'));
});

app.post('/login', express.json({ limit: '2kb' }), (req, res) => {
  try {
    const problem = configProblem();
    if (problem) return res.status(500).json({ success: false, error: problem });
    const ip = String(req.ip || '?');
    if (loginBlocked(ip)) return res.status(429).json({ success: false, error: 'Too many wrong tries. Wait 15 minutes and try again.' });
    const given = String((req.body && req.body.passcode) || '');
    const a = crypto.createHash('sha256').update(given).digest(), b = crypto.createHash('sha256').update(PASSCODE).digest();
    if (!given || !crypto.timingSafeEqual(a, b)) {
      loginWrong(ip);
      query('insert into mgx.action_log(action, details, user_name, ip, device) values ($1,$2,$3,$4,$5)',
        ['LOGIN_FAILED', 'Wrong shop passcode', '', ip.slice(0, 60), String(req.get('user-agent') || '').slice(0, 160)]).catch(() => {});
      return res.status(401).json({ success: false, error: 'Wrong passcode.' });
    }
    TRIES.delete(ip);
    setSessionCookie(res, makeSession(), SESSION_DAYS * 86400);
    query('insert into mgx.action_log(action, details, user_name, ip, device) values ($1,$2,$3,$4,$5)',
      ['LOGIN', 'Device signed in with shop passcode', '', ip.slice(0, 60), String(req.get('user-agent') || '').slice(0, 160)]).catch(() => {});
    res.json({ success: true, message: 'Welcome!' });
  } catch (e) {
    res.status(500).json({ success: false, error: 'Could not sign in — try again.' });
  }
});

app.post('/logout', (req, res) => {
  setSessionCookie(res, '', 0);
  res.json({ success: true, message: 'Signed out.' });
});

/** Page assets (styles + screens code). They hold no data; all data needs sign-in. */
app.use('/assets', express.static(['assets', 'Assets'].map((d) => path.join(PUBLIC, d)).find((d) => fs.existsSync(d)) || path.join(PUBLIC, 'assets'), { index: false, maxAge: '10m' }));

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

/** The app page. */
app.get('/', (req, res) => {
  const problem = configProblem();
  if (problem) return res.status(500).send('<h3 style="font-family:sans-serif;color:#c53030">' + problem + '</h3>');
  if (!isLoggedIn(req)) return res.redirect('/login');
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
    if (!isLoggedIn(req)) return res.status(401).json({ success: false, error: 'Please sign in again.', login: true });
    if (req.get('X-FMS') !== '1') return res.status(403).json({ success: false, error: 'Request refused.' });
    const fn = String(req.params.fn || '');
    if (!Object.prototype.hasOwnProperty.call(API, fn)) return res.status(404).json({ success: false, error: 'Unknown action.' });
    if (!DB_READY) return res.status(503).json({ success: false, error: 'Database is not ready yet' + (DB_ERROR ? ': ' + DB_ERROR : '') + '. Try again in a minute.' });
    const args = Array.isArray(req.body && req.body.args) ? req.body.args.slice(0, 10) : [];
    const result = await API[fn](ctxOf(req), ...args);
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

/** IMS stock + quotation templates: read the Google Sheets now and every 10 minutes (only if links are saved in Setup). */
async function syncStockNow() {
  try {
    const r = await IMS.syncIms({ ip: 'server', device: 'auto' }, 'Auto');
    if (r.success) { bump(); console.log('[ims] ' + r.message); }
    else if (!/not set/.test(r.error || '')) console.log('[ims] ' + r.error);
    const t = await IMS.syncTemplates({ ip: 'server', device: 'auto' }, 'Auto');
    if (t.success) { bump(); console.log('[templates] ' + t.message); }
    else if (!/not set/.test(t.error || '')) console.log('[templates] ' + t.error);
  } catch (e) { console.error('[ims]', e.message); }
}
setInterval(() => { if (DB_READY) syncStockNow(); }, 10 * 60000).unref();

if (require.main === module) {
  const problem = configProblem();
  if (problem) console.error('[config] ' + problem);
  app.listen(PORT, () => console.log('[server] Megatronics app listening on port ' + PORT));
  if (process.env.DATABASE_URL) prepareDb(1);
}

module.exports = { app, prepareDb };
