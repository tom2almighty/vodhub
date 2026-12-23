import { Play, Search as SearchIcon, SearchX, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PosterImage } from '@/components/media/PosterImage';
import { SourceFilter } from '@/components/SourcePickerSheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { useSearchHistory, useSearchHistoryMutations } from '@/hooks/useHistory';
import { useSearchDialog } from '@/hooks/useSearchDialog';
import { useSearchStream } from '@/hooks/useSearchStream';
import { useSources } from '@/hooks/useSources';
import { createPlaySession } from '@/lib/api';
import {
  aggregateResults,
  buildSourceRankMap,
  flattenResults,
  type SearchDisplayItem,
} from '@/lib/search';
import type { PlaySessionPayload } from '@/lib/types';

const SESSION_KEY = 'vodhub_play_session';
const AGGREGATE_PREF_KEY = 'vodhub_search_aggregate';

function readAggregatePref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(AGGREGATE_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function SearchDialog() {
  const { open, initialQuery, sessionNonce, setOpen, closeSearch } = useSearchDialog();
  const navigate = useNavigate();

  const [input, setInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [aggregated, setAggregated] = useState<boolean>(readAggregatePref);
  const [routingKey, setRoutingKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const { data: history = [] } = useSearchHistory();
  const {
    add: addHistory,
    remove: removeHistory,
    clear: clearHistory,
  } = useSearchHistoryMutations();
  const { data: sources = [] } = useSources(open);
  const sourceRanks = useMemo(() => buildSourceRankMap(sources), [sources]);

  // Sync dialog query whenever openSearch() is invoked.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionNonce triggers reset/auto-search per open
  useEffect(() => {
    if (!open) return;
    setInput(initialQuery);
    setSubmittedQuery(initialQuery);
    setRoutingKey(null);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [open, initialQuery, sessionNonce]);

  const activeQuery = open ? submittedQuery : '';
  const stream = useSearchStream(activeQuery);

  // biome-ignore lint/correctness/useExhaustiveDependencies: addHistory.mutate is stable
  useEffect(() => {
    const trimmed = activeQuery.trim();
    if (trimmed) addHistory.mutate(trimmed);
  }, [activeQuery]);

  const displayItems = useMemo(
    () =>
      aggregated
        ? aggregateResults(stream.items, submittedQuery, sourceRanks)
        : flattenResults(stream.items, submittedQuery, sourceRanks),
    [aggregated, stream.items, submittedQuery, sourceRanks],
  );

  const isLoading = stream.status === 'loading';
  const showingResults = Boolean(submittedQuery.trim());
  const pct = stream.total > 0 ? Math.min(100, (stream.completed / stream.total) * 100) : 0;

  const handleAggregatedChange = useCallback((next: boolean) => {
    setAggregated(next);
    try {
      localStorage.setItem(AGGREGATE_PREF_KEY, String(next));
    } catch {
      /* ignore */
    }
  }, []);

  const submitQuery = useCallback((value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      setSubmittedQuery('');
      return;
    }
    setInput(trimmed);
    setSubmittedQuery(trimmed);
  }, []);

  const handleSelectItem = useCallback(
    async (item: SearchDisplayItem) => {
      if (routingKey) return;
      const { primary, candidates } = item;
      setRoutingKey(item.key);
      try {
        const episodes = primary.episodes?.length || 0;
        const payload: PlaySessionPayload =
          candidates.length > 1
            ? {
                mode: 'group',
                title: item.title,
                year: item.year,
                type: episodes === 1 ? 'movie' : 'tv',
                query: submittedQuery || item.title,
                preferredSource: primary.source,
                preferredId: primary.id,
                candidates,
              }
            : {
                mode: 'direct',
                source: primary.source,
                id: primary.id,
                title: item.title,
                year: item.year,
                type: episodes === 1 ? 'movie' : 'tv',
                query: submittedQuery || item.title,
              };
        const data = await createPlaySession(payload);
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
        closeSearch();
        navigate('/play', { state: { ts: Date.now() } });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '加载播放源失败');
      } finally {
        setRoutingKey(null);
      }
    },
    [routingKey, submittedQuery, closeSearch, navigate],
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="top-[12%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-3xl"
      >
        <DialogTitle className="sr-only">搜索视频</DialogTitle>

        {/* Search input bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuery(input);
          }}
          className="flex items-center gap-2 border-b border-border px-3 py-2.5"
        >
          <SearchIcon className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="搜索电影、剧集、综艺、短剧..."
            aria-label="搜索片名"
            autoComplete="off"
            className="h-8 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {input && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setInput('');
                setSubmittedQuery('');
                inputRef.current?.focus();
              }}
              aria-label="清空"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
          <SourceFilter compact />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={closeSearch}
            aria-label="关闭搜索"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </Button>
        </form>

        {/* Body */}
        {!showingResults ? (
          <div className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">搜索历史</span>
              {history.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => clearHistory.mutate()}
                  className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive"
                >
                  清空
                </Button>
              )}
            </div>
            {history.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                输入片名或演员名，按回车开始全站聚合搜索
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {history.map((item) => (
                  <Badge
                    key={item}
                    variant="secondary"
                    className="h-auto gap-1.5 py-1 pl-2.5 pr-1 text-xs font-normal"
                  >
                    <button
                      type="button"
                      onClick={() => submitQuery(item)}
                      className="cursor-pointer transition-colors hover:text-foreground"
                    >
                      {item}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeHistory.mutate(item)}
                      aria-label={`删除 ${item}`}
                      className="rounded-full p-0.5 text-muted-foreground opacity-65 transition-opacity hover:bg-destructive hover:text-destructive-foreground hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div>
            {/* Compact toolbar */}
            <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2 text-xs">
              <div className="flex items-center gap-2 text-muted-foreground tabular-nums">
                <span>
                  {displayItems.length} {aggregated ? '部' : '条'}
                </span>
                {stream.total > 0 && (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1.5">
                      {isLoading && <Spinner className="size-3" />}
                      {stream.completed}/{stream.total} 源
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id="dialog-search-aggregate"
                  size="sm"
                  checked={aggregated}
                  onCheckedChange={handleAggregatedChange}
                />
                <Label
                  htmlFor="dialog-search-aggregate"
                  className="cursor-pointer text-xs font-normal text-muted-foreground"
                >
                  聚合同名
                </Label>
              </div>
            </div>

            {isLoading && stream.total > 0 && (
              <Progress value={pct} className="h-0.5 rounded-none" />
            )}

            <ScrollArea className="h-[min(64svh,500px)]">
              {displayItems.length === 0 && isLoading ? (
                <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-3 rounded-lg border border-border/60 p-2"
                    >
                      <Skeleton className="h-18 w-12 shrink-0 rounded-md" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <Skeleton className="h-4 w-3/4" />
                        <Skeleton className="h-3 w-1/2" />
                        <Skeleton className="h-3 w-2/3" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : displayItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
                  <SearchX className="h-7 w-7 text-muted-foreground/50" strokeWidth={1.5} />
                  <p className="text-sm font-medium">
                    {stream.status === 'done' && stream.total === 0
                      ? '当前没有可用的视频源'
                      : '未找到相关内容'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {stream.status === 'done' && stream.total === 0
                      ? '请在右上角“源”中启用至少一个视频源'
                      : '换个关键词试试'}
                  </p>
                </div>
              ) : (
                <ul className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2">
                  {displayItems.map((item) => {
                    const { primary, candidates } = item;
                    const aggregateCount = item.sourceNames
                      ? new Set(item.sourceNames).size
                      : candidates.length > 1
                        ? new Set(candidates.map((c) => c.source)).size
                        : 1;
                    const episodes = primary.episodes?.length || 0;
                    const detailMeta = [
                      primary.remark || (episodes > 1 ? `${episodes} 集` : ''),
                      primary.type_name,
                      primary.area,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    const isRouting = routingKey === item.key;

                    return (
                      <li key={item.key} className="min-w-0">
                        <button
                          type="button"
                          disabled={routingKey !== null}
                          onClick={() => void handleSelectItem(item)}
                          className="group flex w-full cursor-pointer items-center gap-3 rounded-lg border border-border/70 bg-card/60 p-2 text-left transition-colors hover:border-foreground/20 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
                        >
                          <div className="relative h-18 w-12 shrink-0 overflow-hidden rounded-md bg-muted">
                            <PosterImage src={item.poster} alt={item.title} />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-medium text-foreground transition-colors group-hover:text-primary">
                                {item.title}
                              </span>
                              {item.year && item.year !== 'unknown' && (
                                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                  {item.year}
                                </span>
                              )}
                            </div>
                            <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                              {aggregateCount > 1 && (
                                <Badge
                                  variant="secondary"
                                  className="h-4.5 shrink-0 px-1.5 text-[11px] font-medium tabular-nums"
                                >
                                  {aggregateCount} 个源
                                </Badge>
                              )}
                              {primary.source_name && (
                                <span className="truncate">{primary.source_name}</span>
                              )}
                            </div>
                            {detailMeta && (
                              <p className="truncate text-xs text-muted-foreground">{detailMeta}</p>
                            )}
                          </div>
                          {isRouting ? (
                            <Spinner className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <Play
                              className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-foreground"
                              strokeWidth={2}
                            />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </ScrollArea>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
