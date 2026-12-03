import { LayoutGrid, List } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useViewMode } from '@/hooks/useViewMode'

export function ViewModeToggle() {
  const { viewMode, toggleViewMode } = useViewMode()
  const next = viewMode === 'grid' ? 'list' : 'grid'
  const label = `Switch to ${next} view`
  const Icon = viewMode === 'grid' ? List : LayoutGrid

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          data-view-mode={viewMode}
          onClick={toggleViewMode}
        >
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
