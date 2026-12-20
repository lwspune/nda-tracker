import { supabase } from '../../lib/supabase'
import { mergeStudentRecords, keepAddedBy, nextLwsId } from '../../lib/mergeStudents'
import { loadExistingStudents } from '../../lib/students/loadExistingStudents'
import { cleanStaleAbsencesForVariant } from './absenceCleanup'
import { getSession } from './session'
import { movesToLog } from '../../lib/students/batchMoves'

// ── Supabase helpers (online admin mode only) ──────────────────

async function refreshStudents(get) {
  const arr = await loadExistingStudents()
  if (!arr.length) return
  get().importStudentsDB(arr)
}

// A batch edit that adds a batch to a student who already held one is a move: log it,
// so their missed papers count only from the day they joined (student_batch_moves,
// 2026-12-20). joined_on is set by the database (today, IST). A failed log leaves the
// batches saved; the student's missed papers then fall back to their registration date.
async function readBatchState(lwsIds) {
  const { data, error } = await supabase
    .from('students').select('lws_id, branch, student_batches(batch_name)').in('lws_id', lwsIds)
  if (error) {
    console.error('[students] batch read before edit failed:', error)
    return null
  }
  return new Map((data || []).map(s => [s.lws_id, {
    branch: s.branch || '',
    batches: (s.student_batches || []).map(b => b.batch_name),
  }]))
}

async function logBatchMoves(lwsId, before, after, source) {
  if (!before) return
  const rows = movesToLog(before, after).map(m => ({ ...m, lws_id: lwsId, source }))
  if (!rows.length) return
  const { error } = await supabase.from('student_batch_moves').insert(rows)
  if (error) console.error('[students] batch move log failed:', error)
}

// ── Dev helper: full read-transform-write to students_db.json ──

async function persistStudentsDB(get, existing, students) {
  get().importStudentsDB(students)
  await fetch('/api/students-db', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...existing,
      students,
      last_updated: new Date().toISOString().split('T')[0],
    }, null, 2),
  })
}

// ──────────────────────────────────────────────────────────────

export const createStudentSlice = (set, get) => ({
  // Builds studentProfiles in-store from the snake_case students_db array.
  importStudentsDB(students) {
    const profiles = {}
    students.forEach(s => {
      const name = s.canonical_name || s.name
      if (!name) return
      const entry = {
        lwsId:         s.lws_id || '',
        name,
        mobile:        s.mobile || '',
        dob:           s.dob || '',
        gender:        s.gender || '',
        residential:   s.residential ?? true,   // boarder unless explicitly a day-scholar (DB default true)
        branch:        s.branch || '',
        batches:       s.batches || [],
        parentMobiles: s.parent_mobiles || [],
        accountStatus: s.account_status || '',
        comingStatus:  s.coming_status || '',
        regDate:       s.registration_date || '',
        batchJoinedOn: s.batch_joined_on || {},   // { batch: date joined }, from student_batch_moves
        nameVariants:  s.name_variants || [],
        addedBy:       s.added_by || '',   // EIS "Added By", copied by npm run eis:check
      }
      profiles[name] = entry
      ;(s.name_variants || []).forEach(v => {
        if (v && v !== name) profiles[v] = entry
      })
    })
    set({ studentProfiles: profiles, studentList: students })
    get()._save()
    return Object.keys(profiles).length
  },

  // Loads all students from Supabase tables into the store.
  // Called by initStore when a faculty session is active.
  async loadStudentsFromSupabase() {
    if (!supabase) return
    try {
      await refreshStudents(get)
    } catch (_) { /* no-op */ }
  },

  // Set of lws_ids that have opened the student portal at least once. Feeds the
  // Dashboard "never logged in" widget, which subtracts it from the roster.
  //
  // Returns null — never an empty Set — when the read cannot be completed (no
  // session, or a Supabase error). An empty Set is a *claim* that nobody has ever
  // logged in, which would render every student as never-logged-in; the caller
  // must be able to tell "unknown" from "nobody". See
  // [[feedback_silent_fallback_hides_edge_errors]].
  async fetchStudentLoginIds() {
    const session = await getSession()
    if (!session) return null

    const PAGE = 1000
    const ids = new Set()
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('student_logins')
        .select('lws_id')
        .range(from, from + PAGE - 1)
      if (error) {
        console.error('[students] login-id read failed:', error)
        return null
      }
      if (!data?.length) break
      for (const r of data) if (r?.lws_id) ids.add(r.lws_id)
      if (data.length < PAGE) break
    }
    return ids
  },

  // Called by ImportStudentsModal after mergeStudents() produces the merged array.
  async importStudentsFromExcel(mergeResult) {
    const { students, added, updated, unchanged } = mergeResult
    get().importStudentsDB(students)

    const session = await getSession()
    if (session) {
      try {
        const rows = students.map(s => ({
          lws_id:            s.lws_id,
          canonical_name:    s.canonical_name || s.name || '',
          mobile:            s.mobile || '',
          dob:               s.dob || '',
          gender:            s.gender || '',
          email:             s.email || '',
          eis_reg_no:        s.eis_reg_no || '',
          registration_date: s.registration_date || '',
          branch:            s.branch || '',
          account_status:    s.account_status || '',
          coming_status:     s.coming_status || '',
          quit_date:         s.quit_date || '',
          name_variants:     s.name_variants || [],
          evalbee_roll_nos:  s.evalbee_roll_nos || [],
          match_signatures:  s.match_signatures || [],
          parent_mobiles:    s.parent_mobiles || [],
          updated_at:        new Date().toISOString(),
        }))
        await supabase.from('students').upsert(rows, { onConflict: 'lws_id' })
        const lwsIds = students.map(s => s.lws_id).filter(Boolean)
        if (lwsIds.length) {
          await supabase.from('student_batches').delete().in('lws_id', lwsIds)
          const batchRows = students.flatMap(s =>
            (s.batches || []).map(b => ({ lws_id: s.lws_id, batch_name: b }))
          )
          if (batchRows.length) await supabase.from('student_batches').insert(batchRows)
        }
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        const dbPayload = {
          ...(existing || {}),
          students,
          total_students: students.length,
          last_updated: new Date().toISOString().split('T')[0],
        }
        await fetch('/api/students-db', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(dbPayload, null, 2),
        })
      } catch (_) { /* no-op in prod */ }
    }

    return { added, updated, unchanged }
  },

  // Adds ONE student — the record checkNewStudent() built (src/lib/students/newStudent.js).
  //
  // Online it goes through the `add_student` database function, which mints the
  // LWS id under a lock and inserts the student + batches in one transaction. The
  // id is never minted here: the import's client-side nextLwsId() can hand two
  // admins the same number, and its upsert lets the second overwrite the first.
  //
  // Unlike the other actions in this slice, a failure is RETURNED, not swallowed —
  // the form has to tell the admin the student was not added, and why.
  // Returns { ok: true, lwsId } | { ok: false, error }.
  async addStudent(record) {
    if (!record) return { ok: false, error: 'Nothing to save.' }

    const session = await getSession()
    if (session) {
      try {
        const { data, error } = await supabase.rpc('add_student', { p_student: record })
        if (error) {
          console.error('[students] add_student refused:', error)
          return { ok: false, error: error.message || 'The student could not be added.' }
        }
        await refreshStudents(get)
        return { ok: true, lwsId: data }
      } catch (e) {
        console.error('[students] add_student failed:', e)
        return { ok: false, error: e?.message || 'The student could not be added.' }
      }
    }

    // Local dev: students_db.json. One admin, one process, so minting here is safe.
    try {
      const existing = await fetch('/api/students-db').then(r => r.json())
      const students = existing?.students || []
      const eis = String(record.eis_reg_no || '').trim()
      const holder = eis && students.find(s => String(s.eis_reg_no || '').trim() === eis)
      if (holder) {
        return { ok: false, error: `EIS ${eis} already belongs to ${holder.canonical_name} (${holder.lws_id}).` }
      }
      const lwsId = nextLwsId(students)
      const added = { ...record, lws_id: lwsId, evalbee_roll_nos: [], email: record.email || '', quit_date: '' }
      await persistStudentsDB(get, existing || {}, [...students, added])
      return { ok: true, lwsId }
    } catch (e) {
      console.error('[students] add (dev) failed:', e)
      return { ok: false, error: e?.message || 'The student could not be added.' }
    }
  },

  async bulkAssignBatch(lwsIds, batchName) {
    if (!lwsIds?.length || !batchName) return

    const session = await getSession()
    if (session) {
      try {
        const before = await readBatchState(lwsIds)
        const rows = lwsIds.map(id => ({ lws_id: id, batch_name: batchName }))
        await supabase.from('student_batches').upsert(rows, {
          onConflict: 'lws_id,batch_name', ignoreDuplicates: true,
        })
        for (const [id, was] of before || []) {
          if (was.batches.includes(batchName)) continue
          await logBatchMoves(id, was, { ...was, batches: [...was.batches, batchName] }, 'bulk')
        }
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const lwsSet = new Set(lwsIds)
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s => {
          if (!lwsSet.has(s.lws_id)) return s
          const batches = s.batches || []
          return batches.includes(batchName) ? s : { ...s, batches: [...batches, batchName] }
        })
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  async bulkAssignBranch(lwsIds, branchName) {
    if (!lwsIds?.length || !branchName) return

    const session = await getSession()
    if (session) {
      try {
        await supabase.from('students').update({ branch: branchName }).in('lws_id', lwsIds)
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const lwsSet = new Set(lwsIds)
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s =>
          lwsSet.has(s.lws_id) ? { ...s, branch: branchName } : s
        )
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  // Set account_status on many students at once — the bulk counterpart of
  // setAccountStatus, and what makes "block the departing batch" a single action
  // instead of ~3 interactions per student (see BATCH_RETIREMENT.md / OPERATIONS.md).
  // Not one-directional: the same call unblocks, which is how a student who
  // rejoins after their old batch was retired is restored.
  async bulkSetAccountStatus(lwsIds, status) {
    if (!lwsIds?.length || !status) return

    const session = await getSession()
    if (session) {
      try {
        await supabase.from('students')
          .update({ account_status: status, updated_at: new Date().toISOString() })
          .in('lws_id', lwsIds)
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const lwsSet = new Set(lwsIds)
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s =>
          lwsSet.has(s.lws_id) ? { ...s, account_status: status } : s
        )
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  async updateStudentParentMobiles(lwsId, name, parentMobiles) {
    const session = await getSession()
    if (session) {
      try {
        const q = supabase.from('students')
          .update({ parent_mobiles: parentMobiles, updated_at: new Date().toISOString() })
        await (lwsId ? q.eq('lws_id', lwsId) : q.eq('canonical_name', name))
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s => {
          const match = lwsId ? s.lws_id === lwsId : (s.canonical_name || s.name) === name
          return match ? { ...s, parent_mobiles: parentMobiles } : s
        })
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  async updateStudentBranchBatch(lwsId, name, { branch, batches }) {
    const session = await getSession()
    if (session) {
      try {
        let matchId = lwsId
        if (!matchId) {
          const { data } = await supabase
            .from('students').select('lws_id').eq('canonical_name', name).single()
          matchId = data?.lws_id
        }
        if (!matchId) return
        const before = (await readBatchState([matchId]))?.get(matchId)
        await supabase.from('students')
          .update({ branch, updated_at: new Date().toISOString() })
          .eq('lws_id', matchId)
        await supabase.from('student_batches').delete().eq('lws_id', matchId)
        if (batches?.length) {
          await supabase.from('student_batches')
            .insert(batches.map(b => ({ lws_id: matchId, batch_name: b })))
        }
        await logBatchMoves(matchId, before, { branch, batches: batches || [] }, 'editor')
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s => {
          const match = lwsId ? s.lws_id === lwsId : (s.canonical_name || s.name) === name
          return match ? { ...s, branch, batches } : s
        })
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  // Reversible on/off switch for portal access + analytics visibility.
  // 'Block' hides the student from analytics/reports/alerts AND revokes their
  // student-portal login (enforced server-side in api/student-login.js).
  // 'Active' restores both. History is untouched — the opposite of deleteStudent.
  async setAccountStatus(lwsId, status) {
    if (!lwsId) return

    const session = await getSession()
    if (session) {
      try {
        await supabase.from('students')
          .update({ account_status: status, updated_at: new Date().toISOString() })
          .eq('lws_id', lwsId)
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s =>
          s.lws_id === lwsId ? { ...s, account_status: status } : s
        )
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  async addNameVariant(lwsId, variantName) {
    if (!lwsId || !variantName) return

    const session = await getSession()
    if (session) {
      try {
        const { data: student } = await supabase
          .from('students').select('name_variants').eq('lws_id', lwsId).single()
        if (!student) return
        const variants = student.name_variants || []
        if (variants.includes(variantName)) return
        await supabase.from('students')
          .update({ name_variants: [...variants, variantName], updated_at: new Date().toISOString() })
          .eq('lws_id', lwsId)
        // Sweep any pre-link exam_absences rows where this student attended
        // under the just-added variant. Without this, the audit log keeps a
        // stale "absent" entry for an exam the student actually sat.
        await cleanStaleAbsencesForVariant(supabase, lwsId, variantName)
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s => {
          if (s.lws_id !== lwsId) return s
          const variants = s.name_variants || []
          if (variants.includes(variantName)) return s
          return { ...s, name_variants: [...variants, variantName] }
        })
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  async bulkUpdateStudentContacts(edits) {
    if (!edits?.length) return

    const session = await getSession()
    if (session) {
      try {
        await Promise.all(edits.map(edit => {
          const q = supabase.from('students').update({
            branch:         edit.branch,
            mobile:         edit.mobile,
            parent_mobiles: edit.parentMobiles,
            updated_at:     new Date().toISOString(),
          })
          return edit.lwsId ? q.eq('lws_id', edit.lwsId) : q.eq('canonical_name', edit.name)
        }))
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.map(s => {
          const edit = edits.find(e =>
            e.lwsId ? s.lws_id === e.lwsId : (s.canonical_name || s.name) === e.name
          )
          if (!edit) return s
          return { ...s, branch: edit.branch, mobile: edit.mobile, parent_mobiles: edit.parentMobiles }
        })
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },

  // Hard-deletes a student by lws_id. Supabase CASCADEs handle the child rows
  // (student_batches, student_attendance, student_logins are all wiped).
  // student_plans use ON DELETE SET NULL — historical AI plans are preserved
  // under the student_name text column. exam_results are NOT FK-linked, so the
  // student's exam scores stay in the DB under their name string.
  async deleteStudent(lwsId) {
    if (!lwsId) return

    const session = await getSession()
    if (session) {
      try {
        await supabase.from('students').delete().eq('lws_id', lwsId)
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = existing.students.filter(s => s.lws_id !== lwsId)
        if (students.length === existing.students.length) return // not found → no-op
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }

    // Clear the active selection if it pointed at this student
    const active = get().activeStudent
    if (active) {
      const stillExists = get().studentProfiles[active]
      if (!stillExists) set({ activeStudent: null })
    }
  },

  async mergeStudentProfiles(primaryLwsId, secondaryLwsId) {
    if (!primaryLwsId || !secondaryLwsId || primaryLwsId === secondaryLwsId) return

    const session = await getSession()
    if (session) {
      try {
        const [{ data: primary }, { data: secondary }] = await Promise.all([
          supabase.from('students').select('*, student_batches(batch_name)').eq('lws_id', primaryLwsId).single(),
          supabase.from('students').select('*, student_batches(batch_name)').eq('lws_id', secondaryLwsId).single(),
        ])
        if (!primary || !secondary) return

        const mergedBatches = [...new Set([
          ...(primary.student_batches||[]).map(b=>b.batch_name),
          ...(secondary.student_batches||[]).map(b=>b.batch_name),
        ])]
        // Primary wins on scalar fields; merge arrays
        await supabase.from('students').update({
          name_variants:     [...new Set([...primary.name_variants||[], ...secondary.name_variants||[], secondary.canonical_name])]
                               .filter(v => v !== primary.canonical_name),
          evalbee_roll_nos:  [...new Set([...primary.evalbee_roll_nos||[], ...secondary.evalbee_roll_nos||[]])],
          match_signatures:  [...new Set([...primary.match_signatures||[], ...secondary.match_signatures||[]])],
          parent_mobiles:    [...new Set([...primary.parent_mobiles||[], ...secondary.parent_mobiles||[]])],
          added_by:          keepAddedBy(primary, secondary),
          updated_at:        new Date().toISOString(),
        }).eq('lws_id', primaryLwsId)

        await supabase.from('student_batches').delete().eq('lws_id', primaryLwsId)
        if (mergedBatches.length) {
          await supabase.from('student_batches')
            .insert(mergedBatches.map(b => ({ lws_id: primaryLwsId, batch_name: b })))
        }
        await supabase.from('students').delete().eq('lws_id', secondaryLwsId)
        await refreshStudents(get)
      } catch (_) { /* no-op */ }
    } else {
      try {
        const existing = await fetch('/api/students-db').then(r => r.json()).catch(() => null)
        if (!existing?.students) return
        const students = mergeStudentRecords(existing.students, primaryLwsId, secondaryLwsId)
        await persistStudentsDB(get, existing, students)
      } catch (_) { /* no-op */ }
    }
  },
})
