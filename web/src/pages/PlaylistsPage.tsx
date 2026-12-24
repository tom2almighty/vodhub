import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PosterImage } from '@/components/media/PosterImage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/useAuth';
import { usePlaylists } from '@/hooks/usePlaylists';

export default function PlaylistsPage() {
  const { isAdmin } = useAuth();
  const playlistsQuery = usePlaylists(true);
  const playlists = playlistsQuery.data ?? [];

  return (
    <div className="app-page space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">推荐片单</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          豆瓣官方榜单、专题合集与导演作品集，点击进入浏览全部作品。
        </p>
      </div>

      {playlistsQuery.isLoading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="space-y-2.5">
              <Skeleton className="aspect-2/3 rounded-lg" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ))}
        </div>
      ) : playlistsQuery.isError ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>推荐片单加载失败</EmptyTitle>
            <EmptyDescription>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3 gap-1"
                onClick={() => void playlistsQuery.refetch()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重试
              </Button>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : playlists.length === 0 ? (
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
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {playlists.map((pl, i) => {
            const cover = pl.cover || pl.resolvedCover || '';
            return (
              <Link
                key={pl.id}
                to={`/playlists/${encodeURIComponent(pl.id)}`}
                className="group animate-fade-in-up rounded-lg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                style={{ animationDelay: `${Math.min(i, 12) * 20}ms` }}
              >
                <Card className="relative aspect-2/3 overflow-hidden rounded-lg border border-border bg-muted shadow-sm transition-colors duration-200 group-hover:border-foreground/25">
                  <PosterImage src={cover} alt={pl.name} />
                  <Badge
                    variant="secondary"
                    className="absolute left-2 top-2 h-5 bg-foreground/60 px-1.5 text-xs text-background backdrop-blur-sm hover:bg-foreground/60 dark:bg-background/60 dark:text-foreground"
                  >
                    {pl.sourceType === 'collection' ? '榜单' : '影人'}
                  </Badge>
                  {pl.total && pl.total > 0 ? (
                    <Badge
                      variant="secondary"
                      className="absolute right-2 top-2 h-5 bg-foreground/60 px-1.5 text-xs tabular-nums text-background backdrop-blur-sm hover:bg-foreground/60 dark:bg-background/60 dark:text-foreground"
                    >
                      {pl.total} 部
                    </Badge>
                  ) : null}
                </Card>
                <div className="mt-2.5 space-y-1">
                  <h2 className="line-clamp-2 text-sm font-medium leading-snug transition-colors group-hover:text-primary">
                    {pl.name}
                  </h2>
                  {pl.description && (
                    <p className="truncate text-xs text-muted-foreground">{pl.description}</p>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
