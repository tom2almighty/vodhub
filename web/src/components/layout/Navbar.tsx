import { Clock, LogOut, Search, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { SourcePickerSheet } from '@/components/SourcePickerSheet';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/useAuth';
import { useHistoryDialog } from '@/hooks/useHistoryDialog';
import { useSearchDialog } from '@/hooks/useSearchDialog';
import { cn } from '@/lib/utils';
import { BrandMark } from './BrandMark';
import { NAV_LINKS } from './navLinks';
import { ThemeToggle } from './ThemeToggle';

function NavLinks({ pathname }: { pathname: string }) {
  const currentTab = NAV_LINKS.find((l) => l.match(pathname))?.href ?? '';

  return (
    <div className="hidden md:inline-flex">
      <Tabs value={currentTab}>
        <TabsList className="p-1 group-data-horizontal/tabs:h-10">
          {NAV_LINKS.map((l) => {
            const Icon = l.icon;
            return (
              <TabsTrigger
                key={l.href}
                value={l.href}
                nativeButton={false}
                render={
                  <Link
                    to={l.href}
                    aria-label={l.label}
                    className="gap-1.5 px-2.5 text-sm lg:px-3 xl:px-3.5 xl:text-base"
                  />
                }
              >
                <Icon className="hidden h-4 w-4 lg:inline-block" strokeWidth={2} />
                <span>{l.label}</span>
              </TabsTrigger>
            );
          })}
        </TabsList>
      </Tabs>
    </div>
  );
}

export function Navbar() {
  const location = useLocation();
  const { logout, isAdmin } = useAuth();
  const { openSearch } = useSearchDialog();
  const { open: historyOpen, openHistory } = useHistoryDialog();
  const [scrolled, setScrolled] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const onSourcesPage = location.pathname === '/sources';
  const searchShortcut =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
      ? '⌘K'
      : 'Ctrl K';

  return (
    <nav
      data-scrolled={scrolled}
      className={cn(
        'fixed inset-x-0 top-0 z-40 transition-colors duration-300',
        'pt-[env(safe-area-inset-top)]',
        'pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]',
        'data-[scrolled=true]:border-b data-[scrolled=true]:border-border',
        'data-[scrolled=true]:bg-background/85 data-[scrolled=true]:backdrop-blur-xl',
        'data-[scrolled=false]:bg-background/40 data-[scrolled=false]:backdrop-blur-sm',
      )}
    >
      <div className="app-container flex h-16 items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-4 lg:gap-5">
          <BrandMark />
          <NavLinks pathname={location.pathname} />
        </div>
        <div className="flex items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            onClick={() => openSearch()}
            aria-label="搜索片名"
            className="mr-1 hidden h-9 w-36 cursor-pointer items-center gap-2 rounded-md border border-input bg-muted/40 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:flex lg:w-44 xl:w-48"
          >
            <Search className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span className="flex-1 truncate text-left">搜索片名...</span>
            <kbd className="hidden h-5 shrink-0 items-center justify-center rounded border border-border bg-background px-1.5 font-sans text-xs text-muted-foreground lg:inline-flex">
              {searchShortcut}
            </kbd>
          </button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 w-9 p-0 text-muted-foreground hover:text-foreground md:hidden"
            aria-label="搜索"
            title="搜索"
            onClick={() => openSearch()}
          >
            <Search className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant={historyOpen ? 'secondary' : 'ghost'}
            size="sm"
            onClick={openHistory}
            className="h-9 gap-1.5 px-2 text-muted-foreground hover:text-foreground sm:px-2.5"
            aria-label="观看历史"
            title="观看历史"
          >
            <Clock className="h-4 w-4" />
            <span className="hidden text-sm xl:inline">历史</span>
          </Button>
          {isAdmin ? (
            <Button
              variant={onSourcesPage ? 'secondary' : 'ghost'}
              size="sm"
              nativeButton={false}
              render={<Link to="/sources" />}
              className="h-9 gap-1.5 px-2 text-muted-foreground hover:text-foreground sm:px-2.5"
              aria-label="视频源管理"
              title="视频源管理"
            >
              <Settings2 className="h-4 w-4" />
              <span className="hidden text-sm xl:inline">视频源</span>
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 gap-1.5 px-2 text-muted-foreground hover:text-foreground sm:px-2.5"
              aria-label="视频源开关"
              title="视频源开关"
              onClick={() => setPickerOpen(true)}
            >
              <Settings2 className="h-4 w-4" />
              <span className="hidden text-sm xl:inline">视频源</span>
            </Button>
          )}
          <ThemeToggle />
          <Button
            variant="ghost"
            size="sm"
            className="h-9 gap-1.5 px-2 text-muted-foreground hover:text-foreground sm:px-2.5"
            aria-label="退出登录"
            title="退出登录"
            onClick={logout}
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden text-sm xl:inline">退出</span>
          </Button>
        </div>
      </div>
      {!isAdmin && <SourcePickerSheet open={pickerOpen} onOpenChange={setPickerOpen} />}
    </nav>
  );
}
