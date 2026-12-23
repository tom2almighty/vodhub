import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { fetchCMSCatalogItems, fetchCMSCatalogSources } from '@/lib/api';
import { queryKeys } from '@/lib/query';
import type { DiscoverKind } from '@/lib/types';
import { useSourcePrefs } from './useSources';

const FIVE_MINUTES = 5 * 60 * 1000;

export function useSourcePrefsKey(): string {
  const overrides = useSourcePrefs();
  return useMemo(() => {
    const keys = Object.keys(overrides).sort();
    return keys.map((k) => `${k}:${overrides[k] ? '1' : '0'}`).join(',');
  }, [overrides]);
}

export function useCMSCatalogSources(kind: DiscoverKind, enabled = true) {
  const prefsKey = useSourcePrefsKey();
  return useQuery({
    queryKey: queryKeys.cmsCatalogSources(kind, prefsKey),
    queryFn: ({ signal }) => fetchCMSCatalogSources(kind, { signal }),
    enabled,
    staleTime: FIVE_MINUTES,
  });
}

export function useRefreshCMSCatalog(kind: DiscoverKind) {
  const queryClient = useQueryClient();
  const prefsKey = useSourcePrefsKey();
  return useMutation({
    mutationFn: () => fetchCMSCatalogSources(kind, { refresh: true }),
    onSuccess: (fresh) => {
      queryClient.setQueryData(queryKeys.cmsCatalogSources(kind, prefsKey), fresh);
    },
  });
}

export function useCMSCatalogItems({
  source,
  category,
  enabled = true,
}: {
  source: string;
  category: string;
  enabled?: boolean;
}) {
  return useInfiniteQuery({
    queryKey: queryKeys.cmsCatalogItems({ source, category }),
    queryFn: ({ pageParam = 1, signal }) =>
      fetchCMSCatalogItems({ source, category, page: pageParam }, signal),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      if (!lastPage.items?.length) return undefined;
      if (lastPage.pageCount > 0 && lastPage.page >= lastPage.pageCount) return undefined;
      return lastPage.page + 1;
    },
    enabled: enabled && Boolean(source),
    staleTime: FIVE_MINUTES,
  });
}
