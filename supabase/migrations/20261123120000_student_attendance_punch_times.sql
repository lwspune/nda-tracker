-- In and out times from the nightly EIS punch file (2026-11-23).
--
-- in_time  = the day's first punch, out_time = its last (owner's rule; see
-- src/lib/punchReport.js punchTimes). Both optional: the XLS import, late
-- marking and every day saved before this carry no times. A single swipe
-- saves an in time and no out time.
--
-- The CHECK is the same rule at the database: an out time needs an in time
-- and comes after it. Deliberately NOT a rule tying times to status — the XLS
-- import upserts status alone, and a constraint there would fail its whole
-- batch on a day whose punch file said otherwise.

alter table public.student_attendance
  add column if not exists in_time  time,
  add column if not exists out_time time;

alter table public.student_attendance
  add constraint student_attendance_out_after_in
  check (out_time is null or (in_time is not null and out_time > in_time));

comment on column public.student_attendance.in_time  is 'First punch of the day, from the EIS punch file. NULL when absent, not punched, or not from a punch upload.';
comment on column public.student_attendance.out_time is 'Last punch of the day, from the EIS punch file. NULL after a single swipe (not punched out).';
