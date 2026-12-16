-- Behaviour check for the Teachers page tables and functions
-- (migrations 20261208151717, 20261208151729, 20261208151800 — teacher_attendance_1..3).
--
-- Run it against the live project (Supabase SQL editor, or the MCP execute_sql
-- tool). It changes NOTHING: the whole block runs in one transaction that always
-- ends by raising, so every write is rolled back. Read the outcome from the error:
--
--   TEACHER_ATTENDANCE_CHECKS_PASSED   every case behaved
--   anything else                      the first case that did not, and why
--
-- The JWT is simulated with set_config('request.jwt.claims', <json>, true), which
-- is what auth.jwt() reads; `set local role authenticated` makes RLS and grants
-- apply exactly as they do for a signed-in browser.
do $$
declare
  v_a      text;  v_a_email text;
  v_b      text;  v_b_email text;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_id1    uuid;
  v_n      int;
  v_status text;
begin
  -- Two real teachers with distinct emails.
  select t ->> 'id', lower(btrim(t ->> 'email')) into v_a, v_a_email
    from public.faculty_state f, jsonb_array_elements(f.data -> 'timetableTeachers') t
   where f.id = 1 and coalesce(btrim(t ->> 'email'), '') <> '' order by t ->> 'id' limit 1;
  select t ->> 'id', lower(btrim(t ->> 'email')) into v_b, v_b_email
    from public.faculty_state f, jsonb_array_elements(f.data -> 'timetableTeachers') t
   where f.id = 1 and coalesce(btrim(t ->> 'email'), '') <> '' and t ->> 'id' <> v_a order by t ->> 'id' limit 1;
  if v_a is null or v_b is null then raise exception 'setup: need two teachers with an email'; end if;

  -- ── Attendance: the pull's replace function (service side, runs as owner) ──
  -- 1. Writes the days and records what the pull covered.
  v_n := public.teacher_attendance_replace(v_a, 'LWS Pune', v_today - 10, v_today - 1,
    jsonb_build_array(
      jsonb_build_object('date', v_today - 3, 'punches', jsonb_build_array('10:37', '17:25')),
      jsonb_build_object('date', v_today - 2, 'punches', jsonb_build_array('17:06'))),
    'EMPX', 'probe');
  if v_n <> 2 then raise exception 'case 1: expected 2 rows written, got %', v_n; end if;
  select count(*) into v_n from public.teacher_attendance
   where teacher_id = v_a and date = v_today - 2 and in_time = '17:06' and out_time is null;
  if v_n <> 1 then raise exception 'case 1: a single swipe must be in-only'; end if;
  select count(*) into v_n from public.teacher_attendance_pulls
   where teacher_id = v_a and from_date = v_today - 10 and to_date = v_today - 1;
  if v_n <> 1 then raise exception 'case 1: the pull range was not recorded'; end if;

  -- 2. A second pull over the same range replaces, never stacks.
  v_n := public.teacher_attendance_replace(v_a, 'LWS Pune', v_today - 10, v_today - 1,
    jsonb_build_array(jsonb_build_object('date', v_today - 4, 'punches', jsonb_build_array('09:58', '18:00'))),
    'EMPX', 'probe');
  select count(*) into v_n from public.teacher_attendance
   where teacher_id = v_a and branch = 'LWS Pune' and date between v_today - 10 and v_today - 1;
  if v_n <> 1 then raise exception 'case 2: expected 1 row after re-pull, got %', v_n; end if;

  -- 3. Refuses a day outside the range, an unknown teacher, and a bad time.
  begin
    perform public.teacher_attendance_replace(v_a, 'LWS Pune', v_today - 5, v_today - 1,
      jsonb_build_array(jsonb_build_object('date', v_today, 'punches', jsonb_build_array('10:00'))), null, 'probe');
    raise exception 'case 3a: a day outside the range was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.teacher_attendance_replace('no-such-teacher', 'LWS Pune', v_today - 5, v_today - 1, '[]'::jsonb, null, 'probe');
    raise exception 'case 3b: an unknown teacher was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.teacher_attendance_replace(v_a, 'LWS Pune', v_today - 5, v_today - 1,
      jsonb_build_array(jsonb_build_object('date', v_today - 2, 'punches', '[]'::jsonb)), null, 'probe');
    raise exception 'case 3c: a day with no swipes was accepted';
  exception when sqlstate '22023' then null; end;

  -- B gets a row too, for the visibility checks below.
  perform public.teacher_attendance_replace(v_b, 'LWS Pune', v_today - 3, v_today - 3,
    jsonb_build_array(jsonb_build_object('date', v_today - 3, 'punches', jsonb_build_array('11:00', '15:00'))), null, 'probe');

  -- ── From here on: a signed-in browser ──
  execute 'set local role authenticated';

  -- 4. Nobody signed in to the browser can call the pull's function.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'x@y.z',
    'app_metadata', jsonb_build_object('role', 'superadmin'))::text, true);
  begin
    perform public.teacher_attendance_replace(v_a, 'LWS Pune', v_today - 1, v_today - 1, '[]'::jsonb, null, 'probe');
    raise exception 'case 4: a browser session reached teacher_attendance_replace';
  exception when insufficient_privilege then null; end;

  -- 5. Teacher A applies for leave.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_a_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  v_id1 := public.teacher_leave_apply(v_today + 1, v_today + 2, 'Family function');
  select status into v_status from public.teacher_leaves where id = v_id1 and teacher_id = v_a;
  if v_status is distinct from 'pending' then raise exception 'case 5: expected pending, got %', v_status; end if;

  -- 6. The rules: overlap, too far back, too long, no reason.
  begin
    perform public.teacher_leave_apply(v_today + 2, v_today + 3, 'Overlaps');
    raise exception 'case 6a: an overlapping leave was accepted';
  exception when sqlstate '23P01' then null; end;
  begin
    perform public.teacher_leave_apply(v_today - 8, v_today - 8, 'Too far back');
    raise exception 'case 6b: a leave 8 days back was accepted';
  exception when sqlstate '22023' then null; end;
  perform public.teacher_leave_apply(v_today - 7, v_today - 7, 'Sick, 7 days back is allowed');
  begin
    perform public.teacher_leave_apply(v_today + 10, v_today + 41, 'Thirty-two days');
    raise exception 'case 6c: a 32-day leave was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.teacher_leave_apply(v_today + 50, v_today + 50, ' x ');
    raise exception 'case 6d: a one-letter reason was accepted';
  exception when sqlstate '22023' then null; end;

  -- 7. A teacher cannot decide, and cannot write the table directly.
  begin
    perform public.teacher_leave_decide(v_id1, true, null);
    raise exception 'case 7a: a teacher approved leave';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.teacher_leaves (teacher_id, from_date, to_date, reason, applied_by)
    values (v_a, v_today + 60, v_today + 60, 'direct insert', v_a_email);
    raise exception 'case 7b: a direct insert was accepted';
  exception when insufficient_privilege then null; end;

  -- 8. A teacher sees only their own rows.
  select count(*) into v_n from public.teacher_attendance where teacher_id = v_b;
  if v_n <> 0 then raise exception 'case 8a: teacher A can read teacher B attendance'; end if;
  select count(*) into v_n from public.teacher_attendance where teacher_id = v_a;
  if v_n < 1 then raise exception 'case 8b: teacher A cannot read their own attendance'; end if;
  select count(*) into v_n from public.teacher_attendance_pulls where teacher_id <> v_a;
  if v_n <> 0 then raise exception 'case 8c: teacher A can read other teachers'' pulls'; end if;
  select count(*) into v_n from public.teacher_leaves where teacher_id <> v_a;
  if v_n <> 0 then raise exception 'case 8d: teacher A can read other teachers'' leave'; end if;
  begin
    select count(*) into v_n from public.teacher_eis_links;
    raise exception 'case 8e: a teacher can read the EIS links';
  exception when insufficient_privilege then null; end;

  -- 9. Teacher B cannot cancel A's leave.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_b_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  begin
    perform public.teacher_leave_cancel(v_id1);
    raise exception 'case 9: teacher B cancelled teacher A''s leave';
  exception when insufficient_privilege then null; end;

  -- 10. A plain admin (no role claim) neither applies nor reads.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'admin@probe',
    'app_metadata', jsonb_build_object())::text, true);
  begin
    perform public.teacher_leave_apply(v_today + 70, v_today + 70, 'Admin applying');
    raise exception 'case 10a: an admin applied for teacher leave';
  exception when insufficient_privilege then null; end;
  select count(*) into v_n from public.teacher_attendance;
  if v_n <> 0 then raise exception 'case 10b: a plain admin can read teacher attendance'; end if;

  -- 11. Superadmin sees everyone and decides.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'super@probe',
    'app_metadata', jsonb_build_object('role', 'superadmin'))::text, true);
  select count(*) into v_n from public.teacher_attendance where teacher_id in (v_a, v_b);
  if v_n < 2 then raise exception 'case 11a: superadmin cannot read every teacher'; end if;
  perform public.teacher_leave_decide(v_id1, true, 'OK');
  select status into v_status from public.teacher_leaves where id = v_id1 and decided_by = 'super@probe';
  if v_status is distinct from 'approved' then raise exception 'case 11b: expected approved, got %', v_status; end if;
  begin
    perform public.teacher_leave_decide(v_id1, false, null);
    raise exception 'case 11c: a decided leave was decided again';
  exception when sqlstate '22023' then null; end;

  -- 12. A decided leave can no longer be cancelled by its teacher.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_a_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  begin
    perform public.teacher_leave_cancel(v_id1);
    raise exception 'case 12: an approved leave was cancelled';
  exception when sqlstate '22023' then null; end;

  raise exception 'TEACHER_ATTENDANCE_CHECKS_PASSED';
end
$$;
