import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  fetchCMSShortDramaItems,
  fetchCMSShortDramaSources,
  fetchShortDramaChannels,
  fetchShortDramaList,
} from '@/lib/api';
import { queryKeys } from '@/lib/query';
import type { ShortDramaChannel } from '@/lib/types';

const ONE_DAY = 24 * 60 * 60 * 1000;
const THIRTY_MINUTES = 30 * 60 * 1000;
const FIVE_MINUTES = 5 * 60 * 1000;

export const FALLBACK_SHORT_DRAMA_CHANNELS: ShortDramaChannel[] = [
  { key: 'hot-drama', label: '热播总榜', kind: 'rank' },
  { key: 'hot-real-drama', label: '真人热播', kind: 'rank' },
  { key: 'hot-comic-drama', label: '漫剧热播', kind: 'rank' },
  { key: 'hot-ai-drama', label: 'AI剧热播', kind: 'rank' },
  { key: 'real-drama', label: '真人短剧', kind: 'category', hasGenre: true },
  { key: 'comic-drama', label: '漫剧', kind: 'category', hasGenre: true },
  { key: 'ai-drama', label: 'AI剧', kind: 'category', hasGenre: true },
];

export function useShortDramaChannels(): ShortDramaChannel[] {
  const { data } = useQuery({
    queryKey: queryKeys.shortDramaChannels,
    queryFn: ({ signal }) => fetchShortDramaChannels(signal),
    staleTime: ONE_DAY,
  });
  return data?.length ? data : FALLBACK_SHORT_DRAMA_CHANNELS;
}

export function useShortDramaHome() {
  return useQuery({
    queryKey: queryKeys.shortDramaHome,
    queryFn: ({ signal }) => fetchShortDramaList({ channel: 'hot-drama', page: 1 }, signal),
    staleTime: THIRTY_MINUTES,
    retry: 0,
  });
}

export function useShortDramaList({
  channel,
  genre,
  enabled = true,
}: {
  channel: string;
  genre: string;
  enabled?: boolean;
}) {
  return useInfiniteQuery({
    queryKey: queryKeys.shortDramaList({ channel, genre }),
    queryFn: ({ pageParam = 1, signal }) =>
      fetchShortDramaList({ channel, genre, page: pageParam }, signal),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      if (!lastPage.items?.length) return undefined;
      if (lastPage.totalPages > 0 && lastPage.page >= lastPage.totalPages) return undefined;
      if (lastPage.totalPages === 0 && lastPage.items.length < 10) return undefined;
      return lastPage.page + 1;
    },
    enabled,
    staleTime: THIRTY_MINUTES,
    retry: 1,
  });
}

export function useCMSShortDramaSources(enabled = true) {
  return useQuery({
    queryKey: queryKeys.cmsShortDramaSources,
    queryFn: ({ signal }) => fetchCMSShortDramaSources(signal),
    enabled,
    staleTime: FIVE_MINUTES,
  });
}

export function useCMSShortDramaItems({
  source,
  category,
  enabled = true,
}: {
  source: string;
  category: string;
  enabled?: boolean;
}) {
  return useInfiniteQuery({
    queryKey: queryKeys.cmsShortDramaItems({ source, category }),
    queryFn: ({ pageParam = 1, signal }) =>
      fetchCMSShortDramaItems({ source, category, page: pageParam }, signal),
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
