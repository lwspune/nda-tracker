import { useState } from 'react'
import { Spinner } from '../../components/ui'
import useStore from '../../store/useStore'

// One Google Drive folder with every student's photos (2026-12-30), instead of
// a sheet per student: PYQ Vault opens the folder and sorts the photos.
//
//   link   - the folder already sent, or null
//   pulled - PYQ Vault has picked it up, so it can be replaced but not removed
//   onLink - told the link after each save, null once it is removed
//
// A teacher may add photos to the folder later. PYQ Vault cannot see that by
// itself, so "I've added more photos" sends the same link again, which queues
// the folder once more.
export default function DriveLinkBox({ testId, link: savedLink, pulled: savedPulled, onLink }) {
  const setDriveLink = useStore(s => s.setWrittenTestDriveLink)
  const [link, setLink] = useState(savedLink)
  const [pulled, setPulled] = useState(savedPulled)
  const [text, setText] = useState(savedLink ?? '')
  const [editing, setEditing] = useState(!savedLink)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [again, setAgain] = useState(false)   // just told PYQ Vault about more photos

  async function save(value, more = false) {
    setBusy(true)
    setError('')
    const r = await setDriveLink(testId, value)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setLink(r.link)
    setText(r.link ?? '')
    setPulled(false)
    setEditing(!r.link)
    setAgain(more)
    onLink?.(r.link)
  }

  return (
    <section aria-labelledby="wt-drive-title" className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2 p-3">
      <h3 id="wt-drive-title" className="font-semibold text-ink">All sheets in one Google Drive folder</h3>
      {editing ? (
        <>
          <p className="text-ink-2">Paste the folder link and PYQ Vault sorts the photos by student.</p>
          <ul className="list-disc pl-5 text-ink-2">
            <li>Keep photos in order: one student at a time, page by page.</li>
            <li>Each student's name or roll number must show on their first page.</li>
            <li>In Drive, set sharing to "Anyone with the link".</li>
          </ul>
          <label className="flex flex-col gap-1">
            <span className="font-semibold">Google Drive folder link</span>
            <input type="url" inputMode="url" className="form-input min-h-[44px]" value={text} disabled={busy}
                   placeholder="https://drive.google.com/drive/folders/…" aria-invalid={!!error}
                   aria-describedby={error ? 'wt-drive-error' : undefined} onChange={e => setText(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary min-h-[44px] px-4" disabled={busy} onClick={() => save(text)}>
              {busy ? <><Spinner size="sm" /> Sending…</> : 'Send link to PYQ Vault'}
            </button>
            {link && <button type="button" className="btn min-h-[44px] px-4" disabled={busy} onClick={() => { setEditing(false); setText(link); setError('') }}>Cancel</button>}
          </div>
        </>
      ) : (
        <>
          <p role="status" className="text-green-800">
            {pulled ? 'PYQ Vault has the link and is sorting the photos.' : again ? 'Done. PYQ Vault will check the folder for new photos.' : 'Link sent to PYQ Vault.'}
          </p>
          <p className="text-ink-2">Adding photos later? Write the student's name or roll number on every page you add. When they are all in the folder, tap the button.</p>
          <button type="button" className="btn btn-primary min-h-[44px] self-start px-4" disabled={busy} onClick={() => save(link, true)}>I've added more photos</button>
          <div className="flex flex-wrap items-center gap-2">
            <a href={link} target="_blank" rel="noopener noreferrer"
               className="inline-flex min-h-[44px] items-center rounded px-1 font-semibold text-accent hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
              Open the folder
            </a>
            <button type="button" className="btn min-h-[44px] px-3" disabled={busy} onClick={() => setEditing(true)}>Change link</button>
            {!pulled && <button type="button" className="btn min-h-[44px] px-3" disabled={busy} onClick={() => save(null)}>Remove link</button>}
          </div>
        </>
      )}
      {error && <p id="wt-drive-error" role="alert" className="text-red-800">{error}</p>}
    </section>
  )
}
