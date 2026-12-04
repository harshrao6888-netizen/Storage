import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'

export const MIN_ZOOM = 1
export const MAX_ZOOM = 5
const ZOOM_STEP = 1.5
const DOUBLE_TAP_MS = 300
const SWIPE_MIN_PX = 50
const TAP_SLOP_PX = 10

export interface Offset {
  x: number
  y: number
}

function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale))
}

interface PointerStart {
  id: number
  x: number
  y: number
  offset: Offset
  type: string
}

export interface ZoomPan {
  scale: number
  offset: Offset
  zoomed: boolean
  zoomIn: () => void
  zoomOut: () => void
  reset: () => void
  toggle: () => void
  /** Callback ref for the stage element (receives ctrl+wheel zoom). */
  bindStage: (node: HTMLElement | null) => void
  /** Spread onto the stage element. */
  handlers: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void
    onPointerMove: (event: PointerEvent<HTMLElement>) => void
    onPointerUp: (event: PointerEvent<HTMLElement>) => void
    onPointerCancel: (event: PointerEvent<HTMLElement>) => void
    onDoubleClick: () => void
  }
}

/**
 * Zoom (buttons, double-click / double-tap, ctrl+wheel / trackpad pinch) and
 * drag-to-pan for the photo viewer. When not zoomed, a horizontal swipe calls
 * `onSwipe`. State resets whenever `resetKey` changes (e.g. a new photo).
 */
export function useZoomPan(
  resetKey: string,
  onSwipe: (direction: 'prev' | 'next') => void,
): ZoomPan {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 })
  const [key, setKey] = useState(resetKey)
  if (key !== resetKey) {
    // Adjust state during render: a different photo starts un-zoomed.
    setKey(resetKey)
    setScale(1)
    setOffset({ x: 0, y: 0 })
  }

  const [stage, setStage] = useState<HTMLElement | null>(null)
  const start = useRef<PointerStart | null>(null)
  const lastTap = useRef(0)
  const lastPointerType = useRef('mouse')

  if (scale === MIN_ZOOM && (offset.x !== 0 || offset.y !== 0)) {
    // Back at 1×: re-center.
    setOffset({ x: 0, y: 0 })
  }

  const setZoom = useCallback((next: (current: number) => number) => {
    setScale((current) => clampZoom(next(current)))
  }, [])

  const zoomIn = useCallback(() => setZoom((s) => s * ZOOM_STEP), [setZoom])
  const zoomOut = useCallback(() => setZoom((s) => s / ZOOM_STEP), [setZoom])
  const reset = useCallback(() => setZoom(() => MIN_ZOOM), [setZoom])
  const toggle = useCallback(() => setZoom((s) => (s > MIN_ZOOM ? MIN_ZOOM : 2)), [setZoom])

  // ctrl+wheel (and trackpad pinch, which browsers report as ctrl+wheel).
  // Native listener: React's wheel handlers are passive and can't preventDefault.
  useEffect(() => {
    const node = stage
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const factor = Math.exp(-event.deltaY / 200)
      setZoom((s) => s * factor)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [stage, setZoom])

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    lastPointerType.current = event.pointerType
    start.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      offset,
      type: event.pointerType,
    }
    if (scale > MIN_ZOOM) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Not supported: panning still works while the pointer stays inside.
      }
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const s = start.current
    if (!s || s.id !== event.pointerId || scale <= MIN_ZOOM) return
    setOffset({ x: s.offset.x + event.clientX - s.x, y: s.offset.y + event.clientY - s.y })
  }

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const s = start.current
    start.current = null
    if (!s || s.id !== event.pointerId) return
    const dx = event.clientX - s.x
    const dy = event.clientY - s.y
    const moved = Math.hypot(dx, dy)
    if (scale <= MIN_ZOOM && Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) {
      onSwipe(dx < 0 ? 'next' : 'prev')
      return
    }
    if (s.type !== 'mouse' && moved < TAP_SLOP_PX) {
      const now = Date.now()
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = 0
        toggle()
      } else {
        lastTap.current = now
      }
    }
  }

  const onPointerCancel = () => {
    start.current = null
  }

  const onDoubleClick = () => {
    // Touch double-taps are handled in onPointerUp; don't toggle twice.
    if (lastPointerType.current !== 'mouse') return
    toggle()
  }

  return {
    scale,
    offset,
    zoomed: scale > MIN_ZOOM,
    zoomIn,
    zoomOut,
    reset,
    toggle,
    bindStage: setStage,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onDoubleClick },
  }
}
