import { describe, expect, it } from 'vitest';
import { GUIDE, SERVER_INSTRUCTIONS, TOOLS, originAllowed } from './index';

describe('Claude tools', () => {
  it('have unique snake_case names, titles and object schemas', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of TOOLS) {
      expect(t.name).toMatch(/^[a-z][a-z_]*$/);
      expect(t.title.length).toBeGreaterThan(2);
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.inputSchema.type).toBe('object');
      const props = Object.keys((t.inputSchema.properties ?? {}) as object);
      for (const r of (t.inputSchema.required ?? []) as string[]) expect(props, `${t.name}.${r}`).toContain(r);
    }
  });

  it('the guide and instructions name only real tools', () => {
    const names = new Set(TOOLS.map((t) => t.name));
    const mentioned = [...`${SERVER_INSTRUCTIONS}\n${GUIDE}`.matchAll(/\b([a-z]+_[a-z_]+)\b/g)].map((m) => m[1]);
    // parameter names (nested ones too) and the values they take
    const words = (schema: unknown): string[] => {
      if (!schema || typeof schema !== 'object') return [];
      const o = schema as { properties?: Record<string, unknown>; items?: unknown; enum?: unknown[] };
      return [...Object.keys(o.properties ?? {}), ...Object.values(o.properties ?? {}).flatMap(words), ...words(o.items), ...(o.enum ?? []).filter((v): v is string => typeof v === 'string')];
    };
    const params = TOOLS.flatMap((t) => words(t.inputSchema));
    const known = new Set([...names, ...params, 'png_transparent', 'clausto_guide']);
    expect(mentioned.filter((m) => !known.has(m))).toEqual([]);
  });
});

describe('which websites may connect', () => {
  it('allows the desktop app, localhost and the Clausto site', () => {
    for (const o of ['tauri://localhost', 'http://tauri.localhost', 'http://localhost:5173', 'http://127.0.0.1:4175', 'https://bogdan-stoian-andrei.com', undefined]) {
      expect(originAllowed(o), String(o)).toBe(true);
    }
  });
  it('refuses other websites unless added', () => {
    expect(originAllowed('https://evil.example')).toBe(false);
    expect(originAllowed('http://localhost.evil.example')).toBe(false);
    expect(originAllowed('https://bogdan-stoian-andrei.com.evil.example')).toBe(false);
    expect(originAllowed('https://lab.example', ['https://lab.example/'])).toBe(true);
  });
});
