-- An admin assigns a written test to a teacher (2026-12-29).
--
-- A written test belongs to the teacher in `created_by`: that email decides
-- whose day page shows it (WrittenTestsCard) and who may add sheets, review
-- and publish (written_test_can_edit, the storage policies, every
-- written_test_* function). So assigning a test is changing that email, and
-- every one of those permissions follows it with no other change.
--
-- The office uploaded "HSC Geog Prelims" and the owner asked for it to go to
-- the Geography teacher; until now only a hand edit of the row could do it.
--
-- Rules (repeated in src/lib/writtenTests/assign.js):
--   * only a signed-in admin (the same test as written_test_can_edit: an
--     email, and not the teacher role); never anon;
--   * only to an email on the timetable's teacher list (faculty_state), stored
--     trimmed and lowercased, which is how the day page matches it;
--   * never a published test: its results already carry the publishing
--     teacher's name, and a later publish keeps that name.
-- assigned_by / assigned_at keep who last moved it and when.
--
-- Behaviour check: supabase/tests/written_test_assign.sql.

ALTER TABLE public.written_tests ADD COLUMN assigned_by text;
ALTER TABLE public.written_tests ADD COLUMN assigned_at timestamptz;
ALTER TABLE public.written_tests ADD CONSTRAINT written_tests_assigned
  CHECK ((assigned_by IS NULL) = (assigned_at IS NULL));

CREATE OR REPLACE FUNCTION public.written_test_assign(p_test text, p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF coalesce(auth.jwt() ->> 'email', '') = ''
     OR ((auth.jwt() -> 'app_metadata') ->> 'role') IS NOT DISTINCT FROM 'teacher' THEN
    RAISE EXCEPTION 'only an admin can assign a written test';
  END IF;
  IF v_email = '' THEN RAISE EXCEPTION 'pick a teacher'; END IF;
  IF NOT EXISTS (SELECT 1 FROM faculty_state f, jsonb_array_elements(coalesce(f.data -> 'timetableTeachers', '[]')) x
                  WHERE f.id = 1 AND lower(btrim(coalesce(x ->> 'email', ''))) = v_email) THEN
    RAISE EXCEPTION 'no teacher has the email %', v_email;
  END IF;
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'no such written test'; END IF;
  IF t.status = 'approved' THEN RAISE EXCEPTION 'this test''s results are published, so its teacher can''t change'; END IF;
  UPDATE written_tests
     SET created_by = v_email, assigned_by = auth.jwt() ->> 'email', assigned_at = now(), updated_at = now()
   WHERE id = p_test;
END $$;
REVOKE ALL ON FUNCTION public.written_test_assign(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_assign(text, text) TO authenticated, service_role;
