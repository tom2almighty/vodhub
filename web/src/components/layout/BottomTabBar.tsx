import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { NAV_LINKS } from './navLinks';

export function BottomTabBar() {
  const { pathname } = useLocation();

  return (
    <nav
      aria-label="主导航"
      className={cn(
        'fixed z-40 md:hidden',
        'left-[max(0.75rem,env(safe-area-inset-left))]',
        'right-[max(0.75rem,env(safe-area-inset-right))]',
        'bottom-[max(0.75rem,env(safe-area-inset-bottom))]',
        'rounded-full border border-border bg-background/85 backdrop-blur-xl',
        'shadow-lg',
      )}
    >
      <ul className="flex items-stretch gap-0 p-1">
        {NAV_LINKS.map((l) => {
          const Icon = l.icon;
          const active = l.match(pathname);
          return (
            <li key={l.href} className="min-w-0 flex-1">
              <Link
                to={l.href}
                aria-current={active ? 'page' : undefined}
                data-active={active}
                className={cn(
                  'flex flex-col items-center justify-center gap-0.5 rounded-full px-0.5 py-1.5',
                  'text-[11px] font-medium leading-none transition-colors',
                  'text-muted-foreground hover:text-foreground',
                  'data-[active=true]:bg-accent data-[active=true]:text-accent-foreground',
                )}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                <span>{l.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
