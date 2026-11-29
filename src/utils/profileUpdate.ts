import type { UserProfile } from '../types';

type Updater = Partial<UserProfile> | ((prev: UserProfile) => UserProfile);

/**
 * The profile after an update, and only the fields that changed. Saving just those fields means a save can
 * never write a stale or not-yet-loaded name, phone or counters back over what the server holds.
 */
export function applyProfileUpdate(current: UserProfile, updater: Updater): { next: UserProfile; changes: Partial<UserProfile> } {
  const next: UserProfile = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
  const changes: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof UserProfile)[]) {
    if (next[key] !== current[key]) changes[key] = next[key];
  }
  return { next, changes: changes as Partial<UserProfile> };
}

/** Undo a save that failed: put the changed fields back, unless they have been changed again since. */
export function restoreFields(current: UserProfile, before: UserProfile, changes: Partial<UserProfile>): UserProfile {
  const restored: Record<string, unknown> = { ...current };
  for (const key of Object.keys(changes) as (keyof UserProfile)[]) {
    if (current[key] === changes[key]) restored[key] = before[key];
  }
  return restored as unknown as UserProfile;
}

/** How a profile change from a screen ended: saved, not saved, or the person has to sign in first. */
export type SaveOutcome = 'saved' | 'failed' | 'needs_sign_in';
