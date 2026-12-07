import { describe, expect, it, vi } from 'vitest';

describe('shortcut labels', () => {
  it('stay as typed off the Mac', async () => {
    vi.resetModules();
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: 'Windows' });
    const { keys } = await import('./utils');
    expect(keys('Ctrl Shift P')).toBe('Ctrl Shift P');
  });
  it('use the Mac symbols on a Mac', async () => {
    vi.resetModules();
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: 'Macintosh' });
    const { keys } = await import('./utils');
    expect(keys('Ctrl Shift P')).toBe('⇧⌘P');
    expect(keys('Ctrl+Z / Ctrl+Shift+Z')).toBe('⌘Z / ⇧⌘Z');
    expect(keys('A, Alt+A')).toBe('A, ⌥A');
    expect(keys('Sample')).toBe('Sample');
    vi.unstubAllGlobals();
  });
});
