'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IMPORT OLD DATA (one time) — from the old Google Sheet
 *
 *  Tabs read (only read — the sheet is never changed):
 *    "Enquiry to Order"              → enquiries + products + follow-ups
 *    "Quotations"                    → quotations
 *    "Order to Delivery (Regular)"   → Regular orders + payments
 *    "Order to Delivery (Package)"   → Package orders + payments
 *    "Sales data"                    → delivered orders (skipped when the same
 *                                      enquiry already has an order from the two tabs above)
 *
 *  Safe:
 *    • "Preview" only counts and shows problems — nothing is saved.
 *    • "Import" saves in batches of 100 rows (each batch all-or-nothing).
 *    • Anything already in the app (same number) is skipped — never overwritten,
 *      never doubled — so Import can be pressed again at any time.
 *    • Old numbers are kept (ENQ-0784). Old orders get OLD-REG-0001 / OLD-PKG-0001 /
 *      OLD-SAL-0001 and old quotations OLD-QT316, so they never clash with new numbers.
 *
 *  FMS (as agreed):
 *    • Old enquiries still open (Enquiry / Quotation Sent) from the last 30 days
 *      start the Enquiry FMS, deadline counted from now. Older ones = history only.
 *    • Old orders not yet delivered start their Order FMS at their current stage:
 *      steps already done in the old sheet (advance paid, stock checked…) are
 *      marked "Done (auto) — done before import".
 *    • A customer that also has a new enquiry (e.g. from Nodzo calls) keeps both;
 *      each gets a note "Same customer: ENQ-…" so they are linked.
 * ═══════════════════════════════════════════════════════════════════════
 */
const L = require('./lib');
const E = require('./engine');
const IMS = require('./ims');
const { withTx, withRead } = require('./db');

const TABS = {
  enq:    { name: 'Enquiry to Order',            key: 'imp_enq_url' },
  quotes: { name: 'Quotations',                  key: 'imp_quotes_url' },
  reg:    { name: 'Order to Delivery (Regular)', key: 'imp_reg_url' },
  pkg:    { name: 'Order to Delivery (Package)', key: 'imp_pkg_url' },
  sales:  { name: 'Sales data',                  key: 'imp_sales_url' }
};
const BATCH = 100;
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

// ── small helpers ───────────────────────────────────────────────────────
const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** "Enq0784", "ENQ-0784", "enq 784" → "ENQ-0784" ('' if no number) */
function normEnq(v) {
  const m = String(v || '').match(/(\d+)/);
  return m ? 'ENQ-' + String(parseInt(m[1], 10)).padStart(4, '0') : '';
}
/** Dates as written in the old sheet: 27-May-2026, 27-05-2026, 27/07/2026 05:30:00, 12-08-2026 02:07 PM → ms (IST) or null */
function oldDate(v) {
  let s = String(v || '').trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!s) return null;
  const mon = s.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3,9})[-\/ ](\d{4})(.*)$/);
  if (mon) { const m = MONTHS[mon[2].slice(0, 4).toLowerCase()] || MONTHS[mon[2].slice(0, 3).toLowerCase()]; if (!m) return null; s = mon[1] + '-' + m + '-' + mon[3] + mon[4]; }
  const pm = s.match(/^(\S+)\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])$/);
  if (pm) { let h = +pm[2] % 12; if (/p/i.test(pm[5])) h += 12; s = pm[1] + ' ' + h + ':' + pm[3] + (pm[4] ? ':' + pm[4] : ''); }
  return L.parseTs(s);
}
const ymd = (ms) => L.fmtDate(ms).split('-').reverse().join('-');
const money = (v) => { const n = L.num(v); return n === null ? 0 : n; };
const pad4 = (v) => String(parseInt(String(v).replace(/\D/g, ''), 10) || 0).padStart(4, '0');

/** Product lines from "1. 21" PLAZMA BASS / 2. 24HF TOP" or multi-line text or the JSON column. */
function splitItems(desc, qty, amount, json) {
  // 1) JSON column (if the old app stored it)
  try {
    const arr = JSON.parse(String(json || '').trim() || '[]');
    if (Array.isArray(arr) && arr.length) {
      const out = arr.map((x) => {
        if (!x || typeof x !== 'object') return null;
        const name = L.txt(x.name || x.product || x.item || x.description || x.desc, 200);
        if (!name) return null;
        const q = L.num(x.qty || x.quantity), a = L.num(x.amount || x.rate || x.price);
        return { product: name, qty: q && q > 0 ? q : 1, amount: a && a > 0 ? a : 0 };
      }).filter(Boolean);
      if (out.length) return out;
    }
  } catch (e) { /* not JSON — use the text */ }
  // 2) text: one product per line, or "1. … / 2. …"
  const text = String(desc || '').replace(/\r/g, '');
  let parts = text.split(/\n|\s\/\s*(?=\d+[.)])|;\s*(?=\d+[.)])/).map((x) => x.trim()).filter(Boolean);
  if (parts.length <= 1 && /\s\/\s/.test(text) && /^\s*\d+[.)]/.test(text)) parts = text.split(/\s\/\s/).map((x) => x.trim()).filter(Boolean);
  const q0 = L.num(qty), a0 = L.num(amount);
  const items = parts.map((p) => {
    let name = p.replace(/^\d+\s*[.)]\s*/, '').trim(), q = 1;
    const mq = name.match(/\s[xX×]\s*(\d+)\s*$/);
    if (mq) { q = parseInt(mq[1], 10); name = name.slice(0, mq.index).trim(); }
    return { product: L.txt(name, 200), qty: q, amount: 0 };
  }).filter((x) => x.product);
  if (items.length === 1) {
    if (q0 && q0 > 0) items[0].qty = q0;
    if (a0 && a0 > 0) items[0].amount = Math.round(a0 / items[0].qty * 100) / 100;   // old "Amount" = line total → price per piece
  }
  return items;
}

/** Download one tab as CSV text: the tab's own link (with #gid=) if given, else by tab name. */
async function fetchTab(st, tab, fetchFn) {
  const own = String(st[TABS[tab].key] || '').trim();
  let url;
  if (own && /[#?&]gid=\d+/.test(own)) url = IMS.csvUrl(own);
  else {
    const id = (String(own || st.imp_url || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || [])[1];
    if (!id) throw new Error('Old sheet link is not set.');
    url = 'https://docs.google.com/spreadsheets/d/' + id + '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(TABS[tab].name);
  }
  const res = await (fetchFn || fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('"' + TABS[tab].name + '": Google answered ' + res.status + ' — is the sheet shared "Anyone with the link"?');
  const text = await res.text();
  if (/^\s*<!DOCTYPE html|<html/i.test(text.slice(0, 200))) throw new Error('"' + TABS[tab].name + '": Google sent a sign-in page — share the sheet as "Anyone with the link → Viewer".');
  return text;
}
/** CSV → array of {heading: value} using the heading names (column order does not matter). */
function rowsOf(text) {
  const rows = IMS.parseCsv(text);
  if (!rows.length) return [];
  const heads = rows[0].map(norm);
  return rows.slice(1).map((r, i) => {
    const o = { _row: i + 2 };
    heads.forEach((h, k) => { if (h && o[h] === undefined) o[h] = String(r[k] == null ? '' : r[k]).trim(); });
    return o;
  }).filter((o) => Object.keys(o).some((k) => k !== '_row' && o[k]));
}
const g = (o, ...names) => { for (const n of names) { const v = o[norm(n)]; if (v) return v; } return ''; };

// ═══════════════════════════════════════════════════════════════════════
//  READ + MAP everything (used by Preview and Import)
// ═══════════════════════════════════════════════════════════════════════
async function readAll(st, fetchFn) {
  const data = {}, problems = [];
  for (const t of Object.keys(TABS)) {
    try { data[t] = rowsOf(await fetchTab(st, t, fetchFn)); }
    catch (e) { data[t] = []; problems.push(String(e.message || e).slice(0, 200)); }
  }
  const staffNames = (st._staff || []);
  const staffOf = (v) => { const s = String(v || '').trim(); const f = staffNames.find((n) => n.toLowerCase() === s.toLowerCase()); return f || s; };

  // ── enquiries ──
  const enqs = [], seenE = {};
  data.enq.forEach((r) => {
    const no = normEnq(g(r, 'Enq No.', 'Enquiry No.'));
    if (!no) { if (g(r, 'Customer Name', 'Mobile No.')) problems.push('Enquiry tab row ' + r._row + ': no enquiry number — skipped'); return; }
    if (seenE[no]) { problems.push('Enquiry tab row ' + r._row + ': ' + no + ' appears twice — first one kept'); return; }
    seenE[no] = 1;
    const phone = L.phone10(g(r, 'Mobile No.', 'Phone Number'));
    const ms = oldDate(g(r, 'Date')) || oldDate(g(r, 'Quotation Sent Date'));
    if (!ms) problems.push('Enquiry ' + no + ': date "' + g(r, 'Date') + '" not understood — today used');
    const raw = g(r, 'Status').toLowerCase();
    let status = 'Enquiry';
    if (/deliver/.test(raw)) status = 'Delivered';
    else if (/lost|cancel|not interest/.test(raw)) status = 'Lost Customer';
    else if (/order/.test(raw)) status = 'Ordered';
    else if (/quot/.test(raw) || g(r, 'Quotation Sent Date')) status = 'Quotation Sent';
    const extra = [['Organisation', 'Organisation'], ['Purpose of Visit', 'Purpose'], ['Category', 'Category'], ['Venue Type', 'Venue'], ['Audience Size', 'Audience'],
      ['Install Support', 'Install support'], ['Planning Help', 'Planning help'], ['Launch Timeline', 'Timeline'], ['Budget', 'Budget'], ['Type of sale', 'Type of sale'],
      ['Order Confirmation', 'Order confirmation'], ['Expected Date', 'Expected date'], ['Quotation', 'Quotation'], ['Quotation Note', 'Quotation note'], ['Qty Available', 'Qty available']]
      .map(([h, l]) => { const v = g(r, h); return v ? l + ': ' + v : ''; }).filter(Boolean);
    if (raw && ['enquiry', 'delivered', 'lost customer', 'quotation sent', 'ordered'].indexOf(raw) < 0) extra.push('Old status: ' + g(r, 'Status'));
    const items = splitItems(g(r, 'Item Description'), g(r, 'Qty'), g(r, 'Amount'), g(r, 'Item Details (JSON)'));
    if (!items.length && L.num(g(r, 'Amount'))) extra.push('Amount: ' + g(r, 'Amount'));
    // follow-ups: JSON log, else Follow-up 1…10, else the history text
    const fus = [];
    try {
      const log = JSON.parse(g(r, 'Follow-up Log (JSON)') || '[]');
      if (Array.isArray(log)) log.forEach((x) => {
        if (!x) return;
        const note = L.txt(typeof x === 'string' ? x : (x.notes || x.note || x.remarks || x.text || JSON.stringify(x)), 500);
        if (note) fus.push({ notes: note, ms: oldDate(x.date || x.ts || x.time) || null, by: L.txt(x.by || x.doneBy || '', 60), type: L.txt(x.type || '', 20) });
      });
    } catch (e) { /* not JSON */ }
    if (!fus.length) for (let k = 1; k <= 10; k++) { const v = g(r, 'Follow-up ' + k); if (v) fus.push({ notes: L.txt(v, 500), ms: oldDate((v.match(/\d{1,2}[-\/]\d{1,2}[-\/]\d{4}(?:\s+\d{1,2}:\d{2}(?:\s*[AP]M)?)?/i) || [])[0]) }); }
    if (!fus.length && g(r, 'Follow-up History')) fus.push({ notes: L.txt(g(r, 'Follow-up History'), 500), ms: null });
    enqs.push({ no, ms: ms || L.nowMs(), customer: L.txt(g(r, 'Customer Name'), 120) || ('Customer ' + no), phone, place: L.txt(g(r, 'Place'), 120),
                platform: L.txt(g(r, 'Sales Platform'), 40), staff: staffOf(g(r, 'Sales Head')), priority: L.txt(g(r, 'Priority'), 20),
                notes: L.txt([g(r, 'Notes')].concat(extra).filter(Boolean).join('\n'), 1000), status, items, fus,
                quoteSent: oldDate(g(r, 'Quotation Sent Date')) });
  });

  // ── quotations ──
  const quotes = [], seenQ = {};
  data.quotes.forEach((r) => {
    const n = String(g(r, 'Quote No.')).replace(/\D/g, '');
    if (!n) return;
    const no = 'OLD-QT' + n; if (seenQ[no]) return; seenQ[no] = 1;
    const src = g(r, 'Source Key'), enq = normEnq(src);
    const lines = splitItems(g(r, 'Item Description'), '', '', '').map((x, k) => ({ sl: k + 1, product: x.product, qty: x.qty, gst: 18, rate: 0, net: 0 }));
    quotes.push({ no, enq: /enq/i.test(src) || /enq/i.test(g(r, 'Source Type')) ? enq : enq, ms: oldDate(g(r, 'Date')) || L.nowMs(),
                  total: money(g(r, 'Total')), lines, sent: /^y/i.test(g(r, 'Sent')), customer: g(r, 'Customer Name'), phone: L.phone10(g(r, 'Phone Number')) });
  });

  // ── orders (Regular / Package tabs) ──
  const orders = [];
  const ordTab = (rows, type, prefix) => rows.forEach((r) => {
    const n = g(r, 'Or. No.', 'Order No.'); if (!String(n).replace(/\D/g, '')) return;
    const no = prefix + pad4(n);
    const enq = normEnq(g(r, 'Enquiry No.', 'Enq No.'));
    const stockTxt = g(r, 'Stock available');
    const delivered = /deliver/i.test(g(r, 'Status'));
    const ms = oldDate(g(r, 'Quotation Sent Date')) || oldDate(g(r, 'Expected Date')) || L.nowMs();
    const info = [['Store keeper Check point', 'Store check'], ['Fitting', 'Fitting'], ['Billing', 'Billing'], ['LR. NO.', 'LR No.'], ['Transportation', 'Transport'], ['Quotation', 'Quotation']]
      .map(([h, l]) => { const v = g(r, h); return v ? [l, v] : null; }).filter(Boolean);
    orders.push({ no, type, enq, ms, customer: L.txt(g(r, 'Full Name', 'Customer Name'), 120), phone: L.phone10(g(r, 'Phone Number')),
                  items: splitItems(g(r, 'Item Description'), g(r, 'Qty'), '', ''), total: money(g(r, 'Total Receivable')),
                  advance: money(g(r, 'Advance Receivable')), final: money(g(r, 'Final Payment')), due: money(g(r, 'Due')),
                  stockTxt, checked: /avail|order|partial/i.test(stockTxt), inStore: /^avail/i.test(stockTxt) || delivered,
                  delivered, deliveryMs: oldDate(g(r, 'Expected Date')), info, src: TABS[type === 'Regular' ? 'reg' : 'pkg'].name });
  });
  ordTab(data.reg, 'Regular', 'OLD-REG-');
  ordTab(data.pkg, 'Package', 'OLD-PKG-');
  // ── Sales data (delivered) — skip enquiries that already have an order above ──
  const hasOrder = new Set(orders.map((o) => o.enq).filter(Boolean));
  let salesSkipped = 0;
  data.sales.forEach((r) => {
    const n = g(r, 'Or. No.'); if (!String(n).replace(/\D/g, '')) return;
    const enq = normEnq(g(r, 'Enquiry No.'));
    if (enq && hasOrder.has(enq)) { salesSkipped++; return; }
    const ms = oldDate(g(r, 'Delivered Date')) || oldDate(g(r, 'Expected Date')) || L.nowMs();
    orders.push({ no: 'OLD-SAL-' + pad4(n), type: /pack/i.test(g(r, 'Type of Sale')) ? 'Package' : 'Regular', enq, ms,
                  customer: L.txt(g(r, 'Full Name'), 120), phone: L.phone10(g(r, 'Phone Number')),
                  items: splitItems(g(r, 'Item Description'), g(r, 'Qty'), '', ''), total: money(g(r, 'Total Receivable')),
                  advance: money(g(r, 'Advance Receivable')), final: money(g(r, 'Final Payment')), due: money(g(r, 'Due')),
                  stockTxt: '', checked: true, inStore: true, delivered: true, deliveryMs: ms,
                  info: [['LR. NO.', g(r, 'LR. NO.')], ['Transport', g(r, 'Transportation')]].filter((x) => x[1]), src: 'Sales data' });
  });
  return { enqs, quotes, orders, problems, salesSkipped, rows: { enq: data.enq.length, quotes: data.quotes.length, reg: data.reg.length, pkg: data.pkg.length, sales: data.sales.length } };
}

// ═══════════════════════════════════════════════════════════════════════
//  PREVIEW (nothing saved)
// ═══════════════════════════════════════════════════════════════════════
async function loadSettings() {
  return withRead(async (db) => {
    const [st, staff, have] = await Promise.all([L.settings(db), L.staffList(db),
      db.query("select 'E:'||enq_no k from mgx.enquiries union all select 'O:'||order_no from mgx.orders union all select 'Q:'||quote_no from mgx.quotations")]);
    st._staff = staff.filter((s) => s.active).map((s) => s.name);
    return { success: true, st, have: new Set(have.rows.map((r) => r.k)) };
  });
}
async function preview(fetchFn) {
  const pre = await loadSettings(); if (!pre.success) return pre;
  if (!pre.st.imp_url && !pre.st.imp_enq_url) return { success: false, error: 'Paste the old sheet link first and press Save.' };
  const d = await readAll(pre.st, fetchFn);
  const cut = L.nowMs() - 30 * 864e5;
  const newE = d.enqs.filter((e) => !pre.have.has('E:' + e.no)), newO = d.orders.filter((o) => !pre.have.has('O:' + o.no)), newQ = d.quotes.filter((q) => !pre.have.has('Q:' + q.no));
  const sum = (l, f) => l.reduce((t, x) => t + f(x), 0);
  return { success: true, preview: {
    rows: d.rows, salesSkipped: d.salesSkipped,
    enquiries: { found: d.enqs.length, new: newE.length, already: d.enqs.length - newE.length,
                 open30: newE.filter((e) => ['Enquiry', 'Quotation Sent'].indexOf(e.status) >= 0 && e.ms >= cut).length,
                 followups: sum(newE, (e) => e.fus.length), items: sum(newE, (e) => e.items.length),
                 byStatus: newE.reduce((m, e) => { m[e.status] = (m[e.status] || 0) + 1; return m; }, {}) },
    quotations: { found: d.quotes.length, new: newQ.length },
    orders: { found: d.orders.length, new: newO.length, regular: newO.filter((o) => o.type === 'Regular').length, package: newO.filter((o) => o.type === 'Package').length,
              open: newO.filter((o) => !o.delivered).length, total: sum(newO, (o) => o.total), paid: sum(newO, (o) => o.advance + o.final) },
    problems: d.problems.slice(0, 50), problemCount: d.problems.length,
    sample: newE.slice(0, 3).map((e) => ({ no: e.no, date: L.fmtDate(e.ms), customer: e.customer, phone: e.phone, status: e.status, items: e.items.map((i) => i.product + ' x' + i.qty).join(', '), fus: e.fus.length }))
  } };
}

// ═══════════════════════════════════════════════════════════════════════
//  IMPORT (batches of 100; skips anything already there)
// ═══════════════════════════════════════════════════════════════════════
let running = false;
async function runImport(ctx, user, fetchFn) {
  if (running) return { success: true, message: 'Import is already running in the background — check "Last import" in a minute.' };
  running = true;
  const note = (msg) => withTx(async (db) => { await L.setSetting(db, 'imp_last_result', msg, 'System'); return { success: true }; }, true);
  const c = { enq: 0, items: 0, fus: 0, quotes: 0, orders: 0, pays: 0, fmsEnq: 0, fmsOrd: 0, linked: 0 };
  const label = () => c.enq + ' enquiries, ' + c.quotes + ' quotations, ' + c.orders + ' orders, ' + c.pays + ' payments, ' + c.fus + ' follow-ups';
  try {
    const pre = await loadSettings(); if (!pre.success) return pre;
    const d = await readAll(pre.st, fetchFn);
    if (!d.enqs.length && !d.orders.length) { const m = 'Nothing found to import. ' + d.problems.slice(0, 3).join(' | '); await note(m); return { success: false, error: m }; }
    const bx = await withRead(async (db) => {
      const [st, hol, staff, steps] = await Promise.all([L.settings(db), L.holidays(db), L.staffList(db), E.loadSteps(db)]);
      return { success: true, b: { st, hol, staff, steps, cal: L.makeCalendar(st, hol) } };
    });
    const b = bx.b, by = 'Import (old sheet)', cut = L.nowMs() - 30 * 864e5;
    // platforms used in the old sheet are added to the dropdown list (so these enquiries can be edited)
    const plats = L.listOf(b.st.platforms), more = Array.from(new Set(d.enqs.map((e) => e.platform).filter((p) => p && plats.indexOf(p) < 0)));
    if (more.length) await withTx(async (db) => { await L.setSetting(db, 'platforms', plats.concat(more).join(','), by); return { success: true }; }, true);

    const step = async (list, fn, what) => {
      for (let k = 0; k < list.length; k += BATCH) {
        const part = list.slice(k, k + BATCH);
        const r = await withTx((db) => fn(db, part), true);
        if (!r.success) throw new Error(what + ' (rows ' + (k + 1) + '–' + (k + part.length) + '): ' + r.error);
        await note('Importing… ' + what + ' ' + Math.min(k + BATCH, list.length) + ' of ' + list.length + ' — ' + label());
      }
    };
    // 1) enquiries + items + follow-ups
    await step(d.enqs.filter((e) => !pre.have.has('E:' + e.no)), async (db, part) => {
      for (const e of part) {
        const ins = await db.query(`insert into mgx.enquiries(enq_no, enq_date, customer, phone, place, platform, staff, priority, notes, added_by, status, created_at, created_by, updated_by)
                                    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) on conflict (enq_no) do nothing returning enq_no`,
          [e.no, ymd(e.ms), e.customer, e.phone, e.place, e.platform, e.staff, e.priority, e.notes, by, e.status, new Date(e.ms), by]);
        if (!ins.rowCount) continue;
        c.enq++;
        let sl = 1;
        for (const it of e.items) { await db.query('insert into mgx.enquiry_items(enq_no, sl, product, qty, amount) values ($1,$2,$3,$4,$5)', [e.no, sl++, it.product, it.qty, it.amount]); c.items++; }
        for (const f of e.fus) {
          await db.query("insert into mgx.followups(kind, ref_no, enq_no, fu_type, notes, done_by, ts) values ('ENQ',$1,$1,$2,$3,$4,$5)",
            [e.no, ['Call', 'WhatsApp', 'Visit', 'Email'].indexOf(f.type) >= 0 ? f.type : 'Call', f.notes, f.by || by, new Date(f.ms || e.ms)]);
          c.fus++;
        }
      }
      return { success: true };
    }, 'enquiries');
    // 2) quotations
    await step(d.quotes.filter((q) => !pre.have.has('Q:' + q.no)), async (db, part) => {
      for (const q of part) {
        if (!q.enq) continue;
        const ins = await db.query('insert into mgx.quotations(quote_no, enq_no, items, total, created_by, created_at) values ($1,$2,$3,$4,$5,$6) on conflict (quote_no) do nothing',
          [q.no, q.enq, JSON.stringify(q.lines), q.total, by, new Date(q.ms)]);
        if (ins.rowCount) c.quotes++;
        if (q.sent) await db.query("update mgx.enquiries set status='Quotation Sent' where enq_no=$1 and status='Enquiry'", [q.enq]);
      }
      return { success: true };
    }, 'quotations');
    // 3) orders + payments (+ Order FMS at the current stage for undelivered ones)
    await step(d.orders.filter((o) => !pre.have.has('O:' + o.no)), async (db, part) => {
      for (const o of part) {
        const enqRow = o.enq ? (await db.query('select customer, phone, place, staff from mgx.enquiries where enq_no=$1', [o.enq])).rows[0] : null;
        const ins = await db.query(`insert into mgx.orders(order_no, enq_no, order_type, order_date, customer, phone, place, staff, status, delivery_date, delivered_at, created_at, created_by, updated_by)
                                    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) on conflict (order_no) do nothing returning order_no`,
          [o.no, o.enq, o.type, ymd(o.ms), o.customer || (enqRow && enqRow.customer) || 'Customer', o.phone || (enqRow && enqRow.phone) || '', (enqRow && enqRow.place) || '',
           (enqRow && enqRow.staff) || '', o.delivered ? 'Delivered' : 'In Progress', o.deliveryMs ? ymd(o.deliveryMs) : null,
           o.delivered ? new Date(o.deliveryMs || o.ms) : null, new Date(o.ms), by]);
        if (!ins.rowCount) continue;
        c.orders++;
        let sl = 1;
        for (const it of o.items) {
          await db.query(`insert into mgx.order_items(order_no, sl, product, qty, amount, in_store, to_order, purchase_status, checked_at, updated_by)
                          values ($1,$2,$3,$4,0,$5,$6,$7,$8,$9)`,
            [o.no, sl++, it.product, it.qty, o.inStore ? it.qty : 0, o.inStore ? 0 : it.qty, o.inStore ? 'Available at Store' : 'To order', o.checked ? new Date() : null, by]);
        }
        // the old sheet has one total per order (no price per item) → one line carries the total, so Accounts shows the right balance
        if (o.total > 0) await db.query(`insert into mgx.order_items(order_no, sl, product, qty, amount, in_store, to_order, purchase_status, checked_at, stock_at_store, updated_by)
                                         values ($1,$2,'Order total (old sheet)',1,$3,1,0,'Available at Store',now(),'—',$4)`, [o.no, sl, o.total, by]);
        const payDay = ymd(o.ms);
        if (o.advance > 0) { await db.query("insert into mgx.payments(order_no, enq_no, pay_date, amount, mode, recorded_by, remarks) values ($1,$2,$3,$4,'Old record',$5,'Advance (old sheet)')", [o.no, o.enq, payDay, o.advance, by]); c.pays++; }
        if (o.final > 0) { await db.query("insert into mgx.payments(order_no, enq_no, pay_date, amount, mode, recorded_by, remarks) values ($1,$2,$3,$4,'Old record',$5,'Final payment (old sheet)')", [o.no, o.enq, ymd(o.deliveryMs || o.ms), o.final, by]); c.pays++; }
        for (const [k, v] of o.info) await L.hist(db, o.no, k + ' (old sheet: ' + o.src + ')', '', v, by);
        if (o.enq) await db.query(`update mgx.enquiries set status = case when $2 then 'Delivered' else 'Ordered' end where enq_no=$1 and status in ('Enquiry','Quotation Sent','Ordered')`, [o.enq, o.delivered]);
        if (!o.delivered) { await startOrderAtStage(db, b, ctx, o, by); c.fmsOrd++; }
      }
      return { success: true };
    }, 'orders');
    // 4) Enquiry FMS for old enquiries still open from the last 30 days (deadline from now)
    const openE = d.enqs.filter((e) => ['Enquiry', 'Quotation Sent'].indexOf(e.status) >= 0 && e.ms >= cut).map((e) => e.no);
    await step(openE, async (db, part) => {
      const rows = (await db.query(`select e.enq_no, e.customer from mgx.enquiries e where e.enq_no = any($1::text[]) and e.status in ('Enquiry','Quotation Sent')
                                    and not exists (select 1 from mgx.tasks t where t.flow='ENQ' and t.ref_no=e.enq_no)`, [part])).rows;
      for (const e of rows) { await E.startFlow(db, b, ctx, 'ENQ', e.enq_no, { enq_no: e.enq_no, customer: e.customer }, by); c.fmsEnq++; }
      return { success: true };
    }, 'Enquiry FMS');
    // 5) same customer in old and new enquiries → keep both, link with a note
    await withTx(async (db) => {
      const pairs = (await db.query(`select o.enq_no old_no, o.status old_status, n.enq_no new_no, n.notes new_notes
                                     from mgx.enquiries o join mgx.enquiries n on n.phone = o.phone and n.phone <> '' and n.enq_no <> o.enq_no
                                     where o.created_by = $1 and n.created_by <> $1 and position(o.enq_no in n.notes) = 0`, [by])).rows;
      for (const p of pairs) {
        const add = 'Same customer (old record): ' + p.old_no + ' — ' + p.old_status;
        const notes = (p.new_notes ? p.new_notes + '\n' : '') + add;
        await db.query('update mgx.enquiries set notes=$2, updated_at=now() where enq_no=$1', [p.new_no, notes.slice(0, 1000)]);
        await L.hist(db, p.new_no, 'notes', p.new_notes, notes, by);
        c.linked++;
      }
      return { success: true };
    }, true);
    const msg = 'Import finished ' + L.fmtTs(L.nowMs()) + ': ' + label() + '. FMS started for ' + c.fmsEnq + ' open enquiries and ' + c.fmsOrd + ' open orders; ' +
                c.linked + ' enquiries linked to an old record.' + (d.problems.length ? ' ' + d.problems.length + ' rows had problems (see Preview).' : '');
    await withTx(async (db) => { await L.setSetting(db, 'imp_last_result', msg, user || by); await L.log(db, ctx, 'IMPORT_OLD_DATA', msg, user || by); return { success: true }; }, true);
    return { success: true, message: msg, counters: c };
  } catch (e) {
    const msg = 'Import stopped: ' + String(e.message || e).slice(0, 300) + ' — saved so far: ' + label() + '. Press Import again to continue (nothing is doubled).';
    try { await note(msg); } catch (e2) { /* ignore */ }
    return { success: false, error: msg };
  } finally {
    running = false;
  }
}

/** Start an old (not delivered) order's FMS at the stage it has reached in the old sheet. */
async function startOrderAtStage(db, b, ctx, o, by) {
  const flow = o.type === 'Regular' ? 'REG' : 'PKG', steps = b.steps[flow] || [];
  if (!steps.length) return;
  const info = { enq_no: o.enq, customer: o.customer };
  const doneBefore = (trigger) => ({
    PAYMENT: o.advance > 0 || o.final > 0,
    STOCK_CHECKED: o.checked,
    PM_WA: true
  })[trigger] === true;
  await E.startFlow(db, b, ctx, flow, o.no, info, by);
  for (let guard = 0; guard < 25; guard++) {
    const t = (await db.query("select * from mgx.tasks where flow=$1 and ref_no=$2 and status='Pending' order by id desc limit 1", [flow, o.no])).rows[0];
    if (!t || !doneBefore(t.trigger)) break;
    await E.finishTask(db, b, t, 'Done (auto)', by, 'Done before import (old sheet)');
    if (t.step_no >= steps.length) break;
    await E.openTask(db, b, flow, o.no, t, t.step_no + 1, L.nowMs());
    await E.advance(db, b, ctx, flow, o.no, by);          // steps already true by state (stock in store, balance 0 …) finish by themselves
  }
}

module.exports = { TABS, preview, runImport, readAll, splitItems, normEnq, oldDate, rowsOf };
