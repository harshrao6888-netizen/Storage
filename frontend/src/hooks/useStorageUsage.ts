import { useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { getStorageUsage } from '@/services/storage'

export const storageQueryKey = queryKeys.storage

export function useStorageUsage() {
  return useQuery({
    queryKey: storageQueryKey,
    queryFn: ({ signal }) => getStorageUsage(signal),
  })
}
