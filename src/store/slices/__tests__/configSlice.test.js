import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createConfigSlice } from '../configSlice'
import { createTimetableSlice } from '../timetableSlice'
import { createSyllabusSlice } from '../syllabusSlice'

// Spy on the Supabase cascade — the in-memory JSONB renames are tested
// directly; the Supabase cascade is fire-and-forget and just verifies the
// helper is called with the right args.
const mockCascade = vi.fn().mockResolvedValue({ studentBatchRows: 0, examRows: 0 })
vi.mock('../batchSupabase', () => ({
  cascadeBatchRenameToSupabase: (...args) => mockCascade(...args),
}))
beforeEach(() => mockCascade.mockClear())

// A stand-in client, so the cascade test does not depend on .env.local: without
// it the real module exports null and the cascade received null (2026-12-19).
const mockClient = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('../../../lib/supabase', () => ({ supabase: mockClient }))

// Compose configSlice with the syllabus + timetable slices so the cascade
// behaviour (renameBatch / deleteBatch / renameBranch) can be exercised
// against a realistic store, not a mock.
function makeStore(initial = {}) {
  let state = {
    branches: [],
    timetables: [],
    examSchedules: [],
    syllabusBatches: [],
    archivedBatches: [],
    studentProfiles: {},
    syllabusBatchBranches: {},
    batchProgramAssignments: {},
    batchSyllabusProgress: {},
    batchChapterTimelines: {},
    timetableTeachers: [],
    timetableMappings: [],
    syllabusPrograms: [],
    ...initial,
  }
  const saves = []
  let slice
  const get = () => ({
    ...state,
    _save: () => saves.push('save'),
    ...Object.fromEntries(Object.entries(slice ?? {}).filter(([, v]) => typeof v === 'function')),
  })
  const set = (fn) => { state = { ...state, ...(typeof fn === 'function' ? fn(state) : fn) } }
  slice = {
    ...createTimetableSlice(set, get),
    ...createSyllabusSlice(set, get),
    ...createConfigSlice(set, get),
  }
  return { get, slice, saves, state: () => state }
}

// ── Branch CRUD ──────────────────────────────────────────────────────────────
describe('addBranch', () => {
  it('adds a branch', () => {
    const { get, slice } = makeStore()
    slice.addBranch('APJ')
    expect(get().branches).toEqual(['APJ'])
  })

  it('trims whitespace', () => {
    const { get, slice } = makeStore()
    slice.addBranch('  LWS Pune  ')
    expect(get().branches).toEqual(['LWS Pune'])
  })

  it('ignores empty', () => {
    const { get, slice } = makeStore()
    slice.addBranch('   ')
    expect(get().branches).toEqual([])
  })

  it('ignores duplicates', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    slice.addBranch('APJ')
    expect(get().branches).toEqual(['APJ'])
  })

  it('saves on add', () => {
    const { saves, slice } = makeStore()
    slice.addBranch('APJ')
    expect(saves).toHaveLength(1)
  })
})

describe('setMonitorMobiles', () => {
  it('replaces the list with normalised 10-digit numbers', () => {
    const { get, slice } = makeStore({ monitorMobiles: [] })
    slice.setMonitorMobiles(['9021869427', '+91 98765 43210'])
    expect(get().monitorMobiles).toEqual(['9021869427', '9876543210'])
  })

  it('keeps only the last 10 digits (strips 91/0 prefixes)', () => {
    const { get, slice } = makeStore({ monitorMobiles: [] })
    slice.setMonitorMobiles(['919021869427', '09021869427'])
    expect(get().monitorMobiles).toEqual(['9021869427'])
  })

  it('drops entries that are not 10 digits', () => {
    const { get, slice } = makeStore({ monitorMobiles: [] })
    slice.setMonitorMobiles(['12345', '', '9021869427'])
    expect(get().monitorMobiles).toEqual(['9021869427'])
  })

  it('collapses duplicates', () => {
    const { get, slice } = makeStore({ monitorMobiles: [] })
    slice.setMonitorMobiles(['9021869427', '9021869427'])
    expect(get().monitorMobiles).toEqual(['9021869427'])
  })

  it('an empty list disables monitoring', () => {
    const { get, slice } = makeStore({ monitorMobiles: ['9021869427'] })
    slice.setMonitorMobiles([])
    expect(get().monitorMobiles).toEqual([])
  })

  it('saves on change', () => {
    const { saves, slice } = makeStore({ monitorMobiles: [] })
    slice.setMonitorMobiles(['9021869427'])
    expect(saves).toHaveLength(1)
  })
})

describe('setHostelAlertMobiles', () => {
  it('normalises to last-10-digit, drops invalid, collapses dupes', () => {
    const { get, slice } = makeStore({ hostelAlertMobiles: [] })
    slice.setHostelAlertMobiles(['+91 90218 69427', '12345', '', '919021869427'])
    expect(get().hostelAlertMobiles).toEqual(['9021869427'])
  })

  it('an empty list disables warden alerts and saves on change', () => {
    const { get, saves, slice } = makeStore({ hostelAlertMobiles: ['9021869427'] })
    slice.setHostelAlertMobiles([])
    expect(get().hostelAlertMobiles).toEqual([])
    expect(saves).toHaveLength(1)
  })
})

describe('renameBranch', () => {
  it('renames the branch in branches[]', () => {
    const { get, slice } = makeStore({ branches: ['LWS Pune'] })
    slice.renameBranch('LWS Pune', 'LWS')
    expect(get().branches).toEqual(['LWS'])
  })

  it('cascades to timetables[].branch', () => {
    const { get, slice } = makeStore({ branches: ['LWS Pune'] })
    slice.addTimetable('LWS Pune', 'Batch A')
    slice.addTimetable('LWS Pune', 'Batch B')
    slice.addTimetable('APJ', 'Other')
    slice.renameBranch('LWS Pune', 'LWS')
    expect(get().timetables.map(t => t.branch)).toEqual(['LWS', 'LWS', 'APJ'])
  })

  it('cascades to examSchedules[].branch', () => {
    const { get, slice } = makeStore({ branches: ['LWS Pune'] })
    slice.addExamSchedule({ date: '2026-06-01', startTime: '9:00 AM', endTime: '11:00 AM', subject: 'Maths', chapter: 'Sets', branch: 'LWS Pune', batchName: 'Batch A', teacherId: null })
    slice.renameBranch('LWS Pune', 'LWS')
    expect(get().examSchedules[0].branch).toBe('LWS')
  })

  it('cascades to syllabusBatchBranches values', () => {
    const { get, slice } = makeStore({
      branches: ['LWS Pune'],
      syllabusBatchBranches: { 'LWS_NDA_2Y_(25-27)_A': 'LWS Pune', 'APJ_10th_Std': 'APJ' },
    })
    slice.renameBranch('LWS Pune', 'LWS')
    expect(get().syllabusBatchBranches).toEqual({ 'LWS_NDA_2Y_(25-27)_A': 'LWS', 'APJ_10th_Std': 'APJ' })
  })

  it('no-op when oldName not in branches[]', () => {
    const { saves, slice } = makeStore({ branches: ['APJ'] })
    const before = saves.length
    slice.renameBranch('Missing', 'New')
    expect(saves.length).toBe(before)
  })

  it('no-op when newName already exists', () => {
    const { get, slice } = makeStore({ branches: ['APJ', 'LWS'] })
    slice.renameBranch('APJ', 'LWS')
    expect(get().branches).toEqual(['APJ', 'LWS'])
  })

  it('no-op when oldName equals newName', () => {
    const { saves, slice } = makeStore({ branches: ['APJ'] })
    const before = saves.length
    slice.renameBranch('APJ', 'APJ')
    expect(saves.length).toBe(before)
  })

  it('trims newName whitespace', () => {
    const { get, slice } = makeStore({ branches: ['Old'] })
    slice.renameBranch('Old', '  New  ')
    expect(get().branches).toEqual(['New'])
  })
})

describe('branchInUseBy', () => {
  it('counts references across timetables, examSchedules, syllabusBatchBranches', () => {
    const { slice } = makeStore({
      branches: ['LWS'],
      syllabusBatchBranches: { 'B1': 'LWS', 'B2': 'LWS', 'B3': 'APJ' },
    })
    slice.addTimetable('LWS', 'X')
    slice.addExamSchedule({ date: '2026-06-01', startTime: '9:00 AM', endTime: '11:00 AM', subject: 'Maths', chapter: 'Sets', branch: 'LWS', batchName: 'X', teacherId: null })
    expect(slice.branchInUseBy('LWS')).toEqual({ timetables: 1, examSchedules: 1, syllabusBatches: ['B1', 'B2'] })
  })

  it('returns zero counts when unused', () => {
    const { slice } = makeStore({ branches: ['Unused'] })
    expect(slice.branchInUseBy('Unused')).toEqual({ timetables: 0, examSchedules: 0, syllabusBatches: [] })
  })
})

describe('deleteBranch', () => {
  it('blocks deletion when used by a timetable', () => {
    const { get, slice } = makeStore({ branches: ['LWS'] })
    slice.addTimetable('LWS', 'X')
    const result = slice.deleteBranch('LWS')
    expect(result.ok).toBe(false)
    expect(result.usage.timetables).toBe(1)
    expect(get().branches).toEqual(['LWS'])
  })

  it('blocks deletion when used by an exam schedule', () => {
    const { slice } = makeStore({ branches: ['LWS'] })
    slice.addExamSchedule({ date: '2026-06-01', startTime: '9:00 AM', endTime: '11:00 AM', subject: 'Maths', chapter: 'Sets', branch: 'LWS', batchName: 'X', teacherId: null })
    const result = slice.deleteBranch('LWS')
    expect(result.ok).toBe(false)
    expect(result.usage.examSchedules).toBe(1)
  })

  it('blocks deletion when referenced by syllabusBatchBranches', () => {
    const { slice } = makeStore({ branches: ['LWS'], syllabusBatchBranches: { 'B1': 'LWS' } })
    const result = slice.deleteBranch('LWS')
    expect(result.ok).toBe(false)
    expect(result.usage.syllabusBatches).toEqual(['B1'])
  })

  it('removes branch when unused', () => {
    const { get, slice } = makeStore({ branches: ['Unused', 'Active'] })
    const result = slice.deleteBranch('Unused')
    expect(result.ok).toBe(true)
    expect(get().branches).toEqual(['Active'])
  })

  it('saves on successful delete', () => {
    const { saves, slice } = makeStore({ branches: ['Unused'] })
    const before = saves.length
    slice.deleteBranch('Unused')
    expect(saves.length).toBe(before + 1)
  })
})

// ── Unified batch CRUD ───────────────────────────────────────────────────────
describe('addBatch', () => {
  it('creates syllabus entry + branch mapping in one call', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    const result = slice.addBatch('APJ_12th', 'APJ')
    expect(result.ok).toBe(true)
    expect(get().syllabusBatches).toEqual(['APJ_12th'])
    expect(get().syllabusBatchBranches).toEqual({ 'APJ_12th': 'APJ' })
  })

  it('rejects empty name', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    const result = slice.addBatch('   ', 'APJ')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('name_required')
    expect(get().syllabusBatches).toEqual([])
  })

  it('rejects empty branch', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    const result = slice.addBatch('X', '')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('branch_required')
    expect(get().syllabusBatches).toEqual([])
  })

  it('rejects branch not in branches[]', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    const result = slice.addBatch('X', 'MissingBranch')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('unknown_branch')
    expect(get().syllabusBatches).toEqual([])
  })

  it('rejects duplicate name (already in syllabusBatches)', () => {
    const { get, slice } = makeStore({ branches: ['APJ'], syllabusBatches: ['X'] })
    const result = slice.addBatch('X', 'APJ')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('duplicate_name')
    expect(get().syllabusBatches).toEqual(['X'])
  })

  it('rejects duplicate name (already a timetable batchName)', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    slice.addTimetable('APJ', 'X')
    const result = slice.addBatch('X', 'APJ')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('duplicate_name')
    expect(get().syllabusBatches).toEqual([])
  })

  it('trims whitespace', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    slice.addBatch('  Y  ', 'APJ')
    expect(get().syllabusBatches).toEqual(['Y'])
    expect(get().syllabusBatchBranches['Y']).toBe('APJ')
  })

  it('rejects name containing a comma (comma is the exam.batch separator)', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    const result = slice.addBatch('Foo, Bar', 'APJ')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('comma_in_name')
    expect(get().syllabusBatches).toEqual([])
  })

  it('rejects name with comma even when other validations would pass', () => {
    const { slice } = makeStore({ branches: ['APJ'] })
    expect(slice.addBatch('A,B', 'APJ').reason).toBe('comma_in_name')
    expect(slice.addBatch(' ,X', 'APJ').reason).toBe('comma_in_name')
  })

  it('a name re-used after archive + delete starts unarchived', () => {
    const { get, slice } = makeStore({ branches: ['APJ'] })
    slice.addBatch('X', 'APJ')
    slice.setBatchArchived('X', true)
    slice.deleteBatch('X')
    expect(slice.addBatch('X', 'APJ').ok).toBe(true)
    expect(get().archivedBatches).toEqual([])
  })
})

describe('renameBatch', () => {
  it('renames in both syllabusBatches[] and timetables[].batchName', () => {
    const { get, slice } = makeStore()
    slice.addSyllabusBatch('OldName')
    slice.addTimetable('APJ', 'OldName')
    slice.renameBatch('OldName', 'NewName')
    expect(get().syllabusBatches).toEqual(['NewName'])
    expect(get().timetables[0].batchName).toBe('NewName')
  })

  it('cascades through syllabus assignments + progress + branch + timelines', () => {
    const { get, slice } = makeStore({
      syllabusBatches: ['OldName'],
      batchProgramAssignments: { 'OldName': ['prog_1'] },
      batchSyllabusProgress:   { 'OldName': { 'prog_1': {} } },
      syllabusBatchBranches:   { 'OldName': 'APJ' },
      batchChapterTimelines:   { 'OldName': { 'prog_1': {} } },
    })
    slice.renameBatch('OldName', 'NewName')
    expect(get().batchProgramAssignments).toEqual({ 'NewName': ['prog_1'] })
    expect(get().batchSyllabusProgress).toEqual({ 'NewName': { 'prog_1': {} } })
    expect(get().syllabusBatchBranches).toEqual({ 'NewName': 'APJ' })
    expect(get().batchChapterTimelines).toEqual({ 'NewName': { 'prog_1': {} } })
  })

  it('cascades to examSchedules[].batchName', () => {
    const { get, slice } = makeStore()
    slice.addTimetable('APJ', 'OldName')
    slice.addExamSchedule({ date: '2026-06-01', startTime: '9:00 AM', endTime: '11:00 AM', subject: 'Maths', chapter: 'Sets', branch: 'APJ', batchName: 'OldName', teacherId: null })
    slice.renameBatch('OldName', 'NewName')
    expect(get().examSchedules[0].batchName).toBe('NewName')
  })

  it('works when batch exists only in syllabus (no timetable yet)', () => {
    const { get, slice } = makeStore()
    slice.addSyllabusBatch('SyllabusOnly')
    slice.renameBatch('SyllabusOnly', 'Renamed')
    expect(get().syllabusBatches).toEqual(['Renamed'])
  })

  it('works when batch exists only in timetables (no syllabus entry)', () => {
    const { get, slice } = makeStore()
    slice.addTimetable('APJ', 'TimetableOnly')
    slice.renameBatch('TimetableOnly', 'Renamed')
    expect(get().timetables[0].batchName).toBe('Renamed')
  })

  it('fires the Supabase cascade (student_batches + exams.batch) with old + new names', () => {
    const { slice } = makeStore()
    slice.addSyllabusBatch('OldName')
    slice.renameBatch('OldName', 'NewName')
    expect(mockCascade).toHaveBeenCalledWith(mockClient, 'OldName', 'NewName')
  })

  it('does NOT fire the cascade for a no-op rename (oldName equals newName)', () => {
    const { slice } = makeStore()
    slice.addSyllabusBatch('Same')
    slice.renameBatch('Same', 'Same')
    expect(mockCascade).not.toHaveBeenCalled()
  })

  it('does NOT fire the cascade when the rename is rejected (newName already exists)', () => {
    const { slice } = makeStore()
    slice.addSyllabusBatch('A')
    slice.addSyllabusBatch('B')
    slice.renameBatch('A', 'B')   // both already in syllabusBatches → rename is rejected
    expect(mockCascade).not.toHaveBeenCalled()
  })

  // A rename that dropped the flag would silently un-archive the batch, putting a
  // retired cohort back into every authoring picker with no visible cause.
  it('carries the archived flag to the new name', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['OldName'], archivedBatches: ['OldName'] })
    slice.renameBatch('OldName', 'NewName')
    expect(get().archivedBatches).toEqual(['NewName'])
  })

  it('leaves other batches archived state untouched on rename', () => {
    const { get, slice } = makeStore({
      syllabusBatches: ['OldName', 'Other'],
      archivedBatches: ['Other'],
    })
    slice.renameBatch('OldName', 'NewName')
    expect(get().archivedBatches).toEqual(['Other'])
  })

  it('does NOT carry the flag when the rename is rejected', () => {
    const { get, slice } = makeStore({
      syllabusBatches: ['A', 'B'],
      archivedBatches: ['A'],
    })
    slice.renameBatch('A', 'B')   // rejected — B already exists
    expect(get().archivedBatches).toEqual(['A'])
  })
})

describe('batchInUseBy', () => {
  it('reports usage across both sides', () => {
    const { slice } = makeStore()
    slice.addSyllabusBatch('X')
    slice.addTimetable('APJ', 'X')
    slice.addExamSchedule({ date: '2026-06-01', startTime: '9:00 AM', endTime: '11:00 AM', subject: 'Maths', chapter: 'Sets', branch: 'APJ', batchName: 'X', teacherId: null })
    expect(slice.batchInUseBy('X')).toEqual({ inSyllabus: true, timetableCount: 1, examScheduleCount: 1, memberCount: 0 })
  })

  it('counts students currently holding the batch', () => {
    const { slice } = makeStore({
      syllabusBatches: ['X'],
      studentProfiles: {
        'Aarav Sharma': { name: 'Aarav Sharma', batches: ['X'], nameVariants: [] },
        'Bina Patil':   { name: 'Bina Patil',   batches: ['X', 'Y'], nameVariants: [] },
        'Chetan K':     { name: 'Chetan K',     batches: ['Y'], nameVariants: [] },
      },
    })
    expect(slice.batchInUseBy('X').memberCount).toBe(2)
  })

  // studentProfiles is indexed by canonical name AND every name variant, so a
  // variant entry would double-count its student (same guard as getBatchMemberNames).
  it('does not double-count a student reached through a name variant', () => {
    const { slice } = makeStore({
      syllabusBatches: ['X'],
      studentProfiles: {
        'Aarav Sharma': { name: 'Aarav Sharma', batches: ['X'], nameVariants: ['A Sharma'] },
        'A Sharma':     { name: 'Aarav Sharma', batches: ['X'], nameVariants: ['A Sharma'] },
      },
    })
    expect(slice.batchInUseBy('X').memberCount).toBe(1)
  })
})

describe('deleteBatch', () => {
  it('blocks deletion when a timetable still exists for the batch', () => {
    const { get, slice } = makeStore()
    slice.addSyllabusBatch('X')
    slice.addTimetable('APJ', 'X')
    const result = slice.deleteBatch('X')
    expect(result.ok).toBe(false)
    expect(get().syllabusBatches).toEqual(['X'])
    expect(get().timetables).toHaveLength(1)
  })

  it('blocks deletion when an exam schedule references the batch', () => {
    const { get, slice } = makeStore()
    slice.addSyllabusBatch('X')
    slice.addExamSchedule({ date: '2026-06-01', startTime: '9:00 AM', endTime: '11:00 AM', subject: 'Maths', chapter: 'Sets', branch: 'APJ', batchName: 'X', teacherId: null })
    const result = slice.deleteBatch('X')
    expect(result.ok).toBe(false)
    expect(get().syllabusBatches).toEqual(['X'])
  })

  it('deletes from syllabus when no timetable/exam references exist', () => {
    const { get, slice } = makeStore()
    slice.addSyllabusBatch('SyllabusOnly')
    const result = slice.deleteBatch('SyllabusOnly')
    expect(result.ok).toBe(true)
    expect(get().syllabusBatches).toEqual([])
  })

  // Deleting a batch students still hold orphans every student_batches row: the name
  // leaves syllabusBatches (so Settings, which lists syllabus ∪ timetables, can no
  // longer see it) while the membership rows survive and keep it in every analytics
  // dropdown forever — unreachable and unfixable. Archive instead.
  it('blocks deletion when students still hold the batch', () => {
    const { get, slice } = makeStore({
      syllabusBatches: ['X'],
      studentProfiles: {
        'Aarav Sharma': { name: 'Aarav Sharma', batches: ['X'], nameVariants: [] },
      },
    })
    const result = slice.deleteBatch('X')
    expect(result.ok).toBe(false)
    expect(result.usage.memberCount).toBe(1)
    expect(get().syllabusBatches).toEqual(['X'])
  })

  it('does NOT prune the archived entry when blocked by members', () => {
    const { get, slice } = makeStore({
      syllabusBatches: ['X'],
      archivedBatches: ['X'],
      studentProfiles: { 'Aarav Sharma': { name: 'Aarav Sharma', batches: ['X'], nameVariants: [] } },
    })
    expect(slice.deleteBatch('X').ok).toBe(false)
    expect(get().archivedBatches).toEqual(['X'])
  })

  it('deletes when no student holds the batch', () => {
    const { get, slice } = makeStore({
      syllabusBatches: ['X'],
      studentProfiles: { 'Aarav Sharma': { name: 'Aarav Sharma', batches: ['Other'], nameVariants: [] } },
    })
    expect(slice.deleteBatch('X').ok).toBe(true)
    expect(get().syllabusBatches).toEqual([])
  })

  // A stale archivedBatches entry would shadow a future batch of the same name:
  // it would be created unarchived but read as archived by every picker.
  it('prunes the archived entry when the batch is deleted', () => {
    const { get, slice } = makeStore({
      syllabusBatches: ['X'],
      archivedBatches: ['X', 'Other'],
    })
    expect(slice.deleteBatch('X').ok).toBe(true)
    expect(get().archivedBatches).toEqual(['Other'])
  })

  it('does NOT prune the archived entry when deletion is blocked', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['X'], archivedBatches: ['X'] })
    slice.addTimetable('APJ', 'X')
    expect(slice.deleteBatch('X').ok).toBe(false)
    expect(get().archivedBatches).toEqual(['X'])
  })
})

// ── Archived batches ─────────────────────────────────────────────────────────
// A purely presentational flag: it hides a batch from the pickers that assign NEW
// work, and is read by nothing that computes a number or validates a value.
describe('setBatchArchived', () => {
  it('archives a batch that exists in syllabusBatches', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['X'] })
    expect(slice.setBatchArchived('X', true)).toEqual({ ok: true })
    expect(get().archivedBatches).toEqual(['X'])
  })

  it('archives a batch that exists only in timetables', () => {
    const { get, slice } = makeStore()
    slice.addTimetable('APJ', 'TimetableOnly')
    expect(slice.setBatchArchived('TimetableOnly', true).ok).toBe(true)
    expect(get().archivedBatches).toEqual(['TimetableOnly'])
  })

  it('unarchives', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['X'], archivedBatches: ['X'] })
    expect(slice.setBatchArchived('X', false)).toEqual({ ok: true })
    expect(get().archivedBatches).toEqual([])
  })

  it('is idempotent — re-archiving does not duplicate the entry', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['X'] })
    slice.setBatchArchived('X', true)
    slice.setBatchArchived('X', true)
    expect(get().archivedBatches).toEqual(['X'])
  })

  it('unarchiving a batch that is not archived is a no-op', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['X'], archivedBatches: ['Y'] })
    expect(slice.setBatchArchived('X', false).ok).toBe(true)
    expect(get().archivedBatches).toEqual(['Y'])
  })

  it('rejects an unknown batch name', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['X'] })
    expect(slice.setBatchArchived('Nope', true)).toEqual({ ok: false, reason: 'unknown_batch' })
    expect(get().archivedBatches).toEqual([])
  })

  it('rejects an empty name', () => {
    const { slice } = makeStore({ syllabusBatches: ['X'] })
    expect(slice.setBatchArchived('  ', true).reason).toBe('unknown_batch')
  })

  it('trims the name before matching', () => {
    const { get, slice } = makeStore({ syllabusBatches: ['X'] })
    expect(slice.setBatchArchived('  X  ', true).ok).toBe(true)
    expect(get().archivedBatches).toEqual(['X'])
  })

  it('persists the change', () => {
    const { slice, saves } = makeStore({ syllabusBatches: ['X'] })
    slice.setBatchArchived('X', true)
    expect(saves.length).toBeGreaterThan(0)
  })

  it('does not persist a rejected call', () => {
    const { slice, saves } = makeStore({ syllabusBatches: ['X'] })
    slice.setBatchArchived('Nope', true)
    expect(saves).toHaveLength(0)
  })
})

describe('setWhatsappFlowEnabled', () => {
  it('switches one flow off and saves', () => {
    const { slice, saves, state } = makeStore({ whatsappFlows: {} })
    expect(slice.setWhatsappFlowEnabled('late', false)).toEqual({ ok: true })
    expect(state().whatsappFlows).toEqual({ late: { enabled: false } })
    expect(saves).toHaveLength(1)
  })

  it('switches it back on without disturbing the other flows', () => {
    const { slice, state } = makeStore({
      whatsappFlows: { late: { enabled: false }, homework: { enabled: false } },
    })
    slice.setWhatsappFlowEnabled('late', true)
    expect(state().whatsappFlows).toEqual({ late: { enabled: true }, homework: { enabled: false } })
  })

  it('works when the key has never been written (legacy blob)', () => {
    const { slice, state } = makeStore()
    slice.setWhatsappFlowEnabled('mentorNudge', false)
    expect(state().whatsappFlows).toEqual({ mentorNudge: { enabled: false } })
  })

  it('rejects an unknown flow without saving', () => {
    const { slice, saves, state } = makeStore({ whatsappFlows: {} })
    expect(slice.setWhatsappFlowEnabled('schedule', false)).toEqual({ ok: false, reason: 'unknown_flow' })
    expect(state().whatsappFlows).toEqual({})
    expect(saves).toHaveLength(0)
  })

  it('does not save when the flow is already in the requested state', () => {
    const { slice, saves } = makeStore({ whatsappFlows: {} })
    expect(slice.setWhatsappFlowEnabled('late', true)).toEqual({ ok: true })
    expect(saves).toHaveLength(0)
  })

  it('coerces the flag to a real boolean', () => {
    const { slice, state } = makeStore({ whatsappFlows: {} })
    slice.setWhatsappFlowEnabled('late', 0)
    expect(state().whatsappFlows.late.enabled).toBe(false)
  })
})
