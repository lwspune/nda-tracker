-- Behaviour check for staff roles, per-person permissions and staff logins
-- (migration 20261221120000_staff_roles).
--
-- Changes NOTHING: one transaction that always ends by raising, so every write
-- rolls back. Read the outcome from the error:
--
--   STAFF_ROLES_CHECKS_PASSED   every case behaved
--   anything else               the first case that did not, and why
do $$
declare
  v_plain_tid   text;  v_plain_email text;  v_plain_pid uuid;
  v_staff_pid   uuid;
  v_n           int;
  v_ok          boolean;
  v_access      jsonb;
  v_any_email   text;
begin
  -- ── The copy (runs as owner) ──
  -- 1a. The five starting roles.
  select count(*) into v_n from public.staff_roles
   where (id, permissions) in (
     ('teacher', '{}'::text[]),
     ('coordinator', array['results','attendanceLogs','timetable']),
     ('warden', array['hostel']),
     ('accountant', array['fees']),
     ('office', array['reports','attendanceLogs']));
  if v_n <> 5 then raise exception 'case 1a: expected the 5 starting roles, found % matching', v_n; end if;

  -- 1b. Every teacher-linked person is a Teacher, and their extras are exactly the
  --     switches that were on in their teacher record.
  select count(*) into v_n
    from public.staff_people p
    join public.faculty_state f on f.id = 1
    join lateral jsonb_array_elements(f.data -> 'timetableTeachers') t on t ->> 'id' = p.teacher_id
   where p.role_id is distinct from 'teacher'
      or (select coalesce(array_agg(k order by k), '{}') from unnest(p.extra_permissions) k)
         is distinct from
         (select coalesce(array_agg(m.key order by m.key), '{}')
            from (values ('hostelAccess','hostel'), ('timetableAccess','timetable'), ('reportsAccess','reports'),
                         ('resultsAccess','results'), ('attendanceLogsAccess','attendanceLogs'), ('feesAccess','fees')) m(field, key)
           where (t -> m.field) = 'true'::jsonb);
  if v_n <> 0 then raise exception 'case 1b: % teachers do not carry exactly their old switches', v_n; end if;

  -- A teacher with an email and no permissions at all, and a non-teacher person.
  select p.teacher_id, lower(btrim(t ->> 'email')), p.id into v_plain_tid, v_plain_email, v_plain_pid
    from public.staff_people p
    join public.faculty_state f on f.id = 1
    join lateral jsonb_array_elements(f.data -> 'timetableTeachers') t on t ->> 'id' = p.teacher_id
   where coalesce(btrim(t ->> 'email'), '') <> '' and p.extra_permissions = '{}' and p.status = 'active'
   order by p.teacher_id limit 1;
  select id into v_staff_pid from public.staff_people where teacher_id is null and status = 'active' order by name limit 1;
  if v_plain_tid is null or v_staff_pid is null then raise exception 'setup: need a plain teacher and a non-teacher'; end if;

  -- ── Login email rules (as owner: the login endpoint writes with the service role) ──
  -- 2a. Stored trimmed and lower case.
  update public.staff_people set login_email = '  Probe.Acct@LWS.test ' where id = v_staff_pid;
  select count(*) into v_n from public.staff_people where id = v_staff_pid and login_email = 'probe.acct@lws.test';
  if v_n <> 1 then raise exception 'case 2a: login email not normalised'; end if;
  -- 2b. A teacher signs in with their teacher record's email, never a second one here.
  begin
    update public.staff_people set login_email = 'x@lws.test' where id = v_plain_pid;
    raise exception 'case 2b: a login email was put on a teacher';
  exception when sqlstate '22023' then null; end;
  -- 2c. Never a teacher record's email, which would sign in as that teacher.
  begin
    update public.staff_people set login_email = v_plain_email where id = v_staff_pid;
    raise exception 'case 2c: a teacher''s email was given to someone else';
  exception when sqlstate '22023' then null; end;
  update public.staff_people set login_email = 'probe.acct@lws.test' where id = v_staff_pid;

  -- ── Signed in ──
  execute 'set local role authenticated';

  -- 3. A teacher with no permissions holds none, and cannot change any.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_plain_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  v_access := public.my_staff_access();
  if v_access ->> 'teacherId' is distinct from v_plain_tid or (v_access -> 'permissions') <> '[]'::jsonb then
    raise exception 'case 3a: unexpected access %', v_access;
  end if;
  if public.staff_has_permission('fees') or public.is_fee_staff() then raise exception 'case 3b: fees without a grant'; end if;
  select count(*) into v_n from public.staff_roles;
  if v_n <> 0 then raise exception 'case 3c: a teacher read the roles'; end if;
  begin
    perform public.staff_person_set_access(v_plain_pid, 'accountant', '{}');
    raise exception 'case 3d: a teacher granted themselves a role';
  exception when sqlstate '42501' then null; end;
  begin
    perform public.staff_role_save('teacher', 'Teacher', array['fees']);
    raise exception 'case 3e: a teacher edited a role';
  exception when sqlstate '42501' then null; end;
  begin
    perform public.save_timetable('{}'::jsonb, now());
    raise exception 'case 3f: save_timetable let in a teacher without timetable access';
  exception when sqlstate '42501' then null; end;

  -- 4. The plain admin holds nothing here and grants nothing.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'admin@probe',
    'app_metadata', jsonb_build_object())::text, true);
  if public.staff_has_permission('fees') or public.is_fee_staff() then raise exception 'case 4a: plain admin has fees'; end if;
  if public.my_staff_access() is not null then raise exception 'case 4b: plain admin has staff access'; end if;
  begin
    perform public.staff_person_set_access(v_plain_pid, 'accountant', '{}');
    raise exception 'case 4c: plain admin granted a role';
  exception when sqlstate '42501' then null; end;

  -- ── Superadmin ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'super@probe',
    'app_metadata', jsonb_build_object('role', 'superadmin'))::text, true);
  select count(*) into v_n from public.staff_roles;
  if v_n < 5 then raise exception 'case 5a: superadmin read % roles', v_n; end if;
  -- 5b. Roles: unknown permission, bad id, delete in use.
  begin
    perform public.staff_role_save('probe_role', 'Probe', array['nope']);
    raise exception 'case 5b: an unknown permission was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_role_save('Bad Id!', 'Probe', '{}');
    raise exception 'case 5c: a bad role id was accepted';
  exception when sqlstate '22023' then null; end;
  perform public.staff_role_save('probe_role', ' Probe role ', array['reports', 'reports', 'hostel']);
  select count(*) into v_n from public.staff_roles where id = 'probe_role' and name = 'Probe role' and permissions = array['hostel', 'reports'];
  if v_n <> 1 then raise exception 'case 5d: role not saved trimmed, deduplicated and sorted'; end if;
  begin
    perform public.staff_role_delete('teacher');
    raise exception 'case 5e: a role in use was deleted';
  exception when sqlstate '22023' then null; end;
  perform public.staff_role_delete('probe_role');
  select count(*) into v_n from public.staff_roles where id = 'probe_role';
  if v_n <> 0 then raise exception 'case 5f: an unused role was not deleted'; end if;
  -- 5g. A grant: role + extras.
  perform public.staff_person_set_access(v_plain_pid, 'accountant', array['timetable']);
  begin
    perform public.staff_person_set_access(v_plain_pid, 'accountant', array['nope']);
    raise exception 'case 5g: an unknown extra was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_person_set_access(v_plain_pid, 'no_such_role', '{}');
    raise exception 'case 5h: an unknown role was accepted';
  exception when sqlstate '22023' then null; end;

  -- 6. The teacher now holds fees (from the role) and timetable (extra), at once.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_plain_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  if not (public.staff_has_permission('fees') and public.is_fee_staff() and public.staff_has_permission('timetable')) then
    raise exception 'case 6a: the grant did not take effect: %', public.my_staff_access();
  end if;
  if public.staff_has_permission('hostel') then raise exception 'case 6b: hostel without a grant'; end if;
  -- save_timetable passes its access check (a null version is then a lost race: null back).
  if public.save_timetable('{}'::jsonb, null) is not null then raise exception 'case 6c: expected a lost race'; end if;

  -- 7. A non-teacher login: known by the login email, no teacher id, role grants apply.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.acct@lws.test',
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  v_access := public.my_staff_access();
  if (v_access ->> 'personId')::uuid is distinct from v_staff_pid or v_access ->> 'teacherId' is not null then
    raise exception 'case 7a: non-teacher login not resolved: %', v_access;
  end if;
  if public.current_teacher_id() is not null then raise exception 'case 7b: a non-teacher resolved to a teacher'; end if;
  if public.is_fee_staff() then raise exception 'case 7c: fees before a grant'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'super@probe',
    'app_metadata', jsonb_build_object('role', 'superadmin'))::text, true);
  perform public.staff_person_set_access(v_staff_pid, 'accountant', '{}');
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.acct@lws.test',
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  if not public.is_fee_staff() then raise exception 'case 7d: the accountant role did not open fees'; end if;
  -- 7e. The same email with no role claim (an admin-type account) gets nothing.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.acct@lws.test',
    'app_metadata', jsonb_build_object())::text, true);
  if public.is_fee_staff() or public.my_staff_access() is not null then raise exception 'case 7e: no-role account got staff access'; end if;

  -- 8. Someone who has left holds nothing.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'super@probe',
    'app_metadata', jsonb_build_object('role', 'superadmin'))::text, true);
  select exists (select 1 from public.staff_people where reports_to = v_staff_pid and status = 'active') into v_ok;
  if not v_ok then
    perform public.staff_person_update(v_staff_pid, (select name from public.staff_people where id = v_staff_pid), null, null, 'left');
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'probe.acct@lws.test',
      'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
    if public.is_fee_staff() or (public.my_staff_access() -> 'permissions') <> '[]'::jsonb then
      raise exception 'case 8: a person who left kept their permissions';
    end if;
  end if;

  raise exception 'STAFF_ROLES_CHECKS_PASSED';
end
$$;
