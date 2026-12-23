import { ArrowUpRight, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { FilterButton, FilterRow } from '@/components/discover/FilterBar';
import { PosterCard } from '@/components/media/PosterCard';
import { PosterGrid } from '@/components/media/PosterGrid';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/useAuth';
import { useCMSCatalogItems, useCMSCatalogSources, useRefreshCMSCatalog } from '@/hooks/useCatalog';
import type { SearchResult } from '@/lib/types';

const COLLAPSE_THRESHOLD = 10;

export default function LibraryPage() {
  const { isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [catsExpanded, setCatsExpanded] = useState(false);

  const cmsSourcesQuery = useCMSCatalogSources('all', true);
  const refreshCatalog = useRefreshCMSCatalog('all');
  const cmsSources = cmsSourcesQuery.data ?? [];

  const rawSourceId = searchParams.get('src') || '';
  const activeSource = cmsSources.find((s) => s.id === rawSourceId) ?? cmsSources[0];
  const activeSourceId = activeSource?.id || '';

  const groups = useMemo(() => {
    if (!activeSource) return [];
    if (activeSource.groups?.length) return activeSource.groups;
    if (activeSource.categories?.length) {
      return [{ id: 'all', name: '全部', categories: activeSource.categories }];
    }
    return [];
  }, [activeSource]);

  const rawGroupId = searchParams.get('grp') || '';
  const activeGroup = groups.find((g) => g.id === rawGroupId) ?? groups[0];
  const activeGroupId = activeGroup?.id || '';

  const groupCategories = useMemo(() => activeGroup?.categories ?? [], [activeGroup]);
  const rawCat = searchParams.get('cat');
  const activeCategory = useMemo(() => {
    if (!activeSource || !activeGroup) return '';
    if (activeSource.isDedicated && (rawCat === null || rawCat === '')) {
      return '';
    }
    if (rawCat !== null && groupCategories.some((c) => c.id === rawCat)) {
      return rawCat;
    }
    return groupCategories[0]?.id || '';
  }, [activeSource, activeGroup, groupCategories, rawCat]);

  const activeCategoryIndex = useMemo(
    () => groupCategories.findIndex((c) => c.id === activeCategory),
    [groupCategories, activeCategory],
  );
  const showCollapseToggle = groupCategories.length > COLLAPSE_THRESHOLD;
  const isExpanded = catsExpanded || activeCategoryIndex >= COLLAPSE_THRESHOLD;
  const visibleCategories = useMemo(
    () =>
      showCollapseToggle && !isExpanded
        ? groupCategories.slice(0, COLLAPSE_THRESHOLD)
        : groupCategories,
    [groupCategories, showCollapseToggle, isExpanded],
  );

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
    setCatsExpanded(false);
    setSearchParams({ src: sourceId }, { replace: true });
  };

  const selectGroup = (groupId: string) => {
    setCatsExpanded(false);
    setSearchParams({ src: activeSourceId, grp: groupId }, { replace: true });
  };

  const selectCategory = (catId: string) => {
    const next: Record<string, string> = { src: activeSourceId };
    if (activeGroupId) next.grp = activeGroupId;
    if (catId) next.cat = catId;
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="app-page space-y-5">
      <h1 className="sr-only">站内片库</h1>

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
            <EmptyTitle>探测站内片库源失败</EmptyTitle>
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
            <EmptyTitle>未发现可用的站内片库源</EmptyTitle>
            <EmptyDescription>
              <span className="block">
                请在视频源管理中启用支持分类列表（?ac=list）的采集站，或尝试刷新分类。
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
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <FilterRow label="片库" className="min-w-0 flex-1">
                {cmsSources.map((src) => (
                  <FilterButton
                    key={src.id}
                    active={src.id === activeSourceId}
                    onClick={() => selectSource(src.id)}
                  >
                    {src.name}
                    {src.isDedicated ? ' · 短剧' : ''}
                  </FilterButton>
                ))}
              </FilterRow>

              <Button
                type="button"
                variant="outline"
                size="default"
                disabled={refreshCatalog.isPending}
                onClick={() =>
                  refreshCatalog.mutate(undefined, {
                    onSuccess: () => toast.success('已刷新分类缓存'),
                    onError: (err) =>
                      toast.error(err instanceof Error ? err.message : '刷新分类失败'),
                  })
                }
                className="h-9 shrink-0 self-start gap-1.5 px-3 text-sm"
              >
                <RefreshCw
                  className={refreshCatalog.isPending ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
                />
                刷新分类
              </Button>
            </div>

            {groups.length > 1 && (
              <div className="border-b border-border">
                <Tabs
                  value={activeGroupId}
                  onValueChange={(v) => {
                    if (typeof v === 'string' && v) selectGroup(v);
                  }}
                >
                  <TabsList
                    variant="line"
                    className="w-full justify-start gap-1 overflow-x-auto scrollbar-hide group-data-horizontal/tabs:h-11"
                  >
                    {groups.map((grp) => (
                      <TabsTrigger
                        key={grp.id}
                        value={grp.id}
                        className="flex-none px-4 text-base font-semibold"
                      >
                        {grp.name}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
              </div>
            )}

            {activeSource && (groupCategories.length > 1 || activeSource.isDedicated) && (
              <FilterRow label="分类">
                {activeSource.isDedicated && (
                  <FilterButton active={activeCategory === ''} onClick={() => selectCategory('')}>
                    全部
                  </FilterButton>
                )}
                {visibleCategories.map((cat) => (
                  <FilterButton
                    key={cat.id}
                    active={activeCategory === cat.id}
                    onClick={() => selectCategory(cat.id)}
                  >
                    {cat.name}
                  </FilterButton>
                ))}
                {showCollapseToggle && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="default"
                    onClick={() => setCatsExpanded((prev) => !prev)}
                    className="h-8 gap-1 px-2.5 text-sm text-muted-foreground hover:text-foreground"
                  >
                    {isExpanded ? (
                      <>
                        收起 <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        展开全部 ({groupCategories.length}) <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </Button>
                )}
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
                <EmptyTitle>获取站内片库列表失败</EmptyTitle>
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
                <EmptyTitle>该分类暂无内容</EmptyTitle>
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
