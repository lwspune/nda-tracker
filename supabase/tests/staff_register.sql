-- Behaviour check for the staff register (migration 20261221100000_staff_register).
--
-- Run it against the live project (Supabase SQL editor, or the MCP execute_sql
-- tool). It changes NOTHING: the whole block runs in one transaction that always
-- ends by raising, so every write is rolled back. Read the outcome from the error:
--
--   STAFF_REGISTER_CHECKS_PASSED   every case behaved
--   anything else                  the first case that did not, and why
--
-- The JWT is simulated with set_config('request.jwt.claims', <json>, true), which
-- is what auth.jwt() reads; `set local role authenticated` makes RLS and grants
-- apply exactly as they do for a signed-in browser.
do $$
declare
  v_teacher  text;  v_teacher_email text;
  v_teacher2 text;
  v_branch   text;  v_code text;
  v_boss     uuid;  v_a uuid;  v_b uuid;  v_t uuid;
  v_n        int;
begin
  -- ── The seed (runs as owner) ──
  -- 1. Every teacher record is in the register once, and every EIS staff row
  --    points at a person.
  select count(*) into v_n
    from public.faculty_state f, jsonb_array_elements(f.data -> 'timetableTeachers') t
   where f.id = 1 and coalesce(btrim(t ->> 'id'), '') <> ''
     and (select count(*) from public.staff_people p where p.teacher_id = t ->> 'id') <> 1;
  if v_n <> 0 then raise exception 'case 1a: % teacher records are not in the register exactly once', v_n; end if;
  select count(*) into v_n from public.staff_members where person_id is null;
  if v_n <> 0 then raise exception 'case 1b: % EIS staff rows have no person', v_n; end if;
  -- 1c. One person per name across branches, never two rows of one branch.
  select count(*) into v_n from (
    select person_id from public.staff_members group by person_id having count(*) <> count(distinct branch)) x;
  if v_n <> 0 then raise exception 'case 1c: a person holds two codes in one branch'; end if;

  select t ->> 'id', lower(btrim(t ->> 'email')) into v_teacher, v_teacher_email
    from public.faculty_state f, jsonb_array_elements(f.data -> 'timetableTeachers') t
   where f.id = 1 and coalesce(btrim(t ->> 'email'), '') <> '' order by t ->> 'id' limit 1;
  select t ->> 'id' into v_teacher2
    from public.faculty_state f, jsonb_array_elements(f.data -> 'timetableTeachers') t
   where f.id = 1 and t ->> 'id' <> v_teacher order by t ->> 'id' limit 1;
  select id into v_t from public.staff_people where teacher_id = v_teacher;
  if v_teacher is null or v_teacher2 is null or v_t is null then
    raise exception 'setup: need two teachers in the register';
  end if;

  -- ── From here on: a signed-in browser ──
  execute 'set local role authenticated';

  -- 2. A teacher and the plain admin read nothing and change nothing.
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', v_teacher_email,
    'app_metadata', jsonb_build_object('role', 'teacher'))::text, true);
  select count(*) into v_n from public.staff_people;
  if v_n <> 0 then raise exception 'case 2a: a teacher read % register rows', v_n; end if;
  begin
    perform public.staff_person_add('Probe Person', null, '[]'::jsonb);
    raise exception 'case 2b: a teacher added a person';
  exception when sqlstate '42501' then null; end;
  begin
    perform public.staff_person_update(v_t, 'Probe', 'Head', null, 'active');
    raise exception 'case 2c: a teacher edited a person';
  exception when sqlstate '42501' then null; end;
  begin
    update public.staff_people set designation = 'x';
    raise exception 'case 2d: a teacher wrote the table directly';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'admin@probe',
    'app_metadata', jsonb_build_object())::text, true);
  select count(*) into v_n from public.staff_people;
  if v_n <> 0 then raise exception 'case 2e: the plain admin read % register rows', v_n; end if;
  begin
    perform public.staff_person_add('Probe Person', null, '[]'::jsonb);
    raise exception 'case 2f: the plain admin added a person';
  exception when sqlstate '42501' then null; end;

  -- ── Superadmin ──
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', 'super@probe',
    'app_metadata', jsonb_build_object('role', 'superadmin'))::text, true);
  select count(*) into v_n from public.staff_people;
  if v_n = 0 then raise exception 'case 3: superadmin read no register rows'; end if;

  -- 4. Adding: a person with no sign-in and no EIS row (e.g. a director).
  v_boss := public.staff_person_add('  Probe Director ', null, '[]'::jsonb);
  v_a    := public.staff_person_add('Probe A', null, '[]'::jsonb);
  v_b    := public.staff_person_add('Probe B', null, '[]'::jsonb);
  select count(*) into v_n from public.staff_people where id = v_boss and name = 'Probe Director' and status = 'active';
  if v_n <> 1 then raise exception 'case 4a: the added person was not stored trimmed and active'; end if;
  begin
    perform public.staff_person_add(' ', null, '[]'::jsonb);
    raise exception 'case 4b: a blank name was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_person_add('Dup', v_teacher, '[]'::jsonb);
    raise exception 'case 4c: a teacher already in the register was added again';
  exception when sqlstate '23505' then null; end;
  begin
    perform public.staff_person_add('Ghost', 'no-such-teacher', '[]'::jsonb);
    raise exception 'case 4d: an unknown teacher record was accepted';
  exception when sqlstate '22023' then null; end;
  select branch, emp_code into v_branch, v_code from public.staff_members order by branch, emp_code limit 1;
  if v_branch is not null then
    begin
      perform public.staff_person_add('Taken', null, jsonb_build_array(jsonb_build_object('branch', v_branch, 'emp_code', v_code)));
      raise exception 'case 4e: an EIS row already linked to a person was linked again';
    exception when sqlstate '22023' then null; end;
  end if;
  begin
    perform public.staff_person_add('Both', v_teacher2, jsonb_build_array(jsonb_build_object('branch', 'LWS Pune', 'emp_code', 'NOPE')));
    raise exception 'case 4f: a teacher record and EIS rows together were accepted';
  exception when sqlstate '22023' then null; end;

  -- 5. Reporting lines.
  perform public.staff_person_update(v_a, 'Probe A', ' Coordinator ', v_boss, 'active');
  perform public.staff_person_update(v_b, 'Probe B', null, v_a, 'active');
  perform public.staff_person_update(v_t, (select name from public.staff_people where id = v_t), null, v_b, 'active');
  select count(*) into v_n from public.staff_people where id = v_a and reports_to = v_boss and designation = 'Coordinator';
  if v_n <> 1 then raise exception 'case 5a: the reporting line or designation was not saved'; end if;
  begin
    perform public.staff_person_update(v_a, 'Probe A', null, v_a, 'active');
    raise exception 'case 5b: a person was made to report to themselves';
  exception when sqlstate '22023' then null; end;
  begin
    -- boss → teacher → B → A → boss would be a loop.
    perform public.staff_person_update(v_boss, 'Probe Director', null, v_t, 'active');
    raise exception 'case 5c: a loop was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_person_update(v_a, 'Probe A', null, gen_random_uuid(), 'active');
    raise exception 'case 5d: a manager who does not exist was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_person_update(v_a, 'Probe A', repeat('x', 81), v_boss, 'active');
    raise exception 'case 5e: an 81-character designation was accepted';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.staff_person_update(gen_random_uuid(), 'Nobody', null, null, 'active');
    raise exception 'case 5f: an unknown person was updated';
  exception when sqlstate '22023' then null; end;

  -- 6. Leaving.
  begin
    perform public.staff_person_update(v_a, 'Probe A', null, v_boss, 'left');
    raise exception 'case 6a: someone with active reports was marked left';
  exception when sqlstate '22023' then null; end;
  perform public.staff_person_update(v_b, 'Probe B', null, null, 'active');      -- B no longer reports to A
  perform public.staff_person_update(v_a, 'Probe A', null, v_boss, 'left');     -- now A can leave
  begin
    perform public.staff_person_update(v_b, 'Probe B', null, v_a, 'active');
    raise exception 'case 6b: a reporting line to someone who left was accepted';
  exception when sqlstate '22023' then null; end;
  -- A left person keeps their history and can still be edited.
  perform public.staff_person_update(v_a, 'Probe A', 'Former coordinator', v_boss, 'left');
  begin
    perform public.staff_person_update(v_a, 'Probe A', null, v_boss, 'gone');
    raise exception 'case 6c: an unknown status was accepted';
  exception when sqlstate '22023' then null; end;

  raise exception 'STAFF_REGISTER_CHECKS_PASSED';
end
$$;
