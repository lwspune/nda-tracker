-- Written tests graded by PYQ Vault (2026-12-27). CROSS_APP_SYNC.md section 4.
--
-- A teacher (their own tests) or an admin uploads the question paper and every
-- student's answer sheet. PYQ Vault pulls them, grades every sheet and posts a
-- report: marks per question, what earned them, what was missing, and the
-- marked pages. The teacher reviews each question: accept, or change it with a
-- comment that is PRIVATE (it goes back to PYQ Vault to improve the grader) and
-- an optional note for the student. Approval records the totals as a written
-- exam (`exam_<test id>`, written by the app like every exam) and opens the
-- full report to the student.
--
-- Status: uploading -> waiting -> pulled (PYQ Vault has it) -> graded (report
-- in, being reviewed) -> approved; graded -> returned (sent back to grade
-- again) -> pulled -> graded.
--
-- Reads: any signed-in staff. Writes: the test's creator or an admin while it
-- is uploading or waiting; every later step only through the functions below;
-- the report only by the service role (api/_writtenTests.js), in one
-- transaction (written_test_save_report).

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('written-tests', 'written-tests', false, 20971520, ARRAY['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- Signed-in staff who may change this test: an admin, or the teacher who made it.
CREATE OR REPLACE FUNCTION public.written_test_can_edit(p_created_by text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(auth.jwt() ->> 'email', '') <> ''
     AND (((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher'
          OR p_created_by = (auth.jwt() ->> 'email'))
$$;
REVOKE ALL ON FUNCTION public.written_test_can_edit(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_can_edit(text) TO authenticated, service_role;

CREATE TABLE public.written_tests (
  id                 text PRIMARY KEY CHECK (id ~ '^wt_[A-Za-z0-9_-]{1,77}$'),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  test_date          date NOT NULL,
  subject            text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 60),
  batch              text NOT NULL CHECK (length(btrim(batch)) BETWEEN 1 AND 120),
  max_marks          numeric(6,1) NOT NULL CHECK (max_marks > 0 AND max_marks <= 1000 AND max_marks * 2 = round(max_marks * 2)),
  paper_files        jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(paper_files) = 'array' AND jsonb_array_length(paper_files) <= 30),
  status             text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'waiting', 'pulled', 'graded', 'returned', 'approved')),
  source             text NOT NULL CHECK (source IN ('teacher', 'admin')),
  created_by         text,
  scheme             jsonb,          -- what PYQ Vault drew from the paper: { questions: [{label, maxMarks, answer}], choices }
  sent_back_reason   text CHECK (sent_back_reason IS NULL OR length(btrim(sent_back_reason)) BETWEEN 1 AND 1000),
  exam_id            text,
  graded_at          timestamptz,
  approved_at        timestamptz,
  approved_by        text,
  feedback_pulled_at timestamptz,    -- PYQ Vault has read the review (wt-feedback-ack)
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT written_tests_paper CHECK (status = 'uploading' OR jsonb_array_length(paper_files) >= 1),
  CONSTRAINT written_tests_fresh CHECK (status NOT IN ('uploading', 'waiting') OR (scheme IS NULL AND exam_id IS NULL AND graded_at IS NULL AND approved_at IS NULL)),
  CONSTRAINT written_tests_graded CHECK (status NOT IN ('graded', 'approved') OR (scheme IS NOT NULL AND graded_at IS NOT NULL)),
  CONSTRAINT written_tests_returned CHECK (status <> 'returned' OR sent_back_reason IS NOT NULL),
  CONSTRAINT written_tests_approved CHECK ((status = 'approved') = (approved_at IS NOT NULL AND exam_id IS NOT NULL)),
  CONSTRAINT written_tests_exam_id CHECK (exam_id IS NULL OR exam_id = 'exam_' || id)
);
CREATE INDEX written_tests_status ON public.written_tests (status);

CREATE TABLE public.written_test_sheets (
  test_id           text NOT NULL REFERENCES public.written_tests (id) ON DELETE CASCADE,
  lws_id            text NOT NULL REFERENCES public.students (lws_id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  absent            boolean NOT NULL DEFAULT false,
  files             jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(files) = 'array' AND jsonb_array_length(files) <= 40),
  graded            boolean NOT NULL DEFAULT false,
  unreadable_reason text CHECK (unreadable_reason IS NULL OR length(btrim(unreadable_reason)) BETWEEN 1 AND 300),
  went_well         text CHECK (went_well IS NULL OR length(went_well) <= 1500),
  next_steps        text CHECK (next_steps IS NULL OR length(next_steps) <= 1500),
  marked_pages      int NOT NULL DEFAULT 0 CHECK (marked_pages BETWEEN 0 AND 60),
  manual_total      numeric(6,1) CHECK (manual_total IS NULL OR (manual_total >= 0 AND manual_total * 2 = round(manual_total * 2))),
  manual_comment    text CHECK (manual_comment IS NULL OR length(btrim(manual_comment)) BETWEEN 1 AND 1000),
  pages_deleted_at  timestamptz,
  PRIMARY KEY (test_id, lws_id),
  CONSTRAINT written_test_sheets_absent CHECK (NOT absent OR (jsonb_array_length(files) = 0 AND NOT graded AND unreadable_reason IS NULL)),
  CONSTRAINT written_test_sheets_one_way CHECK (NOT (graded AND unreadable_reason IS NOT NULL)),
  CONSTRAINT written_test_sheets_manual CHECK (manual_total IS NULL OR unreadable_reason IS NOT NULL)
);

CREATE TABLE public.written_test_grades (
  test_id         text NOT NULL,
  lws_id          text NOT NULL,
  position        int NOT NULL CHECK (position BETWEEN 1 AND 200),
  label           text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 40),
  max_marks       numeric(5,1) NOT NULL CHECK (max_marks > 0 AND max_marks * 2 = round(max_marks * 2)),
  ai_outcome      text NOT NULL CHECK (ai_outcome IN ('scored', 'not_attempted', 'not_counted')),
  ai_awarded      numeric(5,1),   -- PYQ Vault's marks, kept after a change
  outcome         text NOT NULL CHECK (outcome IN ('scored', 'not_attempted', 'not_counted')),
  awarded         numeric(5,1),   -- the marks that count
  earned          text CHECK (earned IS NULL OR length(earned) <= 1000),
  missing         text CHECK (missing IS NULL OR length(missing) <= 1000),
  cause           text CHECK (cause IS NULL OR cause IN ('concept', 'careless', 'incomplete', 'misread', 'mcq')),
  topic           text CHECK (topic IS NULL OR length(btrim(topic)) BETWEEN 1 AND 60),
  check_this      text CHECK (check_this IS NULL OR length(check_this) <= 300),   -- why PYQ Vault was unsure
  decision        text CHECK (decision IS NULL OR decision IN ('accepted', 'edited')),
  teacher_comment text CHECK (teacher_comment IS NULL OR length(btrim(teacher_comment)) BETWEEN 1 AND 1000),  -- PRIVATE: PYQ Vault only, never a student
  student_note    text CHECK (student_note IS NULL OR length(btrim(student_note)) BETWEEN 1 AND 300),
  decided_by      text,
  decided_at      timestamptz,
  PRIMARY KEY (test_id, lws_id, position),
  UNIQUE (test_id, lws_id, label),
  FOREIGN KEY (test_id, lws_id) REFERENCES public.written_test_sheets (test_id, lws_id) ON DELETE CASCADE,
  CONSTRAINT written_test_grades_ai CHECK ((ai_outcome = 'scored') = (ai_awarded IS NOT NULL) AND (ai_awarded IS NULL OR (ai_awarded >= 0 AND ai_awarded <= max_marks AND ai_awarded * 2 = round(ai_awarded * 2)))),
  CONSTRAINT written_test_grades_final CHECK ((outcome = 'scored') = (awarded IS NOT NULL) AND (awarded IS NULL OR (awarded >= 0 AND awarded <= max_marks AND awarded * 2 = round(awarded * 2)))),
  CONSTRAINT written_test_grades_not_counted CHECK ((ai_outcome = 'not_counted') = (outcome = 'not_counted') AND (ai_outcome <> 'not_counted' OR decision IS NULL)),
  CONSTRAINT written_test_grades_unchanged CHECK (decision IS NOT NULL OR (outcome = ai_outcome AND awarded IS NOT DISTINCT FROM ai_awarded)),
  CONSTRAINT written_test_grades_edited CHECK (decision IS DISTINCT FROM 'edited' OR teacher_comment IS NOT NULL),
  CONSTRAINT written_test_grades_decided CHECK ((decision IS NULL) = (decided_at IS NULL))
);

CREATE TABLE public.written_test_page_marks (
  test_id  text NOT NULL,
  lws_id   text NOT NULL,
  position int NOT NULL CHECK (position BETWEEN 1 AND 400),
  label    text NOT NULL,
  page     int NOT NULL CHECK (page BETWEEN 1 AND 60),
  kind     text NOT NULL CHECK (kind IN ('tick', 'cross', 'circle', 'note', 'score')),
  x        numeric(4,1) NOT NULL CHECK (x BETWEEN 0 AND 100),
  y        numeric(4,1) NOT NULL CHECK (y BETWEEN 0 AND 100),
  w        numeric(4,1) CHECK (w IS NULL OR w BETWEEN 0 AND 100),
  h        numeric(4,1) CHECK (h IS NULL OR h BETWEEN 0 AND 100),
  text     text CHECK (text IS NULL OR length(btrim(text)) BETWEEN 1 AND 80),
  to_x     numeric(4,1) CHECK (to_x IS NULL OR to_x BETWEEN 0 AND 100),
  to_y     numeric(4,1) CHECK (to_y IS NULL OR to_y BETWEEN 0 AND 100),
  PRIMARY KEY (test_id, lws_id, position),
  FOREIGN KEY (test_id, lws_id, label) REFERENCES public.written_test_grades (test_id, lws_id, label) ON DELETE CASCADE,
  CONSTRAINT written_test_page_marks_kind CHECK ((kind = 'note') = (text IS NOT NULL) AND (kind = 'circle') = (w IS NOT NULL AND h IS NOT NULL) AND (kind = 'note' OR (to_x IS NULL AND to_y IS NULL)))
);

ALTER TABLE public.written_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.written_test_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.written_test_grades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.written_test_page_marks ENABLE ROW LEVEL SECURITY;

CREATE POLICY written_tests_read ON public.written_tests FOR SELECT TO authenticated USING (true);
CREATE POLICY written_tests_insert ON public.written_tests FOR INSERT TO authenticated
  WITH CHECK (status = 'uploading' AND created_by = (auth.jwt() ->> 'email')
              AND source = CASE WHEN ((auth.jwt() -> 'app_metadata') ->> 'role') = 'teacher' THEN 'teacher' ELSE 'admin' END);
CREATE POLICY written_tests_update ON public.written_tests FOR UPDATE TO authenticated
  USING (status IN ('uploading', 'waiting') AND public.written_test_can_edit(created_by))
  WITH CHECK (status IN ('uploading', 'waiting') AND public.written_test_can_edit(created_by));
CREATE POLICY written_tests_delete ON public.written_tests FOR DELETE TO authenticated
  USING (status IN ('uploading', 'waiting') AND public.written_test_can_edit(created_by));

CREATE POLICY written_test_sheets_read ON public.written_test_sheets FOR SELECT TO authenticated USING (true);
CREATE POLICY written_test_sheets_write ON public.written_test_sheets FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = test_id AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)))
  WITH CHECK (NOT graded AND unreadable_reason IS NULL AND manual_total IS NULL AND marked_pages = 0 AND went_well IS NULL AND next_steps IS NULL
              AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = test_id AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)));

CREATE POLICY written_test_grades_read ON public.written_test_grades FOR SELECT TO authenticated USING (true);
CREATE POLICY written_test_page_marks_read ON public.written_test_page_marks FOR SELECT TO authenticated USING (true);

-- Storage: staff read; the paper and the sheets are written by the test's
-- creator or an admin while it is uploading or waiting. Marked pages are
-- written only through signed upload links the service role hands PYQ Vault.
CREATE POLICY written_tests_files_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'written-tests');
CREATE POLICY written_tests_files_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'written-tests' AND (storage.foldername(name))[2] IN ('paper', 'sheets')
    AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = (storage.foldername(name))[1] AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)));
CREATE POLICY written_tests_files_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'written-tests' AND (storage.foldername(name))[2] IN ('paper', 'sheets')
    AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = (storage.foldername(name))[1] AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)));
CREATE POLICY written_tests_files_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'written-tests' AND (storage.foldername(name))[2] IN ('paper', 'sheets')
    AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = (storage.foldername(name))[1] AND t.status IN ('uploading', 'waiting') AND public.written_test_can_edit(t.created_by)));

-- The report, in one transaction (service role only). p_sheets is the checked
-- report (src/lib/writtenTests/report.js, camelCase). Replaces any earlier
-- grade for the test, so grading again after a send-back starts clean.
CREATE OR REPLACE FUNCTION public.written_test_save_report(p_test text, p_scheme jsonb, p_sheets jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_status text;
  s jsonb;
  v_expected int;
  v_done int := 0;
BEGIN
  SELECT status INTO v_status FROM written_tests WHERE id = p_test FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'no written test %', p_test; END IF;
  IF v_status <> 'pulled' THEN RAISE EXCEPTION 'written test % is %, not pulled', p_test, v_status; END IF;

  DELETE FROM written_test_grades WHERE test_id = p_test;
  UPDATE written_test_sheets SET graded = false, unreadable_reason = NULL, went_well = NULL, next_steps = NULL,
         marked_pages = 0, manual_total = NULL, manual_comment = NULL
   WHERE test_id = p_test AND NOT absent;
  SELECT count(*) INTO v_expected FROM written_test_sheets WHERE test_id = p_test AND NOT absent;

  FOR s IN SELECT * FROM jsonb_array_elements(p_sheets) LOOP
    IF s ->> 'status' = 'unreadable' THEN
      UPDATE written_test_sheets SET unreadable_reason = s ->> 'reason'
       WHERE test_id = p_test AND lws_id = s ->> 'lwsId' AND NOT absent;
      IF NOT FOUND THEN RAISE EXCEPTION 'no handed-in sheet % on %', s ->> 'lwsId', p_test; END IF;
    ELSE
      UPDATE written_test_sheets SET graded = true, went_well = nullif(s ->> 'wentWell', ''), next_steps = nullif(s ->> 'nextSteps', ''),
             marked_pages = (s ->> 'markedPages')::int
       WHERE test_id = p_test AND lws_id = s ->> 'lwsId' AND NOT absent;
      IF NOT FOUND THEN RAISE EXCEPTION 'no handed-in sheet % on %', s ->> 'lwsId', p_test; END IF;
      INSERT INTO written_test_grades (test_id, lws_id, position, label, max_marks, ai_outcome, ai_awarded, outcome, awarded,
                                       earned, missing, cause, topic, check_this)
      SELECT p_test, s ->> 'lwsId', g.position, g.label, g."maxMarks", g.outcome, g.awarded, g.outcome, g.awarded,
             nullif(g.earned, ''), nullif(g.missing, ''), g.cause, g.topic, g."checkThis"
        FROM jsonb_to_recordset(s -> 'grades') AS g(position int, label text, "maxMarks" numeric, outcome text, awarded numeric,
                                                   earned text, missing text, cause text, topic text, "checkThis" text);
      INSERT INTO written_test_page_marks (test_id, lws_id, position, label, page, kind, x, y, w, h, text, to_x, to_y)
      SELECT p_test, s ->> 'lwsId', e.ord::int, e.m ->> 'label', (e.m ->> 'page')::int, e.m ->> 'kind',
             (e.m ->> 'x')::numeric, (e.m ->> 'y')::numeric, (e.m ->> 'w')::numeric, (e.m ->> 'h')::numeric,
             e.m ->> 'text', (e.m ->> 'toX')::numeric, (e.m ->> 'toY')::numeric
        FROM jsonb_array_elements(s -> 'marks') WITH ORDINALITY AS e(m, ord);
    END IF;
    v_done := v_done + 1;
  END LOOP;

  IF v_done <> v_expected OR EXISTS (
    SELECT 1 FROM written_test_sheets WHERE test_id = p_test AND NOT absent AND NOT graded AND unreadable_reason IS NULL
  ) THEN
    RAISE EXCEPTION 'report for % covers % of % sheets', p_test, v_done, v_expected;
  END IF;

  UPDATE written_tests SET status = 'graded', scheme = p_scheme, graded_at = now(), sent_back_reason = NULL, updated_at = now()
   WHERE id = p_test;
END $$;
REVOKE ALL ON FUNCTION public.written_test_save_report(text, jsonb, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.written_test_save_report(text, jsonb, jsonb) TO service_role;

-- The teacher's decision on one question. Accepting PYQ Vault's marks needs no
-- comment; any change does (it is for PYQ Vault, never the student).
CREATE OR REPLACE FUNCTION public.written_test_decide(p_test text, p_lws text, p_label text, p_awarded numeric, p_comment text, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
  g written_test_grades;
  v_outcome text;
  v_decision text;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF t.status <> 'graded' THEN RAISE EXCEPTION 'this test is not waiting for review'; END IF;
  SELECT * INTO g FROM written_test_grades WHERE test_id = p_test AND lws_id = p_lws AND label = p_label;
  IF g.test_id IS NULL THEN RAISE EXCEPTION 'no such question'; END IF;
  IF g.ai_outcome = 'not_counted' THEN RAISE EXCEPTION 'a not counted alternative is not reviewed'; END IF;
  IF p_awarded IS NULL THEN
    IF g.ai_outcome <> 'not_attempted' THEN RAISE EXCEPTION 'enter the marks'; END IF;
    v_outcome := 'not_attempted';
  ELSE
    IF p_awarded < 0 OR p_awarded > g.max_marks OR p_awarded * 2 <> round(p_awarded * 2) THEN RAISE EXCEPTION 'marks must be 0 to %, in halves', g.max_marks; END IF;
    v_outcome := 'scored';
  END IF;
  v_decision := CASE WHEN v_outcome = g.ai_outcome AND p_awarded IS NOT DISTINCT FROM g.ai_awarded THEN 'accepted' ELSE 'edited' END;
  IF v_decision = 'edited' AND nullif(btrim(coalesce(p_comment, '')), '') IS NULL THEN RAISE EXCEPTION 'say why you changed the marks'; END IF;
  UPDATE written_test_grades
     SET outcome = v_outcome, awarded = p_awarded, decision = v_decision,
         teacher_comment = nullif(btrim(coalesce(p_comment, '')), ''), student_note = nullif(btrim(coalesce(p_note, '')), ''),
         decided_by = auth.jwt() ->> 'email', decided_at = now()
   WHERE test_id = p_test AND lws_id = p_lws AND label = p_label;
  UPDATE written_tests SET updated_at = now() WHERE id = p_test;
END $$;

-- The total for a sheet PYQ Vault could not read.
CREATE OR REPLACE FUNCTION public.written_test_set_total(p_test text, p_lws text, p_total numeric, p_comment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF t.status <> 'graded' THEN RAISE EXCEPTION 'this test is not waiting for review'; END IF;
  IF p_total IS NULL OR p_total < 0 OR p_total > t.max_marks OR p_total * 2 <> round(p_total * 2) THEN RAISE EXCEPTION 'the total must be 0 to %, in halves', t.max_marks; END IF;
  UPDATE written_test_sheets SET manual_total = p_total, manual_comment = nullif(btrim(coalesce(p_comment, '')), '')
   WHERE test_id = p_test AND lws_id = p_lws AND unreadable_reason IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'only a sheet PYQ Vault could not read takes a typed total'; END IF;
END $$;

-- Send the whole test back to PYQ Vault to be graded again.
CREATE OR REPLACE FUNCTION public.written_test_send_back(p_test text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF t.status <> 'graded' THEN RAISE EXCEPTION 'only a graded test can be sent back'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'say what to grade differently'; END IF;
  UPDATE written_tests SET status = 'returned', sent_back_reason = btrim(p_reason), updated_at = now() WHERE id = p_test;
END $$;

-- Approve: every question reviewed, every unreadable sheet has a total. The
-- app then writes the exam `exam_<id>` (the result) the usual way; writing it
-- again is safe, the id is the same.
CREATE OR REPLACE FUNCTION public.written_test_approve(p_test text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF t.status <> 'graded' THEN RAISE EXCEPTION 'this test is not waiting for review'; END IF;
  IF EXISTS (SELECT 1 FROM written_test_grades WHERE test_id = p_test AND ai_outcome <> 'not_counted' AND decision IS NULL) THEN
    RAISE EXCEPTION 'some questions are not reviewed yet';
  END IF;
  IF EXISTS (SELECT 1 FROM written_test_sheets WHERE test_id = p_test AND NOT absent AND NOT graded AND manual_total IS NULL) THEN
    RAISE EXCEPTION 'a sheet PYQ Vault could not read still needs its total';
  END IF;
  UPDATE written_tests SET status = 'approved', exam_id = 'exam_' || id, approved_at = now(), approved_by = auth.jwt() ->> 'email', updated_at = now()
   WHERE id = p_test;
  RETURN 'exam_' || p_test;
END $$;

REVOKE ALL ON FUNCTION public.written_test_decide(text, text, text, numeric, text, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.written_test_set_total(text, text, numeric, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.written_test_send_back(text, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.written_test_approve(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_decide(text, text, text, numeric, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.written_test_set_total(text, text, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.written_test_send_back(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.written_test_approve(text) TO authenticated;
