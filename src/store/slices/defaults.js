import { loadFromStorage } from '../persist'
import { IS_READ_ONLY } from '../../config'
import { buildDefaultFreqBySubject, buildDefaultMarksBySubject } from '../../lib/ndaFreq'
import { migrateFreq, migrateMarks } from '../../lib/persistence'

export const DEFAULTS = {
  exams: [],
  quizzes: [],
  studentProfiles: {},
  studentList: [],
  savedInsights: { classReport: null, studentPlans: {} },
  ndaFreqBySubject:  buildDefaultFreqBySubject(),
  ndaMarksBySubject: buildDefaultMarksBySubject(),
  apiKey: '',
  lastDeployedAt: null,
  hydrated: IS_READ_ONLY,
  isSuperadmin: false, // session-derived (app_metadata.role==='superadmin'); never persisted
  // The signed-in staff member's own access (my_staff_access): { personId,
  // teacherId, name, status, permissions }. Session-derived like isSuperadmin;
  // keep it OUT of persist.js saveToStorage.
  staffAccess: null,
  // Set once persist.js rejects a save because faculty_state moved under us. Never
  // persisted (it describes this tab's session, not the data) and never cleared in
  // app code — only a reload recovers. Keep OUT of persist.js saveToStorage.
  saveConflict: false,

  syllabusPrograms: [],
  syllabusBatches: [],
  // Batches retired from active teaching. A purely PRESENTATIONAL flag: it hides a
  // batch from the pickers that assign NEW work (uploads, quizzes, timetables) while
  // leaving membership, exams and every analytics surface untouched — an archived
  // batch stays fully filterable on Dashboard / Exams / Item Stats. Nothing that
  // computes a number or validates a value may read it. See BATCH_RETIREMENT.md.
  archivedBatches: [],
  syllabusBatchBranches: {},
  batchProgramAssignments: {},
  batchSyllabusProgress: {},
  timetableTeachers: [],
  timetableMappings: [],
  timetables: [],
  whatsappSendHistory: {},
  lateSendHistory: {},
  lectureMissSendHistory: {},
  examAbsenceSendHistory: {},
  homeworkSendHistory: {},
  branches: [],
  // Monitoring numbers — a copy of one random student's result message is sent
  // here on every real WhatsApp result blast (process observability). Seeded
  // with the predefined number; editable in Settings. Empty array = no monitoring.
  monitorMobiles: ['9021869427'],
  // Warden alert numbers — recipients of the hostel "fell off the chain"
  // unexplained-absence alert (APJ). Empty = no warden alerts. Editable in the
  // Hostel & Mess tab. NOT the same channel as monitorMobiles (safety, not
  // pipeline observability).
  hostelAlertMobiles: [],
  // Per-flow WhatsApp on/off switches, { [flowKey]: { enabled } }. Deliberately
  // EMPTY: an absent entry means on (src/lib/whatsappFlows.js). Seeding seven
  // `enabled: true` entries here would let a stale tab's whole-blob save write
  // them back over a newer `false`. Edited in Settings → WhatsApp.
  whatsappFlows: {},
}

// Merge saved data with defaults (handles missing keys from old versions)
export function hydrate() {
  const saved = loadFromStorage()
  if (!saved) return { ...DEFAULTS }
  const { apiKey: _dropped, ...safeFields } = saved // never restore apiKey from storage
  return {
    ...DEFAULTS,
    ...safeFields,
    savedInsights:           { ...DEFAULTS.savedInsights, ...saved.savedInsights },
    ndaFreqBySubject:        migrateFreq(saved),
    ndaMarksBySubject:       migrateMarks(saved),
    syllabusPrograms:        saved.syllabusPrograms || [],
    // Migration: if syllabusBatches not stored yet, seed from existing assignment keys
    syllabusBatches:         saved.syllabusBatches?.length
                               ? saved.syllabusBatches
                               : Object.keys(saved.batchProgramAssignments || {}),
    archivedBatches:         saved.archivedBatches || [],
    syllabusBatchBranches:   saved.syllabusBatchBranches || {},
    batchProgramAssignments: saved.batchProgramAssignments || {},
    batchSyllabusProgress:   saved.batchSyllabusProgress || {},
    timetableTeachers:       saved.timetableTeachers || [],
    timetableMappings:       saved.timetableMappings || [],
    timetables:              saved.timetables || [],
    branches:                seedBranches(saved),
  }
}

// First-load seed for the canonical branches[] list: union of branch values
// already present on timetables and in syllabusBatchBranches. After the
// first save the user-managed `branches[]` is authoritative — this seed
// only runs while the field is empty.
export function seedBranches(saved) {
  if (saved?.branches?.length) return saved.branches
  const fromTimetables = (saved?.timetables || []).map(t => t.branch).filter(Boolean)
  const fromSyllabus   = Object.values(saved?.syllabusBatchBranches || {}).filter(Boolean)
  return [...new Set([...fromTimetables, ...fromSyllabus])]
}
