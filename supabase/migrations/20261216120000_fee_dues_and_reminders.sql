-- Fee reminders: what each student still owes (from EIS), what was sent, and
-- the office's notes on students to call. Superadmin-only, like the other fee
-- tables (20260910112541_create_fee_tracking_tables.sql).
--
-- fee_dues is a SNAPSHOT of EIS's outstanding instalments, replaced whole on
-- every import by fee_import_apply. EIS stays the record of what was charged
-- and paid; the tracker only holds today's picture of what is still owed.

create table public.fee_imports (
  id               uuid primary key default gen_random_uuid(),
  imported_at      timestamptz not null default now(),
  report_date      date not null,
  imported_by      text,
  branches         text[] not null,
  student_count    integer not null,
  instalment_count integer not null,
  total_amount     numeric not null,
  unmatched        jsonb not null default '[]'::jsonb,
  problems         jsonb not null default '[]'::jsonb
);
create index fee_imports_imported_at_idx on public.fee_imports (imported_at desc);

create table public.fee_dues (
  id         uuid primary key default gen_random_uuid(),
  import_id  uuid not null references public.fee_imports(id) on delete cascade,
  lws_id     text not null references public.students(lws_id) on delete cascade,
  eis_branch text,
  due_date   date not null,
  amount     numeric not null check (amount > 0),
  unique (lws_id, due_date)
);
create index fee_dues_due_date_idx on public.fee_dues (due_date);

-- One row per reminder. The unique key is the dedupe: a step for an instalment
-- is claimed by inserting its row BEFORE the message goes out, so two sends
-- racing each other cannot both send it. A failed row may be claimed again.
create table public.fee_reminders (
  id             uuid primary key default gen_random_uuid(),
  lws_id         text not null references public.students(lws_id) on delete cascade,
  due_date       date not null,
  step           text not null check (step ~ '^(before-([1-9]|1[0-5])|overdue-[1-9])$'),
  kind           text not null check (kind in ('before', 'overdue')),
  amount         numeric not null,
  recipient_role text not null check (recipient_role in ('parent', 'student')),
  mobile         text not null,
  sent_on        date not null,
  status         text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  detail         text,
  created_by     text,
  created_at     timestamptz not null default now(),
  unique (lws_id, due_date, step)
);
create index fee_reminders_sent_on_idx on public.fee_reminders (sent_on desc);

create table public.fee_call_notes (
  id         uuid primary key default gen_random_uuid(),
  lws_id     text not null references public.students(lws_id) on delete cascade,
  note       text not null check (char_length(btrim(note)) between 1 and 2000),
  created_by text,
  created_at timestamptz not null default now()
);
create index fee_call_notes_lws_idx on public.fee_call_notes (lws_id, created_at desc);

alter table public.fee_imports    enable row level security;
alter table public.fee_dues       enable row level security;
alter table public.fee_reminders  enable row level security;
alter table public.fee_call_notes enable row level security;

create policy fees_superadmin_all on public.fee_imports for all to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin')
  with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin');
create policy fees_superadmin_all on public.fee_dues for all to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin')
  with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin');
create policy fees_superadmin_all on public.fee_reminders for all to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin')
  with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin');
create policy fees_superadmin_all on public.fee_call_notes for all to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin')
  with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin');

-- Replace every outstanding instalment with a new EIS import, in one
-- transaction. Payload: src/lib/fees/importPayload.js (buildImportPayload).
-- Refuses, unless p_force:
--   * a payload missing either EIS branch (a one-branch export would wipe the other);
--   * a report older than the one already stored;
--   * fewer than half the instalments of the last import (a truncated file).
-- SECURITY INVOKER: the table policies above still decide who may write.
create or replace function public.fee_import_apply(p jsonb, p_force boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id         uuid;
  v_report     date := (p ->> 'report_date')::date;
  v_branches   text[] := array(select jsonb_array_elements_text(p -> 'branches'));
  v_count      integer := jsonb_array_length(coalesce(p -> 'dues', '[]'::jsonb));
  v_last       public.fee_imports%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and current_user <> 'postgres'
     and coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'superadmin' then
    raise exception 'Only a superadmin may import fees' using errcode = '42501';
  end if;
  if v_report is null then
    raise exception 'The import has no report date';
  end if;
  if not (v_branches @> array['APJSCH', 'LWS']) then
    raise exception 'The import must cover both EIS branches (APJSCH and LWS); it has %', v_branches;
  end if;

  select * into v_last from public.fee_imports order by imported_at desc limit 1;
  if found and not p_force then
    if v_report < v_last.report_date then
      raise exception 'These reports (%) are older than the last import (%)', v_report, v_last.report_date;
    end if;
    if v_count < v_last.instalment_count / 2 then
      raise exception 'Only % instalments against % last time; check the files or force the import', v_count, v_last.instalment_count;
    end if;
  end if;

  insert into public.fee_imports (report_date, imported_by, branches, student_count, instalment_count,
                                  total_amount, unmatched, problems)
  values (v_report, p ->> 'imported_by', v_branches,
          coalesce((p -> 'counts' ->> 'students')::integer, 0), v_count,
          coalesce((p -> 'counts' ->> 'amount')::numeric, 0),
          coalesce(p -> 'unmatched', '[]'::jsonb), coalesce(p -> 'problems', '[]'::jsonb))
  returning id into v_id;

  delete from public.fee_dues where true;

  insert into public.fee_dues (import_id, lws_id, eis_branch, due_date, amount)
  select v_id, d.lws_id, d.eis_branch, d.due_date, d.amount
  from jsonb_to_recordset(coalesce(p -> 'dues', '[]'::jsonb))
       as d(lws_id text, eis_branch text, due_date date, amount numeric);

  return jsonb_build_object('import_id', v_id, 'instalments', v_count, 'report_date', v_report);
end;
$$;

revoke all on function public.fee_import_apply(jsonb, boolean) from public, anon;
grant execute on function public.fee_import_apply(jsonb, boolean) to authenticated, service_role;
