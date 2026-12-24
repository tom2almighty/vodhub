export type UserRole = 'admin' | 'viewer';

export type ProbeStatus = 'ok' | 'fake-search' | 'empty' | 'error';

export interface ProbeInfo {
  status: ProbeStatus;
  latencyMs: number | null;
  message: string;
  checkedAt: string;
}

export interface VideoSource {
  id: string;
  name: string;
  api: string;
  detail?: string;
  enabled: boolean;
  weight?: number;
  proxy?: boolean;
  timeoutMs?: number;
  retries?: number;
  probe?: ProbeInfo;
}

export interface SourceOption {
  id: string;
  name: string;
  enabled: boolean;
  weight?: number;
}

export interface SourceSubscription {
  id: string;
  name: string;
  url: string;
  proxy?: boolean;
  lastSyncedAt?: string;
  lastCount?: number;
}

export interface SourceBundle {
  version: 1;
  exportedAt: string;
  sources: Array<Omit<VideoSource, 'probe'>>;
}

export interface AdminSourcesPayload {
  sources: VideoSource[];
  subscriptions: SourceSubscription[];
  hasUpstreamProxy: boolean;
}

export interface SearchResult {
  id: string;
  title: string;
  poster: string;
  source: string;
  source_name: string;
  year: string;
  episodes: string[];
  episodes_titles: string[];
  class: string;
  desc: string;
  type_name: string;
  douban_id: number;
  score: string;
  actors: string;
  directors: string;
  area: string;
  lang: string;
  remark: string;
}

export interface RecommendationItem {
  id: string;
  title: string;
  poster: string;
  year: string;
  rating: string;
  rank?: number;
  mediaType?: 'movie' | 'tv';
  externalUrl?: string;
}

export interface RecommendationHomeResult {
  movies: RecommendationItem[];
  tvShows: RecommendationItem[];
  varietyShows: RecommendationItem[];
}

export type DoubanKind = 'movie' | 'tv' | 'show';
export type DiscoverKind = DoubanKind | 'short';
export type CatalogKind = DiscoverKind | 'all';

export interface DoubanCategoryResult {
  items: RecommendationItem[];
  total: number;
}

export interface DoubanCategories {
  movie: string[];
  tv: string[];
  show: string[];
}

export interface ShortDramaChannel {
  key: string;
  label: string;
  kind: 'rank' | 'category';
  hasGenre?: boolean;
}

export interface ShortDramaGenre {
  slug: string;
  label: string;
}

export interface ShortDramaItem {
  id: string;
  title: string;
  poster: string;
  rank?: number;
  heat?: string;
  episodeCount?: number;
  episodeText?: string;
  tags: string[];
  externalUrl?: string;
}

export interface ShortDramaListResult {
  items: ShortDramaItem[];
  genres: ShortDramaGenre[];
  page: number;
  totalPages: number;
  total: number;
  channel: string;
  genre?: string;
}

export interface CMSCatalogCategory {
  id: string;
  pid?: string;
  name: string;
}

export interface CMSCatalogGroup {
  id: string;
  name: string;
  categories: CMSCatalogCategory[];
}

export interface CMSCatalogSource {
  id: string;
  name: string;
  isDedicated: boolean;
  groups: CMSCatalogGroup[];
  categories: CMSCatalogCategory[];
}

export interface CMSCatalogPage {
  items: SearchResult[];
  page: number;
  pageCount: number;
  total: number;
  sourceId: string;
  sourceName: string;
  categoryId?: string;
}

export interface PlayRecord {
  title: string;
  source_name: string;
  year?: string;
  cover: string;
  total_episodes: number;
  index: number;
  play_time: number;
  total_time: number;
  save_time: number;
  search_title?: string;
}

export type PlaySessionMode = 'direct' | 'group' | 'search';

export interface PlaySessionPayload {
  mode: PlaySessionMode;
  source?: string;
  id?: string;
  title?: string;
  year?: string;
  poster?: string;
  source_name?: string;
  type?: 'movie' | 'tv';
  query?: string;
  preferredSource?: string;
  preferredId?: string;
  candidates?: SearchResult[];
  keyword?: string;
  expectedTitle?: string;
  expectedYear?: string;
}

export interface PlaySessionResponse {
  detail: SearchResult;
  available_sources: SearchResult[];
  search_title: string;
  current_source: string;
  current_id: string;
  title: string;
  year: string;
  type: 'movie' | 'tv';
}

export interface SiteConfig {
  siteName: string;
  announcement: string;
  announcementTitle: string;
}

export type PlaylistSourceType = 'collection' | 'celebrity';
export type PlaylistSort = 'vote' | 'time' | 'rating';
export type PlaylistMediaType = '' | 'movie' | 'tv';

export interface PlaylistConfig {
  id: string;
  name: string;
  sourceType: PlaylistSourceType;
  targetId: string;
  cover?: string;
  resolvedCover?: string;
  total?: number;
  roleFilter?: string;
  description?: string;
}

export interface PlaylistItemsResult {
  playlist?: PlaylistConfig;
  items: RecommendationItem[];
  total: number;
  hasMore: boolean;
  nextStart: number;
  availableRoles?: string[];
  availableMediaTypes?: Array<'movie' | 'tv'>;
  activeRole?: string;
  activeMediaType?: PlaylistMediaType;
}

export interface PersonageInfo {
  personageId: string;
  celebrityId: string;
  name: string;
  cover?: string;
}

export interface PlaylistSearchHit {
  id: string;
  title: string;
  subtitle?: string;
  cover?: string;
  sourceType: PlaylistSourceType;
  targetId: string;
}

export interface AdminSettings {
  siteName: string;
  announcementTitle: string;
  announcement: string;
  accessPassword: string;
  searchConcurrency: number;
  searchTimeoutSeconds: number;
  upstreamProxy: string;
  imageProxyAllowedHosts: string[];
  hasUpstreamProxy?: boolean;
}
