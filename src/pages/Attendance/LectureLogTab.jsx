import { useEffect, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { isFlowEnabled, flowOffMessage } from '../../lib/whatsappFlows'
import FlowOffNote from '../../components/ui/FlowOffNote'
import { getTodaysLectures } from '../../lib/timetable'
import { resolveOnLeave } from '../../lib/analytics/chain'
import { buildAbsentRoster, buildSlotTimeIndex } from '../../lib/absentRoster'
import { buildCaptureUrl, SCHOOL_ATTENDANCE_PATH } from '../../lib/routing'
import { CopyLinkBar } from '../../components/ui'
import MarkAbsenteesModal from './MarkAbsenteesModal'
import FilingBoard from './FilingBoard'

function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

// Impromptu (ad-hoc) lectures have no timetable slot, so we mint a synthetic
// slot_id. The `adhoc_` prefix is what distinguishes them from timetable slots
// (`slot_*`) on reconstruction. Module-level counter keeps ids unique within a
// session; once marked, the id is persisted on the lecture_absences rows.
let _adhocSeq = 0
const mintAdhocId = () => `adhoc_${Date.now().toString(36)}_${(++_adhocSeq).toString(36)}`

// Lecture log: per-period cards for one (date, batch). Faculty clicks a card,
// picks the students who missed that lecture, saves. Cards re-render with the
// new count. Send button hands per-student subject lists to the parent for the
// notification preview modal.
//
// Keying by slot_id (not subject) so two same-subject periods on the same day
// stay independent — see lecture_absences UNIQUE (lws_id, date, slot_id).
export default function LectureLogTab({ initialDate, initialBatch, onSend }) {
  const studentProfiles    = useStore(s => s.studentProfiles)
  const timetables         = useStore(s => s.timetables)
  const mappings           = useStore(s => s.timetableMappings)
  const setForPeriod       = useStore(s => s.setLectureAbsenteesForPeriod)
  const submitLecture      = useStore(s => s.submitLecture)
  const deleteSubmission   = useStore(s => s.deleteLectureSubmission)
  const getAbsencesForDate = useStore(s => s.getLectureAbsencesForDate)
  const getActiveLeaves    = useStore(s => s.getActiveLeaves)
  const endLeave           = useStore(s => s.endLeave)
  // Per-(date, batch) send history — keyed by `${date}|${batchName}` so two
  // batches sent on the same day stay independent. Read here to render the
  // contextual send-button label; AttendancePage writes it after each send.
  const lectureMissSendHistory = useStore(s => s.lectureMissSendHistory)
  // Settings → WhatsApp. The server refuses too (api/_flowGate.js).
  const flowOff = useStore(s => !isFlowEnabled(s.whatsappFlows, 'lectureMiss'))
  const offTitle = flowOff ? flowOffMessage('lectureMiss') : undefined

  const [date, setDate]           = useState(initialDate ?? todayIso())
  const [batchName, setBatchName] = useState(initialBatch ?? '')
  const [absencesBySlot, setAbsencesBySlot] = useState({}) // { slotId: [lwsId] }
  // Open-modal context. null = closed. Otherwise { slotId, subject, adhoc?,
  // startTime?, endTime? } so the save handler can key by slot_id, persist the
  // subject for display, and (for ad-hoc) persist the entered time.
  const [modalSlot, setModalSlot] = useState(null)
  // Impromptu lectures created/reconstructed for this (date, batch).
  // Shape: { slotId, subject, startTime, endTime }.
  const [adhocLectures, setAdhocLectures] = useState([])
  const [adhocForm, setAdhocForm] = useState(null) // null = hidden; else { subject, start, end }
  // Pooled lectures: extra batches whose students also attend this batch's
  // periods (e.g. 6M sitting the 12th's lectures). Union into the roster so
  // present→absent derivation covers them. In-session (re-pick after reload).
  const [extraBatches, setExtraBatches] = useState([])
  // Students on an active leave for `date` (hostel scope). Empty for non-hostel
  // branches → the present/absent toggle just works with nothing locked.
  const [onLeaveIds, setOnLeaveIds] = useState(() => new Set())
  const [leaveRowByLwsId, setLeaveRowByLwsId] = useState({}) // lwsId → { id } for "mark returned"
  const [leaveRefresh, setLeaveRefresh] = useState(0)        // bump to reload leaves
  const [filingRefresh, setFilingRefresh] = useState(0)      // bump to reload the filing board
  // Every lecture_absences row for the date, UNFILTERED by batch. The bottom
  // "Absent today" roster follows the batch picker, so with no batch chosen it
  // has to be able to read the whole day — which the batch-scoped grouping in
  // `absencesBySlot` (below) deliberately cannot.
  const [dayAbsenceRows, setDayAbsenceRows] = useState([])

  // Available batches: union of all timetable batch names
  const availableBatches = useMemo(() => {
    const names = new Set(timetables.map(t => t.batchName))
    return [...names].sort()
  }, [timetables])

  // Selected timetable
  const timetable = useMemo(
    () => timetables.find(t => t.batchName === batchName) ?? null,
    [timetables, batchName]
  )

  // Today's periods from the timetable
  const lectures = useMemo(
    () => getTodaysLectures(timetable, date, mappings),
    [timetable, date, mappings]
  )

  // slot_id → lecture for quick lookups (subject + time). Combines timetabled
  // periods AND impromptu lectures so absencesByLwsId (the send payload) picks
  // up ad-hoc absences too — without this merge they'd be silently dropped.
  const lecturesBySlotId = useMemo(() => {
    const map = {}
    for (const lec of lectures) map[lec.slotId] = lec
    for (const a of adhocLectures) {
      map[a.slotId] = { slotId: a.slotId, subject: a.subject, startTime: a.startTime, endTime: a.endTime }
    }
    return map
  }, [lectures, adhocLectures])

  // Roster = the selected batch PLUS any pooled "also attending" batches.
  const rosterBatches = useMemo(
    () => new Set([batchName, ...extraBatches].filter(Boolean)),
    [batchName, extraBatches],
  )

  // Students across the roster batches (deduped, sorted by name).
  const studentsInBatch = useMemo(() => {
    if (!batchName) return []
    const seen = new Set()
    const out = []
    for (const p of Object.values(studentProfiles)) {
      if (!p?.lwsId || seen.has(p.lwsId)) continue
      if (!Array.isArray(p.batches) || !p.batches.some(b => rosterBatches.has(b))) continue
      seen.add(p.lwsId)
      out.push({ lwsId: p.lwsId, name: p.name })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }, [studentProfiles, batchName, rosterBatches])

  const batchIdSet = useMemo(
    () => new Set(studentsInBatch.map(s => s.lwsId)),
    [studentsInBatch]
  )

  // Load existing absences for the date, filter to this batch's students,
  // and group by slot_id so each card reads its own count.
  useEffect(() => {
    if (!date || !batchName) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAbsencesBySlot({})
      setAdhocLectures([])
      return
    }
    let cancelled = false
    getAbsencesForDate(date).then(rows => {
      if (cancelled) return
      const grouped = {}
      const adhocMeta = {} // slotId → { slotId, subject, startTime, endTime } reconstructed from rows
      for (const r of rows) {
        if (!batchIdSet.has(r.lws_id)) continue
        if (!r.slot_id) continue // legacy/orphan rows without slot_id are skipped
        if (!grouped[r.slot_id]) grouped[r.slot_id] = []
        grouped[r.slot_id].push(r.lws_id)
        if (r.slot_id.startsWith('adhoc_') && !adhocMeta[r.slot_id]) {
          adhocMeta[r.slot_id] = {
            slotId: r.slot_id, subject: r.subject,
            startTime: r.start_time ?? null, endTime: r.end_time ?? null,
          }
        }
      }
      setAbsencesBySlot(grouped)
      // Reset ad-hoc cards to those reconstructed from persisted rows. Cards
      // created in-session but never marked (no rows) intentionally don't
      // survive a date/batch switch.
      setAdhocLectures(Object.values(adhocMeta))
    })
    return () => { cancelled = true }
  }, [date, batchName, getAbsencesForDate, batchIdSet])

  // The day's absences for the roster below. Kept as its OWN fetch rather than
  // folded into the effect above: that one also rebuilds the ad-hoc cards from
  // persisted rows, so re-running it after every save would wipe an impromptu
  // card that was saved with nobody absent.
  useEffect(() => {
    if (!date) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDayAbsenceRows([])
      return
    }
    let cancelled = false
    getAbsencesForDate(date).then(rows => { if (!cancelled) setDayAbsenceRows(rows ?? []) })
    return () => { cancelled = true }
  }, [date, getAbsencesForDate, filingRefresh])

  // Load the day's active leaves (hostel scope). Empty for non-hostel branches.
  // `date` is YYYY-MM-DD; build IST day bounds for the overlap test.
  useEffect(() => {
    if (!date) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOnLeaveIds(new Set()); setLeaveRowByLwsId({})
      return
    }
    let cancelled = false
    const dayStartIso = `${date}T00:00:00+05:30`
    const dayEndIso = `${date}T23:59:59+05:30`
    getActiveLeaves(dayStartIso, dayEndIso).then(rows => {
      if (cancelled) return
      const ids = resolveOnLeave(
        rows.map(r => ({ lwsId: r.lws_id, fromMs: Date.parse(r.from_ts), toMs: r.to_ts == null ? null : Date.parse(r.to_ts) })),
        Date.parse(dayStartIso), Date.parse(dayEndIso),
      )
      const byId = {}
      for (const r of rows) if (ids.has(r.lws_id) && !byId[r.lws_id]) byId[r.lws_id] = { id: r.id }
      setOnLeaveIds(ids)
      setLeaveRowByLwsId(byId)
    })
    return () => { cancelled = true }
  }, [date, getActiveLeaves, leaveRefresh])

  // Teacher reported an on-leave student PRESENT → they're back. Close the leave
  // as of the END OF THE PREVIOUS day, so `date` itself is a normal (markable)
  // day, then reload so the row unlocks.
  async function handleMarkReturned(lwsId) {
    const row = leaveRowByLwsId[lwsId]
    if (!row?.id) return
    const prevEnd = new Date(`${date}T00:00:00+05:30`)
    prevEnd.setMilliseconds(prevEnd.getMilliseconds() - 1)
    const ok = await endLeave(row.id, prevEnd.toISOString())
    if (ok) setLeaveRefresh(n => n + 1)
  }

  async function handleSavePeriod(lwsIds) {
    if (!modalSlot?.slotId) return
    // Timetabled cards call the 4-arg form (time re-derived from the timetable
    // at send-time); ad-hoc cards pass the entered time so it persists.
    const ok = modalSlot.adhoc
      ? await setForPeriod(date, modalSlot.slotId, modalSlot.subject, lwsIds,
          { startTime: modalSlot.startTime ?? null, endTime: modalSlot.endTime ?? null })
      : await setForPeriod(date, modalSlot.slotId, modalSlot.subject, lwsIds)
    if (ok) {
      setAbsencesBySlot(prev => ({ ...prev, [modalSlot.slotId]: lwsIds }))
      // Record the filing here too, so a period the office marked centrally
      // doesn't sit on the outstanding list waiting for a teacher who already
      // has nothing to do. `source` keeps the two paths distinguishable.
      await submitLecture({
        date,
        slotId: modalSlot.slotId,
        batchName,
        subject: modalSlot.subject,
        absentCount: lwsIds.length,
        source: 'admin',
      })
      setFilingRefresh(n => n + 1)
    }
  }

  function addAdhocLecture() {
    const subject = (adhocForm?.subject || '').trim()
    if (!subject) return
    setAdhocLectures(prev => [...prev, {
      slotId: mintAdhocId(), subject,
      startTime: (adhocForm.start || '').trim() || null,
      endTime:   (adhocForm.end || '').trim() || null,
    }])
    setAdhocForm(null)
  }

  async function removeAdhocLecture(lec) {
    await setForPeriod(date, lec.slotId, lec.subject, []) // clears any persisted rows
    // …and the filing row. This tab rebuilds ad-hoc cards from the ABSENCE log,
    // so clearing absentees alone makes the card vanish here — but the teacher's
    // /school-attendance page rebuilds them from lecture_submissions, where an
    // orphaned row resurrects a class the office had deleted.
    await deleteSubmission(date, lec.slotId, batchName)
    setAdhocLectures(prev => prev.filter(a => a.slotId !== lec.slotId))
    setAbsencesBySlot(prev => {
      const next = { ...prev }
      delete next[lec.slotId]
      return next
    })
    setFilingRefresh(n => n + 1) // its rows are gone — drop them from the roster too
  }

  // Per-student missed-subject list with time info, derived by looking up the
  // slot in today's lectures. Shape: { lwsId: [{ subject, startTime?, endTime? }] }
  const absencesByLwsId = useMemo(() => {
    const out = {}
    for (const [slotId, ids] of Object.entries(absencesBySlot)) {
      const lec = lecturesBySlotId[slotId]
      if (!lec) continue // slot no longer in today's timetable — skip (drift)
      for (const id of ids) {
        if (!out[id]) out[id] = []
        out[id].push({
          subject:   lec.subject,
          startTime: lec.startTime,
          endTime:   lec.endTime,
        })
      }
    }
    return out
  }, [absencesBySlot, lecturesBySlotId])

  const totalAbsences = Object.values(absencesBySlot).reduce((acc, ids) => acc + ids.length, 0)

  // ── Absent-today roster (bottom of the tab) ────────────────────────────────
  // Timetabled rows persist no time (they re-derive it), so the roster needs a
  // slot → time index spanning every timetable, not just the selected batch's.
  const slotTimes = useMemo(() => buildSlotTimeIndex(timetables), [timetables])

  // Who's already been messaged. Send history is keyed `${date}|${batchName}`,
  // so an all-batches view has to union every batch sent on this date.
  const notifiedLwsIds = useMemo(() => {
    if (batchName) return new Set(lectureMissSendHistory?.[`${date}|${batchName}`]?.notifiedLwsIds || [])
    const ids = new Set()
    for (const [key, record] of Object.entries(lectureMissSendHistory || {})) {
      if (!key.startsWith(`${date}|`)) continue
      for (const id of record?.notifiedLwsIds || []) ids.add(id)
    }
    return ids
  }, [lectureMissSendHistory, date, batchName])

  const absentRoster = useMemo(
    () => buildAbsentRoster({
      rows: dayAbsenceRows,
      studentProfiles,
      slotTimes,
      batchName: batchName || null,
      notifiedLwsIds,
    }),
    [dayAbsenceRows, studentProfiles, slotTimes, batchName, notifiedLwsIds],
  )

  return (
    <div>
      {/* Who has / hasn't filed — teachers now capture their own periods */}
      <FilingBoard date={date} batchName={batchName || null} refreshKey={filingRefresh} />

      {/* The link to hand a teacher who hasn't filed. Sits right under the
          board because that IS the chase action. */}
      <CopyLinkBar
        label="Teacher link"
        url={buildCaptureUrl(SCHOOL_ATTENDANCE_PATH, window.location.origin, import.meta.env.BASE_URL)}
        hint="Teachers sign in here to file attendance for their own periods."
      />

      {/* Pickers */}
      <div className="flex flex-wrap gap-3 items-end mb-5">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-mono uppercase tracking-widest text-ink-3">Date</span>
          <input
            type="date"
            value={date}
            onChange={e => setDate(e.target.value)}
            aria-label="Date"
            className="form-input text-[13px] min-h-[44px] px-3"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-mono uppercase tracking-widest text-ink-3">Batch</span>
          <select
            value={batchName}
            onChange={e => { setBatchName(e.target.value); setExtraBatches([]) }}
            aria-label="Batch"
            className="form-input text-[13px] min-h-[44px] px-3"
          >
            <option value="">— Select batch —</option>
            {availableBatches.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>

        {/* Pooled lectures: batches whose students also sit this batch's periods.
            A <div> (not <label>) — these are toggle buttons, not a form control. */}
        {batchName && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-mono uppercase tracking-widest text-ink-3">Also attending</span>
            <div className="flex flex-wrap gap-1.5 max-w-[420px]">
              {availableBatches.filter(b => b !== batchName).map(b => {
                const on = extraBatches.includes(b)
                return (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setExtraBatches(prev => on ? prev.filter(x => x !== b) : [...prev, b])}
                    aria-pressed={on}
                    className={`text-[11px] px-2 py-1.5 rounded-full border min-h-[36px] ${on ? 'border-accent text-accent bg-accent-soft/40' : 'border-border text-ink-3 hover:text-ink'}`}
                  >{b}</button>
                )
              })}
            </div>
          </div>
        )}
        {/* No onSend = capture only (a teacher): no send button at all. */}
        {onSend && <div className="ml-auto">
          {(() => {
            const history = batchName ? lectureMissSendHistory?.[`${date}|${batchName}`] : null
            const disabled = totalAbsences === 0 || flowOff
            const notifiedSet = new Set(history?.notifiedLwsIds || [])
            const absentIds = Object.keys(absencesByLwsId)
            const pendingCount = absentIds.filter(id => !notifiedSet.has(id)).length
            // No send yet → first-send button.
            if (!history) {
              return (
                <button
                  type="button"
                  onClick={() => onSend?.(absencesByLwsId, date, batchName)}
                  disabled={disabled}
                  title={offTitle}
                  className="btn btn-primary text-[13px] min-h-[44px] px-4 disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="Send Lecture-Miss Notifications"
                >
                  Send Lecture-Miss Notifications
                  {totalAbsences > 0 && <span className="ml-2 opacity-80">({absentIds.length})</span>}
                </button>
              )
            }
            // Some absentees not yet notified (added after send, or failed leg).
            if (pendingCount > 0) {
              return (
                <button
                  type="button"
                  onClick={() => onSend?.(absencesByLwsId, date, batchName)}
                  disabled={disabled}
                  title={offTitle}
                  className="btn btn-primary text-[13px] min-h-[44px] px-4 disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label={`Notify ${pendingCount} pending`}
                >
                  Notify {pendingCount} pending
                </button>
              )
            }
            // Everyone with a logged absence has been notified.
            return (
              <button
                type="button"
                onClick={() => onSend?.(absencesByLwsId, date, batchName)}
                disabled={disabled}
                title={offTitle}
                className="btn text-[13px] min-h-[44px] px-4 disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="All notified · Resend all"
              >
                ✓ All {absentIds.length} notified · Resend all
              </button>
            )
          })()}
          {flowOff && <FlowOffNote flow="lectureMiss" className="block mt-1 text-right" />}
        </div>}
      </div>

      {/* Period cards */}
      {!batchName ? (
        <div className="text-[13px] text-ink-3 italic py-10 text-center">Select a batch to view today's lectures.</div>
      ) : (
        <>
          {/* Add impromptu lecture — available even when nothing is timetabled (e.g. Sunday) */}
          <div className="mb-4">
            {adhocForm === null ? (
              <button
                type="button"
                onClick={() => setAdhocForm({ subject: '', start: '', end: '' })}
                className="btn text-[12px] min-h-[40px] px-3"
                aria-label="Add impromptu lecture"
              >
                + Add impromptu lecture
              </button>
            ) : (
              <div className="card px-4 py-3 flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-ink-3">Subject</span>
                  <input
                    type="text"
                    value={adhocForm.subject}
                    onChange={e => setAdhocForm(f => ({ ...f, subject: e.target.value }))}
                    aria-label="Impromptu lecture subject"
                    placeholder="e.g. Extra Maths Doubt"
                    className="form-input text-[13px] min-h-[40px] px-3"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-ink-3">Start (optional)</span>
                  <input
                    type="text" value={adhocForm.start}
                    onChange={e => setAdhocForm(f => ({ ...f, start: e.target.value }))}
                    aria-label="Impromptu start time" placeholder="3:00 PM"
                    className="form-input text-[13px] min-h-[40px] px-3 w-28"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-ink-3">End (optional)</span>
                  <input
                    type="text" value={adhocForm.end}
                    onChange={e => setAdhocForm(f => ({ ...f, end: e.target.value }))}
                    aria-label="Impromptu end time" placeholder="4:00 PM"
                    className="form-input text-[13px] min-h-[40px] px-3 w-28"
                  />
                </label>
                <button
                  type="button" onClick={addAdhocLecture}
                  disabled={!adhocForm.subject.trim()}
                  className="btn btn-primary text-[12px] min-h-[40px] px-3 disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label="Add lecture"
                >
                  Add lecture
                </button>
                <button
                  type="button" onClick={() => setAdhocForm(null)}
                  className="btn text-[12px] min-h-[40px] px-3"
                  aria-label="Cancel impromptu lecture"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* Hint when no timetabled lectures (impromptu still available above) */}
          {!timetable ? (
            <div className="text-[13px] text-ink-3 italic mb-3">No timetable for this batch — add an impromptu lecture above.</div>
          ) : lectures.length === 0 ? (
            <div className="text-[13px] text-ink-3 italic mb-3">No lectures scheduled for this day — add an impromptu lecture above.</div>
          ) : null}

          {(lectures.length > 0 || adhocLectures.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {lectures.map(lec => {
                const count = (absencesBySlot[lec.slotId] || []).length
                return (
                  <div key={lec.slotId} className="card px-4 py-3">
                    <div className="text-[13px] font-semibold text-ink mb-1">{lec.subject}</div>
                    <div className="text-[11px] font-mono text-ink-3 mb-2">{lec.startTime} – {lec.endTime}</div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[12px] font-mono ${count > 0 ? 'text-red-400' : 'text-ink-3'}`}>{count} absent</span>
                      <button
                        type="button"
                        onClick={() => setModalSlot({ slotId: lec.slotId, subject: lec.subject })}
                        className="btn text-[12px] min-h-[36px] px-3"
                        aria-label={`Mark absentees for ${lec.subject} ${lec.startTime}`}
                      >
                        Mark absentees
                      </button>
                    </div>
                  </div>
                )
              })}
              {adhocLectures.map(lec => {
                const count = (absencesBySlot[lec.slotId] || []).length
                return (
                  <div key={lec.slotId} className="card px-4 py-3 border-dashed">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="text-[13px] font-semibold text-ink">{lec.subject}</div>
                      <button
                        type="button"
                        onClick={() => removeAdhocLecture(lec)}
                        className="text-ink-3 hover:text-red-400 text-[16px] leading-none px-1"
                        aria-label={`Remove impromptu lecture ${lec.subject}`}
                      >
                        ×
                      </button>
                    </div>
                    <div className="text-[11px] font-mono text-ink-3 mb-2">
                      {lec.startTime && lec.endTime ? `${lec.startTime} – ${lec.endTime}` : 'Impromptu'}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[12px] font-mono ${count > 0 ? 'text-red-400' : 'text-ink-3'}`}>{count} absent</span>
                      <button
                        type="button"
                        onClick={() => setModalSlot({ slotId: lec.slotId, subject: lec.subject, adhoc: true, startTime: lec.startTime, endTime: lec.endTime })}
                        className="btn text-[12px] min-h-[36px] px-3"
                        aria-label={`Mark absentees for ${lec.subject}`}
                      >
                        Mark absentees
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Who was actually marked absent. The period cards above only ever show
          a COUNT — the names live inside the mark modal, one period at a time —
          so this is the only place the day reads as a list of students.
          Follows the batch picker: all batches until one is chosen. */}
      {absentRoster.length > 0 && (
        <div className="card px-5 py-4 mt-6" data-testid="absent-roster">
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <span className="text-[12px] font-mono uppercase tracking-widest text-ink-3">
              Absent today {batchName ? `· ${batchName}` : '· all batches'}
            </span>
            <span className="text-[15px] font-extrabold text-ink">
              {absentRoster.length} student{absentRoster.length !== 1 ? 's' : ''}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-border text-[10px] font-mono uppercase tracking-widest text-ink-3">
                  <th className="text-left py-2 pr-3">Student</th>
                  {!batchName && <th className="text-left py-2 pr-3">Batch</th>}
                  <th className="text-left py-2 pr-3">Periods missed</th>
                  <th className="text-left py-2">Notified</th>
                </tr>
              </thead>
              <tbody>
                {absentRoster.map(s => (
                  <tr key={s.lwsId} className="border-b border-border align-top">
                    <td className="py-2 pr-3 text-ink font-semibold whitespace-nowrap">{s.name}</td>
                    {!batchName && (
                      <td className="py-2 pr-3 text-ink-3">
                        {s.batches.length ? s.batches.join(', ') : <span className="italic">unassigned</span>}
                      </td>
                    )}
                    <td className="py-2 pr-3">
                      <div className="flex flex-wrap gap-1.5">
                        {s.periods.map((p, i) => (
                          <span
                            key={`${s.lwsId}|${i}`}
                            className="text-[11px] px-2 py-1 rounded-full border border-red-400/30
                                       bg-red-400/10 text-red-400"
                          >
                            {p.subject ?? 'Lecture'}
                            {p.startTime && <span className="font-mono opacity-70"> {p.startTime}</span>}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2 whitespace-nowrap">
                      {s.notified
                        ? <span className="text-success font-semibold">✓ Sent</span>
                        : <span className="text-yellow-400 font-semibold">Pending</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <MarkAbsenteesModal
        open={modalSlot !== null}
        date={date}
        subject={modalSlot?.subject ?? ''}
        studentsInBatch={studentsInBatch}
        initialAbsentees={modalSlot ? (absencesBySlot[modalSlot.slotId] || []) : []}
        onLeaveIds={onLeaveIds}
        onMarkReturned={handleMarkReturned}
        onSave={handleSavePeriod}
        onClose={() => setModalSlot(null)}
      />
    </div>
  )
}
