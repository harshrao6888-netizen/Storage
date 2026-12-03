import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { jsonResponse, storageUsage } from '@/test/api-mock'
import { renderAppRoute } from '@/test/render'

describe('StoragePage', () => {
  it('shows totals and a text breakdown by type including trash', async () => {
    await renderAppRoute('/storage', {
      handlers: {
        'GET /storage': () =>
          jsonResponse({
            data: {
              ...storageUsage,
              breakdown: { ...storageUsage.breakdown, trashBytes: 256 * 1024 ** 2 },
            },
          }),
      },
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'Storage' })).toBeInTheDocument()
    const usage = await screen.findByRole('region', { name: 'Usage' })
    expect(within(usage).getByText('Total').nextElementSibling).toHaveTextContent('1 TB')
    expect(within(usage).getByText('Used').nextElementSibling).toHaveTextContent('1.5 GB')
    expect(within(usage).getByText('Reserved').nextElementSibling).toHaveTextContent('512 MB')
    expect(within(usage).getByText('Available').nextElementSibling).toHaveTextContent('1022 GB')

    const list = screen.getByRole('list', { name: 'Storage by type' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Photos1 GB/),
      expect.stringMatching(/^Videos0 B/),
      expect.stringMatching(/^Documents512 MB/),
      expect.stringMatching(/^Other0 B/),
      expect.stringMatching(/^Trash256 MB/),
    ])
  })
})
