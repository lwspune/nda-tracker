-- Teachers page: a teacher's EIS swipes, what each pull covered, the EIS
-- employee → teacher links, and leave applications.
--
-- PRIVATE BY DATABASE RULES, not by the page. Staff attendance and leave
-- reasons (often medical) are HR data, so unlike the per-person permission
-- flags (visibility gates) this is a boundary:
--   * a teacher reads only their own rows;
--   * superadmin (app_metadata.role — never the self-editable user_metadata)
--     reads every row;
--   * a plain admin reads none (owner, 2026-12-08: the Teachers page is
--     superadmin's);
--   * nobody writes a table directly. Attendance is written by the EIS pull
--     through teacher_attendance_replace (service role only); leave through the
--     three teacher_leave_* functions.
--
-- teacher_id is timetableTeachers[].id from the faculty_state JSONB, so there is
-- no FK (same as lecture_submissions, mentor_assignments). The signed-in teacher
-- is resolved by JWT email against that list in current_teacher_id().
--
-- Part 1 of 3 (tables, sign-in lookup, read rules). Part 2: leave functions
-- (20261208151729). Part 3: the pull's write path (20261208151800).
--
-- Behaviour check (rolls back, changes nothing): supabase/tests/teacher_attendance.sql

-- ── Who is signed in ───────────────────────────────────────────────
-- The signed-in TEACHER's record id, or NULL: not a teacher session, no email,
-- or the email matches zero or several teacher records (never guess).
create or replace function public.current_teacher_id()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select lower(btrim(coalesce(auth.jwt() ->> 'email', ''))) as email,
           (auth.jwt() -> 'app_metadata') ->> 'role'           as role
  ), hits as (
    select t ->> 'id' as id
      from public.faculty_state f
     cross join me
     cross join lateral jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]'::jsonb)) t
     where f.id = 1
       and me.role = 'teacher'
       and me.email <> ''
       and lower(btrim(coalesce(t ->> 'email', ''))) = me.email
  )
  select case when (select count(*) from hits) = 1 then (select id from hits) end
$$;

revoke all on function public.current_teacher_id() from public, anon;
grant execute on function public.current_teacher_id() to authenticated, service_role;

-- ── Tables ─────────────────────────────────────────────────────────
-- One row per teacher, day and branch that has at least one swipe. A day with
-- no swipe has no row; teacher_attendance_pulls says whether it was looked at.
create table public.teacher_attendance (
  teacher_id text        not null,
  date       date        not null,
  branch     text        not null check (btrim(branch) <> ''),
  punches    time[]      not null check (cardinality(punches) >= 1),
  in_time    time        not null,
  out_time   time,
  eis_status text,
  emp_code   text,
  pulled_at  timestamptz not null default now(),
  primary key (teacher_id, date, branch),
  -- First swipe in, last swipe out; one swipe is in with no out.
  check (in_time = punches[1]),
  check ((cardinality(punches) = 1) = (out_time is null)),
  check (out_time is null or out_time = punches[cardinality(punches)])
);
create index teacher_attendance_date_idx on public.teacher_attendance (date);

-- What each pull looked at. A day inside a range here with no attendance row is
-- "no punch"; a day outside every range is "not pulled yet".
create table public.teacher_attendance_pulls (
  id         uuid        primary key default gen_random_uuid(),
  teacher_id text        not null,
  branch     text        not null,
  from_date  date        not null,
  to_date    date        not null,
  pulled_at  timestamptz not null default now(),
  pulled_by  text,
  check (to_date >= from_date)
);
create index teacher_attendance_pulls_teacher_idx on public.teacher_attendance_pulls (teacher_id, to_date);

-- EIS employee (per branch: codes are per institute) → teacher, saved the first
-- time a row is resolved so the next pull matches it without a name or email.
-- Read and written only by the pull script (service role).
create table public.teacher_eis_links (
  branch     text        not null,
  emp_code   text        not null,
  teacher_id text        not null,
  eis_name   text,
  linked_at  timestamptz not null default now(),
  primary key (branch, emp_code)
);

create table public.teacher_leaves (
  id            uuid        primary key default gen_random_uuid(),
  teacher_id    text        not null,
  from_date     date        not null,
  to_date       date        not null,
  reason        text        not null,
  status        text        not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  applied_by    text        not null,
  applied_at    timestamptz not null default now(),
  decided_by    text,
  decided_at    timestamptz,
  decision_note text,
  check (to_date >= from_date),
  check (to_date - from_date < 31),
  check (char_length(btrim(reason)) between 3 and 300),
  check ((status in ('approved', 'rejected')) = (decided_by is not null and decided_at is not null))
);
create index teacher_leaves_teacher_idx on public.teacher_leaves (teacher_id, from_date);
create index teacher_leaves_pending_idx on public.teacher_leaves (status) where status = 'pending';

-- ── Access ─────────────────────────────────────────────────────────
alter table public.teacher_attendance       enable row level security;
alter table public.teacher_attendance_pulls enable row level security;
alter table public.teacher_eis_links        enable row level security;
alter table public.teacher_leaves           enable row level security;

revoke all on public.teacher_attendance, public.teacher_attendance_pulls,
              public.teacher_eis_links, public.teacher_leaves from anon, authenticated;
grant select on public.teacher_attendance, public.teacher_attendance_pulls,
                public.teacher_leaves to authenticated;

create policy teacher_attendance_read on public.teacher_attendance for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or teacher_id = public.current_teacher_id());
create policy teacher_attendance_pulls_read on public.teacher_attendance_pulls for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or teacher_id = public.current_teacher_id());
create policy teacher_leaves_read on public.teacher_leaves for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin'
         or teacher_id = public.current_teacher_id());
