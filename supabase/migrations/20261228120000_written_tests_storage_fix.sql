-- Written tests: staff could not upload the paper or any sheet (2026-12-28).
--
-- The storage policies in 20261227120000_written_tests.sql read the folder
-- with `storage.foldername(name)` inside `EXISTS (SELECT 1 FROM
-- public.written_tests t ...)`. written_tests has its own `name` column (the
-- test's name), and inside that subquery the bare `name` binds to it, not to
-- the file's path: Postgres stored it as `storage.foldername(t.name)`. So the
-- test id was compared with the test's NAME, never matched, and every upload
-- by a teacher or admin failed with "new row violates row-level security
-- policy". Fixed by naming the column `objects.name`, as the homework and
-- exam-paper policies already do. Behaviour check:
-- supabase/tests/written_tests_storage.sql.

DROP POLICY IF EXISTS written_tests_files_insert ON storage.objects;
DROP POLICY IF EXISTS written_tests_files_update ON storage.objects;
DROP POLICY IF EXISTS written_tests_files_delete ON storage.objects;

CREATE POLICY written_tests_files_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'written-tests' AND (storage.foldername(objects.name))[2] IN ('paper', 'sheets')
    AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = (storage.foldername(objects.name))[1] AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)));
CREATE POLICY written_tests_files_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'written-tests' AND (storage.foldername(objects.name))[2] IN ('paper', 'sheets')
    AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = (storage.foldername(objects.name))[1] AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)));
CREATE POLICY written_tests_files_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'written-tests' AND (storage.foldername(objects.name))[2] IN ('paper', 'sheets')
    AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = (storage.foldername(objects.name))[1] AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)));
