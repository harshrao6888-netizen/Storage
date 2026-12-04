import { execFileSync } from 'node:child_process'

/** Removes E2E containers left over from an interrupted run (Playwright may SIGKILL `docker run`). */
export default function cleanup() {
  try {
    execFileSync('docker', ['rm', '-f', 'pd-e2e-web', 'pd-e2e-ddb'], { stdio: 'ignore' })
  } catch {
    // nothing to remove
  }
}
