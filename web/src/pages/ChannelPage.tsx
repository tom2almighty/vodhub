import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ShortDramaDiscoverPanel } from '@/components/discover/ShortDramaDiscoverPanel';
import { PosterCard } from '@/components/media/PosterCard';
import { PosterGrid } from '@/components/media/PosterGrid';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useDoubanCategories, useDoubanCategory } from '@/hooks/useDouban';
import type { DiscoverKind, DoubanKind, RecommendationItem } from '@/lib/types';

const DISCOVER_KINDS: readonly DiscoverKind[] = ['movie', 'tv', 'show', 'short'];
const CHANNEL_LABELS: Record<DiscoverKind, string> = {
  movie: '电影',
  tv: '剧集',
  show: '综艺',
  short: '短剧',
};

function DoubanDiscoverPanel({ kind }: { kind: DoubanKind }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const type = searchParams.get('sub') || '';

  const categories = useDoubanCategories();
  const options = categories[kind] || [];
  const activeType = options.includes(type) ? type : options[0] || '';

  const query = useDoubanCategory({ kind, type: activeType, enabled: true });
  const items = useMemo<RecommendationItem[]>(
    () => query.data?.pages.flatMap((p) => p.items) ?? [],
    [query.data],
  );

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

  return (
    <div className="space-y-5">
      {options.length > 1 && (
        <div className="border-b border-border">
          <Tabs
            value={activeType}
            onValueChange={(v) => {
              if (typeof v === 'string' && v) setSearchParams({ sub: v }, { replace: true });
            }}
          >
            <TabsList
              variant="line"
              className="w-full justify-start gap-1 overflow-x-auto scrollbar-hide group-data-horizontal/tabs:h-11"
            >
              {options.map((opt) => (
                <TabsTrigger
                  key={opt}
                  value={opt}
                  className="flex-none px-4 text-base font-semibold"
                >
                  {opt}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}

      {query.isLoading ? (
        <PosterGrid>
          {Array.from({ length: 12 }).map((_, i) => (
            <Skeleton key={i} className="aspect-2/3" />
          ))}
        </PosterGrid>
      ) : query.isError ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>分类列表加载失败</EmptyTitle>
            <EmptyDescription>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1"
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重试
                </Button>
                <Button size="sm" nativeButton={false} render={<Link to="/library" />}>
                  前往站内片库
                </Button>
              </div>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : items.length === 0 ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>暂无内容</EmptyTitle>
            <EmptyDescription>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                nativeButton={false}
                render={<Link to="/library" />}
              >
                前往站内片库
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
              style={{ animationDelay: `${Math.min(i % 18, 12) * 20}ms` }}
            >
              <PosterCard
                variant="douban"
                title={item.title}
                poster={item.poster}
                year={item.year}
                rating={item.rating}
                doubanId={Number(item.id)}
                doubanType={kind}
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

export default function ChannelPage() {
  const { kind: rawKind } = useParams<{ kind: string }>();
  const [searchParams] = useSearchParams();

  if (searchParams.get('mode') === 'cms') {
    return <Navigate to="/library" replace />;
  }

  const kind: DiscoverKind = (DISCOVER_KINDS as readonly string[]).includes(rawKind ?? '')
    ? (rawKind as DiscoverKind)
    : 'movie';
  const isShort = kind === 'short';

  return (
    <div className="app-page space-y-5">
      <h1 className="sr-only">{CHANNEL_LABELS[kind]}</h1>
      {isShort ? <ShortDramaDiscoverPanel /> : <DoubanDiscoverPanel kind={kind} />}
    </div>
  );
}
