'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MEGATRONICS — FMS APP  v2.0   (business logic: fms.js)
 *  Same rules as the Apps Script version, now on Supabase + Render.
 *
 *  Three FMS (Flow Management System) flows:
 *    ENQ  Enquiry FMS            → "Enquiry List" tab
 *    REG  Regular to Delivery    → "Regular Orders" tab
 *    PKG  Package to Delivery    → "Package Orders" tab
 *    (payments of REG + PKG are shown in the "Accounts" tab)
 *
 *  For every step Setup stores WHO / WHAT / WHEN / HOW. Every data field
 *  is linked to ONE step (0 = START form). The person of a step must fill
 *  that step's required fields before the step can be marked Done.
 *
 *  Every step of every record gets: Planned (deadline that skips weekly
 *  off / holidays / non-working hours / lunch), Actual (auto time-stamp),
 *  Status, Time Delay (working hours), Done By.
 *
 *  Data safety:
 *    • Every save is one transaction — all or nothing.
 *    • Nothing is ever deleted (also blocked by the database itself).
 *    • Every value is also written to data_history, every action to action_log
 *      (with name, IP and device).
 *    • Every input is validated here on the server before saving.
 *    • Every function returns {success:true/false, …} and never throws.
 * ═══════════════════════════════════════════════════════════════════════
 */
const crypto = require('crypto');
const { withTx, query, friendly } = require('./db');

const MAX_STEPS = 20;
const FMS_LIST = {
  ENQ: { key: 'ENQ', name: 'Enquiry FMS',         tab: 'Enquiry List',   prefix: 'ENQ',  pad: 4 },
  REG: { key: 'REG', name: 'Regular to Delivery', tab: 'Regular Orders', prefix: 'REG-', pad: 4 },
  PKG: { key: 'PKG', name: 'Package to Delivery', tab: 'Package Orders', prefix: 'PKG-', pad: 4 }
};
const FIELD_TYPES = ['text', 'textarea', 'number', 'phone', 'date', 'select', 'yesno', 'items', 'payment'];
const DEFAULT_SETTINGS = {
  company_name: 'Megatronics', work_start: '10:00', work_end: '19:00',
  lunch_start: '13:30', lunch_end: '14:30', weekly_off: 'Sun',
  next_ENQ: '1', next_REG: '1', next_PKG: '1', admin_pin_hash: ''
};

// ═══════════════════════════════════════════════════════════════════════
//  SMALL HELPERS
// ═══════════════════════════════════════════════════════════════════════
const IST = 330 * 60000;                       // India is UTC + 5:30
const pad2 = (n) => String(n).padStart(2, '0');
const nowMs = () => Date.now();
const toMs = (v) => (v instanceof Date ? v.getTime() : v == null ? null : Number(v));

/** epoch ms → "dd-MM-yyyy HH:mm" (IST) */
function fmtTs(ms) {
  if (ms == null || isNaN(ms)) return '';
  const d = new Date(ms + IST);
  return pad2(d.getUTCDate()) + '-' + pad2(d.getUTCMonth() + 1) + '-' + d.getUTCFullYear() + ' ' +
         pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
}
/** epoch ms → "dd-MM-yyyy" (IST) */
function fmtDate(ms) { return fmtTs(ms).slice(0, 10); }
/** "yyyy-mm-dd" (database date) → "dd-MM-yyyy" */
function ymdToDmy(s) { const p = String(s || '').split('-'); return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : String(s || ''); }

/** "dd-MM-yyyy[ HH:mm[:ss]]" (IST), "yyyy-mm-dd" or a Date → epoch ms. null if not a date. */
function parseTs(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.getTime();
  const s = String(v == null ? '' : v).trim();
  let m = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return checkDate(+m[3], +m[2], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return checkDate(+m[1], +m[2], +m[3], 0, 0, 0);
  return null;
}
function checkDate(y, mo, d, h, mi, se) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59 || y < 2000 || y > 2100) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, se);
  const t = new Date(ms);
  if (t.getUTCDate() !== d) return null;                // e.g. 31-02-2026
  return ms - IST;
}

/** Clean text: to string, remove control characters, trim, limit length. */
function txt(v, max) {
  if (v !== null && typeof v === 'object') v = '';      // never store "[object Object]"
  let s = String(v == null ? '' : v).replace(/\r/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (max && s.length > max) s = s.substring(0, max);
  return s;
}
function num(v) { if (v === null || v === undefined || v === '' || typeof v === 'object') return null; const n = parseFloat(String(v).replace(/,/g, '')); return isFinite(n) ? n : null; }
function phone10(v) {
  let d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) d = d.substring(2);
  if (d.length === 11 && d.charAt(0) === '0') d = d.substring(1);
  return /^\d{10}$/.test(d) ? d : '';
}
function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').substring(0, 40); }
function fail(msg) { return { success: false, error: msg }; }

/** Write one line to the action history (inside the same transaction). */
async function log(db, ctx, action, details, user) {
  await db.query('insert into fms.action_log(action, details, user_name, ip, device) values ($1,$2,$3,$4,$5)',
    [action, String(details || '').substring(0, 2000), txt(user, 60) || 'System', (ctx && ctx.ip) || '', (ctx && ctx.device) || '']);
}
/** Log outside a transaction (for things that must be kept even when the save is refused). */
async function logNow(ctx, action, details, user) {
  try { await log({ query: query }, ctx, action, details, user); } catch (e) { console.error('[log]', e.message); }
}

// Short in-memory cache for the list pages; cleared on every save.
let CACHE = {};
function bump() { CACHE = {}; }

// ═══════════════════════════════════════════════════════════════════════
//  SETTINGS, STAFF, HOLIDAYS
// ═══════════════════════════════════════════════════════════════════════
async function settings(db) {
  const out = Object.assign({}, DEFAULT_SETTINGS);
  (await db.query('select key, value from fms.settings')).rows.forEach((r) => { out[r.key] = r.value; });
  return out;
}
async function setSetting(db, key, value, user) {
  await db.query(`insert into fms.settings(key, value, updated_at, updated_by) values ($1,$2,now(),$3)
                  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
    [key, String(value), txt(user, 60)]);
}
async function staffList(db) {
  return (await db.query('select name, phone, active from fms.staff order by sort_order, name')).rows
    .map((r) => ({ name: r.name, phone: phone10(r.phone), active: !!r.active }));
}
async function holidays(db) {
  const set = {};
  (await db.query("select to_char(day,'YYYY-MM-DD') as k, description from fms.holidays where active")).rows
    .forEach((r) => { set[r.k] = r.description || 'Holiday'; });
  return set;
}

// ── Admin PIN (protects Setup) ─────────────────────────────────────────
// Stored as scrypt hash with a random salt. 5 wrong tries → 10 minutes blocked.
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
function pinBlocked(ip) {
  const t = PIN_TRIES.get(ip || '?');
  if (t && t.until > nowMs()) return 'Too many wrong PINs. Try again after ' + Math.ceil((t.until - nowMs()) / 60000) + ' minutes.';
  return '';
}
function pinWrong(ip) {
  const k = ip || '?', t = PIN_TRIES.get(k) || { n: 0, until: 0 };
  t.n++; if (t.n >= 5) { t.until = nowMs() + 10 * 60000; t.n = 0; }
  PIN_TRIES.set(k, t);
}
async function checkPin(db, pin, ctx) {
  const blocked = pinBlocked(ctx.ip); if (blocked) return fail(blocked);
  const st = await settings(db);
  if (!st.admin_pin_hash) return fail('Create the Admin PIN first (Setup → Admin PIN).');
  if (!/^\d{4,8}$/.test(String(pin || '')) || !pinMatches(pin, st.admin_pin_hash)) {
    pinWrong(ctx.ip);
    await logNow(ctx, 'WRONG_PIN', 'Wrong Admin PIN entered', '');
    return fail('Wrong Admin PIN.');
  }
  PIN_TRIES.delete(ctx.ip || '?');
  return { success: true };
}

/** First time: create the PIN. Later: change it (needs the old PIN). */
function setAdminPin(ctx, oldPin, newPin, user) {
  return withTx(async (db) => {
    if (!/^\d{4,8}$/.test(String(newPin || ''))) return fail('PIN must be 4 to 8 digits.');
    const st = await settings(db);
    if (st.admin_pin_hash) { const c = await checkPin(db, oldPin, ctx); if (!c.success) return c; }
    await setSetting(db, 'admin_pin_hash', hashPin(newPin), user);
    await log(db, ctx, 'ADMIN_PIN_SET', st.admin_pin_hash ? 'PIN changed' : 'PIN created', user);
    bump();
    return { success: true, message: 'Admin PIN saved.' };
  }, true);
}

// ═══════════════════════════════════════════════════════════════════════
//  WORKING-TIME DEADLINES  (skips weekly off, holidays, outside hours, lunch)
// ═══════════════════════════════════════════════════════════════════════
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function hm(s, dflt) { const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/); return m ? (+m[1]) * 60 + (+m[2]) : dflt; }

function makeCalendar(st, hol) {
  const cal = {
    ws: hm(st.work_start, 600), we: hm(st.work_end, 1140),
    ls: hm(st.lunch_start, 810), le: hm(st.lunch_end, 870),
    off: String(st.weekly_off || 'Sun').split(/[,\s]+/).filter(Boolean),
    hol: hol || {}
  };
  if (cal.we <= cal.ws) { cal.ws = 600; cal.we = 1140; }
  if (!(cal.ls >= cal.ws && cal.le <= cal.we && cal.le > cal.ls)) { cal.ls = cal.le = cal.ws; }   // no valid lunch → none
  if (cal.off.length >= 7) cal.off = ['Sun'];                                                     // never "no working day"
  return cal;
}
function istParts(ms) { const d = new Date(ms + IST); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; }
function istMs(y, mo, d, min) { return Date.UTC(y, mo, d, 0, min) - IST; }
function isWorkDay(cal, p) {
  if (cal.off.indexOf(DAY_NAMES[p.dow]) >= 0) return false;
  return !cal.hol[p.y + '-' + pad2(p.mo + 1) + '-' + pad2(p.d)];
}
/** Next working moment at or after ms. */
function nextWorkMoment(cal, ms) {
  for (let guard = 0; guard < 400; guard++) {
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
      d++; const t = istParts(istMs(y, mo, d, 0));
      y = t.y; mo = t.mo; d = t.d;
      if (isWorkDay(cal, t)) left--;
    }
    return nextWorkMoment(cal, istMs(y, mo, d, keep));
  }
  let mins = Math.round(amount * 60);
  for (let guard = 0; mins > 0 && guard < 5000; guard++) {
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
  for (let guard = 0; ms < b && guard < 2000; guard++) {
    const p = istParts(ms);
    const segEnd = (cal.ls !== cal.le && p.min < cal.ls) ? cal.ls : cal.we;
    const segEndMs = istMs(p.y, p.mo, p.d, segEnd);
    mins += (Math.min(segEndMs, b) - ms) / 60000;
    if (segEndMs >= b) break;
    ms = nextWorkMoment(cal, segEndMs);
  }
  return sign * Math.round(mins / 60 * 100) / 100;
}

// ═══════════════════════════════════════════════════════════════════════
//  FMS CONFIG  (steps + fields)
// ═══════════════════════════════════════════════════════════════════════
/** Fields the app itself needs (can be moved, not removed). */
const SYSTEM_FIELDS = {
  ENQ: [
    { key: 'customer_name', label: 'Customer Name', type: 'text', required: true, step: 0 },
    { key: 'phone', label: 'Phone Number', type: 'phone', required: true, step: 0 },
    { key: 'place', label: 'Place', type: 'text', required: true, step: 0 },
    { key: 'items', label: 'Products (name, qty, amount)', type: 'items', required: false, step: 0 },
    { key: 'order_type', label: 'Result: Regular / Package / Lost', type: 'select', options: 'Regular,Package,Lost', required: true, step: 'last' },
    { key: 'lost_reason', label: 'Lost Reason', type: 'text', required: false, step: 'last' }
  ],
  REG: [
    { key: 'customer_name', label: 'Customer Name', type: 'text', required: true, step: 0 },
    { key: 'phone', label: 'Phone Number', type: 'phone', required: true, step: 0 },
    { key: 'place', label: 'Place', type: 'text', required: false, step: 0 },
    { key: 'items', label: 'Products (name, qty, amount)', type: 'items', required: false, step: 0 }
  ]
};
SYSTEM_FIELDS.PKG = SYSTEM_FIELDS.REG;

/** Suggested field headings shown as tick-boxes in Setup: [label, type, options, must-fill]. */
const MODES = 'Cash,UPI,NEFT/RTGS,Cheque,Card';
const FIELD_CATALOG = {
  ENQ: [
    ['Sales Platform', 'select', 'Walk-in,Phone,WhatsApp,Reference,Old Customer', true],
    ['Staff Attended', 'text', '', true], ['Added By', 'text', '', true],
    ['Lead Priority', 'select', 'High,Medium,Low', false], ['Additional Notes', 'textarea', '', false],
    ['Assigned Salesperson', 'text', '', true], ['Enquiry sent to PM', 'yesno', '', true],
    ['Requirement / Remarks', 'textarea', '', true], ['Budget (Rs)', 'number', '', false],
    ['Purpose of Visit', 'select', 'Buy / hire equipment,Just exploring / browsing,Service / repair', false],
    ['Venue Type', 'select', 'Indoor,Outdoor,Both', false], ['Audience Size', 'select', 'Under 100,100-500,500-2000,Above 2000', false],
    ['Install Support Needed', 'yesno', '', false], ['Launch Timeline', 'select', 'Immediately,Within 1 week,Within 1 month,Later', false],
    ['Quotation No.', 'text', '', true], ['Quotation Amount (Rs)', 'number', '', true], ['Quotation Note', 'textarea', '', false],
    ['Customer Response', 'select', 'Interested,Negotiating,Needs demo,No answer,Not interested', true],
    ['Follow-up Remarks', 'textarea', '', false], ['Customer Response (2nd)', 'select', 'Interested,Negotiating,Needs demo,No answer,Not interested', true],
    ['Follow-up Remarks (2nd)', 'textarea', '', false], ['Demo Date', 'date', '', false], ['Expected Order Date', 'date', '', false]
  ],
  REG: [
    ['Order Total (Rs)', 'number', '', true], ['Advance Amount (Rs)', 'payment', '', true], ['Payment Mode', 'select', MODES, true],
    ['Transaction / Ref No.', 'text', '', false], ['Items In Store', 'textarea', '', true], ['Items To Order', 'textarea', '', false],
    ['Vendor Name', 'text', '', true], ['PO No.', 'text', '', false], ['Stock ETA', 'date', '', true],
    ['All Stock Received', 'yesno', '', true], ['Stock At Store', 'text', '', false], ['Tested OK', 'yesno', '', true], ['Packed', 'yesno', '', true],
    ['Invoice No.', 'text', '', true], ['Invoice Amount (Rs)', 'number', '', true], ['Balance Collected (Rs)', 'payment', '', false],
    ['Balance Payment Mode', 'select', MODES, false], ['Transport / Courier', 'text', '', true], ['LR No.', 'text', '', true],
    ['Customer Delivery Date', 'date', '', true], ['Delivered in Good Condition', 'yesno', '', true],
    ['Customer Rating', 'select', '1,2,3,4,5', false], ['Feedback', 'textarea', '', false]
  ]
};
FIELD_CATALOG.PKG = FIELD_CATALOG.REG.concat([['Installation Date', 'date', '', true], ['Installation Done', 'yesno', '', true], ['Demo Given', 'yesno', '', true]]);

/** Fields that must always be on the START form (enquiry entry / copied into orders). */
function isFixedStart(fms, key) {
  if (fms === 'ENQ') return ['customer_name', 'phone', 'place'].indexOf(key) >= 0;
  return (SYSTEM_FIELDS[fms] || []).some((s) => s.key === key);
}

async function fmsConfig(db) {
  const cfg = { ENQ: { steps: [], fields: [] }, REG: { steps: [], fields: [] }, PKG: { steps: [], fields: [] } };
  (await db.query('select fms, step_no, what, who, when_val, unit, how from fms.steps where active order by fms, step_no')).rows.forEach((r) => {
    if (!cfg[r.fms]) return;
    cfg[r.fms].steps.push({ no: r.step_no, what: r.what, who: r.who, when: Number(r.when_val) || 0, unit: r.unit === 'Days' ? 'Days' : 'Hours', how: r.how });
  });
  (await db.query('select fms, key, label, type, options, required, step_no, ord from fms.fields where active')).rows.forEach((r) => {
    if (!cfg[r.fms]) return;
    cfg[r.fms].fields.push({ key: r.key, label: r.label, type: FIELD_TYPES.indexOf(r.type) >= 0 ? r.type : 'text',
                             options: r.options || '', required: !!r.required, step: r.step_no || 0, order: r.ord || 0 });
  });
  Object.keys(cfg).forEach((k) => {
    // steps must be 1..n without gaps (defensive renumber)
    cfg[k].steps.forEach((s, i) => { s.no = i + 1; });
    const last = cfg[k].steps.length;
    (SYSTEM_FIELDS[k] || []).forEach((sf, i) => {
      if (!cfg[k].fields.some((x) => x.key === sf.key)) {
        cfg[k].fields.push({ key: sf.key, label: sf.label, type: sf.type, options: sf.options || '', required: sf.required,
                             step: sf.step === 'last' ? last : sf.step, order: i });
      }
    });
    cfg[k].fields.forEach((fl) => {
      fl.system = (SYSTEM_FIELDS[k] || []).some((s) => s.key === fl.key);
      fl.fixedStart = isFixedStart(k, fl.key);
      if (fl.fixedStart) fl.step = 0;
      if (fl.step > last) fl.step = last;
      if (k === 'ENQ' && (fl.key === 'order_type' || fl.key === 'lost_reason') && fl.step === 0 && last > 0) fl.step = last;
    });
    const rank = (f) => { const i = ['customer_name', 'phone', 'place', 'items'].indexOf(f.key); return i >= 0 ? i - 100 : f.order; };
    cfg[k].fields.sort((a, b) => a.step - b.step || rank(a) - rank(b));
  });
  return cfg;
}
const stepOf = (cfg, fms, no) => cfg[fms].steps.find((s) => s.no === no) || null;
const fieldsOf = (cfg, fms, stepNo) => cfg[fms].fields.filter((f) => f.step === stepNo);

/** Everything most saves need, loaded once per request. */
async function base(db) {
  const st = await settings(db), hol = await holidays(db), staff = await staffList(db), cfg = await fmsConfig(db);
  return { st, staff, cfg, cal: makeCalendar(st, hol), hol };
}

/** Page start-up data. */
function getBoot(ctx) {
  return withTx(async (db) => {
    const b = await base(db);
    const pub = {}; Object.keys(b.st).forEach((k) => { if (k !== 'admin_pin_hash') pub[k] = b.st[k]; });
    const holList = Object.keys(b.hol).sort().map((d) => ({ date: ymdToDmy(d), desc: b.hol[d] }));
    return { success: true, settings: pub, pinSet: !!b.st.admin_pin_hash, staff: b.staff, holidays: holList,
             fms: FMS_LIST, config: b.cfg, catalog: FIELD_CATALOG, maxSteps: MAX_STEPS, fieldTypes: FIELD_TYPES,
             appUrl: ctx.appUrl || '', setupDone: b.cfg.ENQ.steps.length > 0 && b.cfg.REG.steps.length > 0 && b.cfg.PKG.steps.length > 0 };
  }, false);
}

/** Names that may be used as "I am": active staff. Setup screens accept "Admin" before staff exist. */
function checkUser(b, user) {
  const u = txt(user, 60);
  if (!u) return fail('Select your name ("Your name" box) first.');
  if (!b.staff.some((s) => s.active && s.name === u)) return fail('"' + u + '" is not in the active staff list. Refresh the page and select your name again.');
  return { success: true, user: u };
}

// ═══════════════════════════════════════════════════════════════════════
//  SETUP SAVES  (all need the Admin PIN)
// ═══════════════════════════════════════════════════════════════════════
function saveStaff(ctx, pin, list, user) {
  return withTx(async (db) => {
    const c = await checkPin(db, pin, ctx); if (!c.success) return c;
    if (!Array.isArray(list) || !list.length) return fail('Add at least one person.');
    if (list.length > 100) return fail('Too many staff (max 100).');
    const seen = {}, out = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i] || {};
      const name = txt(x.name, 60), ph = phone10(x.phone);
      if (!name) return fail('Row ' + (i + 1) + ': name is required.');
      if (seen[name.toLowerCase()]) return fail('"' + name + '" is listed twice.');
      if (txt(x.phone, 30) && !ph) return fail(name + ': WhatsApp number must be 10 digits.');
      seen[name.toLowerCase()] = true;
      out.push({ name, ph, active: x.active !== false, order: i });
    }
    for (const s of out) {
      const r = await db.query('update fms.staff set name=$1, phone=$2, active=$3, sort_order=$4, updated_at=now() where lower(name)=lower($1)',
        [s.name, s.ph, s.active, s.order]);
      if (!r.rowCount) await db.query('insert into fms.staff(name, phone, active, sort_order) values ($1,$2,$3,$4)', [s.name, s.ph, s.active, s.order]);
    }
    // Never delete: people no longer in the list are kept and marked inactive.
    const names = out.map((s) => s.name.toLowerCase());
    const off = await db.query('update fms.staff set active=false, sort_order=1000, updated_at=now() where active and not (lower(name) = any($1::text[]))', [names]);
    await log(db, ctx, 'SETUP_STAFF', out.length + ' people saved' + (off.rowCount ? ', ' + off.rowCount + ' marked inactive' : ''), user);
    bump();
    return { success: true, message: 'Staff saved.' };
  }, true);
}

async function maxCaseNo(db, fms) {
  const r = await db.query("select coalesce(max(substring(case_no from '(\\d+)$')::bigint), 0) as m from fms.cases where fms=$1", [fms]);
  return Number(r.rows[0].m) || 0;
}

function saveHours(ctx, pin, h, user) {
  return withTx(async (db) => {
    const c = await checkPin(db, pin, ctx); if (!c.success) return c;
    h = (h && typeof h === 'object') ? h : {};
    const keys = ['work_start', 'work_end', 'lunch_start', 'lunch_end'];
    for (const k of keys) {
      const m = String(h[k] || '').match(/^(\d{1,2}):(\d{2})$/);
      if (!m || +m[1] > 23 || +m[2] > 59) return fail('Times must look like 10:00');
    }
    if (hm(h.work_end) <= hm(h.work_start)) return fail('Work end must be after work start.');
    if (hm(h.lunch_start) < hm(h.work_start) || hm(h.lunch_end) > hm(h.work_end) || hm(h.lunch_end) < hm(h.lunch_start))
      return fail('Lunch must be inside working hours.');
    const off = (Array.isArray(h.weekly_off) ? h.weekly_off : []).filter((d) => DAY_NAMES.indexOf(d) >= 0);
    if (off.length > 6) return fail('At least one working day is needed.');
    for (const f of ['ENQ', 'REG', 'PKG']) {
      if (h['next_' + f] !== undefined && h['next_' + f] !== '' && h['next_' + f] !== null) {
        const n = parseInt(h['next_' + f], 10);
        if (!(n >= 1 && n <= 9999999)) return fail('Starting number for ' + f + ' must be a positive number.');
        const maxUsed = await maxCaseNo(db, f);
        if (n <= maxUsed) return fail(f + ' starting number must be above the last used number (' + maxUsed + ').');
        await setSetting(db, 'next_' + f, n, user);
      }
    }
    for (const k of keys) await setSetting(db, k, h[k], user);
    await setSetting(db, 'weekly_off', off.join(','), user);
    if (txt(h.company_name, 60)) await setSetting(db, 'company_name', txt(h.company_name, 60), user);
    await log(db, ctx, 'SETUP_HOURS', JSON.stringify(h).slice(0, 1500), user);
    bump();
    return { success: true, message: 'Working hours saved.' };
  }, true);
}

function saveHolidays(ctx, pin, list, user) {
  return withTx(async (db) => {
    const c = await checkPin(db, pin, ctx); if (!c.success) return c;
    if (!Array.isArray(list)) return fail('Invalid list.');
    if (list.length > 400) return fail('Too many holidays (max 400).');
    const seen = {}, rows = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i] || {};
      const ms = parseTs(x.date);
      if (ms === null) return fail('Row ' + (i + 1) + ': date must be dd-MM-yyyy.');
      const d = fmtDate(ms), ymd = d.split('-').reverse().join('-');
      if (seen[ymd]) continue; seen[ymd] = 1;
      rows.push([ymd, txt(x.desc, 100)]);
    }
    for (const r of rows) {
      await db.query(`insert into fms.holidays(day, description, active, updated_at) values ($1,$2,true,now())
                      on conflict (day) do update set description=excluded.description, active=true, updated_at=now()`, r);
    }
    // Keep history: holidays not in the new list stay in the table, marked inactive.
    await db.query('update fms.holidays set active=false, updated_at=now() where active and not (day = any($1::date[]))', [rows.map((r) => r[0])]);
    await log(db, ctx, 'SETUP_HOLIDAYS', rows.length + ' holidays', user);
    bump();
    return { success: true, message: 'Holidays saved.' };
  }, true);
}

/**
 * Save the steps (WHO/WHAT/WHEN/HOW) and the field→step links of one FMS.
 * Steps already DONE on running records keep their history; the pending
 * step of each running record takes the new rules.
 */
function saveFmsSetup(ctx, pin, fms, steps, fields, user) {
  return withTx((db) => saveFmsSetupIn(db, ctx, pin, fms, steps, fields, user), true);
}
async function saveFmsSetupIn(db, ctx, pin, fms, steps, fields, user) {
  const c = await checkPin(db, pin, ctx); if (!c.success) return c;
  if (!FMS_LIST[fms]) return fail('Unknown FMS.');
  if (!Array.isArray(steps) || steps.length < 1) return fail('Add at least one step.');
  if (steps.length > MAX_STEPS) return fail('Maximum ' + MAX_STEPS + ' steps.');
  const staffNames = (await staffList(db)).filter((s) => s.active).map((s) => s.name);
  const cleanSteps = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i] || {}, n = i + 1;
    const what = txt(s.what, 120), who = txt(s.who, 60), how = txt(s.how, 1000);
    const unit = s.unit === 'Days' ? 'Days' : 'Hours', when = num(s.when);
    if (!what) return fail('Step ' + n + ': WHAT (task) is required.');
    if (!who || staffNames.indexOf(who) < 0) return fail('Step ' + n + ': choose WHO from the staff list.');
    if (when === null || when < 0 || when > (unit === 'Days' ? 365 : 2000)) return fail('Step ' + n + ': WHEN must be a number of ' + unit.toLowerCase() + '.');
    if (!how) return fail('Step ' + n + ': HOW (method) is required.');
    cleanSteps.push({ n, what, who, when, unit, how });
  }
  if (!Array.isArray(fields)) fields = [];
  if (fields.length > 150) return fail('Too many fields (max 150).');
  const keys = {}, cleanFields = [];
  for (let j = 0; j < fields.length; j++) {
    const f = fields[j] || {};
    const label = txt(f.label, 80);
    if (!label) return fail('Field ' + (j + 1) + ': label is required.');
    const key = slug(f.key || label); if (!key) return fail('Field "' + label + '": invalid name.');
    if (keys[key]) return fail('Two fields have the same name: "' + label + '".');
    keys[key] = 1;
    const type = FIELD_TYPES.indexOf(f.type) >= 0 ? f.type : 'text';
    let step = parseInt(f.step, 10);
    if (isFixedStart(fms, key)) step = 0;
    if (fms === 'ENQ' && (key === 'order_type' || key === 'lost_reason') && step === 0) step = cleanSteps.length;
    if (!(step >= 0 && step <= cleanSteps.length)) return fail('Field "' + label + '": choose a step between Start and Step ' + cleanSteps.length + '.');
    const opts = type === 'select' ? String(f.options || '').split(',').map((o) => txt(o, 60)).filter(Boolean).join(',') : '';
    if (type === 'select' && !opts) return fail('Field "' + label + '": add the dropdown options (comma separated).');
    cleanFields.push({ key, label, type, opts, required: !!f.required, step, ord: j });
  }
  (SYSTEM_FIELDS[fms] || []).forEach((sf) => {
    if (!keys[sf.key]) cleanFields.push({ key: sf.key, label: sf.label, type: sf.type, opts: sf.options || '', required: sf.required,
                                          step: sf.step === 'last' ? cleanSteps.length : sf.step, ord: 900 });
  });

  // 1) keep a copy of the old setup (append-only history)
  const old = await fmsConfig(db);
  await db.query('insert into fms.setup_history(fms, snapshot, saved_by) values ($1,$2,$3)', [fms, JSON.stringify(old[fms]), txt(user, 60)]);
  // 2) write the new steps; steps beyond the new count are kept but switched off
  for (const s of cleanSteps) {
    await db.query(`insert into fms.steps(fms, step_no, what, who, when_val, unit, how, active, updated_at, updated_by)
                    values ($1,$2,$3,$4,$5,$6,$7,true,now(),$8)
                    on conflict (fms, step_no) do update set what=excluded.what, who=excluded.who, when_val=excluded.when_val,
                      unit=excluded.unit, how=excluded.how, active=true, updated_at=now(), updated_by=excluded.updated_by`,
      [fms, s.n, s.what, s.who, s.when, s.unit, s.how, txt(user, 60)]);
  }
  await db.query('update fms.steps set active=false, updated_at=now() where fms=$1 and step_no > $2 and active', [fms, cleanSteps.length]);
  // 3) write the fields; fields not in the list are kept but switched off (their saved values stay in the records)
  for (const f of cleanFields) {
    await db.query(`insert into fms.fields(fms, key, label, type, options, required, step_no, ord, active, updated_at)
                    values ($1,$2,$3,$4,$5,$6,$7,$8,true,now())
                    on conflict (fms, key) do update set label=excluded.label, type=excluded.type, options=excluded.options,
                      required=excluded.required, step_no=excluded.step_no, ord=excluded.ord, active=true, updated_at=now()`,
      [fms, f.key, f.label, f.type, f.opts, f.required, f.step, f.ord]);
  }
  await db.query('update fms.fields set active=false, updated_at=now() where fms=$1 and active and not (key = any($2::text[]))', [fms, cleanFields.map((f) => f.key)]);
  // 4) open records take the new rules for their pending step
  const updated = await applyNewStepsToOpenCases(db, fms, user);
  await log(db, ctx, 'SETUP_FMS', fms + ': ' + cleanSteps.length + ' steps, ' + cleanFields.length + ' fields; ' + updated + ' open records updated', user);
  bump();
  return { success: true, message: FMS_LIST[fms].name + ' saved (' + cleanSteps.length + ' steps). ' + updated + ' open records updated.' };
}

/** After a Setup change: the pending step of every open record takes the new WHO/WHAT/HOW/deadline. */
async function applyNewStepsToOpenCases(db, fms, user) {
  const b = await base(db), total = b.cfg[fms].steps.length;
  const pend = (await db.query(`select l.id, l.case_no, l.step_no, c.created_at,
             (select max(p.actual) from fms.step_log p where p.case_no = l.case_no and p.step_no < l.step_no and p.status = 'Done') as prev_done
           from fms.step_log l join fms.cases c on c.case_no = l.case_no
           where c.fms = $1 and c.status = 'Open' and l.status = 'Pending'`, [fms])).rows;
  for (const p of pend) {
    if (p.step_no > total) {                                // step no longer exists → record is complete
      await db.query("update fms.step_log set status='Cancelled', done_by=$2, remarks='Step removed in Setup', updated_at=now() where id=$1", [p.id, txt(user, 60) || 'System']);
      await db.query("update fms.cases set status='Completed', cur_step=null, cur_what='', cur_who='', cur_planned=null, updated_at=now() where case_no=$1", [p.case_no]);
    } else {
      const st = stepOf(b.cfg, fms, p.step_no);
      const from = toMs(p.prev_done) || toMs(p.created_at) || nowMs();
      const planned = new Date(addWork(b.cal, from, st.when, st.unit));
      await db.query('update fms.step_log set what=$2, who=$3, how=$4, planned=$5, updated_at=now() where id=$1', [p.id, st.what, st.who, st.how, planned]);
      await db.query('update fms.cases set cur_step=$2, cur_what=$3, cur_who=$4, cur_planned=$5, updated_at=now() where case_no=$1', [p.case_no, p.step_no, st.what, st.who, planned]);
    }
  }
  return pend.length;
}

/** Fill a ready-made example (only for FMS not set up yet). Staff must exist first. */
function loadExampleSetup(ctx, pin, user) {
  return withTx(async (db) => {
    const c = await checkPin(db, pin, ctx); if (!c.success) return c;
    const staff = (await staffList(db)).filter((s) => s.active).map((s) => s.name);
    if (!staff.length) return fail('Add your staff first (Setup → Staff).');
    const who = (pref) => (staff.indexOf(pref) >= 0 ? pref : staff[0]);
    const ex = {
      ENQ: { steps: [
        ['Enquiry logged & assigned', who('Subiya'), 1, 'Hours', 'Check customer details, products and assign the salesperson.'],
        ['First call — understand requirement', who('Santosh'), 2, 'Hours', 'Call the customer, note requirement, budget and timeline.'],
        ['Send quotation', who('Subiya'), 4, 'Hours', 'Prepare the quotation and send the PDF on WhatsApp.'],
        ['Follow-up 1', who('Santosh'), 1, 'Days', 'Call the customer, answer questions, note the response.'],
        ['Follow-up 2 / demo invite', who('Santosh'), 2, 'Days', 'Call again, invite for demo, try to close.'],
        ['Close — Order or Lost', who('Subiya'), 1, 'Days', 'Confirm the order type (Regular / Package) or mark Lost with reason.']],
        fields: [['Sales Platform', 'select', 'Walk-in,Phone,WhatsApp,Reference,Old Customer', true, 0],
                 ['Staff Attended', 'text', '', true, 0], ['Lead Priority', 'select', 'High,Medium,Low', false, 0],
                 ['Additional Notes', 'textarea', '', false, 0], ['Requirement / remarks', 'textarea', '', true, 2],
                 ['Budget (Rs)', 'number', '', false, 2], ['Quotation No.', 'text', '', true, 3],
                 ['Quotation Amount (Rs)', 'number', '', true, 3], ['Follow-up 1 response', 'textarea', '', true, 4],
                 ['Follow-up 2 response', 'textarea', '', true, 5]] },
      REG: { steps: [
        ['Advance received (min 25%)', who('Sanjana'), 4, 'Hours', 'Confirm the advance is in the account and record it.'],
        ['Stock check', who('Zahir'), 4, 'Hours', 'Check each item in store; note how many to order.'],
        ['Purchase order placed', who('Zahir'), 1, 'Days', 'Order the missing items from the vendor and note the ETA.'],
        ['Stock reached store', who('Zahir'), 3, 'Days', 'Receive the stock and confirm all items are in store.'],
        ['Testing & packing', who('Zahir'), 8, 'Hours', 'Test every item and pack properly.'],
        ['Billing & balance payment', who('Sanjana'), 4, 'Hours', 'Make the invoice and collect the balance before dispatch.'],
        ['Dispatch & LR', who('Zahir'), 8, 'Hours', 'Hand over to transport; note the LR number.'],
        ['Delivery confirmed', who('Sheetal'), 1, 'Days', 'Call the customer, confirm delivery in good condition.']],
        fields: [['Order Total (Rs)', 'number', '', true, 1], ['Advance Amount (Rs)', 'payment', '', true, 1],
                 ['Payment Mode', 'select', MODES, true, 1], ['Items in store', 'textarea', '', true, 2],
                 ['Items to order', 'textarea', '', false, 2], ['Vendor & PO details', 'textarea', '', true, 3],
                 ['Stock ETA', 'date', '', true, 3], ['All stock received', 'yesno', '', true, 4], ['Tested OK', 'yesno', '', true, 5],
                 ['Invoice No.', 'text', '', true, 6], ['Balance Collected (Rs)', 'payment', '', false, 6],
                 ['Balance Payment Mode', 'select', MODES, false, 6],
                 ['LR / Courier No.', 'text', '', true, 7], ['Customer Delivery Date', 'date', '', true, 7],
                 ['Customer feedback', 'textarea', '', true, 8]] }
    };
    ex.PKG = { steps: ex.REG.steps.slice(0, 7).concat([
        ['Installation & demo', who('Santosh'), 1, 'Days', 'Install at site, demo to customer, collect sign-off.'],
        ['Delivery & installation confirmed', who('Sheetal'), 1, 'Days', 'Call the customer, confirm everything works.']]),
      fields: ex.REG.fields.slice(0, 14).concat([['Installation done', 'yesno', '', true, 8], ['Customer feedback', 'textarea', '', true, 9]]) };
    const cfg = await fmsConfig(db), results = [];
    for (const f of Object.keys(ex)) {
      if (cfg[f].steps.length) { results.push(FMS_LIST[f].name + ' already set up — not changed'); continue; }
      const r = await saveFmsSetupIn(db, ctx, pin, f,
        ex[f].steps.map((s) => ({ what: s[0], who: s[1], when: s[2], unit: s[3], how: s[4] })),
        ex[f].fields.map((x) => ({ label: x[0], type: x[1], options: x[2], required: x[3], step: x[4] })), user);
      if (!r.success) return fail(FMS_LIST[f].name + ': ' + r.error);
      results.push(FMS_LIST[f].name + ': example loaded');
    }
    return { success: true, message: results.join(' | ') };
  }, true);
}

// ═══════════════════════════════════════════════════════════════════════
//  RECORDS (cases)
// ═══════════════════════════════════════════════════════════════════════
async function nextCaseNo(db, st, fms) {
  const floor = parseInt(st['next_' + fms], 10) || 1;
  const n = Math.max(floor, (await maxCaseNo(db, fms)) + 1), def = FMS_LIST[fms];
  return def.prefix + String(n).padStart(def.pad, '0');
}
/** Database row → the record object the page uses. */
function caseObj(r) {
  return { no: r.case_no, fms: r.fms, status: r.status, createdAt: fmtTs(toMs(r.created_at)), createdBy: r.created_by,
           customer: r.customer, phone: r.phone, place: r.place, linkedNo: r.linked_no,
           curStep: r.cur_step || 0, curWhat: r.cur_what || '', curWho: r.cur_who || '', curPlanned: fmtTs(toMs(r.cur_planned)),
           updatedAt: fmtTs(toMs(r.updated_at)), data: (r.data && typeof r.data === 'object') ? r.data : {} };
}
async function findCase(db, caseNo, lock) {
  const r = await db.query('select * from fms.cases where case_no=$1' + (lock ? ' for update' : ''), [txt(caseNo, 30)]);
  return r.rows[0] ? caseObj(r.rows[0]) : null;
}

/** Validate the values for one step's fields. Returns {ok, clean, error}. */
function validateValues(fields, values) {
  values = (values && typeof values === 'object' && !Array.isArray(values)) ? values : {};
  const clean = {};
  for (const f of fields) {
    const v = values[f.key];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && !v.length);
    if (empty) { if (f.required) return { ok: false, error: f.label + ' is required.' }; continue; }
    switch (f.type) {
      case 'number': case 'payment': {
        const n = num(v); if (n === null || n < 0 || n > 1e9) return { ok: false, error: f.label + ' must be a number (0 or more).' };
        if (f.type === 'payment' && n === 0 && f.required) return { ok: false, error: f.label + ' must be more than 0.' };
        clean[f.key] = n; break;
      }
      case 'phone': {
        const p = phone10(v); if (!p) return { ok: false, error: f.label + ' must be a 10-digit mobile number.' };
        clean[f.key] = p; break;
      }
      case 'date': {
        const ms = parseTs(v); if (ms === null) return { ok: false, error: f.label + ' must be a date (dd-MM-yyyy).' };
        clean[f.key] = fmtDate(ms); break;
      }
      case 'select': {
        const opts = String(f.options || '').split(',');
        if (opts.indexOf(String(v)) < 0) return { ok: false, error: f.label + ': choose one of the options.' };
        clean[f.key] = String(v); break;
      }
      case 'yesno':
        if (['Yes', 'No'].indexOf(String(v)) < 0) return { ok: false, error: f.label + ': choose Yes or No.' };
        if (f.required && String(v) !== 'Yes') return { ok: false, error: f.label + ' must be "Yes" before this step can be done.' };
        clean[f.key] = String(v); break;
      case 'items': {
        if (!Array.isArray(v)) return { ok: false, error: f.label + ': invalid list.' };
        if (v.length > 100) return { ok: false, error: f.label + ': max 100 items.' };
        const items = [];
        for (const it of v) {
          if (!it || typeof it !== 'object') continue;
          const nm = txt(it.name, 200); if (!nm) continue;
          const q = num(it.qty), a = num(it.amount);
          if (q !== null && (q < 0 || q > 100000)) return { ok: false, error: 'Item "' + nm + '": qty is not valid.' };
          if (a !== null && (a < 0 || a > 1e9)) return { ok: false, error: 'Item "' + nm + '": amount is not valid.' };
          items.push({ name: nm, qty: q === null ? 1 : q, amount: a === null ? 0 : a });
        }
        if (f.required && !items.length) return { ok: false, error: f.label + ': add at least one item.' };
        clean[f.key] = items; break;
      }
      default: {
        const s = txt(v, f.type === 'textarea' ? 2000 : 300);
        if (!s) { if (f.required) return { ok: false, error: f.label + ' is required.' }; continue; }
        clean[f.key] = s;
      }
    }
  }
  return { ok: true, clean };
}

/** The complete WhatsApp message for one step. */
function waMessage(b, ctx, c, stepNo, planned) {
  const st = stepOf(b.cfg, c.fms, stepNo); if (!st) return null;
  const total = b.cfg[c.fms].steps.length;
  const flds = fieldsOf(b.cfg, c.fms, stepNo).map((f) => '• ' + f.label + (f.required ? ' *' : ''));
  const items = (Array.isArray(c.data.items) ? c.data.items : []).map((it, i) => (i + 1) + '. ' + it.name + ' x' + it.qty);
  const lines = [
    '📋 *FMS TASK — ' + FMS_LIST[c.fms].name + '*',
    '━━━━━━━━━━━━━━━━',
    '*' + c.no + '* | Step ' + stepNo + ' of ' + total,
    '👤 *WHO:* ' + st.who,
    '📝 *WHAT:* ' + st.what,
    '🛠 *HOW:* ' + st.how,
    '⏰ *WHEN (deadline):* ' + planned,
    '━━━━━━━━━━━━━━━━',
    '*Customer:* ' + c.customer + (c.phone ? ' | ' + c.phone : '') + (c.place ? ' | ' + c.place : '')
  ];
  if (c.linkedNo) lines.push('*Linked:* ' + c.linkedNo);
  if (items.length) lines.push('*Products:*\n' + items.join('\n'));
  if (flds.length) lines.push('━━━━━━━━━━━━━━━━\n*Fill in the app (* = must):*\n' + flds.join('\n'));
  lines.push('━━━━━━━━━━━━━━━━', 'Open app → My Pending Tasks → ' + c.no + (ctx.appUrl ? '\n' + ctx.appUrl : ''),
             '_' + (b.st.company_name || 'Megatronics') + ' FMS_');
  const person = b.staff.find((x) => x.name === st.who);
  return { phone: person && person.phone ? '91' + person.phone : '', who: st.who, text: lines.join('\n'), caseNo: c.no, stepNo };
}

/** Start step `stepNo` of a record: add its Pending row and update the record. */
async function activateStep(db, b, ctx, c, stepNo, fromMs) {
  const st = stepOf(b.cfg, c.fms, stepNo);
  const plannedMs = addWork(b.cal, fromMs, st.when, st.unit);
  await db.query(`insert into fms.step_log(case_no, fms, step_no, what, who, how, planned, status) values ($1,$2,$3,$4,$5,$6,$7,'Pending')`,
    [c.no, c.fms, stepNo, st.what, st.who, st.how, new Date(plannedMs)]);
  await db.query('update fms.cases set cur_step=$2, cur_what=$3, cur_who=$4, cur_planned=$5, updated_at=now() where case_no=$1',
    [c.no, stepNo, st.what, st.who, new Date(plannedMs)]);
  c.curStep = stepNo; c.curWhat = st.what; c.curWho = st.who; c.curPlanned = fmtTs(plannedMs);
  return waMessage(b, ctx, c, stepNo, c.curPlanned);
}
/** Append every saved value to the full history. */
async function saveHistory(db, c, stepNo, fields, clean, user) {
  for (const f of fields) {
    if (clean[f.key] === undefined) continue;
    const v = clean[f.key];
    await db.query('insert into fms.data_history(case_no, fms, step_no, field_key, field_label, value, saved_by) values ($1,$2,$3,$4,$5,$6,$7)',
      [c.no, c.fms, stepNo, f.key, f.label, typeof v === 'object' ? JSON.stringify(v) : String(v), txt(user, 100)]);
  }
}
/** Payment-type fields (e.g. Advance Amount) also go to the payments table. */
async function savePayments(db, c, stepNo, fields, clean, user) {
  let mode = '';
  fields.forEach((f) => { if (/mode/i.test(f.key) && clean[f.key]) mode = clean[f.key]; });
  for (const f of fields) {
    if (f.type === 'payment' && clean[f.key] > 0) {
      await db.query(`insert into fms.payments(order_no, enq_no, fms, step_no, pay_date, amount, mode, recorded_by, remarks)
                      values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [c.no, c.fms === 'ENQ' ? c.no : c.linkedNo, c.fms, stepNo, fmtDate(nowMs()).split('-').reverse().join('-'), clean[f.key], mode, txt(user, 60), f.label]);
    }
  }
}

/** New enquiry (START form of the Enquiry FMS). */
function createEnquiry(ctx, values, user) {
  return withTx(async (db) => {
    const b = await base(db);
    const u = checkUser(b, user); if (!u.success) return u; user = u.user;
    if (!b.cfg.ENQ.steps.length) return fail('Enquiry FMS is not set up yet (Setup → Enquiry FMS).');
    const startFields = fieldsOf(b.cfg, 'ENQ', 0);
    const v = validateValues(startFields, values); if (!v.ok) return fail(v.error);
    const caseNo = await nextCaseNo(db, b.st, 'ENQ');
    const c = { no: caseNo, fms: 'ENQ', status: 'Open', customer: v.clean.customer_name, phone: v.clean.phone || '',
                place: v.clean.place || '', linkedNo: '', data: v.clean };
    await db.query(`insert into fms.cases(case_no, fms, status, created_by, customer, phone, place, data) values ($1,'ENQ','Open',$2,$3,$4,$5,$6)`,
      [caseNo, user, c.customer, c.phone, c.place, JSON.stringify(c.data)]);
    await saveHistory(db, c, 0, startFields, v.clean, user);
    const wa = await activateStep(db, b, ctx, c, 1, nowMs());
    await log(db, ctx, 'NEW_ENQUIRY', caseNo + ' | ' + c.customer + ' | ' + c.phone, user);
    bump();
    return { success: true, caseNo, message: 'Saved ' + caseNo + '. Step 1 sent to ' + wa.who + '.', wa };
  }, true);
}

/**
 * Mark a step Done (the "Actual"). The step's required fields must be filled.
 * Then the next step starts, or the record finishes. In the Enquiry FMS the
 * result Regular / Package starts that order FMS, Lost closes the enquiry.
 */
function completeStep(ctx, caseNo, stepNo, values, remarks, user, orderValues) {
  return withTx(async (db) => {
    const b = await base(db);
    const u = checkUser(b, user); if (!u.success) return u; user = u.user;
    stepNo = parseInt(stepNo, 10);
    const c = await findCase(db, caseNo, true); if (!c) return fail('Record ' + txt(caseNo, 30) + ' not found.');
    if (c.status !== 'Open') return fail(c.no + ' is already ' + c.status + '.');
    if (c.curStep !== stepNo) return fail('Step ' + stepNo + ' is not the current step (current: Step ' + c.curStep + '). Refresh and try again.');
    const fields = fieldsOf(b.cfg, c.fms, stepNo);
    const v = validateValues(fields, values); if (!v.ok) return fail(v.error);
    if (c.fms === 'ENQ' && v.clean.order_type === 'Lost' && !v.clean.lost_reason && !String(c.data.lost_reason || '').trim())
      return fail('Enter the Lost Reason.');
    if (c.fms === 'ENQ' && (v.clean.order_type === 'Regular' || v.clean.order_type === 'Package')) {
      const ofms = v.clean.order_type === 'Regular' ? 'REG' : 'PKG';
      if (!b.cfg[ofms].steps.length) return fail(FMS_LIST[ofms].name + ' is not set up yet (Setup). The enquiry was not closed.');
      const ov = orderStartValues(b.cfg, ofms, Object.assign({}, c.data, v.clean), orderValues);
      if (!ov.ok) return fail('Order START: ' + ov.error);
    }

    // 1) close the pending step row (Actual + Time Delay in WORKING hours)
    const lr = (await db.query("select id, planned from fms.step_log where case_no=$1 and step_no=$2 and status='Pending' order by id desc limit 1 for update",
      [c.no, stepNo])).rows[0];
    if (!lr) return fail('Pending step not found. Refresh and try again.');
    const now = nowMs(), plannedMs = toMs(lr.planned);
    const delay = plannedMs == null ? null : workHoursBetween(b.cal, plannedMs, now);
    await db.query("update fms.step_log set actual=$2, status='Done', delay_hrs=$3, done_by=$4, remarks=$5, updated_at=now() where id=$1",
      [lr.id, new Date(now), delay, user, txt(remarks, 500)]);

    // 2) save the data (history + latest values)
    Object.assign(c.data, v.clean);
    await saveHistory(db, c, stepNo, fields, v.clean, user);
    await savePayments(db, c, stepNo, fields, v.clean, user);
    if (v.clean.customer_name) c.customer = v.clean.customer_name;
    if (v.clean.phone) c.phone = v.clean.phone;
    if (v.clean.place) c.place = v.clean.place;
    await db.query('update fms.cases set customer=$2, phone=$3, place=$4, data=$5, updated_at=now() where case_no=$1',
      [c.no, c.customer, c.phone, c.place, JSON.stringify(c.data)]);

    const result = { success: true, caseNo: c.no, message: 'Step ' + stepNo + ' done' + (delay > 0 ? ' (late by ' + delay + ' hrs)' : ' (on time)') + '.' };
    await log(db, ctx, 'STEP_DONE', c.no + ' | Step ' + stepNo + ' | delay ' + (delay == null ? '-' : delay) + 'h', user);

    // 3) Enquiry result → start the order FMS / close as Lost
    if (c.fms === 'ENQ' && v.clean.order_type) {
      const out = v.clean.order_type;
      await closeCase(db, ctx, c, out === 'Lost' ? 'Lost' : 'Ordered', user, 'Enquiry closed: ' + out);
      if (out === 'Regular' || out === 'Package') {
        const o = await startOrder(db, b, ctx, c, out === 'Regular' ? 'REG' : 'PKG', user, orderValues);
        if (!o.success) return o;                         // whole save is rolled back
        await db.query('update fms.cases set linked_no=$2 where case_no=$1', [c.no, o.caseNo]);
        result.newOrder = o.caseNo; result.wa = o.wa;
        result.message += ' Order ' + o.caseNo + ' started (' + FMS_LIST[o.fms].name + ').';
      } else result.message += ' Enquiry marked Lost.';
      bump();
      return result;
    }

    // 4) next step, or finished
    const next = stepNo + 1;
    if (stepOf(b.cfg, c.fms, next)) {
      result.wa = await activateStep(db, b, ctx, c, next, now);
      result.message += ' Next: Step ' + next + ' → ' + result.wa.who + '.';
    } else {
      await db.query("update fms.cases set status='Completed', cur_step=null, cur_what='', cur_who='', cur_planned=null, updated_at=now() where case_no=$1", [c.no]);
      result.message += ' All steps complete ✔';
    }
    bump();
    return result;
  }, true);
}
async function closeCase(db, ctx, c, status, user, note) {
  await db.query("update fms.cases set status=$2, cur_step=null, cur_what='', cur_who='', cur_planned=null, updated_at=now() where case_no=$1", [c.no, status]);
  c.status = status;
  await log(db, ctx, 'CASE_' + status.toUpperCase(), c.no + ' | ' + note, user);
}
/** Values for the START fields of an order: typed values win; empty ones come from the enquiry. */
function orderStartValues(cfg, fms, enqData, typed) {
  typed = (typed && typeof typed === 'object') ? typed : {};
  const startFields = fieldsOf(cfg, fms, 0), vals = {};
  startFields.forEach((f) => {
    const t = typed[f.key];
    const empty = t === undefined || t === null || (typeof t === 'string' && !t.trim()) || (Array.isArray(t) && !t.length);
    vals[f.key] = empty ? enqData[f.key] : t;
  });
  return validateValues(startFields, vals);
}
async function startOrder(db, b, ctx, enq, fms, user, typed) {
  if (!b.cfg[fms].steps.length) return fail(FMS_LIST[fms].name + ' is not set up yet (Setup).');
  const orderNo = await nextCaseNo(db, b.st, fms), data = { enq_no: enq.no };
  // copy every enquiry value whose field also exists in the order FMS
  b.cfg[fms].fields.forEach((f) => { if (enq.data[f.key] !== undefined) data[f.key] = enq.data[f.key]; });
  const ov = orderStartValues(b.cfg, fms, enq.data, typed);
  if (!ov.ok) return fail('Order START: ' + ov.error);
  Object.assign(data, ov.clean);
  const c = { no: orderNo, fms, status: 'Open', customer: data.customer_name || enq.customer, phone: data.phone || enq.phone || '',
              place: data.place || enq.place || '', linkedNo: enq.no || '', data };
  await db.query('insert into fms.cases(case_no, fms, status, created_by, customer, phone, place, linked_no, data) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [orderNo, fms, 'Open', user, c.customer, c.phone, c.place, c.linkedNo, JSON.stringify(data)]);
  await saveHistory(db, c, 0, fieldsOf(b.cfg, fms, 0), data, enq.no ? user + ' (from ' + enq.no + ')' : user);
  const wa = await activateStep(db, b, ctx, c, 1, nowMs());
  await log(db, ctx, 'ORDER_STARTED', orderNo + ' | ' + fms + (enq.no ? ' | from ' + enq.no : ' | direct'), user);
  return { success: true, caseNo: orderNo, fms, wa };
}

/** Start a Regular / Package order directly (without an enquiry). */
function createOrder(ctx, fms, values, user) {
  return withTx(async (db) => {
    const b = await base(db);
    const u = checkUser(b, user); if (!u.success) return u; user = u.user;
    if (fms !== 'REG' && fms !== 'PKG') return fail('Unknown order type.');
    if (!b.cfg[fms].steps.length) return fail(FMS_LIST[fms].name + ' is not set up yet (Setup).');
    const v = validateValues(fieldsOf(b.cfg, fms, 0), values); if (!v.ok) return fail(v.error);
    if (!v.clean.customer_name) return fail('Customer Name is required.');
    const pseudo = { no: '', data: v.clean, customer: v.clean.customer_name, phone: v.clean.phone || '', place: v.clean.place || '' };
    const o = await startOrder(db, b, ctx, pseudo, fms, user, v.clean);
    if (!o.success) return o;
    bump();
    return { success: true, caseNo: o.caseNo, message: 'Order ' + o.caseNo + ' started. Step 1 sent to ' + o.wa.who + '.', wa: o.wa };
  }, true);
}

/** Mark an open enquiry Lost at any step (reason required). */
function markLost(ctx, caseNo, reason, user) {
  return withTx(async (db) => {
    const b = await base(db);
    const u = checkUser(b, user); if (!u.success) return u; user = u.user;
    reason = txt(reason, 300); if (!reason) return fail('Enter the reason.');
    const c = await findCase(db, caseNo, true); if (!c) return fail('Record not found.');
    if (c.fms !== 'ENQ') return fail('Only enquiries can be marked Lost.');
    if (c.status !== 'Open') return fail(c.no + ' is already ' + c.status + '.');
    await db.query("update fms.step_log set actual=now(), status='Closed – Lost', done_by=$2, remarks=$3, updated_at=now() where case_no=$1 and status='Pending'",
      [c.no, user, reason]);
    c.data.order_type = 'Lost'; c.data.lost_reason = reason;
    await db.query('update fms.cases set data=$2, updated_at=now() where case_no=$1', [c.no, JSON.stringify(c.data)]);
    await saveHistory(db, c, c.curStep || 0, [{ key: 'lost_reason', label: 'Lost Reason' }, { key: 'order_type', label: 'Result' }],
      { lost_reason: reason, order_type: 'Lost' }, user);
    await closeCase(db, ctx, c, 'Lost', user, reason);
    bump();
    return { success: true, message: c.no + ' marked Lost.' };
  }, true);
}

/** Extra payment from the Accounts tab — always linked to a step of that order. */
function recordPayment(ctx, orderNo, stepNo, amount, mode, payDate, remarks, user) {
  return withTx(async (db) => {
    const b = await base(db);
    const u = checkUser(b, user); if (!u.success) return u; user = u.user;
    const c = await findCase(db, orderNo, true); if (!c) return fail('Order not found.');
    if (c.fms === 'ENQ') return fail('Payments are recorded on orders.');
    stepNo = parseInt(stepNo, 10);
    if (!stepOf(b.cfg, c.fms, stepNo)) return fail('Choose which step this payment belongs to.');
    const amt = num(amount); if (amt === null || amt <= 0 || amt > 1e9) return fail('Amount must be more than 0.');
    const ms = parseTs(payDate); if (ms === null) return fail('Payment date must be dd-MM-yyyy.');
    if (ms > nowMs() + 864e5) return fail('Payment date cannot be in the future.');
    mode = txt(mode, 30); if (!mode) return fail('Choose the payment mode.');
    await db.query(`insert into fms.payments(order_no, enq_no, fms, step_no, pay_date, amount, mode, recorded_by, remarks)
                    values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [c.no, c.linkedNo, c.fms, stepNo, fmtDate(ms).split('-').reverse().join('-'), amt, mode, user, txt(remarks, 200)]);
    await log(db, ctx, 'PAYMENT', c.no + ' | Step ' + stepNo + ' | Rs ' + amt + ' | ' + mode, user);
    bump();
    return { success: true, message: 'Payment of Rs ' + amt + ' saved for ' + c.no + '.' };
  }, true);
}

/** Note that the WhatsApp reminder was opened (shown in the step log). */
function logWaSent(ctx, caseNo, stepNo, user) {
  return withTx(async (db) => {
    const r = await db.query("update fms.step_log set wa_sent_at=$3, updated_at=now() where id = (select id from fms.step_log where case_no=$1 and step_no=$2 and status='Pending' order by id desc limit 1)",
      [txt(caseNo, 30), parseInt(stepNo, 10) || 0, fmtTs(nowMs()) + ' by ' + (txt(user, 60) || '?')]);
    if (!r.rowCount) return fail('Step not pending any more.');
    await log(db, ctx, 'WA_REMINDER', txt(caseNo, 30) + ' | Step ' + stepNo, user);
    return { success: true };
  }, true);
}
function getWaMessage(ctx, caseNo) {
  return withTx(async (db) => {
    const c = await findCase(db, caseNo, false); if (!c) return fail('Record not found.');
    if (c.status !== 'Open' || !c.curStep) return fail('No pending step.');
    const b = await base(db);
    return { success: true, wa: waMessage(b, ctx, c, c.curStep, c.curPlanned) };
  }, false);
}

// ═══════════════════════════════════════════════════════════════════════
//  READ: lists, one record, accounts
// ═══════════════════════════════════════════════════════════════════════
async function cached(name, fn) {
  if (CACHE[name] && CACHE[name].until > nowMs()) return CACHE[name].res;
  const res = await fn();
  if (res && res.success) CACHE[name] = { res, until: nowMs() + 5 * 60000 };
  return res;
}
/** All records of all 3 FMS, newest first. */
function getAllCases() {
  return cached('all', () => withTx(async (db) => {
    const rows = (await db.query('select * from fms.cases order by created_at desc, case_no desc')).rows;
    return { success: true, cases: rows.map(caseObj), now: fmtTs(nowMs()) };
  }, false));
}
function getCase(ctx, caseNo) {
  return withTx(async (db) => {
    const c = await findCase(db, caseNo, false); if (!c) return fail('Record not found.');
    const steps = (await db.query('select * from fms.step_log where case_no=$1 order by id', [c.no])).rows.map((r) => ({
      no: r.step_no, what: r.what, who: r.who, how: r.how, planned: fmtTs(toMs(r.planned)), actual: fmtTs(toMs(r.actual)),
      status: r.status, delay: r.delay_hrs == null ? '' : Number(r.delay_hrs), doneBy: r.done_by, remarks: r.remarks, waSent: r.wa_sent_at }));
    const payments = (await db.query('select * from fms.payments where order_no=$1 order by id', [c.no])).rows.map((r) => ({
      ts: fmtTs(toMs(r.ts)), step: r.step_no, date: ymdToDmy(r.pay_date), amount: Number(r.amount) || 0, mode: r.mode, by: r.recorded_by, note: r.remarks }));
    const history = (await db.query('select * from (select * from fms.data_history where case_no=$1 order by id desc limit 200) h order by id', [c.no])).rows.map((r) => ({
      ts: fmtTs(toMs(r.ts)), step: r.step_no, label: r.field_label, value: r.value, by: r.saved_by }));
    return { success: true, c, steps, payments, history };
  }, false);
}
function orderTotal(c) {
  for (const k of Object.keys(c.data)) if (/^order_total/.test(k) && num(c.data[k]) !== null) return num(c.data[k]);
  let t = 0; (Array.isArray(c.data.items) ? c.data.items : []).forEach((it) => { t += (Number(it.qty) || 0) * (Number(it.amount) || 0); });
  return t;
}
function getAccounts() {
  return cached('accounts', () => withTx(async (db) => {
    const paid = {}, list = {};
    (await db.query('select * from fms.payments order by id')).rows.forEach((r) => {
      paid[r.order_no] = (paid[r.order_no] || 0) + (Number(r.amount) || 0);
      (list[r.order_no] = list[r.order_no] || []).push({ date: ymdToDmy(r.pay_date), amount: Number(r.amount) || 0, mode: r.mode, by: r.recorded_by, step: r.step_no, note: r.remarks });
    });
    const rows = (await db.query("select * from fms.cases where fms in ('REG','PKG') order by created_at desc, case_no desc")).rows.map(caseObj).map((c) => {
      const total = orderTotal(c), p = paid[c.no] || 0;
      return { no: c.no, fms: c.fms, enqNo: c.linkedNo, customer: c.customer, phone: c.phone, status: c.status,
               curStep: c.curStep, curWhat: c.curWhat, total, paid: p, balance: Math.max(0, total - p), payments: list[c.no] || [] };
    });
    return { success: true, rows };
  }, false));
}
function refreshData() { bump(); return Promise.resolve({ success: true }); }

/**
 * The list of functions the page may call (anything else is refused).
 * ctx = {ip, device, appUrl} is added by the server, never by the page.
 */
const API = {
  getBoot, setAdminPin, saveStaff, saveHours, saveHolidays, saveFmsSetup, loadExampleSetup,
  createEnquiry, completeStep, createOrder, markLost, recordPayment, logWaSent, getWaMessage,
  getAllCases: (ctx) => getAllCases(), getCase, getAccounts: (ctx) => getAccounts(), refreshData: (ctx) => refreshData()
};

module.exports = { API, friendly,
  // exported for tests
  _: { addWork, workHoursBetween, makeCalendar, parseTs, fmtTs, validateValues, phone10, txt } };
