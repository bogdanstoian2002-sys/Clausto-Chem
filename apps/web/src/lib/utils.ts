import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** Shortcut labels as the keyboard shows them: "Ctrl Shift P" becomes "⇧⌘P" on a Mac (Cmd works everywhere Ctrl does). */
export function keys(label: string): string {
  if (!IS_MAC) return label;
  const mac = label.replace(/Ctrl[ +]?/g, '⌘').replace(/Shift[ +]?/g, '⇧').replace(/Alt[ +]?/g, '⌥');
  return mac.replace(/⌘([⇧⌥]+)/g, '$1⌘'); // Apple's order: ⌥ ⇧ ⌘
}
