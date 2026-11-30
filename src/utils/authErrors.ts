type AuthErrorLike = { message?: string; status?: number } | null | undefined;

/**
 * The sentence to show a driver for a sign-in error. A restricted or failing service, too many attempts and a
 * lost connection each get a plain message (never the provider's quota or billing wording); anything the
 * person can act on, like a wrong code, keeps its own text.
 */
export function friendlyAuthError(error: AuthErrorLike, fallback = 'Something went wrong. Please try again.'): string {
  const status = error?.status;
  const message = error?.message?.trim() ?? '';
  if (status === 402 || /restricted due to|exceed_\w+_quota|spend cap/i.test(message) || (typeof status === 'number' && status >= 500)) {
    return 'Sign-in is temporarily unavailable. Please try again later.';
  }
  if (status === 429 || /rate limit/i.test(message)) {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (status === 0 || /failed to fetch|networkerror|network request failed|load failed/i.test(message)) {
    return 'No connection. Check your internet and try again.';
  }
  return message || fallback;
}
