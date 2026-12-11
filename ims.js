'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IMS STOCK — reads Closing Stock from your IMS Google Sheet.
 *
 *  • Setup → IMS Stock: paste the sheet link (Share → "Anyone with the
 *    link" → Viewer) and the column letters (default A = SKU,
 *    B = Item Name, D = Closing Stock; row 1 = headings).
 *  • The server reads it every 10 minutes and when someone presses
 *    "↻ Refresh stock". It only READS the sheet — never writes to it.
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
/** CSV text → [{name, sku, stock}] */
function readProducts(text, st) {
  const ni = colIndex(st.ims_name_col, 1), si = colIndex(st.ims_stock_col, 3), ki = colIndex(st.ims_sku_col, 0);
  const out = [], seen = {};
  parseCsv(text).slice(1).forEach((r) => {
    const name = L.txt(r[ni], 200); if (!name) return;
    const key = name.toLowerCase(); if (seen[key]) return; seen[key] = 1;
    const stock = L.num(r[si]);
    out.push({ name, sku: L.txt(r[ki], 60), stock: stock === null ? 0 : Math.round(stock) });
  });
  return out;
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
      const msg = list.length + ' products read from IMS at ' + L.fmtTs(L.nowMs());
      await L.setSetting(db, 'ims_last_sync', L.fmtTs(L.nowMs()), user || 'System');
      await L.setSetting(db, 'ims_last_result', msg, user || 'System');
      await L.log(db, ctx, 'IMS_SYNC', msg, user || 'System');
      return { success: true, message: 'Stock refreshed: ' + list.length + ' products.' };
    }, true);
  } catch (e) {
    return { success: false, error: 'Stock refresh failed: ' + String(e.message || e).slice(0, 200) };
  } finally {
    running = false;
  }
}

module.exports = { csvUrl, colIndex, parseCsv, readProducts, syncIms };
