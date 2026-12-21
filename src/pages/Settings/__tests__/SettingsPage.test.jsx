import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockStore = { isSuperadmin: false }

vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))
// The tabs themselves are tested on their own; here only the tab row matters.
vi.mock('../BranchesTab', () => ({ default: () => <div>branches tab</div> }))

import SettingsPage from '../SettingsPage'

beforeEach(() => { mockStore.isSuperadmin = false })

// People moved to the Staff page (2026-12-21): Settings keeps the school's
// set-up (branches, batches, weightage, messages), not who works here.
describe('SettingsPage tabs', () => {
  for (const superadmin of [true, false]) {
    it(`has no Teachers or Staff tab (${superadmin ? 'superadmin' : 'plain admin'})`, () => {
      mockStore.isSuperadmin = superadmin
      render(<SettingsPage />)
      expect(screen.queryByRole('button', { name: 'Teachers' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Staff' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Branches' })).toBeInTheDocument()
    })
  }
})
