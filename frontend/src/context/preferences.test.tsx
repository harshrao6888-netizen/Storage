import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { THEME_STORAGE_KEY } from '@/context/theme-context'
import { VIEW_MODE_STORAGE_KEY } from '@/context/view-mode-context'
import { renderAppRoute } from '@/test/render'

describe('theme', () => {
  it('applies and removes the dark class from the top bar theme menu', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/')
    const html = document.documentElement
    expect(html).not.toHaveClass('dark')

    await user.click(screen.getByRole('button', { name: /Change theme/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }))
    expect(html).toHaveClass('dark')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')

    await user.click(screen.getByRole('button', { name: /Change theme/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: 'Light' }))
    expect(html).not.toHaveClass('dark')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('toggles via the settings theme selector', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/settings')
    const group = screen.getByRole('radiogroup', { name: 'Theme' })
    expect(group).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')

    await user.click(screen.getByRole('radio', { name: 'System' }))
    // matchMedia stub reports light as the system preference.
    expect(document.documentElement).not.toHaveClass('dark')
  })

  it('restores a persisted theme', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    await renderAppRoute('/')
    expect(document.documentElement).toHaveClass('dark')
  })
})

describe('view mode', () => {
  it('toggles between grid and list and persists the choice', async () => {
    const user = userEvent.setup()
    await renderAppRoute('/drive')

    const toGrid = () => screen.getByRole('button', { name: 'Switch to grid view' })
    const toList = () => screen.getByRole('button', { name: 'Switch to list view' })

    expect(toList()).toHaveAttribute('data-view-mode', 'grid')
    await user.click(toList())
    expect(toGrid()).toHaveAttribute('data-view-mode', 'list')
    expect(window.localStorage.getItem(VIEW_MODE_STORAGE_KEY)).toBe('list')

    await user.click(toGrid())
    expect(toList()).toHaveAttribute('data-view-mode', 'grid')
    expect(window.localStorage.getItem(VIEW_MODE_STORAGE_KEY)).toBe('grid')
  })
})
