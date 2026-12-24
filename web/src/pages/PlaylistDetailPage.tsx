import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { FilterButton } from '@/components/discover/FilterBar';
import { PosterCard } from '@/components/media/PosterCard';
import { PosterGrid } from '@/components/media/PosterGrid';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { usePlaylistItems, usePlaylists } from '@/hooks/usePlaylists';
import type { PlaylistMediaType, PlaylistSort, RecommendationItem } from '@/lib/types';

const SORT_OPTIONS: Array<{ value: PlaylistSort; label: string }> = [
  { value: 'vote', label: '按热度' },
  { value: 'time', label: '按时间' },
  { value: 'rating', label: '按评分' },
];

const MEDIA_TYPE_LABELS: Record<'movie' | 'tv', string> = {
  movie: '电影',
  tv: '剧集',
};

export default function PlaylistDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawSort = searchParams.get('sort');
  const activeSort: PlaylistSort = rawSort === 'time' || rawSort === 'rating' ? rawSort : 'vote';
  const roleParam = searchParams.has('role') ? (searchParams.get('role') ?? 'all') : undefined;
  const rawType = searchParams.get('type');
  const activeType: PlaylistMediaType = rawType === 'movie' || rawType === 'tv' ? rawType : '';

  const playlistsQuery = usePlaylists(true);
  const metaPlaylist = useMemo(
    () => (playlistsQuery.data ?? []).find((p) => p.id === id),
    [playlistsQuery.data, id],
  );

  const itemsQuery = usePlaylistItems(
    id,
    { sort: activeSort, role: roleParam, mediaType: activeType },
    Boolean(id),
  );
  const firstPage = itemsQuery.data?.pages[0];
  const playlist = firstPage?.playlist ?? metaPlaylist;
  const total =
    firstPage?.total ?? (roleParam === undefined && !activeType ? metaPlaylist?.total : 0) ?? 0;
  const availableRoles = firstPage?.availableRoles ?? [];
  const availableMediaTypes = firstPage?.availableMediaTypes ?? [];

  const highlightedRole =
    roleParam === 'all' || roleParam === '' ? 'all' : roleParam || firstPage?.activeRole || 'all';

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

  const updateParams = (patch: {
    sort?: PlaylistSort;
    role?: string;
    type?: PlaylistMediaType;
  }) => {
    const next = new URLSearchParams(searchParams);
    if (patch.sort !== undefined) {
      if (patch.sort === 'vote') next.delete('sort');
      else next.set('sort', patch.sort);
    }
    if (patch.role !== undefined) {
      next.set('role', patch.role);
    }
    if (patch.type !== undefined) {
      if (patch.type === '') next.delete('type');
      else next.set('type', patch.type);
    }
    setSearchParams(next, { replace: true });
  };

  const isCelebrity = playlist?.sourceType === 'celebrity';

  return (
    <div className="app-page space-y-5">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link to="/playlists" />}
              className="-ml-2 h-8 gap-1 text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
              返回片单
            </Button>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight md:text-2xl">
                {playlist?.name || '片单详情'}
              </h1>
              {items.length > 0 && (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {total > 0
                    ? `已加载 ${items.length} / 共 ${total} 条`
                    : `已加载 ${items.length} 部`}
                </span>
              )}
            </div>
            {playlist?.description && (
              <p className="text-sm text-muted-foreground">{playlist.description}</p>
            )}
          </div>

          {isCelebrity && (
            <div className="flex flex-wrap items-center gap-1.5">
              {SORT_OPTIONS.map((opt) => (
                <FilterButton
                  key={opt.value}
                  active={activeSort === opt.value}
                  onClick={() => updateParams({ sort: opt.value })}
                >
                  {opt.label}
                </FilterButton>
              ))}
            </div>
          )}
        </div>

        {isCelebrity && (availableRoles.length > 1 || availableMediaTypes.length > 1) && (
          <div className="space-y-2 rounded-lg border border-border bg-card/60 p-3">
            {availableRoles.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-muted-foreground">职能</span>
                <FilterButton
                  active={highlightedRole === 'all'}
                  onClick={() => updateParams({ role: 'all' })}
                >
                  全部
                </FilterButton>
                {availableRoles.map((r) => (
                  <FilterButton
                    key={r}
                    active={highlightedRole === r}
                    onClick={() => updateParams({ role: r })}
                  >
                    {r}
                  </FilterButton>
                ))}
              </div>
            )}

            {availableMediaTypes.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-muted-foreground">类型</span>
                <FilterButton active={activeType === ''} onClick={() => updateParams({ type: '' })}>
                  全部
                </FilterButton>
                {availableMediaTypes.map((t) => (
                  <FilterButton
                    key={t}
                    active={activeType === t}
                    onClick={() => updateParams({ type: t })}
                  >
                    {MEDIA_TYPE_LABELS[t]}
                  </FilterButton>
                ))}
              </div>
            )}
          </div>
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
                {itemsQuery.error instanceof Error ? itemsQuery.error.message : '上游接口暂不可用'}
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
            <EmptyTitle>当前筛选下暂无可展示作品</EmptyTitle>
            {isCelebrity && (highlightedRole !== 'all' || activeType !== '') && (
              <EmptyDescription>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => updateParams({ role: 'all', type: '' })}
                >
                  查看全部作品
                </Button>
              </EmptyDescription>
            )}
          </EmptyHeader>
        </Empty>
      ) : (
        <PosterGrid>
          {items.map((item, i) => (
            <div
              key={`${id}:${activeSort}:${highlightedRole}:${activeType}:${item.id}-${i}`}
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
                doubanType={item.mediaType === 'tv' ? 'tv' : 'movie'}
              />
            </div>
          ))}
        </PosterGrid>
      )}

      <div ref={loaderRef} className="py-10 text-center">
        {itemsQuery.isFetchingNextPage && (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-3" />
            加载中
          </span>
        )}
        {!itemsQuery.hasNextPage && items.length > 0 && (
          <span className="text-sm text-muted-foreground">
            — {total > 0 ? `已加载完毕（共 ${items.length} 部）` : '已加载完毕'} —
          </span>
        )}
      </div>
    </div>
  );
}
