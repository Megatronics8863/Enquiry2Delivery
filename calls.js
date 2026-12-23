'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NODZO CALL LOG → ENQUIRIES + MISSED-CALL FMS
 *
 *  Reads the Nodzo Google Sheet (shared "Anyone with the link → Viewer")
 *  every minute and when "↻ Read calls now" is pressed. Calls can also be
 *  pushed instantly to the "instant link" (/hook/nodzo/<secret>) by Nodzo,
 *  Zapier, Make or a Google Sheet script — then they appear within seconds. Never writes
 *  to the sheet. Every call is stored once (mgx.calls, by Call ID).
 *
 *  Rules (as agreed):
 *   • One enquiry per customer phone number. All calls of that number are
 *     counted on it. A new enquiry is made if the number has no enquiry yet,
 *     or nothing happened on its last enquiry (calls, follow-ups, changes) for
 *     more than "nz_new_days" (default 30) days — e.g. an old imported customer
 *     calling again. The new enquiry gets a note linking the earlier one.
 *   • Agent Name → "Staff Who Attended": OFFICE = Subiya (Setup → Nodzo,
 *     "Agent names"), other names are matched with the staff list.
 *   • Direction: missed = Missed call, inbound = Incoming, outbound =
 *     Outgoing, no_answer = customer did not answer.
 *   • Missed Call FMS: a missed call opens a "Call back" task (Planned time
 *     from the call time). A connected call (incoming / outgoing with
 *     duration) after it closes the task with the real call time.
 *   • A connected call also counts for Enquiry FMS steps set to
 *     "Talked to customer on phone".
 *   • Every caller's enquiry runs the Enquiry FMS (like a typed enquiry); for
 *     older calls the first deadline is counted from the import time.
 *   • Missed-call "Call back" tasks are made only for calls after the sheet
 *     was connected ("nz_since") — old missed calls are just counted.
 *   • Staff, owner and Purchase Manager numbers and the "Ignore numbers" list are skipped.
 * ═══════════════════════════════════════════════════════════════════════
 */
const crypto = require('crypto');
const L = require('./lib');
const E = require('./engine');
const IMS = require('./ims');
const { oldDate } = require('./import');      // understands 23/11/2026, 10:35:47 · 23-Nov-2026 · 07:20 PM …
const { withTx, withRead, query } = require('./db');
const AI = require('./aiitems');
const NO_FMS = ['Window Shopper', 'Service Call', 'Internal Call'];      // statuses with no Enquiry FMS / Missed Call FMS                 // 🤖 products named in the Nodzo AI summary

const DIR_LABEL = { missed: 'Missed', inbound: 'Incoming', outbound: 'Outgoing', no_answer: 'No answer' };

/** Nodzo direction text → missed / inbound / outbound / no_answer */
function dirKey(v) {
  const s = String(v || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s.indexOf('miss') === 0) return 'missed';
  if (s.indexOf('no_ans') === 0 || s === 'noanswer' || s === 'not_answered' || s === 'unanswered') return 'no_answer';
  if (s.indexOf('in') === 0) return 'inbound';
  if (s.indexOf('out') === 0) return 'outbound';
  return s.slice(0, 20) || 'unknown';
}
/** "01:26" or "1:02:05" or "86" → seconds */
function durSec(v) {
  const t = String(v == null ? '' : v).trim();
  if (!t) return 0;
  if (t.indexOf(':') >= 0) {
    const p = t.split(':').map(Number);
    if (p.some((x) => isNaN(x))) return 0;
    return Math.max(0, Math.round(p.reduce((a, x) => a * 60 + x, 0)));
  }
  const n = L.num(t); return n === null ? 0 : Math.max(0, Math.round(n));
}
const mmss = (sec) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
/** A call that really connected (talked): incoming or outgoing with some duration. */
const connected = (c) => (c.direction === 'inbound' || c.direction === 'outbound') && c.duration > 0;

/** "OFFICE=Subiya, Arif=Arif" → {office: 'Subiya', arif: 'Arif'} */
function parseAgentMap(s) {
  const m = {};
  String(s || '').split(/[,\n]/).forEach((x) => { const i = x.indexOf('='); if (i > 0) m[x.slice(0, i).trim().toLowerCase()] = x.slice(i + 1).trim(); });
  return m;
}
function phoneList(s) { return String(s || '').split(/[,\s\n]+/).map(L.phone10).filter(Boolean); }

/** Sheet text → list of calls (oldest first). Rows without a valid phone or date are skipped. */
function readCalls(text, st, staffNames) {
  const col = (k, d) => IMS.colIndex(st[k], d);
  const ci = { at: col('nz_date_col', 0), agent: col('nz_agent_col', 2), phone: col('nz_phone_col', 4), name: col('nz_name_col', 5),
               dir: col('nz_dir_col', 6), dur: col('nz_dur_col', 7), status: col('nz_status_col', 8), type: col('nz_type_col', 9),
               ai: col('nz_ai_col', 10), lead: col('nz_lead_col', 11), sent: col('nz_sent_col', 12), sum: col('nz_sum_col', 13), id: col('nz_id_col', 14) };
  const map = parseAgentMap(st.nz_agent_map);
  const lower = {}; staffNames.forEach((n) => { lower[n.toLowerCase()] = n; });
  const dflt = lower[String(st.nz_default_staff || '').toLowerCase()] || staffNames[0] || '';
  const out = [], seen = {}, skipped = { noPhone: 0, badDate: 0, badDateSample: '' };
  IMS.parseCsv(text).slice(1).forEach((r) => {
    if (!r.some((x) => String(x || '').trim())) return;                       // empty row
    const phone = L.phone10(r[ci.phone]); if (!phone) { skipped.noPhone++; return; }
    const raw = String(r[ci.at] || '').trim();
    const ms = L.parseTs(raw.replace(',', ' ').replace(/\s+/g, ' ').trim()) ?? oldDate(raw);
    if (ms === null || ms === undefined) { skipped.badDate++; if (!skipped.badDateSample) skipped.badDateSample = raw.slice(0, 40); return; }
    const agent = L.txt(r[ci.agent], 60);
    const mapped = map[agent.toLowerCase()];
    const staff = (mapped && lower[mapped.toLowerCase()]) || lower[agent.toLowerCase()] || dflt;
    const direction = dirKey(r[ci.dir]);
    let id = L.txt(r[ci.id], 80);
    if (!id) id = 'h' + crypto.createHash('sha1').update(ms + '|' + phone + '|' + agent + '|' + direction).digest('hex').slice(0, 24);
    if (seen[id]) return; seen[id] = 1;
    out.push({ id, ms, phone, name: L.txt(r[ci.name], 120), agent, staff, direction, duration: durSec(r[ci.dur]),
               status: L.txt(r[ci.status], 40), type: L.txt(r[ci.type], 40), ai: L.txt(r[ci.ai], 20), lead: L.txt(r[ci.lead], 20),
               sentiment: L.txt(r[ci.sent], 40), summary: L.txt(r[ci.sum], 2000) });
  });
  out.sort((a, b) => a.ms - b.ms);
  out.skipped = skipped;                                                      // why rows were not used (shown in "Last read")
  return out;
}
/**
 * Calls pushed to the instant link (JSON) → same call objects as readCalls().
 * Accepts one call, a list, or {calls:[…]} / {data:…}. Field names are matched loosely,
 * e.g. "Customer Phone" / customer_phone / phone, "Direction" / direction / call_direction.
 */
function fromPayload(body, st, staffNames) {
  let arr = body;
  if (arr && !Array.isArray(arr) && typeof arr === 'object') arr = arr.calls || arr.data || arr.records || arr.call || arr;
  if (!Array.isArray(arr)) arr = [arr];
  const map = parseAgentMap(st.nz_agent_map);
  const lower = {}; staffNames.forEach((n) => { lower[n.toLowerCase()] = n; });
  const dflt = lower[String(st.nz_default_staff || '').toLowerCase()] || staffNames[0] || '';
  const out = [], seen = {}, skipped = { noPhone: 0, badDate: 0, badDateSample: '' };
  arr.slice(0, 500).forEach((x) => {
    if (!x || typeof x !== 'object') return;
    const f = {}; Object.keys(x).forEach((k) => { f[String(k).toLowerCase().replace(/[^a-z0-9]/g, '')] = x[k]; });
    const pick = (...names) => { for (const n of names) { const v = f[n]; if (v !== undefined && v !== null && String(v).trim() !== '') return v; } return ''; };
    const phone = L.phone10(pick('customerphone', 'customernumber', 'phone', 'phonenumber', 'mobile', 'caller', 'callernumber', 'from', 'to', 'number'));
    if (!phone) { skipped.noPhone++; return; }
    const t = pick('datetimeist', 'datetime', 'date', 'timestamp', 'calltime', 'starttime', 'startedat', 'createdat', 'time');
    let ms = null;
    if (typeof t === 'number' || /^\d{10,13}$/.test(String(t))) { const n = Number(t); ms = n < 1e12 ? n * 1000 : n; }
    else if (t) { const raw = String(t).trim(); ms = L.parseTs(raw.replace(',', ' ').replace(/\s+/g, ' ').trim()) ?? oldDate(raw); if (ms === null || ms === undefined) { const d = Date.parse(raw); ms = isNaN(d) ? null : d; } }
    if (ms === null || ms === undefined) ms = L.nowMs();                         // no time sent → the time it arrived
    const agent = L.txt(pick('agentname', 'agent', 'staff', 'user', 'agentemail'), 60);
    const mapped = map[agent.toLowerCase()];
    const staff = (mapped && lower[mapped.toLowerCase()]) || lower[agent.toLowerCase()] || dflt;
    const direction = dirKey(pick('direction', 'calldirection', 'type', 'calltype'));
    let id = L.txt(pick('callid', 'id', 'uuid', 'callsid'), 80);
    if (!id) id = 'h' + crypto.createHash('sha1').update(ms + '|' + phone + '|' + agent + '|' + direction).digest('hex').slice(0, 24);
    if (seen[id]) return; seen[id] = 1;
    out.push({ id, ms, phone, name: L.txt(pick('customername', 'name', 'contactname', 'callername'), 120), agent, staff, direction,
               duration: durSec(pick('duration', 'durationsec', 'durationseconds', 'callduration')), status: L.txt(pick('callstatus', 'status'), 40),
               type: L.txt(pick('calltype'), 40), ai: L.txt(pick('aiscore'), 20), lead: L.txt(pick('leadscore'), 20),
               sentiment: L.txt(pick('sentiment'), 40), summary: L.txt(pick('summary', 'callsummary', 'notes'), 2000) });
  });
  out.sort((a, b) => a.ms - b.ms);
  out.skipped = skipped;
  return out;
}
/** "skipped: 3 without phone, 2 date not understood (e.g. "…"), 5 own/ignored numbers" */
function skipText(list, ignored) {
  const k = (list && list.skipped) || {}, parts = [];
  if (k.noPhone) parts.push(k.noPhone + ' without a 10-digit phone');
  if (k.badDate) parts.push(k.badDate + ' date not understood (e.g. "' + k.badDateSample + '")');
  if (ignored) parts.push(ignored + ' staff / owner / ignored numbers');
  return parts.length ? ' | skipped: ' + parts.join(', ') : '';
}

let running = false;
const BATCH = 100;                 // customers (phone numbers) per save — keeps every save short

/**
 * Read the Nodzo sheet and update enquiries / calls / missed-call tasks.
 * Works in batches of 100 customers: each batch is saved on its own (all or nothing for
 * that batch), so a big first import never blocks the app and progress is never lost.
 * fetchFn can be replaced in tests. Returns {success, message, counters}.
 */
async function syncCalls(ctx, user, fetchFn, given) {
  if (running) {
    // calls pushed by the instant link must never be dropped: wait for the running read to finish (max ~60 s)
    if (!given) return { success: true, message: 'Calls are already being read in the background — check "Last read" in a minute.' };
    for (let i = 0; i < 120 && running; i++) await new Promise((r) => setTimeout(r, 500));
    if (running) return { success: false, error: 'Busy reading calls — please send again.' };
  }
  running = true;
  const counters = { calls: 0, newEnq: 0, toExisting: 0, tasks: 0, callbacks: 0 };
  const note = (msg) => withTx(async (db) => { await L.setSetting(db, 'nz_last_result', msg, 'System'); return { success: true }; }, true);
  try {
    // 1) what is already stored + settings (read only)
    const pre = await withRead(async (db) => {
      const [st, staff, hol, steps, known] = await Promise.all([L.settings(db), L.staffList(db), L.holidays(db), E.loadSteps(db),
        db.query('select call_id from mgx.calls')]);
      return { success: true, st, staff, hol, steps, known: new Set(known.rows.map((r) => r.call_id)) };
    });
    if (!pre.success) return pre;
    const st = pre.st;
    const staffNames = pre.staff.filter((x) => x.active).map((x) => x.name);
    if (!given && !IMS.csvUrl(st.nz_url)) return { success: false, error: 'Nodzo sheet link is not set (Setup → Nodzo Calls).' };
    // 2) read the sheet (or use the calls pushed by the instant link)
    let list;
    try { list = given ? fromPayload(given, st, staffNames) : readCalls(await IMS.fetchSheet(st.nz_url, fetchFn), st, staffNames); }
    catch (e) {
      const msg = 'Nodzo read failed: ' + String(e.message || e).slice(0, 200);
      await note(msg);
      return { success: false, error: msg };
    }
    // skipped: Ignore list + every staff number + owner + Purchase Manager (internal calls are not enquiries)
    const ignore = new Set(phoneList(st.nz_ignore).concat(pre.staff.map((x) => x.phone).filter(Boolean), phoneList(st.owner_whatsapp), phoneList(st.pm_whatsapp)));
    const fresh = list.filter((c) => !pre.known.has(c.id) && !ignore.has(c.phone));
    const ignored = list.filter((c) => !pre.known.has(c.id) && ignore.has(c.phone)).length;
    const newest = list.length ? ' — newest call in sheet: ' + L.fmtTs(list[list.length - 1].ms) : '';
    // calls the app already has, whose details Nodzo filled in later (summary, scores, status) → update them
    const upd = await updateKnownCalls(ctx, list.filter((c) => pre.known.has(c.id)), counters);
    const updText = upd ? ', ' + upd + ' calls updated (new summary / status)' + (counters.aiItems ? ', 🤖 ' + counters.aiItems + ' products from call summaries' : '') : '';
    if (!fresh.length) {
      if (given) return { success: true, message: upd ? upd + ' calls updated (new summary / status).' : 'No new calls in this message (already stored or own number).', counters };
      const started = await ensureFms(ctx, b0(pre), counters);
      await note('No new calls (checked ' + L.fmtTs(L.nowMs()) + ', ' + list.length + ' calls in sheet, all already in the app' + newest + ')' + updText + skipText(list, ignored) + (started ? ' — Enquiry FMS started for ' + started + ' enquiries' : ''));
      return { success: true, message: 'No new calls.' + (started ? ' Enquiry FMS started for ' + started + ' enquiries.' : ''), counters };
    }
    // 3) "since": calls before the sheet was first connected are history (counted, no tasks)
    let since = L.parseTs(st.nz_since);
    if (since === null) {
      since = L.nowMs();
      await withTx(async (db) => { await L.setSetting(db, 'nz_since', L.fmtTs(since), 'System'); return { success: true }; }, true);
    }
    const b = { st, hol: pre.hol, staff: pre.staff, steps: pre.steps, cal: L.makeCalendar(st, pre.hol) };
    const platforms = L.listOf(st.platforms);
    const platform = platforms.indexOf(st.nz_platform) >= 0 ? st.nz_platform : (platforms.indexOf('Phone') >= 0 ? 'Phone' : platforms[0] || 'Phone');
    const newDays = Math.max(0, parseInt(st.nz_new_days, 10) || 30) * 864e5;
    // product list for "🤖 products from the call summary" (read once; a failure only switches this extra off)
    let ai = [];
    if (fresh.some((c) => c.summary)) {
      try { ai = AI.prepare((await query('select name from mgx.products where active')).rows); } catch (e) { ai = []; }
    }
    // group by phone (each phone = one customer), oldest first caller first
    const byPhone = {};
    fresh.forEach((c) => { (byPhone[c.phone] = byPhone[c.phone] || []).push(c); });
    const phones = Object.keys(byPhone).sort((a, c) => byPhone[a][0].ms - byPhone[c][0].ms);
    const total = phones.length;
    // 4) one short save per batch
    for (let k = 0; k < phones.length; k += BATCH) {
      const part = phones.slice(k, k + BATCH);
      const r = await withTx((db) => saveBatch(db, ctx, b, part, byPhone, { since, platform, newDays, staffNames, ai }, counters), true);
      if (!r.success) {
        const msg = 'Stopped after ' + counters.calls + ' calls (' + counters.newEnq + ' new enquiries): ' + r.error + ' — press "Read calls now" to continue.';
        await note(msg);
        return { success: false, error: msg };
      }
      if (k + BATCH < phones.length) await note('Reading… ' + Math.min(k + BATCH, total) + ' of ' + total + ' customers done (' + counters.calls + ' calls, ' + counters.newEnq + ' new enquiries)');
    }
    const started = await ensureFms(ctx, b, counters);
    const msg = counters.calls + ' new calls ' + (given ? 'received by instant link' : 'read') + ' at ' + L.fmtTs(L.nowMs()) + ' — ' + counters.newEnq + ' new enquiries, ' +
                counters.toExisting + ' calls added to existing enquiries (same phone), ' +
                counters.tasks + ' missed-call tasks, ' + counters.callbacks + ' called back' + (counters.aiItems ? ', 🤖 ' + counters.aiItems + ' products from call summaries' : '') + (started ? ', Enquiry FMS started for ' + started + ' older enquiries' : '') +
                updText + newest + skipText(list, ignored);
    await withTx(async (db) => { await L.setSetting(db, 'nz_last_result', msg, user || 'System'); await L.log(db, ctx, 'NODZO_SYNC', msg, user || 'System'); return { success: true }; }, true);
    return { success: true, message: msg, counters };
  } catch (e) {
    const msg = 'Reading calls failed: ' + String(e.message || e).slice(0, 200);
    try { await note(msg); } catch (e2) { /* ignore */ }
    return { success: false, error: msg };
  } finally {
    running = false;
  }
}

/**
 * Calls already in the app whose details changed in Nodzo (the AI summary, scores, sentiment
 * and status usually arrive a few minutes after the call).
 *  • only status / duration / scores / sentiment / summary are updated (the database refuses anything else)
 *  • a value is never blanked: an empty value from Nodzo keeps what the app has
 *  • every old value is written to the history first (who: "Nodzo", when: now)
 *  • a new summary adds its 🤖 products to the open enquiry for staff to check (same rules as new calls)
 *  • a failure here is only noted; new calls are still saved
 * Returns how many calls were updated.
 */
const UPD_COLS = [['direction', 'direction'], ['duration', 'duration_sec'], ['status', 'call_status'], ['type', 'call_type'],
                  ['ai', 'ai_score'], ['lead', 'lead_score'], ['sentiment', 'sentiment'], ['summary', 'summary']];
async function updateKnownCalls(ctx, list, counters) {
  if (!list.length) return 0;
  try {
    const r = await withTx(async (db) => {
      const have = {};
      for (let k = 0; k < list.length; k += 2000) {
        (await db.query(`select call_id, enq_no, phone, call_at, direction, duration_sec, call_status, call_type, ai_score, lead_score, sentiment, summary
                         from mgx.calls where call_id = any($1::text[])`, [list.slice(k, k + 2000).map((c) => c.id)])).rows.forEach((x) => { have[x.call_id] = x; });
      }
      const changed = [];
      for (const c of list) {
        const old = have[c.id]; if (!old) continue;
        const set = {};
        UPD_COLS.forEach(([f, col]) => {
          const nv = f === 'duration' ? (Number(c[f]) || 0) : L.txt(c[f], f === 'summary' ? 2000 : 40);
          const ov = f === 'duration' ? (Number(old[col]) || 0) : String(old[col] || '');
          if (f === 'duration' ? (nv > 0 && nv !== ov) : (nv !== '' && nv !== ov)) set[col] = { ov, nv };
        });
        if (Object.keys(set).length) changed.push({ c, old, set });
      }
      if (!changed.length) return { success: true, n: 0, ai: [] };
      const hist = [];
      for (const ch of changed) {
        const cols = Object.keys(ch.set);
        await db.query(`update mgx.calls set ${cols.map((col, i) => col + '=$' + (i + 2)).join(', ')}, updated_at=now() where call_id=$1`,
          [ch.c.id].concat(cols.map((col) => ch.set[col].nv)));
        cols.forEach((col) => hist.push({ ref: ch.old.enq_no || ch.c.id, field: 'call ' + L.fmtTs(L.toMs(ch.old.call_at)) + ' · ' + col,
                                          ov: String(ch.set[col].ov).slice(0, 500), nv: String(ch.set[col].nv).slice(0, 500) }));
      }
      await db.query(`insert into mgx.history(ref_no, field, old_value, new_value, changed_by)
                      select x.ref, x.field, x.ov, x.nv, 'Nodzo' from jsonb_to_recordset($1::jsonb) as x(ref text, field text, ov text, nv text)`, [JSON.stringify(hist)]);
      // a summary that is new / changed → 🤖 products for its enquiry
      const withSum = changed.filter((ch) => ch.set.summary && ch.old.enq_no);
      if (withSum.length) {
        let prepared = [];
        try { prepared = AI.prepare((await db.query('select name from mgx.products where active')).rows); } catch (e) { prepared = []; }
        if (prepared.length) {
          const enqs = (await db.query("select enq_no, status, customer from mgx.enquiries where enq_no = any($1::text[])", [withSum.map((ch) => ch.old.enq_no)])).rows;
          const enqOf = {}, byKey = {};
          enqs.forEach((e) => { enqOf[e.enq_no] = { enq_no: e.enq_no, status: e.status, customer: e.customer }; });
          withSum.forEach((ch) => { if (enqOf[ch.old.enq_no]) (byKey[ch.old.enq_no] = byKey[ch.old.enq_no] || []).push({ summary: ch.set.summary.nv, ms: L.toMs(ch.old.call_at) }); });
          await addAiItems(db, ctx, Object.keys(byKey), byKey, enqOf, prepared, counters);
        }
      }
      await L.log(db, ctx, 'NODZO_CALL_UPDATE', changed.length + ' calls updated: ' + changed.slice(0, 20).map((ch) => ch.c.id + ' (' + Object.keys(ch.set).join(',') + ')').join('; '), 'Nodzo');
      return { success: true, n: changed.length };
    }, true);
    if (!r.success) { console.log('[nodzo] call update failed: ' + r.error); return 0; }
    counters.updated = r.n;
    return r.n;
  } catch (e) {
    console.log('[nodzo] call update failed: ' + (e && e.message));
    return 0;
  }
}

/** Settings bundle used by the FMS engine. */
function b0(pre) { return { st: pre.st, hol: pre.hol, staff: pre.staff, steps: pre.steps, cal: L.makeCalendar(pre.st, pre.hol) }; }

/**
 * Every open enquiry (Enquiry / Quotation Sent) must be in the Enquiry FMS.
 * Enquiries made from older calls (before this rule) get their steps now —
 * the deadline is counted from now, so they don't all show up as "late".
 * Done in batches of 50 so the app stays free for staff.
 */
async function ensureFms(ctx, b, counters) {
  if (!(b.steps.ENQ || []).length) return 0;
  let started = 0;
  for (let round = 0; round < 200; round++) {
    const r = await withTx(async (db) => {
      // only enquiries recorded on / after the "FMS from" date (older ones never get FMS)
      const rows = (await db.query(`select e.enq_no, e.customer from mgx.enquiries e
                                    where e.status in ('Enquiry','Quotation Sent') and e.created_at >= $1 and coalesce(e.list_note,'') = ''
                                      and not exists (select 1 from mgx.tasks t where t.flow='ENQ' and t.ref_no=e.enq_no)
                                    order by e.created_at limit 50`, [new Date(L.fmsFromMs(b.st) || 0)])).rows;
      for (const e of rows) await E.startFlow(db, b, ctx, 'ENQ', e.enq_no, { enq_no: e.enq_no, customer: e.customer }, 'Nodzo');
      return { success: true, n: rows.length };
    }, true);
    if (!r.success || !r.n) break;
    started += r.n;
    if (r.n < 50) break;
  }
  if (counters) counters.fmsStarted = started;
  return started;
}

/** Save one batch of customers: few database trips for the whole batch (bulk inserts). */
async function saveBatch(db, ctx, b, phones, byPhone, o, counters) {
  // latest enquiry of every phone in the batch — one trip
  const latest = {};
  // last activity = newest of: enquiry date, its last call, its last follow-up, its last change (imported old records count by their own date)
  (await db.query(`select distinct on (e.phone) e.enq_no, e.phone, e.status, e.customer, coalesce(e.list_note,'') list_note,
                     greatest(e.created_at,
                              coalesce((select max(c.call_at) from mgx.calls c where c.enq_no = e.enq_no), e.created_at),
                              coalesce((select max(f.ts) from mgx.followups f where f.ref_no = e.enq_no and f.done_by not like 'Import%'), e.created_at),
                              case when e.created_by like 'Import%' then e.created_at else e.updated_at end) as last_at
                   from mgx.enquiries e where e.phone = any($1::text[]) order by e.phone, e.created_at desc`, [phones])).rows.forEach((r) => { latest[r.phone] = r; });
  // decide: link to existing enquiry, or make a new one
  let nextN = null;
  const newRows = [], enqOf = {}, startFms = [];
  for (const phone of phones) {
    const calls = byPhone[phone], first = calls[0], name = (calls.find((c) => c.name) || {}).name || '';
    const enq = latest[phone];
    // same customer, but nothing happened on the last enquiry for more than N days (default 30) → this call starts a NEW enquiry
    // (an "Internal Call" number — staff, office — never gets a new enquiry: its calls just stay on the same record)
    const stale = enq && enq.status !== 'Internal Call' && first.ms - L.toMs(enq.last_at) > o.newDays;
    if (!enq || stale) {
      if (nextN === null) nextN = await nextEnqN(db, b.st);
      const enqNo = 'ENQ' + String(nextN++).padStart(4, '0');
      const staffName = first.staff || o.staffNames[0] || '';
      const cust = name || (enq && !/^Caller \d{10}$/.test(enq.customer) ? enq.customer : '') || ('Caller ' + phone);
      newRows.push({ enq_no: enqNo, enq_date: L.fmtDate(first.ms).split('-').reverse().join('-'), customer: cust, phone,
                     staff: staffName, at: new Date(first.ms).toISOString(),
                     notes: 'Created automatically from Nodzo call log (' + (DIR_LABEL[first.direction] || first.direction) + ' call ' + L.fmtTs(first.ms) + ')' +
                            (enq ? '\nSame customer (earlier enquiry): ' + enq.enq_no + ' — ' + enq.status : '') });
      enqOf[phone] = { enq_no: enqNo, status: 'Enquiry', customer: cust, isNew: true };
      startFms.push(phone);                                     // every caller is an Enquiry FMS record (deadline counted from now)
    } else {
      enqOf[phone] = { enq_no: enq.enq_no, status: enq.status, customer: enq.customer, isNew: false, note: enq.list_note };
      counters.toExisting += calls.length;
      if (name && /^Caller \d{10}$/.test(enq.customer)) {     // first time we learn the caller's name
        await db.query("update mgx.enquiries set customer=$2, updated_at=now(), updated_by='Nodzo' where enq_no=$1", [enq.enq_no, name]);
        await L.hist(db, enq.enq_no, 'customer', enq.customer, name, 'Nodzo');
        await db.query('update mgx.tasks set customer=$2 where ref_no=$1 or enq_no=$1', [enq.enq_no, name]);
        enqOf[phone].customer = name;
      }
    }
  }
  if (newRows.length) {
    // new enquiries + their "new enquiry" action + history line — three trips for the whole batch
    await db.query(`insert into mgx.enquiries(enq_no, enq_date, customer, phone, place, platform, staff, priority, notes, added_by, status, created_at, created_by, updated_by)
                    select x.enq_no, x.enq_date::date, x.customer, x.phone, '', $2, x.staff, '', x.notes, x.staff, 'Enquiry', x.at::timestamptz, 'Nodzo', 'Nodzo'
                    from jsonb_to_recordset($1::jsonb) as x(enq_no text, enq_date text, customer text, phone text, staff text, at text, notes text)`,
      [JSON.stringify(newRows), o.platform]);
    await db.query(`insert into mgx.events(ref_no, kind, done_by) select x, 'NEW_ENQUIRY', 'Nodzo' from unnest($1::text[]) as x`, [newRows.map((x) => x.enq_no)]);
    await db.query(`insert into mgx.action_log(action, details, user_name, ip, device)
                    select 'NODZO_ENQUIRY', x.enq_no || ' | ' || x.customer || ' | ' || x.phone, 'Nodzo', $2, $3 from jsonb_to_recordset($1::jsonb) as x(enq_no text, customer text, phone text)`,
      [JSON.stringify(newRows), (ctx && ctx.ip) || '', (ctx && ctx.device) || '']);
    counters.newEnq += newRows.length;
  }
  // all calls of the batch — one trip (append-only; a stored Call ID is never changed)
  const rows = [];
  phones.forEach((p) => byPhone[p].forEach((c) => rows.push(Object.assign({ enq: enqOf[p].enq_no }, c))));
  await db.query(`insert into mgx.calls(call_id, call_at, phone, customer_name, agent, staff, direction, duration_sec, call_status, call_type, ai_score, lead_score, sentiment, summary, enq_no)
                  select x.id, to_timestamp(x.ms/1000.0), x.phone, x.name, x.agent, x.staff, x.direction, x.duration, x.status, x.type, x.ai, x.lead, x.sentiment, x.summary, x.enq
                  from jsonb_to_recordset($1::jsonb) as x(id text, ms bigint, phone text, name text, agent text, staff text, direction text, duration int,
                       status text, type text, ai text, lead text, sentiment text, summary text, enq text)
                  on conflict (call_id) do nothing`, [JSON.stringify(rows)]);
  counters.calls += rows.length;
  // 🤖 products named in the call's AI summary → added to the enquiry for staff to check (append only)
  if (o.ai && o.ai.length) await addAiItems(db, ctx, phones, byPhone, enqOf, o.ai, counters);
  // FMS — only for calls after the sheet was connected (live calls); history makes no tasks
  for (const phone of phones) {
    const e = enqOf[phone];
    if (NO_FMS.indexOf(e.status) >= 0) continue;   // Window Shopper / Service Call / Internal Call → calls saved, NO FMS tasks
    if (e.note) continue;                          // 📝 note written in the Enquiry List (not sales) → calls saved, NO FMS tasks
    if (startFms.indexOf(phone) >= 0) await E.startFlow(db, b, ctx, 'ENQ', e.enq_no, { enq_no: e.enq_no, customer: e.customer }, 'Nodzo');
    for (const c of byPhone[phone]) {
      if (c.ms < o.since) continue;
      if (c.direction === 'missed' && b.steps.CALL.length) {
        const open = await db.query("select 1 from mgx.tasks where flow='CALL' and ref_no=$1 and status='Pending' limit 1", [e.enq_no]);
        if (!open.rowCount) {
          await E.openTask(db, b, 'CALL', e.enq_no, { enq_no: e.enq_no, customer: e.customer }, 1, c.ms);
          counters.tasks++;
        }
      } else if (connected(c)) {
        // missed-call task done by this call (only if the call came after the missed call)
        const lastMissed = L.toMs((await db.query("select max(call_at) m from mgx.calls where enq_no=$1 and direction='missed' and call_at <= to_timestamp($2/1000.0)", [e.enq_no, c.ms])).rows[0].m);
        const t = (await db.query("select * from mgx.tasks where flow='CALL' and ref_no=$1 and status='Pending' order by id desc limit 1 for update", [e.enq_no])).rows[0];
        if (t && lastMissed && c.ms >= lastMissed) {
          await E.finishTask(db, b, t, 'Done', c.staff || 'Nodzo', (DIR_LABEL[c.direction] || '') + ' call ' + mmss(c.duration) + ' at ' + L.fmtTs(c.ms), c.ms);
          counters.callbacks++;
          if (t.step_no < b.steps.CALL.length) await E.openTask(db, b, 'CALL', e.enq_no, t, t.step_no + 1, c.ms);
        }
        // counts for Enquiry FMS steps "Talked to customer on phone"
        await E.event(db, e.enq_no, 'CALL_TALK', c.staff || 'Nodzo');
        await E.advance(db, b, ctx, 'ENQ', e.enq_no, c.staff || 'Nodzo');
      }
    }
  }
  return { success: true };
}
/**
 * Products from the Nodzo AI summary → enquiry items marked "🤖 from call … — check".
 *  • only open enquiries (Enquiry / Quotation Sent)
 *  • only IMS / product-list names; a product the enquiry already has (or ever had) is never added again
 *  • never changes or removes an existing item
 */
async function addAiItems(db, ctx, phones, byPhone, enqOf, prepared, counters) {
  const want = {};                                         // enq_no → [{product, qty, ms}]
  for (const phone of phones) {
    const e = enqOf[phone];
    if (!e || ['Enquiry', 'Quotation Sent'].indexOf(e.status) < 0) continue;
    for (const c of byPhone[phone]) {
      if (!c.summary) continue;
      AI.findItems(c.summary, prepared).forEach((it) => { (want[e.enq_no] = want[e.enq_no] || []).push(Object.assign({ ms: c.ms }, it)); });
    }
  }
  const enqs = Object.keys(want);
  if (!enqs.length) return;
  const have = {}, maxSl = {};                             // what each enquiry already has — one trip
  (await db.query('select enq_no, lower(product) p, sl from mgx.enquiry_items where enq_no = any($1::text[])', [enqs])).rows.forEach((r) => {
    (have[r.enq_no] = have[r.enq_no] || {})[r.p] = 1; maxSl[r.enq_no] = Math.max(maxSl[r.enq_no] || 0, Number(r.sl) || 0);
  });
  const ins = [], logs = [];
  for (const enqNo of enqs) {
    const seen = have[enqNo] || {};
    let sl = maxSl[enqNo] || 0;
    const added = [];
    for (const it of want[enqNo]) {
      const key = it.product.toLowerCase();
      if (seen[key]) continue;
      seen[key] = 1;
      ins.push({ enq_no: enqNo, sl: ++sl, product: it.product, qty: it.qty, notes: '🤖 from call ' + L.fmtTs(it.ms) + ' — check' });
      added.push(it.product + ' x ' + it.qty);
    }
    if (added.length) logs.push({ enq_no: enqNo, details: enqNo + ' | ' + added.join(', ') });
  }
  if (!ins.length) return;
  await db.query(`insert into mgx.enquiry_items(enq_no, sl, product, qty, amount, notes)
                  select x.enq_no, x.sl, x.product, x.qty, 0, x.notes from jsonb_to_recordset($1::jsonb) as x(enq_no text, sl int, product text, qty numeric, notes text)`, [JSON.stringify(ins)]);
  await db.query(`insert into mgx.action_log(action, details, user_name, ip, device)
                  select 'AI_ITEMS', x.details, 'Nodzo AI', $2, $3 from jsonb_to_recordset($1::jsonb) as x(enq_no text, details text)`,
    [JSON.stringify(logs), (ctx && ctx.ip) || '', (ctx && ctx.device) || '']);
  counters.aiItems = (counters.aiItems || 0) + ins.length;
}

/** Next free enquiry number (as a number). */
async function nextEnqN(db, st) {
  const r = await db.query("select coalesce(max(substring(enq_no from '(\\d+)$')::bigint),0) m from mgx.enquiries where enq_no like 'ENQ%'");
  return Math.max(parseInt(st.next_ENQ, 10) || 1, (Number(r.rows[0].m) || 0) + 1);
}

module.exports = { syncCalls, fromPayload, readCalls, skipText, dirKey, durSec, DIR_LABEL, parseAgentMap, phoneList };
