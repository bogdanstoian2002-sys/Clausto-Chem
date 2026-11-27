import * as React from 'react';
import { Tooltip as T } from 'radix-ui';
import { cn, keys } from '../../lib/utils';

// shadcn/ui Tooltip
export const TooltipProvider = ({ delayDuration = 250, ...p }: React.ComponentProps<typeof T.Provider>) => <T.Provider delayDuration={delayDuration} {...p} />;

export function Tip({ label, shortcut, side = 'right', children }: { label: React.ReactNode; shortcut?: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: React.ReactNode }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className={cn(
            'z-50 max-w-72 rounded-md bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg ring-1 ring-border',
            'animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
          )}
        >
          <span className="flex items-center gap-2">
            {label}
            {shortcut && <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground">{keys(shortcut)}</kbd>}
          </span>
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
