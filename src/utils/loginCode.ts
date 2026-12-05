/**
 * The sign-in codes Supabase emails for this project are 8 digits (a dashboard setting, 6 to 10 allowed).
 * The code screen drew only 6 boxes, so it looked complete two digits early.
 */
const CODE_LENGTH = 8;
const LONGEST_CODE = 10;

export const codeBoxCount = (typedLength: number): number => Math.min(LONGEST_CODE, Math.max(CODE_LENGTH, typedLength));

/**
 * How long before another code can be sent. Asking again cancels the code already sent, and phones can show an
 * email a couple of minutes after it reaches the inbox: at 60 seconds drivers cancelled the code they were
 * about to receive, then typed it and were told it had expired.
 */
export const RESEND_WAIT_SECONDS = 180;

export const formatCountdown = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
