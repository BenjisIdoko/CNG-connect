import { describe, expect, it } from 'vitest';
import { friendlyAuthError } from './authErrors';

const UNAVAILABLE = 'Sign-in is temporarily unavailable. Please try again later.';

describe('friendlyAuthError', () => {
  it('hides the quota and billing wording behind a plain message when the service is restricted (402)', () => {
    expect(
      friendlyAuthError({
        status: 402,
        message: 'Service for this project is restricted due to the following violations: exceed_egress_quota. The project owner must upgrade their plan or remove spend caps to restore service.',
      }),
    ).toBe(UNAVAILABLE);
    expect(friendlyAuthError({ message: 'Service for this project is restricted due to the following violations: exceed_egress_quota' })).toBe(UNAVAILABLE);
  });

  it('says the same for a server that is down (5xx)', () => {
    expect(friendlyAuthError({ status: 503, message: 'upstream connect error' })).toBe(UNAVAILABLE);
    expect(friendlyAuthError({ status: 500, message: 'Database error' })).toBe(UNAVAILABLE);
  });

  it('asks the person to wait when they have tried too often (429)', () => {
    expect(friendlyAuthError({ status: 429, message: 'email rate limit exceeded' })).toBe('Too many attempts. Please wait a few minutes and try again.');
  });

  it('says to check the connection when the request never got through', () => {
    expect(friendlyAuthError({ status: 0, message: 'Failed to fetch' })).toBe('No connection. Check your internet and try again.');
    expect(friendlyAuthError({ message: 'TypeError: Failed to fetch' })).toBe('No connection. Check your internet and try again.');
    expect(friendlyAuthError({ message: 'NetworkError when attempting to fetch resource.' })).toBe('No connection. Check your internet and try again.');
  });

  it('tells a driver with a wrong or old code what to do next', () => {
    const NEWEST = "That code didn't work. Use the newest email, or tap Resend code.";
    expect(friendlyAuthError({ status: 403, message: 'Token has expired or is invalid' })).toBe(NEWEST);
    expect(friendlyAuthError({ status: 403, message: 'whatever', code: 'otp_expired' })).toBe(NEWEST);
  });

  it('keeps the original wording for other errors the person can act on', () => {
    expect(friendlyAuthError({ status: 400, message: 'Invalid login credentials' })).toBe('Invalid login credentials');
  });

  it('falls back to the given text when there is no message', () => {
    expect(friendlyAuthError({}, 'Verification failed.')).toBe('Verification failed.');
    expect(friendlyAuthError(null, 'Verification failed.')).toBe('Verification failed.');
  });
});
