import { NavLink } from 'react-router'
import { cn } from '@/lib/utils'
import {
  primaryNavItems,
  secondaryNavItems,
  settingsNavItem,
  type NavItem,
} from '@/components/layout/nav-items'

function NavItemLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const Icon = item.icon
  return (
    <li>
      <NavLink
        to={item.to}
        end={item.to === '/'}
        onClick={onNavigate}
        className={({ isActive }) =>
          cn(
            'flex h-9 items-center gap-3 rounded-lg px-3 text-sm pointer-coarse:h-10 font-medium text-sidebar-foreground/80 transition-colors outline-none',
            'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
            'focus-visible:ring-3 focus-visible:ring-sidebar-ring/50',
            isActive &&
              'bg-sidebar-accent text-sidebar-accent-foreground font-semibold [&_svg]:text-sidebar-accent-foreground',
          )
        }
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{item.label}</span>
      </NavLink>
    </li>
  )
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-4">
      <ul className="flex flex-col gap-0.5">
        {primaryNavItems.map((item) => (
          <NavItemLink key={item.to} item={item} onNavigate={onNavigate} />
        ))}
      </ul>
      <ul className="flex flex-col gap-0.5 border-t border-sidebar-border pt-4">
        {secondaryNavItems.map((item) => (
          <NavItemLink key={item.to} item={item} onNavigate={onNavigate} />
        ))}
      </ul>
      <ul className="flex flex-col gap-0.5 border-t border-sidebar-border pt-4">
        <NavItemLink item={settingsNavItem} onNavigate={onNavigate} />
      </ul>
    </nav>
  )
}
