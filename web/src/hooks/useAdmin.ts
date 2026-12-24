import { useQuery } from '@tanstack/react-query';
import { fetchAdminPlaylists, fetchAdminSettings } from '@/lib/api';
import { queryKeys } from '@/lib/query';

export function useAdminSettings(enabled = true) {
  return useQuery({
    queryKey: queryKeys.adminSettings,
    queryFn: ({ signal }) => fetchAdminSettings(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useAdminPlaylists(enabled = true) {
  return useQuery({
    queryKey: queryKeys.adminPlaylists,
    queryFn: ({ signal }) => fetchAdminPlaylists(signal),
    enabled,
    staleTime: 30_000,
  });
}
