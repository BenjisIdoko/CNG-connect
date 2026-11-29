import { describe, expect, it } from 'vitest';
import { applyProfileUpdate, restoreFields } from './profileUpdate';
import { INITIAL_USER } from '../data/mockData';
import type { UserProfile } from '../types';

const profile = (over: Partial<UserProfile> = {}): UserProfile => ({ ...INITIAL_USER, name: 'Ada', phone: '08031234567', state: 'Abuja FCT', ...over });

describe('applyProfileUpdate', () => {
  it('returns only the fields that actually changed, for an object update', () => {
    const { next, changes } = applyProfileUpdate(profile(), { state: 'Lagos', name: 'Ada' });
    expect(next.state).toBe('Lagos');
    expect(changes).toEqual({ state: 'Lagos' });
  });

  it('does the same for a function update', () => {
    const { next, changes } = applyProfileUpdate(profile({ communityPoints: 10 }), (p) => ({ ...p, communityPoints: 110, reportsCount: 1 }));
    expect(next.communityPoints).toBe(110);
    expect(changes).toEqual({ communityPoints: 110, reportsCount: 1 });
  });

  it('has no changes when nothing differs, and never touches the profile it was given', () => {
    const current = profile();
    const { next, changes } = applyProfileUpdate(current, { state: 'Abuja FCT' });
    expect(changes).toEqual({});
    expect(next).toEqual(current);
    applyProfileUpdate(current, { state: 'Kano' });
    expect(current.state).toBe('Abuja FCT');
  });

  it('counts setting a state on a profile with none as a change', () => {
    const { changes } = applyProfileUpdate(profile({ state: undefined }), { state: 'Abuja FCT' });
    expect(changes).toEqual({ state: 'Abuja FCT' });
  });

  it('sends nothing but the state when only the state changes, so a stale name or phone is never written back', () => {
    const { changes } = applyProfileUpdate(profile({ name: '', phone: '' }), { state: 'Oyo' });
    expect(Object.keys(changes)).toEqual(['state']);
  });
});

describe('restoreFields (undo a save that failed)', () => {
  it('puts the changed fields back to what they were', () => {
    const before = profile({ state: 'Abuja FCT' });
    const current = profile({ state: 'Lagos' });
    expect(restoreFields(current, before, { state: 'Lagos' }).state).toBe('Abuja FCT');
  });

  it('leaves a field alone if it has been changed again since', () => {
    const before = profile({ state: 'Abuja FCT' });
    const current = profile({ state: 'Kano' });
    expect(restoreFields(current, before, { state: 'Lagos' }).state).toBe('Kano');
  });

  it('puts an unset state back to unset', () => {
    const before = profile({ state: undefined });
    expect(restoreFields(profile({ state: 'Lagos' }), before, { state: 'Lagos' }).state).toBeUndefined();
  });
});
