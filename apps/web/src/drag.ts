import type { PointerEvent as ReactPointerEvent } from 'react';

/** Controls inside a window that keep their own mouse handling: a left-button drag that starts on one is not a window move. */
export const INTERACTIVE = 'button,input,select,textarea,a,label,summary,[role=option],[role=tab],[role=slider],[role=checkbox],[role=menuitem],[contenteditable=true],.chart,canvas';

/**
 * Follow the pointer from a pointerdown until it is released and report how far it went (px), for moving a window.
 * Moves under 3 px are a click, not a drag: onMove is not called and onEnd gets false.
 */
export function followDrag(e: ReactPointerEvent<HTMLElement>, onMove: (dx: number, dy: number) => void, onEnd?: (moved: boolean) => void): void {
  const id = e.pointerId;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let moved = false;
  // listen on the window, not with pointer capture: capture would send the following click and double-click to the
  // window element instead of what was pressed (a title bar's double-click must still reach the title bar)
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    const dx = ev.clientX - x0;
    const dy = ev.clientY - y0;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    onMove(dx, dy);
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    onEnd?.(moved);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

/** Keep a window of size w × h at (x, y) wholly inside a box of W × H (top left when it is bigger than the box). */
export function clampInto(x: number, y: number, w: number, h: number, W: number, H: number): { x: number; y: number } {
  return { x: Math.min(Math.max(0, x), Math.max(0, W - w)), y: Math.min(Math.max(0, y), Math.max(0, H - h)) };
}

export function readJson<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private window or storage blocked: the position is only kept for this visit
  }
}
