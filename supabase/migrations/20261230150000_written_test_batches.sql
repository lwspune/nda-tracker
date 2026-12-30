-- One written test for several batches that wrote the same paper (owner, 2026-12-30).
--
-- The batches are stored comma-joined in `batch`, as every exam stores them, so
-- the published exam counts for each batch with no other change. 120 characters
-- held about five batch names; 400 holds all of them. Only widens the check:
-- existing rows and the code live before this keep working. The number is
-- MAX_BATCH_CHARS in src/lib/writtenTests/upload.js.

ALTER TABLE public.written_tests DROP CONSTRAINT written_tests_batch_check;
ALTER TABLE public.written_tests ADD CONSTRAINT written_tests_batch_check
  CHECK (length(btrim(batch)) BETWEEN 1 AND 400);
