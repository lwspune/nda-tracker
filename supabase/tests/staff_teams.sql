-- Behaviour check for teams: leave for every staff member, managers approving
-- their direct reports' leave and seeing their whole team (migration
-- 20261221140000_staff_teams).
--
-- Changes NOTHING: one transaction that always ends by raising, so every write
-- rolls back. Read the outcome from the error:
--
--   STAFF_TEAMS_CHECKS_PASSED   every case behaved
--   anything else               the first case that did not, and why
--
-- The team built here, by hand, inside the transaction:
--   M  (Probe Manager, no teacher record, own login)
--   └─ T  (a real teacher)
--      └─ C  (Probe Clerk, no teacher record, own login, one EIS code)
--   O  (another real teacher, reports to nobody): outside the team
do $$
declare
  v_m uuid;  v_c uuid;
  v_t uuid;  v_t_tid text;  v_t_email text;
  v_o uuid;  v_o_tid text;  v_o_email text;
  v_d date := (now() at time zone 'Asia/Kolkata')::date + 10;
  v_leave uuid;  v_c_leave uuid;  v_c_leave2 uuid;  v_t_leave uuid;
  v_n int;
  v_j jsonb;
  v_row record;
begin
  -- ── Setup (as owner) ──
  select p.id, p.teacher_id, lower(btrim(t ->> 'email')) into v_t, v_t_tid, v_t_email
    from public.staff_people p
    join public.faculty_state f on f.id = 1
    join lateral jsonb_array_elements(f.data -> 'timetableTeachers') t on t ->> 'id' = p.teacher_id
   where coalesce(btrim(t ->> 'email'), '') <> '' and p.status = 'active'
   order by p.teacher_id limit 1;
  select p.id, p.teacher_id, lower(btrim(t ->> 'email')) into v_o, v_o_tid, v_o_email
    from public.staff_people p
    join public.faculty_state f on f.id = 1
    join lateral jsonb_array_elements(f.data -> 'timetableTeachers') t on t ->> 'id' = p.teacher_id
   where coalesce(btrim(t ->> 'email'), '') <> '' and p.status = 'active' and p.id <> v_t
   order by p.teacher_id limit 1;
  if v_t is null or v_o is null then raise exception 'setup: need two teachers with emails'; end if;

  -- Nobody reports to T or O for this check, so the team is exactly the one drawn above.
  update public.staff_people set reports_to = null where reports_to in (v_t, v_o);
  insert into public.staff_people (name, login_email) values ('Probe Manager', 'probe.mgr@lws.test') returning id into v_m;
  update public.staff_people set reports_to = v_m where id = v_t;
  update public.staff_people set reports_to = null where id = v_o;
  insert into public.staff_people (name, login_email, reports_to) values ('Probe Clerk', 'probe.clerk@lws.test', v_t) returning id into v_c;
  insert into public.staff_members (branch, emp_code, name, role, person_id) values ('APJ', 'PROBE1', 'Probe Clerk', 'Office', v_c);
  insert into public.staff_attendance (branch, emp_code, date, punches, in_time) values ('APJ', 'PROBE1', date '2026-01-05', array[time '09:00'], time '09:00');
  insert into public.teacher_attendance (teacher_id, date, branch, punches, in_time) values
    (v_t_tid, date '2026-01-05', 'APJ', array[time '09:00'], time '09:00'),
    (v_o_tid, date '2026-01-05', 'APJ', array[time '09:00'], time '09:00');

  execute 'set local role authenticated';

  -- ── 1. The clerk: no teacher record, applies for leave, sees own in/out ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.clerk@lws.test',
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  v_j := public.my_staff_access();
  if v_j ->> 'personId' is distinct from v_c::text or v_j ->> 'teacherId' is not null
     or (v_j ->> 'directReports')::int is distinct from 0 or (v_j ->> 'teamSize')::int is distinct from 0
     or v_j -> 'members' is distinct from '[{"branch": "APJ", "empCode": "PROBE1"}]'::jsonb then
    raise exception 'case 1a: unexpected access for the clerk %', v_j;
  end if;
  v_leave := public.teacher_leave_apply(v_d, v_d, 'family function');
  select * into v_row from public.teacher_leaves where id = v_leave;
  if v_row.person_id is distinct from v_c or v_row.teacher_id is not null or v_row.status <> 'pending' then
    raise exception 'case 1b: clerk''s leave stored wrong (person %, teacher %, %)', v_row.person_id, v_row.teacher_id, v_row.status;
  end if;
  select count(*) into v_n from public.staff_attendance where emp_code = 'PROBE1';
  if v_n <> 1 then raise exception 'case 1c: the clerk sees % of their own swipes, expected 1', v_n; end if;
  select count(*) into v_n from public.staff_attendance where emp_code <> 'PROBE1';
  if v_n <> 0 then raise exception 'case 1d: the clerk sees % other people''s swipes', v_n; end if;
  perform public.teacher_leave_cancel(v_leave);
  begin
    perform public.teacher_leave_decide(v_leave, true);
    raise exception 'case 1e: the clerk decided their own leave';
  exception when sqlstate '42501' then null; when sqlstate '22023' then null; end;
  v_c_leave  := public.teacher_leave_apply(v_d, v_d, 'family function');
  v_c_leave2 := public.teacher_leave_apply(v_d + 5, v_d + 5, 'doctor visit');
  begin
    perform public.teacher_leave_decide(v_c_leave, true);
    raise exception 'case 1f: the clerk decided their own leave';
  exception when sqlstate '42501' then null; end;

  -- ── 2. The teacher: applies as before, and manages the clerk ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_t_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  v_j := public.my_staff_access();
  if (v_j ->> 'directReports')::int is distinct from 1 or (v_j ->> 'teamSize')::int is distinct from 1 then
    raise exception 'case 2a: teacher should have 1 direct report and a team of 1: %', v_j;
  end if;
  v_t_leave := public.teacher_leave_apply(v_d, v_d + 1, 'conference');
  select * into v_row from public.teacher_leaves where id = v_t_leave;
  if v_row.person_id is distinct from v_t or v_row.teacher_id is distinct from v_t_tid then
    raise exception 'case 2b: teacher''s leave stored wrong (person %, teacher %)', v_row.person_id, v_row.teacher_id;
  end if;
  begin
    perform public.teacher_leave_decide(v_t_leave, true);
    raise exception 'case 2c: the teacher decided their own leave';
  exception when sqlstate '42501' then null; end;
  perform public.teacher_leave_decide(v_c_leave, true, 'ok');
  select * into v_row from public.teacher_leaves where id = v_c_leave;
  if v_row.status <> 'approved' or v_row.decided_by is distinct from v_t_email then
    raise exception 'case 2d: the manager''s approval did not stick (%, %)', v_row.status, v_row.decided_by;
  end if;
  select count(*) into v_n from public.staff_attendance where emp_code = 'PROBE1';
  if v_n <> 1 then raise exception 'case 2e: the manager sees % of the clerk''s swipes, expected 1', v_n; end if;

  -- ── 3. The manager: sees the whole team, decides only direct reports ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.mgr@lws.test',
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  v_j := public.my_staff_access();
  if (v_j ->> 'directReports')::int is distinct from 1 or (v_j ->> 'teamSize')::int is distinct from 2 then
    raise exception 'case 3a: manager should have 1 direct report and a team of 2: %', v_j;
  end if;
  v_j := public.my_team();
  if jsonb_array_length(v_j) <> 2
     or not exists (select 1 from jsonb_array_elements(v_j) e where e ->> 'id' = v_t::text and (e ->> 'direct')::boolean
                      and e ->> 'teacherId' = v_t_tid)
     or not exists (select 1 from jsonb_array_elements(v_j) e where e ->> 'id' = v_c::text and not (e ->> 'direct')::boolean
                      and e -> 'members' = '[{"branch": "APJ", "empCode": "PROBE1"}]'::jsonb) then
    raise exception 'case 3b: unexpected team %', v_j;
  end if;
  select count(*) into v_n from public.teacher_leaves where person_id in (v_t, v_c);
  if v_n <> 4 then raise exception 'case 3c: the manager sees % of the team''s 4 leave rows', v_n; end if;
  select count(*) into v_n from public.teacher_attendance where teacher_id = v_t_tid and date = '2026-01-05';
  if v_n <> 1 then raise exception 'case 3d: the manager cannot see the teacher''s swipes'; end if;
  select count(*) into v_n from public.teacher_attendance where teacher_id = v_o_tid;
  if v_n <> 0 then raise exception 'case 3e: the manager sees an outsider''s swipes'; end if;
  select count(*) into v_n from public.staff_attendance where emp_code = 'PROBE1';
  if v_n <> 1 then raise exception 'case 3f: the manager cannot see the clerk''s swipes two levels down'; end if;
  begin
    perform public.teacher_leave_decide(v_c_leave2, true);
    raise exception 'case 3g: the manager decided leave two levels down';
  exception when sqlstate '42501' then null; end;
  perform public.teacher_leave_decide(v_t_leave, false, 'exam week');
  select status into v_row from public.teacher_leaves where id = v_t_leave;
  if v_row.status <> 'rejected' then raise exception 'case 3h: the manager''s rejection did not stick'; end if;
  select count(*) into v_n from public.staff_people;
  if v_n <> 0 then raise exception 'case 3i: a manager reads the register table directly (% rows)', v_n; end if;

  -- ── 4. An outsider sees and decides nothing of the team ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_o_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  if public.my_team() <> '[]'::jsonb then raise exception 'case 4a: an outsider has a team'; end if;
  select count(*) into v_n from public.teacher_leaves where person_id in (v_t, v_c);
  if v_n <> 0 then raise exception 'case 4b: an outsider sees % of the team''s leave rows', v_n; end if;
  select count(*) into v_n from public.staff_attendance;
  if v_n <> 0 then raise exception 'case 4c: an outsider sees other staff''s swipes'; end if;
  begin
    perform public.teacher_leave_decide(v_c_leave2, true);
    raise exception 'case 4d: an outsider decided leave';
  exception when sqlstate '42501' then null; end;

  -- ── 5. The plain admin login is not staff ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.mgr@lws.test',
    'app_metadata', '{}'::jsonb)::text, true);
  begin
    perform public.teacher_leave_apply(v_d + 20, v_d + 20, 'not staff');
    raise exception 'case 5a: the plain admin applied for leave';
  exception when sqlstate '42501' then null; end;
  begin
    perform public.teacher_leave_decide(v_c_leave2, true);
    raise exception 'case 5b: the plain admin decided leave';
  exception when sqlstate '42501' then null; end;

  -- ── 6. Superadmin decides anyone's leave (the override) ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.sa@lws.test',
    'app_metadata', jsonb_build_object('role', 'superadmin'))::text, true);
  perform public.teacher_leave_decide(v_c_leave2, false, 'clashes');
  select status into v_row from public.teacher_leaves where id = v_c_leave2;
  if v_row.status <> 'rejected' then raise exception 'case 6a: the superadmin override did not stick'; end if;

  -- ── 7. Someone who has left applies for nothing ──
  execute 'reset role';
  update public.staff_people set status = 'left' where id = v_c;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.clerk@lws.test',
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  begin
    perform public.teacher_leave_apply(v_d + 20, v_d + 20, 'after leaving');
    raise exception 'case 7a: someone who has left applied for leave';
  exception when sqlstate '42501' then null; end;

  raise exception 'STAFF_TEAMS_CHECKS_PASSED';
end
$$;
