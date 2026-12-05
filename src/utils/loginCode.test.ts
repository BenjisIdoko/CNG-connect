import { describe, expect, it } from 'vitest';
import { RESEND_WAIT_SECONDS, codeBoxCount, formatCountdown, formatSentTime, wrongCodeMessage } from './loginCode';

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

describe('naming the email that holds the working code', () => {
  const at = new Date(2026, 11, 5, 7, 14, 40);

  it('shows the time the code was sent, to the minute, as the phone writes times', () => {
    expect(formatSentTime(at, 'en-GB')).toBe('7:14');
    expect(formatSentTime(at, 'en-US')).toMatch(/^7:14\sAM$/);
  });

  it('tells a driver with a rejected code which email to open', () => {
    expect(wrongCodeMessage(at, 'en-GB')).toBe("That code didn't work. Only the email sent at 7:14 has a working code.");
  });

  it('still says what to do when the send time is not known', () => {
    expect(wrongCodeMessage(null)).toBe("That code didn't work. Use the newest email, or tap Resend code.");
  });
});
