-- SUPERSEDED 2026-12-28 by supabase/tests/written_test_rounds.sql: the rounds
-- migration changed the statuses, the send and the approve/publish functions
-- this check drives, so it no longer runs against the live schema. Kept as the
-- record of the 2026-12-27 behaviour.
-- Behaviour check for written tests (migration 20261227120000).
--
-- Run it against the live project after the migration. It changes NOTHING: the
-- whole block runs in one transaction that always ends by raising, so every
-- write is rolled back. Read the outcome from the error:
--
--   WRITTEN_TESTS_CHECKS_PASSED   every case behaved
--   anything else                 the first case that did not, and why
do $$
declare
  v_ok boolean;
  v_n  int;
  v_a  text; v_b text; v_c text;
  v_exam text;
  v_report jsonb;
begin
  select lws_id into v_a from public.students order by lws_id limit 1;
  select lws_id into v_b from public.students order by lws_id offset 1 limit 1;
  select lws_id into v_c from public.students order by lws_id offset 2 limit 1;
  if v_c is null then raise exception 'case 0: needs three students to run'; end if;

  -- 1. The bucket exists and is private; RLS is on everywhere.
  if not exists (select 1 from storage.buckets where id = 'written-tests' and public = false) then
    raise exception 'case 1: bucket written-tests missing or public';
  end if;
  select count(*) into v_n from pg_class where relrowsecurity and oid in
    ('public.written_tests'::regclass, 'public.written_test_sheets'::regclass, 'public.written_test_grades'::regclass, 'public.written_test_page_marks'::regclass);
  if v_n <> 4 then raise exception 'case 1: RLS is off on % of 4 tables', 4 - v_n; end if;

  -- 2. A test with its sheets: A and B handed in, C absent; then waiting and pulled.
  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by)
  values ('wt_check_1', 'Check test', '2026-12-20', 'Maths', 'Check batch', 5,
          '[{"path":"wt_check_1/paper/01.pdf","name":"qp.pdf","type":"application/pdf","size":10}]', 'teacher', 't1@check');
  insert into public.written_test_sheets (test_id, lws_id, name, files) values
    ('wt_check_1', v_a, 'Asha', '[{"path":"x"}]'), ('wt_check_1', v_b, 'Bilal', '[{"path":"y"}]');
  insert into public.written_test_sheets (test_id, lws_id, name, absent) values ('wt_check_1', v_c, 'Chetan', true);
  v_ok := false;
  begin
    insert into public.written_test_sheets (test_id, lws_id, name, absent, files) values ('wt_check_1', 'nobody', 'X', true, '[{"path":"z"}]');
  exception when check_violation or foreign_key_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 2: accepted an absent sheet with files'; end if;
  update public.written_tests set status = 'pulled' where id = 'wt_check_1';

  -- 3. The report saves in one go: A graded (Q3 not counted), B unreadable.
  v_report := jsonb_build_array(
    jsonb_build_object('lwsId', v_a, 'status', 'graded', 'wentWell', 'Neat.', 'nextSteps', 'Units.', 'markedPages', 1,
      'grades', '[{"position":1,"label":"1","maxMarks":2,"outcome":"scored","awarded":2,"earned":"Right.","missing":"","cause":null,"topic":null,"checkThis":null},
                  {"position":2,"label":"2","maxMarks":3,"outcome":"scored","awarded":1.5,"earned":"Formula.","missing":"Slip.","cause":"careless","topic":null,"checkThis":"Faint"},
                  {"position":3,"label":"3","maxMarks":3,"outcome":"not_counted","awarded":null,"earned":"","missing":"Q.2 first.","cause":null,"topic":null,"checkThis":null}]'::jsonb,
      'marks', '[{"page":1,"label":"2","kind":"score","x":80,"y":30,"w":null,"h":null,"text":null,"toX":null,"toY":null}]'::jsonb),
    jsonb_build_object('lwsId', v_b, 'status', 'unreadable', 'reason', 'Too dark.'));
  perform public.written_test_save_report('wt_check_1', '{"questions":[],"choices":[]}', v_report);
  select count(*) into v_n from public.written_test_grades where test_id = 'wt_check_1';
  if v_n <> 3 then raise exception 'case 3: expected 3 grade rows, got %', v_n; end if;
  if (select status from public.written_tests where id = 'wt_check_1') <> 'graded' then raise exception 'case 3: test not graded'; end if;

  -- 4. Saving again is refused once graded.
  v_ok := false;
  begin perform public.written_test_save_report('wt_check_1', '{}', v_report);
  exception when others then v_ok := sqlerrm like '%not pulled%'; end;
  if not v_ok then raise exception 'case 4: saved a report on a graded test'; end if;

  -- 5. Another teacher cannot review it.
  perform set_config('request.jwt.claims', '{"email":"t2@check","app_metadata":{"role":"teacher"}}', true);
  v_ok := false;
  begin perform public.written_test_decide('wt_check_1', v_a, '1', 2, null, null);
  exception when others then v_ok := sqlerrm like '%not your written test%'; end;
  if not v_ok then raise exception 'case 5: another teacher reviewed the test'; end if;

  -- 6. Its teacher accepts Q1; changing Q2 needs a comment; Q3 is not reviewed.
  perform set_config('request.jwt.claims', '{"email":"t1@check","app_metadata":{"role":"teacher"}}', true);
  perform public.written_test_decide('wt_check_1', v_a, '1', 2, null, null);
  v_ok := false;
  begin perform public.written_test_decide('wt_check_1', v_a, '2', 2.5, ' ', null);
  exception when others then v_ok := sqlerrm like '%say why%'; end;
  if not v_ok then raise exception 'case 6: changed marks without a comment'; end if;
  perform public.written_test_decide('wt_check_1', v_a, '2', 2.5, 'Method marks missed', 'Good method.');
  if (select decision || ' ' || awarded || ' ' || ai_awarded from public.written_test_grades where test_id = 'wt_check_1' and lws_id = v_a and label = '2') <> 'edited 2.5 1.5' then
    raise exception 'case 6: the change was not recorded with the original kept';
  end if;
  v_ok := false;
  begin perform public.written_test_decide('wt_check_1', v_a, '3', null, null, null);
  exception when others then v_ok := sqlerrm like '%not counted%'; end;
  if not v_ok then raise exception 'case 6: reviewed a not counted alternative'; end if;
  v_ok := false;
  begin perform public.written_test_decide('wt_check_1', v_a, '2', 3.5, 'x', null);
  exception when others then v_ok := sqlerrm like '%0 to%'; end;
  if not v_ok then raise exception 'case 6: accepted marks above the max'; end if;

  -- 7. Approval waits for the unreadable sheet's total; then it approves.
  v_ok := false;
  begin perform public.written_test_approve('wt_check_1');
  exception when others then v_ok := sqlerrm like '%needs its total%'; end;
  if not v_ok then raise exception 'case 7: approved with an unreadable sheet untotalled'; end if;
  v_ok := false;
  begin perform public.written_test_set_total('wt_check_1', v_a, 3, null);
  exception when others then v_ok := sqlerrm like '%could not read%'; end;
  if not v_ok then raise exception 'case 7: typed a total over a graded sheet'; end if;
  perform public.written_test_set_total('wt_check_1', v_b, 4, 'Marked by hand');
  v_exam := public.written_test_approve('wt_check_1');
  if v_exam <> 'exam_wt_check_1' or (select status from public.written_tests where id = 'wt_check_1') <> 'approved' then
    raise exception 'case 7: approval did not record the exam id';
  end if;

  -- 8. Nothing changes after approval: no review, no send-back.
  v_ok := false;
  begin perform public.written_test_send_back('wt_check_1', 'again');
  exception when others then v_ok := sqlerrm like '%only a graded test%'; end;
  if not v_ok then raise exception 'case 8: sent back an approved test'; end if;

  -- 9. A send-back needs a reason and reopens the test for PYQ Vault.
  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by, status, scheme, graded_at)
  values ('wt_check_2', 'Check 2', '2026-12-20', 'Maths', 'Check batch', 5, '[{"path":"p"}]', 'admin', 'a@check', 'graded', '{}', now());
  perform set_config('request.jwt.claims', '{"email":"admin@check","app_metadata":{}}', true);
  v_ok := false;
  begin perform public.written_test_send_back('wt_check_2', '');
  exception when others then v_ok := sqlerrm like '%say what%'; end;
  if not v_ok then raise exception 'case 9: sent back without a reason'; end if;
  perform public.written_test_send_back('wt_check_2', 'Q4 scheme wrong');
  if (select status from public.written_tests where id = 'wt_check_2') <> 'returned' then raise exception 'case 9: an admin could not send it back'; end if;

  raise exception 'WRITTEN_TESTS_CHECKS_PASSED';
end $$;
