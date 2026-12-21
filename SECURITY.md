# Security

The application handles personally identifiable information about minors (full names, dates of birth, mobile numbers, parent mobile numbers, exam scores, attendance records) and integrates with paid third-party messaging APIs. This document captures the security model, the data being protected, and known gaps.

For column-level schema see [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md). For the *why* trail see [`DECISIONS.md`](./DECISIONS.md) and for the "what not to change" list see [`GUARDRAILS.md`](./GUARDRAILS.md).

---

## Reporting a vulnerability

This is a private internal application. To report a security issue, contact the project owner directly via the internal channel. Do not file a public issue.

---

## Threat model

**Assets:**
- Student PII: full names, mobile numbers, dates of birth, parent mobile numbers, registration dates, branch and batch assignments
- Exam results: per-student scores, per-question responses
- Admin access: write access to all of the above
- Third-party message-sending credentials (Wabridge WhatsApp, Gmail SMTP)

**Adversaries we plan for:**
- An external party with the Supabase anon key (it ships in the client bundle)
- A student attempting to access another student's data
- An accidental misuse — a script run with the wrong key, a SQL editor query that forgets a `WHERE`

**Out of scope:**
- An adversary with the Supabase service role key (treated as an admin)
- Browser-side malware on an admin machine

---

## Authentication model

Four distinct auth paths, each with different trust assumptions.

| Mode | Auth mechanism | What it proves |
|---|---|---|
| Admin | Supabase Auth — email + password, JWT, no `app_metadata.role` | The session holder is a designated admin. Single shared account today. |
| Superadmin | Supabase Auth — email + password, JWT, `app_metadata.role = 'superadmin'` | Admin powers **plus** access to teacher feedback (HR-sensitive). Single account (`vilas11shinde@gmail.com`). Routes through the admin portal; the extra surface is gated by the `isSuperadmin` flag + the `teacher_feedback` RLS role check. |
| Teacher | Supabase Auth — email + password, JWT, `app_metadata.role = 'teacher'` | The session holder is a designated teacher. Individual accounts. Read-only across the analytics portal; **may write attendance capture** for their own periods at `/school-attendance` (2026-07-27); **may edit the timetable** only when they hold the `timetable` permission (see below). Staff who do not teach (accountant, managers) are `role='teacher'` too, with no teacher record: their login email is on their `staff_people` row (2026-12-21). |
| Student | `POST /api/student-login` with mobile number, returns a session token stored in `localStorage` | The caller knows a mobile number that exists in `students.mobile` **or any `students.parent_mobiles[]`**. No Supabase Auth session. |

**Teacher write surface (2026-07-27).** Teachers were never blocked at the DB — the capture tables' RLS is `authenticated`, so "read-only teacher" was always a UI convention. Giving them capture UI makes that explicit and adds the boundary that was missing: `faculty_state` **writes** are now denied to `role='teacher'` at the DB (`faculty_write_insert/update/delete`; reads stay open), because `saveToStorage` serialises the whole blob and one stray mutation from a teacher client would rewrite syllabus, timetable and send history wholesale. All parent-facing send endpoints 403 teachers. What a compromised teacher password still reaches: read of everything the teacher portal loads (incl. student mobiles), and writes to the capture tables + `quizzes`. Scoping to "your own lectures" on the page is **convenience, not a boundary** — RLS does not partition by teacher.

**Per-person staff permissions (roles + extras, 2026-12-21; flags 2026-10-08).** Each person in the staff register (`staff_people`) holds one role (`staff_roles`, a named set of permission keys) plus `extra_permissions`; what they hold is the union, and nothing once marked `left`. `staff_has_permission(key)` (`SECURITY DEFINER`) is the one database check; the app reads `my_staff_access()`. **Only superadmin can change them**: `staff_roles` and `staff_people` are superadmin-only by RLS, and `staff_role_save` / `staff_role_delete` / `staff_person_set_access` check `app_metadata.role='superadmin'`. Until 2026-12-21 they were flags on the teacher record in `faculty_state`, which the **plain admin** can write, so the shared office login could grant itself or anyone Fee collection; those flags are now dead data, read by nothing. They are never a new auth role: every gate here is a deny-list on `role='teacher'`, so a new role would inherit admin rights. The keys:
- `hostel` is a **visibility** gate only; capture-table RLS is `authenticated`.
- `timetable` is a **real database boundary**, enforced by the function below.
- `reports` is a **visibility** gate only; the page reads tables every staff session can already read and sends nothing.
- `results` (2026-12-04) is a **visibility** gate only: it shows the Exams page's upload controls. `exams` / `exam_results` / `exam_absences` RLS is `authenticated`, so any teacher session can already write them (see Known gaps).
- `attendanceLogs` (2026-12-04) is a **visibility** gate only: it shows Attendance → Lecture log and Homework / Notes, without their send buttons. `lecture_absences` / `lecture_submissions` / `homework_pending` RLS is `authenticated`; the send endpoints 403 every teacher regardless.
- `fees` (2026-12-16) is a **real database boundary**: `is_fee_staff()` is `staff_has_permission('fees')`.

**Staff logins (2026-12-21).** `api/teacher-account.js` is **superadmin only** (the shared admin login 403s), and `delete`/`reset` reach only `role='teacher'` accounts. Before 2026-12-21 the plain admin could call it, and `delete`/`reset` matched the email across every auth user, so the superadmin's own password could be reset from the shared office login. A login for staff who do not teach is written to `staff_people.login_email` by the service role and removed again if that write fails; `delete` clears it. A `staff_people_login_guard` trigger refuses a login email on a teacher's row and an email that belongs to a teacher record, so one login can never resolve to two people.

- **`public.save_timetable(p_patch, p_known_version)`** is the project's **first `SECURITY DEFINER` function**, and the only way a teacher can change `faculty_state`. It:
  - admits only callers with `app_metadata.role='teacher'` who hold the `timetable` permission (`staff_has_permission`, read live, so taking it away takes effect on the next save; before 2026-12-21 it read a `timetableAccess` flag on the teacher record);
  - accepts only `timetables`, `timetableMappings` and `examSchedules`;
  - refuses creating, deleting, renaming or re-branching a timetable, and refuses retiming or deleting an existing slot;
  - applies the same `updated_at` version guard as the admin save.

  `search_path` is pinned to `''`. `EXECUTE` is revoked from `public`/`anon` and granted to `authenticated` only. Migration: `supabase/migrations/20261008064944_create_save_timetable.sql`. A test pins its key list to the client's and its access check to `staff_has_permission`. Supabase's advisor reports it as a WARN (`authenticated_security_definer_function_executable`, lint 0029). **That is intentional; do not revoke `EXECUTE`.** Signed-in teachers must be able to call it, and its own checks are the boundary.
- **What a compromised teacher password with the `timetable` permission reaches**, beyond a plain teacher: it can rewrite the timetable grid, the mappings (which teacher teaches what) and the exam schedule. It can't touch the syllabus, settings, teacher list, send history, or any past absence's clock time.

The student "auth" is mobile-number-only — there is no password and no OTP. Anyone who knows or guesses a student's mobile number can read their data via the student portal. This is an accepted trade-off for the coaching context (mobile numbers are not secret, and students should not need to remember a password).

A login number may be the student's **own** mobile or any entry in their `parent_mobiles[]` — a parent reaching their child's dashboard is intended (same accountability stance as the WhatsApp alerts). The blast radius of a known number is therefore unchanged: it still resolves only to the student(s) that number belongs to. When one number is linked to **two or more** students (siblings sharing a parent number), the endpoint returns a candidate list and the client shows a picker; see the `lwsId` validation rule in "Student portal — RLS bypass".

---

## Row Level Security

| Table | RLS | Policy |
|---|---|---|
| `faculty_state` | Enabled | Read: authenticated. Write: authenticated **except** `role='teacher'`. A teacher with the `timetable` permission writes the three timetable keys only, through the `save_timetable` `SECURITY DEFINER` function (2026-10-08). |
| `students`, `student_batches`, `student_attendance`, `students_meta` | Enabled | Authenticated users only |
| `exams`, `exam_results` | Enabled | Authenticated users only |
| `class_reports`, `student_plans` | Enabled | Authenticated read / insert / delete |
| `homework_pending` | Enabled | Authenticated users only |
| **`teacher_feedback`** | Enabled | **Superadmin only** — `(auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin'`. The **first role-restricted policy** in the project: a normal admin (no role claim) cannot read or write it. This is a real DB-level boundary, not just a UI gate. |
| `student_logins` | Enabled | **Authenticated read only** (`authenticated can read`). Deliberately **no insert policy** — the only writer is `api/student-login.js` via the service role, which bypasses RLS. Fixed 2026-08-11. |
| `faculty_state_backup_selfstudy_20260730` | Enabled | **No policies = service-role only.** Dead 30-July snapshot; RLS enabled 2026-08-11 (see Known gaps for the delete review date). |

Component-level visibility (which features render for which mode) is enforced in the UI via `useMode()` / the `isSuperadmin` store flag and acts as defence-in-depth on top of RLS. **UI gating is not a security boundary by itself** — anyone able to obtain a Supabase session for an authenticated user can read any RLS-permitted table directly. The teacher account is not a security boundary against the admin data — it can read everything authenticated users can read; teacher mode is read-only by UI convention, not by RLS. **`teacher_feedback` was believed to be the exception, then found not to be (2026-08-11), and is now genuinely one (2026-09-10).** The policy originally read `auth.jwt() -> 'user_metadata' ->> 'role'`, and `user_metadata` is **self-editable** by any signed-in user via `supabase.auth.updateUser({ data: { role: 'superadmin' } })` — so a teacher could relabel their own account and walk straight through both the teacher-feedback boundary and the `faculty_state` teacher-write denial. **Migrated to `app_metadata` on 2026-09-10**, which only the Admin API (service-role key) can write, and which therefore never reaches a browser.

The migration was: backfill `raw_app_meta_data.role` from `raw_user_meta_data.role` for all 25 accounts → flip the policies → revoke every refresh token and delete every session (32 live), forcing a global re-login so all JWTs carry the new claim. Client and server each read the claim through **one** module — `src/lib/authRole.js` and `api/_authRole.js` — both of which read `app_metadata` **only, with no fallback**, because a fallback would reinstate the hole for any token that simply omits the block. Provisioning (`api/teacher-account.js`, `create_teacher_account.js`) now writes `app_metadata: { role: 'teacher' }`; `full_name` stays in `user_metadata` as display data, so a teacher editing their own name cannot touch their role.

**The three `faculty_state` deny-lists briefly named `user_metadata` as well, and that was deliberate.** RLS reads the JWT directly and access tokens are stateless, so the global sign-out could not revoke them; a pre-migration token carries no `app_metadata.role`, and under an `app_metadata`-only deny-list `null IS DISTINCT FROM 'teacher'` is **true** — which would have *granted* those teachers blob writes for the token's remaining lifetime. So they denied on **either** block (a union of denies, strictly stronger than either alone) until the longest-lived pre-migration token expired one TTL after the ~10:35 UTC revocation. **Tightened to `app_metadata` alone the same day**, once that window had passed. Supabase's security advisors now report **zero ERROR-level findings**.

**Superadmin account provenance:** `vilas11shinde@gmail.com` was created directly in `auth.users` + `auth.identities` via SQL (the local env had no service-role key for the Admin API), mirroring an existing working row, with a bcrypt password and `raw_user_meta_data = {"role":"superadmin"}` — since migrated so the authoritative claim is `raw_app_meta_data.role`. Password resets / future superadmins should go through the Supabase dashboard or the Admin API, not more hand-rolled SQL.

---

## Student portal — RLS bypass

The student portal does not authenticate to Supabase. RLS would block its reads. The application solves this by routing all student-portal data through `api/student-login.js`, a Vercel serverless function that authenticates with the **service role key** server-side, applies row-level filters in SQL (e.g. `WHERE student_name IN (canonical + variants)`), and returns the filtered payload.

This makes `api/student-login.js` a security-critical file:

- It must filter results by the mobile-number lookup. A bug that returns un-filtered data is a full PII leak.
- It must never log the service role key or include it in any response.
- It must not accept SQL-influencing parameters from the request body (no template substitution into queries).
- **The request body's optional `lwsId` (used by the sibling picker and session restore) is an authorization input, not just a selector.** It is honoured **only when it is in the candidate set computed from the looked-up mobile** — i.e. the number is that student's own or parent number. Trusting a client-supplied `lwsId` on its own would let any caller pull any student's data by guessing an id. Do not relax this check, and do not collapse a multi-candidate (sibling) match to "first hit wins".

The student portal also has a parallel attendance fetch — to bypass RLS, attendance data is passed as a prop from the serverless response into `StudentView` instead of fetched client-side.

---

## Secret management

Secrets are managed at three levels.

| Where it lives | Examples | Risk if leaked |
|---|---|---|
| **Vercel environment** (production) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `WABRIDGE_*`, `SUPABASE_SERVICE_ROLE_KEY`, Gmail SMTP creds, `GOPOST_FAMILIES_SECRET` | Production-equivalent access (`GOPOST_FAMILIES_SECRET`: every current student's and parent's mobile number, nothing else) |
| **Browser bundle** (publicly visible) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Read-only Postgres access subject to RLS — known and accepted |
| **`.env.local`** (developer machine, gitignored) | `SUPABASE_SERVICE_ROLE_KEY` (for one-off scripts), `WABRIDGE_*` (for dev `/api/send-whatsapp`), Gmail SMTP creds | Same as Vercel; never commit |

**Rules:**

- The service role key is **never** present in any code path that runs in the browser. It is used only by Node scripts (`migrate_*.js`, `sync_*.js`, `create_teacher_account.js`) and by Vercel serverless functions where it lives in `process.env`.
- `apiKey` (Anthropic API key, if ever used in-app) is held in memory only — never persisted to disk, JSON, or localStorage. See [`GUARDRAILS.md`](./GUARDRAILS.md).
- No secrets in `git log`. If a secret was committed and pushed, rotate it immediately rather than rewriting history.
- `.env.local` is gitignored. Verify before any `git add -A`.

---

## Hand-created tables default to RLS OFF — the 2026-08-11 incident

**Two tables were readable with the browser-bundle anon key, bypassing every gate the app assumes.** Both were created by hand via SQL, where **RLS defaults to disabled** — so they silently opted out of the protection every table created through the normal path has. This is a *class* of bug, not two instances: any future hand-created table starts wide open.

| Table | What was exposed | Fixed |
|---|---|---|
| `faculty_state_backup_selfstudy_20260730` | A 30-July snapshot of the `faculty_state` blob whose `studentProfiles` key held **493 student profiles** — name, `mobile`, `parentMobiles`, `dob`, `gender`, `lwsId`, branch, batches, `accountStatus`, `regDate`. Readable **and writable** (anon held `SELECT,INSERT,UPDATE,DELETE,TRUNCATE`). | RLS enabled, no policies → service-role only |
| `student_logins` | Every student's login timestamps + `lws_id`s; anon could also `INSERT`/`TRUNCATE` — i.e. pollute or erase the audit trail. | RLS enabled + `authenticated can read`; **no insert policy** |

**Why the backup table mattered more than it looks.** Student auth is mobile-only, which is defensible *because the mobile number is the gate*. That table **was the list of mobile numbers** — 493 of them, downloadable by anyone who opened devtools on the deployed site. It converted "an attacker must know a number" into "an attacker reads all the numbers, then walks them through `/api/student-login`". The front door was sound; the keys were in the lobby.

**No insert policy on `student_logins`, deliberately.** An earlier draft of this fix granted `anon` INSERT "defensively". That would have preserved exactly the audit-log pollution listed above. The only writer is `api/student-login.js` via the service role, which bypasses RLS — so no policy is needed, and adding one only re-opens the hole.

**Verified at the real REST boundary**, not just in the DB (an internal `select` runs privileged and bypasses RLS, so it proves nothing):

| Probe | Before | After |
|---|---|---|
| anon `GET` either table | full rows | `[]` (empty, matching a locked control table) |
| anon `POST student_logins` | inserted | `401` — `new row violates row-level security policy` |
| service-role `GET` / `POST` | works | works (351 KB blob; insert `201`) |

**Prevention:** `mcp__supabase__get_advisors` (or the Supabase dashboard linter) catches `rls_disabled_in_public` in one call. Run it after **any** hand-written DDL — that is the durable control, not remembering this incident.

**Still open from the same advisor run:** three `rls_references_user_metadata` ERRORs (see Row Level Security above and Known gaps below).

---

## PII inventory

For an audit or a data-subject request, the following tables hold student PII:

| Table | PII columns |
|---|---|
| `students` | `canonical_name`, `mobile`, `dob`, `gender`, `email`, `eis_reg_no`, `parent_mobiles[]`, `name_variants[]`, `evalbee_roll_nos[]` |
| `student_batches` | `lws_id` (FK only — no direct PII) |
| `student_attendance` | `lws_id`, `date`, `status` |
| `student_logins` | `lws_id`, `logged_in_at` |
| `exam_results` | `student_name`, `roll_no`, scores, per-question responses |
| `class_reports`, `student_plans` | `student_name`, free-text plan body (may contain quoted PII) |
| `faculty_state.data.studentProfiles` | Cached subset of `students` (re-overwritten on each admin load). Should be considered stale-PII. |

**Staff PII** (employees, from the EIS pull):

| Table | PII columns | Who reads |
|---|---|---|
| `teacher_attendance`, `teacher_attendance_pulls`, `teacher_leaves` | `teacher_id` / `person_id`, swipe times, leave reasons | superadmin, the person their own rows, and their managers up the chain (2026-12-21) |
| `teacher_eis_links` | `emp_code`, `eis_name` | service role only |
| `staff_members` (2026-12-19) | `name`, `role`, `emp_code` | superadmin only |
| `staff_attendance`, `staff_attendance_pulls` (2026-12-19) | swipe times per day | superadmin, the person their own, and their managers up the chain (2026-12-21) |
| `staff_people` (2026-12-21) | `name`, `designation`, who each person reports to, active/left, role + extras, `login_email` (staff who do not teach) | superadmin only; written through `staff_person_add/update/set_access`, and `login_email` by `api/teacher-account.js` (service role) |
| `staff_roles` (2026-12-21) | role names and their permission keys (no personal data) | superadmin only; written through `staff_role_save/delete` |

The pull file the staff-attendance skill builds holds staff names and emails: session scratchpad only, never the repo, deleted after the save. To remove a staff member: delete their `staff_attendance` and `staff_attendance_pulls` rows, then the `staff_members` row (FKs, no cascade); a later pull adds them back while EIS still lists them.

**Data flow for a student delete request:**

1. `DELETE FROM students WHERE lws_id = '<id>'` — cascades clear `student_batches`, `student_attendance`, `student_logins`. `student_plans.lws_id` is `ON DELETE SET NULL` so plan history persists with the student's name retained in `student_name`. Decide explicitly whether to also delete plan history.
2. `DELETE FROM exam_results WHERE student_name IN (canonical + variants)`. This is the only manual step — there is no FK from exam_results to students.
3. Manually scrub `class_reports.text` and `student_plans.text` if either contains the student's name in narrative.
4. Admin must log out and back in for the in-memory `studentProfiles` cache to refresh.

**Numbers that leave the app (2026-12-16).** GoPost, LWS's marketing app (`gopostapp.vercel.app`), reads every current student's `mobile` and `parent_mobiles[]` (Block / Quit / Inactive left out, the WhatsApp send gate) once an hour through `kind: 'families'` on `api/quiz-import.js`, behind its own `GOPOST_FAMILIES_SECRET`. Only the numbers travel, each marked student or parent: no names, batches, marks or fees. GoPost uses them to answer families who write to the attendance WhatsApp number with "please call the office" and to keep them out of its leads. Each hourly read replaces GoPost's copy, so a deleted or blocked student's numbers leave GoPost within an hour; rotating the secret on both sides cuts the feed off.

There is no automated "right-to-be-forgotten" tool today. If this becomes a recurring need, add a script under the `migrate_*` pattern.

---

## Known gaps and accepted risks

| Gap | Severity | Mitigation / accepted reason |
|---|---|---|
| ~~`student_logins` RLS disabled~~ | ~~High~~ | **FIXED 2026-08-11** — RLS enabled, authenticated read only, no insert policy. See the incident section above. |
| ~~`faculty_state_backup_selfstudy_20260730` anon-readable (493 student profiles)~~ | ~~Critical~~ | **FIXED 2026-08-11** — RLS enabled, service-role only. Data preserved; **delete decision deferred to ~2026-09-11** by explicit choice (it is the only 30-July rollback point, and two small unexplained diffs vs live were noted: `studentProfiles` 6 bytes smaller, `timetableMappings` changed at identical length). Nothing in the codebase references it. |
| ~~`user_metadata` used in 4 RLS policies~~ | ~~High~~ | **FIXED 2026-09-10** — role claim migrated to `app_metadata`; all 25 accounts backfilled, all sessions revoked, both readers (`src/lib/authRole.js`, `api/_authRole.js`) read `app_metadata` with no fallback. `teacher_feedback` is now a real DB boundary. |
| ~~Tighten the 3 `faculty_state` deny-lists to `app_metadata` alone~~ | ~~Low~~ | **DONE 2026-09-10**, one TTL after the token revocation. No `rls_references_user_metadata` findings remain; the advisors report zero ERRORs. |
| No rate limiting on `/api/student-login` | **Medium→High** | **OPEN.** No throttle anywhere in `api/`. Responses distinguish hit (200 + name) from miss (404), so a known-prefix scan enumerates the roster cheaply. Materially worse while any copy of the 493-number list may already be out. Fix belongs in a shared `api/_rateLimit.js` (underscore-prefixed helpers do not count against the 12-function cap). |
| Student payload discloses more than the portal renders | Low→Medium | **OPEN.** `api/student-login.js` returns `parentMobiles`, `dob`, `gender`, and `integrity_incidents.counterpart_name` — the last discloses *another* student's name through a mobile-only gate. Shrinking it reduces the blast radius of every threat at once at zero friction. |
| Student auth is mobile-only (no OTP, no password) | Medium | Accepted, re-affirmed 2026-08-11. Mobile numbers are not secret; the coaching context tolerates this. Note the ceiling: any classmate with your number (every batch WhatsApp group lists them) can open your portal, and only OTP or a real second factor changes that. Throttling makes it non-scalable and detectable, which is the chosen posture. |
| Any teacher session can write exam results | Low→Medium | **OPEN, accepted 2026-12-04.** `exams`, `exam_results` and `exam_absences` have one `authenticated` ALL policy each, so a teacher's JWT can insert, overwrite or delete any exam's results directly, whether or not they hold `resultsAccess`; the permission only decides what the Exams page shows. Teacher Written Quizzes depend on that write access. A real boundary needs teacher writes limited to `created_by = own email` OR `resultsAccess` read from the live `faculty_state` row (the `save_timetable` pattern). Results are not parent-facing until an admin sends them. |
| ~~The plain admin could grant staff permissions~~ | ~~Medium~~ | **FIXED 2026-12-21.** Permissions were flags on the teacher record in `faculty_state`, which the shared admin login can write, so it could switch on Fee collection (a real data boundary) for anyone. Now roles + extras in `staff_people` / `staff_roles`, superadmin-only. |
| ~~The plain admin could reset or delete any login~~ | ~~High~~ | **FIXED 2026-12-21.** `api/teacher-account.js` only refused teachers, and `delete`/`reset` found the target among all auth users, so the shared admin login could reset the superadmin's password. Now superadmin only, and only `role='teacher'` targets. |
| The plain admin can repoint a teacher record's email | Medium | **OPEN (logged 2026-12-21, `SUGGESTIONS.md`).** Who a teacher sign-in is comes from `current_teacher_id()`: the JWT email matched against `faculty_state.timetableTeachers[]`, which the shared admin login can write. Changing a record's email to an account they control would make that account that teacher, with that teacher's permissions (Fee collection included). The Staff page is superadmin-only, but the blob is not. Fix: move teacher identity (email → teacher) into a superadmin-only table, or key it on the register's own email. |
| A login with **no role claim is a full admin** | Medium | **OPEN.** Admin is defined by the *absence* of `app_metadata.role`. An account created outside the Staff page, or one the 2026-09-10 backfill had nothing to copy for, silently gets the admin portal and can write `faculty_state`. Found 2026-10-08: `ashabadhe15@gmail.com`, a teacher, had been an admin since 25 May; fixed by hand. A periodic check that lists role-less accounts other than `official.lwspune@gmail.com` is in `SUGGESTIONS.md`. |
| The admin account is a single shared login | Medium | Accepted today (one institute, two staff members who trust each other). Becomes a problem if expanded. |
| The Supabase anon key is in the browser bundle | Low | Inherent to Supabase architecture. RLS is the enforcement layer; the anon key is not a secret. |
| No CI gate on lint/tests before deploy | Low | Vercel auto-deploys from `main`. Discipline is to run `npm test && npm run lint` locally before pushing. |
| Wabridge auth tokens are long-lived | Low | Rotate in both Vercel env and `.env.local` when needed. No automated rotation. |
| No audit trail for admin mutations | Medium | Decisions log is human-maintained in CLAUDE.md. A real audit would require triggers writing to a log table — not implemented. |

---

## Checklist before adding a new collaborator

- [ ] They have their own Supabase Auth account (do not share credentials).
- [ ] They have read `ARCHITECTURE.md`, `SECURITY.md`, and the global CLAUDE.md preferences.
- [ ] They understand the difference between the anon key (safe in bundle) and the service role key (never in bundle).
- [ ] They know to never run destructive SQL or `--cleanup` flags before verifying row counts.
- [ ] If they are taking on a teacher role, their `user_metadata.role` is set to `'teacher'` via `create_teacher_account.js` rather than promoted to admin.
- [ ] They have their own copy of `.env.local` — never share by email or chat.
