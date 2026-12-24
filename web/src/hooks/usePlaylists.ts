import {
  type InfiniteData,
  type UseInfiniteQueryResult,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { fetchPlaylistItems, fetchPlaylists } from '@/lib/api';
import { queryKeys } from '@/lib/query';
import type { DoubanCategoryResult } from '@/lib/types';

const ONE_HOUR = 60 * 60 * 1000;
const PAGE_SIZE = 18;

export function usePlaylists(enabled = true) {
  return useQuery({
    queryKey: queryKeys.playlists,
    queryFn: ({ signal }) => fetchPlaylists(signal),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function usePlaylistItems(
  id: string,
  enabled = true,
): UseInfiniteQueryResult<InfiniteData<DoubanCategoryResult, number>, Error> {
  return useInfiniteQuery<
    DoubanCategoryResult,
    Error,
    InfiniteData<DoubanCategoryResult, number>,
    ReturnType<typeof queryKeys.playlistItems>,
    number
  >({
    queryKey: queryKeys.playlistItems(id),
    queryFn: ({ pageParam = 0, signal }) =>
      fetchPlaylistItems({ id, start: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage.items?.length) return undefined;
      const loaded = allPages.length * PAGE_SIZE;
      if (lastPage.total > 0 && loaded >= lastPage.total) return undefined;
      return loaded;
    },
    enabled: enabled && Boolean(id),
    staleTime: ONE_HOUR,
  });
}
