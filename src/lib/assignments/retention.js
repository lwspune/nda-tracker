// How long a homework hand-in's pages stay in storage (owner, 2026-12-27: 600
// days for a graded one, so a student can open their marked paper all year and
// the next; it was 30). The grade, its comments and its marks are kept forever.
// A rejected or replaced hand-in has no report to show, so it keeps 30 days.
// scripts/grading/purge.js reads these, and every line telling someone how long
// pages are kept is built from them.
export const GRADED_KEEP_DAYS = 600
export const UNGRADED_KEEP_DAYS = 30
export const ABANDONED_DAYS = 2

const DAY = 86_400_000
const ago = (now, days) => new Date(now - days * DAY).toISOString()

export function purgeCutoffs(now = Date.now()) {
  return {
    graded: ago(now, GRADED_KEEP_DAYS),
    rejected: ago(now, UNGRADED_KEEP_DAYS),
    replaced: ago(now, UNGRADED_KEEP_DAYS),
    abandoned: ago(now, ABANDONED_DAYS),
  }
}

export function pagesRemovedNote() {
  return `Your marked pages were removed ${GRADED_KEEP_DAYS} days after grading. The marks and comments above are kept.`
}
