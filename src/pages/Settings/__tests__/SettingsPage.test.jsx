import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockStore = { isSuperadmin: false }

vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))
// The tabs themselves are tested on their own; here only the tab row matters.
vi.mock('../BranchesTab', () => ({ default: () => <div>branches tab</div> }))
vi.mock('../StaffTab', () => ({ default: () => <div>staff tab</div> }))

import SettingsPage from '../SettingsPage'

beforeEach(() => { mockStore.isSuperadmin = false })

describe('SettingsPage tabs', () => {
  it('shows the Staff tab to superadmin', () => {
    mockStore.isSuperadmin = true
    render(<SettingsPage />)
    expect(screen.getByRole('button', { name: 'Staff' })).toBeInTheDocument()
  })

  it('hides the Staff tab from a plain admin, who could read none of it', () => {
    render(<SettingsPage />)
    expect(screen.queryByRole('button', { name: 'Staff' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Teachers' })).toBeInTheDocument()
  })
})
