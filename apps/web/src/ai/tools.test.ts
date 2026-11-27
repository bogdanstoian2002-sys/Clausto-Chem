import { describe, expect, it } from 'vitest';
import { TOOLS } from '@clausto/ai';
import { HANDLERS } from './tools';

describe('Clausto runs every tool Claude is offered', () => {
  it('has a handler for each tool and no extra ones', () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(TOOLS.filter((t) => !t.local).map((t) => t.name).sort());
  });
});
