import { Layers } from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { useSearchDialog } from '@/hooks/useSearchDialog';
import { createPlaySession } from '@/lib/api';
import type { PlaySessionPayload, SearchResult } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PosterImage } from './PosterImage';

const SESSION_KEY = 'vodhub_play_session';

export type PosterCardVariant = 'douban' | 'short' | 'search';

export interface PosterCardProps {
  variant: PosterCardVariant;
  title: string;
  poster: string;
  year?: string;
  doubanId?: number;
  rating?: string;
  doubanType?: 'movie' | 'tv' | 'show' | string;
  rank?: number;
  heat?: string;
  remark?: string;
  tags?: string[];
  source?: string;
  id?: string;
  sourceName?: string;
  sourceNames?: string[];
  episodes?: number;
  query?: string;
  candidates?: SearchResult[];
}

function formatCompactHeat(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/\s*热度$/, '').trim();
}

function PosterCardImpl(props: PosterCardProps) {
  const {
    variant,
    title,
    poster,
    year,
    rating,
    rank,
    heat,
    remark,
    tags,
    source,
    id,
    sourceName,
    sourceNames,
    episodes,
    query,
    candidates,
  } = props;

  const navigate = useNavigate();
  const { openSearch } = useSearchDialog();
  const [routing, setRouting] = useState(false);

  const isDiscovery = variant === 'douban' || variant === 'short';

  const handleClick = useCallback(async () => {
    if (isDiscovery) {
      const keyword = (title || query || '').trim();
      if (!keyword) return;
      openSearch(keyword);
      return;
    }
    if (routing) return;
    setRouting(true);
    try {
      let payload: PlaySessionPayload;
      if (candidates?.length) {
        payload = {
          mode: 'group',
          title,
          year,
          type: episodes === 1 ? 'movie' : 'tv',
          query: query || title,
          preferredSource: source,
          preferredId: id,
          candidates,
        };
      } else if (source && id) {
        payload = {
          mode: 'direct',
          source,
          id,
          title,
          year,
          type: episodes === 1 ? 'movie' : 'tv',
          query: query || title,
        };
      } else {
        payload = {
          mode: 'search',
          keyword: query || title,
          expectedTitle: title,
          expectedYear: year,
        };
      }
      const data = await createPlaySession(payload);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
      navigate('/play', { state: { ts: Date.now() } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载播放源失败');
    } finally {
      setRouting(false);
    }
  }, [
    isDiscovery,
    openSearch,
    title,
    year,
    query,
    episodes,
    source,
    id,
    candidates,
    navigate,
    routing,
  ]);

  const ratingNum = rating ? parseFloat(rating) : 0;
  const compactHeat = formatCompactHeat(heat);
  const aggregateCount = sourceNames ? new Set(sourceNames).size : 0;
  const tagSubtitle = variant === 'short' && tags?.length ? tags.slice(0, 2).join(' · ') : '';
  const subtitle = tagSubtitle || (!isDiscovery && sourceName ? sourceName : '');

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={isDiscovery ? `搜索 ${title}` : `播放 ${title}`}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        handleClick();
      }}
      className="group cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Card
        className={cn(
          'relative aspect-2/3 overflow-hidden rounded-lg border border-border bg-muted shadow-sm',
          'transition-colors duration-200 group-hover:border-foreground/25',
        )}
      >
        <PosterImage src={poster} alt={title} />

        {routing && (
          <div className="absolute inset-0 flex items-center justify-center bg-foreground/70 backdrop-blur-sm dark:bg-background/70">
            <Spinner className="text-background dark:text-foreground" />
          </div>
        )}

        {rank && rank > 0 ? (
          <Badge
            variant="secondary"
            className={cn(
              'absolute left-2 top-2 h-5 px-1.5 text-xs font-semibold tabular-nums',
              rank <= 3
                ? 'bg-warning text-warning-foreground hover:bg-warning'
                : 'bg-foreground/60 text-background backdrop-blur-sm hover:bg-foreground/60 dark:bg-background/60 dark:text-foreground dark:hover:bg-background/60',
            )}
          >
            TOP {rank}
          </Badge>
        ) : (
          year &&
          year !== 'unknown' && (
            <Badge
              variant="secondary"
              className="absolute left-2 top-2 h-5 bg-foreground/55 px-1.5 text-xs text-background/85 backdrop-blur-sm hover:bg-foreground/55 dark:bg-background/55 dark:text-foreground/85 dark:hover:bg-background/55"
            >
              {year}
            </Badge>
          )
        )}

        {ratingNum > 0 ? (
          <Badge
            className="absolute right-2 top-2 h-5 bg-warning px-1.5 text-xs font-bold text-warning-foreground hover:bg-warning"
            variant="secondary"
          >
            {rating}
          </Badge>
        ) : compactHeat ? (
          <Badge
            variant="secondary"
            className="absolute right-2 top-2 h-5 bg-foreground/55 px-1.5 text-xs text-background/90 backdrop-blur-sm hover:bg-foreground/55 dark:bg-background/55 dark:text-foreground/90 dark:hover:bg-background/55 tabular-nums"
          >
            {compactHeat}
          </Badge>
        ) : remark ? (
          <Badge
            variant="secondary"
            className="absolute right-2 top-2 h-5 max-w-[60%] truncate bg-foreground/55 px-1.5 text-xs text-background/85 backdrop-blur-sm hover:bg-foreground/55 dark:bg-background/55 dark:text-foreground/85 dark:hover:bg-background/55"
          >
            {remark}
          </Badge>
        ) : (
          episodes !== undefined &&
          episodes > 1 && (
            <Badge
              variant="secondary"
              className="absolute right-2 top-2 h-5 bg-foreground/55 px-1.5 text-xs text-background/85 backdrop-blur-sm hover:bg-foreground/55 dark:bg-background/55 dark:text-foreground/85 dark:hover:bg-background/55"
            >
              {`${episodes}集`}
            </Badge>
          )
        )}

        {aggregateCount > 1 && (
          <Badge
            variant="secondary"
            className="absolute bottom-2 left-2 h-5 gap-1 bg-foreground/55 px-1.5 text-xs text-background/85 backdrop-blur-sm hover:bg-foreground/55 dark:bg-background/55 dark:text-foreground/85 dark:hover:bg-background/55"
          >
            <Layers className="h-2.5 w-2.5" strokeWidth={2} />
            {aggregateCount}
          </Badge>
        )}
      </Card>

      <div className="mt-2.5 space-y-1">
        <h3 className="line-clamp-2 text-sm font-medium leading-snug transition-colors group-hover:text-primary">
          {title}
        </h3>
        {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
      </div>
    </div>
  );
}

export const PosterCard = memo(PosterCardImpl);
