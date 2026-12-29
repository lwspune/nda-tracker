-- Behaviour check for assigning a written test (migration 20261229100000).
--
-- Run it against the live project after the migration. It changes NOTHING: the
-- whole block runs in one transaction that always ends by raising, so every
-- write is rolled back. Read the outcome from the error:
--
--   WRITTEN_TEST_ASSIGN_CHECKS_PASSED   every case behaved
--   anything else                       the first case that did not, and why
do $$
declare
  v_ok boolean;
  v_t1 text;
  v_paper jsonb := '[{"path":"wt_assign_check/paper/01.pdf","name":"qp.pdf","type":"application/pdf","size":10}]';
  v_row public.written_tests;
begin
  select lower(btrim(x ->> 'email')) into v_t1
    from public.faculty_state f, jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]')) x
   where f.id = 1 and coalesce(btrim(x ->> 'email'), '') <> '' limit 1;
  if v_t1 is null then raise exception 'case 0: needs a teacher with an email on the timetable to run'; end if;

  -- 1. The function exists, anon cannot run it, signed-in staff can.
  if has_function_privilege('anon', 'public.written_test_assign(text, text)', 'execute') then raise exception 'case 1: anon may assign'; end if;
  if not has_function_privilege('authenticated', 'public.written_test_assign(text, text)', 'execute') then raise exception 'case 1: staff cannot call it'; end if;

  -- An open test the office uploaded.
  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by, status)
  values ('wt_assign_check', 'Assign check', '2026-12-20', 'Maths', 'Check batch', 5, v_paper, 'admin', 'office@check', 'open');

  -- 2. A teacher cannot assign, even to themselves.
  perform set_config('request.jwt.claims', json_build_object('email', v_t1, 'app_metadata', json_build_object('role', 'teacher'))::text, true);
  v_ok := false;
  begin perform public.written_test_assign('wt_assign_check', v_t1);
  exception when others then v_ok := sqlerrm like '%only an admin%'; end;
  if not v_ok then raise exception 'case 2: a teacher assigned a test'; end if;

  -- 3. Nobody signed in cannot assign.
  perform set_config('request.jwt.claims', '{}', true);
  v_ok := false;
  begin perform public.written_test_assign('wt_assign_check', v_t1);
  exception when others then v_ok := sqlerrm like '%only an admin%'; end;
  if not v_ok then raise exception 'case 3: assigned with no sign-in'; end if;

  -- 4. An admin: a blank pick and an email no teacher has are refused.
  perform set_config('request.jwt.claims', '{"email":"admin@check","app_metadata":{}}', true);
  v_ok := false;
  begin perform public.written_test_assign('wt_assign_check', '  ');
  exception when others then v_ok := sqlerrm like '%pick a teacher%'; end;
  if not v_ok then raise exception 'case 4: a blank teacher was accepted'; end if;
  v_ok := false;
  begin perform public.written_test_assign('wt_assign_check', 'nobody@check');
  exception when others then v_ok := sqlerrm like '%no teacher has the email%'; end;
  if not v_ok then raise exception 'case 4: an unknown email was accepted'; end if;
  v_ok := false;
  begin perform public.written_test_assign('wt_no_such_test', v_t1);
  exception when others then v_ok := sqlerrm like '%no such written test%'; end;
  if not v_ok then raise exception 'case 4: a missing test did not say so'; end if;

  -- 5. The admin assigns it (email typed in capitals with spaces): stored
  --    lowercased, who and when recorded, and the teacher may now edit it.
  perform public.written_test_assign('wt_assign_check', '  ' || upper(v_t1) || ' ');
  select * into v_row from public.written_tests where id = 'wt_assign_check';
  if v_row.created_by <> v_t1 then raise exception 'case 5: created_by is %', v_row.created_by; end if;
  if v_row.assigned_by <> 'admin@check' or v_row.assigned_at is null then raise exception 'case 5: who and when not recorded'; end if;
  if v_row.status <> 'open' or v_row.source <> 'admin' then raise exception 'case 5: the status or source changed'; end if;
  perform set_config('request.jwt.claims', json_build_object('email', v_t1, 'app_metadata', json_build_object('role', 'teacher'))::text, true);
  if not public.written_test_can_edit(v_row.created_by) then raise exception 'case 5: the new teacher cannot edit it'; end if;

  -- 6. A published test cannot change teacher.
  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by, status,
                                    scheme, graded_at, approved_at, published_at, exam_id)
  values ('wt_assign_check_2', 'Assign check 2', '2026-12-20', 'Maths', 'Check batch', 5,
          '[{"path":"wt_assign_check_2/paper/01.pdf","name":"qp.pdf","type":"application/pdf","size":10}]', 'admin', 'office@check', 'approved',
          '{"questions":[],"choices":[]}', now(), now(), now(), 'exam_wt_assign_check_2');
  perform set_config('request.jwt.claims', '{"email":"admin@check","app_metadata":{}}', true);
  v_ok := false;
  begin perform public.written_test_assign('wt_assign_check_2', v_t1);
  exception when others then v_ok := sqlerrm like '%published%'; end;
  if not v_ok then raise exception 'case 6: a published test changed teacher'; end if;

  -- 7. who-without-when is refused by the table itself.
  v_ok := false;
  begin update public.written_tests set assigned_at = null where id = 'wt_assign_check';
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 7: assigned_by kept without assigned_at'; end if;

  raise exception 'WRITTEN_TEST_ASSIGN_CHECKS_PASSED';
end $$;
