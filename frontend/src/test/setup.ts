import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, vi } from 'vitest'
import { cancelAllUploads } from '@/features/uploads/upload-manager'
import { clearCsrfToken } from '@/services/api'
import { revokeAllObjectUrls } from '@/utils/objectUrls'

afterEach(() => {
  // Sonner keeps toasts in module state; don't let them leak into the next test.
  toast.dismiss()
  cleanup()
  cancelAllUploads()
  vi.unstubAllGlobals()
  clearCsrfToken()
  revokeAllObjectUrls()
  try {
    window.localStorage.clear()
  } catch {
    // ignore
  }
  document.documentElement.classList.remove('dark')
})

// jsdom gaps used by Radix primitives / theme detection.
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

if (!('ResizeObserver' in window)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, 'ResizeObserver', { value: ResizeObserverStub })
  Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub })
}

Element.prototype.scrollIntoView ??= function scrollIntoView() {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}
Element.prototype.setPointerCapture ??= () => {}
