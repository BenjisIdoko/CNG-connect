/**
 * The sign-in codes Supabase emails for this project are 8 digits (a dashboard setting, 6 to 10 allowed).
 * The code screen drew only 6 boxes, so it looked complete two digits early.
 */
const CODE_LENGTH = 8;
const LONGEST_CODE = 10;

export const codeBoxCount = (typedLength: number): number => Math.min(LONGEST_CODE, Math.max(CODE_LENGTH, typedLength));
