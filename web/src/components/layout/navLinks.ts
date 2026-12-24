import type { LucideIcon } from 'lucide-react';
import {
  Clapperboard,
  Film,
  Home as HomeIcon,
  Library,
  ListVideo,
  Sparkles,
  Tv,
} from 'lucide-react';

export interface NavLink {
  label: string;
  href: string;
  icon: LucideIcon;
  match: (pathname: string) => boolean;
}

export const NAV_LINKS: NavLink[] = [
  { label: '首页', href: '/', icon: HomeIcon, match: (p) => p === '/' },
  { label: '电影', href: '/browse/movie', icon: Film, match: (p) => p === '/browse/movie' },
  { label: '剧集', href: '/browse/tv', icon: Tv, match: (p) => p === '/browse/tv' },
  { label: '综艺', href: '/browse/show', icon: Sparkles, match: (p) => p === '/browse/show' },
  { label: '短剧', href: '/browse/short', icon: Clapperboard, match: (p) => p === '/browse/short' },
  {
    label: '片单',
    href: '/playlists',
    icon: ListVideo,
    match: (p) => p === '/playlists' || p.startsWith('/playlists/'),
  },
  { label: '片库', href: '/library', icon: Library, match: (p) => p === '/library' },
];
