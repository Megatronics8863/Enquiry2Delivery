'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MEGATRONICS — Enquiry to Delivery + FMS   v3.0   (business logic)
 *
 *  Same screens as the old Apps Script app:
 *    Dashboard · Enquiry List (Quote / Follow Up / WA / Status / Order)
 *    Regular Orders · Package Orders (per item: In Store, To Order,
 *    Purchase Status, Stock ETA, Stock@Store, Delivery, Status)
 *    Accounts · Sales Data (CRM) · Daily Report · Export Excel
 *  plus FMS: My Tasks (every person's pending work with Planned time),
 *  Planned / Actual / Delay for every step, Setup of WHO/WHAT/WHEN/HOW.
 *
 *  Rules everywhere:
 *    • every save is ONE transaction (all or nothing) and one-at-a-time
 *    • nothing is ever deleted (the database blocks it); edits keep the
 *      old value in mgx.history; removed items are kept as inactive
 *    • every row has created / updated date-time
 *    • every input is checked here on the server
 *    • every action is written to mgx.action_log (name, IP, device)
 *    • every function returns {success:true|false, message|error}
 * ═══════════════════════════════════════════════════════════════════════
 */
const { withTx, withRead } = require('./db');
const L = require('./lib');
const E = require('./engine');
const IMS = require('./ims');
const IMP = require('./import');
const CALLS = require('./calls');
const { txt, num, fail } = L;

const ENQ_STATUSES = ['Enquiry', 'Quotation Sent', 'Ordered', 'Delivered', 'Lost Customer', 'Window Shopper', 'Service Call', 'Internal Call'];
/** Not customers to follow up: NO FMS (no Enquiry FMS steps, no Missed Call FMS) while an enquiry has one of these. */
const NO_FMS = ['Window Shopper', 'Service Call', 'Internal Call'];
const PURCHASE_STATUSES = ['To order', 'Ordered', 'Reached Store', 'Available at Store'];
const ORDER_STATUSES = ['Pending', 'In Progress', 'Delivered', 'Cancelled'];
// "finished" orders: not active any more (not in the order lists, Purchase, Dashboard open-order cards)
const ORDER_DONE = ['Delivered', 'Cancelled'];
const isDone = (st) => ORDER_DONE.indexOf(st) >= 0;
const NUMBERS = {
  ENQ: { prefix: 'ENQ', pad: 4, table: 'enquiries', col: 'enq_no' },
  REG: { prefix: 'REG-', pad: 4, table: 'orders', col: 'order_no' },
  PKG: { prefix: 'PKG-', pad: 4, table: 'orders', col: 'order_no' },
  QT:  { prefix: 'QT', pad: 3, table: 'quotations', col: 'quote_no' },
  PO:  { prefix: 'PO', pad: 4, table: 'purchase_orders', col: 'po_no' }     // PO0007, PO0008 … (start set by next_PO)
};

// ── SPEED: caches in server memory ───────────────────────────────────────
// CACHE  = finished list pages (cleared on every save, so nobody sees old data)
// BASE   = settings / staff / holidays / FMS steps (change only in Setup)
// STOCK  = product stock map (changes only on IMS refresh / product save)
let CACHE = {}, BASE = null, STOCK = null;
// VER changes on every save / new call → open screens see the change within ~3 s (listVersion)
let VER = Date.now();
const bump = () => { CACHE = {}; VER++; };
const clearSetup = () => { BASE = null; STOCK = null; CACHE = {}; VER++; };
// SVER changes only when a stock number really changed → open screens fetch the new stock within ~3 s
let SVER = Date.now();
const stockChanged = () => { STOCK = null; CACHE = {}; SVER++; };
async function cached(name, fn) {
  const c = CACHE[name];
  if (c && c.until > L.nowMs()) return c.res;
  const res = await fn();
  if (res && res.success) CACHE[name] = { res, until: L.nowMs() + 120000 };
  return res;
}
/** Run a save: transaction + one-at-a-time lock + cache clear on success. */
async function save(fn) {
  const r = await withTx(fn, true);
  if (r && r.success) bump();
  return r;
}
/** Setup saves also clear the settings / staff / steps cache. */
async function saveSetup(fn) {
  const r = await withTx(fn, true);
  if (r && r.success) clearSetup();
  return r;
}
const read = (fn) => withRead(fn);

/** Settings, holidays, staff, FMS steps + calendar. Kept in memory (5 min, cleared by any Setup save). */
async function base(db, fresh) {
  if (!fresh && BASE && BASE.until > L.nowMs()) return BASE.val;
  // side by side when reading (pool); one after another inside a save (a single connection)
  const isPool = typeof db.totalCount === 'number';
  const [st, hol, staff, steps] = isPool ? await Promise.all([L.settings(db), L.holidays(db), L.staffList(db), E.loadSteps(db)])
    : [await L.settings(db), await L.holidays(db), await L.staffList(db), await E.loadSteps(db)];
  const alias = {};
  try { (await db.query('select old_name, new_name from mgx.staff_alias')).rows.forEach((r) => { alias[r.old_name] = r.new_name; }); } catch (e) { /* table made on next start */ }
  const val = { st, hol, staff, steps, cal: L.makeCalendar(st, hol), alias };
  if (!fresh) BASE = { val, until: L.nowMs() + 5 * 60000 };
  return val;
}
async function nextNo(db, st, kind) {
  const n = NUMBERS[kind];
  const like = n.prefix + '%';
  const r = await db.query(`select coalesce(max(substring(${n.col} from '(\\d+)$')::bigint),0) m from mgx.${n.table} where ${n.col} like $1`, [like]);
  const next = Math.max(parseInt(st['next_' + kind], 10) || 1, (Number(r.rows[0].m) || 0) + 1);
  return n.prefix + String(next).padStart(n.pad, '0');
}
/** product name (lower case) → stock */
async function stockMap(db) {
  if (STOCK && STOCK.until > L.nowMs()) return STOCK.val;
  const m = {};
  (await db.query('select name_key, stock from mgx.products where active')).rows.forEach((r) => { m[r.name_key] = Number(r.stock) || 0; });
  STOCK = { val: m, until: L.nowMs() + 5 * 60000 };
  return m;
}
const stockOf = (m, name) => { const k = String(name || '').trim().toLowerCase(); return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; };

/** Check a list of product lines. Returns {ok, items, error}. */
function cleanItems(items, opts) {
  opts = opts || {};
  if (items === undefined || items === null) items = [];          // no products sent = empty list
  if (!Array.isArray(items)) return { ok: false, error: 'Items list is not valid.' };
  if (items.length > 100) return { ok: false, error: 'Max 100 items.' };
  const out = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const product = txt(it.product, 200); if (!product) continue;
    const qty = num(it.qty), amount = num(it.amount !== undefined ? it.amount : it.rate);
    if (qty === null || qty <= 0 || qty > 100000) return { ok: false, error: '"' + product + '": Qty must be more than 0.' };
    if (amount !== null && (amount < 0 || amount > 1e9)) return { ok: false, error: '"' + product + '": Amount is not valid.' };
    const gst = num(it.gst);
    if (gst !== null && (gst < 0 || gst > 28)) return { ok: false, error: '"' + product + '": GST % must be 0–28.' };
    const id = parseInt(it.id, 10);
    out.push({ id: id > 0 ? id : null, product, qty, amount: amount === null ? 0 : amount, gst: gst === null ? 18 : gst, notes: txt(it.notes, 300) });
  }
  if (opts.required && !out.length) return { ok: false, error: 'Add at least one product.' };
  return { ok: true, items: out };
}

// ═══════════════════════════════════════════════════════════════════════
//  START-UP DATA
// ═══════════════════════════════════════════════════════════════════════
function getBoot(ctx) {
  return read(async (db) => {
    const [b, tplRows] = await Promise.all([base(db),
      db.query("select id, name, items, source from mgx.quote_templates where active order by case when source='sheet' then 0 else 1 end, id")]);
    const pub = {}; Object.keys(b.st).forEach((k) => { if (k !== 'admin_pin_hash' && k !== 'nz_hook_token' && k !== 'ims_hook_token' && k !== 'enq_pass_hash') pub[k] = b.st[k]; });
    const triggers = {};
    Object.keys(E.FLOWS).forEach((f) => { triggers[f] = Object.keys(E.trigSet(f)).map((k) => ({ key: k, label: E.trigSet(f)[k].label })); });
    const templates = tplRows.rows.map((r) => ({ id: Number(r.id), name: r.name, items: r.items, source: r.source }));
    const holList = Object.keys(b.hol).sort().map((d) => ({ date: L.ymdToDmy(d), desc: b.hol[d] }));
    return { success: true, settings: pub, pinSet: !!b.st.admin_pin_hash, staff: b.staff, holidays: holList,
             lists: { platforms: L.listOf(b.st.platforms), priorities: L.listOf(b.st.priorities), paymentModes: L.listOf(b.st.payment_modes) },
             flows: E.FLOWS, triggers, steps: b.steps, templates, enqStatuses: ENQ_STATUSES, purchaseStatuses: PURCHASE_STATUSES,
             orderStatuses: ORDER_STATUSES, appUrl: ctx.appUrl || '', today: L.fmtDate(L.nowMs()),
             // who is signed in on this device (shown top right; every action is saved under this name)
             me: (() => { const x = L.REQ.getStore() || {}; return { name: x.user || '', admin: !!x.admin }; })() };
  });
}
/** Product names + stock for the autocomplete (IMS + every name used before). */
function getProducts() {
  return cached('products', () => read(async (db) => {
    // ONLY the IMS list (old typed names from enquiries are NOT offered any more).
    // Products typed in Setup by hand are used only when no IMS sheet is connected.
    const rows = (await db.query(`select name, stock, sku from mgx.products
                                  where active and (source = 'ims' or not exists (select 1 from mgx.products where active and source = 'ims'))
                                  order by name limit 20000`)).rows;
    return { success: true, products: rows.map((r) => ({ n: r.name, s: r.stock == null ? null : Number(r.stock), k: r.sku })) };
  }));
}
function refreshStock(ctx, user) {
  return IMS.syncIms(ctx, txt(user, 60)).then((r) => { clearSetup(); if (r && r.changed) stockChanged(); return r; });
}

// ═══════════════════════════════════════════════════════════════════════
//  ENQUIRIES
// ═══════════════════════════════════════════════════════════════════════
/**
 * Products: the dropdown offers the IMS list, but staff may also TYPE any other product.
 * A typed name that matches an IMS product (other capitals) is saved in the IMS spelling.
 * Nothing is ever written to the IMS sheet — typed products stay only on the enquiry / order.
 */
async function imsNames(db, items) {
  const names = (items || []).map((i) => String(i.product).trim().toLowerCase());
  if (!names.length) return items;
  const m = {}; (await db.query('select name_key, name from mgx.products where active and name_key = any($1::text[])', [names])).rows.forEach((r) => { m[r.name_key] = r.name; });
  return items.map((i) => Object.assign({}, i, { product: m[String(i.product).trim().toLowerCase()] || i.product }));
}

function checkEnquiry(p, b) {
  p = (p && typeof p === 'object') ? p : {};
  const e = {
    customer: txt(p.customer, 120), phone: L.phone10(p.phone), place: txt(p.place, 120),
    platform: txt(p.platform, 40), staff: txt(p.staff, 60), priority: txt(p.priority, 20),
    notes: txt(p.notes, 1000), addedBy: txt(p.addedBy, 60)
  };
  // Must fill: Customer Name, Mobile, Sales Platform, Staff Who Attended, Added By. (Place, items, priority, notes are optional.)
  if (!e.customer) return fail('Customer Name is required.');
  if (!e.phone) return fail('Phone Number must be a 10-digit mobile number.');
  if (!e.platform) return fail('Sales Platform is required.');
  if (L.listOf(b.st.platforms).indexOf(e.platform) < 0) return fail('Choose a Sales Platform from the list.');
  if (e.priority && L.listOf(b.st.priorities).indexOf(e.priority) < 0) return fail('Choose a Lead Priority from the list.');
  if (!e.staff || !b.staff.some((s) => s.name === e.staff)) return fail('Choose "Staff Who Attended" from the list.');
  if (!e.addedBy || !b.staff.some((s) => s.name === e.addedBy)) return fail('Choose "Added By" from the list.');
  const it = cleanItems(p.items, { required: false }); if (!it.ok) return fail(it.error);
  return { success: true, e, items: it.items };
}

function saveEnquiry(ctx, p, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const c = checkEnquiry(p, b); if (!c.success) return c;
    c.items = await imsNames(db, c.items);
    const e = c.e, enqNo = await nextNo(db, b.st, 'ENQ');
    await db.query(`insert into mgx.enquiries(enq_no, customer, phone, place, platform, staff, priority, notes, added_by, status, created_by, updated_by)
                    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Enquiry',$10,$10)`,
      [enqNo, e.customer, e.phone, e.place, e.platform, e.staff, e.priority, e.notes, e.addedBy, user]);
    let sl = 1;
    for (const it of c.items) {
      await db.query('insert into mgx.enquiry_items(enq_no, sl, product, qty, amount, notes) values ($1,$2,$3,$4,$5,$6)', [enqNo, sl++, it.product, it.qty, it.amount, it.notes]);
    }
    await E.event(db, enqNo, 'NEW_ENQUIRY', user);
    const wa = await E.startFlow(db, b, ctx, 'ENQ', enqNo, { enq_no: enqNo, customer: e.customer }, user);
    await L.log(db, ctx, 'NEW_ENQUIRY', enqNo + ' | ' + e.customer + ' | ' + e.phone + ' | ' + c.items.length + ' items', user);
    return { success: true, enqNo, message: 'Enquiry ' + enqNo + ' saved.' + (wa[0] ? ' Task sent to ' + wa[0].who + '.' : ''), wa };
  });
}

function updateEnquiry(ctx, enqNo, p, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    enqNo = txt(enqNo, 30);
    const old = (await db.query('select * from mgx.enquiries where enq_no=$1 for update', [enqNo])).rows[0];
    if (!old) return fail('Enquiry ' + enqNo + ' not found.');
    const c = checkEnquiry(p, b); if (!c.success) return c;
    c.items = await imsNames(db, c.items);
    const e = c.e;
    const map = { customer: 'customer', phone: 'phone', place: 'place', platform: 'platform', staff: 'staff', priority: 'priority', notes: 'notes', added_by: 'addedBy' };
    for (const col of Object.keys(map)) await L.hist(db, enqNo, col, old[col], e[map[col]], user);
    await db.query(`update mgx.enquiries set customer=$2, phone=$3, place=$4, platform=$5, staff=$6, priority=$7, notes=$8, added_by=$9,
                    updated_at=now(), updated_by=$10 where enq_no=$1`,
      [enqNo, e.customer, e.phone, e.place, e.platform, e.staff, e.priority, e.notes, e.addedBy, user]);
    // items: keep old lines as inactive, add the new list (never delete)
    const oldItems = (await db.query('select product, qty, amount, notes from mgx.enquiry_items where enq_no=$1 and active order by sl', [enqNo])).rows;
    const before = JSON.stringify(oldItems.map((i) => [i.product, Number(i.qty), Number(i.amount), i.notes]));
    const after = JSON.stringify(c.items.map((i) => [i.product, i.qty, i.amount, i.notes]));
    if (before !== after) {
      await db.query('update mgx.enquiry_items set active=false, updated_at=now() where enq_no=$1 and active', [enqNo]);
      let sl = 1;
      for (const it of c.items) await db.query('insert into mgx.enquiry_items(enq_no, sl, product, qty, amount, notes) values ($1,$2,$3,$4,$5,$6)', [enqNo, sl++, it.product, it.qty, it.amount, it.notes]);
      await L.hist(db, enqNo, 'items', before, after, user);
    }
    await db.query('update mgx.tasks set customer=$2 where ref_no=$1 or enq_no=$1', [enqNo, e.customer]);
    await L.log(db, ctx, 'EDIT_ENQUIRY', enqNo, user);
    return { success: true, message: enqNo + ' updated.' };
  });
}

/** Enquiry List rows (newest first) with items + stock, quoted?, follow-ups and current FMS task. */
// ═══════════════════════════════════════════════════════════════════
//  ENQUIRY LIST PASSWORD — the list shows TODAY only; the full list needs the password
//  (default 8863, changed in Setup → Admin PIN). Only a one-way hash is stored.
// ═══════════════════════════════════════════════════════════════════
const crypto = require('crypto');
const ENQ_TRIES = new Map(), ENQ_OK = new Map();
/** Is this the Enquiry List password? Wrong 5 times → blocked 10 minutes (per device / IP). Good answers remembered 10 min. */
async function enqPassOk(db, ctx, pass) {
  pass = String(pass == null ? '' : pass).slice(0, 40);
  const k = (ctx && ctx.ip) || '?', t = ENQ_TRIES.get(k);
  if (t && t.until > L.nowMs()) return fail('Too many wrong passwords. Try again after ' + Math.ceil((t.until - L.nowMs()) / 60000) + ' minutes.');
  const st = await L.settings(db);
  const h = st.enq_pass_hash || ENQ_DEFAULT_HASH;
  const key = crypto.createHash('sha256').update(pass + '|' + h).digest('hex');
  const c = ENQ_OK.get(key);
  if (c && c > L.nowMs()) return { success: true };
  if (!pass || !L.pinMatches(pass, h)) {
    const x = ENQ_TRIES.get(k) || { n: 0, until: 0 };
    x.n++; if (x.n >= 5) { x.until = L.nowMs() + 10 * 60000; x.n = 0; }
    ENQ_TRIES.set(k, x);
    await L.logNow(ctx, 'WRONG_ENQ_PASSWORD', 'Wrong Enquiry List password', L.sessionUser() || '');
    return fail('Wrong password.');
  }
  ENQ_TRIES.delete(k);
  ENQ_OK.set(key, L.nowMs() + 10 * 60000);
  return { success: true };
}
const ENQ_DEFAULT_HASH = L.hashPin('8863');

/**
 * Enquiry List. Without the password → only TODAY: enquiries recorded today + older ones whose customer called today.
 * With the right password → every enquiry (unlocked: true).
 */
async function getEnquiries(ctx, pass, refresh) {
  const all = await getAllEnquiries();
  if (!all.success) return all;
  let relocked = false;
  if (pass) {
    const c = await read((db) => enqPassOk(db, ctx, pass));
    if (c.success) {
      if (!refresh && ctx && ctx.ip) await L.logNow(ctx, 'ENQ_LIST_UNLOCKED', 'Full Enquiry List opened', L.sessionUser() || '').catch(() => {});
      return { success: true, rows: all.rows, unlocked: true, hidden: 0 };
    }
    if (!refresh) return c;                 // typed in the 🔓 box → show the error
    relocked = true;                        // automatic refresh with an old password (changed in Setup) → back to today only
  }
  const today = L.fmtDate(L.nowMs());
  const rows = all.rows.filter((r) => r.date === today || (r.calls && String(r.calls.last || '').slice(0, 10) === today));
  return { success: true, rows, unlocked: false, relocked, hidden: all.rows.length - rows.length, today };
}
/** Change the Enquiry List password (Admin PIN needed). */
function setEnqPassword(ctx, pin, newPass, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    newPass = String(newPass == null ? '' : newPass);
    if (!/^\S{4,20}$/.test(newPass)) return fail('Password must be 4 to 20 characters, no spaces.');
    await L.setSetting(db, 'enq_pass_hash', L.hashPin(newPass), user);
    ENQ_OK.clear();
    await L.log(db, ctx, 'ENQ_PASSWORD', 'Enquiry List password changed', user);
    return { success: true, message: 'Enquiry List password changed.' };
  });
}

function getAllEnquiries() {
  return cached('enquiries', () => read(async (db) => {
    // all 9 loads at the same time (one wait instead of nine)
    const [b, sm, qE, qI, qQ, qF, qW, qO, qT] = await Promise.all([base(db), stockMap(db),
      db.query('select * from mgx.enquiries order by created_at desc, enq_no desc'),
      db.query('select enq_no, product, qty, amount, notes from mgx.enquiry_items where active order by enq_no, sl'),
      db.query(`select q.enq_no, max(q.quote_no) q, max(q.created_at) last_at,
                       (select max(ev.ts) from mgx.events ev where ev.ref_no=q.enq_no and ev.kind='QUOTE_SENT') sent_at
                from mgx.quotations q group by q.enq_no`),
      db.query("select ref_no, count(*) n, max(ts) last from mgx.followups where kind='ENQ' group by ref_no"),
      db.query("select ref_no, count(*) n from mgx.wa_log where kind in ('CUST_WA','QUOTE_WA') group by ref_no"),
      db.query('select enq_no, order_no from mgx.orders order by order_no'),
      db.query("select * from mgx.tasks where flow in ('ENQ','CALL') and status='Pending' order by flow desc")]);
    const qC = await db.query(`select enq_no, count(*) n, count(*) filter (where direction='missed') missed, count(*) filter (where direction='inbound') incoming,
                                      count(*) filter (where direction='outbound') outgoing, count(*) filter (where direction='no_answer') noans, max(call_at) last,
                                      array_agg(distinct to_char(call_at at time zone 'Asia/Kolkata', 'DD-MM-YYYY')) days
                               from mgx.calls group by enq_no`);
    const calls = {}; qC.rows.forEach((r) => { const lm = L.toMs(r.last);
      calls[r.enq_no] = { n: Number(r.n), missed: Number(r.missed), incoming: Number(r.incoming), outgoing: Number(r.outgoing), noAnswer: Number(r.noans),
                          last: L.fmtTs(lm), lastMs: lm, lastTime: time12(lm), days: (r.days || []).slice(0, 400) }; });
    const enqs = qE.rows;
    const items = {}; qI.rows.forEach((r) => { (items[r.enq_no] = items[r.enq_no] || []).push({ product: r.product, qty: Number(r.qty), amount: Number(r.amount), notes: r.notes, stock: stockOf(sm, r.product) }); });
    // quote state: 'sent' (green Quoted) when Sent was pressed after the latest save, else 'draft' (orange)
    const quoted = {}, qState = {};
    qQ.rows.forEach((r) => { quoted[r.enq_no] = r.q; qState[r.enq_no] = r.sent_at && L.toMs(r.sent_at) >= L.toMs(r.last_at) ? 'sent' : 'draft'; });
    const fu = {}; qF.rows.forEach((r) => { fu[r.ref_no] = { n: Number(r.n), last: L.fmtTs(L.toMs(r.last)) }; });
    const wa = {}; qW.rows.forEach((r) => { wa[r.ref_no] = Number(r.n); });
    const orders = {}; qO.rows.forEach((r) => { (orders[r.enq_no] = orders[r.enq_no] || []).push(r.order_no); });
    const task = {}, callTask = {};
    qT.rows.forEach((r) => { if (r.flow === 'CALL') callTask[r.ref_no] = E.taskOut(b, r); else task[r.ref_no] = E.taskOut(b, r); });
    const rows = enqs.map((r) => {
      const atMs = L.toMs(r.created_at), c = calls[r.enq_no];
      return {
      enqNo: r.enq_no, date: L.ymdToDmy(r.enq_date),
      // enquiry time (Nodzo: time of the FIRST call; typed: time saved; old sheet: its time if it had one)
      time: time12(atMs), atMs,
      // latest activity = newest of enquiry time and last call → "Latest call first" order
      lastMs: Math.max(atMs || 0, (c && c.lastMs) || 0),
      customer: r.customer, phone: r.phone, place: r.place, platform: r.platform,
      staff: r.staff, priority: r.priority, notes: r.notes, addedBy: r.added_by, status: r.status, lostReason: r.lost_reason,
      note: r.list_note || '', noteBy: r.list_note_by || '', noteAt: r.list_note_at ? L.fmtTs(L.toMs(r.list_note_at)) : '',   // 📝 not-sales note
      items: items[r.enq_no] || [], quoteNo: quoted[r.enq_no] || '', quoteState: qState[r.enq_no] || '', followups: fu[r.enq_no] || { n: 0, last: '' },
      waCount: wa[r.enq_no] || 0, orders: orders[r.enq_no] || [], task: task[r.enq_no] || null,
      calls: c || null, callTask: callTask[r.enq_no] || null, fromNodzo: r.created_by === 'Nodzo'
    }; });
    rows.sort((a, b) => (b.lastMs - a.lastMs) || (a.enqNo < b.enqNo ? 1 : -1));     // newest call / enquiry on top
    return { success: true, rows };
  }));
}

/**
 * ONE-TIME (setting ai_fix_v2): items the app added from call summaries ("🤖 … check", not yet
 * cleared by staff) that the corrected matcher would NOT add from that enquiry's calls are switched
 * off (active=false — hidden, never deleted; history + action log written). Staff-checked items are not touched.
 */
async function fixAiItems(db) {
  const done = await db.query("select 1 from mgx.settings where key='ai_fix_v2'");
  if (done.rowCount) return;
  const AI = require('./aiitems');
  const rows = (await db.query("select id, enq_no, product, notes from mgx.enquiry_items where active and notes like '🤖%'")).rows;
  let off = 0;
  if (rows.length) {
    const prepared = AI.prepare((await db.query('select name from mgx.products where active')).rows);
    const enqs = Array.from(new Set(rows.map((r) => r.enq_no)));
    const keep = {};                                        // enq_no → {product lower: 1} the corrected matcher finds
    (await db.query("select enq_no, summary from mgx.calls where enq_no = any($1::text[]) and summary <> ''", [enqs])).rows.forEach((c) => {
      AI.findItems(c.summary, prepared).forEach((it) => { (keep[c.enq_no] = keep[c.enq_no] || {})[it.product.toLowerCase()] = 1; });
    });
    const byEnq = {};
    for (const r of rows) {
      if ((keep[r.enq_no] || {})[String(r.product).toLowerCase()]) continue;
      await db.query("update mgx.enquiry_items set active=false, updated_at=now(), notes=left(notes || ' · removed: wrong match from call summary', 300) where id=$1", [r.id]);
      await L.hist(db, r.enq_no, 'item', r.product, '(removed — wrong 🤖 match)', 'Update');
      (byEnq[r.enq_no] = byEnq[r.enq_no] || []).push(r.product); off++;
    }
    for (const enq of Object.keys(byEnq)) {
      await db.query("insert into mgx.action_log(action, details, user_name) values ('AI_ITEMS_FIX', $1, 'Update')", [enq + ' | removed wrong 🤖 items: ' + byEnq[enq].join(', ')]);
    }
  }
  await db.query("insert into mgx.settings(key, value, updated_by) values ('ai_fix_v2', $1, 'Update') on conflict (key) do nothing", ['done: ' + off + ' wrong items hidden']);
  if (off) console.log('[ai] clean-up: ' + off + ' wrong 🤖 items hidden');
}

/**
 * Enquiry FMS starts again from the first step not yet done (status back to Enquiry, or 📝 note cleared).
 * Not for enquiries recorded before "FMS from", with a 📝 note, or that already have an open step.
 */
async function reopenEnqFms(db, b, ctx, e, user) {
  const enqNo = e.enq_no;
  if ((await db.query("select 1 from mgx.tasks where flow='ENQ' and ref_no=$1 and status='Pending'", [enqNo])).rowCount) return [];
  const cur = (await db.query("select coalesce(list_note,'') n from mgx.enquiries where enq_no=$1", [enqNo])).rows[0];
  if (cur && cur.n) return [];
  const last = (await db.query("select max(step_no) m from mgx.tasks where flow='ENQ' and ref_no=$1 and status in ('Done','Done (auto)')", [enqNo])).rows[0].m || 0;
  const fmsFrom = L.fmsFromMs(b.st);                                  // recorded before "FMS from" → stays without FMS
  if (!(b.steps.ENQ.length > last) || (fmsFrom && L.toMs(e.created_at) < fmsFrom)) return [];
  await db.query("insert into mgx.events(ref_no, kind, done_by) values ($1,'REOPEN',$2)", [enqNo, user]);
  const afterId = Number((await db.query('select max(id) m from mgx.events')).rows[0].m);
  const st = b.steps.ENQ[last];
  const r = await db.query(`insert into mgx.tasks(flow, ref_no, enq_no, customer, step_no, total_steps, what, who, how, trigger, planned, status, after_event_id)
                            values ('ENQ',$1,$1,$2,$3,$4,$5,$6,$7,$8,$9,'Pending',$10) returning *`,
    [enqNo, e.customer, last + 1, b.steps.ENQ.length, st.what, st.who, st.how, st.trigger, new Date(L.addWork(b.cal, L.nowMs(), st.when, st.unit)), afterId]);
  return [E.waFor(b, ctx, r.rows[0])];
}

/**
 * 📝 Note in the Enquiry List (Items & Stock column) — for calls / visits that are NOT an enquiry or sale.
 * Note written  → every open Enquiry FMS + Missed Call FMS step of this enquiry is Closed, and no new ones come.
 * Note cleared  → Enquiry FMS starts again (if the enquiry is still open).
 * The old note is kept in the history.
 */
function setEnquiryNote(ctx, enqNo, note, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    enqNo = txt(enqNo, 30).toUpperCase();
    note = txt(note, 300);
    const e = (await db.query('select * from mgx.enquiries where enq_no=$1 for update', [enqNo])).rows[0];
    if (!e) return fail('Enquiry ' + enqNo + ' not found.');
    const old = e.list_note || '';
    if (old === note) return { success: true, message: 'Note unchanged.' };
    await db.query('update mgx.enquiries set list_note=$2, list_note_by=$3, list_note_at=now(), updated_at=now(), updated_by=$3 where enq_no=$1', [enqNo, note, user]);
    await L.hist(db, enqNo, 'note', old, note, user);
    let closed = 0, wa = [];
    if (note) {
      const before = Number((await db.query("select count(*) n from mgx.tasks where ref_no=$1 and flow in ('ENQ','CALL') and status='Pending'", [enqNo])).rows[0].n);
      await E.closeOpen(db, b, 'ENQ', enqNo, user, 'Note (not an enquiry / sale): ' + note);
      await E.closeOpen(db, b, 'CALL', enqNo, user, 'Note (not an enquiry / sale): ' + note);
      closed = before;
    } else if (['Enquiry', 'Quotation Sent'].indexOf(e.status) >= 0) {
      wa = await reopenEnqFms(db, b, ctx, Object.assign({}, e, { list_note: '' }), user);
    }
    await L.log(db, ctx, note ? 'ENQ_NOTE' : 'ENQ_NOTE_CLEARED', enqNo + (note ? ' | ' + note : '') + (closed ? ' | ' + closed + ' FMS step(s) closed' : ''), user);
    return { success: true, message: note ? 'Note saved — no FMS for ' + enqNo + (closed ? ' (' + closed + ' open step' + (closed === 1 ? '' : 's') + ' closed)' : '') + '.'
                                         : 'Note removed — ' + enqNo + (wa.length ? ' is back in the Enquiry FMS.' : '.'), wa };
  });
}

/** epoch ms → "01:05 PM" (IST). '' when there is no real time (old-sheet rows saved at 00:00). */
function time12(ms) {
  if (ms == null || isNaN(ms)) return '';
  const t = L.fmtTs(ms).slice(11);                     // "HH:mm" in IST
  if (t === '00:00') return '';
  let h = Number(t.slice(0, 2)); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return String(h).padStart(2, '0') + ':' + t.slice(3) + ' ' + ap;
}

/** One enquiry with everything: items, quotations, follow-ups, orders, FMS timeline, change history. */
function getEnquiry(ctx, enqNo) {
  return read(async (db) => {
    enqNo = txt(enqNo, 30);
    // refs = the enquiry + its orders (sub-query), so everything loads at the same time
    const refs = "(select $1::text union all select order_no from mgx.orders where enq_no=$1)";
    const [b, sm, qE, qI, qQ, qF, qO, qT, qH, qC] = await Promise.all([base(db), stockMap(db),
      db.query('select * from mgx.enquiries where enq_no=$1', [enqNo]),
      db.query('select product, qty, amount, notes from mgx.enquiry_items where enq_no=$1 and active order by sl', [enqNo]),
      db.query('select quote_no, items, total, created_at, created_by from mgx.quotations where enq_no=$1 order by id', [enqNo]),
      db.query('select * from mgx.followups where ref_no=$1 order by id', [enqNo]),
      db.query('select order_no, order_type, status from mgx.orders where enq_no=$1 order by order_no', [enqNo]),
      db.query('select * from mgx.tasks where ref_no in ' + refs + ' order by id', [enqNo]),
      db.query('select * from mgx.history where ref_no in ' + refs + ' order by id desc limit 100', [enqNo]),
      db.query('select * from mgx.calls where enq_no=$1 order by call_at desc limit 300', [enqNo])]);
    const e = qE.rows[0];
    if (!e) return fail('Enquiry ' + enqNo + ' not found.');
    const items = qI.rows.map((r) => ({ product: r.product, qty: Number(r.qty), amount: Number(r.amount), notes: r.notes, stock: stockOf(sm, r.product) }));
    const quotes = qQ.rows.map((r) => ({ quoteNo: r.quote_no, items: r.items, total: Number(r.total), at: L.fmtTs(L.toMs(r.created_at)), by: r.created_by }));
    const followups = qF.rows.map(fuOut);
    const orders = qO.rows.map((r) => ({ orderNo: r.order_no, type: r.order_type, status: r.status }));
    const tasks = qT.rows.map((r) => E.taskOut(b, r));
    const history = qH.rows.map((r) => ({ at: L.fmtTs(L.toMs(r.ts)), ref: r.ref_no, field: r.field, old: r.old_value, now: r.new_value, by: r.changed_by }));
    const calls = qC.rows.map((r) => callOut(r, b));
    return { success: true, enq: {
      enqNo: e.enq_no, date: L.ymdToDmy(e.enq_date), customer: e.customer, phone: e.phone, place: e.place, platform: e.platform,
      staff: e.staff, priority: e.priority, notes: e.notes, addedBy: e.added_by, status: e.status, lostReason: e.lost_reason,
      createdAt: L.fmtTs(L.toMs(e.created_at)), createdBy: e.created_by, updatedAt: L.fmtTs(L.toMs(e.updated_at)), updatedBy: e.updated_by
    }, items, quotes, followups, orders, tasks, history, calls };
  });
}
function callOut(r, b) {
  const al = (b && b.alias) || {};
  return { id: r.call_id, at: L.fmtTs(L.toMs(r.call_at)), direction: r.direction, dirLabel: CALLS.DIR_LABEL[r.direction] || r.direction,
           duration: r.duration_sec, agent: r.agent, staff: al[r.staff] || r.staff, status: r.call_status, type: r.call_type, ai: r.ai_score, lead: r.lead_score,
           sentiment: r.sentiment, summary: r.summary, name: r.customer_name };
}
function fuOut(r) {
  return { id: Number(r.id), kind: r.kind, ref: r.ref_no, type: r.fu_type, notes: r.notes, nextDate: r.next_date ? L.ymdToDmy(r.next_date) : '',
           rating: r.rating, by: r.done_by, at: L.fmtTs(L.toMs(r.ts)) };
}

/** Returning customer: earlier enquiries with the same phone. */
function customerHistory(ctx, phone) {
  return read(async (db) => {
    const p = L.phone10(phone); if (!p) return { success: true, rows: [] };
    const rows = (await db.query(`select e.enq_no, e.enq_date, e.customer, e.status, e.staff, e.notes,
             coalesce((select string_agg(i.product || ' x' || i.qty, ', ' order by i.sl) from mgx.enquiry_items i where i.enq_no=e.enq_no and i.active),'') items,
             coalesce((select sum(i.qty*i.amount) from mgx.enquiry_items i where i.enq_no=e.enq_no and i.active),0) total
           from mgx.enquiries e where e.phone=$1 order by e.created_at desc limit 20`, [p])).rows;
    return { success: true, rows: rows.map((r) => ({ enqNo: r.enq_no, date: L.ymdToDmy(r.enq_date), customer: r.customer, status: r.status, staff: r.staff,
                                                    notes: String(r.notes || '').slice(0, 300), items: r.items, total: Number(r.total) })) };
  });
}

/** Status dropdown: Enquiry / Quotation Sent / Lost Customer (Ordered + Delivered come from orders). */
function setEnquiryStatus(ctx, enqNo, status, reason, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    enqNo = txt(enqNo, 30); status = txt(status, 30);
    if (['Enquiry', 'Quotation Sent', 'Lost Customer'].concat(NO_FMS).indexOf(status) < 0) return fail('Use the Order button for Ordered; Delivered is set from the order.');
    const e = (await db.query('select * from mgx.enquiries where enq_no=$1 for update', [enqNo])).rows[0];
    if (!e) return fail('Enquiry not found.');
    if (e.status === status) return { success: true, message: 'No change.' };
    if (['Ordered', 'Delivered'].indexOf(e.status) >= 0) return fail(enqNo + ' is already ' + e.status + ' — status can not go back.');
    reason = txt(reason, 300);
    if (status === 'Lost Customer' && !reason) return fail('Enter the reason the customer was lost.');
    await L.hist(db, enqNo, 'status', e.status, status, user);
    await db.query('update mgx.enquiries set status=$2, lost_reason=case when $2=\'Lost Customer\' then $3 else lost_reason end, updated_at=now(), updated_by=$4 where enq_no=$1',
      [enqNo, status, reason, user]);
    await E.event(db, enqNo, 'STATUS:' + status, user);
    let wa = [];
    if (status === 'Lost Customer') {
      wa = await E.advance(db, b, ctx, 'ENQ', enqNo, user);
      await E.closeOpen(db, b, 'ENQ', enqNo, user, 'Customer lost: ' + reason);
      wa = [];
    } else if (NO_FMS.indexOf(status) >= 0) {
      // Window Shopper / Service Call / Internal Call → every open Enquiry FMS + Missed Call FMS step is closed
      await E.closeOpen(db, b, 'ENQ', enqNo, user, 'Status: ' + status + ' (no FMS)');
      await E.closeOpen(db, b, 'CALL', enqNo, user, 'Status: ' + status + ' (no FMS)');
    } else if (e.status === 'Lost Customer' || NO_FMS.indexOf(e.status) >= 0) {
      wa = await reopenEnqFms(db, b, ctx, e, user);
    } else {
      wa = await E.advance(db, b, ctx, 'ENQ', enqNo, user);
    }
    await L.log(db, ctx, 'ENQ_STATUS', enqNo + ' → ' + status + (reason ? ' | ' + reason : ''), user);
    return { success: true, message: enqNo + ' → ' + status, wa };
  });
}

function saveFollowUp(ctx, enqNo, p, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    enqNo = txt(enqNo, 30); p = (p && typeof p === 'object') ? p : {};
    const e = (await db.query('select enq_no, status from mgx.enquiries where enq_no=$1', [enqNo])).rows[0];
    if (!e) return fail('Enquiry not found.');
    const type = txt(p.type, 20) || 'Call', notes = txt(p.notes, 500);
    if (['Call', 'WhatsApp', 'Visit', 'Email'].indexOf(type) < 0) return fail('Choose the follow-up type.');
    if (!notes) return fail('Remarks / Notes are required.');
    let next = null;
    if (txt(p.nextDate, 20)) { next = L.toYmd(p.nextDate); if (!next) return fail('Next follow-up date is not valid.'); }
    await db.query("insert into mgx.followups(kind, ref_no, enq_no, fu_type, notes, next_date, done_by) values ('ENQ',$1,$1,$2,$3,$4,$5)", [enqNo, type, notes, next, user]);
    await E.event(db, enqNo, 'FOLLOWUP', user);
    const wa = await E.advance(db, b, ctx, 'ENQ', enqNo, user);
    await L.log(db, ctx, 'FOLLOW_UP', enqNo + ' | ' + type + ' | ' + notes.slice(0, 100), user);
    return { success: true, message: 'Follow up saved for ' + enqNo + '.', wa };
  });
}
function getFollowUps(ctx, refNo) {
  return read(async (db) => ({ success: true, rows: (await db.query('select * from mgx.followups where ref_no=$1 order by id desc', [txt(refNo, 30)])).rows.map(fuOut) }));
}

// ═══════════════════════════════════════════════════════════════════════
//  QUOTATION
// ═══════════════════════════════════════════════════════════════════════
function getQuoteData(ctx, enqNo) {
  return read(async (db) => {
    enqNo = txt(enqNo, 30).toUpperCase();
    const [sm, qE, qL, qI] = await Promise.all([stockMap(db),
      db.query('select * from mgx.enquiries where enq_no=$1', [enqNo]),
      db.query(`select quote_no, items, total, created_at, coalesce((select a.new_name from mgx.staff_alias a where a.old_name=q.sales_head), q.sales_head) sales_head
                from mgx.quotations q where enq_no=$1 order by id desc limit 1`, [enqNo]),
      db.query('select product, qty, amount, notes, created_at from mgx.enquiry_items where enq_no=$1 and active order by sl', [enqNo])]);
    const e = qE.rows[0];
    if (!e) return fail('Enquiry ' + enqNo + ' not found.');
    const last = qL.rows[0];
    const sent = last ? await quoteSentAt(db, enqNo, last.created_at) : null;
    // GST of the same product in the last quotation is kept
    const gstOf = {}; ((last && last.items) || []).forEach((l) => { gstOf[String(l.product).toLowerCase()] = l.gst; });
    const items = qI.rows
      .map((r) => ({ product: r.product, qty: Number(r.qty), rate: Number(r.amount), gst: gstOf[String(r.product).toLowerCase()] != null ? gstOf[String(r.product).toLowerCase()] : 18,
                     notes: r.notes, stock: stockOf(sm, r.product) }));
    // Enquiry items changed AFTER the last quotation (Edit Enquiry) → the quotation shows the new items
    const itemsAt = qI.rows.length ? Math.max.apply(null, qI.rows.map((r) => L.toMs(r.created_at))) : 0;
    const useEnq = !last || (qI.rows.length && itemsAt > L.toMs(last.created_at));
    return { success: true, enq: { enqNo: e.enq_no, customer: e.customer, phone: e.phone, place: e.place, status: e.status, staff: e.staff },
             items: useEnq ? items : last.items, fromLast: !useEnq,      // true = the lines shown ARE the last saved quotation
             lastQuote: last ? { quoteNo: last.quote_no, total: Number(last.total), at: L.fmtDate(L.toMs(last.created_at)), salesHead: last.sales_head,
                                       sent: !!sent, sentAt: sent ? L.fmtTs(L.toMs(sent)) : '' } : null };
  });
}
function saveQuotation(ctx, enqNo, items, user, salesHead) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    enqNo = txt(enqNo, 30).toUpperCase();
    const e = (await db.query('select * from mgx.enquiries where enq_no=$1 for update', [enqNo])).rows[0];
    if (!e) return fail('Enquiry ' + enqNo + ' not found.');
    if (e.status === 'Lost Customer') return fail(enqNo + ' is marked Lost. Change the status first.');
    const c = cleanItems(items, { required: true }); if (!c.ok) return fail(c.error);
    const head = txt(salesHead, 60);
    if (head && !b.staff.some((x) => x.name === head)) return fail('Choose the Sales Head from the staff list.');
    const lines = c.items.map((i, k) => ({ sl: k + 1, product: i.product, qty: i.qty, gst: i.gst, rate: i.amount, net: L.money(i.qty * i.amount), notes: i.notes }));
    const total = L.money(lines.reduce((t, i) => t + i.net, 0));
    const quoteNo = await nextNo(db, b.st, 'QT');
    await db.query('insert into mgx.quotations(quote_no, enq_no, items, total, created_by, sales_head) values ($1,$2,$3,$4,$5,$6)', [quoteNo, enqNo, JSON.stringify(lines), total, user, head]);
    // The enquiry's "Items & Stock" follow the saved quotation (product, qty, rate, notes).
    // Old lines are kept (inactive) and the change is written in the history — never deleted.
    if (['Ordered', 'Delivered'].indexOf(e.status) < 0) {
      const oldItems = (await db.query('select product, qty, amount, notes from mgx.enquiry_items where enq_no=$1 and active order by sl', [enqNo])).rows;
      const before = JSON.stringify(oldItems.map((i) => [i.product, Number(i.qty), Number(i.amount), i.notes]));
      const after = JSON.stringify(lines.map((i) => [i.product, i.qty, i.rate, i.notes]));
      if (before !== after) {
        await db.query('update mgx.enquiry_items set active=false, updated_at=now() where enq_no=$1 and active', [enqNo]);
        for (const l of lines) await db.query('insert into mgx.enquiry_items(enq_no, sl, product, qty, amount, notes) values ($1,$2,$3,$4,$5,$6)', [enqNo, l.sl, l.product, l.qty, l.rate, l.notes]);
        await L.hist(db, enqNo, 'items', before, after + ' (from ' + quoteNo + ')', user);
      }
    }
    // Saved = DRAFT (orange in the list). Status changes to "Quotation Sent" only with the ✅ Sent button.
    await E.event(db, enqNo, 'QUOTE', user);
    const wa = await E.advance(db, b, ctx, 'ENQ', enqNo, user);
    await L.log(db, ctx, 'QUOTATION', quoteNo + ' | ' + enqNo + ' | Rs ' + total, user);
    return { success: true, quoteNo, total, salesHead: head, date: L.fmtDate(L.nowMs()), message: 'Quotation ' + quoteNo + ' saved as draft (₹' + total + '). Press ✅ Sent after sending it to the customer.', wa };
  });
}

/** Time the LATEST quotation was marked Sent (a Sent before a newer save does not count), or null. */
async function quoteSentAt(db, enqNo, lastQuoteAt) {
  const r = await db.query("select max(ts) t from mgx.events where ref_no=$1 and kind='QUOTE_SENT' and ts >= $2", [enqNo, lastQuoteAt]);
  return r.rows[0] && r.rows[0].t ? r.rows[0].t : null;
}

/**
 * ✅ Sent button in the Quotation: the latest saved quotation was sent to the customer.
 * → green "Quoted" in the list, status Enquiry → Quotation Sent, FMS step "Send quotation" done.
 */
function markQuoteSent(ctx, enqNo, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    enqNo = txt(enqNo, 30).toUpperCase();
    const e = (await db.query('select * from mgx.enquiries where enq_no=$1 for update', [enqNo])).rows[0];
    if (!e) return fail('Enquiry ' + enqNo + ' not found.');
    if (e.status === 'Lost Customer') return fail(enqNo + ' is marked Lost. Change the status first.');
    const q = (await db.query('select quote_no, created_at from mgx.quotations where enq_no=$1 order by id desc limit 1', [enqNo])).rows[0];
    if (!q) return fail('Save the quotation first, then press Sent.');
    const was = await quoteSentAt(db, enqNo, q.created_at);
    if (was) return { success: true, quoteNo: q.quote_no, sentAt: L.fmtTs(L.toMs(was)), message: 'Quotation ' + q.quote_no + ' was already marked Sent (' + L.fmtTs(L.toMs(was)) + ').' };
    if (e.status === 'Enquiry') {
      await db.query("update mgx.enquiries set status='Quotation Sent', updated_at=now(), updated_by=$2 where enq_no=$1", [enqNo, user]);
      await L.hist(db, enqNo, 'status', e.status, 'Quotation Sent', user);
    }
    await E.event(db, enqNo, 'QUOTE_SENT', user);
    const wa = await E.advance(db, b, ctx, 'ENQ', enqNo, user);
    await L.log(db, ctx, 'QUOTE_SENT', q.quote_no + ' | ' + enqNo, user);
    return { success: true, quoteNo: q.quote_no, sentAt: L.fmtTs(L.nowMs()), message: 'Quotation ' + q.quote_no + ' marked Sent ✅', wa };
  });
}

// ═══════════════════════════════════════════════════════════════════════
//  ORDERS
// ═══════════════════════════════════════════════════════════════════════
/** "Order" button: Regular or Package order from an enquiry (items from the last quotation, else the enquiry). */
function createOrder(ctx, enqNo, type, user) {
  return save(async (db) => {
    const b = await base(db), sm = await stockMap(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    enqNo = txt(enqNo, 30);
    // "Delivered" = the customer takes the goods now: a Regular order that is Delivered at once
    const direct = type === 'Delivered';
    if (direct) type = 'Regular';
    if (type !== 'Regular' && type !== 'Package') return fail('Choose Regular, Package or Delivered.');
    const e = (await db.query('select * from mgx.enquiries where enq_no=$1 for update', [enqNo])).rows[0];
    if (!e) return fail('Enquiry not found.');
    if (e.status === 'Lost Customer') return fail(enqNo + ' is marked Lost. Change the status first.');
    const flow = type === 'Regular' ? 'REG' : 'PKG';
    const q = (await db.query('select items from mgx.quotations where enq_no=$1 order by id desc limit 1', [enqNo])).rows[0];
    const src = q ? q.items.map((i) => ({ product: i.product, qty: i.qty, amount: i.rate })) :
      (await db.query('select product, qty, amount from mgx.enquiry_items where enq_no=$1 and active order by sl', [enqNo])).rows;
    const c = cleanItems(src, { required: true }); if (!c.ok) return fail('Enquiry items: ' + c.error);
    const orderNo = await nextNo(db, b.st, flow);
    await db.query(`insert into mgx.orders(order_no, enq_no, order_type, customer, phone, place, staff, created_by, updated_by)
                    values ($1,$2,$3,$4,$5,$6,$7,$8,$8)`, [orderNo, enqNo, type, e.customer, e.phone, e.place, e.staff, user]);
    let sl = 1;
    for (const it of c.items) {
      const stock = stockOf(sm, it.product) || 0;
      // delivered now → everything was given from the store, nothing to order
      const inStore = direct ? it.qty : Math.max(0, Math.min(stock, it.qty)), toOrder = Math.max(0, it.qty - inStore);
      await db.query(`insert into mgx.order_items(order_no, sl, product, qty, amount, in_store, to_order, purchase_status, updated_by, checked_at)
                      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [orderNo, sl++, it.product, it.qty, it.amount, inStore, toOrder, toOrder > 0 ? 'To order' : 'Available at Store', user, direct ? new Date() : null]);
    }
    if (e.status !== 'Ordered' && e.status !== 'Delivered') {
      await db.query("update mgx.enquiries set status='Ordered', updated_at=now(), updated_by=$2 where enq_no=$1", [enqNo, user]);
      await L.hist(db, enqNo, 'status', e.status, 'Ordered', user);
    }
    await E.event(db, enqNo, 'ORDER_CREATED', user);
    let wa = await E.advance(db, b, ctx, 'ENQ', enqNo, user);
    await E.closeOpen(db, b, 'ENQ', enqNo, user, 'Enquiry ordered (' + orderNo + ')');
    wa = (await E.startFlow(db, b, ctx, flow, orderNo, { enq_no: enqNo, customer: e.customer }, user));
    await L.log(db, ctx, 'NEW_ORDER', orderNo + ' | ' + (direct ? 'Delivered at once' : type) + ' | from ' + enqNo, user);
    if (direct) {
      const o = (await db.query('select * from mgx.orders where order_no=$1', [orderNo])).rows[0];
      wa = wa.concat(await markDelivered(db, b, ctx, o, user));
      await L.log(db, ctx, 'ORDER_UPDATE', orderNo + ' | status = Delivered (at once)', user);
      // only still-pending tasks need a WhatsApp
      const ids = (await db.query("select id from mgx.tasks where ref_no=$1 and status='Pending'", [orderNo])).rows.map((r) => Number(r.id));
      wa = wa.filter((w) => !w || !w.taskId || ids.indexOf(Number(w.taskId)) >= 0);
      return { success: true, orderNo, delivered: true, message: '✅ ' + orderNo + ' created and marked Delivered. Enter the payment in Accounts.', wa };
    }
    return { success: true, orderNo, message: type + ' order ' + orderNo + ' created from ' + enqNo + '.', wa };
  });
}

function itemOut(r, sm) {
  return { id: Number(r.id), sl: r.sl, product: r.product, qty: Number(r.qty), amount: Number(r.amount), inStore: Number(r.in_store), toOrder: Number(r.to_order),
           purchaseStatus: r.purchase_status, eta: r.stock_eta ? L.ymdToDmy(r.stock_eta) : '', poNo: r.po_no || '', stockAtStore: r.stock_at_store, checked: !!r.checked_at,
           stock: sm ? stockOf(sm, r.product) : null };
}
/** Orders of one type (Regular / Package). Delivered ones only when asked. */
function getOrders(ctx, type, withDelivered) {
  return cached('orders_' + type + (withDelivered ? '_all' : ''), () => read(async (db) => {
    if (type !== 'Regular' && type !== 'Package') return fail('Unknown order type.');
    const cond = withDelivered ? '' : " and o.status not in ('Delivered','Cancelled')";
    const [b, sm, qO, qI, qT] = await Promise.all([base(db), stockMap(db),
      db.query('select o.* from mgx.orders o where o.order_type=$1' + cond + ' order by o.created_at desc, o.order_no desc', [type]),
      db.query('select i.* from mgx.order_items i join mgx.orders o on o.order_no=i.order_no where o.order_type=$1' + cond + ' and i.active order by i.order_no, i.sl', [type]),
      db.query("select t.* from mgx.tasks t join mgx.orders o on o.order_no=t.ref_no where o.order_type=$1" + cond + " and t.status='Pending' and t.flow in ('REG','PKG')", [type])]);
    const orders = qO.rows;
    const items = {}; qI.rows.forEach((r) => { (items[r.order_no] = items[r.order_no] || []).push(itemOut(r, sm)); });
    const task = {}; qT.rows.forEach((r) => { task[r.ref_no] = E.taskOut(b, r); });
    return { success: true, rows: orders.map((o) => orderOut(o, items[o.order_no] || [], task[o.order_no] || null)) };
  }));
}
function orderOut(o, items, task) {
  return { orderNo: o.order_no, enqNo: o.enq_no, type: o.order_type, date: L.ymdToDmy(o.order_date), customer: o.customer, phone: o.phone, place: o.place,
           staff: o.staff, status: o.status, deliveryDate: o.delivery_date ? L.ymdToDmy(o.delivery_date) : '', deliveredAt: L.fmtTs(L.toMs(o.delivered_at)),
           items, total: L.money(items.reduce((t, i) => t + i.qty * i.amount, 0)), task };
}

/** Change one item field from the Regular / Package Orders grid. */
function updateOrderItem(ctx, itemId, field, value, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const it = (await db.query('select i.*, o.order_type, o.status as ostatus from mgx.order_items i join mgx.orders o on o.order_no=i.order_no where i.id=$1 and i.active for update', [parseInt(itemId, 10) || 0])).rows[0];
    if (!it) return fail('Item not found — refresh the page.');
    if (isDone(it.ostatus)) return fail(it.order_no + ' is already ' + it.ostatus + '.');
    const cols = { inStore: 'in_store', toOrder: 'to_order', purchaseStatus: 'purchase_status', eta: 'stock_eta', stockAtStore: 'stock_at_store' };
    const col = cols[field]; if (!col) return fail('This field can not be changed here.');
    let v;
    if (field === 'inStore' || field === 'toOrder') {
      v = num(value); if (v === null || v < 0 || v > 100000) return fail('Enter a number (0 or more).');
      if (v > Number(it.qty)) return fail('Can not be more than the Qty (' + Number(it.qty) + ').');
    } else if (field === 'purchaseStatus') {
      v = txt(value, 30); if (PURCHASE_STATUSES.indexOf(v) < 0) return fail('Choose a Purchase Status from the list.');
    } else if (field === 'eta') {
      if (!txt(value, 20)) v = null; else { v = L.toYmd(value); if (!v) return fail('Stock ETA must be a date.'); }
    } else v = txt(value, 100);
    const oldV = field === 'eta' ? (it.stock_eta || '') : it[col];
    await L.hist(db, it.order_no, it.product + ' · ' + field, oldV, v == null ? '' : v, user);
    let sql = `update mgx.order_items set ${col}=$2, updated_at=now(), updated_by=$3`;
    if (field === 'inStore') sql += ', to_order=greatest(0, qty - $2::numeric), checked_at=coalesce(checked_at, now())';
    if (field === 'toOrder' || field === 'purchaseStatus') sql += ', checked_at=coalesce(checked_at, now())';
    await db.query(sql + ' where id=$1', [it.id, v, user]);
    // keep Purchase Status in line with To Order: something to buy → "To order"; nothing to buy → "Available at Store"
    if (field === 'inStore' || field === 'toOrder') {
      const fix = await db.query(`update mgx.order_items set purchase_status = case
                                    when to_order > 0 and purchase_status = 'Available at Store' then 'To order'
                                    when to_order = 0 and purchase_status = 'To order' then 'Available at Store'
                                    else purchase_status end
                                  where id=$1 returning purchase_status`, [it.id]);
      if (fix.rows[0].purchase_status !== it.purchase_status) await L.hist(db, it.order_no, it.product + ' · purchaseStatus', it.purchase_status, fix.rows[0].purchase_status, user);
    }
    if (it.ostatus === 'Pending') await db.query("update mgx.orders set status='In Progress', updated_at=now(), updated_by=$2 where order_no=$1", [it.order_no, user]);
    const wa = await E.advance(db, b, ctx, it.order_type === 'Regular' ? 'REG' : 'PKG', it.order_no, user);
    await L.log(db, ctx, 'ORDER_ITEM', it.order_no + ' | ' + it.product + ' | ' + field + ' = ' + (v == null ? '' : v), user);
    return { success: true, message: it.order_no + ': ' + it.product + ' updated.', wa };
  });
}
// ═══════════════════════════════════════════════════════════════════
//  PURCHASE — every "To order" item of open Regular + Package orders → Purchase Order (PO)
// ═══════════════════════════════════════════════════════════════════
/** One saved PO for the screen / PDF. */
function poOut(r) {
  const items = Array.isArray(r.items) ? r.items : [];
  return { poNo: r.po_no, vendor: r.vendor, address: r.address, phone: r.phone, date: L.ymdToDmy(L.toYmd(r.po_date)),
           bookingDate: L.ymdToDmy(L.toYmd(r.booking_date)), expectedDate: L.ymdToDmy(L.toYmd(r.expected_date)),
           lines: items, total: Number(r.total), by: r.created_by, at: L.fmtTs(L.toMs(r.created_at)) };
}

/** Purchase screen: items still "To order" + POs made + vendors used before (for auto-fill). */
function getPurchase() {
  return cached('purchase', () => read(async (db) => {
    const [b, qI, qP, qV] = await Promise.all([base(db),
      db.query(`select i.id, i.order_no, i.product, i.qty, i.to_order, o.order_type, o.customer, o.order_date, o.staff, o.enq_no
                from mgx.order_items i join mgx.orders o on o.order_no = i.order_no
                where i.active and o.status not in ('Delivered','Cancelled') and i.purchase_status = 'To order' and i.to_order > 0
                order by o.order_date, o.order_no, i.sl`),
      db.query('select * from mgx.purchase_orders order by created_at desc limit 300'),
      db.query(`select distinct on (lower(vendor)) vendor, address, phone from mgx.purchase_orders order by lower(vendor), created_at desc`)]);
    return { success: true,
      toOrder: qI.rows.map((r) => ({ id: Number(r.id), orderNo: r.order_no, enqNo: r.enq_no, type: r.order_type, customer: r.customer, staff: r.staff,
                                     date: L.ymdToDmy(L.toYmd(r.order_date)), product: r.product, qty: Number(r.qty), toOrder: Number(r.to_order) })),
      pos: qP.rows.map(poOut), vendors: qV.rows,
      nextPo: await nextNo(db, b.st, 'PO') };
  }));
}

/**
 * Generate a PO.
 *  p = { vendor, address, phone, bookingDate, expectedDate,
 *        lines: [{ itemIds:[order item ids], qty, gst, rate }] }   (the product name is taken from the order items)
 * In ONE transaction: PO saved (next number) → every chosen item: Purchase Status "Ordered",
 * Stock ETA = Expected date, PO no. → history + action log → Order FMS moves on.
 */
function createPO(ctx, p, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    p = p || {};
    const vendor = txt(p.vendor, 100);
    if (vendor.length < 2) return fail('Enter the Vendor name.');
    const address = txt(p.address, 300);
    const phone = String(p.phone == null ? '' : p.phone).replace(/[^\d+ ]/g, '').trim().slice(0, 20);
    const today = L.toYmd(L.fmtDate(L.nowMs()));
    const expected = L.toYmd(p.expectedDate);
    if (!expected) return fail('Choose the Expected date (when the stock will reach the store).');
    if (expected < today) return fail('Expected date can not be before today.');
    const booking = p.bookingDate ? L.toYmd(p.bookingDate) : today;
    if (!booking) return fail('Booking date is not a valid date.');
    if (expected < booking) return fail('Expected date can not be before the Booking date.');
    const lines = Array.isArray(p.lines) ? p.lines.slice(0, 200) : [];
    if (!lines.length) return fail('Select at least one item.');

    // every item: exists, still "To order", order not delivered — locked so two people can not order it twice
    const ids = [];
    lines.forEach((l) => (Array.isArray(l.itemIds) ? l.itemIds : []).forEach((x) => ids.push(parseInt(x, 10) || 0)));
    if (!ids.length || ids.some((x) => x <= 0)) return fail('Select at least one item.');
    if (new Set(ids).size !== ids.length) return fail('An item is selected twice — refresh the page.');
    const rows = (await db.query(`select i.*, o.order_type, o.status ostatus from mgx.order_items i join mgx.orders o on o.order_no = i.order_no
                                  where i.id = any($1::bigint[]) and i.active for update of i`, [ids])).rows;
    const byId = {}; rows.forEach((r) => { byId[r.id] = r; });
    for (const id of ids) {
      const r = byId[id];
      if (!r) return fail('An item was removed from its order — refresh the page.');
      if (isDone(r.ostatus)) return fail(r.order_no + ' is already ' + r.ostatus + ' — refresh the page.');
      if (r.purchase_status !== 'To order') return fail(r.order_no + ' · ' + r.product + ' is already "' + r.purchase_status + '" (maybe in another PO) — refresh the page.');
    }

    const out = []; let total = 0;
    for (let k = 0; k < lines.length; k++) {
      const l = lines[k], its = (l.itemIds || []).map((x) => byId[parseInt(x, 10)]);
      if (!its.length) continue;
      const names = new Set(its.map((r) => String(r.product).trim().toLowerCase()));
      if (names.size > 1) return fail('One PO line can only have one product — refresh the page.');
      const need = its.reduce((t, r) => t + Number(r.to_order), 0);
      const qty = l.qty === '' || l.qty == null ? need : num(l.qty);
      if (qty === null || qty <= 0 || qty > 100000) return fail('"' + its[0].product + '": enter a Qty more than 0.');
      const rate = l.rate === '' || l.rate == null ? 0 : num(l.rate);
      if (rate === null || rate < 0 || rate > 100000000) return fail('"' + its[0].product + '": Rate must be 0 or more.');
      const gst = l.gst === '' || l.gst == null ? 18 : num(l.gst);
      if (gst === null || gst < 0 || gst > 28) return fail('"' + its[0].product + '": GST % must be 0–28.');
      const net = L.money(qty * rate); total += net;
      out.push({ sl: out.length + 1, model: its[0].product, qty, gst, rate, net, needed: need,
                 orders: its.map((r) => ({ itemId: Number(r.id), orderNo: r.order_no, qty: Number(r.to_order) })) });
    }
    if (!out.length) return fail('Select at least one item.');
    total = L.money(total);

    const poNo = await nextNo(db, b.st, 'PO');
    await db.query(`insert into mgx.purchase_orders(po_no, vendor, address, phone, po_date, booking_date, expected_date, items, total, created_by)
                    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [poNo, vendor, address, phone, today, booking, expected, JSON.stringify(out), total, user]);
    // the order items → Ordered + Stock ETA + PO no. (old values kept in history)
    const orders = {};
    for (const id of ids) {
      const r = byId[id];
      await db.query(`update mgx.order_items set purchase_status='Ordered', stock_eta=$2, po_no=$3, checked_at=coalesce(checked_at, now()),
                      updated_at=now(), updated_by=$4 where id=$1`, [id, expected, poNo, user]);
      await L.hist(db, r.order_no, r.product + ' · purchaseStatus', r.purchase_status, 'Ordered (' + poNo + ')', user);
      await L.hist(db, r.order_no, r.product + ' · eta', r.stock_eta ? L.toYmd(r.stock_eta) : '', expected, user);
      orders[r.order_no] = r.order_type;
    }
    let wa = [];
    for (const no of Object.keys(orders)) {
      await db.query("update mgx.orders set status='In Progress', updated_at=now(), updated_by=$2 where order_no=$1 and status='Pending'", [no, user]);
      wa = wa.concat(await E.advance(db, b, ctx, orders[no] === 'Regular' ? 'REG' : 'PKG', no, user) || []);
    }
    await L.log(db, ctx, 'PO_CREATED', poNo + ' | ' + vendor + ' | ' + out.length + ' lines | ₹' + total + ' | ETA ' + L.ymdToDmy(expected) + ' | orders ' + Object.keys(orders).join(', '), user);
    const po = poOut((await db.query('select * from mgx.purchase_orders where po_no=$1', [poNo])).rows[0]);
    return { success: true, poNo, po, message: 'Purchase Order ' + poNo + ' made for ' + vendor + ' — ' + ids.length + ' item(s) marked Ordered, ETA ' + L.ymdToDmy(expected) + '.', wa };
  });
}

/** "✔ Stock checked" button: the person confirms In Store / To Order of every item. */
function markStockChecked(ctx, orderNo, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const o = (await db.query('select * from mgx.orders where order_no=$1 for update', [txt(orderNo, 30)])).rows[0];
    if (!o) return fail('Order not found.');
    await db.query('update mgx.order_items set checked_at=coalesce(checked_at, now()), updated_at=now(), updated_by=$2 where order_no=$1 and active', [o.order_no, user]);
    if (o.status === 'Pending') await db.query("update mgx.orders set status='In Progress', updated_at=now(), updated_by=$2 where order_no=$1", [o.order_no, user]);
    const wa = await E.advance(db, b, ctx, o.order_type === 'Regular' ? 'REG' : 'PKG', o.order_no, user);
    await L.log(db, ctx, 'STOCK_CHECKED', o.order_no, user);
    return { success: true, message: 'Stock check saved for ' + o.order_no + '.', wa };
  });
}
/**
 * Order is Delivered (same steps from the Status dropdown, Accounts "Mark Delivered" and the
 * "Delivered" button in Move to Order List):
 *  status + delivered time + delivery date (if empty), history, DELIVERED event,
 *  enquiry → Delivered when none of its orders is still open, FMS moves on, After-Delivery (CRM) FMS starts.
 */
async function markDelivered(db, b, ctx, o, user) {
  const flow = o.order_type === 'Regular' ? 'REG' : 'PKG';
  await L.hist(db, o.order_no, 'status', o.status, 'Delivered', user);
  await db.query(`update mgx.orders set status='Delivered', delivered_at=now(),
                  delivery_date=coalesce(delivery_date, (now() at time zone 'Asia/Kolkata')::date),
                  updated_at=now(), updated_by=$2 where order_no=$1`, [o.order_no, user]);
  await E.event(db, o.order_no, 'DELIVERED', user);
  await syncEnqAfterOrder(db, o.enq_no, user);
  let wa = await E.advance(db, b, ctx, flow, o.order_no, user);
  wa = wa.concat(await E.startFlow(db, b, ctx, 'CRM', o.order_no, { enq_no: o.enq_no, customer: o.customer }, user));
  return wa;
}
/**
 * Enquiry status after one of its orders is Delivered / Cancelled / opened again:
 *  some order still open → Ordered · none open, at least one delivered → Delivered · all cancelled → Lost Customer.
 * Every change is written in the history.
 */
async function syncEnqAfterOrder(db, enqNo, user) {
  if (!enqNo) return;
  const e = (await db.query('select status from mgx.enquiries where enq_no=$1 for update', [enqNo])).rows[0];
  if (!e) return;
  const c = (await db.query(`select count(*) filter (where status not in ('Delivered','Cancelled'))::int open,
                             count(*) filter (where status='Delivered')::int del, count(*)::int n from mgx.orders where enq_no=$1`, [enqNo])).rows[0];
  if (!c.n) return;
  const want = c.open > 0 ? 'Ordered' : c.del > 0 ? 'Delivered' : 'Lost Customer';
  if (want === e.status) return;
  // only statuses that come from orders are changed (an enquiry set to something else by hand is left alone)
  if (['Ordered', 'Delivered', 'Lost Customer'].indexOf(e.status) < 0 && want !== 'Ordered') return;
  await db.query('update mgx.enquiries set status=$2, updated_at=now(), updated_by=$3 where enq_no=$1', [enqNo, want, user]);
  await L.hist(db, enqNo, 'status', e.status, want + ' (from its orders)', user);
}

/** Order Status (Pending / In Progress / Delivered / Cancelled) and Customer Delivery Date. */
function updateOrder(ctx, orderNo, field, value, user, reason) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const o = (await db.query('select * from mgx.orders where order_no=$1 for update', [txt(orderNo, 30)])).rows[0];
    if (!o) return fail('Order not found.');
    const flow = o.order_type === 'Regular' ? 'REG' : 'PKG';
    let wa = [], msg = o.order_no + ' updated.';
    if (field === 'deliveryDate') {
      if (o.status === 'Cancelled') return fail(o.order_no + ' is Cancelled.');
      const v = txt(value, 20) ? L.toYmd(value) : null;
      if (txt(value, 20) && !v) return fail('Delivery date is not valid.');
      await L.hist(db, o.order_no, 'delivery_date', o.delivery_date || '', v || '', user);
      await db.query('update mgx.orders set delivery_date=$2, updated_at=now(), updated_by=$3 where order_no=$1', [o.order_no, v, user]);
    } else if (field === 'status') {
      const v = txt(value, 20);
      if (ORDER_STATUSES.indexOf(v) < 0) return fail('Choose an Order Status from the list.');
      if (o.status === 'Delivered') return fail(o.order_no + ' is already Delivered — it can not be changed back.');
      if (v === o.status) return { success: true, message: 'No change.' };
      if (v === 'Delivered' && o.status === 'Cancelled') return fail(o.order_no + ' is Cancelled. Set it to Pending first, then Delivered.');
      if (v === 'Cancelled') {
        // ── Cancel: reason is required; open FMS steps are closed; nothing is deleted ──
        const why = txt(reason, 200);
        if (why.length < 3) return fail('Write the reason for cancelling ' + o.order_no + '.');
        await L.hist(db, o.order_no, 'status', o.status, 'Cancelled', user);
        await L.hist(db, o.order_no, 'cancel reason', '', why, user);
        await db.query("update mgx.orders set status='Cancelled', updated_at=now(), updated_by=$2 where order_no=$1", [o.order_no, user]);
        await E.event(db, o.order_no, 'CANCELLED', user);
        await E.closeOpen(db, b, flow, o.order_no, user, 'Order cancelled: ' + why);
        await syncEnqAfterOrder(db, o.enq_no, user);
        await L.log(db, ctx, 'ORDER_CANCELLED', o.order_no + ' | ' + why, user);
        return { success: true, message: '❌ ' + o.order_no + ' cancelled. It is kept under "show delivered / cancelled".', wa: [] };
      }
      if (o.status === 'Cancelled') {
        // ── Cancelled → Pending / In Progress: the order is opened again and its FMS starts again ──
        await L.hist(db, o.order_no, 'status', 'Cancelled', v + ' (opened again)', user);
        await db.query('update mgx.orders set status=$2, updated_at=now(), updated_by=$3 where order_no=$1', [o.order_no, v, user]);
        await E.event(db, o.order_no, 'REOPENED', user);
        await syncEnqAfterOrder(db, o.enq_no, user);
        // the step that was open when it was cancelled starts again (a new step, planned from now; the closed one stays in the history)
        const last = (await db.query("select step_no from mgx.tasks where flow=$1 and ref_no=$2 and status='Closed' and remarks like 'Order cancelled:%' order by id desc limit 1", [flow, o.order_no])).rows[0];
        const info = { enq_no: o.enq_no, customer: o.customer };
        if (last && (b.steps[flow] || []).length >= last.step_no) {
          const t = await E.openTask(db, b, flow, o.order_no, info, last.step_no, L.nowMs());
          const more = await E.advance(db, b, ctx, flow, o.order_no, user);
          const still = (await db.query("select * from mgx.tasks where id=$1 and status='Pending'", [t.id])).rows[0];
          wa = (still ? [E.waFor(b, ctx, still)] : []).concat(more);
        } else wa = await E.startFlow(db, b, ctx, flow, o.order_no, info, user);   // no step was open (e.g. cancelled before the app's FMS start)
        await L.log(db, ctx, 'ORDER_REOPENED', o.order_no + ' | Cancelled → ' + v, user);
        return { success: true, message: '✅ ' + o.order_no + ' is open again (' + v + ').', wa };
      }
      if (v === 'Delivered') {
        wa = await markDelivered(db, b, ctx, o, user);
        msg = '✅ ' + o.order_no + ' marked Delivered.';
      } else {
        await L.hist(db, o.order_no, 'status', o.status, v, user);
        await db.query('update mgx.orders set status=$2, updated_at=now(), updated_by=$3 where order_no=$1', [o.order_no, v, user]);
        wa = await E.advance(db, b, ctx, flow, o.order_no, user);
      }
    } else return fail('This field can not be changed here.');
    await L.log(db, ctx, 'ORDER_UPDATE', o.order_no + ' | ' + field + ' = ' + txt(value, 30), user);
    return { success: true, message: msg, wa };
  });
}
/** Edit Items of an order (add / change / remove lines — removed lines are kept as inactive). */
function editOrderItems(ctx, orderNo, p, user) {
  return save(async (db) => {
    const b = await base(db), sm = await stockMap(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const o = (await db.query('select * from mgx.orders where order_no=$1 for update', [txt(orderNo, 30)])).rows[0];
    if (!o) return fail('Order not found.');
    if (o.status === 'Cancelled') return fail(o.order_no + ' is Cancelled — items can not be changed.');
    p = (p && typeof p === 'object') ? p : {};
    const customer = txt(p.customer, 120) || o.customer, phone = p.phone !== undefined ? L.phone10(p.phone) : o.phone, place = txt(p.place, 120);
    if (p.phone !== undefined && txt(p.phone, 20) && !phone) return fail('Phone must be a 10-digit mobile number.');
    const c = cleanItems(p.items, { required: true }); if (!c.ok) return fail(c.error);
    const old = (await db.query('select * from mgx.order_items where order_no=$1 and active', [o.order_no])).rows;
    c.items = await imsNames(db, c.items);
    const keep = {};
    let sl = 1;
    for (const it of c.items) {
      const ex = it.id && old.find((x) => Number(x.id) === it.id);
      if (ex) {
        keep[ex.id] = 1;
        if (ex.product !== it.product || Number(ex.qty) !== it.qty || Number(ex.amount) !== it.amount) {
          await L.hist(db, o.order_no, 'item ' + ex.product, ex.product + ' x' + Number(ex.qty) + ' @' + Number(ex.amount), it.product + ' x' + it.qty + ' @' + it.amount, user);
          const inStore = Math.min(Number(ex.in_store), it.qty);
          await db.query(`update mgx.order_items set sl=$2, product=$3, qty=$4, amount=$5, in_store=$6, to_order=greatest(0,$4::numeric-$6::numeric),
                          purchase_status = case when $4::numeric > $6::numeric and purchase_status = 'Available at Store' then 'To order'
                                                 when $4::numeric <= $6::numeric and purchase_status = 'To order' then 'Available at Store' else purchase_status end,
                          updated_at=now(), updated_by=$7 where id=$1`,
            [ex.id, sl, it.product, it.qty, it.amount, inStore, user]);
        } else await db.query('update mgx.order_items set sl=$2 where id=$1', [ex.id, sl]);
      } else {
        const stock = stockOf(sm, it.product) || 0, inStore = Math.max(0, Math.min(stock, it.qty)), toOrder = Math.max(0, it.qty - inStore);
        await db.query(`insert into mgx.order_items(order_no, sl, product, qty, amount, in_store, to_order, purchase_status, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [o.order_no, sl, it.product, it.qty, it.amount, inStore, toOrder, toOrder > 0 ? 'To order' : 'Available at Store', user]);
        await L.hist(db, o.order_no, 'item added', '', it.product + ' x' + it.qty + ' @' + it.amount, user);
      }
      sl++;
    }
    for (const x of old) if (!keep[x.id]) {
      await db.query('update mgx.order_items set active=false, updated_at=now(), updated_by=$2 where id=$1', [x.id, user]);
      await L.hist(db, o.order_no, 'item removed', x.product + ' x' + Number(x.qty), '', user);
    }
    for (const [col, v] of [['customer', customer], ['phone', phone], ['place', place]]) await L.hist(db, o.order_no, col, o[col], v, user);
    await db.query('update mgx.orders set customer=$2, phone=$3, place=$4, updated_at=now(), updated_by=$5 where order_no=$1', [o.order_no, customer, phone, place, user]);
    const wa = isDone(o.status) ? [] : await E.advance(db, b, ctx, o.order_type === 'Regular' ? 'REG' : 'PKG', o.order_no, user);
    await L.log(db, ctx, 'EDIT_ORDER', o.order_no + ' | ' + c.items.length + ' items', user);
    return { success: true, message: o.order_no + ' saved.', wa };
  });
}
function getOrder(ctx, orderNo) {
  return read(async (db) => {
    const no = txt(orderNo, 30);
    const [b, sm, qO, qI, qT, qP] = await Promise.all([base(db), stockMap(db),
      db.query('select * from mgx.orders where order_no=$1', [no]),
      db.query('select * from mgx.order_items where order_no=$1 and active order by sl', [no]),
      db.query('select * from mgx.tasks where ref_no=$1 order by id', [no]),
      db.query('select * from mgx.payments where order_no=$1 order by id', [no])]);
    const o = qO.rows[0];
    if (!o) return fail('Order not found.');
    const items = qI.rows.map((r) => itemOut(r, sm));
    const tasks = qT.rows.map((r) => E.taskOut(b, r));
    const pays = qP.rows.map(payOut);
    return { success: true, order: orderOut(o, items, null), tasks, payments: pays };
  });
}

// ═══════════════════════════════════════════════════════════════════════
//  ACCOUNTS (payments)
// ═══════════════════════════════════════════════════════════════════════
function payOut(r) {
  return { id: Number(r.id), date: L.ymdToDmy(r.pay_date), amount: Number(r.amount), mode: r.mode, by: r.recorded_by, note: r.remarks, at: L.fmtTs(L.toMs(r.ts)) };
}
function getAccounts() {
  return cached('accounts', () => read(async (db) => {
    const [b, qO, qT2, qP, qT] = await Promise.all([base(db),
      db.query('select * from mgx.orders order by created_at desc, order_no desc'),
      db.query('select order_no, sum(qty*amount) t from mgx.order_items where active group by order_no'),
      db.query('select * from mgx.payments order by id'),
      db.query("select * from mgx.tasks where status='Pending' and flow in ('REG','PKG')")]);
    // reason typed when an order was cancelled (latest one)
    const cr = {}; (await db.query("select ref_no, new_value from mgx.history where field='cancel reason' order by id")).rows.forEach((r) => { cr[r.ref_no] = r.new_value; });
    const orders = qO.rows;
    const tot = {}; qT2.rows.forEach((r) => { tot[r.order_no] = Number(r.t) || 0; });
    const pays = {}; qP.rows.forEach((r) => { (pays[r.order_no] = pays[r.order_no] || []).push(payOut(r)); });
    const task = {}; qT.rows.forEach((r) => { task[r.ref_no] = E.taskOut(b, r); });
    const from = L.fmsFromMs(b.st);
    const rows = orders.map((o) => {
      const p = pays[o.order_no] || [], paid = L.money(p.reduce((t, x) => t + x.amount, 0)), total = L.money(tot[o.order_no] || 0);
      return { orderNo: o.order_no, enqNo: o.enq_no, type: o.order_type, customer: o.customer, phone: o.phone, place: o.place, status: o.status,
               total, paid, balance: o.status === 'Cancelled' ? 0 : L.money(Math.max(0, total - paid)), payments: p, cancelReason: o.status === 'Cancelled' ? (cr[o.order_no] || '') : '', task: task[o.order_no] || null,
               // delivered BEFORE the app was in use ("FMS from" date, e.g. old-sheet orders) → not in "Balance due"
               oldDone: o.status === 'Delivered' && !!from && L.toMs(o.created_at) < from };
    });
    return { success: true, rows };
  }));
}
function addPayment(ctx, orderNo, p, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const o = (await db.query('select * from mgx.orders where order_no=$1 for update', [txt(orderNo, 30)])).rows[0];
    if (!o) return fail('Order not found.');
    if (o.status === 'Cancelled') return fail(o.order_no + ' is Cancelled — a payment can not be added.');
    p = (p && typeof p === 'object') ? p : {};
    const amt = num(p.amount); if (amt === null || amt <= 0 || amt > 1e9) return fail('Amount must be more than 0.');
    const d = L.toYmd(p.date); if (!d) return fail('Payment date is not valid.');
    if (L.parseTs(d) > L.nowMs() + 864e5) return fail('Payment date can not be in the future.');
    const mode = txt(p.mode, 30); if (L.listOf(b.st.payment_modes).indexOf(mode) < 0) return fail('Choose the payment mode.');
    await db.query('insert into mgx.payments(order_no, enq_no, pay_date, amount, mode, recorded_by, remarks) values ($1,$2,$3,$4,$5,$6,$7)',
      [o.order_no, o.enq_no, d, amt, mode, user, txt(p.remarks, 200)]);
    await E.event(db, o.order_no, 'PAYMENT', user);
    let wa = await E.advance(db, b, ctx, o.order_type === 'Regular' ? 'REG' : 'PKG', o.order_no, user);
    wa = wa.concat(await E.advance(db, b, ctx, 'CRM', o.order_no, user));
    await L.log(db, ctx, 'PAYMENT', o.order_no + ' | Rs ' + amt + ' | ' + mode, user);
    return { success: true, message: 'Payment ₹' + amt + ' saved for ' + o.order_no + '.', wa };
  });
}

// ═══════════════════════════════════════════════════════════════════════
//  SALES DATA (delivered orders) + CRM follow-up
// ═══════════════════════════════════════════════════════════════════════
function getSales() {
  return cached('sales', () => read(async (db) => {
    const [b, qO, qI, qP, qC, qT] = await Promise.all([base(db),
      db.query("select * from mgx.orders where status='Delivered' order by delivered_at desc nulls last, order_no desc"),
      db.query("select i.order_no, i.product, i.qty, i.amount from mgx.order_items i join mgx.orders o on o.order_no=i.order_no where o.status='Delivered' and i.active order by i.sl"),
      db.query('select order_no, sum(amount) s from mgx.payments group by order_no'),
      db.query("select ref_no, count(*) n, max(ts) last, (array_agg(rating order by id desc) filter (where rating is not null))[1] rating from mgx.followups where kind='CRM' group by ref_no"),
      db.query("select * from mgx.tasks where status='Pending' and flow='CRM'")]);
    const orders = qO.rows;
    const items = {}; qI.rows.forEach((r) => { (items[r.order_no] = items[r.order_no] || []).push({ product: r.product, qty: Number(r.qty), amount: Number(r.amount) }); });
    const paid = {}; qP.rows.forEach((r) => { paid[r.order_no] = Number(r.s) || 0; });
    const crm = {}; qC.rows.forEach((r) => { crm[r.ref_no] = { n: Number(r.n), last: L.fmtTs(L.toMs(r.last)), rating: r.rating }; });
    const task = {}; qT.rows.forEach((r) => { task[r.ref_no] = E.taskOut(b, r); });
    const rows = orders.map((o) => {
      const it = items[o.order_no] || [], total = L.money(it.reduce((t, i) => t + i.qty * i.amount, 0)), p = L.money(paid[o.order_no] || 0);
      return { orderNo: o.order_no, enqNo: o.enq_no, type: o.order_type, date: o.delivery_date ? L.ymdToDmy(o.delivery_date) : L.fmtDate(L.toMs(o.delivered_at)),
               customer: o.customer, phone: o.phone, place: o.place, staff: o.staff, items: it, total, paid: p, balance: L.money(Math.max(0, total - p)),
               crm: crm[o.order_no] || { n: 0, last: '', rating: null }, task: task[o.order_no] || null };
    });
    return { success: true, rows };
  }));
}
function saveCrmFollowUp(ctx, orderNo, p, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const o = (await db.query('select * from mgx.orders where order_no=$1', [txt(orderNo, 30)])).rows[0];
    if (!o) return fail('Order not found.');
    p = (p && typeof p === 'object') ? p : {};
    const type = txt(p.type, 20) || 'Call', notes = txt(p.notes, 500);
    if (['Call', 'WhatsApp', 'Visit', 'Other'].indexOf(type) < 0) return fail('Choose the follow-up type.');
    if (!notes) return fail('Notes are required.');
    let rating = null;
    if (p.rating !== undefined && p.rating !== null && p.rating !== '' && p.rating !== 0) {
      rating = parseInt(p.rating, 10); if (!(rating >= 1 && rating <= 5)) return fail('Rating must be 1 to 5 stars.');
    }
    let next = null;
    if (txt(p.nextDate, 20)) { next = L.toYmd(p.nextDate); if (!next) return fail('Next follow-up date is not valid.'); }
    await db.query("insert into mgx.followups(kind, ref_no, enq_no, fu_type, notes, rating, next_date, done_by) values ('CRM',$1,$2,$3,$4,$5,$6,$7)",
      [o.order_no, o.enq_no, type, notes, rating, next, user]);
    await E.event(db, o.order_no, 'CRM_FOLLOWUP', user);
    const wa = await E.advance(db, b, ctx, 'CRM', o.order_no, user);
    await L.log(db, ctx, 'CRM_FOLLOW_UP', o.order_no + ' | ' + type + (rating ? ' | ' + rating + '★' : ''), user);
    return { success: true, message: 'Follow up saved for ' + o.order_no + '.', wa };
  });
}

// ═══════════════════════════════════════════════════════════════════════
//  WHATSAPP (opened from the app) + FMS TASKS
// ═══════════════════════════════════════════════════════════════════════
const WA_KINDS = ['CUST_WA', 'QUOTE_WA', 'PM_WA', 'CRM_WA', 'BILL_WA', 'BAL_WA', 'REPORT_WA'];
/** Note that a WhatsApp was opened; it can finish an FMS step (e.g. "WhatsApp sent to customer"). */
function logWa(ctx, refNo, kind, phone, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    refNo = txt(refNo, 30); kind = txt(kind, 20);
    if (WA_KINDS.indexOf(kind) < 0) return fail('Unknown message type.');
    await db.query('insert into mgx.wa_log(ref_no, kind, to_phone, sent_by) values ($1,$2,$3,$4)', [refNo, kind, txt(phone, 20), user]);
    let wa = [];
    if (refNo) {
      await E.event(db, refNo, kind, user);
      if ((await db.query('select 1 from mgx.enquiries where enq_no=$1', [refNo])).rowCount) wa = await E.advance(db, b, ctx, 'ENQ', refNo, user);
      const o = (await db.query('select order_type from mgx.orders where order_no=$1', [refNo])).rows[0];
      if (o) {
        wa = wa.concat(await E.advance(db, b, ctx, o.order_type === 'Regular' ? 'REG' : 'PKG', refNo, user));
        wa = wa.concat(await E.advance(db, b, ctx, 'CRM', refNo, user));
      }
    }
    await L.log(db, ctx, 'WHATSAPP', kind + ' | ' + refNo, user);
    return { success: true, wa };
  });
}
/** All pending tasks (everyone sees everything), recent done ones and each person's score. */
function getTasks() {
  return cached('tasks', () => read(async (db) => {
    const [b, qP, qD] = await Promise.all([base(db),
      db.query("select * from mgx.tasks where status='Pending' order by planned nulls last, id"),
      db.query("select * from mgx.tasks where status <> 'Pending' and actual > now() - interval '7 days' order by actual desc limit 500")]);
    const pending = qP.rows.map((r) => E.taskOut(b, r));
    const done = qD.rows.map((r) => E.taskOut(b, r));
    return { success: true, pending, done, now: L.fmtTs(L.nowMs()) };
  }));
}
/** ✔ Done — only for steps set to "Manual tick". */
function markTaskDone(ctx, taskId, remarks, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const t = (await db.query("select * from mgx.tasks where id=$1 for update", [parseInt(taskId, 10) || 0])).rows[0];
    if (!t) return fail('Task not found.');
    if (t.status !== 'Pending') return fail('This task is already ' + t.status + '.');
    if (t.trigger !== 'MANUAL') return fail('This step finishes by itself when you do: ' + ((E.trigSet(t.flow)[t.trigger] || {}).label || t.trigger) + '.');
    remarks = txt(remarks, 500);
    await E.event(db, t.ref_no, 'MANUAL', user);
    if (remarks) await db.query('update mgx.tasks set remarks=$2 where id=$1', [t.id, remarks]);
    const wa = await E.advance(db, b, ctx, t.flow, t.ref_no, user);
    await L.log(db, ctx, 'TASK_DONE', t.ref_no + ' | Step ' + t.step_no + ' ' + t.what, user);
    return { success: true, message: 'Step ' + t.step_no + ' done for ' + t.ref_no + '.', wa };
  });
}
/** One-tap WhatsApp reminder for a task (message to the person who must do it). */
function taskReminder(ctx, taskId, user) {
  return save(async (db) => {
    const b = await base(db);
    const u = L.checkUser(b.staff, user); if (!u.success) return u; user = u.user;
    const t = (await db.query("select * from mgx.tasks where id=$1", [parseInt(taskId, 10) || 0])).rows[0];
    if (!t || t.status !== 'Pending') return fail('This task is not pending any more.');
    await db.query('update mgx.tasks set wa_sent_at=$2, updated_at=now() where id=$1', [t.id, L.fmtTs(L.nowMs()) + ' by ' + user]);
    await db.query("insert into mgx.wa_log(ref_no, kind, to_phone, sent_by) values ($1,'TASK_REMINDER',$2,$3)", [t.ref_no, (E.waFor(b, ctx, t).phone || ''), user]);
    await L.log(db, ctx, 'TASK_REMINDER', t.ref_no + ' | Step ' + t.step_no + ' → ' + t.who, user);
    return { success: true, wa: E.waFor(b, ctx, t) };
  });
}

// ═══════════════════════════════════════════════════════════════════════
//  DASHBOARD + DAILY REPORT
// ═══════════════════════════════════════════════════════════════════════
function range(from, to) {
  const f = from ? L.toYmd(from) : null, t = to ? L.toYmd(to) : null;
  return { f: f || '2000-01-01', t: t || '2100-01-01' };
}
/** FMS score per person: done on time / late, pending, late now. */
async function fmsScore(db, b, f, t) {
  const rows = {};
  const add = (who) => (rows[who] = rows[who] || { who, done: 0, onTime: 0, late: 0, delayHrs: 0, pending: 0, lateNow: 0 });
  (await db.query(`select who, count(*) n, count(*) filter (where coalesce(delay_hrs,0) <= 0) ok, count(*) filter (where delay_hrs > 0) late,
                   coalesce(sum(delay_hrs) filter (where delay_hrs > 0),0) d
                   from mgx.tasks where status in ('Done','Done (auto)') and (actual at time zone 'Asia/Kolkata')::date between $1 and $2 group by who`, [f, t])).rows
    .forEach((r) => { const x = add(r.who); x.done = Number(r.n); x.onTime = Number(r.ok); x.late = Number(r.late); x.delayHrs = L.money(r.d); });
  (await db.query("select * from mgx.tasks where status='Pending'")).rows.forEach((r) => {
    const x = add(r.who); x.pending++; if (r.planned && L.toMs(r.planned) < L.nowMs()) x.lateNow++;
  });
  return Object.values(rows).map((x) => Object.assign(x, { score: x.done ? Math.round(x.onTime / x.done * 100) : null }))
    .sort((a, b2) => a.who.localeCompare(b2.who));
}
function getDashboard(ctx, from, to) {
  return read(async (db) => {
    const b = await base(db), r = range(from, to);
    const enq = (await db.query('select status, platform, staff, phone from mgx.enquiries where enq_date between $1 and $2', [r.f, r.t])).rows;
    const ord = (await db.query("select order_no, order_type, status, staff, delivery_date from mgx.orders where order_date between $1 and $2 and status <> 'Cancelled'", [r.f, r.t])).rows;
    const items = (await db.query("select i.purchase_status ps, i.to_order, i.stock_eta, o.status os from mgx.order_items i join mgx.orders o on o.order_no=i.order_no where i.active and o.status not in ('Delivered','Cancelled')")).rows;
    const today = L.todayYmd(), week = L.fmtDate(L.nowMs() + 7 * 864e5).split('-').reverse().join('-');
    const openOrd = (await db.query("select delivery_date from mgx.orders where status not in ('Delivered','Cancelled')")).rows;
    const wa = {}; (await db.query("select sent_by, count(*) n from mgx.wa_log where (ts at time zone 'Asia/Kolkata')::date between $1 and $2 group by sent_by", [r.f, r.t])).rows.forEach((x) => { wa[x.sent_by] = Number(x.n); });
    const plat = {}; enq.forEach((e) => { plat[e.platform || '—'] = (plat[e.platform || '—'] || 0) + 1; });
    const staffRows = {};
    const sr = (n) => (staffRows[n] = staffRows[n] || { staff: n, enquiries: 0, wa: wa[n] || 0, regular: 0, package: 0, delivered: 0, lost: 0 });
    enq.forEach((e) => { const x = sr(e.staff || '—'); x.enquiries++; if (e.status === 'Lost Customer') x.lost++; });
    ord.forEach((o) => { const x = sr(o.staff || '—'); if (o.order_type === 'Regular') x.regular++; else x.package++; if (o.status === 'Delivered') x.delivered++; });
    const fms = await fmsScore(db, b, r.f, r.t);
    const cl = (await db.query(`select count(*) n, count(*) filter (where direction='missed') m, count(*) filter (where direction='inbound') i,
                                count(*) filter (where direction='outbound') o, count(*) filter (where direction='no_answer') na
                                from mgx.calls where (call_at at time zone 'Asia/Kolkata')::date between $1 and $2`, [r.f, r.t])).rows[0];
    const cb = (await db.query("select count(*) n, count(*) filter (where planned < now()) late from mgx.tasks where flow='CALL' and status='Pending'")).rows[0];
    return { success: true, calls: { total: Number(cl.n), missed: Number(cl.m), incoming: Number(cl.i), outgoing: Number(cl.o), noAnswer: Number(cl.na),
                                     callbackPending: Number(cb.n), callbackLate: Number(cb.late) }, cards: {
      customers: new Set(enq.map((e) => e.phone)).size, enquiries: enq.length,
      orders: ord.length, regular: ord.filter((o) => o.order_type === 'Regular').length, package: ord.filter((o) => o.order_type === 'Package').length,
      sales: ord.filter((o) => o.status === 'Delivered').length,
      purchasePending: items.filter((i) => Number(i.to_order) > 0 && i.ps === 'To order').length,
      stockOrdered: items.filter((i) => i.ps === 'Ordered').length,
      reachedStore: items.filter((i) => i.ps === 'Reached Store').length,
      deliveryDue: openOrd.filter((o) => o.delivery_date && o.delivery_date <= week).length,
      etaOverdue: items.filter((i) => i.ps === 'Ordered' && i.stock_eta && i.stock_eta < today).length,
      lost: enq.filter((e) => e.status === 'Lost Customer').length,
      open: enq.filter((e) => ['Enquiry', 'Quotation Sent'].indexOf(e.status) >= 0).length,
      tasksPending: fms.reduce((t, x) => t + x.pending, 0), tasksLate: fms.reduce((t, x) => t + x.lateNow, 0)
    }, platforms: plat, staff: Object.values(staffRows), fms };
  });
}
/**
 * Dashboard card clicked → the records behind that number (same rules + same date filter as the card).
 * kind: customers · enquiries · orders · sales · purchasePending · stockOrdered · reachedStore · deliveryDue ·
 *       etaOverdue · lost · tasksPending · tasksLate · calls · incoming · outgoing · missed · noAnswer ·
 *       callbackPending · platform (extra = platform name)
 * Returns { title, cols, rows: [[cell…]], refs: [enq_no per row], total } — at most 2000 rows shown.
 */
const KPI_KINDS = ['customers', 'enquiries', 'orders', 'sales', 'purchasePending', 'stockOrdered', 'reachedStore', 'deliveryDue', 'etaOverdue', 'lost',
                   'tasksPending', 'tasksLate', 'calls', 'incoming', 'outgoing', 'missed', 'noAnswer', 'callbackPending', 'platform'];
function getKpiList(ctx, kind, from, to, extra) {
  return read(async (db) => {
    kind = txt(kind, 30);
    if (KPI_KINDS.indexOf(kind) < 0) return fail('Unknown card.');
    const b = await base(db), r = range(from, to), LIMIT = 2000;
    const d = (v) => (v ? L.ymdToDmy(L.toYmd(v)) : '');
    const ts = (v) => (v ? L.fmtTs(L.toMs(v)) : '');
    const today = L.todayYmd(), week = L.fmtDate(L.nowMs() + 7 * 864e5).split('-').reverse().join('-');
    let title = '', cols = [], rows = [], refs = [], total = 0;
    const take = (q, p) => db.query(q + ' limit ' + (LIMIT + 1), p).then((x) => { total = x.rows.length; return x.rows.slice(0, LIMIT); });
    const cnt = (q, p) => db.query('select count(*)::int n from (' + q + ') z', p).then((x) => x.rows[0].n);

    if (['enquiries', 'lost', 'platform'].indexOf(kind) >= 0) {
      const w = kind === 'lost' ? " and e.status='Lost Customer'" : kind === 'platform' ? ' and coalesce(nullif(e.platform,\'\'),\'—\')=$3' : '';
      const p = kind === 'platform' ? [r.f, r.t, txt(extra, 60)] : [r.f, r.t];
      const q = `select e.enq_no, e.enq_date, e.customer, e.phone, e.platform, e.staff, e.status,
                 coalesce((select string_agg(i.product || ' x' || trim(to_char(i.qty,'FM999999990.##')), ', ' order by i.sl) from mgx.enquiry_items i where i.enq_no=e.enq_no and i.active),'') items
                 from mgx.enquiries e where e.enq_date between $1 and $2${w} order by e.created_at desc`;
      title = kind === 'lost' ? 'Lost Customers' : kind === 'platform' ? 'Enquiries — ' + txt(extra, 60) : 'Enquiries';
      cols = ['Enq No.', 'Date', 'Customer', 'Phone', 'Platform', 'Staff', 'Status', 'Items'];
      const x = await take(q, p); total = await cnt(q, p);
      rows = x.map((e) => [e.enq_no, d(e.enq_date), e.customer, e.phone, e.platform, e.staff, e.status, e.items]); refs = x.map((e) => e.enq_no);
    } else if (kind === 'customers') {
      const q = `select phone, (array_agg(customer order by created_at desc))[1] customer, count(*)::int n, max(enq_date) last,
                 (array_agg(status order by created_at desc))[1] status, (array_agg(enq_no order by created_at desc))[1] enq_no
                 from mgx.enquiries where enq_date between $1 and $2 group by phone order by max(created_at) desc`;
      title = 'Customers'; cols = ['Phone', 'Customer', 'Enquiries', 'Last enquiry', 'Latest status', 'Latest Enq No.'];
      const x = await take(q, [r.f, r.t]); total = await cnt(q, [r.f, r.t]);
      rows = x.map((c) => [c.phone, c.customer, String(c.n), d(c.last), c.status, c.enq_no]); refs = x.map((c) => c.enq_no);
    } else if (kind === 'orders' || kind === 'sales' || kind === 'deliveryDue') {
      // same rules as the cards: Orders / Sales = order date in the filter; Delivery Due = open orders due within 7 days
      const where = kind === 'orders' ? "o.order_date between $1 and $2 and o.status <> 'Cancelled'"
        : kind === 'sales' ? "o.order_date between $1 and $2 and o.status='Delivered'"
        : "o.status not in ('Delivered','Cancelled') and o.delivery_date is not null and o.delivery_date <= $1";
      const p = kind === 'deliveryDue' ? [week] : [r.f, r.t];
      const q = `select o.order_no, o.order_type, o.order_date, o.customer, o.phone, o.staff, o.status, o.delivery_date, o.enq_no,
                 coalesce((select sum(i.qty*i.amount) from mgx.order_items i where i.order_no=o.order_no and i.active),0) total
                 from mgx.orders o where ${where} order by ${kind === 'deliveryDue' ? 'o.delivery_date' : 'o.created_at desc'}`;
      title = kind === 'sales' ? 'Total Sales (Delivered)' : kind === 'deliveryDue' ? 'Customer Delivery Due (within 7 days)' : 'Orders';
      cols = ['Order No.', 'Type', 'Order Date', 'Customer', 'Phone', 'Staff', 'Status', 'Delivery Date', 'Value (₹)'];
      const x = await take(q, p); total = await cnt(q, p);
      rows = x.map((o) => [o.order_no, o.order_type, d(o.order_date), o.customer, o.phone, o.staff, o.status, d(o.delivery_date), L.money(o.total).toLocaleString('en-IN')]);
      refs = x.map((o) => o.enq_no);
    } else if (['purchasePending', 'stockOrdered', 'reachedStore', 'etaOverdue'].indexOf(kind) >= 0) {
      const w = { purchasePending: "i.purchase_status='To order' and i.to_order > 0", stockOrdered: "i.purchase_status='Ordered'",
                  reachedStore: "i.purchase_status='Reached Store'", etaOverdue: "i.purchase_status='Ordered' and i.stock_eta is not null and i.stock_eta < $1" }[kind];
      const p = kind === 'etaOverdue' ? [today] : [];
      const q = `select o.order_no, o.order_type, o.customer, o.enq_no, i.product, i.qty, i.to_order, i.purchase_status, i.stock_eta, i.po_no
                 from mgx.order_items i join mgx.orders o on o.order_no=i.order_no
                 where i.active and o.status not in ('Delivered','Cancelled') and ${w} order by i.stock_eta nulls last, o.order_no, i.sl`;
      title = { purchasePending: 'Purchase Pending (to order)', stockOrdered: 'Stock Ordered', reachedStore: 'Reached Store', etaOverdue: 'ETA Overdue' }[kind];
      cols = ['Order No.', 'Type', 'Customer', 'Product', 'Qty', 'To Order', 'Purchase Status', 'Stock ETA', 'PO No.'];
      const x = await take(q, p); total = await cnt(q, p);
      rows = x.map((i) => [i.order_no, i.order_type, i.customer, i.product, String(Number(i.qty)), String(Number(i.to_order)), i.purchase_status, d(i.stock_eta), i.po_no || '']);
      refs = x.map((i) => i.enq_no);
    } else if (kind === 'tasksPending' || kind === 'tasksLate' || kind === 'callbackPending') {
      const w = kind === 'tasksLate' ? ' and planned < now()' : kind === 'callbackPending' ? " and flow='CALL'" : '';
      const q = `select * from mgx.tasks where status='Pending'${w} order by planned`;
      title = { tasksPending: 'FMS Tasks Pending', tasksLate: 'FMS Tasks LATE', callbackPending: 'Call back pending' }[kind];
      cols = ['Who', 'Step', 'Ref No.', 'Customer', 'Planned', 'Late by'];
      const x = await take(q, []); total = await cnt(q, []);
      rows = x.map((t) => { const o = E.taskOut(b, t); return [t.who, (E.FLOWS[t.flow] ? E.FLOWS[t.flow].name + ' · ' : '') + 'Step ' + t.step_no + ': ' + t.what, t.ref_no, t.customer, ts(t.planned), o.lateBy > 0 ? o.lateBy + ' h' : '']; });
      refs = x.map((t) => t.enq_no || '');
    } else {                                                        // calls
      const w = { calls: '', incoming: " and c.direction='inbound'", outgoing: " and c.direction='outbound'", missed: " and c.direction='missed'", noAnswer: " and c.direction='no_answer'" }[kind];
      const q = `select c.call_at, c.phone, c.direction, c.staff, c.duration_sec, c.enq_no, e.customer
                 from mgx.calls c left join mgx.enquiries e on e.enq_no=c.enq_no
                 where (c.call_at at time zone 'Asia/Kolkata')::date between $1 and $2${w} order by c.call_at desc`;
      title = { calls: 'Total Calls', incoming: 'Incoming calls', outgoing: 'Outgoing calls', missed: 'Missed calls', noAnswer: 'No answer' }[kind];
      cols = ['Date & Time', 'Phone', 'Customer', 'Direction', 'Staff', 'Duration', 'Enq No.'];
      const al = b.alias || {};
      const x = await take(q, [r.f, r.t]); total = await cnt(q, [r.f, r.t]);
      rows = x.map((c) => [ts(c.call_at), c.phone, c.customer || '', CALLS.DIR_LABEL[c.direction] || c.direction, al[c.staff] || c.staff || '',
                            c.duration_sec ? Math.floor(c.duration_sec / 60) + ':' + String(c.duration_sec % 60).padStart(2, '0') : '0:00', c.enq_no || '']);
      refs = x.map((c) => c.enq_no || '');
    }
    rows = rows.map((row) => row.map((v) => (v == null ? '' : String(v))));
    return { success: true, kind, title, cols, rows, refs, total, shown: rows.length };
  });
}

function getReport(ctx, from, to) {
  return read(async (db) => {
    const b = await base(db), r = range(from, to);
    const enqs = (await db.query(`select e.*, coalesce((select string_agg(i.product || ' x' || i.qty, ', ' order by i.sl) from mgx.enquiry_items i where i.enq_no=e.enq_no and i.active),'') items
                                  from mgx.enquiries e where enq_date between $1 and $2 order by created_at`, [r.f, r.t])).rows;
    const orders = (await db.query("select order_no, order_type from mgx.orders where order_date between $1 and $2 and status <> 'Cancelled'", [r.f, r.t])).rows;
    const adv = Number((await db.query('select coalesce(sum(amount),0) s from mgx.payments where pay_date between $1 and $2', [r.f, r.t])).rows[0].s) || 0;
    const del = (await db.query(`select o.order_no, coalesce((select sum(qty*amount) from mgx.order_items i where i.order_no=o.order_no and i.active),0) t
                                 from mgx.orders o where o.status='Delivered' and (o.delivered_at at time zone 'Asia/Kolkata')::date between $1 and $2`, [r.f, r.t])).rows;
    // staff performance: enquiries attended, follow-ups done, quotations made
    const perf = {};
    const pf = (n) => (perf[n] = perf[n] || { staff: n, enq: 0, fu: 0, quot: 0 });
    b.staff.filter((s) => s.active).forEach((s) => pf(s.name));
    enqs.forEach((e) => pf(e.staff || '—').enq++);
    (await db.query("select done_by, count(*) n from mgx.followups where (ts at time zone 'Asia/Kolkata')::date between $1 and $2 group by done_by", [r.f, r.t])).rows.forEach((x) => { pf(x.done_by).fu += Number(x.n); });
    (await db.query("select created_by, count(*) n from mgx.quotations where (created_at at time zone 'Asia/Kolkata')::date between $1 and $2 group by created_by", [r.f, r.t])).rows.forEach((x) => { pf(x.created_by).quot += Number(x.n); });
    const pend = (await db.query(`select o.order_no, o.order_type, o.customer, i.product, i.qty, i.in_store, i.to_order, i.purchase_status, i.stock_eta
                                  from mgx.order_items i join mgx.orders o on o.order_no=i.order_no
                                  where i.active and o.status not in ('Delivered','Cancelled') and i.purchase_status in ('To order','Ordered') and i.to_order > 0 order by o.order_no, i.sl`)).rows
      .map((x) => ({ orderNo: x.order_no, type: x.order_type, customer: x.customer, product: x.product, qty: Number(x.qty), inStore: Number(x.in_store), toOrder: Number(x.to_order), status: x.purchase_status, eta: x.stock_eta ? L.ymdToDmy(x.stock_eta) : '' }));
    const lateTasks = (await db.query("select * from mgx.tasks where status='Pending' and planned < now() order by who, planned")).rows.map((x) => E.taskOut(b, x));
    const doneLate = (await db.query(`select * from mgx.tasks where status in ('Done','Done (auto)') and delay_hrs > 0 and (actual at time zone 'Asia/Kolkata')::date between $1 and $2 order by who, actual`, [r.f, r.t])).rows.map((x) => E.taskOut(b, x));
    // old staff names in the call history are counted under the new name (renamed staff)
    const callStaff = (await db.query(`select coalesce(a.new_name, c.staff) staff, count(*) n, count(*) filter (where c.direction='inbound') i, count(*) filter (where c.direction='outbound') o,
                                       count(*) filter (where c.direction='missed') m, count(*) filter (where c.direction='no_answer') na, coalesce(sum(c.duration_sec),0) secs,
                                       count(distinct c.phone) customers
                                       from mgx.calls c left join mgx.staff_alias a on a.old_name = c.staff
                                       where (c.call_at at time zone 'Asia/Kolkata')::date between $1 and $2 group by 1 order by 1`, [r.f, r.t])).rows
      .map((x) => ({ staff: x.staff || '—', total: Number(x.n), incoming: Number(x.i), outgoing: Number(x.o), missed: Number(x.m), noAnswer: Number(x.na),
                     talkMin: Math.round(Number(x.secs) / 60), customers: Number(x.customers) }));
    return { success: true, from: L.ymdToDmy(r.f), to: L.ymdToDmy(r.t), calls: callStaff,
      summary: { enquiries: enqs.length, orders: orders.length, regular: orders.filter((o) => o.order_type === 'Regular').length, package: orders.filter((o) => o.order_type === 'Package').length,
                 advance: L.money(adv), delivered: del.length, deliveredValue: L.money(del.reduce((t, x) => t + Number(x.t), 0)) },
      enquiries: enqs.map((e) => ({ enqNo: e.enq_no, date: L.ymdToDmy(e.enq_date), customer: e.customer, phone: e.phone, staff: e.staff, status: e.status, items: e.items })),
      staff: Object.values(perf).map((x) => Object.assign(x, { total: x.enq + x.fu + x.quot })),
      pending: pend, fms: await fmsScore(db, b, r.f, r.t), lateTasks, doneLate };
  });
}

/** Everything for "Export Excel" (one sheet per table). */
function exportAll() {
  return read(async (db) => {
    const q = async (sql) => (await db.query(sql)).rows;
    return { success: true, sheets: {
      Enquiries: await q(`select e.enq_no, to_char(e.enq_date,'DD-MM-YYYY') date, e.customer, e.phone, e.place, e.platform, e.staff, e.priority, e.status, e.lost_reason, e.notes, e.added_by,
                          i.sl, i.product, i.qty, i.amount, i.notes item_notes, to_char(e.created_at at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI') created
                          from mgx.enquiries e left join mgx.enquiry_items i on i.enq_no=e.enq_no and i.active order by e.enq_no, i.sl`),
      Orders: await q(`select o.order_no, o.enq_no, o.order_type, to_char(o.order_date,'DD-MM-YYYY') date, o.customer, o.phone, o.place, o.staff, o.status,
                       to_char(o.delivery_date,'DD-MM-YYYY') delivery_date, i.sl, i.product, i.qty, i.amount, i.in_store, i.to_order, i.purchase_status,
                       to_char(i.stock_eta,'DD-MM-YYYY') stock_eta, i.stock_at_store from mgx.orders o left join mgx.order_items i on i.order_no=o.order_no and i.active order by o.order_no, i.sl`),
      Quotations: await q(`select quote_no, enq_no, total, created_by, to_char(created_at at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI') created from mgx.quotations order by id`),
      Payments: await q(`select order_no, enq_no, to_char(pay_date,'DD-MM-YYYY') date, amount, mode, recorded_by, remarks, to_char(ts at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI') saved_at from mgx.payments order by id`),
      FollowUps: await q(`select kind, ref_no, enq_no, fu_type, notes, to_char(next_date,'DD-MM-YYYY') next_date, rating, done_by, to_char(ts at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI') at from mgx.followups order by id`),
      FMS_Tasks: await q(`select flow, ref_no, enq_no, customer, step_no, what, who, trigger, to_char(planned at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI') planned,
                          to_char(actual at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI') actual, status, delay_hrs, done_by, remarks from mgx.tasks order by id`),
      Calls: await q(`select to_char(call_at at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI:SS') at, enq_no, phone, customer_name, agent, staff, direction,
                      duration_sec, call_status, summary, call_id from mgx.calls order by call_at desc limit 20000`),
      ActionLog: await q(`select to_char(ts at time zone 'Asia/Kolkata','DD-MM-YYYY HH24:MI:SS') at, action, details, user_name, ip from mgx.action_log order by id desc limit 5000`)
    } };
  });
}

// ═══════════════════════════════════════════════════════════════════════
//  SETUP (all need the Admin PIN)
// ═══════════════════════════════════════════════════════════════════════
function setAdminPin(ctx, oldPin, newPin, user) {
  return saveSetup(async (db) => {
    if (!/^\d{4,8}$/.test(String(newPin || ''))) return fail('PIN must be 4 to 8 digits.');
    const st = await L.settings(db);
    if (st.admin_pin_hash) { const c = await L.checkPin(db, oldPin, ctx); if (!c.success) return c; }
    await L.setSetting(db, 'admin_pin_hash', L.hashPin(newPin), user);
    await L.log(db, ctx, 'ADMIN_PIN', st.admin_pin_hash ? 'changed' : 'created', user);
    return { success: true, message: 'Admin PIN saved.' };
  });
}
function checkPinOnly(ctx, pin) { return read(async (db) => { const c = await L.checkPin(db, pin, ctx); return c.success ? { success: true, message: 'PIN OK — Setup unlocked.' } : c; }); }

function saveStaff(ctx, pin, list, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    if (!Array.isArray(list) || !list.length) return fail('Add at least one person.');
    if (list.length > 100) return fail('Max 100 people.');
    const seen = {}, seenU = {}, out = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i] || {}, name = txt(x.name, 60), ph = L.phone10(x.phone);
      if (!name) return fail('Row ' + (i + 1) + ': name is required.');
      if (seen[name.toLowerCase()]) return fail('"' + name + '" is listed twice.');
      if (txt(x.phone, 30) && !ph) return fail(name + ': WhatsApp number must be 10 digits.');
      // personal sign-in: username (letters, numbers . _ -) + password (blank = keep the current one)
      const un = String(x.username == null ? '' : x.username).trim().toLowerCase();
      if (un && !/^[a-z0-9._-]{3,30}$/.test(un)) return fail(name + ': user name must be 3–30 letters / numbers (no spaces).');
      if (un === 'admin') return fail(name + ': "admin" is reserved — choose another user name.');
      if (un && seenU[un]) return fail('User name "' + un + '" is given to two people.');
      const pw = x.password == null ? '' : String(x.password);
      if (pw && (pw.length < 6 || pw.length > 64)) return fail(name + ': password must be 6–64 characters.');
      if (pw && !un) return fail(name + ': enter a user name for this password.');
      if (un) seenU[un] = 1;
      seen[name.toLowerCase()] = 1; out.push({ name, ph, active: x.active !== false, order: i, orig: txt(x.orig, 60), un, pw });
    }
    // a user name kept by someone NOT in this list (removed staff) can not be given to another person
    const taken = (await db.query("select name, username from mgx.staff where username <> '' and not (lower(name) = any($1::text[]))",
                                  [out.map((x) => (x.orig || x.name).toLowerCase()).concat(out.map((x) => x.name.toLowerCase()))])).rows;
    for (const t of taken) if (seenU[t.username.toLowerCase()]) return fail('User name "' + t.username + '" belongs to ' + t.name + ' (inactive). Choose another.');
    // RENAME (e.g. "Subiya" → "Office Subiya"): the person keeps all their work under the new name
    const renamed = [];
    for (const s of out) {
      if (!s.orig || s.orig.toLowerCase() === s.name.toLowerCase()) continue;
      const old = (await db.query('select name from mgx.staff where lower(name)=lower($1)', [s.orig])).rows[0];
      if (!old) continue;                                                     // new person, not a rename
      if ((await db.query('select 1 from mgx.staff where lower(name)=lower($1)', [s.name])).rowCount) return fail('"' + s.name + '" already exists — choose another name.');
      const from = old.name, to = s.name, n = {};
      await db.query('update mgx.staff set name=$2, updated_at=now() where name=$1', [from, to]);
      n.enq = (await db.query('update mgx.enquiries set staff=$2 where staff=$1', [from, to])).rowCount;
      n.added = (await db.query('update mgx.enquiries set added_by=$2 where added_by=$1', [from, to])).rowCount;
      n.ord = (await db.query('update mgx.orders set staff=$2 where staff=$1', [from, to])).rowCount;
      n.tasks = (await db.query('update mgx.tasks set who=$2 where who=$1', [from, to])).rowCount;
      n.steps = (await db.query('update mgx.fms_steps set who=$2 where who=$1', [from, to])).rowCount;
      const st = await L.settings(db);
      if (st.nz_default_staff === from) await L.setSetting(db, 'nz_default_staff', to, user);
      const map = String(st.nz_agent_map || '').split(/([,\n])/).map((x) => { const i = x.indexOf('='); return i > 0 && x.slice(i + 1).trim().toLowerCase() === from.toLowerCase() ? x.slice(0, i + 1) + to : x; }).join('');
      if (map !== st.nz_agent_map) await L.setSetting(db, 'nz_agent_map', map, user);
      await db.query(`insert into mgx.staff_alias(old_name, new_name, renamed_by) values ($1,$2,$3)
                      on conflict (old_name) do update set new_name=excluded.new_name, renamed_at=now(), renamed_by=excluded.renamed_by`, [from, to, txt(user, 60)]);
      await db.query('update mgx.staff_alias set new_name=$2 where new_name=$1', [from, to]);   // earlier renames follow too
      await L.hist(db, 'STAFF', 'name', from, to, user);
      await L.log(db, ctx, 'STAFF_RENAMED', from + ' → ' + to + ' | enquiries ' + n.enq + ', added-by ' + n.added + ', orders ' + n.ord + ', tasks ' + n.tasks + ', FMS steps ' + n.steps, user);
      renamed.push(from + ' → ' + to + ' (' + (n.enq + n.added + n.ord + n.tasks + n.steps) + ' records updated)');
    }
    for (const s of out) {
      const r = await db.query('update mgx.staff set name=$1, phone=$2, active=$3, sort_order=$4, updated_at=now() where lower(name)=lower($1)', [s.name, s.ph, s.active, s.order]);
      if (!r.rowCount) await db.query('insert into mgx.staff(name, phone, active, sort_order) values ($1,$2,$3,$4)', [s.name, s.ph, s.active, s.order]);
    }
    // user names + passwords (cleared first so two people can swap user names in one save)
    const names = out.map((s) => s.name.toLowerCase());
    const oldU = {}; (await db.query('select name, username from mgx.staff where lower(name) = any($1::text[])', [names])).rows.forEach((r) => { oldU[r.name.toLowerCase()] = r.username; });
    await db.query("update mgx.staff set username='' where lower(name) = any($1::text[])", [names]);
    let pwSet = 0;
    for (const s of out) {
      await db.query('update mgx.staff set username=$2 where lower(name)=lower($1)', [s.name, s.un]);
      if ((oldU[s.name.toLowerCase()] || '') !== s.un) await L.hist(db, 'STAFF', s.name + ' · username', oldU[s.name.toLowerCase()] || '', s.un, user);
      if (s.pw) {
        await db.query('update mgx.staff set pass_hash=$2, pass_at=now(), updated_at=now() where lower(name)=lower($1)', [s.name, L.hashPin(s.pw)]);
        await L.hist(db, 'STAFF', s.name + ' · password', '', '(new password set)', user);   // the password itself is never written anywhere
        pwSet++;
      }
    }
    if (pwSet) await L.log(db, ctx, 'STAFF_PASSWORD', pwSet + ' password(s) set / changed', user);
    const off = await db.query('update mgx.staff set active=false, sort_order=1000, updated_at=now() where active and not (lower(name) = any($1::text[]))', [out.map((s) => s.name.toLowerCase())]);
    await L.log(db, ctx, 'SETUP_STAFF', out.length + ' saved' + (off.rowCount ? ', ' + off.rowCount + ' made inactive' : ''), user);
    return { success: true, message: 'Staff saved.' + (renamed.length ? ' Renamed: ' + renamed.join('; ') + '.' : '') };
  });
}
/** Company details, dropdown lists, WhatsApp numbers, starting numbers, working hours. */
function saveSettings(ctx, pin, s, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    s = (s && typeof s === 'object') ? s : {};
    const set = {}, b0 = await base(db);
    const textKeys = { company_name: 80, company_address: 300, company_gstin: 20, company_mobile: 20, bank_details: 600, quote_terms: 2000 };
    for (const k of Object.keys(textKeys)) if (s[k] !== undefined) set[k] = txt(s[k], textKeys[k]);
    if (set.company_name === '') return fail('Company name is required.');
    for (const k of ['platforms', 'priorities', 'payment_modes']) if (s[k] !== undefined) {
      const l = L.listOf(txt(s[k], 1000)).map((x) => txt(x, 40)).filter(Boolean);
      if (!l.length) return fail('The ' + k.replace('_', ' ') + ' list can not be empty.');
      set[k] = Array.from(new Set(l)).join(',');
    }
    for (const k of ['pm_whatsapp', 'owner_whatsapp']) if (s[k] !== undefined) {
      if (txt(s[k], 20) && !L.phone10(s[k])) return fail(k === 'pm_whatsapp' ? 'PM WhatsApp must be 10 digits.' : 'Owner WhatsApp must be 10 digits.');
      set[k] = L.phone10(s[k]);
    }
    if (s.ask_wa_next !== undefined) set.ask_wa_next = s.ask_wa_next === 'No' ? 'No' : 'Yes';
    const tk = ['work_start', 'work_end', 'lunch_start', 'lunch_end'];
    if (tk.some((k) => s[k] !== undefined)) {
      for (const k of tk) { const m = String(s[k] || '').match(/^(\d{1,2}):(\d{2})$/); if (!m || +m[1] > 23 || +m[2] > 59) return fail('Times must look like 10:00'); }
      const hm = (x) => { const m = x.split(':'); return +m[0] * 60 + +m[1]; };
      if (hm(s.work_end) <= hm(s.work_start)) return fail('Work end must be after work start.');
      if (hm(s.lunch_start) < hm(s.work_start) || hm(s.lunch_end) > hm(s.work_end) || hm(s.lunch_end) < hm(s.lunch_start)) return fail('Lunch must be inside working hours.');
      tk.forEach((k) => { set[k] = s[k]; });
      const off = (Array.isArray(s.weekly_off) ? s.weekly_off : []).filter((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(d) >= 0);
      if (off.length > 6) return fail('At least one working day is needed.');
      set.weekly_off = off.join(',');
    }
    // "FMS from" date (DD-MM-YYYY): entries recorded before it get no FMS
    let fmsChanged = false;
    if (s.fms_from !== undefined) {
      const d = String(s.fms_from || '').trim();
      if (d && !L.toYmd(d)) return fail('"FMS from" is not a valid date.');
      set.fms_from = d ? L.ymdToDmy(L.toYmd(d)) : '';
      fmsChanged = set.fms_from !== String(b0.st.fms_from || '');
    }
    for (const kind of ['ENQ', 'REG', 'PKG', 'QT', 'PO']) {
      const v = s['next_' + kind]; if (v === undefined || v === '' || v === null) continue;
      const n = parseInt(v, 10); if (!(n >= 1 && n <= 9999999)) return fail('Starting number for ' + kind + ' must be a positive number.');
      const N = NUMBERS[kind], like = N.prefix + '%';
      const used = Number((await db.query(`select coalesce(max(substring(${N.col} from '(\\d+)$')::bigint),0) m from mgx.${N.table} where ${N.col} like $1`, [like])).rows[0].m) || 0;
      if (n <= used) return fail(kind + ' starting number must be above the last used number (' + used + ').');
      set['next_' + kind] = String(n);
    }
    for (const k of Object.keys(set)) await L.setSetting(db, k, set[k], user);
    await L.log(db, ctx, 'SETUP_SETTINGS', Object.keys(set).join(', '), user);
    let closed = 0;
    if (fmsChanged && set.fms_from) {
      closed = await E.closeBefore(db, { st: Object.assign({}, b0.st, set), cal: b0.cal }, user);
      await L.setSetting(db, 'fms_from_applied', set.fms_from, user);
      await L.log(db, ctx, 'FMS_FROM', 'FMS from ' + set.fms_from + ': ' + closed + ' open steps of older entries closed', user);
    }
    return { success: true, message: 'Settings saved.' + (closed ? ' ' + closed + ' open FMS steps of entries before ' + set.fms_from + ' closed.' : '') };
  });
}
function saveHolidays(ctx, pin, list, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    if (!Array.isArray(list) || list.length > 400) return fail('Invalid holiday list.');
    const rows = [], seen = {};
    for (let i = 0; i < list.length; i++) {
      const x = list[i] || {}, d = L.toYmd(x.date);
      if (!d) return fail('Row ' + (i + 1) + ': date must be dd-MM-yyyy.');
      if (seen[d]) continue; seen[d] = 1; rows.push([d, txt(x.desc, 100)]);
    }
    for (const r of rows) await db.query(`insert into mgx.holidays(day, description, active, updated_at) values ($1,$2,true,now())
                                          on conflict (day) do update set description=excluded.description, active=true, updated_at=now()`, r);
    await db.query('update mgx.holidays set active=false, updated_at=now() where active and not (day = any($1::date[]))', [rows.map((r) => r[0])]);
    await L.log(db, ctx, 'SETUP_HOLIDAYS', rows.length + ' holidays', user);
    return { success: true, message: 'Holidays saved.' };
  });
}
/** FMS steps of one flow (WHO / WHAT / WHEN / HOW / Done when). Open tasks take the new rules. */
function saveSteps(ctx, pin, flow, steps, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    if (!E.FLOWS[flow]) return fail('Unknown FMS.');
    if (!Array.isArray(steps)) return fail('Invalid steps.');
    if (steps.length > E.MAX_STEPS) return fail('Maximum ' + E.MAX_STEPS + ' steps.');
    const staff = (await L.staffList(db)).filter((s) => s.active).map((s) => s.name), trig = E.trigSet(flow), clean = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] || {}, n = i + 1;
      const what = txt(s.what, 120), who = txt(s.who, 60), how = txt(s.how, 1000), unit = s.unit === 'Days' ? 'Days' : 'Hours', when = num(s.when), trigger = txt(s.trigger, 30);
      if (!what) return fail('Step ' + n + ': WHAT is required.');
      if (staff.indexOf(who) < 0) return fail('Step ' + n + ': choose WHO from the active staff list.');
      if (when === null || when < 0 || when > (unit === 'Days' ? 365 : 2000)) return fail('Step ' + n + ': WHEN must be a number of ' + unit.toLowerCase() + '.');
      if (!how) return fail('Step ' + n + ': HOW is required.');
      if (!trig[trigger]) return fail('Step ' + n + ': choose "Done when".');
      clean.push({ n, what, who, how, unit, when, trigger });
    }
    const old = await E.loadSteps(db);
    await db.query('insert into mgx.setup_history(what, snapshot, saved_by) values ($1,$2,$3)', ['steps ' + flow, JSON.stringify(old[flow]), txt(user, 60)]);
    for (const s of clean) await db.query(`insert into mgx.fms_steps(flow, step_no, what, who, when_val, unit, how, trigger, active, updated_at, updated_by)
                                           values ($1,$2,$3,$4,$5,$6,$7,$8,true,now(),$9)
                                           on conflict (flow, step_no) do update set what=excluded.what, who=excluded.who, when_val=excluded.when_val, unit=excluded.unit,
                                             how=excluded.how, trigger=excluded.trigger, active=true, updated_at=now(), updated_by=excluded.updated_by`,
      [flow, s.n, s.what, s.who, s.when, s.unit, s.how, s.trigger, txt(user, 60)]);
    await db.query('update mgx.fms_steps set active=false, updated_at=now() where flow=$1 and step_no > $2 and active', [flow, clean.length]);
    const b = await base(db, true);           // fresh: the steps were just changed
    const n = await E.applySetupToOpenTasks(db, b, flow);
    await L.log(db, ctx, 'SETUP_STEPS', flow + ': ' + clean.length + ' steps; ' + n + ' open tasks updated', user);
    return { success: true, message: E.FLOWS[flow].name + ' saved (' + clean.length + ' steps). ' + n + ' open tasks updated.' };
  });
}
function saveTemplates(ctx, pin, list, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    if (!Array.isArray(list) || list.length > 200) return fail('Invalid template list.');
    const keep = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i] || {}, name = txt(t.name, 100);
      if (!name) return fail('Template ' + (i + 1) + ': name is required.');
      const it = cleanItems(t.items, { required: true }); if (!it.ok) return fail('Template "' + name + '": ' + it.error);
      const items = it.items.map((x) => ({ product: x.product, qty: x.qty, rate: x.amount, gst: x.gst }));
      const id = parseInt(t.id, 10);
      if (id > 0 && (await db.query("update mgx.quote_templates set name=$2, items=$3, active=true, updated_at=now(), updated_by=$4 where id=$1 and source='manual'", [id, name, JSON.stringify(items), txt(user, 60)])).rowCount) keep.push(id);
      else keep.push(Number((await db.query("insert into mgx.quote_templates(name, items, source, updated_by) values ($1,$2,'manual',$3) returning id", [name, JSON.stringify(items), txt(user, 60)])).rows[0].id));
    }
    // only templates typed in the app are switched off here; templates from the sheet follow the sheet
    await db.query("update mgx.quote_templates set active=false, updated_at=now() where active and source='manual' and not (id = any($1::bigint[]))", [keep]);
    await L.log(db, ctx, 'SETUP_TEMPLATES', keep.length + ' templates', user);
    return { success: true, message: 'Quotation templates saved.' };
  });
}
/** Nodzo call log sheet: link, column letters, agent names, ignore list. */
function saveNodzo(ctx, pin, s, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    s = (s && typeof s === 'object') ? s : {};
    const st = await L.settings(db), staff = (await L.staffList(db)).filter((x) => x.active).map((x) => x.name);
    const url = txt(s.url, 500);
    if (url && !IMS.csvUrl(url)) return fail('Paste the full Google Sheet link of the Nodzo sheet (https://docs.google.com/spreadsheets/d/…).');
    const cols = { dateCol: 'nz_date_col', agentCol: 'nz_agent_col', phoneCol: 'nz_phone_col', nameCol: 'nz_name_col', dirCol: 'nz_dir_col',
                   durCol: 'nz_dur_col', sumCol: 'nz_sum_col', idCol: 'nz_id_col' };
    for (const k of Object.keys(cols)) if (s[k] !== undefined && !/^[A-Za-z]{1,2}$/.test(txt(s[k], 2))) return fail('Column letters must be like A, C, E.');
    const map = CALLS.parseAgentMap(txt(s.agentMap, 1000));
    for (const k of Object.keys(map)) if (staff.indexOf(map[k]) < 0) return fail('Agent name "' + k + '" points to "' + map[k] + '", who is not in the active staff list.');
    const dflt = txt(s.defaultStaff, 60); if (staff.indexOf(dflt) < 0) return fail('Choose the default staff from the list.');
    const plat = txt(s.platform, 40); if (L.listOf(st.platforms).indexOf(plat) < 0) return fail('Choose the Sales Platform for call enquiries.');
    const days = parseInt(s.newDays, 10); if (!(days >= 0 && days <= 365)) return fail('"New enquiry after" must be 0 to 365 days.');
    const ignore = CALLS.phoneList(txt(s.ignore, 5000));
    await L.setSetting(db, 'nz_url', url, user);
    for (const k of Object.keys(cols)) if (s[k] !== undefined) await L.setSetting(db, cols[k], txt(s[k], 2).toUpperCase(), user);
    await L.setSetting(db, 'nz_agent_map', Object.keys(map).map((k) => k.toUpperCase() + '=' + map[k]).join(', '), user);
    await L.setSetting(db, 'nz_default_staff', dflt, user);
    await L.setSetting(db, 'nz_platform', plat, user);
    await L.setSetting(db, 'nz_new_days', String(days), user);
    await L.setSetting(db, 'nz_ignore', ignore.join(', '), user);
    // calls before this moment are history (counted, but no tasks): set once, when the link is first saved / changed
    if (url && (url !== st.nz_url || !st.nz_since)) await L.setSetting(db, 'nz_since', L.fmtTs(L.nowMs()), user);
    await L.log(db, ctx, 'SETUP_NODZO', url ? 'Nodzo sheet set' : 'Nodzo sheet cleared', user);
    return { success: true, message: 'Nodzo settings saved.' };
  });
}
/**
 * "Read calls now": waits up to 25 s; if the sheet is big the reading continues in the
 * background (progress shows in Setup → Nodzo Calls → Last read) and the page is free at once.
 */
function refreshCalls(ctx, user) {
  const job = CALLS.syncCalls(ctx, txt(user, 60)).then((r) => { clearSetup(); return r; }, (e) => ({ success: false, error: String(e && e.message || e) }));
  const later = new Promise((res) => setTimeout(() => res({ success: true, background: true,
    message: 'Many calls to read — continuing in the background. Press Refresh in a minute to see progress.' }), 25000));
  return Promise.race([job, later]);
}

/** Nodzo instant link: make (or make a new) secret link that Nodzo / Zapier / a sheet script can send calls to. Admin PIN. */
function makeNodzoHook(ctx, pin, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    const token = require('crypto').randomBytes(24).toString('hex');
    await L.setSetting(db, 'nz_hook_token', token, user);
    await L.log(db, ctx, 'NODZO_HOOK', 'new instant link made (old link stops working)', user);
    return { success: true, url: (ctx.appUrl || '') + '/hook/nodzo/' + token, message: 'Instant link made. Copy it into Nodzo (webhook) / Zapier / the sheet script.' };
  });
}
/** IMS live link: the Stock-to-App script in the IMS sheet sends stock here. Admin PIN. */
function makeImsHook(ctx, pin, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    const token = require('crypto').randomBytes(24).toString('hex');
    await L.setSetting(db, 'ims_hook_token', token, user);
    await L.log(db, ctx, 'IMS_HOOK', 'new live stock link made (old link stops working)', user);
    return { success: true, url: (ctx.appUrl || '') + '/hook/ims/' + token, message: 'Live stock link made. Paste it in the IMS sheet: 📦 Stock to App → 1. Set up.' };
  });
}
function getImsHook(ctx, pin) {
  return withRead(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    const t = (await L.settings(db)).ims_hook_token;
    return { success: true, url: t ? (ctx.appUrl || '') + '/hook/ims/' + t : '' };
  });
}
function getNodzoHook(ctx, pin) {
  return withRead(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    const t = (await L.settings(db)).nz_hook_token;
    return { success: true, url: t ? (ctx.appUrl || '') + '/hook/nodzo/' + t : '' };
  });
}

/** Import old data: save the old sheet link (+ optional link of each tab). Admin PIN. */
function saveImportLinks(ctx, pin, s, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    s = (s && typeof s === 'object') ? s : {};
    const keys = { url: 'imp_url', enq: 'imp_enq_url', quotes: 'imp_quotes_url', reg: 'imp_reg_url', pkg: 'imp_pkg_url', sales: 'imp_sales_url' };
    for (const k of Object.keys(keys)) {
      const v = txt(s[k], 500);
      if (v && !/\/spreadsheets\/d\/[a-zA-Z0-9_-]{20,}/.test(v)) return fail('Not a Google Sheet link: ' + v.slice(0, 60));
      if (k === 'url' && !v) return fail('Paste the old sheet link.');
      await L.setSetting(db, keys[k], v, user);
    }
    await L.log(db, ctx, 'SETUP_IMPORT_LINK', 'old sheet link saved', user);
    return { success: true, message: 'Old sheet link saved. Press "Preview" to check before importing.' };
  });
}
/** Preview: read the old sheet and count — nothing is saved. Admin PIN. */
function importPreview(ctx, pin) {
  return withRead(async (db) => L.checkPin(db, pin, ctx)).then((c) => (c.success ? IMP.preview() : c));
}
/** Import: runs in batches; answers within 25 s, the rest continues in the background (see "Last import"). Admin PIN. */
function importRun(ctx, pin, user) {
  return withRead(async (db) => L.checkPin(db, pin, ctx)).then((c) => {
    if (!c.success) return c;
    const job = IMP.runImport(ctx, txt(user, 60)).then((r) => { clearSetup(); return r; }, (e) => ({ success: false, error: String(e && e.message || e) }));
    const later = new Promise((res) => setTimeout(() => res({ success: true, background: true,
      message: 'Import is running in the background — press "↻ Check progress" in a minute.' }), 25000));
    return Promise.race([job, later]);
  });
}

/** Quotation templates Google Sheet (link + column letters). */
function saveTplSheet(ctx, pin, s, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    s = (s && typeof s === 'object') ? s : {};
    const url = txt(s.url, 500);
    if (url && !IMS.csvUrl(url)) return fail('Paste the full Google Sheet link (https://docs.google.com/spreadsheets/d/…). Open the "Standard Quotation" tab first so the link ends with its #gid=.');
    for (const k of ['nameCol', 'productCol', 'qtyCol', 'rateCol']) if (!/^[A-Za-z]{1,2}$/.test(txt(s[k], 2))) return fail('Column letters must be like A, C, D.');
    if (txt(s.noteCol, 2) && !/^[A-Za-z]{1,2}$/.test(txt(s.noteCol, 2))) return fail('Warranty / notes column must be a letter (or empty).');
    await L.setSetting(db, 'tpl_url', url, user);
    const map = { nameCol: 'tpl_name_col', productCol: 'tpl_product_col', qtyCol: 'tpl_qty_col', rateCol: 'tpl_rate_col', noteCol: 'tpl_note_col' };
    for (const k of Object.keys(map)) await L.setSetting(db, map[k], txt(s[k], 2).toUpperCase(), user);
    await L.log(db, ctx, 'SETUP_TEMPLATE_SHEET', url ? 'templates sheet link set' : 'templates sheet link cleared', user);
    return { success: true, message: 'Templates sheet saved. Press "↻ Refresh templates now" to read it.' };
  });
}
function refreshTemplates(ctx, user) {
  return IMS.syncTemplates(ctx, txt(user, 60)).then((r) => { clearSetup(); return r; });
}

function saveIms(ctx, pin, s, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    s = (s && typeof s === 'object') ? s : {};
    const url = txt(s.url, 500);
    if (url && !IMS.csvUrl(url)) return fail('Paste the full Google Sheet link (https://docs.google.com/spreadsheets/d/…).');
    for (const k of ['nameCol', 'stockCol', 'skuCol']) if (!/^[A-Za-z]{1,2}$/.test(txt(s[k], 2))) return fail('Column letters must be like A, B, D.');
    await L.setSetting(db, 'ims_url', url, user);
    await L.setSetting(db, 'ims_name_col', txt(s.nameCol, 2).toUpperCase(), user);
    await L.setSetting(db, 'ims_stock_col', txt(s.stockCol, 2).toUpperCase(), user);
    await L.setSetting(db, 'ims_sku_col', txt(s.skuCol, 2).toUpperCase(), user);
    await L.log(db, ctx, 'SETUP_IMS', url ? 'IMS link set' : 'IMS link cleared', user);
    return { success: true, message: 'IMS settings saved. Press "↻ Refresh stock now" to read it.' };
  });
}
/** Add / update products by hand (name + stock). Never deletes. */
function saveProducts(ctx, pin, list, user) {
  return saveSetup(async (db) => {
    const c = await L.checkPin(db, pin, ctx); if (!c.success) return c;
    if (!Array.isArray(list) || !list.length || list.length > 5000) return fail('Add 1 to 5000 products.');
    let n = 0;
    for (const p of list) {
      const name = txt(p && p.name, 200); if (!name) continue;
      const stock = num(p.stock); if (stock !== null && (stock < 0 || stock > 1e7)) return fail('"' + name + '": stock is not valid.');
      await db.query(`insert into mgx.products(name_key, name, sku, stock, source) values (lower($1),$1,$2,$3,'manual')
                      on conflict (name_key) do update set name=excluded.name, sku=case when excluded.sku='' then mgx.products.sku else excluded.sku end,
                        stock=excluded.stock, active=true, updated_at=now()`, [name, txt(p.sku, 60), stock === null ? 0 : stock]);
      n++;
    }
    await L.log(db, ctx, 'SETUP_PRODUCTS', n + ' products saved by hand', user);
    return { success: true, message: n + ' products saved.' };
  });
}

/** First start: example staff + FMS steps (only when the tables are empty). */
async function seed() {
  return withTx(async (db) => {
    // v4.0: "FMS from" date — once per date: open steps of entries recorded before it are Closed (in one go)
    {
      const st0 = await L.settings(db);
      if (st0.fms_from && st0.fms_from_applied !== st0.fms_from) {
        const n = await E.closeBefore(db, { st: st0 }, 'System');
        await L.setSetting(db, 'fms_from_applied', st0.fms_from, 'System');
        await db.query("insert into mgx.action_log(action, details, user_name) values ('FMS_FROM', $1, 'System')", ['FMS from ' + st0.fms_from + ': ' + n + ' open steps of older entries closed']);
        console.log('[fms] FMS from ' + st0.fms_from + ': ' + n + ' old open steps closed');
      }
    }
    // v4.1: 📝 Enquiry List note ("not an enquiry / sale" → no FMS)
    await db.query("alter table mgx.enquiries add column if not exists list_note text not null default ''");
    await db.query("alter table mgx.enquiries add column if not exists list_note_by text not null default ''");
    await db.query('alter table mgx.enquiries add column if not exists list_note_at timestamptz');
    // v3.8: personal sign-in — username + password hash on staff
    await db.query("alter table mgx.staff add column if not exists username text not null default ''");
    await db.query("alter table mgx.staff add column if not exists pass_hash text not null default ''");
    await db.query('alter table mgx.staff add column if not exists pass_at timestamptz');
    await db.query("create unique index if not exists staff_username_idx on mgx.staff (lower(username)) where username <> ''");
    // v3.7: PURCHASE ORDERS — kept forever: no change, no delete (same rules as quotations)
    await db.query(`create table if not exists mgx.purchase_orders (
      po_no text primary key, vendor text not null, address text not null default '', phone text not null default '',
      po_date date not null, booking_date date not null, expected_date date not null,
      items jsonb not null default '[]', total numeric not null default 0,
      created_by text not null default '', created_at timestamptz not null default now())`);
    await db.query('create index if not exists po_vendor_idx on mgx.purchase_orders (lower(vendor))');
    await db.query(`do $$ begin
      if not exists (select 1 from pg_trigger where tgname='no_delete' and tgrelid='mgx.purchase_orders'::regclass) then
        create trigger no_delete before delete on mgx.purchase_orders for each row execute function mgx.block_delete();
        create trigger no_truncate before truncate on mgx.purchase_orders for each statement execute function mgx.block_delete();
        create trigger no_update before update on mgx.purchase_orders for each row execute function mgx.block_update();
      end if; end $$`);
    await db.query("alter table mgx.order_items add column if not exists po_no text not null default ''");
    // v3.1: Sales Head on quotations (added safely, nothing removed)
    await db.query("alter table mgx.quotations add column if not exists sales_head text not null default ''");
    // v3.6: one-time clean-up of wrong 🤖 items made by the first product matcher (it took "500W"/"1000W" as model codes)
    await fixAiItems(db);
    // v3.5: quotations saved before the ✅ Sent button existed stay "Quoted" (green): one QUOTE_SENT action each, once
    const qs = await db.query("select value from mgx.settings where key='quote_sent_init'");
    if (!qs.rowCount) {
      await db.query(`insert into mgx.events(ref_no, kind, done_by) select distinct enq_no, 'QUOTE_SENT', 'Update (old quotation)' from mgx.quotations`);
      await db.query("insert into mgx.settings(key, value, updated_by) values ('quote_sent_init', 'done', 'Update') on conflict (key) do nothing");
    }
    // v3.4: renamed staff — old name → new name (history rows keep the old name; screens show the new one)
    await db.query(`create table if not exists mgx.staff_alias (old_name text primary key, new_name text not null,
                    renamed_at timestamptz not null default now(), renamed_by text not null default '')`);
    // v3.2: templates can come from a Google Sheet ('sheet') or be typed in Setup ('manual')
    await db.query("alter table mgx.quote_templates add column if not exists source text not null default 'manual'");
    const done = (await db.query("select value from mgx.settings where key='seeded'")).rows[0];
    if (!done && !(await db.query('select 1 from mgx.staff limit 1')).rowCount) {
      const names = ['Santosh', 'Arif', 'Dinesh Sir', 'Office Subiya', 'Sheetal', 'Jahir', 'Sanjana'];
      for (let i = 0; i < names.length; i++) await db.query('insert into mgx.staff(name, sort_order) values ($1,$2) on conflict do nothing', [names[i], i]);
    }
    // example steps for any FMS that has never had steps (also adds new FMS, e.g. Missed Call FMS, to running installs)
    for (const flow of Object.keys(E.DEFAULT_STEPS)) {
      if ((await db.query('select 1 from mgx.fms_steps where flow=$1 limit 1', [flow])).rowCount) continue;
      let n = 1;
      for (const s of E.DEFAULT_STEPS[flow]) {
        await db.query('insert into mgx.fms_steps(flow, step_no, what, who, when_val, unit, how, trigger, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [flow, n++, s[0], s[1], s[2], s[3], s[4], s[5], 'System']);
      }
    }
    await L.setSetting(db, 'seeded', L.fmtTs(L.nowMs()), 'System');
    return { success: true };
  }, true);
}

/**
 * Functions the page may call (anything else is refused by the server).
 * ctx = {ip, device, appUrl} is added by the server, never by the page.
 */
const API = {
  getBoot, getProducts, refreshStock: (ctx, user) => refreshStock(ctx, user),
  saveEnquiry, updateEnquiry, getEnquiries: (ctx, pass, refresh) => getEnquiries(ctx, pass, refresh), getEnquiry, customerHistory, setEnquiryStatus, saveFollowUp, getFollowUps,
  getQuoteData, saveQuotation, markQuoteSent,
  getPurchase, createPO,
  createOrder, getOrders, updateOrderItem, markStockChecked, updateOrder, editOrderItems, getOrder,
  getAccounts: () => getAccounts(), addPayment, getSales: () => getSales(), saveCrmFollowUp,
  logWa, getTasks: () => getTasks(), markTaskDone, taskReminder,
  setEnquiryNote, setEnqPassword,
  getDashboard, getKpiList, getReport, exportAll: () => exportAll(),
  setAdminPin, checkPinOnly, saveStaff, saveSettings, saveHolidays, saveSteps, saveTemplates, saveIms, saveProducts,
  saveTplSheet, refreshTemplates: (ctx, user) => refreshTemplates(ctx, user),
  saveNodzo, refreshCalls: (ctx, user) => refreshCalls(ctx, user),
  saveImportLinks, importPreview, importRun,
  makeNodzoHook, getNodzoHook, makeImsHook, getImsHook,
  refreshData: () => { bump(); return Promise.resolve({ success: true }); },
  // tiny "has anything changed?" check — no database, answers in a few ms
  listVersion: () => Promise.resolve({ success: true, v: VER, s: SVER })
};

module.exports = { API, seed, bump: clearSetup, stockChanged };
