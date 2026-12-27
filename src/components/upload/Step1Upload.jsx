import { useState, useRef } from 'react'
import { parseExcelFull, parseTagsFile } from '../../lib/excel'
import { validateTags, validateGatSubjects } from '../../lib/validateTags'
import { findKeyMismatches, applyKeyChoices } from '../../lib/answerKeyCheck'
import { detectBatch } from '../../lib/matchStudents'
import { Alert, Spinner, DropZone } from '../ui'
import ValidationIssuesPanel from './ValidationIssuesPanel'
import KeyMismatchPanel from './KeyMismatchPanel'
import useStore from '../../store/useStore'
import { useMode } from '../../context/ModeContext'
import PaperPicker from './PaperPicker'
import { DEFAULT_BANK_EXAM } from '../../lib/examPaper/bankExams'
import { validatePaperFiles } from '../../lib/examPaper/upload'

export default function Step1Upload({ onNext, onCancel }) {
  const studentProfiles = useStore(s => s.studentProfiles)
  const ndaFreqBySubject = useStore(s => s.ndaFreqBySubject)
  // Attaching a question paper writes Storage, which the RLS policies allow
  // admins only (a teacher holding "Upload exam results" still uploads results).
  const isAdmin = useMode() === 'admin'
  const [paperFiles, setPaperFiles] = useState([])
  const [bankExam, setBankExam]     = useState(DEFAULT_BANK_EXAM)
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState(null)
  const [xlsxFile, setXlsxFile]       = useState(null)
  const [tagsFile, setTagsFile]       = useState(null)
  const [xlsxDragging, setXlsxDragging] = useState(false)
  const [tagsDragging, setTagsDragging] = useState(false)

  // Validation state
  const [parsedTags, setParsedTags]           = useState(null)
  const [tagIssues, setTagIssues]             = useState([])
  const [fixedTags, setFixedTags]             = useState(null)
  const [tagsSubject, setTagsSubject]         = useState('Maths')
  const [detectedSubjectFromTags, setDetectedSubjectFromTags] = useState(null)

  // Answer-key cross-check (tags "Answer" vs results "Q N Key"). Populated on the
  // first "Extract Details" click; the user resolves each conflict before proceeding.
  const [keyMismatches, setKeyMismatches] = useState([])
  const [keyChoices, setKeyChoices]       = useState({}) // { [q]: 'results' | 'stored' }
  const [keyCheckShown, setKeyCheckShown] = useState(false)

  const xlsxRef = useRef()
  const tagsRef = useRef()

  // Any file change invalidates a computed key cross-check — force it to re-run.
  function resetKeyCheck() {
    setKeyMismatches([])
    setKeyChoices({})
    setKeyCheckShown(false)
  }

  function pickKey(q, source) {
    setKeyChoices(prev => ({ ...prev, [q]: source }))
  }

  function handleXlsxFile(file) {
    setXlsxFile(file)
    resetKeyCheck()
  }

  function handleDrop(e, type) {
    e.preventDefault()
    const file = e.dataTransfer.files[0]
    if (!file) return
    if (type === 'xlsx') { handleXlsxFile(file); setXlsxDragging(false) }
    // tags drop is handled entirely by handleTagsChange — do not set state here
    else setTagsDragging(false)
  }

  async function handleTagsChange(file) {
    setTagsFile(file)
    setParsedTags(null)
    setTagIssues([])
    setFixedTags(null)
    setDetectedSubjectFromTags(null)
    resetKeyCheck()
    if (!file) return

    try {
      const tags = await parseTagsFile(file)

      // Detect primary subject from the tags file's Subject column (if present).
      // Returns 'GAT' when multiple distinct subjects are found (combined exam).
      const detected = detectSubjectFromTags(tags)
      setDetectedSubjectFromTags(detected)

      // For GAT exams: every question must have a Subject value — block if any missing
      if (detected === 'GAT') {
        const { valid, missingQs } = validateGatSubjects(tags)
        if (!valid) {
          const sample = missingQs.slice(0, 3).map(q => `Q${q}`).join(', ')
          const extra = missingQs.length > 3 ? ` (+${missingQs.length - 3} more)` : ''
          setError(`GAT exams require a Subject for every question. Missing: ${sample}${extra}.`)
          return
        }
      }

      // Validate: per-tag subject takes priority (via validateTags internals),
      // fall back to detected subject or Maths. Non-Maths subjects with no freq
      // data skip validation automatically.
      const fallback = detected === 'GAT' ? 'GAT' : (detected || 'Maths')
      const { issues } = validateTags(tags, fallback, ndaFreqBySubject)
      setParsedTags(tags)
      setFixedTags([...tags])
      setTagIssues(issues)
      setTagsSubject(fallback)
    } catch (e) {
      setError(`Tags file error: ${e.message}`)
    }
  }

  // Accept a suggestion — updates fixedTags in memory
  function acceptSuggestion(q, suggestion) {
    setFixedTags(prev => prev.map(t =>
      t.q === q ? { ...t, chapter: suggestion } : t
    ))
    setTagIssues(prev => prev.filter(i => i.q !== q))
  }

  // Accept all suggestions at once
  function acceptAll() {
    const updates = {}
    tagIssues.forEach(i => { if (i.suggestion) updates[i.q] = i.suggestion })
    setFixedTags(prev => prev.map(t =>
      updates[t.q] ? { ...t, chapter: updates[t.q] } : t
    ))
    setTagIssues(prev => prev.filter(i => !i.suggestion))
  }

  // Chapter-name mismatches are WARNINGS, not blockers: correct for NDA tests (typo
  // catch) but wrong for non-NDA papers (e.g. Class-10) whose chapters aren't in the
  // NDA list. Surface them, let the user proceed; accept-suggestion still one-click-fixes
  // genuine typos.
  const hasChapterWarnings = tagIssues.length > 0

  async function handleNext() {
    if (!xlsxFile) { setError('Please upload the Results Excel file.'); return }
    if (paperFiles.length > 0) {
      if (tagsFile) { setError('Use either a tags file or a question paper, not both.'); return }
      const paperCheck = validatePaperFiles(paperFiles)
      if (!paperCheck.ok) { setError(paperCheck.error); return }
    }
    setError(null)
    setLoading(true)

    try {
      const extracted = await parseExcelFull(xlsxFile)

      // Detect batch from student names + profiles
      const batchResult = detectBatch(extracted.students, studentProfiles)

      // Resolve final subject:
      // - tags-file detection is most reliable (explicit data)
      // - GAT exam names contain "GAT" but filename-stripping leaves artifacts like "GAT  1"
      //   so we normalise those to plain 'GAT'
      const looksLikeGAT = /\bgat\b/i.test(extracted.examName)
      const finalSubject = detectedSubjectFromTags ||
        (looksLikeGAT ? 'GAT' : extracted.subject) ||
        'Maths'

      // For GAT exams: if tags exist they must have a Subject column
      let tags = fixedTags || null
      if (finalSubject === 'GAT' && tags) {
        const hasSubjectColumn = tags.some(t => t.subject !== null)
        if (!hasSubjectColumn) {
          setError('GAT exams require a Subject column in the tags file so each question is routed to its subject.')
          setLoading(false)
          return
        }
      }

      // Cross-check the two independent answer keys: tags-file "Answer" vs the
      // results-Excel "Q N Key" (Evalbee). A conflict means one is wrong — surface it
      // and let the user pick, rather than silently letting Evalbee overwrite.
      const answerKeys = extracted.answerKeys || {}
      let keyMismatchList = []
      if (tags) {
        keyMismatchList = findKeyMismatches(tags, answerKeys)

        // First pass with conflicts: show the resolver (default to the Evalbee/results
        // key) and stop here — the user resolves, then clicks again to proceed.
        if (keyMismatchList.length && !keyCheckShown) {
          const defaults = {}
          keyMismatchList.forEach(m => { defaults[m.q] = keyChoices[m.q] || 'results' })
          setKeyMismatches(keyMismatchList)
          setKeyChoices(defaults)
          setKeyCheckShown(true)
          setLoading(false)
          return
        }

        // Shared with the results re-upload path — one rule, one implementation.
        tags = applyKeyChoices(tags, keyMismatchList, keyChoices, answerKeys)
      }

      // Re-validate with the resolved subject so the warning panel reflects the final
      // subject — but chapter mismatches are warnings, not blockers, so don't return.
      if (tags) {
        const { issues } = validateTags(tags, finalSubject, ndaFreqBySubject)
        setTagIssues(issues)
        setTagsSubject(finalSubject)
      }

      let tagsSource = null
      if (tagsFile && tags) {
        tagsSource = `${tagsFile.name} — ${tags.length} questions tagged`
      }

      onNext({
        examName:    extracted.examName,
        examDate:    extracted.examDate,
        subject:     finalSubject,
        markCorrect: extracted.markCorrect,
        markWrong:   extracted.markWrong,
        hasNegative: extracted.hasNegative,
        totalQs:     extracted.totalQs,
        students:    extracted.students,
        tags,
        tagsSource,
        answerKeys,
        // The question paper PYQ Vault will read for the tags (Step4Confirm
        // uploads it with the exam). Empty when a tags file was given.
        paperFiles: tagsFile ? [] : paperFiles,
        bankExam,
        keyMismatches: keyMismatchList.map(m => ({ ...m, chosen: keyChoices[m.q] || 'results' })),
        // Batch detection
        detectedBatch:      batchResult.batch,
        batchConfidence:    batchResult.confidence,
        batchMatchedCount:  batchResult.matchedCount,
        batchTotalCount:    batchResult.totalCount,
        batchCounts:        batchResult.batchCounts,
      })
    } catch (e) {
      setError('Error reading Excel: ' + e.message)
    }
    setLoading(false)
  }

  return (
    <div>
      <Alert type="info">
        <span>ℹ️</span>
        <span>
          Upload your results Excel (required) and an enriched Tags XLSX (optional).
          Chapter names in the tags file must match the approved NDA chapter list exactly.
        </span>
      </Alert>

      <div className="grid grid-cols-2 gap-4 mt-4 mb-4">
        {/* Results Excel */}
        <div>
          <label className="form-label">Results Excel <span className="text-danger">*</span></label>
          <DropZone
            file={xlsxFile}
            dragging={xlsxDragging}
            accept=".xlsx,.xls"
            icon="📊"
            hint="Student responses file"
            inputRef={xlsxRef}
            onDragOver={e => { e.preventDefault(); setXlsxDragging(true) }}
            onDragLeave={() => setXlsxDragging(false)}
            onDrop={e => handleDrop(e, 'xlsx')}
            onChange={e => handleXlsxFile(e.target.files[0])}
          />
        </div>

        {/* Tags XLSX */}
        <div>
          <label className="form-label">
            Tags File
            <span className="text-ink-3 font-normal normal-case tracking-normal ml-1">optional</span>
          </label>
          <DropZone
            file={tagsFile}
            dragging={tagsDragging}
            accept=".xlsx,.xls"
            icon="🏷️"
            hint="Q · Chapter · Subtopic · Question · Options · Answer · Solution · Subject (required for GAT)"
            inputRef={tagsRef}
            onDragOver={e => { e.preventDefault(); setTagsDragging(true) }}
            onDragLeave={() => setTagsDragging(false)}
            onDrop={e => { handleDrop(e, 'tags'); handleTagsChange(e.dataTransfer.files[0] || null) }}
            onChange={e => handleTagsChange(e.target.files[0])}
          />
        </div>
      </div>

      {/* No tags file? Attach the printed paper and PYQ Vault makes the tags. */}
      {isAdmin && !tagsFile && (
        <div className="mb-4 border border-border rounded-xl p-4">
          <div className="text-[12.5px] font-semibold text-ink mb-1">No tags file? Attach the question paper instead</div>
          <p className="text-[11.5px] text-ink-3 mb-3">
            PYQ Vault reads the paper and adds each question's chapter, text and solution to this
            exam a few days later. Grades always come from the results Excel.
          </p>
          <PaperPicker
            files={paperFiles}
            onFiles={setPaperFiles}
            bankExam={bankExam}
            onBankExam={setBankExam}
            idPrefix="wizard-paper"
          />
        </div>
      )}

      {/* Chapter-name warnings — non-blocking */}
      {tagIssues.length > 0 && (
        <ValidationIssuesPanel
          tagIssues={tagIssues}
          tagsSubject={tagsSubject}
          onAccept={acceptSuggestion}
          onAcceptAll={acceptAll}
        />
      )}

      {/* Tags valid confirmation */}
      {tagsFile && parsedTags && !hasChapterWarnings && (
        <div className="mb-4 flex items-center gap-2 px-4 py-2.5 bg-green-50 border border-green-200 rounded-xl text-[12.5px] text-green-900">
          <span>✅</span>
          <span>All {parsedTags.length} chapter names validated — ready to proceed</span>
        </div>
      )}

      {/* Answer-key cross-check — tags "Answer" vs results "Q N Key" */}
      {keyMismatches.length > 0 && (
        <KeyMismatchPanel
          mismatches={keyMismatches}
          choices={keyChoices}
          onPick={pickKey}
        />
      )}

      {error && (
        <Alert type="error">
          <span>⚠️</span><span>{error}</span>
        </Alert>
      )}

      <div className="flex justify-end gap-3 mt-2">
        <button onClick={onCancel} className="btn btn-secondary">Cancel</button>
        <button
          onClick={handleNext}
          disabled={loading || !xlsxFile}
          className="btn btn-primary"
        >
          {loading ? <><Spinner size="sm" /> Reading files…</>
            : keyMismatches.length > 0 ? 'Continue →'
            : 'Extract Details →'}
        </button>
      </div>
    </div>
  )
}

// Returns the subject from tags' Subject column:
// - null when no Subject column present
// - 'GAT' when multiple distinct subjects found (combined exam)
// - single subject name when all tags share one subject
function detectSubjectFromTags(tags) {
  const counts = {}
  tags.forEach(t => { if (t.subject) counts[t.subject] = (counts[t.subject] || 0) + 1 })
  const entries = Object.entries(counts)
  if (!entries.length) return null
  if (entries.length > 1) return 'GAT'
  return entries[0][0]
}
