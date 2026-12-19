---
name: staff-attendance
description: Pull every employee's in and out times from EIS into the tracker's Teachers page — teachers and other staff. Use when the owner says "pull staff attendance", "pull teacher attendance", "update teacher punches" or /staff-attendance; also run as a step of update-data. Reads each employee's Punch Detail page in the owner's Chrome (both branches), dry-runs the save, shows the report, then saves.
---

# Pull staff attendance from EIS

EIS has no all-staff export: each employee's swipes are only on their own
**Punch Detail** page (HRM → Employee List → the employee → Punch Detail). So the
pull is you, in the owner's Chrome (Claude in Chrome), one employee at a time.
Everything you read goes into one JSON file; `npm run staff:save` decides what
to save (`src/lib/teachers/pullPlan.js`, tested) and writes it.

**Every employee is pulled, whatever their role** (owner, 2026-12-19). Anyone
who **is a teacher** is saved to their teacher record (Teachers page, with leave
and lectures), whatever EIS calls their role: Vilas Shinde is "Admin" in EIS and
"Vilas Sir" in Settings → Teachers, and filing him as staff showed him twice.
Faculty match a teacher by saved link, email or name; every other role by saved
link or email only (never by name alone). Everyone left — Manager, Marketing,
Admin, Operator, Accountant, Employee — is saved as **staff**, known by branch +
EIS employee code, shown under "Other staff" on the Teachers page (superadmin
only: in/out per day, nothing else; one card per person even when EIS lists
them at both branches).

Rules:
- **Read only in EIS.** Open pages, set the two date boxes, press the search
  (magnifier) button, read. Never Add / Edit / Delete / Print / SMS / Email,
  never Apply Leave. The ⋮ menu and the name link are safe; the Full View page
  has a **Delete Employee** link — do not go near it.
- The owner is signed in to EIS in Chrome. On a sign-in form, press Login only
  when the browser has already filled it; an empty form, an OTP or a CAPTCHA
  → stop and ask them to sign in. Never type or read a password.
- Keep tool output small: extract with the snippet below, not screenshots.
- The pull file holds staff names and emails: write it to the session
  scratchpad, never into the repo, and delete it after the save.

### Left out of the pull (owner, 2026-12-19)

Do not read these people's pages and do not put them in the pull file, so they
never reach the dry run. Match **name and code together**: both codes are
shared with someone who IS pulled.

| Branch | Code | Name (EIS) | Role | Why |
|---|---|---|---|---|
| LWS Pune | EMP11 | Mr. Suraj Gurav | Faculty | No teacher record. (Shreepad Kulkarni, Accountant, is also EMP11: pull him.) |
| LWS Pune | EMP4 | Mr. Vikas Yadav | Manager | EIS gives him the same code as Ravi Nagpurkar. (Ravi, Manager, is the EMP4 that is pulled.) |

Name them in the report as "left out (owner's list)". Only the owner takes
someone off this list. Anyone else who causes a problem is still a problem.

## 1. Range

One range per branch, used for every employee on that branch: from the
**earlier** of the teachers' and the staff's last pull end (read that day
again: a pull taken during the day caught it part-way, before the evening
swipes) to today. Find it:

```sql
select b.branch,
       least(coalesce((select max(to_date) from teacher_attendance_pulls t where t.branch = b.branch), date '2026-12-01'),
             coalesce((select max(to_date) from staff_attendance_pulls  s where s.branch = b.branch), date '2026-12-01')) as from_date
  from (values ('LWS Pune'), ('APJ')) b(branch);
```

A side that was never pulled starts on **2026-12-01** (the staff pulls began
that month). A re-pull of days already saved is harmless (each range is
replaced, not added to), so reading the teachers again from the staff's
earlier start costs only time.

## 2. Each branch: LWS Pune, then APJSCH

1. Open `https://eisdigital.com/cloud/ezeon/index`. If it lands on **Session
   Expired - 408**, its "Please Login" button opens the sign-in page; follow
   update-data's sign-in rule (press Login only when the browser has already
   filled the form; never type or read a password; an empty form, OTP or
   CAPTCHA → stop and ask). The "Institute Branches" box shows LWS and APJSCH:
   the **"Current Branch"** mark sits on the current one, and while APJSCH is
   current the page also shows a **"Back to Main Branch"** link. Click the
   other tile (`find` "apjsch APJ1618" / "lws Pune", click by ref) to switch.
   **Switch back to LWS at the end of the pull** (the "Back to Main Branch" link
   is then gone).
2. HRM → **Employee List** (`/cloud/ezeon/employeeSearch`). Read the list with
   `javascript_tool`. The data rows carry extra leading cells, so find the code
   cell, not a fixed column; the page shows 25 rows (`select[name=pagingRow]`),
   so check the count is under that. The snippet also reads each person's EIS
   `employeeId` out of their name link, which step 3 uses:

   ```js
   (() => { const out = []; document.querySelectorAll('tr').forEach(r => {
     const c = [...r.cells].map(x => x.innerText.replace(/\s+/g, ' ').trim())
     const i = c.findIndex(v => /^EMP\d+$/.test(v)); if (i < 0) return
     const h = [...r.querySelectorAll('a')].map(a => (a.getAttribute('href') || '') + (a.getAttribute('onclick') || ''))
       .find(s => /employeeFullView/.test(s)) || ''
     const id = /(\d{4,})/.exec(h.split('employeeFullView')[1] || '')?.[1]
     out.push([c[i], c[i + 1], c[c.length - 2], id].join('|')) })
     return { n: out.length, all: out.join(' / ') } })()
   ```

   Keep **every** row (`code|name|role|employeeId`) except the owner's
   left-out list above; the role goes into the pull file as EIS shows it. If
   `n` is 25, raise the page size (`pagingRow`) and read again before trusting
   the list. One person can be on both branches' lists, usually under a
   different code and id; pull each branch's page. **Two people can share a
   code within one branch** (LWS EMP4 and EMP11 on 2026-12-19): the save
   refuses a shared staff code, so report it rather than guessing.
3. For each employee, these four steps. Put **three employees in one
   `browser_batch`** (12 steps plus 3 s waits); it took 34 employees about
   12 batches on 2026-12-19. No need to go back to the list between people:
   `doAction` works from any EIS page.
   1. Open their *Employee Full View* directly:
      `doAction('../ezeon/employeeFullView','employeeId',<employeeId>); 'ok'`
   2. Read **Login Id** (the cell under the "Login Id" header; for non-Faculty
      it is often a phone number or blank, which is fine: only Faculty are
      matched by it), keep it in `sessionStorage` (the next page load wipes JS
      variables), and click the **Punches** link (not "Punch Monitor"):

      ```js
      (() => { const hd = [...document.querySelectorAll('th,td')].find(c => c.innerText.trim() === 'Login Id')
        let login = ''; if (hd) { const idx = [...hd.parentElement.cells].indexOf(hd), next = hd.parentElement.nextElementSibling
          login = next && next.cells[idx] ? next.cells[idx].innerText.trim() : '' }
        sessionStorage.setItem('__login', login)
        ;[...document.querySelectorAll('a')].find(a => a.innerText.trim() === 'Punches').click()
        return document.title })()
      ```
   3. On *Punch Monitor Detail*: set `[name=dateFrom]` / `[name=dateTo]`
      (DD/MM/YYYY) by JS and click `button.search-btn`. **Not** the first
      magnifier on the page: that is the header's site search.
   4. Run the extraction snippet below (add `login: sessionStorage.getItem('__login')`
      to what it returns). Check `hdrOk`, `from`/`to`, and that `n` equals
      EIS's own "Present N". "Record not available" (`notAvail`, `n` 0) is a
      real zero: no swipes in the range, saved as such. APJSCH showed no swipes
      for anyone in both the Nov–Dec 8 and Dec 1–19 pulls, so an all-empty APJSCH
      is normal, not a broken search.

   Write each batch's results to the scratchpad as you go (one line per
   person), so a failure part-way loses nothing.

   **Return an object from every snippet, never a `key=value ...; ...` string:**
   the Chrome tool withholds output that looks like a cookie
   (`[BLOCKED: Cookie/query string data]`), and a link's raw `href` with a
   query string is withheld the same way.

### Extraction snippet (Punch Monitor Detail page)

Returns the days as one compact string, `Date|Att Status|All Marks;…`. A full
row dump of 18+ days is cut off in the tool output.

```js
(() => {
  const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim()
  const hasMarks = el => [...el.rows].some(r => [...r.cells].some(c => clean(c.innerText) === 'All Marks'))
  // The innermost table holding the "All Marks" header (the page nests tables).
  const t = [...document.querySelectorAll('table')].filter(hasMarks)
    .find(tb => ![...tb.querySelectorAll('table')].some(hasMarks))
  const text = clean(document.body.innerText)
  const notAvail = /Record not available/.test(text)
  if (!t) return { error: 'no table', notAvail }
  const rows = [...t.rows].map(r => [...r.cells].map(c => clean(c.innerText)))
  const h = rows.findIndex(r => r.includes('All Marks')), H = rows[h]
  const di = H.indexOf('Date'), si = H.indexOf('Att Status'), mi = H.indexOf('All Marks')
  // Each day has an IN/OUT bubble row under it: narrower, not a day.
  const data = rows.slice(h + 1).filter(x => x.length >= H.length)
  return {
    empCode: /Emp Code (\S+)/.exec(text)?.[1], name: /Emp Code \S+ Name (.+?) Print/.exec(text)?.[1],
    from: document.querySelector('[name=dateFrom]').value, to: document.querySelector('[name=dateTo]').value,
    hdrOk: H.join(',') === 'Sr.,Date,In Time,Out Time,Total Time,Att Status,All Marks,Emp Shift',
    summary: /Present \d+.*?Without schedule \d+/.exec(text)?.[0], notAvail, n: data.length,
    compact: data.map(r => [r[di], r[si], r[mi]].join('|')).join(';'),
  }
})()
```

If `hdrOk` is false, EIS changed the page: stop and look.

### Pull file

`<scratchpad>/staff-pull-<date>.json`:

```json
{ "employees": [
  { "branch": "LWS Pune", "empCode": "EMP34", "name": "Mr. Vishal Bangar",
    "email": "<login id>", "role": "Faculty", "from": "2026-11-01", "to": "2026-12-08",
    "headers": ["Date", "Att Status", "All Marks"],
    "rows": [["30/11/2026", "P", "10:37 AM,05:25 PM"]] }
] }
```

`rows` is the compact string split on `;` then `|`; an empty string is `[]`.
The parser reads columns by header name, so these three are enough. `role` is
the Employee List's Role cell verbatim: `Faculty` (any case) is matched to a
teacher record by link, email or name; anything else goes to a teacher record
only through a saved link or the email, and is staff otherwise. `email` may be
`""` for staff.

`branch` is what the tracker calls the branch: **"LWS Pune"** for LWS and
**"APJ"** for APJSCH (check `select distinct branch from students` if unsure).

## 3. Dry run, report, save

```
npm run staff:save -- <pull file>
```

Show the owner the dry run: the teachers who will be saved (and how they
matched), the staff, and every problem. Anyone with a problem is saved not at
all. Problems are never guessed away:
- **Matches no teacher / more than one** (Faculty only): ask the owner which
  teacher record it is, then re-run with
  `--link="<branch>:<emp code>=<teacher id>"` (the dry run lists the ids). The
  link is saved, so next time it matches by itself. A Faculty member with no
  teacher record is not turned into staff: the owner decides.
- **A teacher showing under Staff** (their EIS role is not Faculty and their
  Login Id is not the teacher record's email): ask the owner, then re-run with
  `--link=` as above. The link moves them to their teacher record for good. If
  they were already saved as staff, remove their `staff_members` rows and
  `staff_attendance_pulls` rows (and any `staff_attendance` days, after moving
  them) by hand, with the owner's OK.
- **Unreadable row / outside the range / no employee code / in the pull
  twice:** re-open that page and re-extract.

When the owner is happy (or, run from update-data, when the dry run has no
problems): the same command with `--apply`. Then delete the pull file and
report: teachers and staff saved per branch, days, in-only days, problems left.

In and out: the first swipe of the day is in, the last is out; one swipe is in
with no out ("Not punched out"), even a lone evening swipe that EIS labels IN.
EIS's own In Time / Out Time columns say N/A and are ignored.
