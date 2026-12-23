import { cn } from '@/lib/utils';

export function PosterGrid({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-3 gap-x-3 gap-y-8 sm:grid-cols-4 sm:gap-x-4 md:grid-cols-5 lg:grid-cols-6 lg:gap-x-5 sm:gap-y-10',
        className,
      )}
    >
      {children}
    </div>
  );
}
