import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { InstallAppSection } from '@/features/pwa/InstallAppSection'
import { BackendStatus } from '@/features/settings/BackendStatus'
import { ThemeSelector } from '@/features/settings/ThemeSelector'

function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border bg-card p-5 md:p-6">
      <div className="mb-4 space-y-1">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  )
}

export function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Manage preferences for this device." />
      <div className="flex flex-col gap-6">
        <SettingsSection
          id="appearance-title"
          title="Appearance"
          description="Choose a light or dark theme, or follow your system setting."
        >
          <ThemeSelector />
        </SettingsSection>
        <SettingsSection
          id="storage-title"
          title="Storage"
          description="See how much space you are using and what is using it."
        >
          <Button asChild variant="outline">
            <Link to="/storage">Open storage dashboard</Link>
          </Button>
        </SettingsSection>
        <SettingsSection
          id="install-title"
          title="Install app"
          description="Add Personal Drive to your home screen or desktop for quick access."
        >
          <InstallAppSection />
        </SettingsSection>
        <SettingsSection
          id="status-title"
          title="Service status"
          description="Connection to the Personal Drive server."
        >
          <BackendStatus />
        </SettingsSection>
      </div>
    </>
  )
}
