-- Question papers attached to MCQ exams, for PYQ Vault to read (owner, 2026-12-27).
--
-- An admin who has no tags Excel attaches the printed paper instead: a PDF, a Word
-- file or photos of the pages. The owner pulls waiting papers into PYQ Vault now and
-- then, the vault reads them into its bank and sends the tags back onto the exam as
-- if a tags Excel had been uploaded. Contract: CROSS_APP_SYNC.md section 3.
--
-- One row per exam. No foreign key to exams: the Add Exam wizard writes the exam in
-- the background (addExam), so the request can land first. The vault's queue read
-- (api/_examPaper.js, kind 'qp-queue') skips a request whose exam is missing.
--
-- Writers: the admin's browser while status = 'waiting' (attach, replace, remove);
-- after that only the service role (the vault, through api/quiz-import.js). The
-- policies enforce it, so a stale tab cannot swap a paper the vault is reading.
-- Teachers never write.
--
-- Behaviour check (rolls back, changes nothing): supabase/tests/exam_paper_requests.sql

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('exam-papers', 'exam-papers', false, 20971520, ARRAY['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE TABLE public.exam_paper_requests (
  exam_id        text PRIMARY KEY CHECK (exam_id ~ '^[A-Za-z0-9_-]+$'),
  -- The PYQ Vault exam the paper belongs to ('nda', 'cbse-10' …), picked by the admin.
  bank_exam      text NOT NULL CHECK (bank_exam ~ '^[a-z0-9-]+$'),
  -- [{ path, name, type, size }] in page order.
  files          jsonb NOT NULL CHECK (jsonb_typeof(files) = 'array' AND jsonb_array_length(files) BETWEEN 1 AND 30),
  status         text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'pulled', 'tagged')),
  uploaded_by    text,
  vault_paper_id text,
  -- What the last tags send reported: answers that differ from the stored key
  -- [{ q, tracker, vault }], and the count of other fields left unchanged.
  mismatches     jsonb NOT NULL DEFAULT '[]'::jsonb,
  differences    integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  pulled_at      timestamptz,
  tagged_at      timestamptz
);

CREATE INDEX exam_paper_requests_status_idx ON public.exam_paper_requests (status);

COMMENT ON TABLE public.exam_paper_requests IS
  'A question paper attached to an MCQ exam for PYQ Vault to read; the vault sends the tags back. CROSS_APP_SYNC.md section 3.';

ALTER TABLE public.exam_paper_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY exam_paper_requests_read ON public.exam_paper_requests
  FOR SELECT TO authenticated USING (true);
CREATE POLICY exam_paper_requests_insert ON public.exam_paper_requests
  FOR INSERT TO authenticated
  WITH CHECK (status = 'waiting' AND ((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher');
CREATE POLICY exam_paper_requests_update ON public.exam_paper_requests
  FOR UPDATE TO authenticated
  USING (status = 'waiting' AND ((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher')
  WITH CHECK (status = 'waiting' AND ((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher');
CREATE POLICY exam_paper_requests_delete ON public.exam_paper_requests
  FOR DELETE TO authenticated
  USING (status = 'waiting' AND ((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher');

-- Storage: staff read; staff write into an exam's folder only while no request for
-- that exam has moved past 'waiting' (the first path segment is the exam id).
CREATE POLICY exam_papers_read ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'exam-papers');
CREATE POLICY exam_papers_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'exam-papers'
    AND ((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher'
    AND NOT EXISTS (SELECT 1 FROM public.exam_paper_requests r
                     WHERE r.exam_id = (storage.foldername(name))[1] AND r.status <> 'waiting'));
CREATE POLICY exam_papers_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'exam-papers'
    AND ((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher'
    AND NOT EXISTS (SELECT 1 FROM public.exam_paper_requests r
                     WHERE r.exam_id = (storage.foldername(name))[1] AND r.status <> 'waiting'));
CREATE POLICY exam_papers_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'exam-papers'
    AND ((auth.jwt() -> 'app_metadata') ->> 'role') IS DISTINCT FROM 'teacher'
    AND NOT EXISTS (SELECT 1 FROM public.exam_paper_requests r
                     WHERE r.exam_id = (storage.foldername(name))[1] AND r.status <> 'waiting'));
