import { Clock, History, Play, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { useHistory, useHistoryMutations } from '@/hooks/useHistory';
import { useHistoryDialog } from '@/hooks/useHistoryDialog';
import { createPlaySession } from '@/lib/api';
import type { PlayRecord } from '@/lib/types';
import { formatTime, parseStorageKey, progressPct } from '@/lib/utils';

const SESSION_KEY = 'vodhub_play_session';

interface HistoryItem extends PlayRecord {
  storageKey: string;
  source: string;
  id: string;
}

function formatRelativeTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

export function HistoryDialog() {
  const { open, setOpen, closeHistory } = useHistoryDialog();
  const navigate = useNavigate();
  const { data: records } = useHistory();
  const { removeOne, clearAll } = useHistoryMutations();

  const [confirmClear, setConfirmClear] = useState(false);
  const [routingKey, setRoutingKey] = useState<string | null>(null);

  const items = useMemo<HistoryItem[]>(() => {
    return Object.entries(records)
      .map(([storageKey, rec]) => {
        const parsed = parseStorageKey(storageKey);
        if (!parsed) return null;
        return { ...rec, storageKey, source: parsed.source, id: parsed.id };
      })
      .filter((x): x is HistoryItem => x !== null)
      .sort((a, b) => b.save_time - a.save_time);
  }, [records]);

  useEffect(() => {
    if (!open || items.length === 0) {
      setConfirmClear(false);
    }
  }, [open, items.length]);

  const handleSelect = useCallback(
    async (item: HistoryItem) => {
      if (routingKey) return;
      setRoutingKey(item.storageKey);
      try {
        const data = await createPlaySession({
          mode: 'direct',
          source: item.source,
          id: item.id,
          title: item.title,
          year: item.year,
          type: item.total_episodes === 1 ? 'movie' : 'tv',
          query: item.search_title || item.title,
        });
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
        closeHistory();
        navigate('/play', { state: { ts: Date.now() } });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '加载播放源失败');
      } finally {
        setRoutingKey(null);
      }
    },
    [routingKey, closeHistory, navigate],
  );

  const handleClearAll = () => {
    clearAll.mutate();
    setConfirmClear(false);
    toast.success('已清空观看历史');
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="top-[12%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Clock className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <DialogTitle className="text-sm font-semibold">观看历史</DialogTitle>
            {items.length > 0 && (
              <span className="text-xs tabular-nums text-muted-foreground">{items.length} 条</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {items.length > 0 &&
              (confirmClear ? (
                <>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={handleClearAll}
                    className="h-7 px-2.5 text-xs"
                  >
                    确认清空
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmClear(false)}
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    取消
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmClear(true)}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                >
                  清空
                </Button>
              ))}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={closeHistory}
              aria-label="关闭观看历史"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <ScrollArea className="h-[min(60svh,440px)]">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
              <History className="h-7 w-7 text-muted-foreground/50" strokeWidth={1.5} />
              <p className="text-sm font-medium">暂无观看历史</p>
              <p className="text-xs text-muted-foreground">播放过的内容会显示在这里</p>
            </div>
          ) : (
            <ul className="divide-y divide-border/60">
              {items.map((item) => {
                const hasProgress = item.total_time > 0;
                const pct = hasProgress ? progressPct(item.play_time, item.total_time) : 0;
                const metaParts: string[] = [];
                if (item.source_name) metaParts.push(item.source_name);
                if (item.total_episodes > 1) {
                  metaParts.push(`第 ${item.index + 1}/${item.total_episodes} 集`);
                }
                if (hasProgress) {
                  metaParts.push(
                    `${formatTime(item.play_time)} / ${formatTime(item.total_time)} (${Math.round(pct)}%)`,
                  );
                }
                const relTime = formatRelativeTime(item.save_time);
                if (relTime) metaParts.push(relTime);
                const isRouting = routingKey === item.storageKey;

                return (
                  <li
                    key={item.storageKey}
                    className="group flex items-center gap-1 pr-2 transition-colors hover:bg-accent/70"
                  >
                    <button
                      type="button"
                      disabled={routingKey !== null}
                      onClick={() => void handleSelect(item)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-2.5 pl-4 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 disabled:opacity-60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {item.title}
                          </span>
                          {item.year && item.year !== 'unknown' && (
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                              {item.year}
                            </span>
                          )}
                        </div>
                        {metaParts.length > 0 && (
                          <p className="mt-0.5 truncate text-xs tabular-nums text-muted-foreground">
                            {metaParts.join(' · ')}
                          </p>
                        )}
                        {hasProgress && (
                          <div className="mt-1.5 h-1 w-full max-w-60 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full bg-primary transition-all duration-300"
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                        )}
                      </div>
                      {isRouting ? (
                        <Spinner className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <Play
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground"
                          strokeWidth={2}
                        />
                      )}
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => removeOne.mutate({ source: item.source, id: item.id })}
                      aria-label={`删除 ${item.title}`}
                      className="shrink-0 text-muted-foreground hover:text-destructive md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 focus-visible:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
