import { authFetch } from './auth';
import type {
  AdminSettings,
  AdminSourcesPayload,
  CatalogKind,
  CMSCatalogPage,
  CMSCatalogSource,
  DoubanCategories,
  DoubanCategoryResult,
  DoubanKind,
  PersonageInfo,
  PlaylistConfig,
  PlaylistItemsResult,
  PlaylistMediaType,
  PlaylistSearchHit,
  PlaylistSort,
  PlaySessionPayload,
  PlaySessionResponse,
  ProbeInfo,
  RecommendationHomeResult,
  SearchResult,
  ShortDramaChannel,
  ShortDramaListResult,
  SiteConfig,
  SourceOption,
  SourceSubscription,
  UserRole,
  VideoSource,
} from './types';

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  return authFetch(input, init);
}

export async function apiJson<T>(input: RequestInfo | URL, init: RequestInit = {}): Promise<T> {
  const resp = await apiFetch(input, init);
  const data = (await resp.json().catch(() => null)) as {
    message?: string;
    error?: string;
  } | null;
  if (!resp.ok) throw new Error(data?.message || data?.error || `HTTP ${resp.status}`);
  if (data === null) throw new Error('服务器返回了空响应');
  return data as T;
}

// ===== auth & site =====

export type VerifyResult =
  | { status: 'valid'; role: UserRole }
  | { status: 'invalid' }
  | { status: 'error' };

export async function login(password: string): Promise<{ token: string; role: UserRole } | null> {
  const resp = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await resp.json().catch(() => null)) as {
    token?: string;
    role?: UserRole;
    message?: string;
  } | null;
  if (resp.status === 401) return null;
  if (!resp.ok) throw new Error(data?.message || `登录接口异常：HTTP ${resp.status}`);
  if (!data?.token) return null;
  return { token: data.token, role: data.role === 'admin' ? 'admin' : 'viewer' };
}

export async function verify(): Promise<VerifyResult> {
  try {
    const resp = await apiFetch('/api/auth/verify');
    if (resp.ok) {
      const data = (await resp.json().catch(() => null)) as { role?: UserRole } | null;
      return { status: 'valid', role: data?.role === 'admin' ? 'admin' : 'viewer' };
    }
    return resp.status === 401 || resp.status === 403 ? { status: 'invalid' } : { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export async function fetchSiteConfig(): Promise<SiteConfig> {
  try {
    const data = await apiJson<Partial<SiteConfig>>('/api/site-config');
    return {
      siteName: data?.siteName || 'vodhub',
      announcement: data?.announcement || '',
      announcementTitle: data?.announcementTitle || '',
    };
  } catch {
    return { siteName: 'vodhub', announcement: '', announcementTitle: '' };
  }
}

// ===== sources (public list + admin management) =====

export async function fetchSources(signal?: AbortSignal): Promise<SourceOption[]> {
  const data = await apiJson<{ items?: SourceOption[] }>('/api/sources', { signal });
  return data.items || [];
}

export async function fetchAdminSources(signal?: AbortSignal): Promise<AdminSourcesPayload> {
  return apiJson<AdminSourcesPayload>('/api/admin/sources', { signal });
}

export async function saveAdminSources(sources: VideoSource[]): Promise<AdminSourcesPayload> {
  return apiJson<AdminSourcesPayload>('/api/admin/sources', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sources }),
  });
}

export async function syncAdminSources(payload: {
  url: string;
  name?: string;
  mode: 'merge' | 'append' | 'replace';
  proxy?: boolean;
  save?: boolean;
}): Promise<AdminSourcesPayload & { added: number; updated: number; fetched: number }> {
  return apiJson('/api/admin/sources/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function deleteAdminSubscription(
  id: string,
): Promise<{ subscriptions: SourceSubscription[] }> {
  return apiJson(`/api/admin/sources/subscriptions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function importAdminSources(
  raw: string,
  mode: 'merge' | 'append' | 'replace' = 'merge',
): Promise<{ sources: VideoSource[]; added: number; updated: number }> {
  return apiJson('/api/admin/sources/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw, mode }),
  });
}

export async function probeAdminSource(source: VideoSource): Promise<ProbeInfo> {
  const data = await apiJson<{ probe: ProbeInfo }>('/api/admin/sources/probe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  return data.probe;
}

// ===== admin settings & playlists =====

export async function fetchAdminSettings(signal?: AbortSignal): Promise<AdminSettings> {
  return apiJson<AdminSettings>('/api/admin/settings', { signal });
}

export async function saveAdminSettings(
  payload: Omit<AdminSettings, 'hasUpstreamProxy'>,
): Promise<AdminSettings> {
  return apiJson<AdminSettings>('/api/admin/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminPlaylists(signal?: AbortSignal): Promise<PlaylistConfig[]> {
  const data = await apiJson<{ items?: PlaylistConfig[] }>('/api/admin/playlists', { signal });
  return data.items || [];
}

export async function saveAdminPlaylists(items: PlaylistConfig[]): Promise<PlaylistConfig[]> {
  const data = await apiJson<{ items?: PlaylistConfig[] }>('/api/admin/playlists', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  return data.items || [];
}

export async function resetAdminPlaylists(): Promise<PlaylistConfig[]> {
  const data = await apiJson<{ items?: PlaylistConfig[] }>('/api/admin/playlists/reset', {
    method: 'POST',
  });
  return data.items || [];
}

export async function searchAdminDoubanPlaylists(
  query: string,
  signal?: AbortSignal,
): Promise<PlaylistSearchHit[]> {
  const data = await apiJson<{ items?: PlaylistSearchHit[] }>(
    `/api/admin/playlists/search?q=${encodeURIComponent(query)}`,
    { signal },
  );
  return data.items || [];
}

export async function resolveAdminDoubanPersonage(
  id: string,
  signal?: AbortSignal,
): Promise<PersonageInfo> {
  return apiJson<PersonageInfo>(
    `/api/admin/playlists/resolve-personage?id=${encodeURIComponent(id)}`,
    { signal },
  );
}

// ===== search & playback =====

export interface SearchStreamCallbacks {
  onStart(totalSources: number): void;
  onResult(items: SearchResult[], sourceKey: string, sourceName: string): void;
  onProgress(completed: number, total: number): void;
  onComplete(totalResults: number, completedSources: number): void;
}

async function searchWithJsonFallback(
  query: string,
  cb: SearchStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const data = await apiJson<{
    items?: SearchResult[];
    totalSources?: number;
    completedSources?: number;
  }>(`/api/search?q=${encodeURIComponent(query)}`, { signal });
  const total = data.totalSources || 0;
  const completed = data.completedSources || total;
  cb.onStart(total);
  cb.onResult(data.items || [], '', '');
  cb.onProgress(completed, total);
  cb.onComplete((data.items || []).length, completed);
}

type StreamEvent = {
  type: 'start' | 'result' | 'progress' | 'complete' | 'error';
  totalSources?: number;
  items?: SearchResult[];
  sourceKey?: string;
  sourceName?: string;
  completed?: number;
  total?: number;
  totalResults?: number;
  completedSources?: number;
  message?: string;
};

export async function searchStream(
  query: string,
  cb: SearchStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const trimmed = query.trim();
  if (!trimmed) return;

  let resp: Response;
  try {
    resp = await apiFetch(`/api/search-stream?q=${encodeURIComponent(trimmed)}`, { signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return;
    throw err;
  }
  if (!resp.ok || !resp.body) {
    await searchWithJsonFallback(trimmed, cb, signal);
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  let resultCount = 0;
  let lastCompletedSources = 0;
  let streamError: Error | null = null;

  const handleLine = (line: string) => {
    if (!line.trim()) return;
    let event: StreamEvent;
    try {
      event = JSON.parse(line) as StreamEvent;
    } catch {
      return;
    }
    if (event.type === 'start') cb.onStart(event.totalSources || 0);
    else if (event.type === 'result') {
      resultCount += event.items?.length || 0;
      cb.onResult(event.items || [], event.sourceKey || '', event.sourceName || '');
    } else if (event.type === 'progress') {
      lastCompletedSources = event.completed || 0;
      cb.onProgress(event.completed || 0, event.total || 0);
    } else if (event.type === 'complete') {
      completed = true;
      if (event.completedSources != null) lastCompletedSources = event.completedSources;
      cb.onComplete(event.totalResults ?? resultCount, lastCompletedSources);
    } else if (event.type === 'error') {
      streamError = new Error(event.message || '搜索失败');
    }
  };

  try {
    while (!streamError) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        return;
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        handleLine(line);
        if (streamError) break;
      }
    }

    if (streamError) {
      await reader.cancel().catch(() => undefined);
      throw streamError;
    }

    buffer += decoder.decode();
    if (buffer) handleLine(buffer);
    if (!completed) cb.onComplete(resultCount, lastCompletedSources);
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return;
    throw err;
  }
}

export async function fetchSourceDetail(
  source: string,
  id: string,
  signal?: AbortSignal,
): Promise<SearchResult> {
  return apiJson<SearchResult>(
    `/api/detail?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}`,
    { signal },
  );
}

export async function createPlaySession(
  payload: PlaySessionPayload,
  signal?: AbortSignal,
): Promise<PlaySessionResponse> {
  return apiJson<PlaySessionResponse>('/api/play-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

// ===== douban & playlists =====

export interface DoubanCategoryParams {
  kind: DoubanKind;
  type: string;
  start?: number;
  limit?: number;
}

export function getDoubanCategoryCacheKey(params: DoubanCategoryParams): string {
  return [params.kind, params.type, String(params.start ?? 0), String(params.limit ?? 18)].join(
    '|',
  );
}

export async function fetchDoubanCategory(
  params: DoubanCategoryParams,
  signal?: AbortSignal,
): Promise<DoubanCategoryResult> {
  const search = new URLSearchParams({
    kind: params.kind,
    type: params.type,
    start: String(params.start ?? 0),
    limit: String(params.limit ?? 18),
  });
  return apiJson<DoubanCategoryResult>(`/api/douban/category?${search.toString()}`, { signal });
}

export async function fetchDoubanCategories(signal?: AbortSignal): Promise<DoubanCategories> {
  return apiJson<DoubanCategories>('/api/douban/categories', { signal });
}

export async function fetchRecommendations(
  signal?: AbortSignal,
): Promise<RecommendationHomeResult> {
  return apiJson<RecommendationHomeResult>('/api/recommendations', { signal });
}

export async function fetchPlaylists(signal?: AbortSignal): Promise<PlaylistConfig[]> {
  const data = await apiJson<{ items?: PlaylistConfig[] }>('/api/playlists', { signal });
  return data.items || [];
}

export async function fetchPlaylistItems(
  params: {
    id: string;
    sort?: PlaylistSort;
    role?: string;
    mediaType?: PlaylistMediaType;
    start?: number;
    limit?: number;
  },
  signal?: AbortSignal,
): Promise<PlaylistItemsResult> {
  const search = new URLSearchParams({
    start: String(params.start ?? 0),
    limit: String(params.limit ?? 18),
  });
  if (params.sort) search.set('sort', params.sort);
  if (params.role !== undefined) search.set('role', params.role);
  if (params.mediaType) search.set('mediaType', params.mediaType);
  return apiJson<PlaylistItemsResult>(
    `/api/playlists/${encodeURIComponent(params.id)}/items?${search.toString()}`,
    { signal },
  );
}

// ===== short drama (Hongguo discovery + CMS catalog) =====

export async function fetchShortDramaChannels(signal?: AbortSignal): Promise<ShortDramaChannel[]> {
  const data = await apiJson<{ channels?: ShortDramaChannel[] }>('/api/short-drama/channels', {
    signal,
  });
  return data.channels || [];
}

export async function fetchShortDramaList(
  params: { channel: string; genre?: string; page?: number },
  signal?: AbortSignal,
): Promise<ShortDramaListResult> {
  const search = new URLSearchParams({
    channel: params.channel,
    page: String(params.page ?? 1),
  });
  if (params.genre) search.set('genre', params.genre);
  return apiJson<ShortDramaListResult>(`/api/short-drama/list?${search.toString()}`, { signal });
}

export async function fetchCMSShortDramaSources(signal?: AbortSignal): Promise<CMSCatalogSource[]> {
  const data = await apiJson<{ sources?: CMSCatalogSource[] }>('/api/cms/short-drama/sources', {
    signal,
  });
  return data.sources || [];
}

export async function fetchCMSShortDramaItems(
  params: { source: string; category?: string; page?: number },
  signal?: AbortSignal,
): Promise<CMSCatalogPage> {
  const search = new URLSearchParams({
    source: params.source,
    page: String(params.page ?? 1),
  });
  if (params.category) search.set('category', params.category);
  return apiJson<CMSCatalogPage>(`/api/cms/short-drama/items?${search.toString()}`, { signal });
}

// ===== unified CMS catalog =====

export async function fetchCMSCatalogSources(
  kind: CatalogKind,
  options?: { refresh?: boolean; signal?: AbortSignal },
): Promise<CMSCatalogSource[]> {
  const search = new URLSearchParams({ kind });
  if (options?.refresh) search.set('refresh', '1');
  const data = await apiJson<{ sources?: CMSCatalogSource[] }>(
    `/api/cms/catalog/sources?${search.toString()}`,
    { signal: options?.signal },
  );
  return data.sources || [];
}

export async function fetchCMSCatalogItems(
  params: { source: string; category?: string; page?: number },
  signal?: AbortSignal,
): Promise<CMSCatalogPage> {
  const search = new URLSearchParams({
    source: params.source,
    page: String(params.page ?? 1),
  });
  if (params.category) search.set('category', params.category);
  return apiJson<CMSCatalogPage>(`/api/cms/catalog/items?${search.toString()}`, { signal });
}
