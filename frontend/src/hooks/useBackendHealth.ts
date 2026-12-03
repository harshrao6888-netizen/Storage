import { useQuery } from '@tanstack/react-query'
import { getHealth } from '@/services/api'

export const healthQueryKey = ['health'] as const

export function useBackendHealth() {
  return useQuery({
    queryKey: healthQueryKey,
    queryFn: ({ signal }) => getHealth(signal),
    refetchInterval: 60_000,
  })
}
