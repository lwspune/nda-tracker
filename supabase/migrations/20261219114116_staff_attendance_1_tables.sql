-- Staff attendance: EIS swipes for employees who are not teachers (managers,
-- marketing, office, operators…), owner 2026-12-19. The same EIS pull that
-- fills teacher_attendance reads them; they show under "Other staff" on the
-- Teachers page.
--
-- Kept apart from teacher_attendance on purpose: a teacher is a record in
-- faculty_state.timetableTeachers, read by that teacher's own sign-in; staff
-- have no record, no sign-in, no leave and no lectures. They are known only by
-- EIS branch + employee code (codes are per institute, so the branch is part of
-- the key).
--
-- PRIVATE BY DATABASE RULES: superadmin reads every row (app_metadata.role,
-- never the self-editable user_metadata); nobody else reads any, teachers
-- included. Nobody writes a table directly: the pull writes through
-- staff_attendance_replace (part 2, service role only).
--
-- Behaviour check (rolls back, changes nothing): supabase/tests/staff_attendance.sql

-- One row per employee the pull has seen. name/role are EIS's, refreshed by
-- every pull.
create table public.staff_members (
  branch     text        not null check (btrim(branch) <> ''),
  emp_code   text        not null check (btrim(emp_code) <> ''),
  name       text        not null check (btrim(name) <> ''),
  role       text,
  updated_at timestamptz not null default now(),
  primary key (branch, emp_code)
);

-- One row per employee, day and branch with at least one swipe. Same rules as
-- teacher_attendance: first swipe in, last swipe out, one swipe is in only.
create table public.staff_attendance (
  branch     text        not null,
  emp_code   text        not null,
  date       date        not null,
  punches    time[]      not null check (cardinality(punches) >= 1),
  in_time    time        not null,
  out_time   time,
  eis_status text,
  pulled_at  timestamptz not null default now(),
  primary key (branch, emp_code, date),
  foreign key (branch, emp_code) references public.staff_members (branch, emp_code),
  check (in_time = punches[1]),
  check ((cardinality(punches) = 1) = (out_time is null)),
  check (out_time is null or out_time = punches[cardinality(punches)])
);
create index staff_attendance_date_idx on public.staff_attendance (date);

-- What each pull looked at: a day inside a range here with no attendance row is
-- "no punch"; a day outside every range is "not pulled yet".
create table public.staff_attendance_pulls (
  id         uuid        primary key default gen_random_uuid(),
  branch     text        not null,
  emp_code   text        not null,
  from_date  date        not null,
  to_date    date        not null,
  pulled_at  timestamptz not null default now(),
  pulled_by  text,
  foreign key (branch, emp_code) references public.staff_members (branch, emp_code),
  check (to_date >= from_date)
);
create index staff_attendance_pulls_member_idx on public.staff_attendance_pulls (branch, emp_code, to_date);

alter table public.staff_members          enable row level security;
alter table public.staff_attendance       enable row level security;
alter table public.staff_attendance_pulls enable row level security;

revoke all on public.staff_members, public.staff_attendance, public.staff_attendance_pulls from anon, authenticated;
grant select on public.staff_members, public.staff_attendance, public.staff_attendance_pulls to authenticated;

create policy staff_members_read on public.staff_members for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin');
create policy staff_attendance_read on public.staff_attendance for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin');
create policy staff_attendance_pulls_read on public.staff_attendance_pulls for select to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'superadmin');
