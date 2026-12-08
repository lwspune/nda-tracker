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

From the last pull's end date (read that day again: a pull taken during the
day caught it part-way, before the evening swipes) to today. Find it:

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
   `javascript_tool`. The data rows carry extra leading cells, so find the code
   cell, not a fixed column; the page shows 25 rows (`select[name=pagingRow]`),
   so check the count is under that:

   ```js
   (() => { const out = []; document.querySelectorAll('tr').forEach(r => {
     const c = [...r.cells].map(x => x.innerText.replace(/\s+/g, ' ').trim())
     const i = c.findIndex(v => /^EMP\d+$/.test(v))
     if (i >= 0) out.push(c[i] + '|' + c[i + 1] + '|' + c[c.length - 2]) })
     return { n: out.length, faculty: out.filter(x => x.endsWith('|Faculty')) } })()
   ```

   Keep only **Role = Faculty**. One person can be on both branches' lists
   (same name and code); pull each branch's page.
3. For each Faculty member (one `browser_batch` per person, 2–3 s waits between
   steps):
   1. Click their name link (JS: the `<a>` whose text is the name) → *Employee
      Full View*. Read **Login Id** (the cell under the "Login Id" header) and
      the Emp Code (title "Employee Full View - … (EMP34)").
   2. Click the **Punches** link on that page (not "Punch Monitor").
   3. On *Punch Monitor Detail*: set `[name=dateFrom]` / `[name=dateTo]`
      (DD/MM/YYYY) by JS and click `button.search-btn`. **Not** the first
      magnifier on the page: that is the header's site search.
   4. Run the extraction snippet below. Check `hdrOk`, `from`/`to`, and that `n`
      equals EIS's own "Present N". "Record not available" (`notAvail`, `n` 0)
      is a real zero: no swipes in the range, saved as such.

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
The parser reads columns by header name, so these three are enough.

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
