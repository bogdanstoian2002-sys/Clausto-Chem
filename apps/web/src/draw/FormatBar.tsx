import type { RefObject } from 'react';

/**
 * Bold, italic, superscript and subscript for any text box of the 2D side (a text on the paper, the text in the
 * panel, the reagents over an arrow), plus the symbols schemes use. It writes the same markup the text takes
 * (**bold**, *italic*, ^{sup}, _{sub}) around the selected letters, so what you see is what you typed. The buttons
 * keep the focus in the text box.
 */
const MARKS = [
  { id: 'bold', label: <b>B</b>, title: 'Bold (Ctrl+B)', open: '**', close: '**' },
  { id: 'italic', label: <i>I</i>, title: 'Italic (Ctrl+I)', open: '*', close: '*' },
  { id: 'sup', label: <span>x²</span>, title: 'Superscript (Ctrl+.)', open: '^{', close: '}' },
  { id: 'sub', label: <span>x₂</span>, title: 'Subscript (Ctrl+,)', open: '_{', close: '}' },
] as const;

export const SYMBOLS = ['°', 'Δ', 'hν', '‡', '→', '⇌', '±', '·', '×', 'α', 'β', 'γ', 'δ', 'µ', 'λ', '‒'];

/** Wrap the selection of a text box in a mark (or put an empty one at the caret), and say what the text became. */
export function applyMark(el: HTMLTextAreaElement | HTMLInputElement, open: string, close: string): string {
  const v = el.value;
  const a = el.selectionStart ?? v.length;
  const b = el.selectionEnd ?? a;
  const inner = v.slice(a, b);
  // already wrapped: take the mark off
  if (v.slice(a - open.length, a) === open && v.slice(b, b + close.length) === close) {
    const out = v.slice(0, a - open.length) + inner + v.slice(b + close.length);
    queueMicrotask(() => el.setSelectionRange(a - open.length, b - open.length));
    return out;
  }
  const out = v.slice(0, a) + open + inner + close + v.slice(b);
  queueMicrotask(() => el.setSelectionRange(a + open.length, a + open.length + inner.length));
  return out;
}

export function insertAt(el: HTMLTextAreaElement | HTMLInputElement, text: string): string {
  const v = el.value;
  const a = el.selectionStart ?? v.length;
  const b = el.selectionEnd ?? a;
  queueMicrotask(() => el.setSelectionRange(a + text.length, a + text.length));
  return v.slice(0, a) + text + v.slice(b);
}

/** Keyboard shortcuts for the marks, for a text box's onKeyDown; true when it handled the key. */
export function markKey(e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>, set: (v: string) => void): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
  const m = e.key === 'b' ? MARKS[0] : e.key === 'i' ? MARKS[1] : e.key === '.' ? MARKS[2] : e.key === ',' ? MARKS[3] : null;
  if (!m) return false;
  e.preventDefault();
  set(applyMark(e.currentTarget, m.open, m.close));
  return true;
}

export function FormatBar({ target, onChange, symbols = true, className = '' }: { target: RefObject<HTMLTextAreaElement | HTMLInputElement | null>; onChange: (v: string) => void; symbols?: boolean; className?: string }) {
  const keep = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div className={`draw-fmt-bar flex-wrap ${className}`} role="toolbar" aria-label="Text format">
      {MARKS.map((m) => (
        <button
          key={m.id}
          type="button"
          title={m.title}
          aria-label={m.title}
          data-mark={m.id}
          onMouseDown={keep}
          onClick={() => {
            const el = target.current;
            if (el) onChange(applyMark(el, m.open, m.close));
          }}
        >
          {m.label}
        </button>
      ))}
      {symbols && <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />}
      {symbols &&
        SYMBOLS.map((c) => (
          <button
            key={c}
            type="button"
            title={`Insert ${c}`}
            onMouseDown={keep}
            onClick={() => {
              const el = target.current;
              if (el) onChange(insertAt(el, c));
            }}
          >
            {c}
          </button>
        ))}
    </div>
  );
}
