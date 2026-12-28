-- Written tests graded in parts (owner, 2026-12-28). CROSS_APP_SYNC.md section 4.
--
-- Before: a test went to PYQ Vault only when every student had a sheet or was
-- absent, PYQ Vault graded it whole, and approval recorded the result once.
-- Now a teacher sends sheets as they come in. Each send is a ROUND
-- (written_test_rounds): PYQ Vault pulls a round, grades just its sheets
-- against the test's scheme (drawn once, from the first round) and saves just
-- that round. The teacher reviews sheets as rounds come back. Results and the
-- students' reports appear only when the teacher PUBLISHES; a late sheet can
-- be added after that and published again (owner: absent becomes marks). A
-- sheet's `published_at` is what makes its report visible.
--
-- Test status:  uploading (nothing sent yet) -> open (sent) -> approved
-- (published at least once; late rounds may still come). waiting / pulled /
-- graded / returned move from the test to the round. Round status: waiting
-- -> pulled -> graded. A send-back is a round with `regrade_reason`: every
-- sent sheet of the test, graded afresh, and the only round whose report may
-- bring a different scheme.
--
-- Existing data when written: one test, 'uploading', two sheets, nothing
-- sent, so no row needs converting. Behaviour check:
-- supabase/tests/written_test_rounds.sql.

-- ── Tests ────────────────────────────────────────────────────────────────────
ALTER TABLE public.written_tests DROP CONSTRAINT written_tests_status_check;
ALTER TABLE public.written_tests DROP CONSTRAINT written_tests_fresh;
ALTER TABLE public.written_tests DROP CONSTRAINT written_tests_graded;
ALTER TABLE public.written_tests DROP CONSTRAINT written_tests_returned;
ALTER TABLE public.written_tests DROP COLUMN sent_back_reason;
ALTER TABLE public.written_tests ADD COLUMN published_at timestamptz;   -- the last publish (approved_at = the first)

ALTER TABLE public.written_tests ADD CONSTRAINT written_tests_status_check CHECK (status IN ('uploading', 'open', 'approved'));
ALTER TABLE public.written_tests ADD CONSTRAINT written_tests_fresh
  CHECK (status <> 'uploading' OR (scheme IS NULL AND exam_id IS NULL AND graded_at IS NULL AND approved_at IS NULL AND published_at IS NULL));
ALTER TABLE public.written_tests ADD CONSTRAINT written_tests_published
  CHECK ((status = 'approved') = (published_at IS NOT NULL) AND (status <> 'approved' OR scheme IS NOT NULL));

-- ── Rounds ───────────────────────────────────────────────────────────────────
CREATE TABLE public.written_test_rounds (
  test_id        text NOT NULL REFERENCES public.written_tests (id) ON DELETE CASCADE,
  round          int  NOT NULL CHECK (round BETWEEN 1 AND 200),
  status         text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'pulled', 'graded')),
  regrade_reason text CHECK (regrade_reason IS NULL OR length(btrim(regrade_reason)) BETWEEN 1 AND 1000),
  sent_by        text,
  sent_at        timestamptz NOT NULL DEFAULT now(),
  pulled_at      timestamptz,
  graded_at      timestamptz,
  PRIMARY KEY (test_id, round),
  CONSTRAINT written_test_rounds_pulled CHECK (status = 'waiting' OR pulled_at IS NOT NULL),
  CONSTRAINT written_test_rounds_graded CHECK ((status = 'graded') = (graded_at IS NOT NULL))
);
CREATE INDEX written_test_rounds_status ON public.written_test_rounds (status) WHERE status <> 'graded';
ALTER TABLE public.written_test_rounds ENABLE ROW LEVEL SECURITY;
CREATE POLICY written_test_rounds_read ON public.written_test_rounds FOR SELECT TO authenticated USING (true);
-- No write policy: rounds change only through the functions below.

-- ── Sheets ───────────────────────────────────────────────────────────────────
ALTER TABLE public.written_test_sheets ADD COLUMN round int;
ALTER TABLE public.written_test_sheets ADD COLUMN published_at timestamptz;
ALTER TABLE public.written_test_sheets ADD CONSTRAINT written_test_sheets_round
  FOREIGN KEY (test_id, round) REFERENCES public.written_test_rounds (test_id, round);
ALTER TABLE public.written_test_sheets ADD CONSTRAINT written_test_sheets_sent
  CHECK (round IS NOT NULL OR (NOT graded AND unreadable_reason IS NULL AND marked_pages = 0 AND published_at IS NULL));
ALTER TABLE public.written_test_sheets ADD CONSTRAINT written_test_sheets_absent_unsent
  CHECK (NOT absent OR (round IS NULL AND published_at IS NULL));
ALTER TABLE public.written_test_sheets ADD CONSTRAINT written_test_sheets_published
  CHECK (published_at IS NULL OR graded OR manual_total IS NOT NULL);

-- Staff write a sheet only while it is not sent: before the first send, while
-- the test is open, and after publishing (a late sheet). A sent or published
-- sheet changes only through the functions.
DROP POLICY written_test_sheets_write ON public.written_test_sheets;
CREATE POLICY written_test_sheets_write ON public.written_test_sheets FOR ALL TO authenticated
  USING (round IS NULL AND published_at IS NULL
         AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = test_id AND t.status IN ('uploading', 'open', 'approved') AND public.written_test_can_edit(t.created_by)))
  WITH CHECK (round IS NULL AND published_at IS NULL AND NOT graded AND unreadable_reason IS NULL AND manual_total IS NULL AND marked_pages = 0 AND went_well IS NULL AND next_steps IS NULL
              AND EXISTS (SELECT 1 FROM public.written_tests t WHERE t.id = test_id AND t.status IN ('uploading', 'open', 'approved') AND public.written_test_can_edit(t.created_by)));

-- The test row (its details and paper) changes only before the first send;
-- deleting it too, so no graded work is deleted by a slip.
DROP POLICY written_tests_update ON public.written_tests;
CREATE POLICY written_tests_update ON public.written_tests FOR UPDATE TO authenticated
  USING (status = 'uploading' AND public.written_test_can_edit(created_by))
  WITH CHECK (status = 'uploading' AND public.written_test_can_edit(created_by));
DROP POLICY written_tests_delete ON public.written_tests;
CREATE POLICY written_tests_delete ON public.written_tests FOR DELETE TO authenticated
  USING (status = 'uploading' AND public.written_test_can_edit(created_by));

-- ── Storage ──────────────────────────────────────────────────────────────────
-- The paper only before the first send; a student's pages only while that
-- student's sheet is not sent. Every column is named `objects.name`: a bare
-- `name` inside these subqueries binds to the test's or the sheet's own name
-- (20261228120000).
DROP POLICY written_tests_files_insert ON storage.objects;
DROP POLICY written_tests_files_update ON storage.objects;
DROP POLICY written_tests_files_delete ON storage.objects;

CREATE OR REPLACE FUNCTION public.written_test_file_writable(p_path text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM written_tests t
     WHERE t.id = (storage.foldername(p_path))[1] AND written_test_can_edit(t.created_by)
       AND (((storage.foldername(p_path))[2] = 'paper' AND t.status = 'uploading')
            OR ((storage.foldername(p_path))[2] = 'sheets' AND t.status IN ('uploading', 'open', 'approved')
                AND NOT EXISTS (SELECT 1 FROM written_test_sheets s
                                 WHERE s.test_id = t.id AND s.lws_id = (storage.foldername(p_path))[3]
                                   AND (s.round IS NOT NULL OR s.published_at IS NOT NULL)))))
$$;
REVOKE ALL ON FUNCTION public.written_test_file_writable(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_file_writable(text) TO authenticated, service_role;

CREATE POLICY written_tests_files_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'written-tests' AND public.written_test_file_writable(objects.name));
CREATE POLICY written_tests_files_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'written-tests' AND public.written_test_file_writable(objects.name));
CREATE POLICY written_tests_files_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'written-tests' AND public.written_test_file_writable(objects.name));

-- ── Functions ────────────────────────────────────────────────────────────────
-- The part of a scheme every round must share: each question's label and
-- marks, in order, and the attempt-any choices.
CREATE OR REPLACE FUNCTION public.written_test_scheme_shape(p_scheme jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'questions', coalesce((SELECT jsonb_agg(jsonb_build_object('label', q ->> 'label', 'maxMarks', (q ->> 'maxMarks')::numeric) ORDER BY ord)
                             FROM jsonb_array_elements(coalesce(p_scheme -> 'questions', '[]')) WITH ORDINALITY AS e(q, ord)), '[]'),
    'choices', coalesce(p_scheme -> 'choices', '[]'))
$$;

-- Send every uploaded sheet not sent yet. Joins a round PYQ Vault has not
-- pulled yet, else starts the next one. → { round, sheets }
CREATE OR REPLACE FUNCTION public.written_test_send(p_test text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
  v_round int;
  v_n int;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF t.status = 'uploading' AND jsonb_array_length(t.paper_files) = 0 THEN RAISE EXCEPTION 'add the question paper first'; END IF;
  IF EXISTS (SELECT 1 FROM written_test_rounds WHERE test_id = p_test AND status = 'pulled' AND regrade_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'PYQ Vault is grading the whole test again; send these once it is back';
  END IF;
  SELECT count(*) INTO v_n FROM written_test_sheets
   WHERE test_id = p_test AND round IS NULL AND NOT absent AND jsonb_array_length(files) > 0;
  IF v_n = 0 THEN RAISE EXCEPTION 'no new sheet to send'; END IF;

  SELECT round INTO v_round FROM written_test_rounds WHERE test_id = p_test AND status = 'waiting' ORDER BY round DESC LIMIT 1;
  IF v_round IS NULL THEN
    SELECT coalesce(max(round), 0) + 1 INTO v_round FROM written_test_rounds WHERE test_id = p_test;
    INSERT INTO written_test_rounds (test_id, round, sent_by) VALUES (p_test, v_round, auth.jwt() ->> 'email');
  END IF;
  UPDATE written_test_sheets SET round = v_round
   WHERE test_id = p_test AND round IS NULL AND NOT absent AND jsonb_array_length(files) > 0;
  UPDATE written_tests SET status = CASE WHEN status = 'uploading' THEN 'open' ELSE status END, updated_at = now() WHERE id = p_test;
  RETURN jsonb_build_object('round', v_round, 'sheets', v_n);
END $$;

-- PYQ Vault's report for one round (service role only), in one transaction.
-- Replaces the grades of that round's sheets only; every other sheet is left
-- as it is. The first round, or a send-back round, sets the scheme; any other
-- round must bring the same questions and choices.
DROP FUNCTION public.written_test_save_report(text, jsonb, jsonb);
CREATE OR REPLACE FUNCTION public.written_test_save_report(p_test text, p_round int, p_scheme jsonb, p_sheets jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
  r written_test_rounds;
  s jsonb;
  v_expected int;
  v_done int := 0;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'no written test %', p_test; END IF;
  SELECT * INTO r FROM written_test_rounds WHERE test_id = p_test AND round = p_round FOR UPDATE;
  IF r.test_id IS NULL THEN RAISE EXCEPTION 'no round % on %', p_round, p_test; END IF;
  IF r.status <> 'pulled' THEN RAISE EXCEPTION 'round % of % is %, not pulled', p_round, p_test, r.status; END IF;
  IF t.scheme IS NOT NULL AND r.regrade_reason IS NULL
     AND written_test_scheme_shape(p_scheme) IS DISTINCT FROM written_test_scheme_shape(t.scheme) THEN
    RAISE EXCEPTION 'round % brings a different scheme from the one this test was graded with', p_round;
  END IF;

  DELETE FROM written_test_grades g USING written_test_sheets sh
   WHERE g.test_id = p_test AND sh.test_id = g.test_id AND sh.lws_id = g.lws_id AND sh.round = p_round;
  UPDATE written_test_sheets SET graded = false, unreadable_reason = NULL, went_well = NULL, next_steps = NULL,
         marked_pages = 0, manual_total = NULL, manual_comment = NULL
   WHERE test_id = p_test AND round = p_round;
  SELECT count(*) INTO v_expected FROM written_test_sheets WHERE test_id = p_test AND round = p_round;

  FOR s IN SELECT * FROM jsonb_array_elements(p_sheets) LOOP
    IF s ->> 'status' = 'unreadable' THEN
      UPDATE written_test_sheets SET unreadable_reason = s ->> 'reason'
       WHERE test_id = p_test AND lws_id = s ->> 'lwsId' AND round = p_round;
      IF NOT FOUND THEN RAISE EXCEPTION 'no sheet % in round % of %', s ->> 'lwsId', p_round, p_test; END IF;
    ELSE
      UPDATE written_test_sheets SET graded = true, went_well = nullif(s ->> 'wentWell', ''), next_steps = nullif(s ->> 'nextSteps', ''),
             marked_pages = (s ->> 'markedPages')::int
       WHERE test_id = p_test AND lws_id = s ->> 'lwsId' AND round = p_round;
      IF NOT FOUND THEN RAISE EXCEPTION 'no sheet % in round % of %', s ->> 'lwsId', p_round, p_test; END IF;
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
    SELECT 1 FROM written_test_sheets WHERE test_id = p_test AND round = p_round AND NOT graded AND unreadable_reason IS NULL
  ) THEN
    RAISE EXCEPTION 'report for round % of % covers % of % sheets', p_round, p_test, v_done, v_expected;
  END IF;

  UPDATE written_test_rounds SET status = 'graded', graded_at = now() WHERE test_id = p_test AND round = p_round;
  UPDATE written_tests SET scheme = CASE WHEN scheme IS NULL OR r.regrade_reason IS NOT NULL THEN p_scheme ELSE scheme END,
         graded_at = now(), updated_at = now()
   WHERE id = p_test;
END $$;
REVOKE ALL ON FUNCTION public.written_test_save_report(text, int, jsonb, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.written_test_save_report(text, int, jsonb, jsonb) TO service_role;

-- A sheet the teacher may review: graded (its round is back) and not published.
CREATE OR REPLACE FUNCTION public.written_test_reviewable(p_test text, p_lws text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM written_test_sheets s JOIN written_test_rounds r ON r.test_id = s.test_id AND r.round = s.round
                  WHERE s.test_id = p_test AND s.lws_id = p_lws AND r.status = 'graded' AND s.published_at IS NULL)
$$;
REVOKE ALL ON FUNCTION public.written_test_reviewable(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_reviewable(text, text) TO authenticated, service_role;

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
  IF NOT written_test_reviewable(p_test, p_lws) THEN RAISE EXCEPTION 'this sheet is not waiting for review'; END IF;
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

CREATE OR REPLACE FUNCTION public.written_test_set_total(p_test text, p_lws text, p_total numeric, p_comment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF NOT written_test_reviewable(p_test, p_lws) THEN RAISE EXCEPTION 'this sheet is not waiting for review'; END IF;
  IF p_total IS NULL OR p_total < 0 OR p_total > t.max_marks OR p_total * 2 <> round(p_total * 2) THEN RAISE EXCEPTION 'the total must be 0 to %, in halves', t.max_marks; END IF;
  UPDATE written_test_sheets SET manual_total = p_total, manual_comment = nullif(btrim(coalesce(p_comment, '')), '')
   WHERE test_id = p_test AND lws_id = p_lws AND unreadable_reason IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'only a sheet PYQ Vault could not read takes a typed total'; END IF;
END $$;

-- Send the whole test back to be graded afresh: a new round with every sent
-- sheet (and any uploaded one not sent yet). Reviews so far are cleared, and
-- so is the scheme: PYQ Vault draws it again with the reason. Before the first
-- publish only, and not while PYQ Vault has a round.
DROP FUNCTION public.written_test_send_back(text, text);
CREATE OR REPLACE FUNCTION public.written_test_send_back(p_test text, p_reason text)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t written_tests;
  v_round int;
BEGIN
  SELECT * INTO t FROM written_tests WHERE id = p_test FOR UPDATE;
  IF t.id IS NULL OR NOT written_test_can_edit(t.created_by) THEN RAISE EXCEPTION 'not your written test'; END IF;
  IF t.status <> 'open' THEN RAISE EXCEPTION 'only a test not yet published can be sent back'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'say what to grade differently'; END IF;
  IF EXISTS (SELECT 1 FROM written_test_rounds WHERE test_id = p_test AND status <> 'graded') THEN
    RAISE EXCEPTION 'wait until PYQ Vault returns the sheets it has';
  END IF;
  SELECT coalesce(max(round), 0) + 1 INTO v_round FROM written_test_rounds WHERE test_id = p_test;
  INSERT INTO written_test_rounds (test_id, round, regrade_reason, sent_by) VALUES (p_test, v_round, btrim(p_reason), auth.jwt() ->> 'email');
  DELETE FROM written_test_grades WHERE test_id = p_test;
  UPDATE written_test_sheets SET round = v_round, graded = false, unreadable_reason = NULL, went_well = NULL, next_steps = NULL,
         marked_pages = 0, manual_total = NULL, manual_comment = NULL
   WHERE test_id = p_test AND NOT absent AND (round IS NOT NULL OR jsonb_array_length(files) > 0);
  UPDATE written_tests SET scheme = NULL, updated_at = now() WHERE id = p_test;
  RETURN v_round;
END $$;

-- Publish: record the results and open the students' reports. p_absent:
-- [{ lwsId, name }] for students of the batch with no sheet, recorded absent
-- (the teacher confirmed them). Refused while PYQ Vault has a round, while an
-- uploaded sheet is not sent, or while a graded sheet is not reviewed. Safe to
-- run again after a late round: it publishes what is newly reviewed.
DROP FUNCTION public.written_test_approve(text);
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
  IF EXISTS (SELECT 1 FROM written_test_grades g JOIN written_test_sheets s ON s.test_id = g.test_id AND s.lws_id = g.lws_id
              WHERE g.test_id = p_test AND s.published_at IS NULL AND g.ai_outcome <> 'not_counted' AND g.decision IS NULL) THEN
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

REVOKE ALL ON FUNCTION public.written_test_send(text) FROM public, anon;
REVOKE ALL ON FUNCTION public.written_test_send_back(text, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.written_test_publish(text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.written_test_send(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.written_test_send_back(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.written_test_publish(text, jsonb) TO authenticated;
