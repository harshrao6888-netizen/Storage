import { apiFetch } from '@/services/api'
import type { StorageUsage } from '@/types/api'

export function getStorageUsage(signal?: AbortSignal): Promise<StorageUsage> {
  return apiFetch<StorageUsage>('/storage', { method: 'GET', signal })
}
