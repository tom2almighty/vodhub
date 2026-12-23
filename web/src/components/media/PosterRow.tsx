import { isValidElement } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const ROW_GRID_CLASS =
  'grid grid-cols-3 gap-3 sm:grid-cols-4 sm:gap-4 md:grid-cols-5 lg:grid-cols-6 lg:gap-5 xl:grid-cols-7 2xl:grid-cols-8';

const MAX_ROW_ITEMS = 8;

function slotVisibility(index: number): string {
  if (index === 3) return 'hidden sm:block';
  if (index === 4) return 'hidden md:block';
  if (index === 5) return 'hidden lg:block';
  if (index === 6) return 'hidden xl:block';
  if (index === 7) return 'hidden 2xl:block';
  return '';
}

interface PosterRowProps {
  children: React.ReactNode[];
}

export function PosterRow({ children }: PosterRowProps) {
  const visible = children.slice(0, MAX_ROW_ITEMS);
  return (
    <div className={ROW_GRID_CLASS}>
      {visible.map((child, i) => (
        <div
          key={isValidElement(child) ? (child.key ?? `slot-${i}`) : `slot-${i}`}
          className={cn('min-w-0', slotVisibility(i))}
        >
          {child}
        </div>
      ))}
    </div>
  );
}

export function PosterRowSkeleton() {
  return (
    <div className={ROW_GRID_CLASS}>
      {Array.from({ length: MAX_ROW_ITEMS }).map((_, i) => (
        <div key={i} className={cn('min-w-0', slotVisibility(i))}>
          <Skeleton className="aspect-2/3 w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}
