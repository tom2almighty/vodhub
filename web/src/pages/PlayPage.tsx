import { AlertCircle, ArrowLeft, ChevronDown, ChevronUp, RefreshCw, Search } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { PlaybackPanel } from '@/components/PlaybackPanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useSearchDialog } from '@/hooks/useSearchDialog';
import { useSources } from '@/hooks/useSources';
import { fetchSourceDetail, searchStream } from '@/lib/api';
import { buildSourceRankMap, isSameTitleMatch } from '@/lib/search';
import { getAllPlayRecords, savePlayRecord } from '@/lib/storage';
import type { PlaySessionResponse, SearchResult } from '@/lib/types';
import { cn, generateStorageKey, stripDescriptionHtml } from '@/lib/utils';

const VideoPlayer = lazy(() =>
  import('@/components/media/VideoPlayer').then((m) => ({ default: m.VideoPlayer })),
);

const SESSION_KEY = 'vodhub_play_session';
const THEATER_KEY = 'vodhub_theater_mode';
const PROGRESS_SAVE_INTERVAL_MS = 5000;
const PROGRESS_RESUME_THRESHOLD_S = 5;
const FOUR_DIGIT_YEAR_RE = /^\d{4}$/;

interface SnapshotState {
  source: string;
  id: string;
  index: number;
  time: number;
  total: number;
}

interface EnrichSeed {
  key: string;
  title: string;
  year: string;
}

function readTheaterPref(): boolean {
  try {
    return localStorage.getItem(THEATER_KEY) === '1';
  } catch {
    return false;
  }
}

function PlayerLoading() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-foreground dark:bg-background">
      <Spinner className="text-background dark:text-foreground" />
    </div>
  );
}

export default function PlayPage() {
  const location = useLocation();
  const { openSearch } = useSearchDialog();
  const sourcesQuery = useSources();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<SearchResult | null>(null);
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [cover, setCover] = useState('');
  const [currentSource, setCurrentSource] = useState('');
  const [currentId, setCurrentId] = useState('');
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [availableSources, setAvailableSources] = useState<SearchResult[]>([]);
  const [enrichSeed, setEnrichSeed] = useState<EnrichSeed | null>(null);
  const [enrichingSources, setEnrichingSources] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [startTime, setStartTime] = useState(0);
  const [theaterMode, setTheaterMode] = useState<boolean>(readTheaterPref);
  const [isPortrait, setIsPortrait] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);

  const snapshotRef = useRef<SnapshotState>({ source: '', id: '', index: 0, time: 0, total: 0 });
  const lastSaveRef = useRef(0);
  const metaRef = useRef({ title: '', year: '', detail: null as SearchResult | null });
  const switchSeqRef = useRef(0);
  const switchAbortRef = useRef<AbortController | null>(null);
  const storageWarnedRef = useRef(false);
  const sourceRanksRef = useRef(buildSourceRankMap(sourcesQuery.data ?? []));

  useEffect(() => {
    sourceRanksRef.current = buildSourceRankMap(sourcesQuery.data ?? []);
  }, [sourcesQuery.data]);

  useEffect(() => {
    metaRef.current = { title, year, detail };
  }, [title, year, detail]);

  useEffect(() => {
    if (!currentSource && !currentId) return;
    setIsPortrait(false);
    setDescExpanded(false);
  }, [currentSource, currentId]);

  const toggleTheaterMode = useCallback(() => {
    setTheaterMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(THEATER_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const videoUrl = useMemo(() => {
    if (!detail?.episodes?.length) return '';
    return detail.episodes[episodeIndex] || detail.episodes[0] || '';
  }, [detail, episodeIndex]);

  const cleanDesc = useMemo(
    () => (detail?.desc ? stripDescriptionHtml(detail.desc) : ''),
    [detail],
  );
  const totalEpisodes = detail?.episodes?.length || 0;
  const displayYear = detail?.year || year;
  const currentEpisodeTitle = detail?.episodes_titles?.[episodeIndex];

  const persistProgress = useCallback((force = false) => {
    const s = snapshotRef.current;
    if (!s.source || !s.id || s.total <= 0) return;
    const now = Date.now();
    if (!force && now - lastSaveRef.current < PROGRESS_SAVE_INTERVAL_MS) return;
    lastSaveRef.current = now;
    const meta = metaRef.current;
    const ok = savePlayRecord(s.source, s.id, {
      title: meta.title || '',
      source_name: meta.detail?.source_name || '',
      year: meta.year || '',
      cover: meta.detail?.poster || '',
      total_episodes: meta.detail?.episodes?.length || 1,
      index: s.index,
      play_time: Math.floor(s.time),
      total_time: Math.floor(s.total),
      save_time: now,
      search_title: meta.title || '',
    });
    if (!ok && !storageWarnedRef.current) {
      storageWarnedRef.current = true;
      toast.error('浏览器存储空间不足，观看进度无法保存');
    }
  }, []);

  useEffect(() => {
    persistProgress(true);
    switchAbortRef.current?.abort();
    switchSeqRef.current += 1;
    lastSaveRef.current = 0;
    setSwitching(false);
    setPlayError(null);
    setError(null);
    setIsPortrait(false);
    setDescExpanded(false);

    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) {
      setError('播放会话已失效，请搜索或选择影片重试');
      setLoading(false);
      return;
    }

    try {
      const session = JSON.parse(raw) as PlaySessionResponse;
      setAvailableSources(session.available_sources || []);
      setTitle(session.title);
      setYear(session.year);
      setCurrentSource(session.current_source);
      setCurrentId(session.current_id);
      const d = session.detail;
      setDetail(d);
      setCover(d?.poster || '');

      const seedTitle = (session.title || '').trim();
      if ((session.available_sources?.length ?? 0) <= 1 && seedTitle) {
        setEnrichSeed({
          key: `${location.key}:${session.current_source}:${session.current_id}`,
          title: seedTitle,
          year: d?.year || session.year || '',
        });
      } else {
        setEnrichSeed(null);
      }

      const records = getAllPlayRecords();
      const saved = records[generateStorageKey(session.current_source, session.current_id)];
      setEpisodeIndex(saved?.index ?? 0);
      setStartTime(saved && saved.play_time > PROGRESS_RESUME_THRESHOLD_S ? saved.play_time : 0);
      setLoading(false);
    } catch {
      setError('会话数据损坏');
      setEnrichSeed(null);
      setLoading(false);
    }
  }, [location.key, persistProgress]);

  useEffect(() => {
    if (!enrichSeed) {
      setEnrichingSources(false);
      return;
    }

    const controller = new AbortController();
    const expectedYear = FOUR_DIGIT_YEAR_RE.test(enrichSeed.year) ? enrichSeed.year : '';
    setEnrichingSources(true);

    void searchStream(
      enrichSeed.title,
      {
        onStart: () => undefined,
        onResult: (items) => {
          if (controller.signal.aborted || !items.length) return;
          const matched = items.filter((item) => {
            if (!item.source || !item.id) return false;
            if (!isSameTitleMatch(item.title, enrichSeed.title)) return false;
            if (expectedYear && item.year && FOUR_DIGIT_YEAR_RE.test(item.year)) {
              return item.year === expectedYear;
            }
            return true;
          });
          if (!matched.length) return;

          setAvailableSources((prev) => {
            const seen = new Set(prev.map((s) => `${s.source}+${s.id}`));
            const added: SearchResult[] = [];
            for (const cand of matched) {
              const key = `${cand.source}+${cand.id}`;
              if (seen.has(key)) continue;
              seen.add(key);
              added.push(cand);
            }
            if (!added.length) return prev;

            const ranks = sourceRanksRef.current;
            const head = prev.slice(0, 1);
            const rest = [...prev.slice(1), ...added];
            if (ranks.size > 0 && rest.length > 1) {
              rest.sort((a, b) => {
                const ra = ranks.get(a.source) ?? { weight: 0, order: Number.MAX_SAFE_INTEGER };
                const rb = ranks.get(b.source) ?? { weight: 0, order: Number.MAX_SAFE_INTEGER };
                return rb.weight - ra.weight || ra.order - rb.order;
              });
            }
            return [...head, ...rest];
          });
        },
        onProgress: () => undefined,
        onComplete: () => {
          if (!controller.signal.aborted) setEnrichingSources(false);
        },
      },
      controller.signal,
    ).catch(() => {
      if (!controller.signal.aborted) setEnrichingSources(false);
    });

    return () => {
      controller.abort();
    };
  }, [enrichSeed]);

  useEffect(() => {
    snapshotRef.current = {
      source: currentSource,
      id: currentId,
      index: episodeIndex,
      time: 0,
      total: 0,
    };
  }, [currentSource, currentId, episodeIndex]);

  useEffect(() => {
    const onHide = () => persistProgress(true);
    window.addEventListener('beforeunload', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      window.removeEventListener('pagehide', onHide);
      persistProgress(true);
      switchAbortRef.current?.abort();
    };
  }, [persistProgress]);

  const handleTimeUpdate = useCallback(
    (currentTime: number) => {
      snapshotRef.current.time = currentTime;
      persistProgress();
    },
    [persistProgress],
  );

  const handlePause = useCallback(() => persistProgress(true), [persistProgress]);

  const handleCanPlay = useCallback((duration: number) => {
    if (duration && Number.isFinite(duration)) {
      snapshotRef.current.total = duration;
    }
    setPlayError(null);
    setSwitching(false);
  }, []);

  const handlePlayerError = useCallback((err: unknown) => {
    console.error('播放器错误', err);
    setSwitching(false);
    setPlayError('当前线路加载失败（可能存在跨域限制或资源失效），请切换其他播放源');
  }, []);

  const handleAspectChange = useCallback((info: { isPortrait: boolean }) => {
    setIsPortrait(info.isPortrait);
  }, []);

  const handleEnded = useCallback(() => {
    const total = snapshotRef.current.total || 0;
    if (total > 0) {
      snapshotRef.current.time = total;
      persistProgress(true);
    }
    const eps = metaRef.current.detail?.episodes;
    if (eps && snapshotRef.current.index < eps.length - 1) {
      setStartTime(0);
      setEpisodeIndex((p) => p + 1);
    }
  }, [persistProgress]);

  const handleEpisodeChange = useCallback(
    (ep: number) => {
      persistProgress(true);
      setPlayError(null);
      setSwitching(false);
      setStartTime(0);
      setEpisodeIndex(ep - 1);
    },
    [persistProgress],
  );

  const handleSourceChange = useCallback(
    async (newSource: string, newId: string, _newTitle: string) => {
      if (newSource === currentSource && newId === currentId) return;
      persistProgress(true);
      const carryOverTime = snapshotRef.current.time;

      switchAbortRef.current?.abort();
      const controller = new AbortController();
      switchAbortRef.current = controller;
      const seq = switchSeqRef.current + 1;
      switchSeqRef.current = seq;

      setPlayError(null);
      setSwitching(true);
      try {
        const nd = await fetchSourceDetail(newSource, newId, controller.signal);
        let resumeTime = carryOverTime;
        let resumeIndex = 0;
        const records = getAllPlayRecords();
        const saved = records[generateStorageKey(newSource, newId)];
        if (saved) {
          resumeIndex = saved.index ?? 0;
          if (saved.play_time > PROGRESS_RESUME_THRESHOLD_S) {
            resumeTime = saved.play_time;
          }
        }

        if (seq !== switchSeqRef.current) return;

        setDetail(nd);
        setTitle(nd.title || title);
        setCover(nd.poster);
        setCurrentSource(newSource);
        setCurrentId(newId);
        setStartTime(resumeTime);
        setEpisodeIndex(resumeIndex);
        if (!nd.episodes?.length) setSwitching(false);
        toast.success('已切换播放源');
      } catch (err) {
        if (seq !== switchSeqRef.current) return;
        setSwitching(false);
        if ((err as Error)?.name !== 'AbortError') toast.error('切换失败');
        throw err;
      }
    },
    [currentSource, currentId, title, persistProgress],
  );

  const handleSwitchNextSource = useCallback(() => {
    if (availableSources.length <= 1) return;
    const idx = availableSources.findIndex((s) => s.source === currentSource && s.id === currentId);
    const next = availableSources[(idx + 1) % availableSources.length];
    if (!next) return;
    void handleSourceChange(next.source, next.id, next.source_name);
  }, [availableSources, currentSource, currentId, handleSourceChange]);

  if (loading) {
    return (
      <div className="flex min-h-[calc(100svh-3.5rem)] items-center justify-center">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          加载中
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex min-h-[calc(100svh-3.5rem)] flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-base">{error}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" onClick={() => openSearch()}>
            <Search className="h-4 w-4" />
            打开搜索
          </Button>
          <Button variant="secondary" nativeButton={false} render={<Link to="/" />}>
            <ArrowLeft className="h-4 w-4" />
            返回首页
          </Button>
        </div>
      </div>
    );
  }

  const playerKey = `${currentSource}+${currentId}+${episodeIndex}+${reloadNonce}`;
  const hasPrev = episodeIndex > 0;
  const hasNext = episodeIndex < totalEpisodes - 1;
  const effectiveTheaterMode = theaterMode && !isPortrait;

  const mediaBar = (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="min-w-0">
        <h1 className="truncate text-lg font-semibold tracking-tight md:text-xl">{title}</h1>
        {currentEpisodeTitle && (
          <p className="mt-1 text-xs text-muted-foreground md:text-sm">
            正在播放 · {currentEpisodeTitle}
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {detail?.score && (
          <Badge className="h-auto bg-warning font-semibold text-warning-foreground hover:bg-warning">
            {detail.score}
          </Badge>
        )}
        {detail?.type_name && <Badge variant="default">{detail.type_name}</Badge>}
        {displayYear && displayYear !== 'unknown' && (
          <Badge variant="secondary">{displayYear}</Badge>
        )}
        {detail?.area && <Badge variant="secondary">{detail.area}</Badge>}
        {detail?.remark && <Badge variant="secondary">{detail.remark}</Badge>}
        {detail?.source_name && <Badge variant="outline">{detail.source_name}</Badge>}
        {isPortrait && <Badge variant="outline">竖屏</Badge>}
      </div>

      {cleanDesc && (
        <div className="mt-3 border-t border-border pt-3">
          <p
            className={cn(
              'whitespace-pre-line text-sm leading-6 text-muted-foreground',
              !descExpanded && 'line-clamp-2',
            )}
          >
            {cleanDesc}
          </p>
          {cleanDesc.length > 90 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setDescExpanded((v) => !v)}
              className="mt-1 h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              {descExpanded ? (
                <>
                  收起 <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  展开简介 <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );

  const playerBox = (
    <div
      className={cn(
        'relative mx-auto w-full overflow-hidden rounded-lg border border-border bg-foreground shadow-lg dark:bg-background',
        isPortrait
          ? 'aspect-[9/14] max-w-[calc(72svh*9/14)]'
          : effectiveTheaterMode
            ? 'aspect-video max-w-[calc((100svh-7rem)*16/9)]'
            : 'aspect-video',
      )}
    >
      <div className="absolute inset-0 bg-foreground dark:bg-background">
        {videoUrl && (
          <Suspense fallback={<PlayerLoading />}>
            <VideoPlayer
              key={playerKey}
              src={videoUrl}
              poster={cover}
              startTime={startTime}
              title={title}
              showEpisodeControls={totalEpisodes > 1}
              hasPrevEpisode={hasPrev}
              hasNextEpisode={hasNext}
              onPrevEpisode={() => handleEpisodeChange(episodeIndex)}
              onNextEpisode={() => handleEpisodeChange(episodeIndex + 2)}
              showTheaterToggle={!isPortrait}
              theaterMode={effectiveTheaterMode}
              onToggleTheater={toggleTheaterMode}
              onTimeUpdate={handleTimeUpdate}
              onEnded={handleEnded}
              onCanPlay={handleCanPlay}
              onPause={handlePause}
              onAspectChange={handleAspectChange}
              onError={handlePlayerError}
            />
          </Suspense>
        )}
      </div>
      {playError && !switching && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-foreground/85 px-6 text-center backdrop-blur-sm dark:bg-background/85">
          <AlertCircle className="h-7 w-7 text-warning" />
          <p className="max-w-md text-sm text-background dark:text-foreground">{playError}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {availableSources.length > 1 && (
              <Button type="button" size="sm" onClick={handleSwitchNextSource}>
                切换下一源
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setPlayError(null);
                setReloadNonce((n) => n + 1);
              }}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重试当前
            </Button>
            {title.trim() && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openSearch(title.trim())}
                className="gap-1.5 border-background/25 bg-background/10 text-background hover:bg-background/20 hover:text-background dark:border-border dark:bg-card dark:text-foreground dark:hover:bg-accent"
              >
                <Search className="h-3.5 w-3.5" />
                全站搜索更多源
              </Button>
            )}
          </div>
        </div>
      )}
      {switching && (
        <div className="absolute inset-0 flex items-center justify-center bg-foreground/80 backdrop-blur-sm dark:bg-background/80">
          <div className="flex items-center gap-2 text-sm text-background dark:text-foreground">
            <Spinner className="text-background dark:text-foreground" />
            切换中
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="app-container pt-[calc(5rem+env(safe-area-inset-top))] pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8">
      <div
        className={cn('grid gap-4', !effectiveTheaterMode && 'lg:grid-cols-[minmax(0,1fr)_312px]')}
      >
        <div className="min-w-0 space-y-4">
          {playerBox}
          {mediaBar}
        </div>

        <aside className="relative min-h-0">
          <div
            className={cn(effectiveTheaterMode ? 'h-96' : 'h-96 lg:absolute lg:inset-0 lg:h-auto')}
          >
            <PlaybackPanel
              title={title}
              totalEpisodes={totalEpisodes}
              episodesTitles={detail?.episodes_titles || []}
              episodeValue={episodeIndex + 1}
              onEpisodeChange={handleEpisodeChange}
              currentSource={currentSource}
              currentId={currentId}
              availableSources={availableSources}
              onSourceChange={handleSourceChange}
              enrichingSources={enrichingSources}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}
