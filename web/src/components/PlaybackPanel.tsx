import { ArrowUpDown, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSearchDialog } from '@/hooks/useSearchDialog';
import { cn } from '@/lib/utils';

const CHUNK_SIZE = 30;

interface SourceLike {
  source: string;
  source_name: string;
  id: string;
}

interface PlaybackPanelProps {
  title: string;
  totalEpisodes: number;
  episodesTitles: string[];
  episodeValue: number;
  onEpisodeChange: (ep: number) => void;
  currentSource: string;
  currentId: string;
  availableSources: SourceLike[];
  onSourceChange: (source: string, id: string, title: string) => Promise<void>;
  enrichingSources?: boolean;
  className?: string;
}

export function PlaybackPanel({
  title,
  totalEpisodes,
  episodesTitles,
  episodeValue,
  onEpisodeChange,
  currentSource,
  currentId,
  availableSources,
  onSourceChange,
  enrichingSources = false,
  className,
}: PlaybackPanelProps) {
  const { openSearch } = useSearchDialog();
  const currentKey = `${currentSource}+${currentId}`;
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [reversed, setReversed] = useState(false);

  const chunkCount = totalEpisodes > CHUNK_SIZE ? Math.ceil(totalEpisodes / CHUNK_SIZE) : 1;
  const activeEpisodeChunk = Math.floor(Math.max(0, episodeValue - 1) / CHUNK_SIZE);
  const [chunkIndex, setChunkIndex] = useState(activeEpisodeChunk);

  useEffect(() => {
    if (pendingKey && pendingKey === currentKey) setPendingKey(null);
  }, [pendingKey, currentKey]);

  useEffect(() => {
    setChunkIndex(activeEpisodeChunk);
  }, [activeEpisodeChunk]);

  const activeKey = pendingKey ?? currentKey;
  const isSwitching = pendingKey !== null;

  const chunks = useMemo(() => {
    if (chunkCount <= 1) return [];
    return Array.from({ length: chunkCount }, (_, idx) => {
      const start = idx * CHUNK_SIZE + 1;
      const end = Math.min(totalEpisodes, (idx + 1) * CHUNK_SIZE);
      return { idx, label: `${start}-${end}` };
    });
  }, [chunkCount, totalEpisodes]);

  const visibleEpisodeNumbers = useMemo(() => {
    if (totalEpisodes <= 0) return [];
    const safeChunk = Math.min(chunkIndex, Math.max(0, chunkCount - 1));
    const start = safeChunk * CHUNK_SIZE + 1;
    const end = Math.min(totalEpisodes, (safeChunk + 1) * CHUNK_SIZE);
    const nums: number[] = [];
    for (let ep = start; ep <= end; ep++) nums.push(ep);
    return reversed ? nums.reverse() : nums;
  }, [totalEpisodes, chunkIndex, chunkCount, reversed]);

  const handleSourceClick = async (src: SourceLike) => {
    const key = `${src.source}+${src.id}`;
    if (key === currentKey) return;
    setPendingKey(key);
    try {
      await onSourceChange(src.source, src.id, src.source_name);
    } catch {
      setPendingKey(null);
    }
  };

  return (
    <div
      className={cn(
        'flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card',
        className,
      )}
    >
      <Tabs defaultValue="episodes" className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 border-b border-border p-2">
          <TabsList className="grid w-full grid-cols-2 p-1 group-data-horizontal/tabs:h-9">
            <TabsTrigger value="episodes">
              选集{totalEpisodes > 0 && ` (${totalEpisodes})`}
            </TabsTrigger>
            <TabsTrigger value="sources">
              换源{availableSources.length > 0 && ` (${availableSources.length})`}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="episodes" className="m-0 flex min-h-0 flex-1 flex-col overflow-hidden">
          {totalEpisodes > 0 ? (
            <>
              {totalEpisodes > 1 && (
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    共 {totalEpisodes} 集
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setReversed((r) => !r)}
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" />
                    {reversed ? '倒序' : '正序'}
                  </Button>
                </div>
              )}

              {chunks.length > 1 && (
                <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-border px-3 py-2 scrollbar-hide">
                  {chunks.map((c) => (
                    <Badge
                      key={c.idx}
                      variant={c.idx === chunkIndex ? 'default' : 'secondary'}
                      render={<button type="button" />}
                      aria-pressed={c.idx === chunkIndex}
                      onClick={() => setChunkIndex(c.idx)}
                      className="h-auto shrink-0 cursor-pointer px-2.5 py-0.5 text-xs tabular-nums transition-colors"
                    >
                      {c.label}
                    </Badge>
                  ))}
                </div>
              )}

              <ScrollArea className="min-h-0 flex-1">
                <div className="grid grid-cols-5 gap-1.5 p-3 sm:grid-cols-6 lg:grid-cols-4 xl:grid-cols-5">
                  {visibleEpisodeNumbers.map((ep) => {
                    const active = episodeValue === ep;
                    const label = episodesTitles[ep - 1] || `${ep}`;
                    return (
                      <Button
                        key={ep}
                        type="button"
                        size="sm"
                        variant={active ? 'default' : 'secondary'}
                        onClick={() => onEpisodeChange(ep)}
                        title={label}
                        className="h-9 min-w-0 px-1 text-xs tabular-nums"
                      >
                        <span className="block truncate">{label}</span>
                      </Button>
                    );
                  })}
                </div>
              </ScrollArea>
            </>
          ) : (
            <div className="py-12 text-center text-sm text-muted-foreground">暂无选集</div>
          )}
        </TabsContent>

        <TabsContent value="sources" className="m-0 flex min-h-0 flex-1 flex-col overflow-hidden">
          {enrichingSources && (
            <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
              <Spinner className="size-3" />
              <span>正在后台匹配更多线路...</span>
            </div>
          )}
          <ScrollArea className="min-h-0 flex-1">
            {availableSources.length > 0 ? (
              <div className="grid grid-cols-2 gap-1.5 p-3 sm:grid-cols-3 lg:grid-cols-2">
                {availableSources.map((src) => {
                  const key = `${src.source}+${src.id}`;
                  const isActive = activeKey === key;
                  const isLoading = pendingKey === key;
                  return (
                    <Button
                      key={key}
                      type="button"
                      size="sm"
                      variant={isActive ? 'default' : 'secondary'}
                      onClick={() => handleSourceClick(src)}
                      disabled={isSwitching}
                      title={src.source_name}
                      className="h-10 min-w-0 px-2 text-xs"
                    >
                      {isLoading ? (
                        <Spinner className="size-3" />
                      ) : (
                        <span className="block truncate">{src.source_name}</span>
                      )}
                    </Button>
                  );
                })}
              </div>
            ) : (
              <div className="py-10 text-center text-sm text-muted-foreground">无其他可用源</div>
            )}

            {title.trim() && (
              <div className="px-3 pb-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openSearch(title.trim())}
                  className="w-full gap-1.5"
                >
                  <Search className="h-3.5 w-3.5" />
                  全站搜索更多源
                </Button>
              </div>
            )}
          </ScrollArea>
        </TabsContent>
      </Tabs>
    </div>
  );
}
