import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PunchDays from '../PunchDays'

// The in and out times from the nightly punch file (2026-11-23), under the
// Attendance rings on the faculty student page. Collapsed until opened
// (owner, 2026-11-23): fourteen rows made the card long on a phone.
const day = (date, status, in_time = null, out_time = null) => ({ date, status, in_time, out_time })
const toggle = () => screen.getByRole('button', { name: /in and out/i })

async function open(attendance) {
  render(<PunchDays attendance={attendance} />)
  await userEvent.setup().click(toggle())
}

describe('PunchDays', () => {
  it('starts collapsed: the toggle is shown, the days are not', () => {
    render(<PunchDays attendance={[day('2026-11-18', 'P', '13:45:00', '15:57:00')]} />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('opens and closes again', async () => {
    await open([day('2026-11-18', 'P', '13:45:00', '15:57:00')])
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('table')).toBeInTheDocument()
    await userEvent.setup().click(toggle())
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('lists each day with its status and in and out times, newest first', async () => {
    await open([
      day('2026-11-17', 'A'),
      day('2026-11-18', 'P', '13:45:00', '15:57:00'),
    ])
    const rows = screen.getAllByRole('row').slice(1)   // skip the header
    expect(within(rows[0]).getByText('18 Nov')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Present')).toBeInTheDocument()
    expect(within(rows[0]).getByText('1:45 PM')).toBeInTheDocument()
    expect(within(rows[0]).getByText('3:57 PM')).toBeInTheDocument()
    expect(within(rows[1]).getByText('17 Nov')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Absent')).toBeInTheDocument()
  })

  it('says Not punched out for a present day with an in time and no out time', async () => {
    await open([day('2026-11-18', 'P', '10:34:00', null)])
    expect(screen.getByText('Not punched out')).toBeInTheDocument()
  })

  it('names a Late day as Late', async () => {
    await open([day('2026-11-18', 'L', '09:40:00', '16:00:00')])
    expect(screen.getByText('Late')).toBeInTheDocument()
  })

  it('shows at most the last 14 days', async () => {
    await open(Array.from({ length: 20 }, (_, i) =>
      day(`2026-11-${String(i + 1).padStart(2, '0')}`, 'P', '09:00:00', '17:00:00')))
    expect(screen.getAllByRole('row')).toHaveLength(1 + 14)
  })

  // Days saved before times were kept, and branches with no punch file.
  it('renders nothing when no recent day has a time', () => {
    const { container } = render(<PunchDays attendance={[day('2026-11-18', 'P'), day('2026-11-17', 'A')]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
