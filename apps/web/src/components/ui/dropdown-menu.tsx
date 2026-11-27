import * as React from 'react';
import { DropdownMenu as M } from 'radix-ui';
import { ChevronRightIcon } from 'lucide-react';
import { cn, keys } from '../../lib/utils';

// shadcn/ui DropdownMenu
export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;
export const DropdownMenuSub = M.Sub;
const content = 'z-50 min-w-52 overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95';
export function DropdownMenuContent({ className, sideOffset = 6, align = 'start', ...p }: React.ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content sideOffset={sideOffset} align={align} className={cn(content, className)} {...p} />
    </M.Portal>
  );
}
const item = 'relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-45 [&_svg]:size-4 [&_svg]:text-muted-foreground';
export const DropdownMenuItem = ({ className, ...p }: React.ComponentProps<typeof M.Item>) => <M.Item className={cn(item, className)} {...p} />;
export const DropdownMenuShortcut = ({ className, children, ...p }: React.ComponentProps<'span'>) => (
  <span className={cn('ml-auto pl-3 font-mono text-[11px] whitespace-nowrap text-muted-foreground', className)} {...p}>
    {typeof children === 'string' ? keys(children) : children}
  </span>
);
export const DropdownMenuSeparator = ({ className, ...p }: React.ComponentProps<typeof M.Separator>) => <M.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} {...p} />;
export const DropdownMenuLabel = ({ className, ...p }: React.ComponentProps<typeof M.Label>) => <M.Label className={cn('px-2 py-1 text-xs font-medium text-muted-foreground', className)} {...p} />;
export const DropdownMenuSubTrigger = ({ className, children, ...p }: React.ComponentProps<typeof M.SubTrigger>) => (
  <M.SubTrigger className={cn(item, 'data-[state=open]:bg-accent', className)} {...p}>
    {children}
    <ChevronRightIcon className="ml-auto" />
  </M.SubTrigger>
);
export const DropdownMenuSubContent = ({ className, ...p }: React.ComponentProps<typeof M.SubContent>) => (
  <M.Portal>
    <M.SubContent className={cn(content, className)} {...p} />
  </M.Portal>
);
