'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Shared helpers: time (IST), input cleaning, settings, staff, holidays,
 *  Admin PIN, working-time calendar, action log.
 * ═══════════════════════════════════════════════════════════════════════
 */
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
/**
 * WHO IS SIGNED IN for the request being handled (set by server.js for every /api call):
 *   { user: 'Santosh' }  → staff signed in with their own username + password
 *   { user: '', admin: true } → "admin" sign-in with the shop passcode (Setup only)
 * Outside a request (background Nodzo / IMS reading) there is no store → the given name is used.
 */
const REQ = new AsyncLocalStorage();
function sessionUser() { const s = REQ.getStore(); return s ? (s.user || (s.admin ? 'Admin' : '')) : null; }
/** The name written in logs / history: always the signed-in person when there is one. */
function actor(user) { const s = sessionUser(); return s !== null && s !== '' ? s : txt(user, 60); }
const { query } = require('./db');

const IST = 330 * 60000;                       // India = UTC + 5:30
const pad2 = (n) => String(n).padStart(2, '0');
const nowMs = () => Date.now();
const toMs = (v) => (v instanceof Date ? v.getTime() : v == null ? null : Number(v));

/** epoch ms → "dd-MM-yyyy HH:mm" (IST) */
function fmtTs(ms) {
  if (ms == null || isNaN(ms)) return '';
  const d = new Date(ms + IST);
  return pad2(d.getUTCDate()) + '-' + pad2(d.getUTCMonth() + 1) + '-' + d.getUTCFullYear() + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
}
/** epoch ms → "dd-MM-yyyy" (IST) */
const fmtDate = (ms) => fmtTs(ms).slice(0, 10);
/** today in IST as "yyyy-mm-dd" */
function todayYmd() { const d = fmtDate(nowMs()); return d.split('-').reverse().join('-'); }
/** "yyyy-mm-dd" ⇄ "dd-MM-yyyy" */
function ymdToDmy(s) { const p = String(s || '').split('-'); return p.length === 3 && p[0].length === 4 ? p[2] + '-' + p[1] + '-' + p[0] : String(s || ''); }

/** Accepts "dd-MM-yyyy[ HH:mm]", "yyyy-mm-dd", "d/m/yyyy" or a Date → epoch ms (IST). null if not a real date. */
function parseTs(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.getTime();
  const s = String(v == null ? '' : v).trim();
  let m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return checkDate(+m[3], +m[2], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return checkDate(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), 0);
  return null;
}
function checkDate(y, mo, d, h, mi, se) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59 || y < 2000 || y > 2100) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, se);
  if (new Date(ms).getUTCDate() !== d) return null;     // e.g. 31-02
  return ms - IST;
}
/** Any accepted date → "yyyy-mm-dd" (for date columns) or null */
function toYmd(v) { const ms = parseTs(v); return ms === null ? null : fmtDate(ms).split('-').reverse().join('-'); }

/** Clean text: string, no control characters, trimmed, max length. Objects are refused (become ''). */
function txt(v, max) {
  if (v !== null && typeof v === 'object') v = '';
  let s = String(v == null ? '' : v).replace(/\r/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (max && s.length > max) s = s.substring(0, max);
  return s;
}
function num(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'object' || typeof v === 'boolean') return null;
  const n = parseFloat(String(v).replace(/[,₹\s]/g, ''));
  return isFinite(n) ? n : null;
}
function phone10(v) {
  let d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) d = d.substring(2);
  if (d.length === 11 && d.charAt(0) === '0') d = d.substring(1);
  return /^\d{10}$/.test(d) ? d : '';
}
const fail = (msg) => ({ success: false, error: msg });
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ── Action log (who did what, when, from which IP / device) ─────────────
async function log(db, ctx, action, details, user) {
  await db.query('insert into mgx.action_log(action, details, user_name, ip, device) values ($1,$2,$3,$4,$5)',
    [action, String(details || '').substring(0, 2000), actor(user) || 'System', (ctx && ctx.ip) || '', (ctx && ctx.device) || '']);
}
/** Log outside the transaction (kept even if the save is refused). */
async function logNow(ctx, action, details, user) {
  try { await log({ query }, ctx, action, details, user); } catch (e) { console.error('[log]', e.message); }
}
/** Old → new value history (append-only). */
async function hist(db, refNo, field, oldV, newV, user) {
  const o = oldV == null ? '' : String(oldV), n = newV == null ? '' : String(newV);
  if (o === n) return;
  await db.query('insert into mgx.history(ref_no, field, old_value, new_value, changed_by) values ($1,$2,$3,$4,$5)',
    [refNo, field, o.slice(0, 2000), n.slice(0, 2000), actor(user)]);
}

// ── Settings ─────────────────────────────────────────────────────────────
const DEFAULT_SETTINGS = {
  company_name: 'MEGATRONICS',
  company_address: 'OPP. AAKAY INDUSTRIES STATION ROAD HUBLI-580020.',
  company_gstin: '29AATFM3622K1ZQ', company_mobile: '7483918893',
  bank_details: 'Bank Name: Canara Bank\nAccount No: 120000184224\nIFSC Code: CNRB0000514\nBranch: Station Road, Hubli',
  quote_terms: 'Quotation estimated value for goods is valid for 15 days only.\nAbove prices mentioned are inclusive of all taxes.\nFor any service issue, bill and warranty card must be produced.\nNo warranty for products with burnt / damaged parts.\nService for repair and replacement by authorised service centre in warranty period only.\nAll disputes are subject to Hubli Jurisdiction.',
  pm_whatsapp: '9187204684', owner_whatsapp: '',
  platforms: 'Walk-in,Phone,WhatsApp,Reference,Old Customer',
  priorities: 'High,Medium,Low',
  payment_modes: 'Cash,UPI,NEFT/RTGS,Cheque,Card',
  fms_from: '15-12-2026',      // FMS only for enquiries / orders recorded on or after this date (DD-MM-YYYY)
  work_start: '10:00', work_end: '19:00', lunch_start: '13:30', lunch_end: '14:30', weekly_off: 'Sun',
  next_ENQ: '1', next_REG: '1', next_PKG: '1', next_QT: '1', next_PO: '7',   // first PO = PO0007
  ims_url: '', ims_name_col: 'B', ims_stock_col: 'D', ims_sku_col: 'A', ims_last_sync: '', ims_last_result: '',
  nz_url: '', nz_date_col: 'A', nz_agent_col: 'C', nz_phone_col: 'E', nz_name_col: 'F', nz_dir_col: 'G', nz_dur_col: 'H',
  nz_status_col: 'I', nz_type_col: 'J', nz_ai_col: 'K', nz_lead_col: 'L', nz_sent_col: 'M', nz_sum_col: 'N', nz_id_col: 'O',
  nz_agent_map: 'OFFICE=Office Subiya', nz_default_staff: 'Office Subiya', nz_platform: 'Phone', nz_ignore: '', nz_since: '', nz_last_result: '', nz_new_days: '30',
  imp_url: '', imp_enq_url: '', imp_quotes_url: '', imp_reg_url: '', imp_pkg_url: '', imp_sales_url: '', imp_last_result: '',
  nz_hook_token: '',
  ims_hook_token: '',
  tpl_url: '', tpl_name_col: 'A', tpl_product_col: 'C', tpl_qty_col: 'D', tpl_rate_col: 'E', tpl_note_col: 'F', tpl_last_result: '',
  ask_wa_next: 'Yes',
  admin_pin_hash: ''
};
async function settings(db) {
  const out = Object.assign({}, DEFAULT_SETTINGS);
  (await db.query('select key, value from mgx.settings')).rows.forEach((r) => { out[r.key] = r.value; });
  return out;
}
async function setSetting(db, key, value, user) {
  await db.query(`insert into mgx.settings(key, value, updated_at, updated_by) values ($1,$2,now(),$3)
                  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
    [key, String(value), actor(user)]);
}
const listOf = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

async function staffList(db) {
  // username + "has a password" only — the password hash never leaves the server
  return (await db.query("select name, phone, active, coalesce(username,'') username, coalesce(pass_hash,'') <> '' has_pass from mgx.staff order by sort_order, name")).rows
    .map((r) => ({ name: r.name, phone: phone10(r.phone), active: !!r.active, username: r.username, hasPassword: !!r.has_pass }));
}
async function holidays(db) {
  const set = {};
  (await db.query("select to_char(day,'YYYY-MM-DD') as k, description from mgx.holidays where active")).rows
    .forEach((r) => { set[r.k] = r.description || 'Holiday'; });
  return set;
}
/** The name in "I am" must be an active staff member. */
/** "FMS from" date → epoch ms of 00:00 IST that day (0 = no limit). */
function fmsFromMs(st) {
  const v = String((st && st.fms_from) || '').trim();
  if (!v) return 0;
  const ms = parseTs(v + ' 00:00');
  return ms && !isNaN(ms) ? ms : 0;
}

function checkUser(staff, user) {
  // Signed in → the action is ALWAYS done as the signed-in person (the name sent by the screen is ignored)
  const s = REQ.getStore();
  if (s) {
    if (!s.user) return fail('You are signed in as Admin (Setup only). Sign out and sign in with your own username to do this.');
    user = s.user;
  }
  const u = txt(user, 60);
  if (!u) return fail('Please sign in with your username first.');
  if (!staff.some((s) => s.active && s.name === u)) return fail('"' + u + '" is not in the active staff list. Refresh and select your name again.');
  return { success: true, user: u };
}

// ── Admin PIN (scrypt hash + 5 wrong tries → 10 minutes blocked) ────────
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + crypto.scryptSync(String(pin), salt, 32).toString('hex');
}
function pinMatches(pin, stored) {
  const p = String(stored || '').split('$');
  if (p.length !== 3 || p[0] !== 'scrypt') return false;
  const got = crypto.scryptSync(String(pin), p[1], 32), want = Buffer.from(p[2], 'hex');
  return want.length === got.length && crypto.timingSafeEqual(got, want);
}
const PIN_TRIES = new Map();
async function checkPin(db, pin, ctx) {
  const k = (ctx && ctx.ip) || '?', t = PIN_TRIES.get(k);
  if (t && t.until > nowMs()) return fail('Too many wrong PINs. Try again after ' + Math.ceil((t.until - nowMs()) / 60000) + ' minutes.');
  const st = await settings(db);
  if (!st.admin_pin_hash) return fail('Create the Admin PIN first (Setup → Admin PIN).');
  if (!/^\d{4,8}$/.test(String(pin || '')) || !pinMatches(pin, st.admin_pin_hash)) {
    const x = PIN_TRIES.get(k) || { n: 0, until: 0 };
    x.n++; if (x.n >= 5) { x.until = nowMs() + 10 * 60000; x.n = 0; }
    PIN_TRIES.set(k, x);
    await logNow(ctx, 'WRONG_PIN', 'Wrong Admin PIN entered', '');
    return fail('Wrong Admin PIN.');
  }
  PIN_TRIES.delete(k);
  return { success: true };
}

// ── Working-time calendar (skips weekly off, holidays, non-working hours, lunch) ──
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function hm(s, dflt) { const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/); return m ? (+m[1]) * 60 + (+m[2]) : dflt; }
function makeCalendar(st, hol) {
  const cal = { ws: hm(st.work_start, 600), we: hm(st.work_end, 1140), ls: hm(st.lunch_start, 810), le: hm(st.lunch_end, 870),
                off: String(st.weekly_off || 'Sun').split(/[,\s]+/).filter(Boolean), hol: hol || {} };
  if (cal.we <= cal.ws) { cal.ws = 600; cal.we = 1140; }
  if (!(cal.ls >= cal.ws && cal.le <= cal.we && cal.le > cal.ls)) { cal.ls = cal.le = cal.ws; }
  if (cal.off.length >= 7) cal.off = ['Sun'];
  return cal;
}
function istParts(ms) { const d = new Date(ms + IST); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; }
function istMs(y, mo, d, min) { return Date.UTC(y, mo, d, 0, min) - IST; }
function isWorkDay(cal, p) {
  if (cal.off.indexOf(DAY_NAMES[p.dow]) >= 0) return false;
  return !cal.hol[p.y + '-' + pad2(p.mo + 1) + '-' + pad2(p.d)];
}
function nextWorkMoment(cal, ms) {
  for (let g = 0; g < 400; g++) {
    const p = istParts(ms);
    if (isWorkDay(cal, p)) {
      if (p.min < cal.ws) return istMs(p.y, p.mo, p.d, cal.ws);
      if (p.min >= cal.ls && p.min < cal.le) return istMs(p.y, p.mo, p.d, cal.le);
      if (p.min < cal.we) return ms;
    }
    ms = istMs(p.y, p.mo, p.d + 1, 0);
  }
  return ms;
}
/** Planned deadline = start + X working hours / working days. */
function addWork(cal, startMs, amount, unit) {
  amount = Math.max(0, Number(amount) || 0);
  let ms = nextWorkMoment(cal, startMs);
  if (unit === 'Days') {
    const p0 = istParts(ms), keep = p0.min;
    let y = p0.y, mo = p0.mo, d = p0.d, left = Math.round(amount);
    for (let g = 0; left > 0 && g < 1000; g++) {
      d++; const t = istParts(istMs(y, mo, d, 0)); y = t.y; mo = t.mo; d = t.d;
      if (isWorkDay(cal, t)) left--;
    }
    return nextWorkMoment(cal, istMs(y, mo, d, keep));
  }
  let mins = Math.round(amount * 60);
  for (let g = 0; mins > 0 && g < 5000; g++) {
    const p = istParts(ms);
    let segEnd = (p.min < cal.ls) ? cal.ls : cal.we;
    if (cal.ls === cal.le) segEnd = cal.we;
    const avail = segEnd - p.min;
    if (avail <= 0) { ms = nextWorkMoment(cal, ms + 60000); continue; }
    if (mins <= avail) return ms + mins * 60000;
    mins -= avail;
    ms = nextWorkMoment(cal, istMs(p.y, p.mo, p.d, segEnd));
  }
  return ms;
}
/** Working hours between two moments (+ = late, – = early). */
function workHoursBetween(cal, fromMs, toMs2) {
  const sign = toMs2 >= fromMs ? 1 : -1, a = Math.min(fromMs, toMs2), b = Math.max(fromMs, toMs2);
  let mins = 0, ms = nextWorkMoment(cal, a);
  for (let g = 0; ms < b && g < 2000; g++) {
    const p = istParts(ms);
    const segEnd = (cal.ls !== cal.le && p.min < cal.ls) ? cal.ls : cal.we;
    const segEndMs = istMs(p.y, p.mo, p.d, segEnd);
    mins += (Math.min(segEndMs, b) - ms) / 60000;
    if (segEndMs >= b) break;
    ms = nextWorkMoment(cal, segEndMs);
  }
  return sign * Math.round(mins / 60 * 100) / 100;
}

module.exports = {
  IST, pad2, nowMs, toMs, fmtTs, fmtDate, todayYmd, ymdToDmy, parseTs, toYmd, txt, num, phone10, fail, money,
  REQ, sessionUser, actor, fmsFromMs,
  log, logNow, hist, DEFAULT_SETTINGS, settings, setSetting, listOf, staffList, holidays, checkUser,
  hashPin, pinMatches, checkPin, makeCalendar, addWork, workHoursBetween
};
