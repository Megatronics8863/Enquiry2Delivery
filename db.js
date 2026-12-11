'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DATABASE CONNECTION (Supabase PostgreSQL)
 *
 *  • One connection pool for the whole server.
 *  • withTx(): runs a piece of work inside a transaction. If anything
 *    fails, NOTHING is saved (all-or-nothing) and a clear error comes back.
 *  • Saves run one at a time (advisory lock) so two people saving at the
 *    same moment can never get the same enquiry / order number.
 * ═══════════════════════════════════════════════════════════════════════
 */
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

// Return database values in simple, safe JS forms
types.setTypeParser(1082, (v) => v);                  // date      → 'yyyy-mm-dd' text (no timezone shift)
types.setTypeParser(1700, (v) => parseFloat(v));      // numeric   → number
types.setTypeParser(20, (v) => parseInt(v, 10));      // bigint    → number

let pool = null;

function getPool() {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (Render → Environment).');
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  pool = new Pool({
    connectionString: url,
    // Supabase needs SSL; its certificate chain is not in Node's default list, so we don't pin it.
    ssl: local ? false : { rejectUnauthorized: false },
    max: 8,                          // a few connections so page loads can run their queries side by side
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000
  });
  // A dropped idle connection must never crash the server
  pool.on('error', (err) => console.error('[db] idle connection error:', err.message));
  return pool;
}

/** Create / update the tables (safe to run every start). */
async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await getPool().query(sql);
}

/** Turn database errors into messages staff can understand. */
function friendly(err) {
  const msg = String((err && err.message) || err || 'Unknown error');
  if (err && err.code === '55P03') return 'The app is busy saving another entry. Please try again in a few seconds.';
  if (err && err.code === '23505') return 'This record already exists (duplicate number). Please refresh and try again.';
  if (/not allowed in the FMS|can not be changed/.test(msg)) return msg;
  if (/ECONNREFUSED|ENOTFOUND|timeout|terminated|Connection/i.test(msg)) return 'Database not reachable right now — please try again in a minute.';
  return msg.length > 300 ? msg.slice(0, 300) : msg;
}

/**
 * Run fn(client) in a transaction.
 *   write = true  → takes the "one save at a time" lock first.
 * If fn returns {success:false} the transaction is rolled back too,
 * so a half-finished save can never stay in the database.
 */
async function withTx(fn, write) {
  let client;
  try {
    client = await getPool().connect();
  } catch (e) {
    return { success: false, error: friendly(e) };
  }
  try {
    // one network trip: start + wait for our turn (saves run one at a time)
    await client.query(write ? "BEGIN; SET LOCAL lock_timeout = '20s'; SELECT pg_advisory_xact_lock(7316002)" : 'BEGIN');
    const res = await fn(client);
    if (res && res.success === false) await client.query('ROLLBACK');
    else await client.query('COMMIT');
    return res;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (e2) { /* ignore */ }
    console.error('[db] transaction failed:', e.message);
    return { success: false, error: friendly(e) };
  } finally {
    client.release();
  }
}

/**
 * Read-only work: no transaction, so independent queries can run side by side
 * (Promise.all) on several connections. Errors come back as {success:false}.
 */
async function withRead(fn) {
  try {
    return await fn(getPool());
  } catch (e) {
    console.error('[db] read failed:', e.message);
    return { success: false, error: friendly(e) };
  }
}

/** Simple one-off query outside a transaction (used for logging / health). */
async function query(sql, params) {
  return getPool().query(sql, params);
}

module.exports = { getPool, migrate, withTx, withRead, query, friendly };
