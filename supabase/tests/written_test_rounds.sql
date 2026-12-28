-- Behaviour check for written tests graded in parts (migration 20261228140000).
--
-- Run it against the live project after the migration. It changes NOTHING: the
-- whole block runs in one transaction that always ends by raising, so every
-- write is rolled back. Read the outcome from the error:
--
--   WRITTEN_TEST_ROUNDS_CHECKS_PASSED   every case behaved
--   anything else                       the first case that did not, and why
do $$
declare
  v_ok boolean;
  v_n  int;
  v_j  jsonb;
  v_a text; v_b text; v_c text; v_d text; v_e text;
  v_first timestamptz;
  v_scheme jsonb := '{"questions":[{"label":"1","maxMarks":2,"answer":"x = 2"},{"label":"2","maxMarks":3,"answer":"y"}],"choices":[]}';
  v_graded jsonb;
begin
  select coalesce(jsonb_agg(lws_id order by lws_id), '[]') into v_j
    from (select lws_id from public.students where lws_id is not null order by lws_id limit 5) x;
  if jsonb_array_length(v_j) < 5 then raise exception 'case 0: needs five students to run'; end if;
  v_a := v_j ->> 0; v_b := v_j ->> 1; v_c := v_j ->> 2; v_d := v_j ->> 3; v_e := v_j ->> 4;
  -- A graded sheet for one student, Q1 and Q2 scored.
  v_graded := '[{"position":1,"label":"1","maxMarks":2,"outcome":"scored","awarded":2,"earned":"Right.","missing":"","cause":null,"topic":null,"checkThis":null},
                {"position":2,"label":"2","maxMarks":3,"outcome":"scored","awarded":1,"earned":"Start.","missing":"Rest.","cause":"incomplete","topic":null,"checkThis":null}]';

  -- 1. The rounds table exists with RLS on; statuses moved to it.
  if not exists (select 1 from pg_class where oid = 'public.written_test_rounds'::regclass and relrowsecurity) then
    raise exception 'case 1: written_test_rounds missing or RLS off';
  end if;

  -- 2. A draft: A and B uploaded, C a row with no pages. Its teacher sends:
  --    round 1 holds A and B, the test is open. Sending again with nothing new
  --    is refused; another teacher cannot send.
  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by)
  values ('wt_round_check', 'Round check', '2026-12-20', 'Maths', 'Check batch', 5,
          '[{"path":"wt_round_check/paper/01.pdf","name":"qp.pdf","type":"application/pdf","size":10}]', 'teacher', 't1@check');
  insert into public.written_test_sheets (test_id, lws_id, name, files) values
    ('wt_round_check', v_a, 'Asha', '[{"path":"wt_round_check/sheets/A/01.jpg"}]'),
    ('wt_round_check', v_b, 'Bilal', '[{"path":"wt_round_check/sheets/B/01.jpg"}]'),
    ('wt_round_check', v_c, 'Chetan', '[]');
  perform set_config('request.jwt.claims', '{"email":"t2@check","app_metadata":{"role":"teacher"}}', true);
  v_ok := false;
  begin perform public.written_test_send('wt_round_check');
  exception when others then v_ok := sqlerrm like '%not your written test%'; end;
  if not v_ok then raise exception 'case 2: another teacher sent the test'; end if;
  perform set_config('request.jwt.claims', '{"email":"t1@check","app_metadata":{"role":"teacher"}}', true);
  v_j := public.written_test_send('wt_round_check');
  if v_j <> '{"round":1,"sheets":2}'::jsonb then raise exception 'case 2: first send gave %', v_j; end if;
  if (select status from public.written_tests where id = 'wt_round_check') <> 'open' then raise exception 'case 2: test not open after sending'; end if;
  v_ok := false;
  begin perform public.written_test_send('wt_round_check');
  exception when others then v_ok := sqlerrm like '%no new sheet%'; end;
  if not v_ok then raise exception 'case 2: sent with nothing new'; end if;

  -- 3. A sent sheet's pages are locked, an unsent student's are not; the
  --    paper is locked once anything is sent.
  if public.written_test_file_writable('wt_round_check/sheets/' || v_a || '/02.jpg') then raise exception 'case 3: a sent sheet is still writable'; end if;
  if not public.written_test_file_writable('wt_round_check/sheets/' || v_c || '/01.jpg') then raise exception 'case 3: an unsent student cannot upload'; end if;
  if public.written_test_file_writable('wt_round_check/paper/02.pdf') then raise exception 'case 3: the paper is writable after sending'; end if;

  -- 4. C's pages come while round 1 is still waiting: C joins round 1.
  update public.written_test_sheets set files = '[{"path":"wt_round_check/sheets/C/01.jpg"}]' where test_id = 'wt_round_check' and lws_id = v_c;
  v_j := public.written_test_send('wt_round_check');
  if v_j <> '{"round":1,"sheets":1}'::jsonb then raise exception 'case 4: a send before the pull did not join round 1: %', v_j; end if;

  -- 5. PYQ Vault pulls and reports round 1: A and B graded, C unreadable.
  update public.written_test_rounds set status = 'pulled', pulled_at = now() where test_id = 'wt_round_check' and round = 1;
  perform public.written_test_save_report('wt_round_check', 1, v_scheme, jsonb_build_array(
    jsonb_build_object('lwsId', v_a, 'status', 'graded', 'wentWell', 'Neat.', 'nextSteps', '', 'markedPages', 1, 'grades', v_graded, 'marks', '[]'::jsonb),
    jsonb_build_object('lwsId', v_b, 'status', 'graded', 'wentWell', '', 'nextSteps', '', 'markedPages', 1, 'grades', v_graded, 'marks', '[]'::jsonb),
    jsonb_build_object('lwsId', v_c, 'status', 'unreadable', 'reason', 'Too dark.')));
  if (select count(*) from public.written_test_grades where test_id = 'wt_round_check') <> 4 then raise exception 'case 5: expected 4 grade rows'; end if;
  if (select status from public.written_test_rounds where test_id = 'wt_round_check' and round = 1) <> 'graded' then raise exception 'case 5: round 1 not graded'; end if;
  if (select scheme from public.written_tests where id = 'wt_round_check') <> v_scheme then raise exception 'case 5: the first round did not set the scheme'; end if;

  -- 6. The teacher reviews A while D, a late sheet, goes as round 2.
  perform public.written_test_decide('wt_round_check', v_a, '1', 2, null, null);
  perform public.written_test_decide('wt_round_check', v_a, '2', 1.5, 'Half a mark for the setup', null);
  insert into public.written_test_sheets (test_id, lws_id, name, files) values ('wt_round_check', v_d, 'Divya', '[{"path":"wt_round_check/sheets/D/01.jpg"}]');
  v_j := public.written_test_send('wt_round_check');
  if v_j <> '{"round":2,"sheets":1}'::jsonb then raise exception 'case 6: the late sheet did not start round 2: %', v_j; end if;
  v_ok := false;
  begin perform public.written_test_decide('wt_round_check', v_d, '1', 2, null, null);
  exception when others then v_ok := sqlerrm like '%not waiting for review%'; end;
  if not v_ok then raise exception 'case 6: reviewed a sheet PYQ Vault still has'; end if;

  -- 7. Round 2's report must use round 1's scheme: a different question list
  --    is refused; the same questions with other answer text is fine. Round 1's
  --    sheets, and A's review, are untouched.
  update public.written_test_rounds set status = 'pulled', pulled_at = now() where test_id = 'wt_round_check' and round = 2;
  v_ok := false;
  begin
    perform public.written_test_save_report('wt_round_check', 2, '{"questions":[{"label":"1","maxMarks":5}],"choices":[]}', jsonb_build_array(
      jsonb_build_object('lwsId', v_d, 'status', 'unreadable', 'reason', 'x')));
  exception when others then v_ok := sqlerrm like '%different scheme%'; end;
  if not v_ok then raise exception 'case 7: accepted a different scheme in a later round'; end if;
  perform public.written_test_save_report('wt_round_check', 2,
    '{"questions":[{"label":"1","maxMarks":2,"answer":"x equals 2"},{"label":"2","maxMarks":3,"answer":"y"}],"choices":[]}',
    jsonb_build_array(jsonb_build_object('lwsId', v_d, 'status', 'graded', 'wentWell', '', 'nextSteps', '', 'markedPages', 1, 'grades', v_graded, 'marks', '[]'::jsonb)));
  if (select decision || ' ' || awarded from public.written_test_grades where test_id = 'wt_round_check' and lws_id = v_a and label = '2') <> 'edited 1.5' then
    raise exception 'case 7: round 2 touched round 1''s review';
  end if;
  if (select count(*) from public.written_test_grades where test_id = 'wt_round_check') <> 6 then raise exception 'case 7: expected 6 grade rows'; end if;

  -- 8. Publish waits for every review and the unreadable sheet's total.
  v_ok := false;
  begin perform public.written_test_publish('wt_round_check', '[]');
  exception when others then v_ok := sqlerrm like '%not reviewed%'; end;
  if not v_ok then raise exception 'case 8: published with questions not reviewed'; end if;
  perform public.written_test_decide('wt_round_check', v_b, '1', 2, null, null);
  perform public.written_test_decide('wt_round_check', v_b, '2', 1, null, null);
  perform public.written_test_decide('wt_round_check', v_d, '1', 2, null, null);
  perform public.written_test_decide('wt_round_check', v_d, '2', 1, null, null);
  v_ok := false;
  begin perform public.written_test_publish('wt_round_check', '[]');
  exception when others then v_ok := sqlerrm like '%needs its total%'; end;
  if not v_ok then raise exception 'case 8: published with the unreadable sheet untotalled'; end if;
  perform public.written_test_set_total('wt_round_check', v_c, 3, null);

  -- 9. An uploaded sheet not sent blocks publishing; E with no sheet is
  --    recorded absent. Then it publishes: four sheets published, exam id set.
  insert into public.written_test_sheets (test_id, lws_id, name, files) values ('wt_round_check', v_e, 'Esha', '[{"path":"wt_round_check/sheets/E/01.jpg"}]');
  v_ok := false;
  begin perform public.written_test_publish('wt_round_check', '[]');
  exception when others then v_ok := sqlerrm like '%not sent%'; end;
  if not v_ok then raise exception 'case 9: published with an uploaded sheet not sent'; end if;
  delete from public.written_test_sheets where test_id = 'wt_round_check' and lws_id = v_e;
  if public.written_test_publish('wt_round_check', jsonb_build_array(jsonb_build_object('lwsId', v_e, 'name', 'Esha'))) <> 'exam_wt_round_check' then
    raise exception 'case 9: publish did not return the exam id';
  end if;
  select approved_at into v_first from public.written_tests where id = 'wt_round_check' and status = 'approved';
  if v_first is null then raise exception 'case 9: test not approved'; end if;
  if (select count(*) from public.written_test_sheets where test_id = 'wt_round_check' and published_at is not null) <> 4 then raise exception 'case 9: expected 4 published sheets'; end if;
  if not (select absent from public.written_test_sheets where test_id = 'wt_round_check' and lws_id = v_e) then raise exception 'case 9: E not recorded absent'; end if;

  -- 10. After publishing: no review of a published sheet, no send-back.
  v_ok := false;
  begin perform public.written_test_decide('wt_round_check', v_a, '1', 1, 'x', null);
  exception when others then v_ok := sqlerrm like '%not waiting for review%'; end;
  if not v_ok then raise exception 'case 10: changed a published sheet'; end if;
  v_ok := false;
  begin perform public.written_test_send_back('wt_round_check', 'again');
  exception when others then v_ok := sqlerrm like '%not yet published%'; end;
  if not v_ok then raise exception 'case 10: sent back a published test'; end if;

  -- 11. E hands in late: the absent row goes, the sheet is sent (round 3),
  --     graded, reviewed and published again. The first publish date stays.
  delete from public.written_test_sheets where test_id = 'wt_round_check' and lws_id = v_e;
  insert into public.written_test_sheets (test_id, lws_id, name, files) values ('wt_round_check', v_e, 'Esha', '[{"path":"wt_round_check/sheets/E/01.jpg"}]');
  v_j := public.written_test_send('wt_round_check');
  if v_j <> '{"round":3,"sheets":1}'::jsonb then raise exception 'case 11: the late sheet did not start round 3: %', v_j; end if;
  if (select status from public.written_tests where id = 'wt_round_check') <> 'approved' then raise exception 'case 11: a late send changed the status'; end if;
  update public.written_test_rounds set status = 'pulled', pulled_at = now() where test_id = 'wt_round_check' and round = 3;
  perform public.written_test_save_report('wt_round_check', 3, v_scheme, jsonb_build_array(
    jsonb_build_object('lwsId', v_e, 'status', 'graded', 'wentWell', '', 'nextSteps', '', 'markedPages', 1, 'grades', v_graded, 'marks', '[]'::jsonb)));
  perform public.written_test_decide('wt_round_check', v_e, '1', 2, null, null);
  perform public.written_test_decide('wt_round_check', v_e, '2', 1, null, null);
  perform public.written_test_publish('wt_round_check', '[]');
  if (select published_at from public.written_test_sheets where test_id = 'wt_round_check' and lws_id = v_e) is null then raise exception 'case 11: the late sheet was not published'; end if;
  if (select approved_at from public.written_tests where id = 'wt_round_check') <> v_first then raise exception 'case 11: publishing again moved the first publish date'; end if;

  -- 12. Send back (before publishing): a new round with every sent sheet,
  --     reviews and the scheme cleared; refused while PYQ Vault has a round.
  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by)
  values ('wt_round_check_2', 'Round check 2', '2026-12-20', 'Maths', 'Check batch', 5, '[{"path":"p"}]', 'teacher', 't1@check');
  insert into public.written_test_sheets (test_id, lws_id, name, files) values ('wt_round_check_2', v_a, 'Asha', '[{"path":"a"}]');
  perform public.written_test_send('wt_round_check_2');
  v_ok := false;
  begin perform public.written_test_send_back('wt_round_check_2', 'again');
  exception when others then v_ok := sqlerrm like '%returns the sheets%'; end;
  if not v_ok then raise exception 'case 12: sent back while PYQ Vault had a round'; end if;
  update public.written_test_rounds set status = 'pulled', pulled_at = now() where test_id = 'wt_round_check_2' and round = 1;
  perform public.written_test_save_report('wt_round_check_2', 1, v_scheme, jsonb_build_array(
    jsonb_build_object('lwsId', v_a, 'status', 'graded', 'wentWell', '', 'nextSteps', '', 'markedPages', 1, 'grades', v_graded, 'marks', '[]'::jsonb)));
  perform public.written_test_decide('wt_round_check_2', v_a, '1', 2, null, null);
  if public.written_test_send_back('wt_round_check_2', 'Q2 scheme wrong') <> 2 then raise exception 'case 12: send-back did not start round 2'; end if;
  if (select count(*) from public.written_test_grades where test_id = 'wt_round_check_2') <> 0
     or (select scheme from public.written_tests where id = 'wt_round_check_2') is not null
     or (select round from public.written_test_sheets where test_id = 'wt_round_check_2' and lws_id = v_a) <> 2 then
    raise exception 'case 12: send-back did not clear the grades and scheme and move the sheet';
  end if;
  -- A send-back round may bring a new scheme.
  update public.written_test_rounds set status = 'pulled', pulled_at = now() where test_id = 'wt_round_check_2' and round = 2;
  perform public.written_test_save_report('wt_round_check_2', 2, '{"questions":[{"label":"1","maxMarks":5}],"choices":[]}', jsonb_build_array(
    jsonb_build_object('lwsId', v_a, 'status', 'unreadable', 'reason', 'x')));

  raise exception 'WRITTEN_TEST_ROUNDS_CHECKS_PASSED';
end $$;
