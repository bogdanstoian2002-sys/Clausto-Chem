import * as React from 'react';
import { Popover as P } from 'radix-ui';
import { cn } from '../../lib/utils';
import { INTERACTIVE, followDrag } from '../../drag';

// shadcn/ui Popover
export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;
/** `movable`: drag it by its empty margins or a [data-drag-handle], or anywhere with the right mouse button. */
export function PopoverContent({ className, align = 'start', sideOffset = 8, collisionPadding = 8, movable = false, style, onPointerDown, onContextMenu, ...props }: React.ComponentProps<typeof P.Content> & { movable?: boolean }) {
  const [off, setOff] = React.useState({ x: 0, y: 0 });
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerDown?.(e);
    if (!movable || e.defaultPrevented) return;
    const right = e.button === 2;
    if (e.button !== 0 && !right) return;
    const t = e.target as HTMLElement;
    if (t.closest('input,select,textarea,[contenteditable=true]')) return;
    const handle = t === e.currentTarget || !!t.closest('[data-drag-handle]');
    if (!right && (!handle || (t !== e.currentTarget && t.closest(INTERACTIVE)))) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const base = off;
    followDrag(
      e,
      (dx, dy) => {
        const x = Math.min(Math.max(dx, -r.left - r.width + 80), window.innerWidth - r.left - 80);
        const y = Math.min(Math.max(dy, -r.top), window.innerHeight - r.top - 40);
        setOff({ x: base.x + x, y: base.y + y });
        el.dataset.dragging = '';
      },
      () => delete el.dataset.dragging,
    );
  };
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          // never taller than the window: scroll inside instead of running off the screen
          'z-40 max-h-(--radix-popover-content-available-height) overflow-y-auto rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-2xl outline-none',
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[dragging]:select-none',
          className,
        )}
        style={off.x || off.y ? { ...style, translate: `${off.x}px ${off.y}px` } : style}
        onPointerDown={start}
        onContextMenu={(e) => {
          onContextMenu?.(e);
          const t = e.target as HTMLElement;
          if (movable && !t.closest('input,select,textarea,[contenteditable=true]') && !window.getSelection()?.toString()) e.preventDefault();
        }}
        {...props}
      />
    </P.Portal>
  );
}
