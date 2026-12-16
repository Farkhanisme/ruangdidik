import { useRef } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.js';

export interface RowAction {
  label: string;
  onSelect: (trigger: HTMLButtonElement | null) => void;
  destructive?: boolean;
}

export function RowActions({ label, items }: { label: string; items: RowAction[] }) {
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="flex justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={triggerRef} type="button" size="icon" variant="ghost" aria-label={label}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {items.map((item) => (
            <DropdownMenuItem
              key={item.label}
              onSelect={() => item.onSelect(triggerRef.current)}
              variant={item.destructive ? 'destructive' : 'default'}
            >
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
