import { getExamBatches } from '../analytics/filters'
import { buildOfflineRoster } from '../offlineRoster'

// One written test for several batches that wrote the same paper (2026-12-30).
// `batch` holds them comma-joined, the way every exam does, so the published
// result already counts for each batch.

export const testBatches = batch => getExamBatches({ batch })

// Picked batches in the list's order, whatever order they were tapped in.
export const joinBatches = (all, picked) => (all ?? []).filter(b => (picked ?? []).includes(b)).join(', ')

// The subjects this person may grade in every picked batch.
// targets: [{ subject, batchName }]
export function commonSubjects(targets, picked) {
  if (!picked?.length) return []
  const inBatch = b => (targets ?? []).filter(t => t.batchName === b).map(t => t.subject)
  const rest = picked.slice(1).map(b => new Set(inBatch(b)))
  return [...new Set(inBatch(picked[0]))].filter(s => rest.every(set => set.has(s)))
}

// The test's students, each once, with which of its batches they are in.
export function batchRoster(studentProfiles, batch) {
  const names = testBatches(batch)
  return buildOfflineRoster(studentProfiles, names).map(s => ({
    ...s, batches: names.filter(b => (studentProfiles[s.name]?.batches ?? []).includes(b)),
  }))
}

// How many of each batch will be recorded absent. [] for a one-batch test:
// there is nothing to split. A student in two batches counts in both.
export function absentByBatch(studentProfiles, batch, absentNames) {
  const names = testBatches(batch)
  if (names.length < 2) return []
  const absent = new Set(absentNames)
  const roster = batchRoster(studentProfiles, batch)
  return names.map(b => {
    const members = roster.filter(s => s.batches.includes(b))
    return { batch: b, absent: members.filter(s => absent.has(s.name)).length, total: members.length }
  })
}
