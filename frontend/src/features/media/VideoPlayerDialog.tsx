import { Download, Expand } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useItemActions } from '@/features/drive/item-actions-context'
import { previewKind } from '@/features/files/file-display'
import { CODEC_ERROR_MESSAGE, enterVideoFullscreen } from '@/features/media/fullscreen'
import { MediaShell, ShellButton } from '@/features/media/MediaShell'
import { filePreviewUrl } from '@/services/files'
import type { FileDto } from '@/types/api'

interface VideoPlayerDialogProps {
  file: FileDto | undefined
  onClose: () => void
}

function Player({ file, onDownload }: { file: FileDto; onDownload: () => void }) {
  const [failed, setFailed] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)

  if (failed || previewKind(file) !== 'video') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <p role="alert" className="max-w-sm text-sm text-white/85">
          {failed ? CODEC_ERROR_MESSAGE : 'Preview not available for this video.'}
        </p>
        <Button variant="secondary" onClick={onDownload}>
          <Download aria-hidden="true" />
          Download
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center p-0 sm:p-4">
        <video
          ref={videoRef}
          controls
          playsInline
          preload="metadata"
          src={filePreviewUrl(file.id)}
          aria-label={file.name}
          onError={() => setFailed(true)}
          className="max-h-full max-w-full bg-black"
        />
      </div>
      <div className="flex shrink-0 justify-center pb-2">
        <ShellButton
          label="Full screen"
          onClick={() => {
            if (videoRef.current) void enterVideoFullscreen(videoRef.current)
          }}
        >
          <Expand aria-hidden="true" />
        </ShellButton>
      </div>
    </div>
  )
}

/** Full-screen video player with native controls, download, star and details. */
export function VideoPlayerDialog({ file, onClose }: VideoPlayerDialogProps) {
  const actions = useItemActions()
  const [detailsOpen, setDetailsOpen] = useState(false)
  return (
    <MediaShell
      file={file}
      onClose={onClose}
      description="Video player. Press Escape to close."
      detailsOpen={detailsOpen}
      onDetailsOpenChange={setDetailsOpen}
      onToggleStar={(f) => void actions.setStarred([f], !f.isStarred)}
      onDownload={(f) => actions.download(f)}
    >
      {/* Keyed so a codec error resets for another video. */}
      {file ? <Player key={file.id} file={file} onDownload={() => actions.download(file)} /> : null}
    </MediaShell>
  )
}
