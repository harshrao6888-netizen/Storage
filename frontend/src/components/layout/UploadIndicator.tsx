import { CloudUpload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { overallProgress, useUploadState } from '@/features/uploads/hooks'
import { UPLOAD_PANEL_ID } from '@/features/uploads/UploadPanel'
import { uploadManager } from '@/features/uploads/upload-manager'

export function UploadIndicator() {
  const state = useUploadState()
  const { active, fraction } = overallProgress(state)
  const percent = Math.round(fraction * 100)
  const hasItems = state.items.length > 0
  const summary =
    active > 0
      ? `${active} active ${active === 1 ? 'upload' : 'uploads'}, ${percent}% complete`
      : 'No active uploads'
  const label = `Uploads: ${active > 0 ? summary : 'no active uploads'}`

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-expanded={hasItems ? state.panelOpen : undefined}
          aria-controls={hasItems && state.panelOpen ? UPLOAD_PANEL_ID : undefined}
          className="relative text-muted-foreground"
          onClick={() => {
            if (hasItems) uploadManager.setPanelOpen(!state.panelOpen)
          }}
        >
          <CloudUpload aria-hidden="true" className={active > 0 ? 'text-primary' : undefined} />
          {active > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground"
            >
              {active}
            </span>
          ) : null}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{summary}</TooltipContent>
    </Tooltip>
  )
}
