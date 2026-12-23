-- ═══════════════════════════════════════════════════════════════════════
--  MEGATRONICS — Enquiry to Delivery + FMS   (database tables)
--
--  The server runs this file automatically every time it starts.
--  It is safe to run many times: only "create ... if not exists",
--  nothing is ever dropped or deleted.
--  (You may also paste it into Supabase → SQL Editor → Run; same result.)
--
--  All tables are in their own schema "mgx", which Supabase's public
--  REST API cannot reach — only our server (shop passcode + Admin PIN).
--
--  DATA SAFETY: the triggers at the bottom block DELETE / TRUNCATE on
--  every table and block UPDATE on all history tables (append-only).
-- ═══════════════════════════════════════════════════════════════════════

create schema if not exists mgx;

-- ── Settings & masters ────────────────────────────────────────────────
create table if not exists mgx.settings (
  key text primary key, value text not null default '',
  updated_at timestamptz not null default now(), updated_by text not null default ''
);

create table if not exists mgx.staff (
  name text primary key, phone text not null default '', active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
-- personal sign-in (Setup → Staff): username + password (only a one-way scrypt hash is stored)
alter table mgx.staff add column if not exists username text not null default '';
alter table mgx.staff add column if not exists pass_hash text not null default '';
alter table mgx.staff add column if not exists pass_at timestamptz;
create unique index if not exists staff_username_idx on mgx.staff (lower(username)) where username <> '';

create table if not exists mgx.holidays (
  day date primary key, description text not null default '', active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Products + stock (filled from the IMS Google Sheet and/or Setup)
create table if not exists mgx.products (
  name_key text primary key,                 -- lower-case name (for matching)
  name text not null, sku text not null default '', stock numeric not null default 0,
  source text not null default 'manual',     -- 'ims' or 'manual'
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists mgx.quote_templates (
  id bigserial primary key, name text not null, items jsonb not null default '[]'::jsonb,
  source text not null default 'manual',      -- 'sheet' (Google Sheet) or 'manual' (typed in Setup)
  active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by text not null default ''
);

-- ── Enquiries ─────────────────────────────────────────────────────────
create table if not exists mgx.enquiries (
  enq_no text primary key,
  enq_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  customer text not null, phone text not null default '', place text not null default '',
  platform text not null default '', staff text not null default '', priority text not null default '',
  notes text not null default '', added_by text not null default '',
  status text not null default 'Enquiry',     -- Enquiry / Quotation Sent / Ordered / Delivered / Lost Customer
  lost_reason text not null default '',
  created_at timestamptz not null default now(), created_by text not null default '',
  updated_at timestamptz not null default now(), updated_by text not null default ''
);
-- 📝 note written in the Enquiry List (Items & Stock): "not an enquiry / sale" → no FMS while it is there
alter table mgx.enquiries add column if not exists list_note text not null default '';
alter table mgx.enquiries add column if not exists list_note_by text not null default '';
alter table mgx.enquiries add column if not exists list_note_at timestamptz;
create index if not exists enq_phone_idx on mgx.enquiries (phone);
create index if not exists enq_date_idx  on mgx.enquiries (enq_date);

-- Items of an enquiry. Editing never deletes: old lines get active = false.
create table if not exists mgx.enquiry_items (
  id bigserial primary key, enq_no text not null references mgx.enquiries(enq_no),
  sl int not null default 1, product text not null, qty numeric not null default 1, amount numeric not null default 0,
  notes text not null default '', active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists enq_items_idx on mgx.enquiry_items (enq_no);

-- Quotations (append-only; every save is a new quotation number)
create table if not exists mgx.quotations (
  id bigserial primary key, quote_no text not null unique, enq_no text not null,
  items jsonb not null default '[]'::jsonb, total numeric not null default 0,
  created_at timestamptz not null default now(), created_by text not null default '',
  sales_head text not null default ''
);
create index if not exists quot_enq_idx on mgx.quotations (enq_no);

-- Follow-ups: kind 'ENQ' = enquiry follow-up, 'CRM' = after-delivery follow-up (append-only)
create table if not exists mgx.followups (
  id bigserial primary key, kind text not null, ref_no text not null, enq_no text not null default '',
  fu_type text not null default 'Call', notes text not null default '', next_date date, rating int,
  done_by text not null default '', ts timestamptz not null default now()
);
create index if not exists fu_ref_idx on mgx.followups (ref_no);

-- ── Orders ────────────────────────────────────────────────────────────
create table if not exists mgx.orders (
  order_no text primary key, enq_no text not null default '', order_type text not null,   -- Regular / Package
  order_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  customer text not null, phone text not null default '', place text not null default '', staff text not null default '',
  status text not null default 'Pending',     -- Pending / In Progress / Delivered
  delivery_date date, delivered_at timestamptz,
  created_at timestamptz not null default now(), created_by text not null default '',
  updated_at timestamptz not null default now(), updated_by text not null default ''
);
create index if not exists ord_enq_idx on mgx.orders (enq_no);

create table if not exists mgx.order_items (
  id bigserial primary key, order_no text not null references mgx.orders(order_no),
  sl int not null default 1, product text not null, qty numeric not null default 1, amount numeric not null default 0,
  in_store numeric not null default 0, to_order numeric not null default 0,
  purchase_status text not null default 'To order',    -- To order / Ordered / Reached Store / Available at Store
  stock_eta date, stock_at_store text not null default '',
  checked_at timestamptz,                              -- set when the stock check was confirmed by a person
  active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by text not null default ''
);
create index if not exists ord_items_idx on mgx.order_items (order_no);

-- Payments (append-only)
create table if not exists mgx.payments (
  id bigserial primary key, ts timestamptz not null default now(),
  order_no text not null, enq_no text not null default '', pay_date date not null,
  amount numeric not null check (amount > 0), mode text not null default '',
  recorded_by text not null default '', remarks text not null default ''
);
create index if not exists pay_order_idx on mgx.payments (order_no);

-- WhatsApp messages opened from the app (append-only)
create table if not exists mgx.wa_log (
  id bigserial primary key, ts timestamptz not null default now(),
  ref_no text not null default '', kind text not null, to_phone text not null default '', sent_by text not null default ''
);

-- Customer calls from Nodzo (one row per call, append-only). enq_no = the enquiry this caller belongs to.
create table if not exists mgx.calls (
  call_id text primary key, call_at timestamptz not null, phone text not null, customer_name text not null default '',
  agent text not null default '', staff text not null default '',
  direction text not null default '',          -- missed / inbound / outbound / no_answer
  duration_sec int not null default 0, call_status text not null default '', call_type text not null default '',
  ai_score text not null default '', lead_score text not null default '', sentiment text not null default '', summary text not null default '',
  enq_no text not null default '', imported_at timestamptz not null default now()
);
-- time the call's details were last updated by Nodzo (summary / scores arrive later)
alter table mgx.calls add column if not exists updated_at timestamptz;
create index if not exists calls_phone_idx on mgx.calls (phone);
create index if not exists calls_enq_idx on mgx.calls (enq_no);
create index if not exists calls_at_idx on mgx.calls (call_at);

-- ── FMS ───────────────────────────────────────────────────────────────
-- Steps of each flow: ENQ (enquiry), REG (regular order), PKG (package order), CRM (after delivery), CALL (missed call)
create table if not exists mgx.fms_steps (
  flow text not null, step_no int not null check (step_no between 1 and 20),
  what text not null, who text not null, when_val numeric not null default 0, unit text not null default 'Hours',
  how text not null default '', trigger text not null default 'MANUAL',
  active boolean not null default true,
  updated_at timestamptz not null default now(), updated_by text not null default '',
  primary key (flow, step_no)
);

-- Every action that can finish a step is written here (append-only)
create table if not exists mgx.events (
  id bigserial primary key, ts timestamptz not null default now(),
  ref_no text not null, kind text not null, done_by text not null default ''
);
create index if not exists events_ref_idx on mgx.events (ref_no, kind);

-- One row per step of every enquiry / order: Planned / Actual / Status / Delay
create table if not exists mgx.tasks (
  id bigserial primary key, flow text not null, ref_no text not null, enq_no text not null default '',
  customer text not null default '', step_no int not null, total_steps int not null default 0,
  what text not null, who text not null, how text not null default '', trigger text not null,
  planned timestamptz, actual timestamptz,
  status text not null default 'Pending',     -- Pending / Done / Done (auto) / Skipped / Closed
  delay_hrs numeric, done_by text not null default '', remarks text not null default '',
  after_event_id bigint not null default 0, wa_sent_at text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists tasks_ref_idx on mgx.tasks (ref_no);
create index if not exists tasks_pending_idx on mgx.tasks (who) where status = 'Pending';

-- Copy of the old steps every time Setup is changed (append-only)
create table if not exists mgx.setup_history (
  id bigserial primary key, ts timestamptz not null default now(), what text not null,
  snapshot jsonb not null, saved_by text not null default ''
);

-- Old → new value of every edit (append-only)
create table if not exists mgx.history (
  id bigserial primary key, ts timestamptz not null default now(),
  ref_no text not null, field text not null, old_value text not null default '', new_value text not null default '',
  changed_by text not null default ''
);
create index if not exists history_ref_idx on mgx.history (ref_no);

-- Who did what and when (append-only)
create table if not exists mgx.action_log (
  id bigserial primary key, ts timestamptz not null default now(),
  action text not null, details text not null default '', user_name text not null default '',
  ip text not null default '', device text not null default ''
);
create index if not exists action_log_ts_idx on mgx.action_log (ts);

-- Purchase Orders (made in the Purchase tab; kept forever — no change, no delete)
create table if not exists mgx.purchase_orders (
  po_no text primary key, vendor text not null, address text not null default '', phone text not null default '',
  po_date date not null, booking_date date not null, expected_date date not null,
  items jsonb not null default '[]', total numeric not null default 0,
  created_by text not null default '', created_at timestamptz not null default now()
);
alter table mgx.order_items add column if not exists po_no text not null default '';

-- ── Data-safety triggers ──────────────────────────────────────────────
create or replace function mgx.block_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Deleting data is not allowed (table %).', tg_table_name;
end $$;
create or replace function mgx.block_update() returns trigger language plpgsql as $$
begin
  raise exception 'History rows can not be changed (table %).', tg_table_name;
end $$;

do $$
declare t text;
begin
  foreach t in array array['settings','staff','holidays','products','quote_templates','enquiries','enquiry_items',
                           'quotations','followups','orders','order_items','payments','wa_log','fms_steps',
                           'events','tasks','setup_history','history','action_log','calls','purchase_orders'] loop
    execute format('drop trigger if exists no_delete on mgx.%I', t);
    execute format('create trigger no_delete before delete on mgx.%I for each row execute function mgx.block_delete()', t);
    execute format('drop trigger if exists no_truncate on mgx.%I', t);
    execute format('create trigger no_truncate before truncate on mgx.%I for each statement execute function mgx.block_delete()', t);
  end loop;
  foreach t in array array['quotations','followups','payments','wa_log','events','setup_history','history','action_log','purchase_orders'] loop
    execute format('drop trigger if exists no_update on mgx.%I', t);
    execute format('create trigger no_update before update on mgx.%I for each row execute function mgx.block_update()', t);
  end loop;
end $$;

-- Calls: Nodzo fills the summary / scores / status later, so ONLY those details may be updated.
-- Who / when / which phone / which enquiry can never be changed. Old values are kept in mgx.history by the app.
create or replace function mgx.calls_guard() returns trigger language plpgsql as $$
begin
  if new.call_id is distinct from old.call_id or new.call_at is distinct from old.call_at or new.phone is distinct from old.phone
     or new.enq_no is distinct from old.enq_no or new.imported_at is distinct from old.imported_at
     or new.agent is distinct from old.agent or new.staff is distinct from old.staff or new.customer_name is distinct from old.customer_name then
    raise exception 'Only the details of a call (status, duration, scores, summary) can be updated.';
  end if;
  return new;
end $$;
drop trigger if exists no_update on mgx.calls;
drop trigger if exists calls_guard on mgx.calls;
create trigger calls_guard before update on mgx.calls for each row execute function mgx.calls_guard();

-- ── Keep Supabase's public API roles out ─────────────────────────────
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on schema mgx from %I', r);
      execute format('revoke all on all tables in schema mgx from %I', r);
    end if;
  end loop;
end $$;
