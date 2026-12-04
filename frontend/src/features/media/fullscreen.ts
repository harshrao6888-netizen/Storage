export const CODEC_ERROR_MESSAGE =
  "This video format can't be played in your browser. Download it instead."

type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

/** Fullscreen on the video element; iOS Safari only supports its own video fullscreen. */
export async function enterVideoFullscreen(video: HTMLVideoElement): Promise<void> {
  const element = video as FullscreenVideo
  if (typeof element.requestFullscreen === 'function') {
    try {
      await element.requestFullscreen()
      return
    } catch {
      // Fall through to the WebKit API.
    }
  }
  element.webkitEnterFullscreen?.()
}
