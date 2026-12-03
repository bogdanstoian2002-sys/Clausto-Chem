import * as React from 'react';
import { DropdownMenu as M } from 'radix-ui';
import { CheckIcon, ChevronRightIcon, GripHorizontalIcon } from 'lucide-react';
import { cn, keys } from '../../lib/utils';
import { INTERACTIVE, followDrag } from '../../drag';

// shadcn/ui DropdownMenu
export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;
export const DropdownMenuSub = M.Sub;
const content = 'z-50 min-w-52 max-h-(--radix-dropdown-menu-content-available-height) overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95';
/**
 * `movable`: a right-click menu that can be dragged out of the way, by a `DropdownMenuGrip` (or any
 * [data-drag-handle]), by its empty margins, or anywhere with the right mouse button — the same as the floating
 * windows. It opens where it was asked for every time: the offset lives inside the portal, which is gone while the
 * menu is closed.
 */
export function DropdownMenuContent({ className, sideOffset = 6, align = 'start', movable = false, ...p }: React.ComponentProps<typeof M.Content> & { movable?: boolean }) {
  return <M.Portal>{movable ? <MovableContent sideOffset={sideOffset} align={align} className={className} {...p} /> : <M.Content sideOffset={sideOffset} align={align} className={cn(content, className)} {...p} />}</M.Portal>;
}

function MovableContent({ className, style, onPointerDown, onContextMenu, ...p }: React.ComponentProps<typeof M.Content>) {
  const [off, setOff] = React.useState({ x: 0, y: 0 });
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerDown?.(e);
    if (e.defaultPrevented) return;
    const right = e.button === 2;
    if (e.button !== 0 && !right) return;
    const t = e.target as HTMLElement;
    if (t.closest('input,select,textarea,[contenteditable=true]')) return;
    const handle = t === e.currentTarget || !!t.closest('[data-drag-handle]');
    if (!right && (!handle || (t !== e.currentTarget && !t.closest('[data-drag-handle]') && t.closest(INTERACTIVE)))) return;
    e.preventDefault(); // no text selection, and no menu item taking the press
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const base = off;
    followDrag(
      e,
      (dx, dy) => {
        // keep enough of it on the screen to grab again
        const x = Math.min(Math.max(dx, -r.left - r.width + 80), window.innerWidth - r.left - 80);
        const y = Math.min(Math.max(dy, -r.top), window.innerHeight - r.top - 40);
        setOff({ x: base.x + x, y: base.y + y });
        el.dataset.dragging = '';
      },
      () => delete el.dataset.dragging,
    );
  };
  return (
    <M.Content
      className={cn(content, 'data-[dragging]:cursor-grabbing data-[dragging]:select-none', className)}
      style={off.x || off.y ? { ...style, translate: `${off.x}px ${off.y}px` } : style}
      onPointerDown={start}
      onContextMenu={(e) => {
        onContextMenu?.(e);
        // the right button drags the menu, so the browser's own menu must not open over it
        if (!(e.target as HTMLElement).closest('input,select,textarea,[contenteditable=true]')) e.preventDefault();
      }}
      {...p}
    />
  );
}

/** The bar a movable menu is dragged by: a grip and a short title. */
export function DropdownMenuGrip({ className, children, ...p }: React.ComponentProps<'div'>) {
  return (
    <div data-drag-handle="" title="Drag to move this menu (or drag anywhere on it with the right mouse button)" className={cn('menu-grip', className)} {...p}>
      <GripHorizontalIcon aria-hidden />
      {children}
    </div>
  );
}
const item = 'relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-45 [&_svg]:size-4 [&_svg]:text-muted-foreground';
export const DropdownMenuItem = ({ className, ...p }: React.ComponentProps<typeof M.Item>) => <M.Item className={cn(item, className)} {...p} />;
/** A tick-box item; pass onSelect={(e) => e.preventDefault()} to keep the menu open while toggling. */
export const DropdownMenuCheckboxItem = ({ className, children, ...p }: React.ComponentProps<typeof M.CheckboxItem>) => (
  <M.CheckboxItem className={cn(item, 'pl-8', className)} {...p}>
    <span className="pointer-events-none absolute left-2 flex size-4 items-center justify-center">
      <M.ItemIndicator>
        <CheckIcon className="text-primary!" />
      </M.ItemIndicator>
    </span>
    {children}
  </M.CheckboxItem>
);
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
