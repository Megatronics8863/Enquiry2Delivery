'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FMS ENGINE — every enquiry / order moves through its steps.
 *
 *  Flows:  ENQ  Enquiry FMS          (starts when an enquiry is saved)
 *          REG  Regular Order FMS    (starts when a Regular order is made)
 *          PKG  Package Order FMS    (starts when a Package order is made)
 *          CRM  After-delivery FMS   (starts when an order is Delivered)
 *
 *  Each step has WHO / WHAT / WHEN / HOW and a "Done when" trigger — the
 *  normal action in the app that finishes it (Quote saved, Payment saved,
 *  Order Status = Delivered …). Staff never tick boxes for those: doing
 *  the real work marks the step Done (Actual time-stamp + Time Delay in
 *  working hours) and opens the next person's task with its Planned time.
 *
 *  Only steps set to "Manual tick" have a ✔ Done button.
 * ═══════════════════════════════════════════════════════════════════════
 */
const L = require('./lib');

const FLOWS = {
  ENQ: { key: 'ENQ', name: 'Enquiry FMS', starts: 'when a new enquiry is saved' },
  REG: { key: 'REG', name: 'Regular Order FMS', starts: 'when a Regular order is created' },
  PKG: { key: 'PKG', name: 'Package Order FMS', starts: 'when a Package order is created' },
  CRM: { key: 'CRM', name: 'After Delivery (CRM) FMS', starts: 'when an order is marked Delivered' },
  CALL: { key: 'CALL', name: 'Missed Call FMS', starts: 'when a customer\'s call is missed (from the Nodzo call log)' }
};
const MAX_STEPS = 20;

/**
 * "Done when" choices per flow.
 *   type event  → finished when that action happens after the step opened
 *   type state  → finished as soon as the condition is true (can finish by itself = "Done (auto)")
 *   close: true → the final action; earlier open steps are marked "Skipped" when it happens
 */
const TRIGGERS = {
  ENQ: {
    QUOTE:      { label: 'Quotation sent (✅ Sent button)', type: 'event', kinds: ['QUOTE_SENT'] },
    QUOTE_SAVE: { label: 'Quotation saved (draft)', type: 'event', kinds: ['QUOTE'] },
    FOLLOWUP:   { label: 'Follow Up saved', type: 'event', kinds: ['FOLLOWUP'] },
    CUST_WA:    { label: 'WhatsApp sent to customer', type: 'event', kinds: ['CUST_WA', 'QUOTE_WA'] },
    CALL_TALK:  { label: 'Talked to customer on phone (Nodzo, connected call)', type: 'event', kinds: ['CALL_TALK'] },
    FU_OR_CALL: { label: 'Follow Up saved OR talked on phone (Nodzo)', type: 'event', kinds: ['FOLLOWUP', 'CALL_TALK'] },
    PM_WA:      { label: 'Enquiry sent to PM on WhatsApp', type: 'event', kinds: ['PM_WA'] },
    STATUS_QS:  { label: 'Status = Quotation Sent (or later)', type: 'state' },
    CLOSE:      { label: 'Order created or marked Lost', type: 'state', close: true },
    MANUAL:     { label: 'Manual tick (✔ Done button)', type: 'event', kinds: ['MANUAL'] }
  },
  ORDER: {
    PAYMENT:       { label: 'Advance / payment saved', type: 'event', kinds: ['PAYMENT'] },
    STOCK_CHECKED: { label: 'Stock checked (In Store / To Order confirmed)', type: 'state' },
    PO_PLACED:     { label: 'All "To order" items = Ordered (auto if nothing to order)', type: 'state' },
    ETA_SET:       { label: 'Stock ETA entered for items to order (auto if nothing to order)', type: 'state' },
    STOCK_REACHED: { label: 'All items Reached Store / Available', type: 'state' },
    DELIVERED:     { label: 'Order Status = Delivered', type: 'state', close: true },
    BALANCE_ZERO:  { label: 'Balance = ₹0 (fully paid)', type: 'state' },
    PM_WA:         { label: 'Order sent to PM on WhatsApp', type: 'event', kinds: ['PM_WA'] },
    MANUAL:        { label: 'Manual tick (✔ Done button)', type: 'event', kinds: ['MANUAL'] }
  },
  CALL: {
    CALLBACK:   { label: 'Customer called back / answered (Nodzo, connected call)', type: 'event', kinds: ['CALLBACK'] },
    MANUAL:     { label: 'Manual tick (✔ Done button)', type: 'event', kinds: ['MANUAL'] }
  },
  CRM: {
    CRM_FOLLOWUP: { label: 'CRM Follow Up saved', type: 'event', kinds: ['CRM_FOLLOWUP'] },
    CRM_WA:       { label: 'CRM WhatsApp sent', type: 'event', kinds: ['CRM_WA'] },
    BALANCE_ZERO: { label: 'Balance = ₹0 (fully paid)', type: 'state' },
    MANUAL:       { label: 'Manual tick (✔ Done button)', type: 'event', kinds: ['MANUAL'] }
  }
};
const trigSet = (flow) => (flow === 'REG' || flow === 'PKG' ? TRIGGERS.ORDER : TRIGGERS[flow]);

/** Ready-made steps used the very first time (all editable in Setup). */
const DEFAULT_STEPS = {
  ENQ: [
    ['Send quotation to customer', 'Office Subiya', 4, 'Hours', 'Make the quotation (Quote button), save it, send the PDF on WhatsApp, then press ✅ Sent.', 'QUOTE'],
    ['Follow-up 1', 'Santosh', 1, 'Days', 'Call the customer, answer questions, save the Follow Up with remarks.', 'FOLLOWUP'],
    ['Follow-up 2', 'Santosh', 2, 'Days', 'Call again / invite for demo, save the Follow Up.', 'FOLLOWUP'],
    ['Close: Order or Lost', 'Santosh', 1, 'Days', 'Press Order (Regular / Package) or set Status = Lost Customer with reason.', 'CLOSE']
  ],
  REG: [
    ['Advance received', 'Sanjana', 4, 'Hours', 'Collect the advance and save it in Accounts.', 'PAYMENT'],
    ['Stock check', 'Jahir', 4, 'Hours', 'Check each item in store, correct In Store / To Order, press ✔ Stock checked.', 'STOCK_CHECKED'],
    ['Purchase order placed', 'Jahir', 1, 'Days', 'Order the missing items, set Purchase Status = Ordered.', 'PO_PLACED'],
    ['Stock ETA entered', 'Jahir', 4, 'Hours', 'Enter the Stock ETA date for every item ordered.', 'ETA_SET'],
    ['Stock reached store', 'Jahir', 3, 'Days', 'When stock arrives set Purchase Status = Reached Store.', 'STOCK_REACHED'],
    ['Delivered to customer', 'Santosh', 1, 'Days', 'Deliver, then set Order Status = Delivered.', 'DELIVERED'],
    ['Balance collected', 'Sanjana', 1, 'Days', 'Collect the balance and save the payment in Accounts.', 'BALANCE_ZERO']
  ],
  PKG: [
    ['Advance received', 'Sanjana', 4, 'Hours', 'Collect the advance and save it in Accounts.', 'PAYMENT'],
    ['Stock check', 'Jahir', 4, 'Hours', 'Check each item in store, correct In Store / To Order, press ✔ Stock checked.', 'STOCK_CHECKED'],
    ['Purchase order placed', 'Jahir', 1, 'Days', 'Order the missing items, set Purchase Status = Ordered.', 'PO_PLACED'],
    ['Stock ETA entered', 'Jahir', 4, 'Hours', 'Enter the Stock ETA date for every item ordered.', 'ETA_SET'],
    ['Stock reached store', 'Jahir', 3, 'Days', 'When stock arrives set Purchase Status = Reached Store.', 'STOCK_REACHED'],
    ['Delivered to customer', 'Santosh', 1, 'Days', 'Deliver, then set Order Status = Delivered.', 'DELIVERED'],
    ['Installation & demo', 'Santosh', 1, 'Days', 'Install at site, give demo, then press ✔ Done.', 'MANUAL'],
    ['Balance collected', 'Sanjana', 1, 'Days', 'Collect the balance and save the payment in Accounts.', 'BALANCE_ZERO']
  ],
  CALL: [
    ['Call back the customer (missed call)', 'Office Subiya', 1, 'Hours', 'Call the customer back from the office phone (Nodzo records it). The step closes by itself when the call connects.', 'CALLBACK']
  ],
  CRM: [
    ['After-delivery follow-up call', 'Sheetal', 3, 'Days', 'Call the customer, ask about the product, save Follow Up with rating.', 'CRM_FOLLOWUP']
  ]
};

// ── Steps from the database ─────────────────────────────────────────────
async function loadSteps(db) {
  const out = { ENQ: [], REG: [], PKG: [], CRM: [], CALL: [] };
  (await db.query('select flow, step_no, what, who, when_val, unit, how, trigger from mgx.fms_steps where active order by flow, step_no')).rows
    .forEach((r) => { if (out[r.flow]) out[r.flow].push({ no: r.step_no, what: r.what, who: r.who, when: Number(r.when_val) || 0, unit: r.unit === 'Days' ? 'Days' : 'Hours', how: r.how, trigger: r.trigger }); });
  Object.keys(out).forEach((f) => out[f].forEach((s, i) => { s.no = i + 1; }));
  return out;
}
async function maxEventId(db) { return Number((await db.query('select coalesce(max(id),0) m from mgx.events')).rows[0].m) || 0; }

/** Record an action (used by triggers). */
async function event(db, refNo, kind, user) {
  await db.query('insert into mgx.events(ref_no, kind, done_by) values ($1,$2,$3)', [refNo, kind, L.txt(user, 60)]);
}

// ── Current state of an enquiry / order (for "state" triggers) ─────────
async function orderState(db, orderNo) {
  const o = (await db.query('select status from mgx.orders where order_no=$1', [orderNo])).rows[0];
  const items = (await db.query('select qty, amount, to_order, purchase_status, stock_eta, checked_at from mgx.order_items where order_no=$1 and active', [orderNo])).rows;
  const paid = Number((await db.query('select coalesce(sum(amount),0) s from mgx.payments where order_no=$1', [orderNo])).rows[0].s) || 0;
  const total = items.reduce((t, i) => t + (Number(i.qty) || 0) * (Number(i.amount) || 0), 0);
  return { status: o ? o.status : '', items, paid, total };
}
async function checkTrigger(db, flow, refNo, trigger, afterId) {
  const T = trigSet(flow)[trigger];
  if (!T) return false;
  if (T.type === 'event') {
    const r = await db.query('select 1 from mgx.events where ref_no=$1 and kind = any($2::text[]) and id > $3 limit 1', [refNo, T.kinds, afterId]);
    return r.rowCount > 0;
  }
  if (flow === 'ENQ') {
    const e = (await db.query('select status from mgx.enquiries where enq_no=$1', [refNo])).rows[0];
    const s = e ? e.status : '';
    if (trigger === 'STATUS_QS') return ['Quotation Sent', 'Ordered', 'Delivered'].indexOf(s) >= 0;
    if (trigger === 'CLOSE') return ['Ordered', 'Delivered', 'Lost Customer'].indexOf(s) >= 0;
    return false;
  }
  const st = await orderState(db, refNo);
  const needBuy = st.items.filter((i) => Number(i.to_order) > 0);
  const reached = (i) => ['Reached Store', 'Available at Store'].indexOf(i.purchase_status) >= 0;
  switch (trigger) {
    case 'STOCK_CHECKED': return st.items.length > 0 && st.items.every((i) => i.checked_at);
    case 'PO_PLACED':     return st.items.length > 0 && needBuy.every((i) => i.purchase_status !== 'To order');
    case 'ETA_SET':       return st.items.length > 0 && needBuy.every((i) => reached(i) || i.stock_eta);
    case 'STOCK_REACHED': return st.items.length > 0 && needBuy.every(reached);
    case 'DELIVERED':     return st.status === 'Delivered';
    case 'BALANCE_ZERO':  return st.total > 0 && st.paid >= st.total - 0.5;
    default: return false;
  }
}

/** The complete WhatsApp message for one task (to the person who must do it). */
function taskMessage(b, ctx, t) {
  const steps = b.steps[t.flow] || [];
  const st = steps.find((s) => s.no === t.step_no);
  const trig = (trigSet(t.flow)[t.trigger] || {}).label || '';
  return [
    '📋 *FMS TASK — ' + FLOWS[t.flow].name + '*',
    '━━━━━━━━━━━━━━━━',
    '*' + t.ref_no + '*' + (t.enq_no && t.enq_no !== t.ref_no ? ' (' + t.enq_no + ')' : '') + ' | Step ' + t.step_no + ' of ' + (t.total_steps || steps.length),
    '👤 *WHO:* ' + t.who,
    '📝 *WHAT:* ' + t.what,
    '🛠 *HOW:* ' + (t.how || (st && st.how) || ''),
    '⏰ *WHEN (finish before):* ' + L.fmtTs(L.toMs(t.planned)),
    '✅ *Done when:* ' + trig,
    '━━━━━━━━━━━━━━━━',
    '*Customer:* ' + (t.customer || ''),
    '━━━━━━━━━━━━━━━━',
    'Open app → My Tasks' + (ctx && ctx.appUrl ? '\n' + ctx.appUrl : ''),
    '_' + (b.st.company_name || 'Megatronics') + ' FMS_'
  ].join('\n');
}
function waFor(b, ctx, t) {
  const p = b.staff.find((s) => s.name === t.who);
  return { taskId: Number(t.id), who: t.who, phone: p && p.phone ? '91' + p.phone : '', text: taskMessage(b, ctx, t), refNo: t.ref_no, stepNo: t.step_no };
}

/** Open step `no` of a flow for one record. */
async function openTask(db, b, flow, refNo, info, no, fromMs) {
  const steps = b.steps[flow], st = steps[no - 1];
  const planned = new Date(L.addWork(b.cal, fromMs, st.when, st.unit));
  // after_event_id = newest action so far (worked out inside the same insert: one trip)
  const r = await db.query(`insert into mgx.tasks(flow, ref_no, enq_no, customer, step_no, total_steps, what, who, how, trigger, planned, status, after_event_id)
                            values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Pending',(select coalesce(max(id),0) from mgx.events)) returning *`,
    [flow, refNo, info.enq_no || '', info.customer || '', no, steps.length, st.what, st.who, st.how, st.trigger, planned]);
  return r.rows[0];
}
async function finishTask(db, b, t, status, user, remarks, atMs) {
  const now = atMs || L.nowMs();                       // atMs = real time of the action (e.g. the call time from Nodzo)
  const delay = t.planned ? L.workHoursBetween(b.cal, L.toMs(t.planned), now) : null;
  await db.query('update mgx.tasks set actual=$2, status=$3, delay_hrs=$4, done_by=$5, remarks=case when $6 = \'\' then remarks else $6 end, updated_at=now() where id=$1',
    [t.id, new Date(now), status, status === 'Skipped' || status === 'Closed' ? null : delay, L.txt(user, 60) || 'Auto', L.txt(remarks, 500)]);
  return delay;
}

/**
 * Move a record forward as far as its triggers allow.
 * Returns the tasks that were newly opened (for the WhatsApp pop-up).
 */
async function advance(db, b, ctx, flow, refNo, user) {
  const steps = b.steps[flow] || [];
  const opened = [];
  if (!steps.length) return [];
  for (let guard = 0; guard < 2 * MAX_STEPS + 5; guard++) {
    // pending step + "was it opened in this same save?" (created_at = now() of this save) in one trip
    const t = (await db.query("select *, (created_at = now()) as just_opened from mgx.tasks where flow=$1 and ref_no=$2 and status='Pending' order by id desc limit 1 for update", [flow, refNo])).rows[0];
    if (!t) break;
    const justOpened = !!t.just_opened;                          // opened by this same save → finishing now is automatic
    let doneStep = 0;
    if (await checkTrigger(db, flow, refNo, t.trigger, Number(t.after_event_id))) {
      await finishTask(db, b, t, justOpened ? 'Done (auto)' : 'Done', justOpened ? 'Auto' : user, justOpened ? 'Condition already met' : '');
      doneStep = t.step_no;
    } else {
      // A later "final" step (Order created / Lost, Delivered) already happened → skip the steps in between.
      for (let j = t.step_no; j < steps.length && !doneStep; j++) {
        const s = steps[j], T = trigSet(flow)[s.trigger];
        if (!T || !T.close) continue;
        if (!(await checkTrigger(db, flow, refNo, s.trigger, Number(t.after_event_id)))) continue;
        await finishTask(db, b, t, 'Skipped', user, 'Skipped — "' + s.what + '" already done');
        for (let k = t.step_no + 1; k <= s.no; k++) {
          const nt = await openTask(db, b, flow, refNo, t, k, L.nowMs());
          if (k < s.no) await finishTask(db, b, nt, 'Skipped', user, 'Skipped — "' + s.what + '" already done');
          else await finishTask(db, b, nt, 'Done', user, '');
        }
        doneStep = s.no;
      }
    }
    if (!doneStep) break;
    if (doneStep >= steps.length) break;                       // flow finished
    const nt = await openTask(db, b, flow, refNo, t, doneStep + 1, L.nowMs());
    opened.push(nt);
  }
  // only tasks that are still pending need a WhatsApp
  if (!opened.length) return [];
  const cur = (await db.query("select * from mgx.tasks where id = any($1::bigint[]) and status='Pending' order by id", [opened.map((o) => o.id)])).rows;
  return cur.map((t) => waFor(b, ctx, t));
}

/** Start a flow for a new enquiry / order (step 1 planned from now). */
async function startFlow(db, b, ctx, flow, refNo, info, user) {
  if (!(b.steps[flow] || []).length) return [];
  // "FMS from" date (Setup → Hours): an enquiry / order recorded BEFORE it never gets FMS steps
  // (Missed Call FMS is about the call itself, so it is not stopped here)
  const from = L.fmsFromMs(b.st);
  if (from && flow !== 'CALL') {
    const q = flow === 'ENQ' ? 'select created_at from mgx.enquiries where enq_no=$1' : 'select created_at from mgx.orders where order_no=$1';
    const r = (await db.query(q, [refNo])).rows[0];
    if (r && L.toMs(r.created_at) < from) return [];
  }
  // 📝 note in the Enquiry List = "not an enquiry / sale" → no Enquiry FMS for it
  if (flow === 'ENQ') {
    const n = (await db.query("select coalesce(list_note,'') n from mgx.enquiries where enq_no=$1", [refNo])).rows[0];
    if (n && n.n) return [];
  }
  const exists = await db.query('select 1 from mgx.tasks where flow=$1 and ref_no=$2 limit 1', [flow, refNo]);
  if (exists.rowCount) return advance(db, b, ctx, flow, refNo, user);
  const t = await openTask(db, b, flow, refNo, info, 1, L.nowMs());
  const more = await advance(db, b, ctx, flow, refNo, user);
  // step 1 still waiting? (if advance moved on, more[] already holds the new step)
  const still = more.length ? false : (await db.query("select 1 from mgx.tasks where id=$1 and status='Pending'", [t.id])).rowCount > 0;
  return (still ? [waFor(b, ctx, t)] : []).concat(more);
}
/** Close every still-open step of a record (e.g. enquiry Lost / Ordered without a Close step). */
async function closeOpen(db, b, flow, refNo, user, reason) {
  const rows = (await db.query("select * from mgx.tasks where flow=$1 and ref_no=$2 and status='Pending'", [flow, refNo])).rows;
  for (const t of rows) await finishTask(db, b, t, 'Closed', user, reason);
  return rows.length;
}

/**
 * "FMS from" date: every still-open step of an entry recorded BEFORE the date is Closed
 * (all in one go — status Closed, never deleted; remarks say why). Missed-call steps of calls before the date too.
 * Returns how many steps were closed.
 */
async function closeBefore(db, b, user) {
  const from = L.fmsFromMs(b.st);
  if (!from) return 0;
  const at = new Date(from), why = 'FMS starts from ' + b.st.fms_from + ' — entry recorded before that date';
  const r = await db.query(`update mgx.tasks t set status='Closed', actual=now(), delay_hrs=null, done_by=$2, remarks=$3, updated_at=now()
    where t.status='Pending' and (
      (t.flow='ENQ' and exists (select 1 from mgx.enquiries e where e.enq_no=t.ref_no and e.created_at < $1)) or
      (t.flow in ('REG','PKG','CRM') and exists (select 1 from mgx.orders o where o.order_no=t.ref_no and o.created_at < $1)) or
      (t.flow='CALL' and t.created_at < $1))`, [at, L.txt(user, 60) || 'System', why]);
  return r.rowCount;
}

/** After a Setup change: open tasks take the new WHO / WHAT / HOW / trigger / deadline. */
async function applySetupToOpenTasks(db, b, flow) {
  const steps = b.steps[flow];
  const rows = (await db.query(`select t.*, (select max(p.actual) from mgx.tasks p where p.flow=t.flow and p.ref_no=t.ref_no and p.step_no < t.step_no and p.actual is not null) as prev_done
                                from mgx.tasks t where t.flow=$1 and t.status='Pending'`, [flow])).rows;
  for (const t of rows) {
    const st = steps[t.step_no - 1];
    if (!st) { await finishTask(db, b, t, 'Closed', 'System', 'Step removed in Setup'); continue; }
    const from = L.toMs(t.prev_done) || L.toMs(t.created_at) || L.nowMs();
    const planned = new Date(L.addWork(b.cal, from, st.when, st.unit));
    await db.query('update mgx.tasks set what=$2, who=$3, how=$4, trigger=$5, planned=$6, total_steps=$7, updated_at=now() where id=$1',
      [t.id, st.what, st.who, st.how, st.trigger, planned, steps.length]);
  }
  return rows.length;
}

/** Task row → what the page shows. */
function taskOut(b, r) {
  const planned = L.toMs(r.planned), now = L.nowMs();
  const late = r.status === 'Pending' && planned != null ? L.workHoursBetween(b.cal, planned, now) : null;
  return {
    id: Number(r.id), flow: r.flow, flowName: FLOWS[r.flow] ? FLOWS[r.flow].name : r.flow, refNo: r.ref_no, enqNo: r.enq_no,
    customer: r.customer, stepNo: r.step_no, totalSteps: r.total_steps, what: r.what, who: r.who, how: r.how,
    trigger: r.trigger, triggerLabel: (trigSet(r.flow)[r.trigger] || {}).label || r.trigger,
    planned: L.fmtTs(planned), plannedMs: planned, actual: L.fmtTs(L.toMs(r.actual)), status: r.status,
    delay: r.delay_hrs == null ? null : Number(r.delay_hrs), lateBy: late != null && late > 0 ? late : 0,
    doneBy: r.done_by, remarks: r.remarks, waSent: r.wa_sent_at
  };
}

module.exports = { FLOWS, TRIGGERS, trigSet, DEFAULT_STEPS, MAX_STEPS, loadSteps, event, advance, startFlow, closeOpen, closeBefore, openTask,
                   applySetupToOpenTasks, taskOut, waFor, finishTask, checkTrigger };
