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
  children,
}: {
  tone?: StatusTone;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold',
        TONE[tone],
      )}
    >
      {tone !== 'outline' && <span className="size-1.5 rounded-full bg-current opacity-70" />}
      {children}
    </span>
  );
}
