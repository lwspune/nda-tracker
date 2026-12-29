// "Add a test" (2026-12-29): one button that asks how a test was marked and
// opens the form that already exists for that way. PURE.
//
// Before it, results came in through three buttons on two pages (+ Offline
// marks, + Add Exam, Grade a written test) plus the teacher's + Written Quiz.
//
//   typed   - "I marked it myself". The office grid (Offline marks) for anyone
//             who may upload results; otherwise a teacher's Written Quiz, which
//             parents see labelled as one.
//   evalbee - the OMR results Excel, for anyone who may upload results.
//   vault   - PYQ Vault checks the answer sheets, for anyone with a subject and
//             batch to send.
//
// The phone scanner is not a choice: it reads sheets for an exam that already
// exists, so it starts from that exam's card (see Sidebar.jsx). A homework
// never becomes an exam (owner, 2026-12-29).

export function addTestChoices({ canUpload = false, canQuiz = false, canVault = false } = {}) {
  const out = []
  if (canUpload) out.push({ id: 'typed', via: 'offline' })
  else if (canQuiz) out.push({ id: 'typed', via: 'quiz' })
  if (canUpload) out.push({ id: 'evalbee' })
  if (canVault) out.push({ id: 'vault' })
  return out
}
