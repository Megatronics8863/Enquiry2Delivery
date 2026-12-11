-- ═══════════════════════════════════════════════════════════════════════
--  MEGATRONICS FMS — database tables (Supabase / PostgreSQL)
--
--  You do NOT need to run this by hand: the server runs it automatically
--  every time it starts. It is safe to run many times (nothing is dropped,
--  nothing is deleted — "if not exists" everywhere).
--
--  All tables live in their own schema "fms". Supabase's public REST API
--  only exposes the "public" schema, so these tables can't be reached from
--  the internet directly — only through our server (which checks the shop
--  passcode and the Admin PIN).
--
--  DATA SAFETY: triggers at the bottom block DELETE and TRUNCATE on every
--  table, and block UPDATE on the history tables (they are append-only).
-- ═══════════════════════════════════════════════════════════════════════

create schema if not exists fms;

-- App settings (working hours, starting numbers, hashed Admin PIN …)
create table if not exists fms.settings (
  key         text primary key,
  value       text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  text not null default ''
);

-- Staff (people who can be chosen as WHO). Never deleted — only marked inactive.
create table if not exists fms.staff (
  name        text primary key,
  phone       text not null default '',
  active      boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Holidays (skipped when deadlines are calculated). Removed ones stay with active = false.
create table if not exists fms.holidays (
  day          date primary key,
  description  text not null default '',
  active       boolean not null default true,
  updated_at   timestamptz not null default now()
);

-- FMS steps: WHO / WHAT / WHEN / HOW. Steps removed in Setup stay with active = false.
create table if not exists fms.steps (
  fms         text not null,
  step_no     int  not null check (step_no between 1 and 20),
  what        text not null,
  who         text not null,
  when_val    numeric not null default 0,
  unit        text not null default 'Hours',
  how         text not null default '',
  active      boolean not null default true,
  updated_at  timestamptz not null default now(),
  updated_by  text not null default '',
  primary key (fms, step_no)
);

-- Data fields (column headings) and the step each one belongs to (0 = START form).
create table if not exists fms.fields (
  fms         text not null,
  key         text not null,
  label       text not null,
  type        text not null default 'text',
  options     text not null default '',
  required    boolean not null default false,
  step_no     int  not null default 0,
  ord         int  not null default 0,
  active      boolean not null default true,
  updated_at  timestamptz not null default now(),
  primary key (fms, key)
);

-- Copy of the old setup, saved every time Setup is changed (append-only).
create table if not exists fms.setup_history (
  id        bigserial primary key,
  ts        timestamptz not null default now(),
  fms       text not null,
  snapshot  jsonb not null,
  saved_by  text not null default ''
);

-- One row per enquiry / order ("case"). data = every field value (latest).
create table if not exists fms.cases (
  case_no      text primary key,
  fms          text not null,
  status       text not null default 'Open',
  created_at   timestamptz not null default now(),
  created_by   text not null default '',
  customer     text not null default '',
  phone        text not null default '',
  place        text not null default '',
  linked_no    text not null default '',
  cur_step     int,
  cur_what     text not null default '',
  cur_who      text not null default '',
  cur_planned  timestamptz,
  updated_at   timestamptz not null default now(),
  data         jsonb not null default '{}'::jsonb
);
create index if not exists cases_fms_idx    on fms.cases (fms);
create index if not exists cases_status_idx on fms.cases (status);

-- Planned / Actual / Status / Time Delay for every step of every case.
create table if not exists fms.step_log (
  id          bigserial primary key,
  case_no     text not null references fms.cases(case_no),
  fms         text not null,
  step_no     int  not null,
  what        text not null default '',
  who         text not null default '',
  how         text not null default '',
  planned     timestamptz,
  actual      timestamptz,
  status      text not null default 'Pending',
  delay_hrs   numeric,
  done_by     text not null default '',
  remarks     text not null default '',
  wa_sent_at  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists step_log_case_idx on fms.step_log (case_no);
create index if not exists step_log_pending_idx on fms.step_log (status) where status = 'Pending';

-- Every value ever saved (full history, append-only).
create table if not exists fms.data_history (
  id           bigserial primary key,
  ts           timestamptz not null default now(),
  case_no      text not null,
  fms          text not null,
  step_no      int  not null,
  field_key    text not null,
  field_label  text not null default '',
  value        text not null default '',
  saved_by     text not null default ''
);
create index if not exists data_history_case_idx on fms.data_history (case_no);

-- Payments (append-only).
create table if not exists fms.payments (
  id           bigserial primary key,
  ts           timestamptz not null default now(),
  order_no     text not null,
  enq_no       text not null default '',
  fms          text not null,
  step_no      int  not null,
  pay_date     date not null,
  amount       numeric not null check (amount > 0),
  mode         text not null default '',
  recorded_by  text not null default '',
  remarks      text not null default ''
);
create index if not exists payments_order_idx on fms.payments (order_no);

-- Who did what and when (append-only). ip + device help when there are no personal logins.
create table if not exists fms.action_log (
  id         bigserial primary key,
  ts         timestamptz not null default now(),
  action     text not null,
  details    text not null default '',
  user_name  text not null default '',
  ip         text not null default '',
  device     text not null default ''
);
create index if not exists action_log_ts_idx on fms.action_log (ts);

-- ── Data-safety triggers ──────────────────────────────────────────────
create or replace function fms.block_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Deleting data is not allowed in the FMS (table %).', tg_table_name;
end $$;

create or replace function fms.block_update() returns trigger language plpgsql as $$
begin
  raise exception 'History rows can not be changed (table %).', tg_table_name;
end $$;

do $$
declare t text;
begin
  foreach t in array array['settings','staff','holidays','steps','fields','setup_history',
                           'cases','step_log','data_history','payments','action_log'] loop
    execute format('drop trigger if exists no_delete on fms.%I', t);
    execute format('create trigger no_delete before delete on fms.%I for each row execute function fms.block_delete()', t);
    execute format('drop trigger if exists no_truncate on fms.%I', t);
    execute format('create trigger no_truncate before truncate on fms.%I for each statement execute function fms.block_delete()', t);
  end loop;
  foreach t in array array['setup_history','data_history','payments','action_log'] loop
    execute format('drop trigger if exists no_update on fms.%I', t);
    execute format('create trigger no_update before update on fms.%I for each row execute function fms.block_update()', t);
  end loop;
end $$;

-- ── Keep Supabase's public API roles out of these tables ─────────────
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on schema fms from %I', r);
      execute format('revoke all on all tables in schema fms from %I', r);
    end if;
  end loop;
end $$;
