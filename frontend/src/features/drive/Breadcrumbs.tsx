import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { folderPath } from '@/features/drive/drive-item'
import type { Breadcrumb } from '@/types/api'

/** "My Drive › A › B" — every ancestor is a link; the current folder is not. */
export function Breadcrumbs({ ancestors, current }: { ancestors: Breadcrumb[]; current: string }) {
  const linkClass =
    'truncate rounded text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50'
  return (
    <nav aria-label="Breadcrumb" className="mb-2">
      <ol className="flex flex-wrap items-center gap-1 text-sm">
        <li className="flex min-w-0 items-center">
          <Link to="/drive" className={linkClass}>
            My Drive
          </Link>
        </li>
        {ancestors.map((crumb) => (
          <li key={crumb.id} className="flex min-w-0 items-center gap-1">
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <Link to={folderPath(crumb.id)} className={linkClass}>
              {crumb.name}
            </Link>
          </li>
        ))}
        <li className="flex min-w-0 items-center gap-1">
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span aria-current="page" className="truncate font-medium">
            {current}
          </span>
        </li>
      </ol>
    </nav>
  )
}
