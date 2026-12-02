import { useEffect, useState } from 'react';
import { create } from 'zustand';

/**
 * Phone or computer. A narrow window always gets the phone layout (the stylesheet's width rules), but a phone is
 * told apart by the device itself as well: a phone on its side, or a big phone, is wider than the phone breakpoint and
 * would otherwise get the computer layout with its side panel squeezing the 3D view. With `html[data-phone]` set, the
 * stylesheet treats the page as a phone whatever its width (see the variants at the top of styles.css).
 *
 * The automatic choice can be overridden in Settings (Layout) or with ?layout=phone / ?layout=computer.
 */
export type LayoutChoice = 'auto' | 'phone' | 'computer';
export const LAYOUT_LABEL: Record<LayoutChoice, string> = { auto: 'Automatic', phone: 'Phone', computer: 'Computer' };

const KEY = 'clausto.layout';
/** Phones are at most this many CSS pixels across their short side; tablets keep the computer layout. */
const PHONE_SHORT_SIDE = 540;

function stored(): LayoutChoice {
  try {
    const q = new URLSearchParams(location.search).get('layout');
    if (q === 'phone' || q === 'computer' || q === 'auto') return q;
    const v = localStorage.getItem(KEY);
    return v === 'phone' || v === 'computer' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

/** The device is a phone: a phone browser by its own account, or a touch screen without a mouse that is phone-sized. */
export function looksLikePhone(): boolean {
  if (typeof navigator === 'undefined' || typeof screen === 'undefined') return false;
  const hint = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  const named = hint === true || /iPhone|iPod|Android.+Mobile|Windows Phone|BlackBerry|webOS/i.test(navigator.userAgent);
  const touchOnly = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  const small = Math.min(screen.width, screen.height) <= PHONE_SHORT_SIDE;
  return small && (named || touchOnly);
}

interface DeviceState {
  choice: LayoutChoice;
  /** The phone layout is on (by choice or detected). */
  phone: boolean;
  setChoice: (c: LayoutChoice) => void;
}

const decide = (choice: LayoutChoice) => (choice === 'phone' ? true : choice === 'computer' ? false : looksLikePhone());

export const useDevice = create<DeviceState>((set) => ({
  choice: stored(),
  phone: false,
  setChoice: (choice) => {
    try {
      if (choice === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, choice);
    } catch {
      /* storage blocked: the choice lasts for this session */
    }
    set({ choice });
    applyDevice();
  },
}));

/** Put the layout on the page (call before the first render, and again when the window turns or resizes). */
export function applyDevice() {
  if (typeof document === 'undefined') return;
  const phone = decide(useDevice.getState().choice);
  const root = document.documentElement;
  if (phone) root.dataset.phone = '';
  else delete root.dataset.phone;
  if (useDevice.getState().phone !== phone) useDevice.setState({ phone });
}

/** Detect once, then follow turning the phone and resizing the window. */
export function initDevice() {
  applyDevice();
  if (typeof window === 'undefined') return;
  let t: ReturnType<typeof setTimeout> | undefined;
  const again = () => {
    clearTimeout(t);
    t = setTimeout(applyDevice, 120);
  };
  window.addEventListener('resize', again);
  window.addEventListener('orientationchange', again);
}

/** The phone layout is showing: chosen, detected, or a narrow window. */
export function usePhoneLayout(): boolean {
  const phone = useDevice((s) => s.phone);
  const narrow = useNarrowWindow();
  return phone || narrow;
}

function useNarrowWindow() {
  const q = '(max-width: 767px)';
  const [narrow, setNarrow] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}
