-- Behaviour check for public.add_student (migration 20261123064333_add_student.sql).
--
-- Run it against the live project (Supabase SQL editor, or the MCP execute_sql
-- tool). It changes NOTHING: the whole block runs in one transaction that always
-- ends by raising, so every insert is rolled back. Read the outcome from the error:
--
--   ADD_STUDENT_CHECKS_PASSED   every case behaved
--   anything else               the first case that did not, and why
--
-- The JWT is simulated with set_config('request.jwt.claims', <json>, true), which is
-- what auth.jwt() reads.
do $$
declare
  v_max   int;
  v_id1   text;
  v_id2   text;
  v_eis   text;
  v_row   public.students%rowtype;
  v_n     int;
  v_state text;
  v_b1    text;
  v_b2    text;
begin
  select coalesce(max((regexp_match(lws_id, '^LWS-(\d+)$'))[1]::int), 0) into v_max from public.students;
  select eis_reg_no into v_eis from public.students where eis_reg_no <> '' limit 1;
  -- Two real LWS Pune batches from Settings (the function refuses any other name).
  select b into v_b1 from public.faculty_state f, jsonb_array_elements_text(f.data -> 'syllabusBatches') b
   where f.id = 1 and f.data -> 'syllabusBatchBranches' ->> b = 'LWS Pune' order by b limit 1;
  select b into v_b2 from public.faculty_state f, jsonb_array_elements_text(f.data -> 'syllabusBatches') b
   where f.id = 1 and f.data -> 'syllabusBatchBranches' ->> b = 'LWS Pune' order by b offset 1 limit 1;

  -- An admin session: no role claim.
  perform set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{}}', true);

  -- 1. Mints max + 1 and stores every field.
  v_id1 := public.add_student(jsonb_build_object(
    'canonical_name', 'Zz Add Student Probe',
    'mobile', '9000000001',
    'parent_mobiles', jsonb_build_array('9000000002'),
    'branch', 'LWS Pune',
    'batches', jsonb_build_array(v_b1, v_b2, v_b1),
    'registration_date', '2026-11-23',
    'eis_reg_no', '',
    'dob', '2009-01-02',
    'gender', 'Male',
    'residential', false,
    'account_status', 'Active',
    'coming_status', 'Coming',
    'name_variants', jsonb_build_array('Zz Add Student Probe'),
    'match_signatures', jsonb_build_array('zz add student probe', '9000000001')
  ));
  if v_id1 is distinct from 'LWS-' || lpad((v_max + 1)::text, 3, '0') then
    raise exception 'case 1: expected LWS-%, got %', v_max + 1, v_id1;
  end if;
  select * into v_row from public.students where lws_id = v_id1;
  if v_row.canonical_name <> 'Zz Add Student Probe' or v_row.mobile <> '9000000001'
     or v_row.parent_mobiles <> array['9000000002'] or v_row.branch <> 'LWS Pune'
     or v_row.registration_date <> '2026-11-23' or v_row.dob <> '2009-01-02'
     or v_row.gender <> 'Male' or v_row.residential is not false
     or v_row.account_status <> 'Active' or v_row.coming_status <> 'Coming'
     or v_row.name_variants <> array['Zz Add Student Probe'] then
    raise exception 'case 1: stored row is wrong: %', row_to_json(v_row);
  end if;
  select count(*) into v_n from public.student_batches where lws_id = v_id1;
  if v_n <> 2 then raise exception 'case 1: expected 2 batch rows (deduplicated), got %', v_n; end if;

  -- 2. The next call mints the next number.
  v_id2 := public.add_student(jsonb_build_object(
    'canonical_name', 'Zz Add Student Probe Two', 'mobile', '9000000003',
    'branch', 'LWS Pune', 'registration_date', '2026-11-23', 'eis_reg_no', 'ZZPROBE-EIS'));
  if v_id2 is distinct from 'LWS-' || lpad((v_max + 2)::text, 3, '0') then
    raise exception 'case 2: expected LWS-%, got %', v_max + 2, v_id2;
  end if;

  -- 3. An EIS number already on record is refused (23505), naming the holder.
  begin
    perform public.add_student(jsonb_build_object(
      'canonical_name', 'Zz Dup', 'mobile', '9000000004', 'branch', 'LWS Pune',
      'registration_date', '2026-11-23', 'eis_reg_no', v_eis));
    raise exception 'case 3: duplicate EIS was accepted';
  exception when unique_violation then null;
  end;

  -- 4. Required fields and formats (22023).
  foreach v_state in array array[
    'name', 'mobile', 'parent mobile', 'branch', 'unknown branch', 'date', 'dob',
    'unknown batch', 'other branch batch'
  ] loop
    begin
      perform public.add_student(jsonb_build_object(
        'canonical_name', case when v_state = 'name' then '  ' else 'Zz Bad' end,
        'mobile', case when v_state = 'mobile' then '12345' else '9000000005' end,
        'parent_mobiles', case when v_state = 'parent mobile' then jsonb_build_array('123') else '[]'::jsonb end,
        'branch', case v_state when 'branch' then '' when 'unknown branch' then 'Nowhere'
                               when 'other branch batch' then 'APJ' else 'LWS Pune' end,
        'batches', case when v_state = 'unknown batch' then jsonb_build_array('ZZ_NO_SUCH_BATCH')
                        when v_state = 'other branch batch' then jsonb_build_array(v_b1)
                        else '[]'::jsonb end,
        'dob', case when v_state = 'dob' then '2009-02-30' else '' end,
        'registration_date', case when v_state = 'date' then '23-11-2026' else '2026-11-23' end));
      raise exception 'case 4 (%): bad input was accepted', v_state;
    exception when invalid_parameter_value then null;
    end;
  end loop;

  -- 5. A teacher account is refused (42501).
  perform set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"teacher"}}', true);
  begin
    perform public.add_student(jsonb_build_object(
      'canonical_name', 'Zz Teacher', 'mobile', '9000000006', 'branch', 'LWS Pune',
      'registration_date', '2026-11-23'));
    raise exception 'case 5: a teacher added a student';
  exception when insufficient_privilege then null;
  end;

  -- 6. The partial unique index: a blank EIS may repeat, a real one may not.
  perform set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{}}', true);
  perform public.add_student(jsonb_build_object(
    'canonical_name', 'Zz Blank Eis Again', 'mobile', '9000000007', 'branch', 'LWS Pune',
    'registration_date', '2026-11-23', 'eis_reg_no', ''));
  begin
    insert into public.students (lws_id, canonical_name, eis_reg_no) values ('ZZ-PROBE', 'Zz Raw', 'ZZPROBE-EIS');
    raise exception 'case 6: the unique index let a repeated EIS in';
  exception when unique_violation then null;
  end;

  raise exception 'ADD_STUDENT_CHECKS_PASSED';
end $$;
