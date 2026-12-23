import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PosterCard } from '@/components/media/PosterCard';
import { PosterGrid } from '@/components/media/PosterGrid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/useAuth';
import {
  useCMSShortDramaItems,
  useCMSShortDramaSources,
  useShortDramaChannels,
  useShortDramaList,
} from '@/hooks/useShortDrama';
import type { SearchResult, ShortDramaGenre, ShortDramaItem } from '@/lib/types';

type ShortDramaMode = 'hongguo' | 'cms';

export function ShortDramaPanel() {
  const { isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawMode = searchParams.get('mode');
  const mode: ShortDramaMode = rawMode === 'cms' ? 'cms' : 'hongguo';

  const channels = useShortDramaChannels();
  const rankChannels = useMemo(() => channels.filter((c) => c.kind === 'rank'), [channels]);
  const categoryChannels = useMemo(() => channels.filter((c) => c.kind === 'category'), [channels]);

  const rawChannel = searchParams.get('ch') || '';
  const activeChannel = channels.find((c) => c.key === rawChannel) ?? channels[0];
  const activeChannelKey = activeChannel?.key || 'hot-drama';
  const activeGenre = activeChannel?.hasGenre ? searchParams.get('genre') || '' : '';

  const hongguoQuery = useShortDramaList({
    channel: activeChannelKey,
    genre: activeGenre,
    enabled: mode === 'hongguo',
  });

  const hongguoItems = useMemo<ShortDramaItem[]>(
    () => hongguoQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [hongguoQuery.data],
  );
  const genres = useMemo<ShortDramaGenre[]>(
    () => hongguoQuery.data?.pages[0]?.genres ?? [],
    [hongguoQuery.data],
  );

  // CMS 站内片库 discovery & items
  const cmsSourcesQuery = useCMSShortDramaSources(mode === 'cms');
  const cmsSources = cmsSourcesQuery.data ?? [];
  const rawSourceId = searchParams.get('src') || '';
  const activeCMSSource = cmsSources.find((s) => s.id === rawSourceId) ?? cmsSources[0];
  const activeSourceId = activeCMSSource?.id || '';

  const rawCat = searchParams.get('cat');
  const activeCMSCategory = useMemo(() => {
    if (!activeCMSSource) return '';
    if (activeCMSSource.categories.length === 1) {
      return activeCMSSource.categories[0].id;
    }
    if (rawCat !== null) {
      if (rawCat === '' && activeCMSSource.isDedicated) return '';
      if (activeCMSSource.categories.some((c) => c.id === rawCat)) return rawCat;
    }
    return activeCMSSource.isDedicated ? '' : activeCMSSource.categories[0]?.id || '';
  }, [activeCMSSource, rawCat]);

  const cmsItemsQuery = useCMSShortDramaItems({
    source: activeSourceId,
    category: activeCMSCategory,
    enabled: mode === 'cms' && Boolean(activeSourceId),
  });
  const cmsItems = useMemo<SearchResult[]>(
    () => cmsItemsQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [cmsItemsQuery.data],
  );

  const activeInfiniteQuery = mode === 'hongguo' ? hongguoQuery : cmsItemsQuery;
  const loaderRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!loaderRef.current || !activeInfiniteQuery.hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !activeInfiniteQuery.isFetchingNextPage) {
          void activeInfiniteQuery.fetchNextPage();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(loaderRef.current);
    return () => observer.disconnect();
  }, [activeInfiniteQuery]);

  const switchMode = (nextMode: ShortDramaMode) => {
    if (nextMode === 'cms') {
      setSearchParams({ kind: 'short', mode: 'cms' }, { replace: true });
    } else {
      setSearchParams({ kind: 'short', ch: activeChannelKey }, { replace: true });
    }
  };

  const selectChannel = (key: string) => {
    setSearchParams({ kind: 'short', ch: key }, { replace: true });
  };

  const selectGenre = (slug: string) => {
    const next: Record<string, string> = { kind: 'short', ch: activeChannelKey };
    if (slug) next.genre = slug;
    setSearchParams(next, { replace: true });
  };

  const selectCMSSource = (sourceId: string) => {
    setSearchParams({ kind: 'short', mode: 'cms', src: sourceId }, { replace: true });
  };

  const selectCMSCategory = (catId: string) => {
    const next: Record<string, string> = { kind: 'short', mode: 'cms', src: activeSourceId };
    if (catId) next.cat = catId;
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      {/* Mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={mode}
          onValueChange={(v) => {
            if (v === 'hongguo' || v === 'cms') switchMode(v);
          }}
        >
          <TabsList>
            <TabsTrigger value="hongguo">红果发现</TabsTrigger>
            <TabsTrigger value="cms">站内片库</TabsTrigger>
          </TabsList>
        </Tabs>

        <p className="text-xs text-muted-foreground">
          {mode === 'hongguo'
            ? '基于红果公开榜单与分类，点击片名自动聚合搜索'
            : '自动汇总已启用视频源中的短剧栏目，点击直接播放'}
        </p>
      </div>

      {mode === 'hongguo' ? (
        <>
          {/* Channels: rank + category */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">榜单</span>
              {rankChannels.map((ch) => (
                <Badge
                  key={ch.key}
                  variant={ch.key === activeChannelKey ? 'default' : 'secondary'}
                  render={<button type="button" />}
                  aria-pressed={ch.key === activeChannelKey}
                  onClick={() => selectChannel(ch.key)}
                  className="h-auto cursor-pointer px-3 py-1 text-xs font-medium transition-colors"
                >
                  {ch.label}
                </Badge>
              ))}
              <span className="ml-1 shrink-0 text-xs text-muted-foreground">分类</span>
              {categoryChannels.map((ch) => (
                <Badge
                  key={ch.key}
                  variant={ch.key === activeChannelKey ? 'default' : 'secondary'}
                  render={<button type="button" />}
                  aria-pressed={ch.key === activeChannelKey}
                  onClick={() => selectChannel(ch.key)}
                  className="h-auto cursor-pointer px-3 py-1 text-xs font-medium transition-colors"
                >
                  {ch.label}
                </Badge>
              ))}
            </div>

            {activeChannel?.hasGenre && genres.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="shrink-0 text-xs text-muted-foreground">题材</span>
                <Badge
                  variant={activeGenre === '' ? 'default' : 'secondary'}
                  render={<button type="button" />}
                  aria-pressed={activeGenre === ''}
                  onClick={() => selectGenre('')}
                  className="h-auto cursor-pointer px-3 py-1 text-xs font-medium transition-colors"
                >
                  全部题材
                </Badge>
                {genres.map((g) => (
                  <Badge
                    key={g.slug}
                    variant={activeGenre === g.slug ? 'default' : 'secondary'}
                    render={<button type="button" />}
                    aria-pressed={activeGenre === g.slug}
                    onClick={() => selectGenre(g.slug)}
                    className="h-auto cursor-pointer px-3 py-1 text-xs font-medium transition-colors"
                  >
                    {g.label}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {hongguoQuery.isLoading ? (
            <PosterGrid>
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="aspect-2/3" />
              ))}
            </PosterGrid>
          ) : hongguoQuery.isError ? (
            <Empty className="border border-border bg-card py-14">
              <EmptyHeader>
                <EmptyTitle>短剧榜单暂时不可用</EmptyTitle>
                <EmptyDescription>
                  <span className="block">
                    {hongguoQuery.error instanceof Error
                      ? hongguoQuery.error.message
                      : '上游页面解析失败'}
                  </span>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => void hongguoQuery.refetch()}>
                      <RefreshCw className="h-3.5 w-3.5" />
                      重试
                    </Button>
                    <Button size="sm" onClick={() => switchMode('cms')}>
                      切换站内片库
                    </Button>
                  </div>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : hongguoItems.length === 0 ? (
            <Empty className="border border-border bg-card py-14">
              <EmptyHeader>
                <EmptyTitle>暂无短剧内容</EmptyTitle>
                <EmptyDescription>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => switchMode('cms')}
                  >
                    查看站内片库
                  </Button>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <PosterGrid>
              {hongguoItems.map((item, i) => (
                <div
                  key={`${item.id}-${i}`}
                  className="animate-fade-in-up"
                  style={{ animationDelay: `${Math.min(i % 20, 12) * 20}ms` }}
                >
                  <PosterCard
                    variant="short"
                    title={item.title}
                    poster={item.poster}
                    rank={item.rank}
                    heat={item.heat}
                    remark={item.episodeText}
                    tags={item.tags}
                  />
                </div>
              ))}
            </PosterGrid>
          )}
        </>
      ) : cmsSourcesQuery.isLoading ? (
        <div className="space-y-4">
          <div className="flex gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-20 rounded-full" />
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
            <EmptyTitle>探测站内短剧源失败</EmptyTitle>
            <EmptyDescription>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => void cmsSourcesQuery.refetch()}
              >
                重试
              </Button>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : cmsSources.length === 0 ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>未发现包含短剧分类的启用源</EmptyTitle>
            <EmptyDescription>
              <span className="block">
                请在视频源管理中启用包含「短剧」栏目的采集站或垂直短剧源。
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
            <div className="flex flex-wrap items-center gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">片库</span>
              {cmsSources.map((src) => {
                const active = src.id === activeSourceId;
                return (
                  <Badge
                    key={src.id}
                    variant={active ? 'default' : 'secondary'}
                    render={<button type="button" />}
                    aria-pressed={active}
                    onClick={() => selectCMSSource(src.id)}
                    className="h-auto cursor-pointer px-3 py-1 text-xs font-medium transition-colors"
                  >
                    {src.name}
                    {src.isDedicated ? ' · 专线' : ''}
                  </Badge>
                );
              })}
            </div>

            {activeCMSSource && activeCMSSource.categories.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="shrink-0 text-xs text-muted-foreground">分类</span>
                {activeCMSSource.isDedicated && (
                  <Badge
                    variant={activeCMSCategory === '' ? 'default' : 'secondary'}
                    render={<button type="button" />}
                    aria-pressed={activeCMSCategory === ''}
                    onClick={() => selectCMSCategory('')}
                    className="h-auto cursor-pointer px-3 py-1 text-xs font-medium transition-colors"
                  >
                    全部
                  </Badge>
                )}
                {activeCMSSource.categories.map((cat) => (
                  <Badge
                    key={cat.id}
                    variant={activeCMSCategory === cat.id ? 'default' : 'secondary'}
                    render={<button type="button" />}
                    aria-pressed={activeCMSCategory === cat.id}
                    onClick={() => selectCMSCategory(cat.id)}
                    className="h-auto cursor-pointer px-3 py-1 text-xs font-medium transition-colors"
                  >
                    {cat.name}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {cmsItemsQuery.isLoading ? (
            <PosterGrid>
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="aspect-2/3" />
              ))}
            </PosterGrid>
          ) : cmsItemsQuery.isError ? (
            <Empty className="border border-border bg-card py-14">
              <EmptyHeader>
                <EmptyTitle>获取站内短剧列表失败</EmptyTitle>
                <EmptyDescription>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => void cmsItemsQuery.refetch()}
                  >
                    重试
                  </Button>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : cmsItems.length === 0 ? (
            <Empty className="border border-border bg-card py-14">
              <EmptyHeader>
                <EmptyTitle>该分类暂无短剧</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <PosterGrid>
              {cmsItems.map((item, i) => (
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
        {activeInfiniteQuery.isFetchingNextPage && (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-3" />
            加载中
          </span>
        )}
        {!activeInfiniteQuery.hasNextPage &&
          ((mode === 'hongguo' && hongguoItems.length > 0) ||
            (mode === 'cms' && cmsItems.length > 0)) && (
            <span className="text-sm text-muted-foreground">— 已加载完毕 —</span>
          )}
      </div>
    </div>
  );
}
