// The PYQ Vault exams an attached question paper can be filed under. The slug is
// the vault's own (EXAM_REGISTRY in the vault's src/lib/exam/examContext.ts); the
// vault's pull refuses a slug it does not know, so a wrong entry here is caught
// there rather than filed in the wrong place. Order = how often LWS runs them.

export const BANK_EXAMS = [
  { slug: 'nda', label: 'NDA' },
  { slug: 'cds', label: 'CDS' },
  { slug: 'afcat', label: 'AFCAT' },
  { slug: 'spi', label: 'SPI (Services Preparatory Institute)' },
  { slug: 'foundation-course', label: 'Foundation Course (Class 9/10)' },
  { slug: 'cbse-10', label: 'CBSE Class 10' },
  { slug: 'mh-ssc-10', label: 'MH State Board Class 10' },
  { slug: 'mh-sb-9', label: 'MH State Board Class 9' },
  { slug: 'cbse-11', label: 'CBSE Class 11' },
  { slug: 'mh-sb-11', label: 'MH State Board Class 11' },
  { slug: 'cbse-12', label: 'CBSE Class 12' },
  { slug: 'mh-hsc-12', label: 'MH HSC Class 12' },
  { slug: 'jee-mains', label: 'JEE Mains' },
  { slug: 'mht-cet', label: 'MHT-CET' },
  { slug: 'neet', label: 'NEET' },
]

export const DEFAULT_BANK_EXAM = 'nda'

export function isBankExam(slug) {
  return BANK_EXAMS.some(e => e.slug === slug)
}
