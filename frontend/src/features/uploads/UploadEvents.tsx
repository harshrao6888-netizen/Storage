import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { uploadManager, type UploadEvent } from '@/features/uploads/upload-manager'
import { storageQueryKey } from '@/hooks/useStorageUsage'
import { filesQueryKey } from '@/features/files/useFiles'

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function batchSummary(completed: number, failed: number): string {
  if (failed === 0) return `${plural(completed, 'file')} uploaded`
  if (completed === 0) return `${plural(failed, 'upload')} failed`
  return `${plural(completed, 'file')} uploaded, ${failed} failed`
}

/**
 * Bridges upload-manager events to React Query (refresh files/quota), toasts
 * and a polite live region for screen-reader announcements.
 */
export function UploadEvents() {
  const queryClient = useQueryClient()
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => {
    const handle = (event: UploadEvent) => {
      switch (event.type) {
        case 'file-completed':
          void queryClient.invalidateQueries({ queryKey: filesQueryKey })
          void queryClient.invalidateQueries({ queryKey: storageQueryKey })
          setAnnouncement(`Uploaded ${event.item.name}`)
          break
        case 'file-failed':
          void queryClient.invalidateQueries({ queryKey: storageQueryKey })
          setAnnouncement(`Upload failed: ${event.item.name}. ${event.item.error ?? ''}`.trim())
          break
        case 'upload-released':
          void queryClient.invalidateQueries({ queryKey: storageQueryKey })
          break
        case 'batch-finished': {
          const { completed, failed } = event
          if (completed + failed === 0) break
          const summary = batchSummary(completed, failed)
          if (failed > 0) toast.error(summary)
          else toast.success(summary)
          break
        }
      }
    }
    return uploadManager.onEvent(handle)
  }, [queryClient])

  return (
    <div role="status" aria-live="polite" className="sr-only">
      {announcement}
    </div>
  )
}
