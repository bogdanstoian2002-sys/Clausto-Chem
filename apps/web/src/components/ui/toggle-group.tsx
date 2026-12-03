import * as React from 'react';
import { ToggleGroup as TG } from 'radix-ui';
import { cn } from '../../lib/utils';

// shadcn/ui ToggleGroup (single choice, segmented look)
export const ToggleGroup = ({ className, ...p }: React.ComponentProps<typeof TG.Root>) => <TG.Root className={cn('inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5', className)} {...p} />;
export const ToggleGroupItem = ({ className, ...p }: React.ComponentProps<typeof TG.Item>) => (
  <TG.Item
    className={cn(
      'inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs max-sm:px-2 font-medium text-muted-foreground transition-colors hover:text-foreground',
      'data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm [&_svg]:size-3.5',
      className,
    )}
    {...p}
  />
);
