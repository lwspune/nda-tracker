-- Behaviour check for migration 20261228120000 (written-test uploads).
--
-- Uploads a paper file AS A TEACHER, the way the app does, to a draft test
-- that teacher made, and checks another teacher is refused. Changes NOTHING:
-- everything runs in one transaction that is rolled back. Run with
-- psql -v ON_ERROR_STOP=1. Last line WRITTEN_TESTS_STORAGE_CHECK_PASSED =
-- every case behaved; an error = the case that did not.
begin;

insert into public.written_tests (id, name, test_date, subject, batch, max_marks, status, source, created_by)
values ('wt_storage_check', 'Storage check', current_date, 'Maths', 'Check batch', 10, 'uploading', 'teacher', 'check-teacher@example.invalid');

set local role authenticated;

-- 1. The teacher who made the draft can upload its paper.
select set_config('request.jwt.claims', '{"email":"check-teacher@example.invalid","app_metadata":{"role":"teacher"}}', true);
insert into storage.objects (bucket_id, name) values ('written-tests', 'wt_storage_check/paper/01.pdf');

-- 2. Another teacher cannot.
select set_config('request.jwt.claims', '{"email":"other-teacher@example.invalid","app_metadata":{"role":"teacher"}}', true);
do $$
begin
  insert into storage.objects (bucket_id, name) values ('written-tests', 'wt_storage_check/sheets/L1/01.jpg');
  raise exception 'case 2: another teacher could upload to this test';
exception when insufficient_privilege then null;
end $$;

select 'WRITTEN_TESTS_STORAGE_CHECK_PASSED';
rollback;
