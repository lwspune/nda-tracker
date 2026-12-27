-- Behaviour check for exam paper requests (migration 20261227100000).
--
-- Run it against the live project after the migration. It changes NOTHING: the whole
-- block runs in one transaction that always ends by raising, so every write is rolled
-- back. Read the outcome from the error:
--
--   EXAM_PAPER_REQUESTS_CHECKS_PASSED   every case behaved
--   anything else                       the first case that did not, and why
do $$
declare
  v_ok boolean;
  v_n  int;
begin
  -- 1. The bucket exists and is private.
  if not exists (select 1 from storage.buckets where id = 'exam-papers' and public = false) then
    raise exception 'case 1: bucket exam-papers missing or public';
  end if;

  -- 2. A waiting request inserts with its defaults.
  insert into public.exam_paper_requests (exam_id, bank_exam, files, uploaded_by)
  values ('exam_check_1', 'nda', '[{"path":"exam_check_1/01.pdf","name":"qp.pdf","type":"application/pdf","size":10}]', 'check');
  select count(*) into v_n from public.exam_paper_requests
   where exam_id = 'exam_check_1' and status = 'waiting' and mismatches = '[]'::jsonb;
  if v_n <> 1 then raise exception 'case 2: the waiting request did not insert with defaults'; end if;

  -- 3. An unknown status is refused.
  v_ok := false;
  begin
    update public.exam_paper_requests set status = 'done' where exam_id = 'exam_check_1';
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 3: accepted an unknown status'; end if;

  -- 4. No files, or an exam id that could escape its storage folder, is refused.
  v_ok := false;
  begin
    insert into public.exam_paper_requests (exam_id, bank_exam, files) values ('exam_check_2', 'nda', '[]');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 4: accepted a request with no files'; end if;
  v_ok := false;
  begin
    insert into public.exam_paper_requests (exam_id, bank_exam, files)
    values ('../x', 'nda', '[{"path":"x"}]');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'case 4: accepted an unsafe exam id'; end if;

  -- 5. RLS is on.
  if not (select relrowsecurity from pg_class where oid = 'public.exam_paper_requests'::regclass) then
    raise exception 'case 5: RLS is off';
  end if;

  raise exception 'EXAM_PAPER_REQUESTS_CHECKS_PASSED';
end $$;
