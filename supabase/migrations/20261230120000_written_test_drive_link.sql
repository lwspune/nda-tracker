-- A written test's answer sheets as one Google Drive folder (owner, 2026-12-30).
--
-- Uploading each student's sheet one by one is slow for a whole class. A
-- teacher may instead paste the link of a Drive folder holding every photo,
-- taken in order. PYQ Vault reads the link (wt-drive-queue in
-- api/_writtenTests.js), says it has it (wt-drive-pulled) and sorts the photos
-- by student. This migration only carries the link: how the sorted sheets come
-- back is decided after the first trial. CROSS_APP_SYNC.md section 4.
--
--   drive_link       one clean folder address (src/lib/writtenTests/driveLink.js)
--   drive_link_at/by when it was last sent, and by whom
--   drive_pulled_at  PYQ Vault has picked it up; a link sent again clears it
--
-- Goes through a function because the row itself is frozen once a sheet has
-- been sent, and a late folder must still be possible. Only additions, so the
-- code live before this keeps working. Behaviour check:
-- supabase/tests/written_test_drive_link.sql.

ALTER TABLE public.written_tests ADD COLUMN drive_link text;
ALTER TABLE public.written_tests ADD COLUMN drive_link_at timestamptz;
ALTER TABLE public.written_tests ADD COLUMN drive_link_by text;
ALTER TABLE public.written_tests ADD COLUMN drive_pulled_at timestamptz;
ALTER TABLE public.written_tests ADD CONSTRAINT written_tests_drive_link
  CHECK (drive_link IS NULL OR drive_link ~ '^https://drive\.google\.com/drive/folders/[A-Za-z0-9_-]{10,100}(\?resourcekey=[A-Za-z0-9_-]{1,100})?$');
ALTER TABLE public.written_tests ADD CONSTRAINT written_tests_drive_sent
  CHECK ((drive_link IS NULL) = (drive_link_at IS NULL) AND (drive_link IS NOT NULL OR (drive_link_by IS NULL AND drive_pulled_at IS NULL)));

-- p_link null takes the link back, only while PYQ Vault has not picked it up.
-- Sending one, the same one included (more photos were added), queues it again.
CREATE OR REPLACE FUNCTION public.written_test_set_drive_link(p_test text, p_link text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF p_link IS NULL THEN
    IF t.drive_pulled_at IS NOT NULL THEN RAISE EXCEPTION 'PYQ Vault already has these photos'; END IF;
    UPDATE written_tests SET drive_link = NULL, drive_link_at = NULL, drive_link_by = NULL, updated_at = now() WHERE id = p_test;
    RETURN;
  END IF;
  IF jsonb_array_length(t.paper_files) = 0 THEN RAISE EXCEPTION 'add the question paper first'; END IF;
  UPDATE written_tests
     SET drive_link = p_link, drive_link_at = now(), drive_link_by = auth.jwt() ->> 'email', drive_pulled_at = NULL, updated_at = now()
   WHERE id = p_test;
END $$;
REVOKE ALL ON FUNCTION public.written_test_set_drive_link(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_set_drive_link(text, text) TO authenticated, service_role;
