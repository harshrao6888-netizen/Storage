import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { uploadManager, type UploadState } from '@/features/uploads/upload-manager'
import { getUploadPolicy } from '@/services/uploads'

export const uploadPolicyQueryKey = ['uploads', 'policy'] as const

export function useUploadState(): UploadState {
  return useSyncExternalStore(uploadManager.subscribe, uploadManager.getSnapshot)
}

export function useUploadPolicy() {
  return useQuery({
    queryKey: uploadPolicyQueryKey,
    queryFn: ({ signal }) => getUploadPolicy(signal),
    staleTime: Infinity,
  })
}

/** Overall progress (0..1) of active uploads, weighted by size. */
export function overallProgress(state: UploadState): { active: number; fraction: number } {
  let active = 0
  let total = 0
  let done = 0
  for (const item of state.items) {
    if (item.status === 'done' || item.status === 'failed' || item.status === 'canceled') continue
    active += 1
    const weight = Math.max(item.size, 1)
    total += weight
    done += weight * item.progress
  }
  return { active, fraction: total > 0 ? done / total : 0 }
}
