// The status line under a written test, for staff. PURE.
//
// Graded in parts (2026-12-28): the test says uploading / open / approved and
// its rounds ([{ round, status, regradeReason, gradedAt }]) say where PYQ
// Vault is. A round graded after the last publish holds late sheets.
export function writtenTestStatus(test, { hasExam = false } = {}) {
  const rounds = test.rounds ?? []
  const away = rounds.filter(r => r.status !== 'graded')
  if (test.status === 'uploading' && test.driveLink) {
    return { label: test.drivePulledAt ? 'PYQ Vault is sorting the photos' : 'Drive link sent to PYQ Vault', tone: 'neutral', stage: 'vault' }
  }
  if (test.status === 'uploading') return { label: 'Upload not finished', tone: 'amber', stage: 'needs' }
  if (away.some(r => r.regradeReason)) return { label: 'Sent back to PYQ Vault', tone: 'neutral', stage: 'vault' }
  if (away.length) return { label: 'With PYQ Vault', tone: 'neutral', stage: 'vault' }
  if (test.status === 'open') return { label: 'Graded: review, then publish', tone: 'amber', stage: 'needs' }
  if (test.status === 'approved') {
    const late = test.publishedAt && rounds.some(r => r.gradedAt && r.gradedAt > test.publishedAt)
    if (late) return { label: 'Late sheets graded: review, then publish again', tone: 'amber', stage: 'needs' }
    return hasExam
      ? { label: 'Published: results recorded', tone: 'green', stage: 'done' }
      : { label: 'Published: results not recorded yet', tone: 'amber', stage: 'needs' }
  }
  return { label: test.status, tone: 'neutral', stage: 'done' }
}
