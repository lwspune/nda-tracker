---
name: staff-attendance
description: Pull teachers' in and out times from EIS into the tracker's Teachers page. Use when the owner says "pull staff attendance", "pull teacher attendance", "update teacher punches" or /staff-attendance. Reads each Faculty member's Punch Detail page in the owner's Chrome (both branches), dry-runs the save, shows the report, then saves.
---

# Pull staff attendance from EIS

EIS has no all-staff export: each teacher's swipes are only on their own
**Punch Detail** page (HRM → Employee List → the teacher → Punch Detail). So the
pull is you, in the owner's Chrome (Claude in Chrome), one Faculty member at a
time. Everything you read goes into one JSON file; `npm run staff:save` decides
what to save (`src/lib/teachers/pullPlan.js`, tested) and writes it.

Rules:
- **Read only in EIS.** Open pages, set the two date boxes, press the search
  (magnifier) button, read. Never Add / Edit / Delete / Print / SMS / Email,
  never Apply Leave. The ⋮ menu and the name link are safe; the Full View page
  has a **Delete Employee** link — do not go near it.
- The owner is signed in to EIS in Chrome. If you see a login form, stop and
  ask them to sign in. Never type a password.
- Keep tool output small: extract with the snippet below, not screenshots.
- The pull file holds staff names and emails: write it to the session
  scratchpad, never into the repo, and delete it after the save.

## 1. Range

From the day after the last pull to today. Find the last pull:

```sql
select branch, max(to_date) from teacher_attendance_pulls group by branch;
```

No rows = first pull: use the 1st of last month. A re-pull of days already
saved is harmless (each range is replaced, not added to).

## 2. Each branch: LWS Pune, then APJSCH

1. Open `https://eisdigital.com/cloud/ezeon/index`. The "Institute Branches"
   box shows LWS and APJSCH; the ticked one is current. Click the other tile to
   switch. **Switch back to LWS at the end of the pull.**
2. HRM → **Employee List** (`/cloud/ezeon/employeeSearch`). Read the list with
   `javascript_tool`: Emp Code, Name, Role for every row (set the page size so
   all rows show). Keep only **Role = Faculty**.
3. For each Faculty member:
   1. Click their name → *Employee Full View*. Read **Login Id** (the email) and
      the Emp Code.
   2. Click **Punch Detail**. Set **Date From** / **Date To** (DD/MM/YYYY) to the
      range and press the search button.
   3. Run the extraction snippet below and add its result, plus `branch`,
      `email` and `role`, to the pull file's `employees` list.

### Extraction snippet (Punch Detail page)

```js
(() => {
  const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim()
  const iso = v => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(clean(v)); return m ? `${m[3]}-${m[2]}-${m[1]}` : '' }
  const hasMarks = el => [...el.rows].some(r => [...r.cells].some(c => clean(c.innerText) === 'All Marks'))
  // The innermost table holding the "All Marks" header (the page nests tables).
  const t = [...document.querySelectorAll('table')].filter(hasMarks)
    .find(tb => ![...tb.querySelectorAll('table')].some(hasMarks))
  if (!t) return { error: 'No Punch Detail table on this page' }
  const rows = [...t.rows].map(r => [...r.cells].map(c => clean(c.innerText)))
  const h = rows.findIndex(r => r.includes('All Marks'))
  const text = clean(document.body.innerText)
  return {
    empCode: /Emp Code (\S+)/.exec(text)?.[1] ?? '',
    name: /Emp Code \S+ Name (.+?) Print/.exec(text)?.[1] ?? '',
    from: iso(document.querySelector('[name=dateFrom]')?.value),
    to: iso(document.querySelector('[name=dateTo]')?.value),
    headers: rows[h],
    rows: rows.slice(h + 1),
  }
})()
```

Check each result before moving on: `from`/`to` are the range you set, and the
row count looks like the page. If `error`, stop and look.

### Pull file

`<scratchpad>/staff-pull-<date>.json`:

```json
{ "employees": [
  { "branch": "LWS Pune", "empCode": "EMP34", "name": "Mr. Vishal Bangar",
    "email": "<login id>", "role": "Faculty", "from": "2026-11-01", "to": "2026-12-08",
    "headers": ["Sr.", "Date", "…", "All Marks", "Emp Shift"], "rows": [["1", "30/11/2026", "…"]] }
] }
```

`branch` is what the tracker calls the branch: **"LWS Pune"** for LWS and
**"APJ"** for APJSCH (check `select distinct branch from students` if unsure).

## 3. Dry run, report, save

```
npm run staff:save -- <pull file>
```

Show the owner the dry run: who will be saved (and how they matched), every
problem, and how many people were skipped as not Faculty. Problems are never
guessed away:
- **Matches no teacher / more than one:** ask the owner which teacher record
  it is, then re-run with `--link="<branch>:<emp code>=<teacher id>"` (the dry
  run lists the ids). The link is saved, so next time it matches by itself.
- **Unreadable row / outside the range:** re-open that page and re-extract.

When the owner is happy: the same command with `--apply`. Then delete the pull
file and report: teachers saved per branch, days, in-only days, problems left.

In and out: the first swipe of the day is in, the last is out; one swipe is in
with no out ("Not punched out"), even a lone evening swipe that EIS labels IN.
EIS's own In Time / Out Time columns say N/A and are ignored.
