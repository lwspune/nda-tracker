// The status line under a written test, for staff. PURE.
export function writtenTestStatus(test, { hasExam = false } = {}) {
  switch (test.status) {
    case 'uploading': return { label: 'Upload not finished', tone: 'amber' }
    case 'waiting': return { label: 'Waiting for PYQ Vault', tone: 'neutral' }
    case 'pulled': return { label: 'PYQ Vault is grading it', tone: 'neutral' }
    case 'returned': return { label: 'Sent back to PYQ Vault', tone: 'neutral' }
    case 'graded': return { label: 'Graded: review the marks', tone: 'amber' }
    case 'approved': return hasExam
      ? { label: 'Approved: results recorded', tone: 'green' }
      : { label: 'Approved: results not recorded yet', tone: 'amber' }
    default: return { label: test.status, tone: 'neutral' }
  }
}
