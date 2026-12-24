'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IMS STOCK — reads Closing Stock from your IMS Google Sheet.
 *
 *  • Setup → IMS Stock: paste the sheet link (Share → "Anyone with the
 *    link" → Viewer) and the column letters (default A = SKU,
 *    B = Item Name, D = Closing Stock; row 1 = headings).
 *  • The server reads it every 2 minutes and when someone presses
 *    "↻ Refresh stock". It only READS the sheet — never writes to it.
 *  • Works with formulas (e.g. IMPORTRANGE from another sheet): a cell that
 *    shows "Loading…" or an error (#REF!, #N/A …) is NOT read as 0 — that
 *    product keeps its last good stock. If many cells are not ready, nothing
 *    is changed at all and the next read tries again.
 *  • Products are never deleted: items missing from the sheet keep
 *    their last stock.
 * ═══════════════════════════════════════════════════════════════════════
 */
const L = require('./lib');
const { withTx } = require('./db');

/** Google Sheet link → CSV download link of the same tab. */
function csvUrl(link) {
  const s = String(link || '').trim();
  const id = (s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || [])[1];
  if (!id) return '';
  const gid = (s.match(/[#?&]gid=(\d+)/) || [])[1] || '0';
  return 'https://docs.google.com/spreadsheets/d/' + id + '/export?format=csv&gid=' + gid;
}
/** Column letter (A, B … AA) → 0-based index. */
function colIndex(letter, dflt) {
  const s = String(letter || '').trim().toUpperCase();
  if (!/^[A-Z]{1,2}$/.test(s)) return dflt;
  let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
/** Small, safe CSV reader (quotes, commas and new lines inside quotes). */
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** A cell a formula has not finished: "Loading…", #REF!, #N/A, #VALUE!, #ERROR! … */
function notReady(v) {
  const s = String(v == null ? '' : v).trim();
  return /^loading/i.test(s) || /^#(REF|N\/A|VALUE|ERROR|NAME|DIV\/0|NUM|NULL|SPILL|CALC)\b/i.test(s) || /^#[A-Z\/0!?]+$/.test(s);
}
/**
 * CSV text → [{name, sku, stock}]
 *  • empty Closing Stock = 0 (as before)
 *  • a "not ready" name or stock cell → the row is skipped (counted in list.notReady), so it keeps its last stock
 *  • any other text in Closing Stock (e.g. "abc") → skipped as well, never read as 0
 */
function readProducts(text, st) {
  const ni = colIndex(st.ims_name_col, 1), si = colIndex(st.ims_stock_col, 3), ki = colIndex(st.ims_sku_col, 0);
  const out = [], seen = {};
  let bad = 0, sample = '';
  parseCsv(text).slice(1).forEach((r) => {
    const rawName = r[ni], rawStock = r[si];
    if (notReady(rawName) || notReady(rawStock)) { bad++; if (!sample) sample = String(notReady(rawStock) ? rawStock : rawName).trim().slice(0, 30); return; }
    const name = L.txt(rawName, 200); if (!name) return;
    const key = name.toLowerCase(); if (seen[key]) return; seen[key] = 1;
    const blank = String(rawStock == null ? '' : rawStock).trim() === '';
    const stock = L.num(rawStock);
    if (!blank && stock === null) { bad++; if (!sample) sample = String(rawStock).trim().slice(0, 30); return; }
    out.push({ name, sku: L.txt(r[ki], 60), stock: stock === null ? 0 : Math.round(stock) });
  });
  out.notReady = bad; out.sample = sample;
  return out;
}

/** Read a shared Google Sheet tab as CSV text. Throws a clear message if Google refuses. */
async function fetchSheet(link, fetchFn) {
  const url = csvUrl(link);
  if (!url) throw new Error('Sheet link is not set.');
  const res = await (fetchFn || fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('Google answered ' + res.status + ' — is the sheet shared "Anyone with the link"?');
  const text = await res.text();
  if (/^\s*<!DOCTYPE html|<html/i.test(text.slice(0, 200))) throw new Error('Google sent a sign-in page — share the sheet as "Anyone with the link → Viewer".');
  return text;
}

/**
 * Quotation templates sheet → [{name, items:[{product, qty, rate, gst, notes}]}]
 * One row per product; rows with the same Template Name form one template (order kept).
 * Empty Qty → 1, empty Amount → 0. Row 1 = headings.
 */
function readTemplates(text, st) {
  const ti = colIndex(st.tpl_name_col, 0), pi = colIndex(st.tpl_product_col, 2), qi = colIndex(st.tpl_qty_col, 3),
        ri = colIndex(st.tpl_rate_col, 4), ni = st.tpl_note_col ? colIndex(st.tpl_note_col, -1) : -1;
  const map = {}, order = [];
  parseCsv(text).slice(1).forEach((r) => {
    const name = L.txt(r[ti], 100), product = L.txt(r[pi], 200);
    if (!name || !product) return;
    if (!map[name]) { map[name] = []; order.push(name); }
    if (map[name].length >= 100) return;
    const q = L.num(r[qi]), a = L.num(r[ri]);
    map[name].push({ product, qty: q !== null && q > 0 ? q : 1, rate: a !== null && a >= 0 ? a : 0, gst: 18,
                     notes: ni >= 0 ? L.txt(r[ni], 300) : '' });
  });
  return order.slice(0, 200).map((n) => ({ name: n, items: map[n] }));
}
let tplRunning = false;
/** Read the quotation templates sheet into mgx.quote_templates (source = 'sheet'). Never deletes. */
async function syncTemplates(ctx, user, fetchFn) {
  if (tplRunning) return { success: false, error: 'Templates are already being refreshed — wait a moment.' };
  tplRunning = true;
  try {
    const st = await withTx(async (db) => ({ success: true, st: await L.settings(db) }), false);
    if (!st.success) return st;
    if (!csvUrl(st.st.tpl_url)) return { success: false, error: 'Quotation templates sheet link is not set (Setup → Quote Templates).' };
    let list;
    try { list = readTemplates(await fetchSheet(st.st.tpl_url, fetchFn), st.st); }
    catch (e) {
      const msg = 'Templates read failed: ' + String(e.message || e).slice(0, 200);
      await withTx(async (db) => { await L.setSetting(db, 'tpl_last_result', msg, 'System'); return { success: true }; }, true);
      return { success: false, error: msg };
    }
    if (!list.length) return { success: false, error: 'No templates found in the sheet — check the column letters in Setup.' };
    return await withTx(async (db) => {
      for (const t of list) {
        const r = await db.query("update mgx.quote_templates set items=$2, active=true, updated_at=now(), updated_by=$3 where source='sheet' and name=$1",
          [t.name, JSON.stringify(t.items), L.txt(user, 60) || 'Auto']);
        if (!r.rowCount) await db.query("insert into mgx.quote_templates(name, items, source, updated_by) values ($1,$2,'sheet',$3)", [t.name, JSON.stringify(t.items), L.txt(user, 60) || 'Auto']);
      }
      // templates removed from the sheet are kept but switched off
      await db.query("update mgx.quote_templates set active=false, updated_at=now() where source='sheet' and active and not (name = any($1::text[]))", [list.map((t) => t.name)]);
      const msg = list.length + ' templates (' + list.reduce((n, t) => n + t.items.length, 0) + ' lines) read at ' + L.fmtTs(L.nowMs());
      await L.setSetting(db, 'tpl_last_result', msg, user || 'System');
      await L.log(db, ctx, 'TEMPLATES_SYNC', msg, user || 'System');
      return { success: true, message: 'Quotation templates refreshed: ' + list.length + ' templates.' };
    }, true);
  } catch (e) {
    return { success: false, error: 'Templates refresh failed: ' + String(e.message || e).slice(0, 200) };
  } finally {
    tplRunning = false;
  }
}

let running = false;
/** Read the IMS sheet and update the products table. fetchFn can be replaced in tests. */
async function syncIms(ctx, user, fetchFn) {
  if (running) return { success: false, error: 'Stock is already being refreshed — wait a moment.' };
  running = true;
  try {
    const st = await withTx(async (db) => ({ success: true, st: await L.settings(db) }), false);
    if (!st.success) return st;
    const url = csvUrl(st.st.ims_url);
    if (!url) return { success: false, error: 'IMS sheet link is not set (Setup → IMS Stock).' };
    let text;
    try {
      const res = await (fetchFn || fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error('Google answered ' + res.status + ' — is the sheet shared "Anyone with the link"?');
      text = await res.text();
      if (/^\s*<!DOCTYPE html|<html/i.test(text.slice(0, 200))) throw new Error('Google sent a sign-in page — share the sheet as "Anyone with the link → Viewer".');
    } catch (e) {
      const msg = 'IMS read failed: ' + String(e.message || e).slice(0, 200);
      await withTx(async (db) => { await L.setSetting(db, 'ims_last_result', msg, 'System'); return { success: true }; }, true);
      return { success: false, error: msg };
    }
    const list = readProducts(text, st.st);
    const bad = list.notReady || 0;
    // the linked sheet is still loading / not connected → change NOTHING, keep the last good stock, try again next read
    if (bad && (!list.length || bad >= Math.max(5, Math.ceil((list.length + bad) * 0.2)))) {
      const msg = 'IMS not read at ' + L.fmtTs(L.nowMs()) + ': ' + bad + ' rows show "' + list.sample + '" (sheet formulas still loading / IMPORTRANGE not allowed). ' +
                  'Last good stock is kept — will try again in 2 minutes.';
      await withTx(async (db) => { await L.setSetting(db, 'ims_last_result', msg, 'System'); await L.log(db, ctx, 'IMS_NOT_READY', msg, user || 'System'); return { success: true }; }, true);
      return { success: false, error: msg };
    }
    if (!list.length) return { success: false, error: 'No products found in the IMS sheet — check the column letters in Setup.' };
    return await withTx(async (db) => {
      for (let i = 0; i < list.length; i += 500) {
        const part = list.slice(i, i + 500);
        await db.query(`insert into mgx.products(name_key, name, sku, stock, source, active, updated_at)
                        select lower(x.name), x.name, x.sku, x.stock, 'ims', true, now()
                        from jsonb_to_recordset($1::jsonb) as x(name text, sku text, stock numeric)
                        on conflict (name_key) do update set name=excluded.name, sku=excluded.sku, stock=excluded.stock,
                          source='ims', active=true, updated_at=now()`, [JSON.stringify(part)]);
      }
      const msg = list.length + ' products read from IMS at ' + L.fmtTs(L.nowMs()) +
                  (bad ? ' (' + bad + ' rows not ready — e.g. "' + list.sample + '" — they keep their last stock)' : '');
      await L.setSetting(db, 'ims_last_sync', L.fmtTs(L.nowMs()), user || 'System');
      await L.setSetting(db, 'ims_last_result', msg, user || 'System');
      await L.log(db, ctx, 'IMS_SYNC', msg, user || 'System');
      return { success: true, message: 'Stock refreshed: ' + list.length + ' products.' + (bad ? ' ' + bad + ' rows were not ready and kept their last stock.' : '') };
    }, true);
  } catch (e) {
    return { success: false, error: 'Stock refresh failed: ' + String(e.message || e).slice(0, 200) };
  } finally {
    running = false;
  }
}

module.exports = { csvUrl, colIndex, parseCsv, fetchSheet, readProducts, notReady, syncIms, readTemplates, syncTemplates };
