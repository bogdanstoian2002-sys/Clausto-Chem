import * as React from 'react';
import { Dialog as D } from 'radix-ui';
import { XIcon } from 'lucide-react';
import { cn } from '../../lib/utils';
import { INTERACTIVE, followDrag } from '../../drag';

// shadcn/ui Dialog
export const Dialog = D.Root;
export const DialogTitle = ({ className, ...p }: React.ComponentProps<typeof D.Title>) => <D.Title className={cn('text-base font-semibold', className)} {...p} />;
export const DialogDescription = ({ className, ...p }: React.ComponentProps<typeof D.Description>) => <D.Description className={cn('text-sm text-muted-foreground', className)} {...p} />;
/**
 * A dialog moves when you drag its title or its empty margins, or drag anywhere on it with the right mouse button
 * (not on a field, so text can still be selected and copied). It opens centred each time.
 */
export function DialogContent({ className, children, style, onPointerDown, onContextMenu, onCloseAutoFocus, onInteractOutside, ...props }: React.ComponentProps<typeof D.Content>) {
  const [off, setOff] = React.useState({ x: 0, y: 0 });
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerDown?.(e);
    if (e.defaultPrevented) return;
    const right = e.button === 2;
    if (e.button !== 0 && !right) return;
    const t = e.target as HTMLElement;
    if (t.closest('input,select,textarea,[contenteditable=true]')) return;
    const handle = t === e.currentTarget || !!t.closest('h2,[data-drag-handle]');
    if (!right && (!handle || (t !== e.currentTarget && t.closest(INTERACTIVE)))) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const base = off;
    followDrag(
      e,
      (dx, dy) => {
        // keep the title bar on screen
        const x = Math.min(Math.max(dx, -r.left - r.width + 80), window.innerWidth - r.left - 80);
        const y = Math.min(Math.max(dy, -r.top), window.innerHeight - r.top - 40);
        setOff({ x: base.x + x, y: base.y + y });
        el.dataset.dragging = '';
      },
      () => delete el.dataset.dragging,
    );
  };
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <D.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-50 grid max-h-[88vh] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-2xl outline-none',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[dragging]:select-none',
          className,
        )}
        style={off.x || off.y ? { ...style, marginLeft: off.x, marginTop: off.y } : style}
        onPointerDown={start}
        onContextMenu={(e) => {
          onContextMenu?.(e);
          // the right button moves the dialog; the browser menu stays for fields and selected text (to copy it)
          const t = e.target as HTMLElement;
          if (!t.closest('input,select,textarea,[contenteditable=true]') && !window.getSelection()?.toString()) e.preventDefault();
        }}
        onCloseAutoFocus={(e) => {
          setOff({ x: 0, y: 0 });
          onCloseAutoFocus?.(e);
        }}
        onInteractOutside={(e) => {
          // the tutorial's card talks about this dialog: using it must not close the dialog
          if ((e.target as HTMLElement | null)?.closest?.('[data-tour-card]')) e.preventDefault();
          else onInteractOutside?.(e);
        }}
        {...props}
      >
        {children}
        <D.Close className="absolute right-3 top-3 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Close">
          <XIcon className="size-4" />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}
