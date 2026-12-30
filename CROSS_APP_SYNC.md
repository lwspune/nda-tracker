# Cross-app question sync — PYQ Vault ⇄ nda-tracker

**Status:** spec, nothing built. Written 2026-09-11, after `questionId` (Phase 0) shipped.
**Audience:** both repos. The vault implements the two producers; the tracker implements the two consumers.

## The one rule

**There is ONE question payload shape, built ONCE on the vault, used by three transports:**
the Tags `.xlsx`, the by-ids read API, and the paper push.

`src/lib/export/tagsSheet.ts` already owns it — `TagRow` *is* the shape. Extract a
`buildQuestionPayload(QuestionRow)` that `toTagRow` also calls, and let the two JSON
transports return it directly. Do **not** hand-roll a second shape per endpoint: two apps
solving the same problem separately is how the OMML repairs drifted
(`ommlRepair.js` vs `ommlBuilder.ts`), and this shape is far more load-bearing.

### The shape

Field names are **nda-tracker's**, not the vault's, so hydration is a merge and never a
translation. They match `exams.questions[]` exactly.

| field | notes |
|---|---|
| `questionId` | the vault `questions.id`. Always present on this path. |
| `subject` | tracker key — run it through `mapSubjectToTracker` (Mathematics→Maths, Current Affairs→Others). |
| `chapter`, `subtopic` | vault names verbatim. `subtopic` falls back to `"General"`. |
| `question` | the stem. |
| `optionA`–`optionD` | option text. |
| `answer` | `"A"`–`"D"`, or `null` when no option is flagged correct. |
| `solution`, `difficulty` | `Easy` / `Moderate` / `Hard` — tracker casing. |
| `context` | passage / shared context. **Never inlined into `question`.** |
| `subtopicSlug`, `conceptSlug` | notes slugs, for the existing `/go` remediation links. |
| `imageUrl`, `solutionImageUrl` | **new.** Absolute public URLs. |
| `optionImages` | **new.** `{A,B,C,D}` → URL or `null`. `options.image_url` exists and is dropped today. |
| `format`, `numericAnswer` | `mcq` \| `subjective` \| `numeric`; the numeric answer for JEE-style NAT rows. |
| `q` | printed number. **Push only** — the by-ids reader doesn't know your numbering. |

**Absent is `null`, not `""`.** The xlsx uses `""` because cells can't hold null; JSON can, and
the tracker's `parseTagsFile` already normalises blanks to `null`. Keep the two consistent at the
consumer, not by degrading the JSON.

**Images are already public** — `question-images` is a public bucket and `publicImageUrl()` builds a
plain unsigned URL. No signing, no proxy, no auth. Return absolute URLs so the tracker stores
something it can render years later without knowing the vault's Supabase host.

---

## 1. `GET /api/questions/by-ids` (vault) — hydrate

```
GET /api/questions/by-ids?ids=<uuid>,<uuid>,…
→ 200 { "questions": [ …shape… ], "missing": ["<uuid>", …] }
```

- **Authenticated and org-scoped. NOT public — this was corrected 2026-09-11.** The first draft of
  this spec made it anonymous over PUBLIC rows, reasoning that the caller is a browser. That is
  wrong: the vault's read path is `anon → PUBLIC only`, `authenticated → PUBLIC + the caller's own
  org's PRIVATE rows`, and a great deal of the bank is PRIVATE (the CDS English corpus, practice
  content behind entitlements). An anonymous endpoint returns **nothing** for those, with no error —
  the hydrate would silently do nothing for exactly the papers that matter, the same silent-empty
  failure as the discarded `.in()` error. It also cannot serve a second institute at all.
- **Therefore the tracker calls it SERVER-side**, folded into an existing endpoint via a `kind`
  discriminator (12/12 functions — no new file). The key never reaches a browser bundle, where it
  would not be a key. CORS stops being a consideration entirely.
- **The key identifies the INSTITUTE.** The vault resolves key → org and scopes the read to that
  org's rows plus public ones. One key per tracker deployment; see *Multi-institute* below.
- **Cap at 100 ids per request**, and answer an over-cap request with a `400`, never a silent
  truncation. The vault's known `.in()` failure was **833 ids ≈ 31 kB of URL**, and a `/guide`
  page still passes **488 ids (~18 kB)** in one call while discarding the error on failure — it
  renders an empty stats map with no signal. Cap it here rather than inherit that.
- **`missing` is REQUIRED and must never be silently dropped.** It carries **TWO causes, and they
  are indistinguishable on purpose** (sharpened by the vault session, 2026-09-11):
  1. **The id names no row.** A stem repair in the vault is a delete-and-re-commit (`content_hash`
     covers the stem), which **mints a new uuid** — so a tracker exam can hold a dead id through
     nobody's error.
  2. **The id names another institute's PRIVATE row.** Same reason an unknown secret returns the
     same `401` as no secret: the response must not confirm that a question exists but isn't yours.

  Inert while one org owns the bank; live at institute #2. **So no tracker-side message may claim a
  question was repaired** — an operator would hunt for a repair that never happened. Say "not
  available from the bank" and show the id.
- Reuse `queryQuestionsByIds` — it already applies RLS with the same client.

### Tracker-side rules for hydration

- **Hydrate on an explicit action, store the result. Never fetch at render.** Two triggers: at
  upload, and a faculty "Refresh from bank" that shows a diff first. Fetching at render would make
  a past paper change under a student because someone edited the bank — the same class of bug as
  retiming a timetable slot and rewriting 490 historical absences.
- **First cut fills only what is ABSENT** (images, and anything the sheet left blank). A field that
  *differs* is reported, not applied, until faculty confirm it. The stored text stays the record of
  what the student actually sat.
- **Fail soft.** Bank unreachable → keep the sheet's text and carry on. Hydration is an enrichment,
  never a precondition for filing an exam.

---

## 2. Paper push (vault → tracker) — the tags file disappears

Build the paper in the vault → push → the exam exists in the tracker **with diagrams** → conduct it
→ upload only the Evalbee results. No tags file for vault-built papers.

**Host it on the existing `POST /api/quiz-import`** behind a `kind` discriminator. The tracker is at
**12/12 Vercel Hobby functions** and a 13th file fails the build; folding a flow into an existing
endpoint is the established pattern (`send-attendance-alerts` hosts `lecture` + `hostel`). The path
name becomes a slight misnomer — accept it, or rename the file *and* the vault's
`NDA_TRACKER_IMPORT_URL` in one coordinated change. Auth is the existing `QUIZ_IMPORT_SECRET` Bearer,
which is fine here because the caller is a CLI, not a browser.

```
POST /api/quiz-import     Authorization: Bearer <QUIZ_IMPORT_SECRET>
{
  "kind": "paper",
  "paperId": "<vault papers.id>",
  "title": "NDA Mock 7",
  "subject": "Maths",
  "questions": [ { "q": 1, …shape… }, … ]
}
```

- **Deliberately NOT sent:** batch, date, marking scheme. Those are tracker-side facts the vault
  does not know. The paper lands as a **draft exam** faculty complete by hand — the same model the
  quiz push already uses, and the reason nothing goes live through this endpoint.
- **`(paperId, sittingNo)` is the idempotency key** — NOT `paperId` alone, which was the original
  spec and is superseded. Re-pushing an edited paper UPDATES that sitting's exam rather than
  duplicating it; a second CONDUCT is a new sitting and therefore a new exam.
- **`sittingNo` is absent or 1 for the first conduct, and SITTING 1 KEEPS THE UNSUFFIXED ID**
  (`exam_vault_<paperId>`); sitting N>1 is `exam_vault_<paperId>_s<N>`. Nine drafts were live on the
  old scheme when this landed — suffixing them would have orphaned every one.
- **A re-push MUST NOT rewrite an exam that already has results.** Refuse it (`409`) with the exam
  named. Students sat those questions; silently swapping them rewrites history and invalidates every
  per-question analytic already computed. Same guard as the quiz delete, which refuses to remove a
  published quiz because attempts may exist. The refusal now carries **`code: 'has_results'`** so the
  vault can offer a new sitting instead of presenting a dead end.

### Why sittings exist — one paper is regularly conducted more than once

Batch A on Monday, batch B on Thursday. Each conduct owns its own date, batch and result set, and
none of those can be shared, so each needs its own exam. Under the original `paperId` key the second
conduct was unreachable: it upserted the first exam and, once that had results, was refused outright.

**The vault's storage already assumed the opposite.** `question_item_stats` is grained per
(question, source, `source_ref` = *this* exam id) precisely so two sittings stay separable, and
`cohort_label` is comma-separated because one sitting often runs for several batches at once. Only
the push key disagreed.

**Pooling two conducts into one exam is not an acceptable workaround.** It collapses them into a
single statistics row that can never be separated again — and that has already mattered: on one
integration question the two batches read *0 correct of 10* against *2 of 20 with no mismatches*,
which is what revealed one sitting had been graded against the wrong key. Pooled it would have read
as one merely difficult question.

**The vault must distinguish sittings in the TITLE, because nothing here can.** `ReuploadResultsModal`
edits date, marking, subject, batch and branch — **not `name`** — and every push overwrites `name`
from the vault. Two sittings would otherwise be two rows with the same name, the same (push-date)
date and both `batch` null, indistinguishable at exactly the moment faculty must pick one to file
results into. The vault sends either a teacher-typed label (`NDA Mock 7 — Batch B`) or the fallback
`NDA Mock 7 (sitting 2)`.

**The vault asks whenever a sitting EXISTS, not when one has results** — and that is forced rather
than chosen. This app cannot know a conduct happened until the Evalbee sheet arrives days later:
`date` defaults to the push date and `batch` is only set at results upload. Results are therefore
the sole real signal and they LAG the conduct, so keying on them would leave a window in which a
push silently overwrites an exam students had already sat.
- **Deleting a paper in the vault must not delete a tracker exam that has results** — mirror the
  quiz-delete status filter (a no-op rather than a destructive cascade).
- Q-number parity is already guaranteed: `buildTagRows` and the docx builder walk the same
  `groupBySet` loop, so `q` matches the printed paper and the Evalbee sheet by construction. Keep
  the push on that same loop.

### Two prerequisites on the tracker side

- **The push MUST write `students: []` explicitly.** `ReuploadResultsModal.jsx:18` reads
  `exam.students.length` unguarded, so an exam created without the key crashes that modal — at
  precisely the moment faculty are trying to file results. Add the guard there too; do both, not
  either.
- **Surface a bank-key vs Evalbee-key disagreement instead of swallowing it.** That modal currently
  lets the results file's `Q N Key` overwrite the stored answer **silently**, which was fine when the
  stored answer came from a hand-typed sheet. With a bank-sourced key it is two independent,
  high-confidence sources disagreeing — a real second opinion, and one of them is wrong. Show it the
  way `KeyMismatchPanel` already does on the wizard path.

### To verify before building the push

- How a **zero-result exam** renders on the Exams page and in analytics. The row mapper reads
  `exam.students || []` so the shape is representable, but no surface has been checked against it.
- That "Update Results" (`ReuploadResultsModal`) cleanly attaches Evalbee output to an exam that was
  created empty — that's the whole second half of the flow.

---

## 3. Question paper in, tags back (tracker → vault → tracker), 2026-12-27

For an exam that has **no tags file**: an admin attaches the printed question paper (one PDF, one
Word `.docx`, or photos of the pages, in page order) in the Add Exam wizard or with **📄 Attach
paper** on the Exams page, and picks the vault exam it belongs to (`src/lib/examPaper/bankExams.js`).
The owner pulls waiting papers into the vault now and then, the vault reads each into its bank and
sends the tags back, as if a tags Excel had been uploaded. Later this can run on a schedule; the
queue call below is already that API.

**Storage.** Private bucket `exam-papers`, files at `<examId>/01.pdf`, `02.jpg` … One row per exam in
`exam_paper_requests` (status `waiting` → `pulled` → `tagged`). The browser may write only while
`waiting`; the RLS policies enforce it, so a stale tab cannot swap a paper the vault is reading.

All three kinds sit on `POST /api/quiz-import` (12/12 Hobby functions) and authenticate on
`VAULT_SYNC_SECRET`, the same per-institute secret as the paper push.

```
{ "kind": "qp-queue" }
→ 200 { ok, papers: [ { examId, name, date, subject, marking, bankExam, questionCount,
                        answerKey: { "1": "A", … }, files: [ { path, name, type, size, url } ],
                        uploadedBy, uploadedAt } ],
        skipped: [ { examId, reason } ] }

{ "kind": "qp-pulled", "examId": "...", "vaultPaperId": "..." }   → 200 | 404 (no waiting request)

{ "kind": "qp-tags", "examId": "...", "vaultPaperId": "...", "questions": [ { "q": 1, …shape… } ] }
→ 200 { ok, firstSend, questionCount, mismatches: [ { q, tracker, vault } ], differences: [ { q, field } ] }
→ 409 { code: "count_mismatch" | "not_mcq" }   nothing written
→ 404 the exam has no attached paper
```

- **`url`s live 10 minutes.** The vault copies each file into its own Storage straight away (the
  owner keeps every paper there for reference) and only then sends `qp-pulled`.
- **`answerKey` is Evalbee's key** (the exam's stored `answer`s). The vault must keep it away from
  whoever derives answers blind, and compare only afterwards.
- **The tags use the one question shape** (section "The shape"), keyed by printed `q`. The tracker
  merges with `mergePaperTags` (`src/lib/examPaper/mergeTags.js`):
  - question numbers must match the exam exactly, or nothing is written;
  - the **answer is never replaced**: Evalbee graded the students. A different vault answer is a
    `mismatch`, stored on the request and shown on the exam card;
  - the **first** send replaces `chapter`/`subtopic`/`subject` (the wizard filled placeholders:
    the subject's first chapter, subtopic "General"); every other field, and everything on a later
    send, is filled only when empty, and a value that differs is reported, never applied;
  - `exam_results` is never touched.

## 4. Written tests graded by PYQ Vault (tracker → vault → tracker), 2026-12-27

A teacher (for their own subject and batch, on their day page) or an admin (on the Exams page)
uploads a written test: the question paper (PDF, Word `.docx` or photos) and each student's answer
sheet (PDF or photos, in page order), or a tick for absent. **The upload is saved as it goes
(2026-12-28):** the details and paper make an `uploading` draft, each sheet and each absence is
saved the moment it is picked (pages are added in several goes, numbered past the highest saved
page, and removed one at a time; `files` order is page order), and the card's *Continue upload*
reopens the draft another day.

**Several batches (2026-12-30).** Batches that wrote the same paper can be one test: `batch` holds
them comma-joined (`"NDA A, NDA B"`), the way every exam does, so the queue's `batch` may name more
than one. There is still one paper, one scheme, one date and one Drive link.

**Graded in parts (2026-12-28).** *Send* takes every uploaded sheet not sent yet as a **round**
(`written_test_rounds`, made by `written_test_send`); the rest can be uploaded and sent later as
another round, so the vault never sees a half-uploaded sheet and a teacher never waits for the last
student. The vault grades each round with its grading lane (`scripts/grading/` there): the FIRST
round draws the marking scheme off the paper, and every later round is graded against that same
scheme (the queue hands it over; `written_test_save_report` refuses a later round whose questions,
marks or choices differ). The teacher checks every question as rounds come back: **accept**, or
**change** the marks with a comment that goes to PYQ Vault only (`teacher_comment`, never shown to
a student) and an optional note the student sees. **Publish** (`written_test_publish`) records the
written exam (`exam_<testId>`, no parent messages) and opens the students' reports, after a confirm
naming the batch's students with no sheet, who are recorded absent. A late sheet can be added
after publishing, graded as its own round, and **published again** (the exam is rewritten with
every published sheet). **Send back** (before the first publish, with no round at the vault) is a
round of every sent sheet with a reason, graded afresh with a new scheme. The student portal shows
a sheet's full report (final marks, reasons, the teacher's note, the marked pages with the final
score on each) once that sheet is published (`written_test_sheets.published_at`).

**Storage.** Private bucket `written-tests`: `<testId>/paper/01.pdf`, `<testId>/sheets/<lwsId>/01.jpg`,
`<testId>/marked/<lwsId>/01.jpg`. Test status `uploading` (nothing sent) → `open` (sent; rounds
come back, the teacher reviews) → `approved` (published at least once; late rounds may follow).
Round status `waiting` → `pulled` → `graded`. A sent sheet is frozen: neither the teacher nor the
storage policy can change its pages. Sheets and marked pages are deleted
`GRADED_KEEP_DAYS` (600) after approval by `npm run grading:purge`; the marks stay.

Every kind sits on `POST /api/quiz-import` (`api/_writtenTests.js`) and authenticates on
`VAULT_SYNC_SECRET`.

```
{ "kind": "wt-queue" }                       one entry per round waiting (a send-back round too)
→ 200 { ok, tests: [ { testId, round, name, date, subject, batch, maxMarks,
                       status: "waiting" | "returned", sentBackReason,
                       scheme,          // the scheme to grade against; null on the first round and a send-back
                       createdBy, paper: [ { path, name, type, size, url } ],
                       sheets: [ { lwsId, files: [ …same… ] } ],   // this round's sheets only
                       absent: [ lwsId ] } ],
        skipped: [ { testId, round, reason } ] }

{ "kind": "wt-pulled", "testId": "...", "round": 1 }   → 200 { ok, testId, round } | 404 (not waiting)

{ "kind": "wt-upload-urls", "testId": "...", "round": 1, "pages": { "<lwsId>": 3 } }
→ 200 { ok, uploads: { "<lwsId>": [ { page, path, token, signedUrl } ] } }   one per marked page
→ 400 a student not in this round · 409 the round is not pulled

{ "kind": "wt-report", "testId": "...", "round": 1,
  "scheme": { "questions": [ { label, maxMarks, answer } ], "choices": [ { numbers: [label], attempt } ] },
  "sheets": [ { lwsId, status: "graded", wentWell, nextSteps, markedPages,
                grades: [ { label, outcome, awarded, earned, missing, cause, topic, checkThis } ],
                marks:  [ { page, label, kind, x, y, w, h, text, to: { x, y } } ] }
            | { lwsId, status: "unreadable", reason } ] }
→ 200 { ok, testId, round, graded, unreadable }
→ 422 { errors }   the report fails the check (it must cover exactly this round's sheets), or a
                   marked page is not in storage; nothing written
→ 500             the database refused it, e.g. a later round with a different scheme
```

- **`url`s live 10 minutes** (the vault copies the files at once); upload URLs live 2 hours
  (Supabase's fixed lifetime for `createSignedUploadUrl`).
- **Marked pages carry no score.** The vault draws ticks, crosses, circles and notes into each page
  image; a `score` mark is only a position, and the tracker prints the FINAL marks there, so a
  teacher's change shows on the page without redrawing it.
- **The scheme must add up to the test's max marks** (an "attempt any N" group counts its best N),
  and every question in it gets a grade on every graded sheet. `outcome` is `scored`,
  `not_attempted` or `not_counted` (the alternative of an OR pair the student did not choose).
- An **unreadable** sheet asks the teacher for a typed total.
- A report replaces any earlier grades of that round's sheets only; other rounds are untouched.
  On a later round send the `scheme` the queue gave, unchanged (an `answer` may be reworded; labels,
  marks and choices may not).

**Feedback for the vault.** What teachers changed is how the grader improves:

```
{ "kind": "wt-feedback" }   published tests not yet acknowledged; a test comes again, whole,
                            after each publish (key it by testId + publishedAt, dedupe the rows)
→ 200 { ok, feedback: [ { testId, name, date, subject, maxMarks, scheme, approvedAt, publishedAt, approvedBy, reviewed,
                          changes: [ { lwsId, label, maxMarks, aiOutcome, aiAwarded, outcome, awarded, earned,
                                       missing, cause, topic, checkThis, comment, studentNote } ],
                          flaggedAccepted: [ { lwsId, label, awarded, checkThis, comment } ],
                          typedTotals: [ { lwsId, reason, total, comment } ] } ] }

{ "kind": "wt-feedback-ack", "testIds": ["..."] }   → 200 { ok, acknowledged: [testId] }
```

**One Google Drive folder for the class (2026-12-30).** Instead of uploading sheets one by
one, the teacher pastes the link of a Drive folder holding every photo, one student after another in
page order. PYQ Vault opens it and sorts the photos by student. Only the link crosses. The sorted
photos come back with `npm run written:drive-sheets -- --test=<id> --dir=<folder of LWS ID folders>`
(dry run; `--apply`), run here: it files them as those students' sheets and starts the round
(`--pulled` with it also marks the link picked up). From there it is an ordinary round: pulled,
graded, reviewed and published as above. Books that come later are filed the same way, as a later
round. A book whose student cannot be named is left out and asked about. No student names are sent.

Photos may be added to the folder later: *I've added more photos* sends the same link again, which
clears `drive_pulled_at`, so the test is back in `wt-drive-queue`. A link seen before therefore means
"look for new files", and the vault must skip the Drive files it has already sorted.

```
{ "kind": "wt-drive-queue" }   links not picked up yet
→ 200 { ok, tests: [ { testId, name, date, subject, batch, maxMarks, createdBy, driveLink, sentAt } ] }

{ "kind": "wt-drive-pulled", "testId": "...", "driveLink": "..." }
→ 200 { ok, testId } | 404 (not waiting, or the teacher has changed the link)
```

## Sequencing

1. **by-ids first.** Smaller, forces the payload shape into the open, and immediately fixes diagrams
   on exams already filed.
2. **Paper push second**, reusing that shape.

Hydrate does not become redundant once push exists: it serves exams already in the tracker,
refresh-after-correction, and any paper that did not originate in the vault.

---

## Multi-institute

**Decided 2026-09-11: every institute gets its OWN tracker deployment** (one codebase, N Vercel
projects, N Supabase projects — never a fork). PYQ Vault stays ONE multi-tenant app; only the
trackers multiply. The shared-DB tracker rebuild is a stated direction but is **not** built — see
memory `project_multi_tenancy.md` for the estimate and the break-even.

- **The vault holds a per-org sync target** — `(org_id, tracker_url, shared_secret)` — in a
  service-role-only table (RLS on, no policies: the `platform_admins` pattern). Both directions read
  from it: pushes route to the org's URL, and an inbound hydrate key resolves back to the org.
- **Routing NEVER comes from the payload.** A destination chosen by the caller means one wrong value
  delivers institute B's paper into institute A's tracker. Config only.
- **The shared secret IS the tenant boundary**, in both directions. One per tracker deployment.
- **The Push button is enabled IF AND ONLY IF the org has a sync target configured** — so it is
  **inactive for every other institute** until one is provisioned, and it lights up by itself the day
  one is. Deliberately NOT an allow-list of institute names: the vault already carries a hardcoded
  `DESTINATION_ORG_NAME = "LWS Pune"` in its sync route, and that is the wart this avoids repeating.
  A disabled button must say *why* ("no tracker configured for this institute"), never just sit dead.
- **Org scoping is what keeps LWS's bank private.** Another institute's tracker can only ever hydrate
  its own org's questions plus public ones. That protection already exists in the vault — the job
  here is not to undo it, which an anonymous endpoint would have.

Because the shared-DB rebuild is the eventual direction, prefer choices that survive it: a config
**table** keyed by org rather than env vars, and a secret **per org** rather than one global one.
Both are what a multi-tenant vault would need anyway.
