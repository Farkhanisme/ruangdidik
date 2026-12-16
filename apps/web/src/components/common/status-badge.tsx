import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils.js';

export type StatusTone = 'success' | 'warning' | 'danger' | 'neutral' | 'outline';

const TONE: Record<StatusTone, string> = {
  success: 'bg-success/10 text-success',
  warning: 'bg-warn/15 text-warn',
  danger: 'bg-destructive/10 text-destructive',
  neutral: 'bg-secondary text-secondary-foreground',
  outline: 'border border-border text-muted-foreground',
};

export function StatusBadge({
  tone = 'neutral',
  icon: Icon,
  children,
}: {
  tone?: StatusTone;
  icon?: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold',
        TONE[tone],
      )}
    >
      {Icon ? (
        <Icon className="size-3.5" aria-hidden="true" />
      ) : (
        tone !== 'outline' && <span className="size-1.5 rounded-full bg-current opacity-70" />
      )}
      {children}
    </span>
  );
}
