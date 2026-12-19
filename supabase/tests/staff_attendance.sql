-- Behaviour check for staff attendance (migrations 20261219114116, 20261219120100).
--
-- Run it against the live project (Supabase SQL editor, or the MCP execute_sql
-- tool). It changes NOTHING: the whole block runs in one transaction that always
-- ends by raising, so every write is rolled back. Read the outcome from the error:
--
--   STAFF_ATTENDANCE_CHECKS_PASSED   every case behaved
--   anything else                    the first case that did not, and why
--
-- The JWT is simulated with set_config('request.jwt.claims', <json>, true);
-- `set local role authenticated` makes RLS and grants apply as for a browser.
do $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_n     int;
  v_name  text;
  v_role  text;
  v_ok    boolean;
begin
  -- 1. Writes the member, the days and the range; one swipe is in only.
  v_n := public.staff_attendance_replace('LWS Pune', 'EMPPROBE', 'Probe Person', 'Marketing',
    v_today - 10, v_today - 1,
    jsonb_build_array(
      jsonb_build_object('date', v_today - 3, 'punches', jsonb_build_array('09:58', '18:02'), 'eisStatus', 'P'),
      jsonb_build_object('date', v_today - 2, 'punches', jsonb_build_array('17:06'))),
    'probe');
  if v_n <> 2 then raise exception 'case 1: expected 2 rows written, got %', v_n; end if;
  select count(*) into v_n from public.staff_attendance
   where branch = 'LWS Pune' and emp_code = 'EMPPROBE' and date = v_today - 2 and in_time = '17:06' and out_time is null;
  if v_n <> 1 then raise exception 'case 1: a single swipe must be in-only'; end if;
  select count(*) into v_n from public.staff_attendance_pulls
   where branch = 'LWS Pune' and emp_code = 'EMPPROBE' and from_date = v_today - 10 and to_date = v_today - 1;
  if v_n <> 1 then raise exception 'case 1: the pull range was not recorded'; end if;

  -- 2. A second pull over the same range replaces, never stacks, and refreshes name/role.
  v_n := public.staff_attendance_replace('LWS Pune', 'EMPPROBE', 'Probe P. Person', 'Manager',
    v_today - 10, v_today - 1,
    jsonb_build_array(jsonb_build_object('date', v_today - 4, 'punches', jsonb_build_array('10:00', '17:00'))),
    'probe');
  select count(*) into v_n from public.staff_attendance where branch = 'LWS Pune' and emp_code = 'EMPPROBE';
  if v_n <> 1 then raise exception 'case 2: expected the range replaced (1 row), got %', v_n; end if;
  select name, role into v_name, v_role from public.staff_members where branch = 'LWS Pune' and emp_code = 'EMPPROBE';
  if v_name <> 'Probe P. Person' or v_role <> 'Manager' then raise exception 'case 2: name/role not refreshed'; end if;

  -- 3. The same code on the other branch is a different person.
  perform public.staff_attendance_replace('APJ', 'EMPPROBE', 'Other Probe', 'Admin', v_today - 1, v_today - 1, '[]'::jsonb, 'probe');
  select count(*) into v_n from public.staff_members where emp_code = 'EMPPROBE';
  if v_n <> 2 then raise exception 'case 3: codes must be per branch'; end if;

  -- 4. Refusals.
  begin
    perform public.staff_attendance_replace('LWS Pune', 'EMPPROBE', 'X', null, v_today, v_today - 1, '[]'::jsonb, 'probe');
    raise exception 'case 4a: a backwards range was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_attendance_replace('LWS Pune', ' ', 'X', null, v_today - 1, v_today, '[]'::jsonb, 'probe');
    raise exception 'case 4b: a blank code was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_attendance_replace('LWS Pune', 'EMPPROBE', ' ', null, v_today - 1, v_today, '[]'::jsonb, 'probe');
    raise exception 'case 4c: a blank name was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_attendance_replace('LWS Pune', 'EMPPROBE', 'X', null, v_today - 2, v_today - 1,
      jsonb_build_array(jsonb_build_object('date', v_today, 'punches', jsonb_build_array('10:00'))), 'probe');
    raise exception 'case 4d: a day outside the range was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_attendance_replace('LWS Pune', 'EMPPROBE', 'X', null, v_today - 2, v_today - 1,
      jsonb_build_array(jsonb_build_object('date', v_today - 1, 'punches', '[]'::jsonb)), 'probe');
    raise exception 'case 4e: a day with no swipes was accepted';
  exception when sqlstate '22023' then null; end;

  -- 5. Superadmin reads every table.
  perform set_config('request.jwt.claims', '{"role":"authenticated","email":"probe-super@example.com","app_metadata":{"role":"superadmin"}}', true);
  set local role authenticated;
  select count(*) into v_n from public.staff_attendance where emp_code = 'EMPPROBE';
  if v_n <> 1 then raise exception 'case 5: superadmin should read the day, got %', v_n; end if;
  select count(*) into v_n from public.staff_members where emp_code = 'EMPPROBE';
  if v_n <> 2 then raise exception 'case 5: superadmin should read both members'; end if;

  -- 6. A plain admin and a teacher read nothing.
  perform set_config('request.jwt.claims', '{"role":"authenticated","email":"probe-admin@example.com","app_metadata":{"role":"admin"}}', true);
  select (select count(*) from public.staff_members) + (select count(*) from public.staff_attendance)
       + (select count(*) from public.staff_attendance_pulls) into v_n;
  if v_n <> 0 then raise exception 'case 6: a plain admin read % staff rows', v_n; end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated","email":"probe-teacher@example.com","app_metadata":{"role":"teacher"}}', true);
  select count(*) into v_n from public.staff_attendance;
  if v_n <> 0 then raise exception 'case 6: a teacher read % staff rows', v_n; end if;

  -- 7. A signed-in browser can neither call the write function nor write a table.
  v_ok := false;
  begin
    perform public.staff_attendance_replace('LWS Pune', 'EMPPROBE', 'X', null, v_today - 1, v_today - 1, '[]'::jsonb, 'probe');
  exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception 'case 7: a browser called staff_attendance_replace'; end if;
  v_ok := false;
  begin
    insert into public.staff_members (branch, emp_code, name) values ('LWS Pune', 'EMPPROBE2', 'X');
  exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception 'case 7: a browser wrote staff_members'; end if;

  reset role;
  raise exception 'STAFF_ATTENDANCE_CHECKS_PASSED';
end
$$;
