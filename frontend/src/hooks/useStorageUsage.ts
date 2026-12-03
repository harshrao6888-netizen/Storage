import { useQuery } from '@tanstack/react-query'
import { getStorageUsage } from '@/services/storage'

export const storageQueryKey = ['storage'] as const

export function useStorageUsage() {
  return useQuery({
    queryKey: storageQueryKey,
    queryFn: ({ signal }) => getStorageUsage(signal),
  })
}
