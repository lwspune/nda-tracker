---
name: update-data
description: The owner's daily data refresh. Use when the owner says "update data", "update the data", "refresh fees" or /update-data. Exports today's Over Due and EMI reports from EIS in Chrome, imports them into the tracker (dry run, then apply), checks student status and branch moves against EIS's student lists, pulls staff attendance (teachers and other staff) from EIS, and reports today's fee reminders for the owner to send. Student attendance and new-student import will be added here later.
---

# Update data

Today this does fees, a student-status check and staff attendance. Student
attendance and new-student import are planned for this routine but not built:
say so in the report, do not improvise them.

## Rules that do not bend

- **EIS is read-only to you.** Only open pages and press **Export Data**. Never
  click **Send Notification**, **Send Due Notification**, the per-row bells, or
  anything in the SMS-Email menu: those message families from EIS.
- **Sign-in:** click **Sign in** only when the browser has already filled the
  form. Never type or read a password. If the form is empty, or EIS asks for an
  OTP or a CAPTCHA, stop and ask the owner to sign in.
- **No names or numbers in your output.** The import prints counts only; keep it
  that way. Fee data is superadmin-only.
- **Sending is the owner's step.** You import and report; the owner presses
  Send on the Fees page (or tells you to, and you confirm the count first).

## 1. Export from EIS (Claude in Chrome)

1. Open `https://eisdigital.com/cloud/ezeon/dueAndOverDueReport`. If it lands on
   the sign-in page, follow the sign-in rule above.
2. The reports cover the branch selected on the EIS home page ("Institute
   Branches" tiles). Both branches must be in each file: check the export's
   Branch column holds both `APJSCH` and `LWS`. If a file holds one, the import
   refuses it: switch branch on the home page, export again, and switch back to
   LWS when done.
3. **Over Due Report** tab → **Export Data** → choose **All Data** (not Search
   Criteria: the screen view is cut to the last 365 days) → download.
4. **EMI Report** tab → **Export Data** → **All Data** → download.
5. The files land in `C:\Users\vilas\Downloads\` as
   `Over Due Report List <DD MON YYYY>.xls` and `EMI Report List <DD MON YYYY>.xls`.
   Use today's pair; a ` (1)` suffix means a second download of the same day.

## 2. Import (dry run, then apply)

From the nda-tracker checkout:

```
npm run fees:import -- "<Over Due file>" "<EMI file>"
```

Read the dry run before applying. Stop and tell the owner instead of applying when:

- it refuses (wrong order, a branch missing, the two files from different days);
- **Problems** is not 0 (a row whose instalments do not add up to its Amount);
- matched instalments fell by more than a third against **Last import**
  (the database refuses a fall of half or more unless forced);
- **Not in the tracker** grew by more than 5 since the last import.

Otherwise apply:

```
npm run fees:import -- "<Over Due file>" "<EMI file>" --apply
```

Never pass `--force` without the owner's word in chat.

## 3. Check student status against EIS

EIS is the office's record of who has left. The tracker's `account_status` is
what reminders, WhatsApp sends and student login read, so a student who left in
EIS but is Active here would still get fee reminders.

1. Open `https://eisdigital.com/cloud/ezeon/studentSearch`, open the filters
   (⊞ beside the search box) and set two of them, then search:
   - **Batch**: tick both **Current Batch** and **Complete Batch** under Status
     (the box then reads "N all selected!"). With no batch ticked, EIS leaves out
     every student of a completed batch: on 16 Dec 2026 that hid 64 APJSCH and
     128 LWS students, among them 11 APJ students the owner asked about.
   - **Archive Status**: **Both**. The default, *Not Archive*, leaves out every
     student who has left.
   On 16 Dec 2026 that gave APJSCH 264 and LWS 269 students. Then the Student **Export Data**
   link → keep **Search Criteria** → the **first** "Export To" icon (Excel,
   `.xls`). **Never the second icon (CSV)**: EIS's CSV does not quote fields, so
   a comma in an address shifts every later column. One CSV copied address
   fragments into Added By for 32 students; the script now refuses `.csv` and any
   file whose columns are out of place.
   The export covers the branch selected on the EIS home page and has **no
   Branch column**, so export once per branch (switch branch on the home page
   tiles, then switch back to LWS) and note which file came from which. The file
   is named `Student List <DD MON YYYY>.xls` or
   `Student Search List <DD MON YYYY>.xls`.
2. Run it (it writes; `--dry` first only to try an unfamiliar file):

   ```
   npm run eis:check -- --apj="<APJSCH file>" --lws="<LWS file>"
   ```

   Every run, with the owner's standing OK (2026-12-16, moves 2026-12-20), does three things:
   - copies **Added By** onto each matched student (`students.added_by`, shown on
     the Students page), by the owner's rule: Om Prakash and Chaitanya Takale →
     **Chaitanya Takale**, every other name → **Ravi Nagpurkar**. A blank in EIS
     never clears a stored name.
   - **blocks** every student who left in EIS (a Block/Old account, or archived)
     but is active here, skipping any whose status changed since the read. At
     most 10 at once: more than that blocks **nobody** and prints `NOT BLOCKED`,
     because a misread file looks exactly like that. Then check the files and ask
     the owner, naming the count and the students; only on a yes, run again with
     `--allow-many`. **Except** the students in `KEEP_ACTIVE_DESPITE_EIS`
     (`src/lib/eisStudentCheck.js`): the owner keeps them active whatever EIS says
     (24 Dec 2026). They are never blocked, never counted towards the 10, and
     printed as `kept active (owner's exception)`. Only the owner adds or removes
     someone there; a student the owner says not to block goes on that list, and is
     unblocked by hand (back to `Active`).
   - **moves** every student EIS lists under the other branch, or whose tracker
     batch belongs to the other branch (owner's OK, 2026-12-20): branch set to
     EIS's, the other-branch batches swapped for the tracker batch EIS names, and
     the join logged so their missed papers count only from today. Only through
     the one-to-one list `TRACKER_BATCH_FOR_EIS` in `src/lib/eisStudentCheck.js`:
     EIS batches are coarser than ours (APJ's "11th + 12th NDA - 2026 - 2028" is
     our 11th A **and** B), so a section is never read off EIS. At most 5 at once:
     more moves **nobody** and prints `NOT MOVED`; then check the files and ask
     the owner, and only on a yes run again with `--allow-many-moves`.

   It prints ids only (LWS id + EIS number). Report:
   - **Left in EIS, active here (blocked automatically)**: the LWS ids blocked.
     Give the owner their names in chat (the owner decides by name, not id).
   - **Moved**: the LWS ids moved, with from → to. Give the owner their names in
     chat. **Skipped (edited since the read)**: run again tomorrow, or ask.
   - **Moved in EIS, needs a batch**: nothing was changed. Give the owner the
     names, EIS's batch and the tracker's; the owner picks the batch (Students
     page). When the same EIS batch keeps coming up and always lands in one
     tracker batch, propose adding the pair to `TRACKER_BATCH_FOR_EIS`
     (measure it over every active student first, as on 19 Dec 2026).
   - **Active in EIS, blocked here** and **Branch differs, not moved** (left in
     EIS or blocked here): report only. Never change them; the owner decides.
   - **Not in the tracker** (active / left per branch): report the counts. Adding
     students is not part of this routine yet.
   - **In neither file (not checked)**: report the counts only if they jumped
     since last time (on 16 Dec 2026, all batches + Archive Both: APJSCH 0,
     LWS 1). A jump means an export was cut short or left out completed batches
     or archived students; export it again.
   - **Active in EIS, blocked here** is mostly students of completed batches,
     whose EIS account stays Active (20 on 16 Dec 2026). Report the count, and
     the ids only if it grew.
3. **Batch differences within a branch are not checked**: the owner edits
   sections by hand. Only a batch on the wrong branch is fixed (above).

## 4. Staff attendance

Follow the **staff-attendance** skill (`.claude/skills/staff-attendance/SKILL.md`)
end to end: every employee on both branches, teachers and other staff, over its
range (per branch, from the earlier of the last teacher and staff pull; the
first staff pull starts on 2026-12-01). It is the slow step: one Punch Detail
page per employee.

- If the dry run shows **no problems**, save it (`--apply`) without asking.
- If it shows **any problem**, do not save: show the owner the dry run and
  follow that skill's rules (never guess a teacher link).
- Its output names staff; that is fine in chat (this routine's no-names rule is
  about fee data), but keep the pull file in the scratchpad and delete it after.

## 5. Report

Query today's picture (counts only) and report in a few lines:

- the import: report date, students, instalments, amount, not in the tracker;
- reminders ready today: before-due and overdue counts (the Fees page shows the
  list; sending needs both WhatsApp templates approved and their env vars
  `WABRIDGE_FEE_BEFORE_TEMPLATE_ID` / `WABRIDGE_FEE_OVERDUE_TEMPLATE_ID` set);
- the call list size (over 90 days late);
- the student-status check: the counts from step 3, how many Added By names were
  updated, who, if anyone, was blocked or moved, and who needs a batch (names in
  chat);
- staff attendance: the range per branch, teachers and staff saved per branch,
  and any problem left unsaved;
- "Student attendance and new-student import: not part of this routine yet."

Then the owner sends from the Fees page (nda-tracker.vercel.app → Fees).

## 6. Clean up

Leave the EIS exports in Downloads (they are the owner's record). Delete any
scratch files you made.
