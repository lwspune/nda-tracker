-- Full-mark questions fold away in the teacher's review (2026-12-29).
--
-- The review puts in front of the teacher only what needs a look: questions
-- below full marks, unanswered ones, and full-mark ones PYQ Vault was unsure
-- about (check_this). A full-mark question PYQ Vault was sure about sits under
-- one folded line; the teacher may open it and accept or change it.
--
-- One left unopened is saved on publish as decision 'unchecked': PYQ Vault's
-- marks stand, but they are NOT recorded as the teacher agreeing, so the
-- feedback PYQ Vault learns from (queue.js feedbackEntries) counts only
-- 'accepted' and 'edited' as reviewed. Rejected: saving them as 'accepted'
-- (the grader would learn it was right on questions nobody read), and keeping
-- every question required (the first real test had 27 of 37 answered
-- questions at full marks, the bulk of the teacher's work).
--
-- decided_by stays NULL on an unchecked row: nobody decided it.
-- The JS rule is isFullMarks in src/lib/writtenTests/review.js.

ALTER TABLE public.written_test_grades DROP CONSTRAINT written_test_grades_decision_check;
ALTER TABLE public.written_test_grades ADD CONSTRAINT written_test_grades_decision_check
  CHECK (decision IS NULL OR decision IN ('accepted', 'edited', 'unchecked'));
ALTER TABLE public.written_test_grades ADD CONSTRAINT written_test_grades_unchecked
  CHECK (decision IS DISTINCT FROM 'unchecked' OR (ai_outcome = 'scored' AND ai_awarded = max_marks AND check_this IS NULL AND outcome = 'scored' AND awarded = ai_awarded AND teacher_comment IS NULL));

CREATE OR REPLACE FUNCTION public.written_test_publish(p_test text, p_absent jsonb DEFAULT '[]')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
  v_n int;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF t.status NOT IN ('open', 'approved') THEN RAISE EXCEPTION 'send the sheets to PYQ Vault first'; END IF;
  IF EXISTS (SELECT 1 FROM written_test_rounds WHERE test_id = p_test AND status <> 'graded') THEN
    RAISE EXCEPTION 'PYQ Vault still has sheets from this test';
  END IF;
  SELECT count(*) INTO v_n FROM written_test_sheets WHERE test_id = p_test AND round IS NULL AND NOT absent AND jsonb_array_length(files) > 0;
  IF v_n > 0 THEN RAISE EXCEPTION '% uploaded sheet(s) not sent to PYQ Vault yet', v_n; END IF;
  -- Full marks PYQ Vault was sure about need no decision (saved unchecked below).
  IF EXISTS (SELECT 1 FROM written_test_grades g JOIN written_test_sheets s ON s.test_id = g.test_id AND s.lws_id = g.lws_id
              WHERE g.test_id = p_test AND s.published_at IS NULL AND g.ai_outcome <> 'not_counted'
                AND g.decision IS NULL AND NOT (g.ai_outcome = 'scored' AND g.ai_awarded = g.max_marks AND g.check_this IS NULL)) THEN
    RAISE EXCEPTION 'some questions are not reviewed yet';
  END IF;
  IF EXISTS (SELECT 1 FROM written_test_sheets WHERE test_id = p_test AND round IS NOT NULL AND published_at IS NULL AND NOT graded AND manual_total IS NULL) THEN
    RAISE EXCEPTION 'a sheet PYQ Vault could not read still needs its total';
  END IF;
  IF jsonb_typeof(coalesce(p_absent, '[]')) <> 'array' THEN RAISE EXCEPTION 'p_absent must be a list'; END IF;

  INSERT INTO written_test_sheets (test_id, lws_id, name, absent)
  SELECT p_test, a ->> 'lwsId', a ->> 'name', true FROM jsonb_array_elements(coalesce(p_absent, '[]')) a
  ON CONFLICT (test_id, lws_id) DO NOTHING;
  -- A row left with no pages and no tick is a student with no sheet: absent too.
  UPDATE written_test_sheets SET absent = true
   WHERE test_id = p_test AND round IS NULL AND NOT absent AND jsonb_array_length(files) = 0;

  UPDATE written_test_grades g SET decision = 'unchecked', decided_at = now()
    FROM written_test_sheets s
   WHERE s.test_id = g.test_id AND s.lws_id = g.lws_id AND g.test_id = p_test AND s.round IS NOT NULL AND s.published_at IS NULL
     AND g.decision IS NULL AND g.ai_outcome = 'scored' AND g.ai_awarded = g.max_marks AND g.check_this IS NULL;

  UPDATE written_test_sheets SET published_at = now()
   WHERE test_id = p_test AND round IS NOT NULL AND published_at IS NULL;
  IF NOT EXISTS (SELECT 1 FROM written_test_sheets WHERE test_id = p_test AND published_at IS NOT NULL) THEN
    RAISE EXCEPTION 'no sheet has marks yet';
  END IF;
  UPDATE written_tests SET status = 'approved', exam_id = 'exam_' || id, approved_at = coalesce(approved_at, now()),
         approved_by = auth.jwt() ->> 'email', published_at = now(), feedback_pulled_at = NULL, updated_at = now()
   WHERE id = p_test;
  RETURN 'exam_' || p_test;
END $$;

REVOKE ALL ON FUNCTION public.written_test_publish(text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_publish(text, jsonb) TO authenticated;
