import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FilterButton, FilterRow } from '@/components/discover/FilterBar';
import { PosterCard } from '@/components/media/PosterCard';
import { PosterGrid } from '@/components/media/PosterGrid';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/useAuth';
import { usePlaylistItems, usePlaylists } from '@/hooks/usePlaylists';
import type { PlaylistGroup, RecommendationItem } from '@/lib/types';

const GROUP_LABELS: Record<PlaylistGroup, string> = {
  rank: '豆瓣榜单',
  director: '导演片单',
};

export default function PlaylistsPage() {
  const { isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const playlistsQuery = usePlaylists(true);
  const allPlaylists = playlistsQuery.data ?? [];

  const rankPlaylists = useMemo(
    () => allPlaylists.filter((p) => p.group === 'rank'),
    [allPlaylists],
  );
  const directorPlaylists = useMemo(
    () => allPlaylists.filter((p) => p.group === 'director'),
    [allPlaylists],
  );

  const rawGroup = searchParams.get('group');
  const activeGroup: PlaylistGroup = useMemo(() => {
    if (rawGroup === 'director' && directorPlaylists.length > 0) return 'director';
    if (rawGroup === 'rank' && rankPlaylists.length > 0) return 'rank';
    if (rankPlaylists.length > 0) return 'rank';
    return 'director';
  }, [rawGroup, rankPlaylists.length, directorPlaylists.length]);

  const groupPlaylists = activeGroup === 'rank' ? rankPlaylists : directorPlaylists;
  const rawId = searchParams.get('id') || '';
  const activePlaylist = groupPlaylists.find((p) => p.id === rawId) ?? groupPlaylists[0];
  const activeId = activePlaylist?.id || '';

  const itemsQuery = usePlaylistItems(activeId, Boolean(activeId));
  const items = useMemo<RecommendationItem[]>(
    () => itemsQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [itemsQuery.data],
  );

  const loaderRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!loaderRef.current || !itemsQuery.hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !itemsQuery.isFetchingNextPage) {
          void itemsQuery.fetchNextPage();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(loaderRef.current);
    return () => observer.disconnect();
  }, [itemsQuery]);

  const selectGroup = (group: PlaylistGroup) => {
    setSearchParams({ group }, { replace: true });
  };

  const selectPlaylist = (id: string) => {
    setSearchParams({ group: activeGroup, id }, { replace: true });
  };

  return (
    <div className="app-page space-y-5">
      <h1 className="sr-only">推荐片单</h1>

      {playlistsQuery.isLoading ? (
        <div className="space-y-4">
          <div className="flex gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-24 rounded-md" />
            ))}
          </div>
          <PosterGrid>
            {Array.from({ length: 12 }).map((_, i) => (
              <Skeleton key={i} className="aspect-2/3" />
            ))}
          </PosterGrid>
        </div>
      ) : allPlaylists.length === 0 ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>暂未配置推荐片单</EmptyTitle>
            <EmptyDescription>
              {isAdmin ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 gap-1"
                  nativeButton={false}
                  render={<Link to="/admin?tab=playlists" />}
                >
                  前往管理后台配置
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Button>
              ) : (
                '请联系管理员在后台添加推荐片单。'
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="space-y-4">
            <div className="border-b border-border">
              <Tabs
                value={activeGroup}
                onValueChange={(v) => {
                  if (v === 'rank' || v === 'director') selectGroup(v);
                }}
              >
                <TabsList
                  variant="line"
                  className="w-full justify-start gap-1 overflow-x-auto scrollbar-hide group-data-horizontal/tabs:h-11"
                >
                  {rankPlaylists.length > 0 && (
                    <TabsTrigger value="rank" className="flex-none px-4 text-base font-semibold">
                      {GROUP_LABELS.rank}
                    </TabsTrigger>
                  )}
                  {directorPlaylists.length > 0 && (
                    <TabsTrigger
                      value="director"
                      className="flex-none px-4 text-base font-semibold"
                    >
                      {GROUP_LABELS.director}
                    </TabsTrigger>
                  )}
                </TabsList>
              </Tabs>
            </div>

            {groupPlaylists.length > 0 && (
              <FilterRow label="片单">
                {groupPlaylists.map((pl) => (
                  <FilterButton
                    key={pl.id}
                    active={pl.id === activeId}
                    onClick={() => selectPlaylist(pl.id)}
                  >
                    {pl.name}
                  </FilterButton>
                ))}
              </FilterRow>
            )}

            {activePlaylist?.description && (
              <p className="text-sm text-muted-foreground">{activePlaylist.description}</p>
            )}
          </div>

          {itemsQuery.isLoading ? (
            <PosterGrid>
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="aspect-2/3" />
              ))}
            </PosterGrid>
          ) : itemsQuery.isError ? (
            <Empty className="border border-border bg-card py-14">
              <EmptyHeader>
                <EmptyTitle>片单加载失败</EmptyTitle>
                <EmptyDescription>
                  <span className="block">
                    {itemsQuery.error instanceof Error
                      ? itemsQuery.error.message
                      : '上游接口暂不可用'}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3 gap-1"
                    onClick={() => void itemsQuery.refetch()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    重试
                  </Button>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : items.length === 0 ? (
            <Empty className="border border-border bg-card py-14">
              <EmptyHeader>
                <EmptyTitle>该片单暂无内容</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <PosterGrid>
              {items.map((item, i) => (
                <div
                  key={`${activeId}:${item.id}-${i}`}
                  className="animate-fade-in-up"
                  style={{ animationDelay: `${Math.min(i % 18, 12) * 20}ms` }}
                >
                  <PosterCard
                    variant="douban"
                    title={item.title}
                    poster={item.poster}
                    year={item.year}
                    rating={item.rating}
                    rank={item.rank}
                    doubanId={Number(item.id)}
                    doubanType="movie"
                  />
                </div>
              ))}
            </PosterGrid>
          )}
        </>
      )}

      <div ref={loaderRef} className="py-10 text-center">
        {itemsQuery.isFetchingNextPage && (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-3" />
            加载中
          </span>
        )}
        {!itemsQuery.hasNextPage && items.length > 0 && (
          <span className="text-sm text-muted-foreground">— 已加载完毕 —</span>
        )}
      </div>
    </div>
  );
}
