-- Behaviour check for a written test's Google Drive link (migration 20261230120000).
--
-- It changes NOTHING: the block always ends by raising, so every write is
-- rolled back. Read the outcome from the error:
--
--   WRITTEN_TEST_DRIVE_LINK_CHECKS_PASSED   every case behaved
--   anything else                           the first case that did not, and why
do $$
declare
  v_ok boolean;
  v_link text := 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp';
  v_paper jsonb := '[{"path":"wt_drive_check/paper/01.pdf","name":"qp.pdf","type":"application/pdf","size":10}]';
  v_row public.written_tests;
begin
  -- 1. anon cannot run it, signed-in staff can.
  if has_function_privilege('anon', 'public.written_test_set_drive_link(text, text)', 'execute') then raise exception 'case 1: anon may save a link'; end if;
  if not has_function_privilege('authenticated', 'public.written_test_set_drive_link(text, text)', 'execute') then raise exception 'case 1: staff cannot call it'; end if;

  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, paper_files, source, created_by, status)
  values ('wt_drive_check', 'Drive check', '2026-12-20', 'Maths', 'Check batch', 5, v_paper, 'teacher', 'own@check', 'uploading');

  -- 2. Another teacher, or nobody signed in, cannot.
  perform set_config('request.jwt.claims', '{"email":"other@check","app_metadata":{"role":"teacher"}}', true);
  v_ok := false;
  begin perform public.written_test_set_drive_link('wt_drive_check', v_link);
  exception when others then v_ok := sqlerrm like '%not your written test%'; end;
  if not v_ok then raise exception 'case 2: another teacher saved a link'; end if;
  perform set_config('request.jwt.claims', '{}', true);
  v_ok := false;
  begin perform public.written_test_set_drive_link('wt_drive_check', v_link);
  exception when others then v_ok := sqlerrm like '%not your written test%'; end;
  if not v_ok then raise exception 'case 2: saved with no sign-in'; end if;

  -- 3. The test's own teacher saves it: who and when recorded.
  perform set_config('request.jwt.claims', '{"email":"own@check","app_metadata":{"role":"teacher"}}', true);
  perform public.written_test_set_drive_link('wt_drive_check', v_link);
  select * into v_row from public.written_tests where id = 'wt_drive_check';
  if v_row.drive_link is distinct from v_link or v_row.drive_link_at is null or v_row.drive_link_by is distinct from 'own@check' then raise exception 'case 3: link, time or person not recorded'; end if;

  -- 4. Anything but a clean folder link is refused.
  v_ok := false;
  begin perform public.written_test_set_drive_link('wt_drive_check', 'https://drive.google.com.evil.in/drive/folders/1AbCdEfGhIjKlMnOp');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 4: a bad link was stored'; end if;

  -- 5. Picked up: it cannot be taken back, but can be sent again.
  update public.written_tests set drive_pulled_at = now() where id = 'wt_drive_check';
  v_ok := false;
  begin perform public.written_test_set_drive_link('wt_drive_check', null);
  exception when others then v_ok := sqlerrm like '%already has these photos%'; end;
  if not v_ok then raise exception 'case 5: a picked-up link was removed'; end if;
  perform public.written_test_set_drive_link('wt_drive_check', v_link);
  select * into v_row from public.written_tests where id = 'wt_drive_check';
  if v_row.drive_pulled_at is not null then raise exception 'case 5: sending again did not queue it'; end if;

  -- 6. Not picked up: taken back, leaving nothing behind.
  perform public.written_test_set_drive_link('wt_drive_check', null);
  select * into v_row from public.written_tests where id = 'wt_drive_check';
  if v_row.drive_link is not null or v_row.drive_link_at is not null or v_row.drive_link_by is not null then raise exception 'case 6: the link was not cleared'; end if;

  -- 7. A test already sent (its row frozen) can still take a late folder.
  update public.written_tests set status = 'open' where id = 'wt_drive_check';
  perform public.written_test_set_drive_link('wt_drive_check', v_link);

  -- 8. No question paper, no link.
  insert into public.written_tests (id, name, test_date, subject, batch, max_marks, source, created_by, status)
  values ('wt_drive_check_2', 'Drive check 2', '2026-12-20', 'Maths', 'Check batch', 5, 'teacher', 'own@check', 'uploading');
  v_ok := false;
  begin perform public.written_test_set_drive_link('wt_drive_check_2', v_link);
  exception when others then v_ok := sqlerrm like '%question paper first%'; end;
  if not v_ok then raise exception 'case 8: a link was saved with no paper'; end if;

  raise exception 'WRITTEN_TEST_DRIVE_LINK_CHECKS_PASSED';
end $$;
