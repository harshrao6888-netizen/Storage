import type { RouteObject } from 'react-router'
import { RequireAuth } from '@/features/auth/RequireAuth'
import { AppLayout } from '@/layouts/AppLayout'
import { DocumentsPage } from '@/pages/DocumentsPage'
import { DrivePage } from '@/pages/DrivePage'
import { HomePage } from '@/pages/HomePage'
import { LoginPage } from '@/pages/LoginPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { PhotosPage } from '@/pages/PhotosPage'
import { RecentPage } from '@/pages/RecentPage'
import { SearchPage } from '@/pages/SearchPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { SignedOutPage } from '@/pages/SignedOutPage'
import { StarredPage } from '@/pages/StarredPage'
import { StoragePage } from '@/pages/StoragePage'
import { TrashPage } from '@/pages/TrashPage'
import { VideosPage } from '@/pages/VideosPage'

export const routes: RouteObject[] = [
  // Public routes: rendered without the app shell.
  { path: '/login', element: <LoginPage /> },
  { path: '/signed-out', element: <SignedOutPage /> },
  // Everything else requires an authenticated session.
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <HomePage /> },
      { path: 'drive', element: <DrivePage /> },
      { path: 'drive/folders/:folderId', element: <DrivePage /> },
      { path: 'photos', element: <PhotosPage /> },
      { path: 'videos', element: <VideosPage /> },
      { path: 'documents', element: <DocumentsPage /> },
      { path: 'recent', element: <RecentPage /> },
      { path: 'starred', element: <StarredPage /> },
      { path: 'trash', element: <TrashPage /> },
      { path: 'search', element: <SearchPage /> },
      { path: 'storage', element: <StoragePage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]
