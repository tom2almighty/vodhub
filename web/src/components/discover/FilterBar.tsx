import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function FilterRow({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3', className)}>
      <span className="shrink-0 text-xs font-medium text-muted-foreground sm:w-10 sm:pt-1.5">
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export function FilterButton({
  active,
  onClick,
  children,
  className,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Button
      type="button"
      size="default"
      variant={active ? 'default' : 'secondary'}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'h-8 rounded-md px-3.5 text-sm font-medium transition-colors',
        !active && 'bg-muted/70 text-foreground/80 hover:bg-muted hover:text-foreground',
        className,
      )}
    >
      {children}
    </Button>
  );
}
