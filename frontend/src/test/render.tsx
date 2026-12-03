import { QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { AppProviders } from '@/AppProviders'
import { routes } from '@/routes'
import { defaultHandlers, mockApi, type ApiHandlers, type SessionMock } from '@/test/api-mock'

interface RenderRouteOptions {
  /** Session returned by the mocked `/auth/session`. Defaults to authenticated. */
  session?: SessionMock
  /** Extra or overriding API handlers (see `mockApi`). */
  handlers?: ApiHandlers
}

export function renderRoute(path = '/', { session, handlers }: RenderRouteOptions = {}) {
  const fetchMock = mockApi({ ...defaultHandlers(session), ...handlers })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return {
    router,
    queryClient,
    fetchMock,
    ...render(
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    ),
  }
}

/** Render a protected route and wait until the authenticated app shell is visible. */
export async function renderAppRoute(
  path = '/',
  options: Omit<RenderRouteOptions, 'session'> = {},
) {
  const result = renderRoute(path, { ...options, session: 'authenticated' })
  await screen.findByRole('banner')
  return result
}
