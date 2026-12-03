import {
  Clock,
  FileText,
  FolderClosed,
  House,
  Image,
  Settings,
  Star,
  Trash2,
  Video,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
}

export const primaryNavItems: NavItem[] = [
  { label: 'Home', to: '/', icon: House },
  { label: 'My Drive', to: '/drive', icon: FolderClosed },
  { label: 'Photos', to: '/photos', icon: Image },
  { label: 'Videos', to: '/videos', icon: Video },
  { label: 'Documents', to: '/documents', icon: FileText },
]

export const secondaryNavItems: NavItem[] = [
  { label: 'Recent', to: '/recent', icon: Clock },
  { label: 'Starred', to: '/starred', icon: Star },
  { label: 'Trash', to: '/trash', icon: Trash2 },
]

export const settingsNavItem: NavItem = { label: 'Settings', to: '/settings', icon: Settings }

export const allNavItems: NavItem[] = [...primaryNavItems, ...secondaryNavItems, settingsNavItem]
