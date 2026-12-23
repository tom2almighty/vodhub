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
import { useAuth } from '@/hooks/useAuth';
import { useCMSCatalogItems, useCMSCatalogSources } from '@/hooks/useCatalog';
import type { DiscoverKind, SearchResult } from '@/lib/types';

const KIND_LABELS: Record<DiscoverKind, string> = {
  movie: '电影',
  tv: '剧集',
  show: '综艺',
  short: '短剧',
};

export function CMSCatalogPanel({ kind }: { kind: DiscoverKind }) {
  const { isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const label = KIND_LABELS[kind];
  const isShort = kind === 'short';

  const cmsSourcesQuery = useCMSCatalogSources(kind, true);
  const cmsSources = cmsSourcesQuery.data ?? [];
  const rawSourceId = searchParams.get('src') || '';
  const activeSource = cmsSources.find((s) => s.id === rawSourceId) ?? cmsSources[0];
  const activeSourceId = activeSource?.id || '';

  const rawCat = searchParams.get('cat');
  const activeCategory = useMemo(() => {
    if (!activeSource) return '';
    if (activeSource.categories.length === 1) {
      return activeSource.categories[0].id;
    }
    if (rawCat !== null) {
      if (rawCat === '' && activeSource.isDedicated) return '';
      if (activeSource.categories.some((c) => c.id === rawCat)) return rawCat;
    }
    return activeSource.isDedicated ? '' : activeSource.categories[0]?.id || '';
  }, [activeSource, rawCat]);

  const itemsQuery = useCMSCatalogItems({
    source: activeSourceId,
    category: activeCategory,
    enabled: Boolean(activeSourceId),
  });
  const items = useMemo<SearchResult[]>(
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

  const selectSource = (sourceId: string) => {
    setSearchParams({ mode: 'cms', src: sourceId }, { replace: true });
  };

  const selectCategory = (catId: string) => {
    const next: Record<string, string> = { mode: 'cms', src: activeSourceId };
    if (catId) next.cat = catId;
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      {cmsSourcesQuery.isLoading ? (
        <div className="space-y-4">
          <div className="flex gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-20 rounded-md" />
            ))}
          </div>
          <PosterGrid>
            {Array.from({ length: 12 }).map((_, i) => (
              <Skeleton key={i} className="aspect-2/3" />
            ))}
          </PosterGrid>
        </div>
      ) : cmsSourcesQuery.isError ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>探测站内{label}源失败</EmptyTitle>
            <EmptyDescription>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3 gap-1"
                onClick={() => void cmsSourcesQuery.refetch()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重试
              </Button>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : cmsSources.length === 0 ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>未发现包含{label}分类的启用源</EmptyTitle>
            <EmptyDescription>
              <span className="block">
                {isShort
                  ? '请在视频源管理中启用包含「短剧」栏目的采集站或垂直短剧源。'
                  : `请在视频源管理中启用包含「${label}」栏目的采集站，或尝试刷新分类。`}
              </span>
              {isAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4 gap-1"
                  nativeButton={false}
                  render={<Link to="/sources" />}
                >
                  前往视频源管理
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Button>
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="space-y-2.5">
            <FilterRow label="片库">
              {cmsSources.map((src) => (
                <FilterButton
                  key={src.id}
                  active={src.id === activeSourceId}
                  onClick={() => selectSource(src.id)}
                >
                  {src.name}
                  {isShort && src.isDedicated ? ' · 专线' : ''}
                </FilterButton>
              ))}
            </FilterRow>

            {activeSource && activeSource.categories.length > 1 && (
              <FilterRow label="分类">
                {activeSource.isDedicated && (
                  <FilterButton active={activeCategory === ''} onClick={() => selectCategory('')}>
                    全部
                  </FilterButton>
                )}
                {activeSource.categories.map((cat) => (
                  <FilterButton
                    key={cat.id}
                    active={activeCategory === cat.id}
                    onClick={() => selectCategory(cat.id)}
                  >
                    {cat.name}
                  </FilterButton>
                ))}
              </FilterRow>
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
                <EmptyTitle>获取站内{label}列表失败</EmptyTitle>
                <EmptyDescription>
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
                <EmptyTitle>该分类暂无{label}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <PosterGrid>
              {items.map((item, i) => (
                <div
                  key={`${item.source}:${item.id}-${i}`}
                  className="animate-fade-in-up"
                  style={{ animationDelay: `${Math.min(i % 20, 12) * 20}ms` }}
                >
                  <PosterCard
                    variant="search"
                    title={item.title}
                    poster={item.poster}
                    year={item.year}
                    remark={item.remark}
                    source={item.source}
                    id={item.id}
                    sourceName={item.source_name}
                    episodes={item.episodes?.length}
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
