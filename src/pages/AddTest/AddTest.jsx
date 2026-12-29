import { useState } from 'react'
import useStore from '../../store/useStore'
import { ModalShell } from '../../components/ui'
import WrittenQuizModal from '../SchoolAttendance/WrittenQuizModal'
import UploadWrittenTestModal from '../WrittenTests/UploadWrittenTestModal'

// The one way to add a test's results (2026-12-29; choices.js says who gets
// what). On the Exams page and on the teacher's My Lectures page.
//
// It owns the flows a teacher can start from either page (the Written Quiz and
// a new PYQ Vault test); the office grid and the Excel wizard stay with the
// Exams page, which also opens them for editing, so those come in as callbacks.
//
//   choices        - from addTestChoices
//   date           - the day a new Written Quiz is for
//   quizTargets    - the classes a Written Quiz may be for
//   writtenTargets - the subject and batch pairs a PYQ Vault test may be for

const ICON = {
  typed:   { glyph: '✎', bg: '#e7ecff', fg: '#3b4bd8' },
  evalbee: { glyph: '▦', bg: '#e6f6ec', fg: '#15803d' },
  vault:   { glyph: '✓', bg: '#fff1df', fg: '#b45309' },
}

function choiceText(choice) {
  if (choice.id === 'evalbee') {
    return { label: 'OMR sheets (Evalbee)', desc: 'Upload the results Excel, and the tags file if you have it.' }
  }
  if (choice.id === 'vault') {
    return { label: 'Let PYQ Vault check it', desc: 'Upload the question paper and photos of the answer sheets.' }
  }
  return {
    label: 'I marked it myself',
    desc: choice.via === 'quiz'
      ? "Type each student's marks. Parents see it as a Written Quiz."
      : "Type each student's marks. For unit tests and class tests.",
  }
}

export default function AddTest({
  choices, mode, email, date, quizTargets = [], writtenTargets = [],
  onOffline, onEvalbee, buttonClassName = 'btn btn-primary',
}) {
  const exams = useStore(s => s.exams)
  const studentProfiles = useStore(s => s.studentProfiles)
  const addExam = useStore(s => s.addExam)
  const loadWrittenTests = useStore(s => s.loadWrittenTests)

  const [picking, setPicking] = useState(false)
  const [quizClassPick, setQuizClassPick] = useState(false)
  const [quizTarget, setQuizTarget] = useState(null)
  const [vaultOpen, setVaultOpen] = useState(false)

  function pick(choice) {
    setPicking(false)
    if (choice.id === 'evalbee') return onEvalbee?.()
    if (choice.id === 'vault') return setVaultOpen(true)
    if (choice.via === 'offline') return onOffline?.()
    if (quizTargets.length === 1) return setQuizTarget(quizTargets[0])
    setQuizClassPick(true)
  }

  function saveQuiz(exam) {
    // Absence sync is passed explicitly false: a Written Quiz never messages parents.
    addExam({ ...exam, createdBy: email ?? null }, { syncAbsences: false })
    setQuizTarget(null)
  }

  return (
    <>
      <button type="button" onClick={() => setPicking(true)} disabled={choices.length === 0}
              className={`${buttonClassName} disabled:opacity-40 disabled:cursor-not-allowed`}>
        + Add a test
      </button>

      {picking && (
        <ModalShell title="Add a test" onClose={() => setPicking(false)}>
          <div className="flex flex-col gap-2.5">
            <p className="text-[13px] font-semibold text-ink-2">How was it marked?</p>
            {choices.map(choice => {
              const { label, desc } = choiceText(choice)
              const icon = ICON[choice.id]
              return (
                <button key={choice.id} type="button" onClick={() => pick(choice)}
                        className="flex w-full items-start gap-3 rounded-xl border border-border p-3.5 text-left min-h-[44px]
                                   hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
                  <span aria-hidden="true" className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center rounded-[9px] text-[19px] font-extrabold leading-none"
                        style={{ background: icon.bg, color: icon.fg }}>{icon.glyph}</span>
                  <span>
                    <span className="block text-[14.5px] font-bold text-ink">{label}</span>
                    <span className="mt-0.5 block text-[12.5px] text-ink-3">{desc}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </ModalShell>
      )}

      {quizClassPick && (
        <ModalShell
          title="Written Quiz: which class?"
          onClose={() => setQuizClassPick(false)}
          footer={
            <div className="flex justify-end">
              <button type="button" onClick={() => setQuizClassPick(false)} className="btn text-[13px] min-h-[44px] px-4">Cancel</button>
            </div>
          }
        >
          <div className="space-y-1">
            {quizTargets.map(t => (
              <button key={t.key} type="button"
                      onClick={() => { setQuizTarget(t); setQuizClassPick(false) }}
                      className="w-full text-left px-3 py-2 rounded min-h-[44px] hover:bg-surface-2
                                 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
                <span className="text-[13px] font-semibold text-ink">{t.subject}</span>
                <span className="text-[12px] text-ink-3"> · {t.batchName}</span>
              </button>
            ))}
          </div>
        </ModalShell>
      )}

      <WrittenQuizModal
        open={quizTarget !== null}
        target={quizTarget}
        date={date}
        exams={exams}
        studentProfiles={studentProfiles}
        onSave={saveQuiz}
        onClose={() => setQuizTarget(null)}
      />

      {vaultOpen && (
        <UploadWrittenTestModal targets={writtenTargets} mode={mode} email={email} test={null}
                                onClose={() => { setVaultOpen(false); loadWrittenTests?.() }}
                                onSent={() => setVaultOpen(false)} />
      )}
    </>
  )
}
