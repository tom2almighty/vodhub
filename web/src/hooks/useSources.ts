import { useQuery } from '@tanstack/react-query';
import { fetchAdminSources, fetchSources } from '@/lib/api';
import { queryKeys } from '@/lib/query';

const FIVE_MINUTES = 5 * 60 * 1000;

export function useSources(enabled = true) {
  return useQuery({
    queryKey: queryKeys.sources,
    queryFn: ({ signal }) => fetchSources(signal),
    enabled,
    staleTime: FIVE_MINUTES,
  });
}

export function useAdminSources() {
  return useQuery({
    queryKey: queryKeys.adminSources,
    queryFn: ({ signal }) => fetchAdminSources(signal),
    staleTime: 30_000,
  });
}
