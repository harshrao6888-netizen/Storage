/**
 * Tiny pub/sub used by the API layer to report that the server rejected a
 * request because the session is missing or expired. React code (AuthProvider)
 * subscribes; the API layer stays free of React dependencies.
 */
type Listener = () => void

const listeners = new Set<Listener>()

export function onUnauthenticated(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function emitUnauthenticated(): void {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      // A failing listener must not prevent the others from running.
    }
  }
}
