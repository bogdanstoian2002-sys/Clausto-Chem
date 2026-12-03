import { afterEach, describe, expect, it, vi } from 'vitest';
import { looksLikePhone } from './device';

/** A device: what the browser says it is, its screen, and its pointers. */
function device(ua: string, w: number, h: number, coarseOnly: boolean, mobileHint?: boolean) {
  vi.stubGlobal('navigator', { userAgent: ua, userAgentData: mobileHint === undefined ? undefined : { mobile: mobileHint } });
  vi.stubGlobal('screen', { width: w, height: h });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' ? coarseOnly : q === '(any-pointer: fine)' ? !coarseOnly : false }));
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

afterEach(() => vi.unstubAllGlobals());

describe('looksLikePhone', () => {
  it('spots phones, held either way (the screen is reported the same)', () => {
    device(IPHONE, 390, 844, true);
    expect(looksLikePhone()).toBe(true);
    device(IPHONE, 844, 390, true);
    expect(looksLikePhone()).toBe(true);
    device(ANDROID_PHONE, 412, 915, true, true);
    expect(looksLikePhone()).toBe(true);
  });
  it('a phone-sized touch screen without a mouse counts even when the browser does not say', () => {
    device('SomeBrowser/1.0', 360, 780, true);
    expect(looksLikePhone()).toBe(true);
  });
  it('leaves tablets and computers alone, even narrow windows (the width rules handle those)', () => {
    device(IPAD, 834, 1194, true);
    expect(looksLikePhone()).toBe(false);
    device(ANDROID_TABLET, 800, 1280, true, false);
    expect(looksLikePhone()).toBe(false);
    device(DESKTOP, 1920, 1080, false);
    expect(looksLikePhone()).toBe(false);
    // a small laptop screen with a touch screen and a touchpad
    device(DESKTOP, 1280, 800, false);
    expect(looksLikePhone()).toBe(false);
  });
});
