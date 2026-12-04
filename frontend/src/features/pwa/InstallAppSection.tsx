import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { promptInstall, useInstallState } from '@/features/pwa/install'

/** "Install app" settings content: the browser prompt when offered, otherwise instructions. */
export function InstallAppSection() {
  const { canPrompt, installed } = useInstallState()
  if (installed) {
    return (
      <p className="text-sm text-muted-foreground">Personal Drive is installed on this device.</p>
    )
  }
  return (
    <div className="space-y-3 text-sm text-muted-foreground">
      {canPrompt ? (
        <Button onClick={() => void promptInstall()}>
          <Download aria-hidden="true" />
          Install app
        </Button>
      ) : (
        <p>
          Use your browser&apos;s{' '}
          <span className="font-medium text-foreground">Add to Home screen</span> or{' '}
          <span className="font-medium text-foreground">Install app</span> option to add Personal
          Drive to this device.
        </p>
      )}
      <p>The installed app works like this website: uploads run only while it is open.</p>
    </div>
  )
}
