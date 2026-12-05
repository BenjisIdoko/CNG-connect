import { describe, expect, it } from 'vitest';
import { RESEND_WAIT_SECONDS, codeBoxCount, formatCountdown } from './loginCode';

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

describe('waiting before another code can be sent', () => {
  it('waits 3 minutes, because a new code cancels the one still on its way to the phone', () => {
    expect(RESEND_WAIT_SECONDS).toBe(180);
  });
  it('shows the time left as minutes and seconds', () => {
    expect(formatCountdown(180)).toBe('3:00');
    expect(formatCountdown(125)).toBe('2:05');
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(9)).toBe('0:09');
    expect(formatCountdown(0)).toBe('0:00');
  });
});
