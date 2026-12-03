import { Clock, Cloud, FolderClosed, Images, Zap, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { FileBrowser } from '@/features/files/FileBrowser'
import { StorageSummary } from '@/features/storage/StorageSummary'
import { APP_NAME } from '@/hooks/usePageTitle'

interface HomeSection {
  id: string
  title: string
  icon: LucideIcon
  emptyTitle: string
  emptyDescription: string
  wide?: boolean
  /** Live content replacing the empty state. */
  content?: ReactNode
}

const sections: HomeSection[] = [
  {
    id: 'recent-files',
    title: 'Recent files',
    icon: Clock,
    emptyTitle: 'No recent files',
    emptyDescription: 'Files you open or upload will appear here.',
    wide: true,
    content: (
      <FileBrowser
        sort="date"
        order="desc"
        limit={8}
        paginate={false}
        compact
        viewMode="grid"
        emptyIcon={Clock}
        emptyTitle="No recent files"
        emptyDescription="Files you upload will appear here."
      />
    ),
  },
  {
    id: 'recent-folders',
    title: 'Recent folders',
    icon: FolderClosed,
    emptyTitle: 'No recent folders',
    emptyDescription: 'Folders you work in will show up here.',
  },
  {
    id: 'quick-access',
    title: 'Quick access',
    icon: Zap,
    emptyTitle: 'Nothing pinned yet',
    emptyDescription: 'Starred and frequently used items will appear here.',
  },
  {
    id: 'storage',
    title: 'Storage',
    icon: Cloud,
    emptyTitle: 'Storage usage unavailable',
    emptyDescription: 'Usage details could not be loaded.',
    content: <StorageSummary />,
  },
  {
    id: 'media',
    title: 'Photos & videos',
    icon: Images,
    emptyTitle: 'No photos or videos yet',
    emptyDescription: 'A summary of your media library will appear here.',
  },
]

export function HomePage() {
  return (
    <>
      <PageHeader title={APP_NAME} description="Welcome to your private drive." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {sections.map((section) => (
          <section
            key={section.id}
            aria-labelledby={`${section.id}-title`}
            className={section.wide ? 'lg:col-span-2' : undefined}
          >
            <h2
              id={`${section.id}-title`}
              className="mb-3 text-sm font-semibold tracking-wide text-muted-foreground"
            >
              {section.title}
            </h2>
            {section.content ?? (
              <EmptyState
                size="compact"
                headingLevel="h3"
                icon={section.icon}
                title={section.emptyTitle}
                description={section.emptyDescription}
              />
            )}
          </section>
        ))}
      </div>
    </>
  )
}
