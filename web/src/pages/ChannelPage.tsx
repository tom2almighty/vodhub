import { Compass, Flame, Library, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CMSCatalogPanel } from '@/components/discover/CMSCatalogPanel';
import { FilterButton, FilterRow } from '@/components/discover/FilterBar';
import { ShortDramaDiscoverPanel } from '@/components/discover/ShortDramaDiscoverPanel';
import { PosterCard } from '@/components/media/PosterCard';
import { PosterGrid } from '@/components/media/PosterGrid';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRefreshCMSCatalog } from '@/hooks/useCatalog';
import { useDoubanCategories, useDoubanCategory } from '@/hooks/useDouban';
import type { DiscoverKind, DoubanKind, RecommendationItem } from '@/lib/types';

type ChannelMode = 'discover' | 'cms';

const DISCOVER_KINDS: readonly DiscoverKind[] = ['movie', 'tv', 'show', 'short'];
const CHANNEL_LABELS: Record<DiscoverKind, string> = {
  movie: '电影',
  tv: '剧集',
  show: '综艺',
  short: '短剧',
};

function DoubanDiscoverPanel({
  kind,
  onSwitchToCMS,
}: {
  kind: DoubanKind;
  onSwitchToCMS: () => void;
}) {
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
        <FilterRow label="分类">
          {options.map((opt) => (
            <FilterButton
              key={opt}
              active={opt === activeType}
              onClick={() => setSearchParams({ sub: opt }, { replace: true })}
            >
              {opt}
            </FilterButton>
          ))}
        </FilterRow>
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
            <EmptyTitle>暂无内容</EmptyTitle>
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
  const [searchParams, setSearchParams] = useSearchParams();

  const kind: DiscoverKind = (DISCOVER_KINDS as readonly string[]).includes(rawKind ?? '')
    ? (rawKind as DiscoverKind)
    : 'movie';
  const mode: ChannelMode = searchParams.get('mode') === 'cms' ? 'cms' : 'discover';
  const isShort = kind === 'short';

  const refreshCatalog = useRefreshCMSCatalog(kind);

  const switchMode = (nextMode: ChannelMode) => {
    if (nextMode === 'cms') {
      setSearchParams({ mode: 'cms' }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  return (
    <div className="app-page space-y-5">
      <h1 className="sr-only">{CHANNEL_LABELS[kind]}</h1>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
        <Tabs
          value={mode}
          onValueChange={(v) => {
            if (v === 'discover' || v === 'cms') switchMode(v);
          }}
        >
          <TabsList className="p-1 group-data-horizontal/tabs:h-9">
            <TabsTrigger value="discover" className="gap-1.5 px-3.5 text-sm">
              {isShort ? <Flame className="h-4 w-4" /> : <Compass className="h-4 w-4" />}
              <span>{isShort ? '红果发现' : '豆瓣发现'}</span>
            </TabsTrigger>
            <TabsTrigger value="cms" className="gap-1.5 px-3.5 text-sm">
              <Library className="h-4 w-4" />
              <span>站内片库</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {mode === 'cms' && (
          <Button
            type="button"
            variant="outline"
            size="default"
            disabled={refreshCatalog.isPending}
            onClick={() =>
              refreshCatalog.mutate(undefined, {
                onSuccess: () => toast.success('已刷新分类缓存'),
                onError: (err) => toast.error(err instanceof Error ? err.message : '刷新分类失败'),
              })
            }
            className="h-9 gap-1.5 px-3 text-xs sm:text-sm"
          >
            <RefreshCw
              className={refreshCatalog.isPending ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
            />
            刷新分类
          </Button>
        )}
      </div>

      {mode === 'cms' ? (
        <CMSCatalogPanel kind={kind} />
      ) : isShort ? (
        <ShortDramaDiscoverPanel onSwitchToCMS={() => switchMode('cms')} />
      ) : (
        <DoubanDiscoverPanel kind={kind} onSwitchToCMS={() => switchMode('cms')} />
      )}
    </div>
  );
}
