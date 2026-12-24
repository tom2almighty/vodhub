import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchCMSCatalogItems, fetchCMSCatalogSources } from '@/lib/api';
import { queryKeys } from '@/lib/query';
import type { CatalogKind } from '@/lib/types';

const FIVE_MINUTES = 5 * 60 * 1000;

export function useCMSCatalogSources(kind: CatalogKind, enabled = true) {
  return useQuery({
    queryKey: queryKeys.cmsCatalogSources(kind),
    queryFn: ({ signal }) => fetchCMSCatalogSources(kind, { signal }),
    enabled,
    staleTime: FIVE_MINUTES,
  });
}

export function useRefreshCMSCatalog(kind: CatalogKind) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => fetchCMSCatalogSources(kind, { refresh: true }),
    onSuccess: (fresh) => {
      queryClient.setQueryData(queryKeys.cmsCatalogSources(kind), fresh);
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
