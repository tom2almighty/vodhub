import { QueryClient } from '@tanstack/react-query';
import type { CatalogKind, DoubanKind } from './types';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function resetQueryCache(): void {
  queryClient.clear();
}

export const queryKeys = {
  site: ['site'] as const,
  sources: ['sources'] as const,
  adminSources: ['admin', 'sources'] as const,
  adminSettings: ['admin', 'settings'] as const,
  adminPlaylists: ['admin', 'playlists'] as const,
  authVerify: ['auth', 'verify'] as const,
  recommendations: ['recommendations'] as const,
  douban: (params: { kind: DoubanKind; type: string }) => ['douban', params] as const,
  doubanCategories: ['douban', 'categories'] as const,
  playlists: ['playlists'] as const,
  playlistItems: (id: string, sort = 'vote', role = '', mediaType = '') =>
    ['playlists', 'items', id, sort, role, mediaType] as const,
  shortDramaChannels: ['short-drama', 'channels'] as const,
  shortDramaHome: ['short-drama', 'list', { channel: 'hot-drama', genre: '', page: 1 }] as const,
  shortDramaList: (params: { channel: string; genre: string }) =>
    ['short-drama', 'list', params] as const,
  cmsCatalogSources: (kind: CatalogKind) => ['cms-catalog', 'sources', kind] as const,
  cmsCatalogItems: (params: { source: string; category: string }) =>
    ['cms-catalog', 'items', params] as const,
  cmsShortDramaSources: ['cms-short-drama', 'sources'] as const,
  cmsShortDramaItems: (params: { source: string; category: string }) =>
    ['cms-short-drama', 'items', params] as const,
  playRecords: ['play-records'] as const,
  searchHistory: ['search-history'] as const,
};
