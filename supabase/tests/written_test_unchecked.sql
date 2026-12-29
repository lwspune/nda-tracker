-- Behaviour check for full marks saved unchecked (migration 20261229120000).
--
-- Run it against the live project after the migration. It changes NOTHING: the
-- whole block runs in one transaction that always ends by raising, so every
-- write is rolled back. Read the outcome from the error:
--
--   WRITTEN_TEST_UNCHECKED_CHECKS_PASSED   every case behaved
--   anything else                          the first case that did not, and why
do $$
declare
  v_ok boolean;
  v_j  jsonb;
  v_a text; v_b text;
  v_scheme jsonb := '{"questions":[{"label":"1","maxMarks":2},{"label":"2","maxMarks":3},{"label":"3","maxMarks":2},{"label":"4","maxMarks":2}],"choices":[]}';
  -- Q1 full and sure, Q2 below full, Q3 full but unsure, Q4 full and sure.
  v_graded jsonb := '[{"position":1,"label":"1","maxMarks":2,"outcome":"scored","awarded":2,"earned":"Right.","missing":"","cause":null,"topic":null,"checkThis":null},
                      {"position":2,"label":"2","maxMarks":3,"outcome":"scored","awarded":1,"earned":"Start.","missing":"Rest.","cause":"incomplete","topic":null,"checkThis":null},
                      {"position":3,"label":"3","maxMarks":2,"outcome":"scored","awarded":2,"earned":"Right.","missing":"","cause":null,"topic":null,"checkThis":"Faint ink"},
                      {"position":4,"label":"4","maxMarks":2,"outcome":"scored","awarded":2,"earned":"Right.","missing":"","cause":null,"topic":null,"checkThis":null}]';
begin
  select coalesce(jsonb_agg(lws_id order by lws_id), '[]') into v_j
    from (select lws_id from public.students where lws_id is not null order by lws_id limit 2) x;
  if jsonb_array_length(v_j) < 2 then raise exception 'case 0: needs two students to run'; end if;
  v_a := v_j ->> 0; v_b := v_j ->> 1;

  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by)
  values ('wt_unchecked_check', 'Unchecked check', '2026-12-20', 'Maths', 'Check batch', 9,
          '[{"path":"wt_unchecked_check/paper/01.pdf","name":"qp.pdf","type":"application/pdf","size":10}]', 'teacher', 't1@check');
  insert into public.written_test_sheets (test_id, lws_id, name, files) values
    ('wt_unchecked_check', v_a, 'Asha', '[{"path":"wt_unchecked_check/sheets/A/01.jpg"}]'),
    ('wt_unchecked_check', v_b, 'Bilal', '[{"path":"wt_unchecked_check/sheets/B/01.jpg"}]');
  perform set_config('request.jwt.claims', '{"email":"t1@check","app_metadata":{"role":"teacher"}}', true);
  perform public.written_test_send('wt_unchecked_check');
  update public.written_test_rounds set status = 'pulled', pulled_at = now() where test_id = 'wt_unchecked_check' and round = 1;
  perform public.written_test_save_report('wt_unchecked_check', 1, v_scheme, jsonb_build_array(
    jsonb_build_object('lwsId', v_a, 'status', 'graded', 'wentWell', '', 'nextSteps', '', 'markedPages', 1, 'grades', v_graded, 'marks', '[]'::jsonb),
    jsonb_build_object('lwsId', v_b, 'status', 'graded', 'wentWell', '', 'nextSteps', '', 'markedPages', 1, 'grades', v_graded, 'marks', '[]'::jsonb)));

  -- 1. 'unchecked' is refused on a question below full marks or one PYQ Vault was unsure about.
  v_ok := false;
  begin update public.written_test_grades set decision = 'unchecked', decided_at = now() where test_id = 'wt_unchecked_check' and lws_id = v_a and label = '2';
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 1: unchecked allowed below full marks'; end if;
  v_ok := false;
  begin update public.written_test_grades set decision = 'unchecked', decided_at = now() where test_id = 'wt_unchecked_check' and lws_id = v_a and label = '3';
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 1: unchecked allowed where PYQ Vault was unsure'; end if;

  -- 2. With only Q2 decided, the unsure full-marks Q3 still blocks publishing.
  perform public.written_test_decide('wt_unchecked_check', v_a, '2', 1, null, null);
  perform public.written_test_decide('wt_unchecked_check', v_b, '2', 1, null, null);
  v_ok := false;
  begin perform public.written_test_publish('wt_unchecked_check', '[]');
  exception when others then v_ok := sqlerrm like '%not reviewed%'; end;
  if not v_ok then raise exception 'case 2: published with an unsure full-marks question undecided'; end if;
  if exists (select 1 from public.written_test_grades where test_id = 'wt_unchecked_check' and decision = 'unchecked') then
    raise exception 'case 2: a refused publish left unchecked rows';
  end if;

  -- 3. Q3 decided, and Asha's Q4 opened and accepted. Publish goes through;
  --    the full marks nobody decided (both Q1, Bilal's Q4) become unchecked,
  --    with their marks unchanged; a decision the teacher made stays.
  perform public.written_test_decide('wt_unchecked_check', v_a, '3', 2, null, null);
  perform public.written_test_decide('wt_unchecked_check', v_b, '3', 2, null, null);
  perform public.written_test_decide('wt_unchecked_check', v_a, '4', 2, null, null);
  if public.written_test_publish('wt_unchecked_check', '[]') <> 'exam_wt_unchecked_check' then raise exception 'case 3: publish did not return the exam id'; end if;
  if (select string_agg(lws_id || ':' || label, ',' order by lws_id, label) from public.written_test_grades
       where test_id = 'wt_unchecked_check' and decision = 'unchecked') <> v_a || ':1,' || v_b || ':1,' || v_b || ':4' then
    raise exception 'case 3: wrong unchecked rows';
  end if;
  if exists (select 1 from public.written_test_grades where test_id = 'wt_unchecked_check' and decision = 'unchecked'
              and (awarded <> 2 or decided_at is null or decided_by is not null)) then
    raise exception 'case 3: an unchecked row changed its marks, has no time, or names a decider';
  end if;
  if (select decision from public.written_test_grades where test_id = 'wt_unchecked_check' and lws_id = v_a and label = '4') <> 'accepted' then
    raise exception 'case 3: publish overwrote a teacher''s accept';
  end if;

  raise exception 'WRITTEN_TEST_UNCHECKED_CHECKS_PASSED';
end $$;
