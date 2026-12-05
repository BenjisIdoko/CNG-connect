import { describe, expect, it } from 'vitest';
import { isEmbeddedBrowser, isGoogleEnabled, readOAuthError, suggestedName } from './googleSignIn';

describe('isGoogleEnabled (from the public auth settings)', () => {
  it('is true only when the project has the Google provider switched on', () => {
    expect(isGoogleEnabled({ external: { google: true, email: true } })).toBe(true);
    expect(isGoogleEnabled({ external: { google: false } })).toBe(false);
    expect(isGoogleEnabled({ external: {} })).toBe(false);
    expect(isGoogleEnabled(null)).toBe(false);
    expect(isGoogleEnabled('nope')).toBe(false);
  });
});

describe('isEmbeddedBrowser (Google refuses to sign in inside another app)', () => {
  it('spots in-app browsers', () => {
    for (const ua of [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0]',
      'Mozilla/5.0 (iPhone) Instagram 300.0',
      'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 Chrome/120 Mobile',
      'Mozilla/5.0 (Linux; Android 10) Line/13.0',
    ]) {
      expect(isEmbeddedBrowser(ua), ua).toBe(true);
    }
  });
  it('lets ordinary browsers through', () => {
    for (const ua of [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/156.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    ]) {
      expect(isEmbeddedBrowser(ua), ua).toBe(false);
    }
  });
});

describe('readOAuthError (what came back from a failed Google sign-in)', () => {
  const PLAIN = "Google sign-in didn't work. Use your email below instead.";
  it('finds an error in the address, in the query or after the #', () => {
    expect(readOAuthError('https://cngconnect.com.ng/?error=server_error&error_description=Database+error+saving+new+user')).toBe(PLAIN);
    expect(readOAuthError('https://cngconnect.com.ng/#error=access_denied&error_description=x')).toBe(PLAIN);
  });
  it('is null for a normal address or a successful return', () => {
    expect(readOAuthError('https://cngconnect.com.ng/')).toBeNull();
    expect(readOAuthError('https://cngconnect.com.ng/#access_token=abc&refresh_token=def')).toBeNull();
    expect(readOAuthError('https://cngconnect.com.ng/?stationId=pci-station-81')).toBeNull();
    expect(readOAuthError('not a url')).toBeNull();
  });
});

describe('suggestedName (to fill in the profile form for a new Google driver)', () => {
  it('takes the Google name, and is empty without one', () => {
    expect(suggestedName({ full_name: 'Ada Obi' })).toBe('Ada Obi');
    expect(suggestedName({ name: ' Ada ' })).toBe('Ada');
    expect(suggestedName({})).toBe('');
    expect(suggestedName(undefined)).toBe('');
  });
});
