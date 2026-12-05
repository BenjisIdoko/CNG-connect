import { describe, expect, it } from 'vitest';
import { codeBoxCount } from './loginCode';

describe('codeBoxCount (how many boxes the code screen draws)', () => {
  it('draws 8 from the start, the length of the codes the project sends', () => {
    expect(codeBoxCount(0)).toBe(8);
    expect(codeBoxCount(6)).toBe(8);
    expect(codeBoxCount(8)).toBe(8);
  });
  it('grows for a longer code, up to the 10 Supabase allows', () => {
    expect(codeBoxCount(9)).toBe(9);
    expect(codeBoxCount(12)).toBe(10);
  });
});
