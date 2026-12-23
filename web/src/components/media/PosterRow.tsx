import { isValidElement } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

const ROW_GRID_CLASS = 'grid grid-cols-3 gap-x-3 gap-y-6 sm:gap-x-4 lg:grid-cols-6 lg:gap-x-5';

const MAX_ROW_ITEMS = 6;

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
          className="min-w-0"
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
        <Skeleton key={i} className="aspect-2/3 w-full rounded-lg" />
      ))}
    </div>
  );
}
