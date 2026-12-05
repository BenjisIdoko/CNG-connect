/** The one message for a code Supabase rejects (wrong, expired, or cancelled by a newer one). */
export const WRONG_CODE_MESSAGE = "That code didn't work. Use the newest email, or tap Resend code.";

type AuthErrorLike = { message?: string; status?: number; code?: string } | null | undefined;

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
  // Asking for a new code cancels the old one, so a late-arriving earlier email is the usual cause.
  if (error?.code === 'otp_expired' || /token has expired or is invalid/i.test(message)) {
    return WRONG_CODE_MESSAGE;
  }
  return message || fallback;
}
