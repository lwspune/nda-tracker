# Database schema — NDA Maths Tracker

Live schema of the Supabase project `exjnzrrlzcrsoxfoojcq` (production).
Column-level reference. For *how* the app uses this data (load/save paths, dual-path mutations, mode-conditional reads), see `CLAUDE.md` → "Data persistence".

**Last verified:** fee tables (§11) + all RLS policies on 2026-09-10 via `pg_policy` + anon/teacher/admin/superadmin REST probes. Event/quiz/feedback tables (§6–8) on 2026-06-06 via `information_schema` + `pg_constraint`/`pg_policy`. Core 10 tables (§1–5) row counts as of 2026-05-20 — not re-counted since.

---

## At a glance

| Domain | Tables | Rows |
|---|---|---|
| Admin workspace | `faculty_state` (kept for compatibility) | 1 |
| Students | `students`, `student_batches`, `student_batch_moves`, `students_meta` | 281 + 493 + 2 + 1 (moves new 2026-12-20) |
| Activity logs | `student_attendance`, `student_logins`, `attendance_holidays` | 2402 + 193 + 0 (holidays new 2026-10-07) |
| Exams (Phase 5) | `exams`, `exam_results` | 45 + 1636 |
| Insights (Phase 6) | `class_reports`, `student_plans` | 0 + 1 |
| Event logs | `lecture_absences`, `lecture_submissions`, `homework_pending`, `exam_absences`, `integrity_incidents`, `attendance_report_sends` | 125 + 0 + 2 + 876 + 0 + 0 (report sends new 2026-10-23) |
| Hostel (APJ) | `checkpoint_absences`, `leaves`, `checkpoint_confirmations` | 0 + 0 + 0 (new 2026-07-08) |
| Daily Quiz | `quizzes`, `quiz_attempts` | 0 + 0 |
| Homework assignments | `homework_assignments`, `homework_submissions`, `homework_grades`, `homework_hand_references`, `homework_page_marks` (2026-10-16) + Storage buckets `homework-files`, `homework-submissions` | 0 + 0 + 0 + 0 (new 2026-10-12; references 2026-10-13) |
| Teacher feedback | `teacher_feedback` (superadmin-RLS) | 499 |
| Calendar sync | `teacher_calendar_blocks` (service-role-RLS) | 165 |
| Mentorship | `mentor_assignments`, `mentor_nudges` | 86 + 0 |
| **Fees (superadmin-only)** | `student_fee_plans`, `fee_installments`, `fee_payments` · `fee_imports`, `fee_dues`, `fee_reminders`, `fee_call_notes` | 0 + 0 + 0 (2026-09-10) · reminders tables new 2026-12-16 |
| **Teachers page (superadmin + own row)** | `teacher_attendance`, `teacher_attendance_pulls`, `teacher_eis_links`, `teacher_leaves` | 45 + 6 + 6 + 0 (new 2026-12-08) |
| **Other staff (superadmin-only)** | `staff_members`, `staff_attendance`, `staff_attendance_pulls` | new 2026-12-19, §12b |
| **Staff register (superadmin-only)** | `staff_people`, `staff_roles` | 31 + 5 (new 2026-12-21, §12c) |

48 tables (live count, 2026-12-21). All RLS-enabled except `student_logins` — see warning below. **Role-restricted policies:** `teacher_feedback` **and the three fee tables** (superadmin-only, read+write — keyed on `app_metadata.role`, never the self-editable `user_metadata`, since 2026-09-10) plus `faculty_state` (**writes** denied to `role='teacher'`, reads open — 2026-07-27), plus the **Teachers page** tables (superadmin reads all, a teacher reads only their own rows; no browser writes — 2026-12-08, §12). `teacher_calendar_blocks` has no public policy (service-role only).

---

## 1. Admin workspace

### `faculty_state` — single-row JSONB blob

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | int4 PK | `1`, CHECK `id=1` | Sentinel — only one row ever exists |
| `data` | jsonb | nullable | Holds syllabus, timetable, costs, etc. |
| `updated_at` | timestamptz | `now()` | |

**Stripped from `data`:** `exams` (Phase 5), `savedInsights` (Phase 6). Re-introducing either field would double-write and drift from the normalised tables.

**Teacher-record permission flags are dead (2026-12-21).** `timetableTeachers[]` records may still carry `hostelAccess`, `timetableAccess`, `reportsAccess`, `resultsAccess`, `attendanceLogsAccess`, `feesAccess`. Nothing reads them: they were copied once into the staff register (role + extras, §12c), and every check now asks `staff_has_permission(key)`. A cleanup may strip them from the blob; until then, switching one on does nothing.

**`public.save_timetable(p_patch jsonb, p_known_version timestamptz) → timestamptz`** (2026-10-08). `SECURITY DEFINER`, `search_path=''`, `EXECUTE` granted to `authenticated` only. The only path by which a teacher can write to this row.
- **Who:** a `role='teacher'` caller for whom `staff_has_permission('timetable')` is true (their role or extras in the staff register, §12c; until 2026-12-21 it read `timetableAccess` on the teacher record).
- **What:** merges `p_patch` into `data`. Keys are limited to `timetables`, `timetableMappings` and `examSchedules`.
- **Returns:** the new `updated_at`; the unchanged one for a no-op; **NULL** when `p_known_version` doesn't match (lost race).
- **Raises:** `42501` when the caller isn't permitted. `22023` for a change it refuses: a key outside the list, a timetable added, removed, renamed or re-branched, or an existing slot retimed or deleted.

**Inside `data`:** `syllabusPrograms`, `syllabusBatches`, `syllabusBatchBranches`, `batchProgramAssignments`, `batchSyllabusProgress`, `batchChapterTimelines`, `timetableTeachers`, `timetableMappings`, `timetables`, `examSchedules`, `whatsappSendHistory`, `studentProfiles` (cached — overwritten on load by `loadStudentsFromSupabase()`), `ndaFreqBySubject`, `ndaMarksBySubject`, `lastDeployedAt`.

---

## 2. Students

### `students` — core profile

| Column | Type | Default | Notes |
|---|---|---|---|
| `lws_id` | text PK | — | e.g. `LWS-129` |
| `canonical_name` | text | — | Primary display name |
| `mobile` | text | `''` | Used for student-login auth |
| `dob` | text | `''` | XLS-imported, kept as text |
| `gender` | text | `''` | |
| `email` | text | `''` | |
| `eis_reg_no` | text | `''` | EIS registration number (external). **Unique when non-blank** (`students_eis_reg_no_unique`, partial index, 2026-11-23); blank may repeat |
| `registration_date` | text | `''` | YYYY-MM-DD; gates `regDate` analytics |
| `branch` | text | `''` | LWS / APJSCH / ... |
| `account_status` | text | `''` | Active / Quit / ... — display-only |
| `coming_status` | text | `''` | Attending / not |
| `quit_date` | text | `''` | |
| `name_variants` | text[] | `'{}'` | Alternate spellings appearing on exam papers |
| `evalbee_roll_nos` | text[] | `'{}'` | |
| `match_signatures` | text[] | `'{}'` | For dedup |
| `parent_mobiles` | text[] | `'{}'` | Receivers for WhatsApp results |
| `updated_at` | timestamptz | `now()` | |
| `residential` | boolean | `true` | `false` = day-scholar; excluded from hostel/mess attendance. Not a cohort boundary (true for nearly everyone) |
| `added_by` | text NOT NULL | `''` | Staff member who added the student, **set from EIS's "Added By"** by `npm run eis:check` on every "update data" run (2026-12-16), through the owner's rule `addedByName`: Om Prakash or Chaitanya Takale → `Chaitanya Takale`, every other name → `Ravi Nagpurkar`. Never typed in the tracker (its admin login is shared and names no person); a blank in EIS never clears it. Blank = unknown. Faculty-only: `api/student-login.js` selects a fixed column list without it |

**FKs in:** `student_batches`, `student_attendance`, `student_logins`, `student_plans`, `student_fee_plans`, `fee_payments`.

**`fees` jsonb was DROPPED 2026-09-10.** It held an all-`null` 8-key skeleton on 126 of 329 rows and a real value on **none** of them — it was mapped from the Student Search List's fee columns and then never wired up. It is not coming back: `loadExistingStudents` reads this table with `select('*')` in **every teacher session**, so any fee column here is fee data in every teacher's browser. Fee data lives in §11, behind a superadmin policy. `mergeStudents` and `mergeStudentRecords` have tests asserting they never put a `fees` key on a student record.

**Import matching:** the student-import flow (`mergeStudents` in `src/lib/merge/mergeLogic.js`) tries `eis_reg_no` first, falls back to `mobile` (unique-hit only), then to `canonical_name` + `branch` (both non-empty, unique-hit only). Blank-EIS rows that find no match are skipped — never inserted as new — so the canonical identifier contract is preserved. See the import section in [`CLAUDE.md`](./CLAUDE.md).

**Adding one student by hand — `add_student(p_student jsonb) → lws_id` (2026-11-23).** Students → ➕ Add Student calls this function; it is the only path that inserts a single student. It mints the next `LWS-<n>` under a transaction-scoped advisory lock and **inserts** (never upserts), writing the student and their `student_batches` rows in one transaction. `SECURITY INVOKER`, so `faculty_rw` RLS applies; refuses `app_metadata.role = 'teacher'` (42501). Re-checks the form's rules as the boundary (22023): name; 10-digit mobile and parent mobiles; branch in `faculty_state.branches`; batches in `syllabusBatches` and of that branch (`syllabusBatchBranches`); real `registration_date` and `dob`. A repeated non-blank EIS raises 23505 naming the holder. `name_variants` and `match_signatures` are derived server-side in the import's shape, so a later Excel import matches the student (by EIS, else by mobile, filling the EIS in). **EIS is optional here, mobile is required** — the opposite of the import's skip rule, on purpose: a walk-in is added before the office issues an EIS. Form rules: `src/lib/students/newStudent.js`. Behaviour check (rolls back, changes nothing): `supabase/tests/add_student.sql`. The Excel import still mints ids client-side — see `SUGGESTIONS.md` 2026-11-23.

### `student_batches` — many-to-many junction

| Column | Type | Notes |
|---|---|---|
| `lws_id` | text | FK → `students(lws_id)` |
| `batch_name` | text | |
| **PK** | `(lws_id, batch_name)` | Renames require DELETE + INSERT (cannot UPDATE PK) |

No join date here on purpose: the import's bulk save, batch rename, merge and the Students page editor delete and re-insert a student's rows. Join dates live in `student_batch_moves`.

### `student_batch_moves` — when a student joined a batch they moved into (2026-12-20)

Bounds the student's missed papers (practice set, GAT error set, student portal): a paper counts as missed only on or after the latest `joined_on` for that batch. No row = in the batch since registration, which `registration_date` bounds. Migration `20261220100000`; behaviour check `supabase/tests/student_batch_moves.sql`.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint identity PK | |
| `lws_id` | text | FK → `students(lws_id)` ON DELETE CASCADE |
| `batch_name` | text | the batch joined; renamed with the batch (`cascadeBatchRenameToSupabase`) |
| `joined_on` | date | default today in IST |
| `left_batches` | text[] | batches dropped in the same move |
| `from_branch` / `to_branch` | text | |
| `source` | text | CHECK `eis` (daily check) · `editor` (Students page) · `bulk` (Bulk assign) · `backfill` |

**RLS:** authenticated read; insert/update for any authenticated user **except** `app_metadata.role = 'teacher'`. **Writers:** `move_student_batch(p_lws_id, p_from_branch, p_to_branch, p_leave, p_join, p_joined_on) → boolean` (service role only; the daily `eis:check`) sets the branch, swaps the batches and logs the join in one transaction, returning false and changing nothing when the student's branch or batches are no longer what the check read, and refusing a batch that is not on the target branch; the Students page editor and Bulk assign insert a row when they add a batch to a student who already held one (a first batch is not a move).

### `students_meta` — single-row config

| Column | Type | Default |
|---|---|---|
| `id` | int4 PK, CHECK `id=1` | `1` |
| `version` | int4 | `1` |
| `last_updated` | text | `''` |
| `total_students` | int4 | `0` |
| `exam_tags` | jsonb | `'{}'` |
| `rejected_pairs` | jsonb | `'[]'` |

---

## 3. Activity logs

### `student_attendance` — per-day P/A records

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | int4 PK (serial) | nextval | |
| `lws_id` | text | — | FK → `students(lws_id)` |
| `date` | text | — | `YYYY-MM-DD` (the XLS header's `DD-MM-YYYY` is converted on import; re-checked against live rows 2026-10-07) |
| `status` | text | `''` | `P` / `A` from the XLS import or the nightly punch file (since 2026-10-30), `L` from late-marking (`-` cells are not stored). Both files write through `saveAttendanceRecords`, which never overwrites an `L` |
| `in_time` | time | NULL | The day's **first** punch, from the punch file (since 2026-11-23). NULL when absent, not punched, from the XLS import, or saved before then. On a Late-marked day the punch upload writes only `in_time`/`out_time` (scoped `status='L'`), keeping the `L` |
| `out_time` | time | NULL | The day's **last** punch. NULL after a single swipe ("Not punched out"). CHECK `student_attendance_out_after_in`: an out time needs an in time and is later than it |
| **UNIQUE** | `(lws_id, date)` | | Upsert conflict target |

Original schema had `batch` + `eis_reg_no`; dropped 2026-05-07. UNIQUE was `(lws_id, date, batch)` originally.

**The register marks every student `A` on a holiday.** Rows on a student's day off are never deleted — every reader skips them via `src/lib/holidays.js` (see `attendance_holidays` below).

### `attendance_holidays` — days with no class, per branch/batch (2026-10-07)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `name` | text | — | NOT NULL, CHECK non-blank |
| `from_date` | date | — | NOT NULL |
| `to_date` | date | — | NOT NULL, CHECK `to_date >= from_date` and `to_date - from_date <= 92` (year-typo guard) |
| `branch` | text | — | NOT NULL, CHECK non-blank. Free text, no FK — branches live in `faculty_state` |
| `batch_names` | text[] | `'{}'` | Empty = the whole branch. CHECK no blank element |
| `created_by` | text | — | Admin email |
| `created_at` | timestamptz | `now()` | |

One row per branch: a holiday ticked for both branches is two rows. A holiday covers a student when it is for their `branch` and either the whole branch or **every** batch they are in. **Sundays are off by rule in code and are never stored here.** Index on `(branch, from_date, to_date)`. Edited in Attendance → Holidays (admin).

### `student_logins` — login audit (⚠️ RLS DISABLED)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | bigint PK (identity) | — | |
| `lws_id` | text | — | FK → `students(lws_id)` |
| `logged_in_at` | timestamptz | `now()` | |

Index: `(lws_id, logged_in_at DESC)`.
Written fire-and-forget by `api/student-login.js`. Read by `StudentView` (admin/teacher only).

---

## 3b. Hostel & mess (APJ boarders, Phase 1 — 2026-07-08)

Boarder attendance across hostel roll + mess meals. **Exception-capture model**, mirroring `lecture_absences`: a row = a deviation from present; no row = present. Scoped to `branch='APJ'`. Admin-only writes. Slices: `checkpointSlice.js` + `leavesSlice.js`; the daily chain aggregator is `src/lib/analytics/chain.js`. UI: the **Hostel & Mess** tab in `src/pages/Attendance/`. See [`FLOWS.md`](./FLOWS.md) → "Hostel & Mess".

### `checkpoint_absences` — hostel/mess exception rows

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text | — | FK → `students(lws_id)` |
| `date` | text | — | **`DD-MM-YYYY`** — the hostel subsystem's format, written by `HostelTab` / `HostelAttendancePage` / `send-attendance-alerts`. Deliberately **unlike** `student_attendance` and `lecture_absences`, which are `YYYY-MM-DD`. See the date-format invariant below. |
| `checkpoint` | text | — | `hostel_am` / `breakfast` / `lunch` / `dinner` / `hostel_pm` |
| `status` | text | `'absent'` | `absent` / `sick` / `outpass` (`leave` lives in `leaves`) |
| `note` | text | nullable | |
| `created_by` | text | nullable | admin email |
| `created_at` | timestamptz | `now()` | |
| **UNIQUE** | `(lws_id, date, checkpoint)` | | delete-then-insert per (date, checkpoint) card |

Index: `(date)`, `(lws_id)`. The `class` checkpoint in the chain view is **derived** from `student_attendance`, never stored here.

> **⚠ Date-format invariant (fixed 2026-07-27).** The hostel subsystem stores **`DD-MM-YYYY`** (`checkpoint_absences`, `checkpoint_confirmations`, both UIs, the alert endpoint). Every other dated table stores **`YYYY-MM-DD`**. So any hostel code path that reads `student_attendance` **must convert** (`dmyToIso`) — `HostelTab.loadDay` and `send-attendance-alerts`'s attendance query both do. They previously did not, so the query matched nothing and the chain's derived `class` checkpoint silently fell back to its default (`present`) for **every boarder on every date**, in both the board and the warden alert. Regression tests: `HostelTab.test.jsx` "date format per table" and `send-hostel-alert.test.js` "date format per table". A handful of legacy rows written by a `reconciliation:mess-register` script are stored ISO and are therefore invisible to the UI — 10 rows from one breakfast, left as-is.

### `leaves` — leave / out-pass (the honesty mechanism)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text | — | FK → `students(lws_id)` |
| `from_ts` | timestamptz | — | leave start |
| `to_ts` | timestamptz | **nullable** | leave end. **NULL = open-ended** ("still out, until closed") — persist-until-return model (2026-07-11) |
| `type` | text | `'leave'` | `leave` / `outpass` / `medical` |
| `reason` | text | nullable | |
| `approved_by` | text | nullable | admin email |
| `created_at` | timestamptz | `now()` | |

An active leave overlapping a day explains **every** checkpoint that day (day-granular; `resolveOnLeave` does the overlap test). An **open-ended** leave (`to_ts NULL`) covers every day at/after `from_ts` until closed. **Load-bearing:** both leave readers — `leavesSlice.getActiveLeaves` and `api/send-attendance-alerts.js` — must query `.or('to_ts.is.null,to_ts.gte.<dayStart>')` and map `to_ts null → toMs null` for `resolveOnLeave`; a plain `.gte('to_ts', …)` silently drops open leaves and flags their boarders as unexplained. Close a leave with `leavesSlice.endLeave(id, toTs)` (stamps `to_ts` — the boarder returned); the Hostel tab's **On Leave** panel surfaces open leaves with a days-out counter and flags any out ≥3 days as stale. Index: `(lws_id)`, `(from_ts, to_ts)`.

### `checkpoint_confirmations` — roll reconciliation gate + meal filing record

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `date` | text | — | `DD-MM-YYYY` |
| `checkpoint` | text | — | any of the five: `hostel_am` / `breakfast` / `lunch` / `dinner` / `hostel_pm` |
| `branch` | text | `'APJ'` | |
| `kind` | text | `'roll'` | **(2026-07-28)** `roll` = headcount reconciliation (counts required) · `meal` = filed-vs-silent record only (counts NULL). CHECK-constrained. |
| `expected_count` / `exception_count` / `confirmed_present` | int | nullable | reconciliation tallies — **NOT NULL for `kind='roll'`**, NULL for meals |
| `reconciled` | boolean | nullable | `confirmed_present == expected − exceptions`; **false = open incident**. NOT NULL for rolls, NULL for meals |
| `confirmed_by` | text | nullable | admin / staff email |
| `confirmed_at` | timestamptz | `now()` | |
| **UNIQUE** | `(date, checkpoint, branch)` | | one confirmation per checkpoint per day (upsert key) |

**Why `kind` rather than plain-nullable counts (2026-07-28):** meals had no filed-vs-silent record at all — an unmarked breakfast and a breakfast where everyone turned up were both zero `checkpoint_absences` rows, the same ambiguity `lecture_submissions` closed for lectures. A meal has no headcount, so the count columns had to become nullable; dropping `NOT NULL` outright would also have let a **roll** be written with no reconciliation, silently defeating the gate. `kind` carries the difference and `checkpoint_confirmations_roll_counts_check` keeps rolls strict. Writers: `confirmRoll` (rolls, `kind='roll'`) and `markCheckpointFiled` (meals, `kind='meal'` — **rejects roll checkpoints by design**).

Also on `students`: **`residential boolean NOT NULL default true`** — the boarder/day-scholar split. Day-scholars are `false`; both the Hostel & Mess board (`HostelTab` roster) and the warden-alert endpoint exclude them (`residential === false` / `.eq('residential', true)`), so they never appear as boarders. New students default to boarder. RLS: all three tables carry `faculty_rw` (`FOR ALL TO authenticated USING(true) WITH CHECK(true)`), matching the sibling attendance tables.

**Warden alert (Phase 2)** adds no table — it's stateless. Recipients live in `faculty_state.data.hostelAlertMobiles[]` (config blob); `api/send-attendance-alerts.js` re-computes the chain server-side and WhatsApps the unexplained list. A persistent "did we alert?" log is deferred.

---

## 4. Exams (Phase 5 normalisation)

### `exams` — exam metadata + questions

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | text PK | — | Legacy timestamp ID like `exam_1778414153509` |
| `name` | text | — | |
| `date` | date | — | (real DATE — unlike `student_attendance.date`) |
| `subject` | text | nullable | `Maths` / `GAT` / `English` / `Geography` / `Chemistry` / `Physics` / null |
| `batch` | text | nullable | Free text — see `getBatchOptions` for resolution |
| `branch` | text | nullable | |
| `marking` | jsonb | `{"correct":4,"wrong":-1}` | `{correct: number, wrong: number}` |
| `questions` | jsonb | `'[]'` | `[{q, chapter, subtopic?, subject?, ...}]` — **empty `[]` for offline exams** |
| `max_marks` | numeric | nullable | Explicit paper ceiling for **offline / manually-recorded** exams (no per-question data). NULL for MCQ exams (max derived as `questions.length × marking.correct`). Readers go through `examMaxMarks(exam)` which prefers `max_marks` when positive. Added 2026-06-09. |
| `created_at` | timestamptz | `now()` | |
| `updated_at` | timestamptz | `now()` | |

**FKs in:** `exam_results` (CASCADE), `class_reports` (SET NULL).

**Offline exams** (questions `[]` + `max_marks` set): total-marks-only records of hand-graded papers. `exam_results` rows carry `total_marks` with `correct/incorrect/not_attempted = 0` and `responses = {}`. They feed %-of-max trends / Toppers via `max_marks`, but per-question analytics (chapter stats, audits, hardest-Q) are intentionally empty — surfaced as an "Offline" notice in the UI, not as zeros.

**`created_by` + `source` (2026-07-28).** `source` is `admin` (default) or `teacher`, CHECK-constrained; `created_by` is the auth session email. Added when teachers gained the ability to create their own offline **Written Quiz** exams from `/school-attendance`. `source='teacher'` drives the parent-facing "Written Quiz" tag (`buildMonthlyReport` sets `writtenQuiz` on the exam row → the PDF renders `Name (Written Quiz)`) and the badge + "by <teacher>" line on the admin Exams page — the office reviews **after**, rather than gating creation. All 116 pre-existing rows were admin-created, so the default needed no backfill. **Both columns must be carried by `buildExamRow` (write) AND the `loadExamsFromSupabase` mapping in `persist.js` (read)** — a column added to only one side silently never round-trips, the same footgun as the `saveToStorage` allow-list.

### `exam_results` — one row per student per exam

| Column | Type | Default | Notes |
|---|---|---|---|
| `exam_id` | text | — | FK → `exams(id)` ON DELETE CASCADE |
| `student_name` | text | — | May match `canonical_name` or `name_variants` |
| `roll_no` | text | `''` | |
| `total_marks` | numeric | `0` | Can be decimal (e.g. `33.36`) |
| `correct` | int4 | `0` | |
| `incorrect` | int4 | `0` | |
| `not_attempted` | int4 | `0` | |
| `responses` | jsonb | `'{}'` | `{ qNum: 1 \| -1 \| 0 }` (correct/wrong/skipped) — Evalbee's verdict |
| `choices` | jsonb | nullable | `{ qNum: 'A'–'Z' \| null }` — the student's chosen letter (null = blank). Additive (2026-06-10); NULL for rows uploaded before capture. Enables re-grading a corrected key (re-grade action not yet built). |
| **PK** | `(exam_id, student_name)` | | |

Reads must paginate with `fetchAllRows()` — 1636+ rows exceeds Supabase's 1000-row default.

### `written_tests` · `written_test_sheets` · `written_test_grades` · `written_test_page_marks` — written tests graded by PYQ Vault (2026-12-27)

A test uploaded for the vault to grade (`written_tests`, one row; `exam_id` is always `exam_<id>`,
written on approval), each student's sheet or absence (`written_test_sheets`, FK `students.lws_id`,
`pages_deleted_at` once the purge removes the scans and marked pages 600 days after approval), each
question's grade (`written_test_grades`: the vault's `ai_outcome`/`ai_awarded` are kept beside the
final `outcome`/`awarded`; `decision` accepted | edited; `teacher_comment` is PRIVATE to us and
never reaches a student, `student_note` does), and the marks drawn on each page
(`written_test_page_marks`). Private bucket `written-tests`. Staff read all; the uploader or an
admin writes only while `uploading`/`waiting`; review goes through `written_test_decide`,
`written_test_set_total`, `written_test_send_back`, `written_test_approve`, and the vault's report
through `written_test_save_report` (service role only). Contract:
[`CROSS_APP_SYNC.md`](./CROSS_APP_SYNC.md) section 4. Migration `20261227120000_written_tests.sql`,
behaviour check `supabase/tests/written_tests.sql`. Its storage policies were fixed by `20261228120000_written_tests_storage_fix.sql`
(a bare `name` inside the `written_tests t` subquery bound to the test's name, so every staff
upload was refused until 2026-12-28; behaviour check `supabase/tests/written_tests_storage.sql`).
**Graded in parts (2026-12-28, `20261228140000_written_test_rounds.sql`, behaviour check
`supabase/tests/written_test_rounds.sql`; it supersedes the status and write rules above):** each
send is a row of `written_test_rounds` (`test_id, round`, status `waiting`→`pulled`→`graded`,
`regrade_reason` on a send-back; read-only to staff, written only by the functions) and each sent
sheet carries its `round`. Test status is `uploading`/`open`/`approved`; `published_at` (test and
sheet) marks what students see. Staff write a sheet only while it is unsent (`round` and
`published_at` null) and the test row only while `uploading`; storage follows the same rule through
`written_test_file_writable(path)`. Functions: `written_test_send`, `written_test_save_report(test,
round, scheme, sheets)`, `written_test_decide`, `written_test_set_total`, `written_test_send_back`
(returns the round), `written_test_publish(test, absent)`; `written_test_approve` is gone.
**Google Drive link (2026-12-30, `20261230120000_written_test_drive_link.sql`, behaviour check
`supabase/tests/written_test_drive_link.sql`):** `written_tests.drive_link` (one clean folder address,
CHECKed), `drive_link_at`/`drive_link_by`, and `drive_pulled_at` once PYQ Vault has it. Written by
`written_test_set_drive_link(test, link)`; null takes back a link not picked up yet.
**Several batches (2026-12-30, `20261230150000_written_test_batches.sql`):** `written_tests.batch` may
hold several batch names comma-joined, like `exams.batch`; its check allows 400 characters (was 120).

### `exam_paper_requests` — a question paper attached for PYQ Vault to read (2026-12-27)

One row per exam that was uploaded without a tags file and had its printed paper attached instead.
Files live in the private Storage bucket `exam-papers` at `<exam_id>/01.pdf` …. Contract:
[`CROSS_APP_SYNC.md`](./CROSS_APP_SYNC.md) section 3. Migration `20261227100000_exam_paper_requests.sql`,
behaviour check `supabase/tests/exam_paper_requests.sql`.

| Column | Type | Default | Notes |
|---|---|---|---|
| `exam_id` | text | — | PK. **No FK** to `exams`: the wizard writes the exam in the background, so the request can land first; the vault's queue skips a request whose exam is missing |
| `bank_exam` | text | — | the PYQ Vault exam slug (`nda`, `cbse-10` …) |
| `files` | jsonb | — | `[{ path, name, type, size }]` in page order, 1-30 |
| `status` | text | `'waiting'` | `waiting` → `pulled` (vault has a copy) → `tagged` |
| `uploaded_by` | text | nullable | the admin's email |
| `vault_paper_id` | text | nullable | the vault's paper id |
| `mismatches` | jsonb | `'[]'` | `[{ q, tracker, vault }]`: answers that differ from the stored (Evalbee) key |
| `differences` | int4 | `0` | other fields the last send left unchanged |
| `created_at` / `updated_at` / `pulled_at` / `tagged_at` | timestamptz | | |

RLS: staff read; staff (never a teacher) insert/update/delete **only while `status = 'waiting'`**;
the vault moves it on through the service role. The bucket's write policies refuse a write into an
exam's folder once its request has left `waiting`.

---

## 5. Insights (Phase 6, 2026-05-20)

### `class_reports` — class-level summaries

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `exam_id` | text | nullable | FK → `exams(id)` ON DELETE SET NULL. Nullable for legacy/class-wide reports. |
| `text` | text | — | Plain-text body |
| `generated_at` | timestamptz | `now()`, **UNIQUE** | Idempotency key for migration re-runs |
| `generated_by` | text | nullable | `'manual'` \| `'claude-opus-4-7'` \| `'legacy-import'` \| ... |

Index: `(exam_id, generated_at DESC)`. **Insert-only** — history preserved by never updating in place.

### `student_plans` — per-student improvement plans

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text | nullable | FK → `students(lws_id)` ON DELETE SET NULL. Nullable when name doesn't resolve. |
| `student_name` | text NOT NULL | — | Always present; the "name" axis of the latest-per-scope read |
| `text` | text | — | Plain-text body |
| `generated_at` | timestamptz | `now()` | |
| `generated_by` | text | nullable | Same vocabulary as `class_reports.generated_by` |
| **UNIQUE** | `(student_name, generated_at)` | | Idempotency key for migration re-runs |

Indexes: `(lws_id, generated_at DESC)`, `(student_name, generated_at DESC)`.
**Insert-only.** `loadInsightsFromSupabase()` collapses to "latest per `student_name`" to reconstruct the legacy `{ classReport, studentPlans }` shape consumed by the Insights page.

---

## 6. Event logs (sparse, one row per incident)

> Behavioural detail (write paths, replace-set vs reconcile semantics, send flows) lives in `CLAUDE.md` + `FLOWS.md`. These are the column-level shapes.

### `lecture_absences` — one row per (student, day, slot missed)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text NOT NULL | — | FK → `students(lws_id)` ON DELETE CASCADE |
| `date` | text NOT NULL | — | |
| `subject` | text NOT NULL | — | Display-only (avoids a timetable join in the message body) |
| `slot_id` | text NOT NULL | — | The period identity: `timetables[].timeSlots[].id` for scheduled lectures, or a minted `adhoc_*` id for impromptu ones (2026-06-06) |
| `start_time` | text | nullable | Impromptu lectures only — persists the entered time (timetabled rows re-derive from the timetable, leave NULL) (2026-06-06) |
| `end_time` | text | nullable | Impromptu lectures only (2026-06-06) |
| `created_at` | timestamptz NOT NULL | `now()` | |
| `created_by` | text | nullable | Auth session email |
| **UNIQUE** | `(lws_id, date, slot_id)` | | Was `(…, subject)` until 2026-05-21 — same-subject double periods collapsed |

Indexes: `(date)`, `(lws_id, date)`, `(slot_id)`. RLS ✓ authenticated (`faculty_rw`). Replace-set per period via `setLectureAbsenteesForPeriod(date, slotId, subject, lwsIds, { startTime?, endTime? })` (delete-by-`(date,slot_id)` then insert). **Impromptu lectures** (not in the timetable) use a minted `adhoc_*` `slot_id` + the optional time columns; they reconstruct from these rows since there's no timetable to re-derive from.

### `lecture_submissions` — one row per period that was actually FILED (2026-07-27)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `date` | text NOT NULL | — | `YYYY-MM-DD`, matches `lecture_absences` |
| `slot_id` | text NOT NULL | — | Timetable slot, or `adhoc_*` |
| `batch_name` | text NOT NULL | — | Part of the identity: slot ids are per-timetable, so two batches can share one |
| `subject` | text | nullable | Display convenience |
| `teacher_id` | text | nullable | `timetableTeachers[].id` — JSONB-owned, so no FK |
| `absent_count` | integer NOT NULL | `0` | Denormalised for the board; `lecture_absences` stays authoritative |
| `submitted_by` | text | nullable | Auth session email |
| `submitted_at` | timestamptz NOT NULL | `now()` | Written explicitly by the slice — the default never re-applies on the UPDATE half of an upsert |
| `source` | text NOT NULL | `'teacher'` | `teacher` (`/school-attendance`) or `admin` (Lecture log tab) |
| **UNIQUE** | `(date, slot_id, batch_name)` | | Upsert key — re-editing a period updates, never stacks |

Indexes: `(date)`, `(teacher_id)`. RLS ✓ authenticated (`faculty_rw`) — teachers must be able to write this.

**Why it exists:** `lecture_absences` is an exception log, so zero rows means BOTH "filed, nobody absent" AND "never filed". Centralised capture made that harmless (the office knew what it had done); teacher-filed capture does not. A row here means "this period was accounted for" — `filed` is read from this table alone, never from an absentee count. Slice: `submissionSlice.js`; pure pairing + board aggregation in `src/lib/teacherDay.js` (`withFilingStatus`, `buildFilingBoard`). See [`FLOWS.md`](./FLOWS.md) → "School attendance".

### `attendance_report_sends` — one row per (date, student) the nightly attendance report reached (2026-10-23)

| Column | Type | Default | Notes |
|---|---|---|---|
| `date` | date NOT NULL | — | The report's day, read from the Punch Monitor file's title row — not the day it was sent |
| `lws_id` | text NOT NULL | — | FK → `students.lws_id` ON DELETE CASCADE |
| `sent_at` | timestamptz NOT NULL | `now()` | |
| `sent_by` | uuid | `auth.uid()` | The admin session that sent it |
| **PK** | `(date, lws_id)` | | The no-double-send guard |

RLS ✓ — read, insert and delete for authenticated **except** `app_metadata.role = 'teacher'`; no UPDATE policy (a row is claimed or released, never edited).

**Why it exists:** `api/send-attendance-alerts.js` `kind:'attendance-report'` **claims** each student here (`upsert … ignoreDuplicates`) *before* messaging them, so a re-upload, a double click or two racing tabs reach each family once. A claim whose family no message reached is deleted so the next run retries it; a redirected test send writes nothing. See [`WHATSAPP_FLOWS.md`](./WHATSAPP_FLOWS.md) §13.

### `homework_pending` — one row per (student, day, subject, chapter, type) flagged

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text NOT NULL | — | FK → `students(lws_id)` ON DELETE CASCADE |
| `date` | text NOT NULL | — | |
| `subject` | text NOT NULL | — | Free text |
| `chapter` | text NOT NULL | — | Free text |
| `type` | text NOT NULL | — | CHECK ∈ `('homework','notes','both')` |
| `created_at` | timestamptz | `now()` | |
| `created_by` | text | nullable | |
| `resolved_at` | timestamptz | nullable | Stamped on closure — row is NEVER deleted, only stamped |
| `resolved_by` | text | nullable | |
| `notified_at` | timestamptz | nullable | Server audit; UI pending logic uses `notifiedItemKeys` not this |
| **UNIQUE** | `(lws_id, date, subject, chapter, type)` | | |

Indexes: `(date)`, `(lws_id, date)`, `(lws_id, resolved_at)`. RLS ✓ authenticated (`faculty_rw`). Written by `homeworkSlice` via a **reconcile** (select→delete-unticked→insert-new), preserving `resolved_at` across card re-edits.

### `exam_absences` — one row per (exam, student who didn't attend)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `exam_id` | text NOT NULL | — | FK → `exams(id)` ON DELETE CASCADE |
| `lws_id` | text NOT NULL | — | FK → `students(lws_id)` ON DELETE CASCADE |
| `marked_at` | timestamptz NOT NULL | `now()` | `timestamptz` — query with ISO `gte`, not a date string |
| `marked_by` | text | nullable | |
| `notified_at` | timestamptz | nullable | Stamped client-side after a successful send |
| **UNIQUE** | `(exam_id, lws_id)` | | |

Indexes: `(exam_id)`, `(lws_id)`, `(lws_id, marked_at DESC)`. RLS ✓ authenticated (`exam_absences_authenticated_all`). Written ONLY by `examAbsenceSlice.syncExamAbsences(examId)` (diff reconciliation — never direct INSERT elsewhere).

### `integrity_incidents` — one row per (student, exam) confirmed copying incident

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text NOT NULL | — | FK → `students(lws_id)` ON DELETE CASCADE |
| `student_name` | text NOT NULL | — | Snapshot (survives canonical rename) |
| `exam_id` | text | nullable | **NO FK** — snapshot, so the record survives exam delete/re-upload |
| `exam_name` / `exam_date` | text | nullable | Snapshot |
| `counterpart_name` / `counterpart_lws_id` | text | nullable | The other student in the flagged pair |
| `shared_wrong` / `same_correct` / `diff` / `both_answered` | int | nullable | Evidence snapshot at log time |
| `status` | text NOT NULL | `'admitted'` | The student agreed when confronted |
| `note` | text | nullable | Free-text (unused by the one-click capture; reserved) |
| `created_at` | timestamptz NOT NULL | `now()` | |
| `created_by` | text | nullable | Recorder email (admin or teacher) |
| **UNIQUE** | `(lws_id, exam_id)` | | Re-log = upsert, no duplicate |

Indexes: `(lws_id)`, `(exam_id)`. RLS ✓ authenticated (`integrity_incidents_authenticated_all`). Written by `integritySlice.logIntegrityIncident` (admin OR teacher, from the Exam Integrity panel). Delete is admin-only (UI gate). Surfaced in StudentView's `IntegrityIncidents` card and the student/parent portal (`api/student-login.js` returns `integrityIncidents[]`). Does NOT alter marks.

---

## 7. Daily Quiz (deliberately separate from `exams`)

### `quizzes` — quiz definition + question bank

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `title` | text NOT NULL | — | |
| `subject` / `batch` / `branch` | text | nullable | Targeting |
| `marking` | jsonb NOT NULL | `{"wrong":0,"correct":1}` | |
| `questions` | jsonb NOT NULL | `'[]'` | Includes answer key — stripped before reaching students |
| `opens_at` / `closes_at` | timestamptz | nullable | Open window; submit blocked after `closes_at` |
| `status` | text NOT NULL | `'draft'` | CHECK ∈ `('draft','published')` |
| `created_by` | text | nullable | |
| `created_at` / `updated_at` | timestamptz | `now()` | |

Index: `(status)`. RLS ✓ authenticated (`quizzes_authenticated_all`) — teachers can write by design (UI exposure is the only gate; see CLAUDE.md guardrail).

### `quiz_attempts` — one submission per student per quiz

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `quiz_id` | uuid NOT NULL | — | FK → `quizzes(id)` ON DELETE CASCADE |
| `lws_id` | text NOT NULL | — | FK → `students(lws_id)` ON DELETE CASCADE |
| `student_name` | text NOT NULL | — | |
| `answers` | jsonb NOT NULL | `'{}'` | |
| `score` | numeric NOT NULL | `0` | Server-graded |
| `correct` / `incorrect` / `not_attempted` | int4 NOT NULL | `0` | |
| `started_at` | timestamptz | nullable | |
| `submitted_at` | timestamptz | `now()` | |
| `created_at` | timestamptz | `now()` | |
| **UNIQUE** | `(quiz_id, lws_id)` | | Enforces one-attempt-per-student |

Indexes: `(lws_id)`, `(quiz_id)`. RLS ✓ authenticated. Graded server-side by `api/quiz-submit.js` (close-window + one-attempt checks are the integrity boundary).

---

## 7b. Homework assignments (2026-10-12)

Teacher-set homework (a question paper and/or a description) for batches, with a deadline; students hand in photos or a PDF from the portal; graded in a Claude Code session (`scripts/grading/`, later also by API) and shown to the student as soon as the grade is saved. Migrations `20261012084500_create_homework_assignments.sql` + `20261012090744_homework_publish_with_description.sql`. **Separate from `homework_pending`** (the defaulter log behind the WhatsApp flow) — nothing here writes to it. Flow: [`FLOWS.md`](./FLOWS.md) → Homework assignments; rules: [`GUARDRAILS.md`](./GUARDRAILS.md).

### `homework_assignments`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `title` / `subject` | text NOT NULL | title 1–200 chars |
| `branch` | text | optional |
| `batch_names` | text[] NOT NULL `'{}'` | **an array, not quizzes' comma string** — `overlaps` can't confuse `12th_A` with `12th_A2`; no blank entries |
| `instructions` | text | the **Description**; ≤2000 chars |
| `question_files` / `answer_key_files` | jsonb `[{path,name,type,size}]` | paths `<id>/questions/NN.ext` and `<id>/key/NN.ext` in `homework-files` |
| `questions` | jsonb `[{label,marks}]` | optional breakdown; empty = grader splits the total |
| `max_marks` | numeric NOT NULL | > 0, in halves |
| `due_at` | timestamptz NOT NULL | upload closes AT this moment |
| `status` | text | `draft` \| `published` |
| `created_by` | text NOT NULL | login email; RLS uses it |
| `created_at` / `updated_at` | timestamptz | |

`homework_assignments_publishable`: a published row needs ≥1 batch **and** a question file **or** a non-blank description (relaxed, not dropped, on 2026-10-12). Mirrors `validateAssignmentForPublish`.

### `homework_submissions`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | minted by the endpoint so file paths can be built first |
| `assignment_id` | uuid FK → `homework_assignments` **ON DELETE RESTRICT** | homework with submissions can't be deleted |
| `lws_id` | text FK → `students` ON DELETE CASCADE | |
| `student_name` | text NOT NULL | snapshot from `students.canonical_name` |
| `status` | text | `uploading` → `submitted` → `graded` \| `rejected`, or → **`held`** → `graded` \| `rejected` (handwriting mismatch, 2026-10-13). A `submitted` or `held` row → **`replaced`** when the student sends a newer hand-in (2026-10-14) |
| `files` | jsonb `[path]` | 1–20 pages, `<assignment>/<lws_id>/<id>/NN.ext` in `homework-submissions` |
| `submitted_at` / `graded_at` / `regraded_at` | timestamptz | |
| `grader` | text | `session` \| `api` |
| `total_awarded` / `total_max` | numeric | **summed by the database**, never sent in |
| `went_well` / `next_steps` | text | 1–1500 chars each, required when graded |
| `rejected_reason` | text | 1–300 chars |
| `scans_deleted_at` | timestamptz | set by `grading:purge` 600 days after grading (30 for a rejected hand-in; `retention.js`, 2026-12-27) — **never on a handwriting reference** |
| `hand_check` | text | `match` \| `mismatch` \| `unclear` \| `no_reference` (2026-10-13). **Faculty-only — never in the student payload.** NULL on grades saved before the check existed |
| `hand_note` | text | 1–300 chars; required for `mismatch`/`unclear` |
| `hand_reference_id` | uuid FK → `homework_submissions` ON DELETE SET NULL | the reference compared against — looked up by `homework_grade_commit`, never sent in |
| `resolved_at` / `resolved_by` | timestamptz / text | who released or sent back a held grade (set together or not at all) |
| `replaced_at` | timestamptz | when the student replaced this hand-in (2026-10-14); set on `replaced` rows and only on them (`homework_submissions_replaced_at` CHECK). A replaced row keeps its pages until `grading:purge` (30 days) and any held grade + handwriting note it carried |
| `marked_pages` | smallint | 1–60 (2026-10-16): how many marked pages `grading:commit` uploaded to `<submission>/marked/NN.jpg`: the pages upright, PDFs split, with the marks drawn on exactly as previewed, beside `marked/report.pdf` (the student's report). Students get signed links to these only once the grade is released. NULL on grades saved before page marks. Purged with the hand-in files |
| `report_emailed_at` | timestamptz | (2026-10-16) when the marked-paper report was last emailed, stamped by the local sender only after Gmail accepts. CHECK `homework_submissions_report_emailed`: only on a `graded` row with `marked_pages`. Trigger `homework_submissions_regrade_unsent` (BEFORE UPDATE) clears it when `regraded_at` or `status` changes |

`homework_submissions_state` CHECK: each status carries exactly its fields; **`held` = a full grade with `hand_check='mismatch'`, a note, and no `resolved_at`**. `homework_submissions_mismatch_released`: a `graded` row with a mismatch must have `resolved_at` (a named person released it). Unique index `homework_submissions_one_per_student` `(assignment_id, lws_id) WHERE status IN ('submitted','held','graded')` — one live hand-in per student; a rejection or a replacement frees it. `homework_submissions_one_upload` `… WHERE status = 'uploading'` — at most one upload in progress beside it (2026-10-14: the replacement uploads while the old hand-in still counts).

### `homework_hand_references` (2026-10-13)

One row per student: `lws_id` PK (FK → `students`, cascade), `submission_id` UNIQUE, `chosen_at`. Composite FK `(submission_id, lws_id)` → `homework_submissions (id, lws_id)`, so a reference provably belongs to the same student. **The student's first graded homework that was not held** — written only by `homework_grade_commit` (seeded from the 3 grades that existed on 2026-10-13). Kept until faculty delete the row by hand; `grading:purge` skips its pages. RLS: read-only to authenticated.

### `homework_grades`

PK `(submission_id, position)`, UNIQUE `(submission_id, label)`. `label` (1–40), `max_marks` (> 0, halves), `outcome` `scored` \| `not_attempted`, `awarded` (0..max, halves, only when scored), `earned` / `missing` (1–1000). Replaced as a whole on every (re)grade. **`cause`** (2026-10-16): `concept` \| `careless` \| `incomplete` \| `misread` \| `mcq`, set exactly when a scored question lost marks (`homework_grades_cause_needed`, `NOT VALID`, so rows saved before then keep a NULL); **`topic`** (1–60) names what to relearn or show, required for `concept`/`incomplete`, allowed only with a cause. Rules repeat `src/lib/assignments/grade.js`; a test pins them.

### `homework_page_marks` (2026-10-16)

The grader's marks on a graded submission's prepared pages: `tick`, `cross`, `circle`, `note`, `score`. PK `(submission_id, position)`; FK `submission_id` → `homework_submissions` (cascade, so PostgREST can embed) **and** `(submission_id, label)` → `homework_grades` (cascade, so every regrade, which replaces the grade rows, takes the old marks with it). `page` (1–60, ≤ the submission's `marked_pages`, checked by the grade function), `x`/`y` percent of the prepared page (numeric(4,1), 0–100). Per-kind fields, failing closed on NULL: `w`/`h` only and always on a `circle` (its size, centred on x/y); `text` (1–80) only and always on a `note`; `to_x`/`to_y` (a line to the spot) only on a note. **A `score` has no text**: it prints `awarded/max` from its grade row, so the page cannot disagree with the grade. Written only by `homework_grade_commit`; RLS read-only to authenticated. Rules repeat `src/lib/assignments/pageMarks.js`; a test pins them.

### Functions (service role only — `REVOKE` from `PUBLIC, anon, authenticated`)

- `homework_submission_start(p_id, p_assignment, p_lws_id, p_files, p_replace DEFAULT false)` — published + before `due_at` (database clock); clears a stale `uploading` row. Without `p_replace`, refused when there is a live hand-in; with it (2026-10-14), refused when that hand-in is `graded` or 2 are already `replaced`. Does **not** touch the old hand-in.
- `homework_submission_submit(p_id, p_lws_id)` — the student's own upload, still before `due_at`. If a live hand-in exists, it is set `replaced` in the same transaction under a row lock — refused if it was graded meanwhile, or over the 2-replacement limit.
- `homework_grade_commit(p_submission, p_grades, p_went_well, p_next_steps, p_grader, p_hand_check, p_hand_note, p_marked_pages, p_marks) → {total, status}` — (page marks added 2026-10-16: saves the marks with the grade in one transaction, refuses a mark past `p_marked_pages` and any scored question without exactly one `score` mark; the seven-argument version was dropped) replaces the rows, refuses a breakdown whose maximums don't add up to `max_marks`, sums the total. Requires a handwriting check, applied against the reference **this database** holds (no `match`/`unclear` without one, no `no_reference` with one, a note for `mismatch`/`unclear`). `mismatch` → `held`, else `graded`; a graded (not held) first homework becomes the student's reference. Accepts a regrade, which clears any release. The five-argument version was dropped 2026-10-13.
- `homework_submission_reject(p_submission, p_reason)` — only a `submitted` row.

**Staff-callable (2026-10-13):** `homework_held_resolve(p_submission, p_action 'release'|'reject', p_reason)` — `SECURITY DEFINER`, `EXECUTE` to `authenticated` only. Checks inside: signed in; the row is `held`; a `role='teacher'` caller only on homework whose `created_by` is their email (case-insensitive). `release` → `graded` with `resolved_*`; `reject` (reason 10–300) → `rejected`, grade rows and marks removed.

Migrations: `20261012193141_homework_handwriting_check_1_columns`, `…193148_…_2_references`, `20261013000000_…_3_functions` — one migration in three parts because the Supabase connector declined the whole (part 3 went in through the SQL editor and its history row was added by hand).

**The batch check is NOT in these functions** — `api/_studentHomework.js` makes it. A test (`src/lib/assignments/__tests__/migration.test.js`) pins the migration's limits and grants to the JS constants.

---

## 8. Teacher feedback

### `teacher_feedback` — one row per (form submission × teacher)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `cycle` | text NOT NULL | — | Per-form-export label (e.g. `'03 LWS Pune'`); drives trend/filter |
| `branch` | text | nullable | |
| `submitted_at` | timestamptz | nullable | IST (`parseFormTimestamp` appends `+05:30`) |
| `teacher_name` | text NOT NULL | — | Mapped at import from Form section titles (not in the sheet) |
| `clarity`, `engagement`, `support`, `feedback`, `pace`, `respect`, `organization`, `availability` | int4 | nullable | 8 dims; each CHECK `(NULL OR 1..5)` |
| `comment` | text | nullable | |
| `created_at` | timestamptz | `now()` | |
| `created_by` | text | nullable | |

Indexes: `(cycle)`, `(teacher_name)`. **RLS ✓ superadmin only** (`superadmin_all`): `(auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin'` (it read the self-editable `user_metadata` until 2026-09-10); a normal admin cannot read it. Written by `teacherFeedbackSlice.importTeacherFeedback`; wide Google-Form export reshaped long by `src/lib/teacherFeedback.js`.

---

## 9. Calendar sync

### `teacher_calendar_blocks` — Google Calendar sync ledger (one row per synced teaching-block)

| Column | Type | Default | Notes |
|---|---|---|---|
| `block_key` | text PK | — | Stable identity `teacherId\|timetableId\|slotId\|day` — keying by teacher makes a teacher-swap on a cell release the old block + add the new |
| `teacher_id` | text | nullable | `timetableTeachers[].id` (not a DB FK — timetable lives in the `faculty_state` JSONB) |
| `event_id` | text NOT NULL | — | The Google Calendar event id (for patch/delete) |
| `calendar_id` | text NOT NULL | — | The faculty calendar the event lives on (`FACULTY_CALENDAR_ID`) |
| `signature` | text NOT NULL | — | Content fingerprint (`startTime\|endTime\|label\|batchName\|branch\|teacherEmail`); a change → patch the event |
| `synced_at` | timestamptz NOT NULL | `now()` | |

Index: `(teacher_id)`. **RLS ✓ with NO public policy** → anon/authenticated denied; only the **service-role** client reaches it. Written exclusively by `api/sync-calendar.js` (the reconcile endpoint). **Derived sync ledger** — safe to truncate to force a full re-create, BUT truncating orphans the existing Google events (the next sync can't find them to delete), so pair any truncate with a manual calendar clear. See CLAUDE.md → "Teacher calendar sync" + [[reference_google_calendar_sync]].

---

## 10. Mentorship (2026-06-19)

### `mentor_assignments` — teacher↔mentee map (one mentor per student)

| Column | Type | Default | Notes |
|---|---|---|---|
| `lws_id` | text PK | — | FK → `students(lws_id)` ON DELETE CASCADE. **PK enforces one mentor per student** — reassigning is an upsert on this key. |
| `teacher_id` | text NOT NULL | — | `timetableTeachers[].id` (not a DB FK — timetable lives in `faculty_state` JSONB) |
| `created_at` | timestamptz | `now()` | |

Index: `(teacher_id)`. RLS ✓ authenticated (`faculty_rw`). Seeded by SQL from the mentor mapping; managed in-app via Settings → Mentorship (`mentorSlice` `fetchMentorAssignments`/`setMentorAssignment`/`removeMentorAssignment`) and read server-side by `api/send-mentor-nudges.js`.

### `mentor_nudges` — daily-nudge event log (doubles as the rotation cursor)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `teacher_id` | text NOT NULL | — | The mentor who was sent this mentee |
| `lws_id` | text NOT NULL | — | The mentee named in the nudge (not a DB FK — kept as a flat append-only log) |
| `date` | text NOT NULL | — | `YYYY-MM-DD` IST send-day |
| `created_at` | timestamptz | `now()` | |

Indexes: `(teacher_id, date)`, `(lws_id)`. RLS ✓ authenticated (`faculty_rw`). **Append-only** — one row per (mentor, mentee) actually nudged. The daily pick is *derived* from this log (each mentee's nudge **count** → lowest tier first), so it is both the audit trail and the rotation state; never updated in place. Written only by `api/send-mentor-nudges.js` on a successful real send (test/dry-run never write). See CLAUDE.md → "Mentorship nudge" + [[feedback_event_log_over_derive]].

---

## 11. Fees (superadmin-only, 2026-09-10)

Money, so three rules shape these tables:

1. **Superadmin only, at the DB.** One policy per table, `FOR ALL TO authenticated USING/WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin')`. Not `user_metadata` — the account holder can rewrite that. The plain shared admin login (`official.lwspune@gmail.com`, no role claim) is **deliberately excluded**; fee work requires the superadmin account. Verified at the REST boundary: anon `GET` → `[]`, anon `POST` → 401, teacher → 0 rows, admin → 0 rows, superadmin → visible.
2. **Nothing derivable is stored.** `paid`, `remaining`, next due, overdue set and status are to be computed in code (`src/lib/fees.js` was planned and never built; the reminder code in `src/lib/fees/` derives what it needs from `fee_dues`). The exports prove `Remaining = Committed − Paid` on every row, so a stored copy could only ever go stale.
3. **`eis_*` columns are a second opinion, never the source of truth.** They are the vendor's own snapshot figures, kept so our ledger-derived numbers can be cross-checked against an independent computation. A disagreement is a finding to surface, not a value to silently prefer.

### `student_fee_plans` — the agreement, one per (student, plan_label)

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text NOT NULL | — | FK → `students(lws_id)` ON DELETE CASCADE |
| `plan_label` | text | nullable | From the export's `Registrationfor Course` |
| `gross` | numeric(12,2) | nullable | List price before discount |
| `committed` | numeric(12,2) | nullable | Agreed price. **NULL means not yet known** — render "unknown", never 0 |
| `notes` | text | nullable | |
| `eis_paid` / `eis_next_due_date` / `eis_next_due_amount` / `eis_fees_status` | — | nullable | Vendor snapshot; cross-check only |
| `snapshot_date` | date | nullable | Which export the `eis_*` values came from |
| `created_by` | text | nullable | |
| `created_at` / `updated_at` | timestamptz | `now()` | |

**Unique index on `(lws_id, coalesce(plan_label, ''))`** — a plain `UNIQUE` would not dedupe, because NULLs never collide, so a re-import would keep adding unlabelled plans.

### `fee_installments` — the agreed schedule

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `plan_id` | uuid NOT NULL | — | FK → `student_fee_plans(id)` ON DELETE CASCADE |
| `seq` | int NOT NULL | — | UNIQUE `(plan_id, seq)` |
| `due_date` | date NOT NULL | — | |
| `amount` | numeric(12,2) NOT NULL | — | |
| `waived` | bool NOT NULL | `false` | Excluded from outstanding |
| `snapshot_date` | date | nullable | The EMI export this schedule came from |

Source is the EMI export's packed `[DD/MM/YYYY:amount] …` cell. **That export lists only students who still owe**, and its `Amount` column equals Σ EMI — i.e. it is the *outstanding balance*, not the course fee, with paid installments already dropped. So an import must replace the schedule **scoped to the reg numbers present in the file**; a global delete-then-insert would wipe the schedule of everyone who has since paid off.

### `fee_payments` — the receipt ledger

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `lws_id` | text NOT NULL | — | FK → `students(lws_id)` ON DELETE CASCADE |
| `receipt_no` | text NOT NULL **UNIQUE** | — | Unique across every export row → the idempotent upsert key |
| `paid_on` | date NOT NULL | — | |
| `cleared_on` | date | nullable | |
| `amount` | numeric(12,2) NOT NULL | — | |
| `mode` | text | nullable | `Online Gateway` / `Cash` / `Google Pay` |
| `reference` / `reference_date` / `bank_name` / `cleared_status` / `course_raw` | text/date | nullable | |
| `recorded_by` | text | nullable | |
| `imported_at` | timestamptz | `now()` | |

Attached to the **student, not the plan**: the receipts export names the payer but not which plan the money was for, and inferring it from a free-text course string would be a guess. **Upsert on `receipt_no`, never replace** — the export is date-windowed, so a replace would delete history outside its window.

### Reminders: `fee_imports`, `fee_dues`, `fee_reminders`, `fee_call_notes` (2026-12-16)

Migration `20261216120000_fee_dues_and_reminders.sql`. Same `fees_superadmin_all` policy on each. **Fee collection staff** (`20261216150000_fee_staff_access.sql`): `fees_staff_read` (select) on all four, and `fees_staff_note` (insert on `fee_call_notes`, `created_by` must equal the JWT email), both through `is_fee_staff()` — a `role='teacher'` session for which `staff_has_permission('fees')` is true (role or extras in the staff register, §12c; until 2026-12-21 it read `feesAccess` on the teacher record in `faculty_state`). That covers non-teaching staff with their own login, such as the accountant. Walkthrough: [`FLOWS.md`](./FLOWS.md) → Fee reminders.

**`fee_dues` — what each student still owes, today.** One row per `(lws_id, due_date)` (UNIQUE), `amount > 0`, `eis_branch`, `import_id` → `fee_imports`. A **snapshot**, replaced whole by every import. It is built from both EIS due reports (Over Due + EMI, exported with All Data), which list every outstanding instalment of every student who still owes; a student who has paid off is in neither file, so a whole replace is correct here, unlike the agreed schedule above, which must be replaced only for the reg numbers present. The two reports never share an instalment (checked 2026-12-16: 0 of 605). Two instalments on one day are summed.

**`fee_import_apply(p jsonb, p_force boolean default false)`** is the only writer of `fee_dues`: inserts the `fee_imports` row, deletes every due, inserts the payload's dues, in one transaction. `SECURITY INVOKER` (the table policies still decide), plus an explicit superadmin / service-role check; `EXECUTE` revoked from `anon`. Refuses, unless `p_force`: a payload missing either EIS branch (`APJSCH`, `LWS`); a report date older than the last import's; fewer than half the last import's instalments. The payload comes from `src/lib/fees/importPayload.js`, which refuses the same things first, plus swapped files and files from different days.

**`fee_imports`** — one row per import: `report_date` (from the report titles), `imported_by`, `branches[]`, counts, `total_amount`, `unmatched` jsonb (EIS students no tracker student carries the EIS number of: `reg_no`, `eis_branch`, `amount`, `oldest_due`; no names), `problems` jsonb. The latest row's `report_date` is the freshness the send endpoint checks.

**`fee_reminders`** — the send log and the dedupe. UNIQUE `(lws_id, due_date, step)`; `step` is `before-1`…`before-15` or `overdue-1`…`overdue-9` (CHECK), `kind` `before|overdue`, `amount`, `recipient_role` `parent|student`, `mobile` (normalised `91…`), `sent_on`, `status` `sending|sent|failed`, `detail`, `created_by`. The row is inserted **before** the message goes out, so two tabs cannot both send a step; a `failed` row may be reclaimed (`update … where status='failed'`), a `sending` or `sent` one may not.

**`fee_call_notes`** — `lws_id`, `note` (1–2000 chars after trim), `created_by`, `created_at`. Append-only; the call list shows the latest per student.


---

## 12. Teachers page — attendance from EIS + leave (2026-12-08)

In and out times pulled from EIS (eisdigital.com) and leave applied for in the app. Migrations `20261208151717` / `…151729` / `…151800` (`teacher_attendance_1..3`); behaviour check `supabase/tests/teacher_attendance.sql` (one rolled-back DO block, 12 cases, ends `TEACHER_ATTENDANCE_CHECKS_PASSED`).

Three rules shape these tables:

1. **A teacher is a `faculty_state.timetableTeachers[]` record, not a table row**, so `teacher_id` is text with no FK (same as `teacher_calendar_blocks`). `current_teacher_id()` (`SECURITY DEFINER`, stable) turns the caller's JWT into one: `role='teacher'` **and** exactly one record whose email matches → that id; anything else → NULL. Two records sharing an email therefore see nothing, never each other's.
2. **No browser writes, at all.** `anon`/`authenticated` have every privilege revoked; `authenticated` gets back `SELECT` on three tables only (not `teacher_eis_links`). Leave changes go through the three functions below; the pull goes through `teacher_attendance_replace`, which only `service_role` may execute.
3. **"No row" is two different things, so the pull records what it looked at.** EIS shows no row for a day with no swipe. Without `teacher_attendance_pulls` the page could not tell *"no punch"* from *"not pulled yet"* (the same reason `lecture_submissions` exists — an exception log needs a filing record).

### `teacher_attendance` — one row per (teacher, day, branch) with at least one swipe

| Column | Type | Default | Notes |
|---|---|---|---|
| `teacher_id` | text NOT NULL | — | `timetableTeachers[].id` |
| `date` | date NOT NULL | — | |
| `branch` | text NOT NULL | — | `'LWS Pune'` / `'APJ'` (the tracker's names, not EIS's `LWS`/`APJSCH`). Part of the key: one person can swipe at both |
| `punches` | time[] NOT NULL | — | Every swipe that day, sorted, deduped; ≥ 1 |
| `in_time` | time NOT NULL | — | CHECK `= punches[1]` |
| `out_time` | time | nullable | CHECK NULL **iff** one swipe; else `= punches[last]`. One swipe is an in with no out, even a lone evening swipe EIS labels IN |
| `eis_status` | text | nullable | EIS's Att Status (`P`), kept for reference |
| `emp_code` | text | nullable | EIS Emp Code the row came from |
| `pulled_at` | timestamptz | `now()` | |

PK `(teacher_id, date, branch)`; index `(date)`. EIS's own In Time / Out Time columns say `N/A` and are not used — the swipes come from its *All Marks* column.

### `teacher_attendance_pulls` — which dates each pull looked at

`id` uuid PK · `teacher_id` · `branch` · `from_date` / `to_date` (CHECK forwards) · `pulled_at` · `pulled_by` (`'eis-pull'`). Index `(teacher_id, to_date)`. A date inside any pull range for that teacher with no `teacher_attendance` row reads **No punch**; a date outside every range reads **Not pulled yet**. The next pull starts at `max(to_date)` per branch (that day is read again — a pull taken during the day caught it part-way).

### `teacher_eis_links` — EIS employee → teacher record

PK `(branch, emp_code)` · `teacher_id` · `eis_name` · `linked_at`. Written by the save script the first time an employee matches (by email, then name) or when the owner names the teacher by hand (`--link=`); afterwards the link wins. **No browser access at all** (no `SELECT` grant): it maps staff identities and only the save script needs it.

### `teacher_leaves` — leave applied for in the app

| Column | Type | Default | Notes |
|---|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` | |
| `person_id` | uuid NOT NULL | — | FK → `staff_people`. The caller's own (`current_staff_person_id()`), never a parameter. 2026-12-21 |
| `teacher_id` | text | — | The person's teacher id, copied by `teacher_leave_apply`; NULL for staff who do not teach (nullable since 2026-12-21) |
| `from_date` / `to_date` | date NOT NULL | — | Full days. CHECK forwards and `to − from < 31` |
| `reason` | text NOT NULL | — | CHECK 3–300 characters after trim |
| `status` | text NOT NULL | `'pending'` | `pending` · `approved` · `rejected` · `cancelled` |
| `applied_by` / `applied_at` | text / timestamptz | — / `now()` | JWT email |
| `decided_by` / `decided_at` | text / timestamptz | nullable | CHECK set **iff** `approved`/`rejected` |
| `decision_note` | text | nullable | |

Indexes `(teacher_id, from_date)`, `(person_id)`, partial `(status) WHERE status='pending'`. The table keeps its name although any staff member can apply (migration `20261221140000_staff_teams.sql`, check `supabase/tests/staff_teams.sql`).

### Functions

| Function | Who | What |
|---|---|---|
| `teacher_leave_apply(p_from, p_to, p_reason)` | an active staff sign-in (`current_staff_person_id()`; else 42501) | Rules (22023): forwards, ≤ 31 days, reason 3–300, `p_from` no earlier than 7 days before **IST** today. Advisory lock per person, then refuses overlap with their own pending/approved leave (23P01). Stores `person_id` + the person's `teacher_id`. Returns the id |
| `teacher_leave_cancel(p_id)` | the leave's own person | Pending only → `cancelled` |
| `teacher_leave_decide(p_id, p_approve, p_note)` | `app_metadata.role='superadmin'`, **or** the person's direct manager (an active staff sign-in, never the person); else 42501 | Pending only → `approved`/`rejected`, stamps `decided_by/at` |
| `my_team()` | any signed-in | The active people below the caller: `[{id, name, designation, teacherId, reportsTo, direct, members}]`, `[]` when none. 2026-12-21 |
| `my_team_ids()` · `my_team_teacher_ids()` · `my_staff_codes()` | any signed-in | Everyone below the caller (ids / teacher ids / EIS codes; the codes include the caller's own). Definer functions the row policies call, so the register stays superadmin-only |
| `staff_team_below(p_person)` | internal | Recursive walk down `reports_to`; no grant to `authenticated` |
| `teacher_attendance_replace(p_teacher_id, p_branch, p_from, p_to, p_days, p_emp_code, p_pulled_by)` | `service_role` only | One transaction: checks the teacher id exists in `timetableTeachers`, deletes that teacher+branch+range, inserts each day (refuses one outside the range or with no swipes), records the pull. A day EIS no longer shows disappears on a re-pull. Called by `npm run staff:save` |

All four are `SECURITY DEFINER` with `search_path = ''`.

---

## 12b. Other staff — EIS in/out for employees who are not teachers (2026-12-19)

The same EIS pull reads every employee; Faculty go to §12, everyone else (Manager, Marketing, Admin, Operator, Accountant, Employee) lands here and shows under **Other staff** on the Teachers page. Migrations `20261219114116_staff_attendance_1_tables.sql` and `20261219120100_staff_attendance_2_replace.sql` (split because the Supabase connector declines function bodies containing DELETE); behaviour check `supabase/tests/staff_attendance.sql` (one rolled-back DO block, ends `STAFF_ATTENDANCE_CHECKS_PASSED`).

Kept apart from `teacher_attendance` on purpose: a teacher is a `timetableTeachers[]` record with a sign-in that reads its own rows; staff have no record, no sign-in, no leave and no lectures. They are known only by **branch + EIS employee code** (codes are per institute, so the branch is part of every key).

- **Superadmin-only read.** `SELECT` granted to `authenticated`, policy `app_metadata.role = 'superadmin'` on all three; a plain admin and every teacher read nothing.
- **No browser writes.** Only `staff_attendance_replace` writes, `service_role` only.
- Same three rules as §12 otherwise: first swipe in, last out, one swipe = in only (CHECKs); the pull records its range so *No punch* ≠ *Not pulled yet*; a pull replaces its range.

### `staff_members` — one row per employee the pull has seen

PK `(branch, emp_code)` · `name` (NOT NULL, non-blank) · `role` (EIS's Role, nullable) · `updated_at` · `person_id` (uuid, nullable, FK → `staff_people`, 2026-12-21). `name` and `role` are EIS's, refreshed by every pull; the pull never touches `person_id`, so a new employee arrives unlinked and shows under *Not in the register yet* on the Staff page.

### `staff_attendance` — one row per (employee, day) with at least one swipe

PK `(branch, emp_code, date)`, FK `(branch, emp_code)` → `staff_members`. `punches time[]` (≥ 1) · `in_time` (CHECK `= punches[1]`) · `out_time` (CHECK NULL **iff** one swipe, else `= punches[last]`) · `eis_status` · `pulled_at`. Index `(date)`.

### `staff_attendance_pulls` — which dates each pull looked at

`id` uuid PK · `branch` · `emp_code` (FK → `staff_members`) · `from_date` / `to_date` (CHECK forwards) · `pulled_at` · `pulled_by` (`'eis-pull'`). Index `(branch, emp_code, to_date)`. The next pull per branch starts at the **earlier** of this table's and `teacher_attendance_pulls`' `max(to_date)` (2026-12-01 when either is empty) — one range per branch, since one pass reads everyone.

### Function

| Function | Who | What |
|---|---|---|
| `staff_attendance_replace(p_branch, p_emp_code, p_name, p_role, p_from, p_to, p_days, p_pulled_by)` | `service_role` only | One transaction: upserts the member (refreshing name/role), deletes that branch+code+range, inserts each day (refuses one outside the range or with no swipes, 22023), records the pull. Returns the days written. Called by `npm run staff:save` |

`SECURITY DEFINER`, `search_path = ''`.

---

## 12c. Staff register — who works here and who they report to (2026-12-21)

One row per person, whichever list they come from, with the person they report to. Assigned by hand on the **Staff page** (sidebar Staff, superadmin; was Settings → Staff until 2026-12-21). Migration `20261221100000_staff_register.sql`; behaviour check `supabase/tests/staff_register.sql` (one rolled-back DO block, ends `STAFF_REGISTER_CHECKS_PASSED`).

Why a table of its own: teachers are `timetableTeachers[]` records in the JSONB blob and other staff are `staff_members` rows keyed per branch, so neither list can hold a reporting line that crosses to the other. A person links to **at most one** of them: a teacher record (`teacher_id`), **or** one or more `staff_members` rows (`staff_members.person_id`, so someone EIS lists at both branches is one person), **or** neither (e.g. a director who is in no system).

- **Superadmin-only read.** `SELECT` to `authenticated`, policy `app_metadata.role = 'superadmin'`; teachers and the plain admin read nothing.
- **No browser writes.** Only `staff_person_add` / `staff_person_update` / `staff_person_set_access` write (superadmin, else 42501), plus the login endpoint (`api/teacher-account.js`, service role), which sets and clears `login_email`.
- **The tree rules are a trigger** (`staff_people_guard`, BEFORE INSERT/UPDATE, under one advisory lock so two edits cannot together make a loop), so they bind every writer, the service role included: nobody reports to themselves; no chain loops; a **new** reporting line must point at a person who exists and is active; nobody is marked `left` while an active person reports to them. A `left` person keeps their line as history and can still be edited.
- **Seeded by the migration:** one person per teacher record (21) and one per EIS person (10 — Rohit Mahajan, Shreepad Kulkarni and Monika Negi each hold one code per branch). EIS rows were grouped by the same rule as `groupStaff()`. Reporting lines start empty.

### `staff_people`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` |
| `name` | text NOT NULL | 1–120 chars. For a teacher the app shows the **live teacher record's** name; this is the fallback when the record is deleted |
| `designation` | text | optional, 1–80 chars |
| `teacher_id` | text UNIQUE | `timetableTeachers[].id` (no FK: lives in JSONB) |
| `reports_to` | uuid | FK → `staff_people(id)`; CHECK `<> id` |
| `status` | text NOT NULL | `active` (default) / `left` |
| `role_id` | text | FK → `staff_roles(id)`; nullable (no role). 2026-12-21 |
| `extra_permissions` | text[] NOT NULL | default `{}`; CHECK ⊆ the six permission keys. What a person holds = role's permissions ∪ these. 2026-12-21 |
| `login_email` | text UNIQUE | Sign-in for someone who is **not** a teacher (accountant, managers). Lower-cased by the `staff_people_login_guard` trigger, which also refuses it on a teacher row (a teacher signs in with their teacher record's email) and refuses an email that belongs to a teacher record. 2026-12-21 |
| `created_at`, `updated_at` | timestamptz | `updated_at` set by the trigger |

Index `(reports_to)`; `staff_members (person_id)`.

### `staff_roles` — named bundles of permissions (2026-12-21)

Migration `20261221120000_staff_roles.sql`; behaviour check `supabase/tests/staff_roles.sql` (rolled back, ends `STAFF_ROLES_CHECKS_PASSED`). Roles are data, edited by superadmin on the Staff page → Roles tab, not code. Every staff sign-in, teacher or not, still carries `app_metadata.role='teacher'`: roles here decide **pages and permissions**, never the auth role.

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | CHECK `^[a-z][a-z0-9_]{1,30}$` (the app derives it from the name) |
| `name` | text NOT NULL UNIQUE | 1–40 chars |
| `permissions` | text[] NOT NULL | default `{}`; CHECK ⊆ `hostel, timetable, reports, results, attendanceLogs, fees` (pinned to `src/lib/staffPermissions.js` by its test) |
| `created_at`, `updated_at` | timestamptz | |

Seeded: Teacher (none), Coordinator (results, attendanceLogs, timetable), Warden (hostel), Accountant (fees), Office (reports, attendanceLogs). The migration gave every teacher-linked person role Teacher plus, as extras, exactly the teacher-record switches that were on, so nobody gained or lost anything.

### Functions

| Function | Who | What |
|---|---|---|
| `staff_person_add(p_name, p_teacher_id, p_eis)` | superadmin | Adds a person linked to a teacher record **or** to EIS rows (`[{branch, emp_code}]`, each must exist and be unlinked) **or** neither; both → 22023. Unknown teacher record → 22023; one already in the register → 23505. Returns the id |
| `staff_person_update(p_id, p_name, p_designation, p_reports_to, p_status)` | superadmin | Replaces the editable fields; the trigger's rules answer 22023 |
| `staff_person_set_access(p_id, p_role_id, p_extras)` | superadmin | Sets one person's role (NULL = none) and extras; unknown role or key → 22023 |
| `staff_role_save(p_id, p_name, p_permissions)` | superadmin | Adds or replaces a role; id `^[a-z][a-z0-9_]{1,30}$`, name 1–40 and unique, keys from the list |
| `staff_role_delete(p_id)` | superadmin | Refuses (22023) while anyone holds the role |
| `current_staff_person_id()` | any signed-in | The caller's person id, or NULL. Only a `role='teacher'` session qualifies: a teacher through `current_teacher_id()`, anyone else through `login_email` = JWT email. A no-role (admin) account never does |
| `my_staff_access()` | any signed-in | `{personId, teacherId, name, status, permissions}` for the caller, or NULL. Someone who has left gets `permissions: []`. The app's only read of permissions (`loadStaffAccess`) |
| `staff_has_permission(p_key)` | any signed-in | The one check. Read by `is_fee_staff()` and `save_timetable()` |
| `staff_person_permissions(p_person)` | internal | Role ∪ extras for an active person, else `{}`; no grant to `authenticated` |

`SECURITY DEFINER`, `search_path = ''`.

---

## FK graph

```
        exams (45)
         │
         ├──→ exam_results (1636, ON DELETE CASCADE)
         ├──→ class_reports (0, ON DELETE SET NULL)
         └──→ exam_absences (876, ON DELETE CASCADE)

      students (281)
         │
         ├──→ student_batches (493)
         ├──→ student_attendance (2402)
         ├──→ student_logins (193)
         ├──→ student_plans (1, ON DELETE SET NULL)
         ├──→ lecture_absences (125, ON DELETE CASCADE)
         ├──→ homework_pending (2, ON DELETE CASCADE)
         ├──→ exam_absences (876, ON DELETE CASCADE)
         ├──→ mentor_assignments (86, ON DELETE CASCADE)
         ├──→ attendance_report_sends (0, ON DELETE CASCADE)
         └──→ quiz_attempts (0, ON DELETE CASCADE)

        quizzes (0)
         └──→ quiz_attempts (0, ON DELETE CASCADE)

  faculty_state (1)    ← no FKs (JSONB blob)
  students_meta (1)    ← no FKs (single-row config)
  teacher_feedback (499) ← no FKs (teacher_name is text, not a join)
  teacher_calendar_blocks ← no FKs (teacher_id is text; lives in faculty_state JSONB)
  mentor_nudges (event log) ← no FKs (flat append-only; teacher_id/lws_id are text)
  teacher_attendance, teacher_attendance_pulls, teacher_eis_links, teacher_leaves ← no FKs (teacher_id lives in faculty_state JSONB)
  staff_roles (id) ──── staff_people.role_id
  staff_people (id) ──┬── staff_people.reports_to (self FK)
                      └── staff_members.person_id
  staff_members (branch, emp_code)
    ├── staff_attendance        (FK branch, emp_code)
    └── staff_attendance_pulls  (FK branch, emp_code)
```

---

## Row Level Security

| Table | RLS | Policy |
|---|---|---|
| **`faculty_state`** | ✓ | **Split read/write (2026-07-27).** `faculty_read` — authenticated `SELECT`. `faculty_write_insert/update/delete` — authenticated **except** `(auth.jwt() -> 'app_metadata' ->> 'role') = 'teacher'` (migrated from the self-editable `user_metadata` on 2026-09-10). Teachers gained write UI at `/school-attendance`, and any store mutation from any client rewrites this whole blob; admin (no role claim) and superadmin both pass. A teacher with `timetableAccess` writes only the timetable keys, through the `save_timetable` function, which runs as its owner (past RLS) and enforces its own rules (2026-10-08). |
| `students`, `student_batches`, `student_attendance`, `students_meta` | ✓ | Authenticated only (policy named `faculty_rw` for historical reasons) |
| `exams`, `exam_results` | ✓ | Authenticated only |
| `class_reports`, `student_plans` | ✓ | Authenticated read/insert/delete (Phase 6) |
| `lecture_absences`, `lecture_submissions`, `homework_pending` | ✓ | Authenticated only (`faculty_rw`) — teachers write `lecture_absences` + `lecture_submissions` from `/school-attendance` |
| `exam_absences`, `quizzes`, `quiz_attempts` | ✓ | Authenticated only (`*_authenticated_all`) |
| **`homework_assignments`** | ✓ | Read: authenticated. Write: authenticated **except** a `role='teacher'` row whose `created_by` ≠ their JWT email (a teacher writes only their own). |
| **`homework_submissions`, `homework_grades`, `homework_hand_references`** | ✓ | **Read-only** to authenticated (staff). No write policy: the student endpoint and the grading scripts write as the service role; staff release/send back a held grade only through `homework_held_resolve`. |
| Storage `homework-files` | — | Staff read; staff write only into an assignment folder whose row they could write. Students get signed links to `questions/` only. |
| Storage `homework-submissions` | — | Staff read. **No write policy**: students upload through signed upload links the service role issues. |
| **`attendance_holidays`** | ✓ | `holidays_read` — authenticated `SELECT`. `holidays_write_insert/update/delete` — authenticated **except** `app_metadata.role = 'teacher'` (same predicate as `faculty_state`). The student portal never reads it: `api/student-login.js` filters server-side with the service role. |
| **`attendance_report_sends`** | ✓ | Read/insert/delete — authenticated **except** `app_metadata.role = 'teacher'`; no update policy. Office only: the report is parent-facing. |
| **`teacher_feedback`** | ✓ | **Superadmin only** — `(auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin'` (migrated from the self-editable `user_metadata` on 2026-09-10). |
| **`student_fee_plans`, `fee_installments`, `fee_payments`, `fee_imports`, `fee_dues`, `fee_reminders`, `fee_call_notes`** | ✓ | **Superadmin only** — same `app_metadata` predicate, one `fees_superadmin_all` policy each. The plain admin login is excluded by design. The four reminder tables also admit **fee collection staff** (`is_fee_staff()`: read, plus inserting their own call notes). See §11. |
| **`teacher_attendance`, `teacher_attendance_pulls`, `teacher_leaves`** | ✓ | **Read only, superadmin, own, or their managers** — `SELECT` to authenticated `USING (app_metadata.role = 'superadmin' OR teacher_id = current_teacher_id() OR teacher_id IN my_team_teacher_ids())`; on `teacher_leaves` the own/team test is `person_id = current_staff_person_id() OR person_id IN my_team_ids()` (2026-12-21). No write policy and no write grant: leave goes through `teacher_leave_*`, the pull through the service-role-only `teacher_attendance_replace`. A plain admin (no role claim) reads nothing. See §12. |
| **`teacher_eis_links`** | ✓ | **No grant to anon/authenticated** — the save script (service role) only. |
| **`staff_members`, `staff_attendance`, `staff_attendance_pulls`** | ✓ | **Read only, superadmin only** — `SELECT` to authenticated `USING (app_metadata.role = 'superadmin')`; on `staff_attendance(_pulls)` also `(branch, emp_code) IN my_staff_codes()` — the person's own codes and their team's (2026-12-21). Written only by the service-role-only `staff_attendance_replace`. See §12b. |
| **`staff_people`** | ✓ | **Read only, superadmin only** — same predicate. Written only through `staff_person_add` / `staff_person_update` / `staff_person_set_access` (superadmin) and the login endpoint's service role (`login_email`); the tree and login rules are the `staff_people_guard` and `staff_people_login_guard` triggers. A staff member reads their own access through `my_staff_access()`, never the table. See §12c. |
| **`staff_roles`** | ✓ | **Read only, superadmin only** — same predicate. Written only through `staff_role_save` / `staff_role_delete` (superadmin). See §12c. |
| **`teacher_calendar_blocks`** | ✓ | **No public policy** — anon/authenticated denied; only the service-role client (`api/sync-calendar.js`) reaches it. |
| `mentor_assignments`, `mentor_nudges` | ✓ | Authenticated only (`faculty_rw`). The cron send path reads/writes via the service-role client (no user session). |
| `student_logins` | ✓ | **Authenticated read only** (`authenticated can read`). Deliberately **no insert policy** — the sole writer is `api/student-login.js` via the service role, which bypasses RLS. Fixed 2026-08-11. |

### `student_logins` — resolved

This table was RLS-disabled and readable **and writable** with the browser anon key until 2026-08-11 (see SECURITY.md → "Hand-created tables default to RLS OFF"). It now has RLS enabled with a single `authenticated can read` SELECT policy and **no insert policy** — deliberately, because the only writer is `api/student-login.js` through the service role, which bypasses RLS. Adding an anon INSERT policy "defensively" would re-open the audit-log pollution the fix closed.

Re-verified 2026-09-10: `relrowsecurity = true`, policies = `authenticated can read [r]`.

---

## Keeping this file current

This file is hand-maintained. Regenerate from live state when schema changes:

1. Run `mcp__supabase__list_tables` (verbose) in a Claude Code session, OR query `information_schema.columns` directly in the Supabase SQL editor.
2. Update the affected table section here.
3. Bump the "Last verified" date at the top.
4. Note any new FK or RLS policy in the relevant section.

Schema-changing PRs should include a diff to this file. If you're applying a migration via `mcp__supabase__apply_migration`, edit this file in the same commit.
