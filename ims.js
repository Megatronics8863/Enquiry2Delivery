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
 *  • LIVE: the "Stock-to-App" script in the IMS sheet sends the stock to
 *    /hook/ims/<secret> every minute (only when something changed) — pushIms().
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
function readProducts(text, st) { return readRows(parseCsv(text), st); }
/** Same, from a grid of cells (row 1 = headings) — used by the live push from the sheet script. */
function readRows(grid, st) {
  const ni = colIndex(st.ims_name_col, 1), si = colIndex(st.ims_stock_col, 3), ki = colIndex(st.ims_sku_col, 0);
  const out = [], seen = {};
  let bad = 0, sample = '';
  grid.slice(1).forEach((r) => {
    if (!Array.isArray(r)) return;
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
    return await applyList(ctx, user, readProducts(text, st.st), 'sheet read');
  } catch (e) {
    return { success: false, error: 'Stock refresh failed: ' + String(e.message || e).slice(0, 200) };
  } finally {
    running = false;
  }
}

/**
 * Save a product list (from the sheet read or the live push). Never deletes.
 * Returns {success, message, changed} — changed = how many products got a new stock / name / SKU,
 * so screens are refreshed only when something really changed.
 */
async function applyList(ctx, user, list, via) {
  {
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
      // what changes (stock / name / SKU / switched on again) — compared with what is saved now
      const now = {};
      (await db.query('select name_key, name, sku, stock, active, source from mgx.products where name_key = any($1::text[])', [list.map((x) => x.name.toLowerCase())]))
        .rows.forEach((r) => { now[r.name_key] = r; });
      const diff = list.filter((x) => { const o = now[x.name.toLowerCase()]; return !o || Number(o.stock) !== x.stock || o.name !== x.name || (o.sku || '') !== x.sku || !o.active || o.source !== 'ims'; });
      const changed = diff.length;
      for (let i = 0; i < diff.length; i += 500) {
        const part = diff.slice(i, i + 500);
        await db.query(`insert into mgx.products(name_key, name, sku, stock, source, active, updated_at)
                        select lower(x.name), x.name, x.sku, x.stock, 'ims', true, now()
                        from jsonb_to_recordset($1::jsonb) as x(name text, sku text, stock numeric)
                        on conflict (name_key) do update set name=excluded.name, sku=excluded.sku, stock=excluded.stock,
                          source='ims', active=true, updated_at=now()`, [JSON.stringify(part)]);
      }
      const msg = list.length + ' products read from IMS (' + via + ') at ' + L.fmtTs(L.nowMs()) + ' — ' + (changed ? changed + ' changed' : 'no change') +
                  (bad ? ' (' + bad + ' rows not ready — e.g. "' + list.sample + '" — they keep their last stock)' : '');
      await L.setSetting(db, 'ims_last_sync', L.fmtTs(L.nowMs()), user || 'System');
      await L.setSetting(db, 'ims_last_result', msg, user || 'System');
      // the action history gets a line only when stock changed (not every 2 minutes)
      if (changed) await L.log(db, ctx, 'IMS_SYNC', msg + ': ' + diff.slice(0, 15).map((x) => x.name + ' = ' + x.stock).join(', ') + (changed > 15 ? ' …' : ''), user || 'System');
      return { success: true, changed, message: 'Stock refreshed: ' + list.length + ' products, ' + changed + ' changed.' + (bad ? ' ' + bad + ' rows were not ready and kept their last stock.' : '') };
    }, true);
  }
}

/**
 * LIVE push from the IMS sheet script: body {rows:[[…row 1 headings…],[…],…]} (cells as shown in the sheet).
 * Same checks and column letters as the sheet read. Waits (max ~30 s) if a sheet read is running, so a push is never dropped.
 */
async function pushIms(ctx, body) {
  const grid = body && Array.isArray(body.rows) ? body.rows : null;
  if (!grid || grid.length < 2) return { success: false, error: 'No stock rows in the message.' };
  if (grid.length > 20001) return { success: false, error: 'Too many rows (max 20000).' };
  const clean = grid.map((r) => (Array.isArray(r) ? r.slice(0, 60).map((v) => (v == null ? '' : String(v).slice(0, 300))) : []));
  for (let i = 0; i < 60 && running; i++) await new Promise((r) => setTimeout(r, 500));
  if (running) return { success: false, error: 'Busy reading stock — send again.' };
  running = true;
  try {
    const st = await withTx(async (db) => ({ success: true, st: await L.settings(db) }), false);
    if (!st.success) return st;
    return await applyList(ctx, 'Stock-to-App (live)', readRows(clean, st.st), 'live');
  } catch (e) {
    return { success: false, error: 'Stock push failed: ' + String(e.message || e).slice(0, 200) };
  } finally {
    running = false;
  }
}

module.exports = { csvUrl, colIndex, parseCsv, fetchSheet, readProducts, readRows, notReady, syncIms, pushIms, readTemplates, syncTemplates };
