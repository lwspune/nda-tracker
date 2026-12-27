import { useRef } from 'react'
import { ACCEPT, validatePaperFiles } from '../../lib/examPaper/upload'
import { BANK_EXAMS } from '../../lib/examPaper/bankExams'

// Pick a question paper for PYQ Vault to read: one PDF, one Word file, or photos
// of the pages (kept in the order picked, which is the page order), plus which
// exam it belongs to. Used by the Add Exam wizard and AttachPaperModal.
export default function PaperPicker({ files, onFiles, bankExam, onBankExam, idPrefix = 'paper' }) {
  const inputRef = useRef(null)
  const check = files.length > 0 ? validatePaperFiles(files) : null

  function add(list) {
    const picked = Array.from(list || [])
    if (picked.length > 0) onFiles([...files, ...picked])
    if (inputRef.current) inputRef.current.value = ''
  }

  function move(i, dir) {
    const j = i + dir
    if (j < 0 || j >= files.length) return
    const next = [...files]
    ;[next[i], next[j]] = [next[j], next[i]]
    onFiles(next)
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <label htmlFor={`${idPrefix}-files`} className="form-label">Question paper</label>
        <input
          id={`${idPrefix}-files`}
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT}
          onChange={e => add(e.target.files)}
          className="block w-full text-[12px] text-ink-2 min-h-[44px] file:mr-3 file:px-3 file:py-2 file:rounded-md file:border file:border-border file:bg-surface-2 file:text-ink file:font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        />
        <p className="text-[11px] text-ink-3 mt-1">
          One PDF or Word (.docx) file, or photos of each page. Photos are read in the order listed.
        </p>
      </div>

      {files.length > 0 && (
        <ol className="border border-border rounded-xl divide-y divide-border">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 px-3 py-1.5 text-[12px]">
              <span className="font-mono text-ink-3 w-6">{i + 1}.</span>
              <span className="flex-1 truncate" title={f.name}>{f.name}</span>
              <span className="text-ink-3 font-mono">{Math.max(1, Math.round(f.size / 1024))} KB</span>
              {files.length > 1 && (
                <>
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0}
                    className="btn btn-sm btn-secondary min-h-[32px] px-2"
                    aria-label={`Move ${f.name} up`}>↑</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === files.length - 1}
                    className="btn btn-sm btn-secondary min-h-[32px] px-2"
                    aria-label={`Move ${f.name} down`}>↓</button>
                </>
              )}
              <button type="button" onClick={() => onFiles(files.filter((_, k) => k !== i))}
                className="text-ink-3 hover:text-danger min-h-[32px] w-[32px]"
                aria-label={`Remove ${f.name}`}>×</button>
            </li>
          ))}
        </ol>
      )}

      {check && !check.ok && (
        <p className="text-[12px] text-danger" role="alert">{check.error}</p>
      )}

      <div>
        <label htmlFor={`${idPrefix}-exam`} className="form-label">Which exam is this paper for?</label>
        <select
          id={`${idPrefix}-exam`}
          value={bankExam}
          onChange={e => onBankExam(e.target.value)}
          className="form-input"
        >
          {BANK_EXAMS.map(e => <option key={e.slug} value={e.slug}>{e.label}</option>)}
        </select>
      </div>
    </div>
  )
}
