import type { ReactNode } from 'react'
import { PageHeader } from '@/components/PageHeader'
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
