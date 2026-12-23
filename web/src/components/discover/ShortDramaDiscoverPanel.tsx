import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PosterCard } from '@/components/media/PosterCard';
import { PosterGrid } from '@/components/media/PosterGrid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { useShortDramaChannels, useShortDramaList } from '@/hooks/useShortDrama';
import type { ShortDramaGenre, ShortDramaItem } from '@/lib/types';

export function ShortDramaDiscoverPanel({ onSwitchToCMS }: { onSwitchToCMS: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();

  const channels = useShortDramaChannels();
  const rankChannels = useMemo(() => channels.filter((c) => c.kind === 'rank'), [channels]);
  const categoryChannels = useMemo(() => channels.filter((c) => c.kind === 'category'), [channels]);

  const rawChannel = searchParams.get('ch') || '';
  const activeChannel = channels.find((c) => c.key === rawChannel) ?? channels[0];
  const activeChannelKey = activeChannel?.key || 'hot-drama';
  const activeGenre = activeChannel?.hasGenre ? searchParams.get('genre') || '' : '';

  const query = useShortDramaList({
    channel: activeChannelKey,
    genre: activeGenre,
    enabled: true,
  });

  const items = useMemo<ShortDramaItem[]>(
    () => query.data?.pages.flatMap((p) => p.items) ?? [],
    [query.data],
  );
  const genres = useMemo<ShortDramaGenre[]>(() => query.data?.pages[0]?.genres ?? [], [query.data]);

  const loaderRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!loaderRef.current || !query.hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !query.isFetchingNextPage) {
          void query.fetchNextPage();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(loaderRef.current);
    return () => observer.disconnect();
  }, [query]);

  const selectChannel = (key: string) => {
    setSearchParams({ ch: key }, { replace: true });
  };

  const selectGenre = (slug: string) => {
    const next: Record<string, string> = { ch: activeChannelKey };
    if (slug) next.genre = slug;
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">基于红果公开榜单与分类，点击片名自动聚合搜索</p>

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

      {query.isLoading ? (
        <PosterGrid>
          {Array.from({ length: 12 }).map((_, i) => (
            <Skeleton key={i} className="aspect-2/3" />
          ))}
        </PosterGrid>
      ) : query.isError ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>短剧榜单暂时不可用</EmptyTitle>
            <EmptyDescription>
              <span className="block">
                {query.error instanceof Error ? query.error.message : '上游页面解析失败'}
              </span>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重试
                </Button>
                <Button type="button" size="sm" onClick={onSwitchToCMS}>
                  切换站内片库
                </Button>
              </div>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : items.length === 0 ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>暂无短剧内容</EmptyTitle>
            <EmptyDescription>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={onSwitchToCMS}
              >
                查看站内片库
              </Button>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <PosterGrid>
          {items.map((item, i) => (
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

      <div ref={loaderRef} className="py-10 text-center">
        {query.isFetchingNextPage && (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-3" />
            加载中
          </span>
        )}
        {!query.hasNextPage && items.length > 0 && (
          <span className="text-sm text-muted-foreground">— 已加载完毕 —</span>
        )}
      </div>
    </div>
  );
}
