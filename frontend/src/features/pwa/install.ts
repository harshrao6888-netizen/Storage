import { useSyncExternalStore } from 'react'

/** Chromium's install prompt event (not in the TS DOM lib). */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export interface InstallState {
  /** The browser offered an install prompt we can show. */
  canPrompt: boolean
  /** Running as an installed app (standalone display mode) or just installed. */
  installed: boolean
}

let deferred: BeforeInstallPromptEvent | null = null
let state: InstallState = { canPrompt: false, installed: false }
const listeners = new Set<() => void>()
let initialized = false

function set(next: Partial<InstallState>): void {
  state = { ...state, ...next }
  for (const listener of [...listeners]) listener()
}

function isStandalone(): boolean {
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true
  } catch {
    // ignore
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

/** Start listening as early as possible: the event fires once, soon after load. */
export function initInstallPrompt(): void {
  if (initialized) return
  initialized = true
  set({ installed: isStandalone() })
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferred = event as BeforeInstallPromptEvent
    set({ canPrompt: true })
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    set({ canPrompt: false, installed: true })
  })
}

/** Show the browser's install prompt. Resolves true when the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred
  if (!event) return false
  deferred = null
  set({ canPrompt: false })
  try {
    await event.prompt()
    const choice = await event.userChoice
    return choice.outcome === 'accepted'
  } catch {
    return false
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, () => state)
}

/** Test helper: forget module state. */
export function resetInstallPromptForTests(): void {
  deferred = null
  initialized = false
  state = { canPrompt: false, installed: false }
}
