/** The pure parts of "Continue with Google". The redirect itself lives in AuthContext. */

/** True when the project's public auth settings (/auth/v1/settings) have the Google provider switched on. */
export function isGoogleEnabled(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object') return false;
  return (settings as { external?: { google?: unknown } }).external?.google === true;
}

/**
 * Google blocks sign-in inside another app's built-in browser ("disallowed_useragent"), so the button is not
 * offered there and the email code is.
 */
export const isEmbeddedBrowser = (userAgent: string): boolean => /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Snapchat|TikTok|; wv\)/i.test(userAgent);

/** The sentence to show when the browser comes back from Google with an error, or null when it did not. */
export function readOAuthError(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const fromHash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const failed = url.searchParams.has('error_description') || fromHash.has('error_description');
  return failed ? "Google sign-in didn't work. Use your email below instead." : null;
}

/** The name Google gave, to pre-fill the profile form. The driver can change it before saving. */
export function suggestedName(metadata: Record<string, unknown> | undefined): string {
  const name = metadata?.full_name ?? metadata?.name;
  return typeof name === 'string' ? name.trim() : '';
}
