import {
  type InfiniteData,
  type UseInfiniteQueryResult,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { fetchPlaylistItems, fetchPlaylists } from '@/lib/api';
import { queryKeys } from '@/lib/query';
import type { PlaylistItemsResult, PlaylistSort } from '@/lib/types';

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
  sort: PlaylistSort = 'vote',
  enabled = true,
): UseInfiniteQueryResult<InfiniteData<PlaylistItemsResult, number>, Error> {
  return useInfiniteQuery<
    PlaylistItemsResult,
    Error,
    InfiniteData<PlaylistItemsResult, number>,
    ReturnType<typeof queryKeys.playlistItems>,
    number
  >({
    queryKey: queryKeys.playlistItems(id, sort),
    queryFn: ({ pageParam = 0, signal }) =>
      fetchPlaylistItems({ id, sort, start: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => {
      if (!lastPage.hasMore || !lastPage.nextStart) return undefined;
      return lastPage.nextStart;
    },
    enabled: enabled && Boolean(id),
    staleTime: ONE_HOUR,
  });
}
