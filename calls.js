'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NODZO CALL LOG → ENQUIRIES + MISSED-CALL FMS
 *
 *  Reads the Nodzo Google Sheet (shared "Anyone with the link → Viewer")
 *  every 10 minutes and when "↻ Read calls now" is pressed. Never writes
 *  to the sheet. Every call is stored once (mgx.calls, by Call ID).
 *
 *  Rules (as agreed):
 *   • One enquiry per customer phone number. All calls of that number are
 *     counted on it. A new enquiry is made only if the number has no
 *     enquiry yet, or its last enquiry is closed (Ordered / Delivered /
 *     Lost) and older than "nz_new_days" (default 30) days.
 *   • Agent Name → "Staff Who Attended": OFFICE = Subiya (Setup → Nodzo,
 *     "Agent names"), other names are matched with the staff list.
 *   • Direction: missed = Missed call, inbound = Incoming, outbound =
 *     Outgoing, no_answer = customer did not answer.
 *   • Missed Call FMS: a missed call opens a "Call back" task (Planned time
 *     from the call time). A connected call (incoming / outgoing with
 *     duration) after it closes the task with the real call time.
 *   • A connected call also counts for Enquiry FMS steps set to
 *     "Talked to customer on phone".
 *   • Calls from before the sheet was connected ("nz_since") are recorded
 *     and counted, but do NOT create tasks or start FMS (no fake "late").
 *   • Staff, owner and Purchase Manager numbers and the "Ignore numbers" list are skipped.
 * ═══════════════════════════════════════════════════════════════════════
 */
const crypto = require('crypto');
const L = require('./lib');
const E = require('./engine');
const IMS = require('./ims');
const { withTx } = require('./db');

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
  const out = [], seen = {};
  IMS.parseCsv(text).slice(1).forEach((r) => {
    const phone = L.phone10(r[ci.phone]); if (!phone) return;
    const ms = L.parseTs(String(r[ci.at] || '').replace(',', ' ').replace(/\s+/g, ' ').trim()); if (ms === null) return;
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
  return out.sort((a, b) => a.ms - b.ms);
}

let running = false;
/**
 * Read the Nodzo sheet and update enquiries / calls / missed-call tasks.
 * fetchFn can be replaced in tests. Returns {success, message}.
 */
async function syncCalls(ctx, user, fetchFn) {
  if (running) return { success: false, error: 'Calls are already being read — wait a moment.' };
  running = true;
  try {
    const pre = await withTx(async (db) => {
      const st = await L.settings(db), staff = await L.staffList(db);
      const known = new Set((await db.query('select call_id from mgx.calls')).rows.map((r) => r.call_id));
      return { success: true, st, staff, known };
    }, false);
    if (!pre.success) return pre;
    const st = pre.st;
    if (!IMS.csvUrl(st.nz_url)) return { success: false, error: 'Nodzo sheet link is not set (Setup → Nodzo Calls).' };
    let list;
    const staffNames = pre.staff.filter((s) => s.active).map((s) => s.name);
    try { list = readCalls(await IMS.fetchSheet(st.nz_url, fetchFn), st, staffNames); }
    catch (e) {
      const msg = 'Nodzo read failed: ' + String(e.message || e).slice(0, 200);
      await withTx(async (db) => { await L.setSetting(db, 'nz_last_result', msg, 'System'); return { success: true }; }, true);
      return { success: false, error: msg };
    }
    // skipped: Ignore list + every staff number + owner + Purchase Manager (internal calls are not enquiries)
    const ignore = new Set(phoneList(st.nz_ignore).concat(pre.staff.map((s) => s.phone).filter(Boolean), phoneList(st.owner_whatsapp), phoneList(st.pm_whatsapp)));
    const fresh = list.filter((c) => !pre.known.has(c.id) && !ignore.has(c.phone)).slice(0, 5000);
    if (!fresh.length) {
      await withTx(async (db) => { await L.setSetting(db, 'nz_last_result', 'No new calls (checked ' + L.fmtTs(L.nowMs()) + ', ' + list.length + ' rows in sheet)', 'System'); return { success: true }; }, true);
      return { success: true, message: 'No new calls.' };
    }
    return await withTx(async (db) => {
      const s2 = await L.settings(db), hol = await L.holidays(db), staffNow = await L.staffList(db), steps = await E.loadSteps(db);
      const b = { st: s2, hol, staff: staffNow, steps, cal: L.makeCalendar(s2, hol) };
      let since = L.parseTs(s2.nz_since);
      if (since === null) { since = L.nowMs(); await L.setSetting(db, 'nz_since', L.fmtTs(since), 'System'); }
      const platforms = L.listOf(s2.platforms);
      const platform = platforms.indexOf(s2.nz_platform) >= 0 ? s2.nz_platform : (platforms.indexOf('Phone') >= 0 ? 'Phone' : platforms[0] || 'Phone');
      const newDays = Math.max(0, parseInt(s2.nz_new_days, 10) || 30) * 864e5;
      const counters = { calls: 0, newEnq: 0, tasks: 0, callbacks: 0 };

      // group by phone (each phone = one customer)
      const byPhone = {};
      fresh.forEach((c) => { (byPhone[c.phone] = byPhone[c.phone] || []).push(c); });
      for (const phone of Object.keys(byPhone)) {
        const calls = byPhone[phone];
        const first = calls[0], name = (calls.find((c) => c.name) || {}).name || '';
        // 1) which enquiry? latest one of this number, unless it is closed and old
        let enq = (await db.query('select enq_no, status, customer, created_at, updated_at from mgx.enquiries where phone=$1 order by created_at desc limit 1', [phone])).rows[0];
        const closed = enq && ['Ordered', 'Delivered', 'Lost Customer'].indexOf(enq.status) >= 0;
        if (!enq || (closed && first.ms - L.toMs(enq.updated_at) > newDays)) {
          const enqNo = await nextEnqNo(db, s2);
          const staffName = first.staff || staffNames[0] || '';
          await db.query(`insert into mgx.enquiries(enq_no, enq_date, customer, phone, place, platform, staff, priority, notes, added_by, status, created_by, updated_by)
                          values ($1,$2,$3,$4,'',$5,$6,'',$7,$6,'Enquiry','Nodzo','Nodzo')`,
            [enqNo, L.fmtDate(first.ms).split('-').reverse().join('-'), name || ('Caller ' + phone), phone, platform, staffName,
             'Created automatically from Nodzo call log (' + (DIR_LABEL[first.direction] || first.direction) + ' call ' + L.fmtTs(first.ms) + ')']);
          await E.event(db, enqNo, 'NEW_ENQUIRY', 'Nodzo');
          await L.log(db, ctx, 'NODZO_ENQUIRY', enqNo + ' | ' + (name || phone) + ' | ' + phone, 'Nodzo');
          enq = { enq_no: enqNo, status: 'Enquiry', customer: name || ('Caller ' + phone) };
          counters.newEnq++;
          // live calls start the Enquiry FMS like a typed enquiry; old history does not
          if (first.ms >= since) await E.startFlow(db, b, ctx, 'ENQ', enqNo, { enq_no: enqNo, customer: enq.customer }, 'Nodzo');
        } else if (name && /^Caller \d{10}$/.test(enq.customer)) {
          await db.query("update mgx.enquiries set customer=$2, updated_at=now(), updated_by='Nodzo' where enq_no=$1", [enq.enq_no, name]);
          await L.hist(db, enq.enq_no, 'customer', enq.customer, name, 'Nodzo');
          await db.query('update mgx.tasks set customer=$2 where ref_no=$1 or enq_no=$1', [enq.enq_no, name]);
          enq.customer = name;
        }
        // 2) store the calls (append-only; an already stored Call ID is never changed)
        await db.query(`insert into mgx.calls(call_id, call_at, phone, customer_name, agent, staff, direction, duration_sec, call_status, call_type, ai_score, lead_score, sentiment, summary, enq_no)
                        select x.id, to_timestamp(x.ms/1000.0), x.phone, x.name, x.agent, x.staff, x.direction, x.duration, x.status, x.type, x.ai, x.lead, x.sentiment, x.summary, $2
                        from jsonb_to_recordset($1::jsonb) as x(id text, ms bigint, phone text, name text, agent text, staff text, direction text, duration int,
                             status text, type text, ai text, lead text, sentiment text, summary text)
                        on conflict (call_id) do nothing`, [JSON.stringify(calls), enq.enq_no]);
        counters.calls += calls.length;
        // 3) FMS — only for calls after the sheet was connected
        for (const c of calls) {
          if (c.ms < since) continue;
          if (c.direction === 'missed' && b.steps.CALL.length) {
            const open = await db.query("select 1 from mgx.tasks where flow='CALL' and ref_no=$1 and status='Pending' limit 1", [enq.enq_no]);
            if (!open.rowCount) {
              await E.openTask(db, b, 'CALL', enq.enq_no, { enq_no: enq.enq_no, customer: enq.customer }, 1, c.ms);
              counters.tasks++;
            }
          } else if (connected(c)) {
            // missed-call task done by this call (only if the call came after the missed call)
            const lastMissed = L.toMs((await db.query("select max(call_at) m from mgx.calls where enq_no=$1 and direction='missed'", [enq.enq_no])).rows[0].m);
            const t = (await db.query("select * from mgx.tasks where flow='CALL' and ref_no=$1 and status='Pending' order by id desc limit 1 for update", [enq.enq_no])).rows[0];
            if (t && lastMissed && c.ms >= lastMissed) {
              await E.finishTask(db, b, t, 'Done', c.staff || 'Nodzo', (DIR_LABEL[c.direction] || '') + ' call ' + mmss(c.duration) + ' at ' + L.fmtTs(c.ms), c.ms);
              counters.callbacks++;
              if (t.step_no < b.steps.CALL.length) await E.openTask(db, b, 'CALL', enq.enq_no, t, t.step_no + 1, c.ms);
            }
            // counts for Enquiry FMS steps "Talked to customer on phone"
            await E.event(db, enq.enq_no, 'CALL_TALK', c.staff || 'Nodzo');
            await E.advance(db, b, ctx, 'ENQ', enq.enq_no, c.staff || 'Nodzo');
          }
        }
      }
      const msg = counters.calls + ' new calls read at ' + L.fmtTs(L.nowMs()) + ' — ' + counters.newEnq + ' new enquiries, ' +
                  counters.tasks + ' missed-call tasks, ' + counters.callbacks + ' called back';
      await L.setSetting(db, 'nz_last_result', msg, user || 'System');
      await L.log(db, ctx, 'NODZO_SYNC', msg, user || 'System');
      return { success: true, message: msg, counters };
    }, true);
  } catch (e) {
    return { success: false, error: 'Reading calls failed: ' + String(e.message || e).slice(0, 200) };
  } finally {
    running = false;
  }
}
async function nextEnqNo(db, st) {
  const r = await db.query("select coalesce(max(substring(enq_no from '(\\d+)$')::bigint),0) m from mgx.enquiries where enq_no like 'ENQ%'");
  const next = Math.max(parseInt(st.next_ENQ, 10) || 1, (Number(r.rows[0].m) || 0) + 1);
  return 'ENQ' + String(next).padStart(4, '0');
}

module.exports = { syncCalls, readCalls, dirKey, durSec, DIR_LABEL, parseAgentMap, phoneList };
