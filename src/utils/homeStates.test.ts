import { describe, expect, it } from 'vitest';
import { HOME_STATES, homeStateOptions } from './homeStates';

describe('HOME_STATES', () => {
  it('lists Abuja FCT first and every Nigerian state once (37 in all)', () => {
    expect(HOME_STATES[0]).toBe('Abuja FCT');
    expect(HOME_STATES).toHaveLength(37);
    expect(new Set(HOME_STATES).size).toBe(37);
    for (const s of ['Lagos', 'Kano', 'Kwara', 'Katsina', 'Kogi', 'Niger', 'Enugu', 'Plateau', 'Borno', 'Ogun', 'Oyo', 'Rivers', 'Edo', 'Delta', 'Kaduna']) {
      expect(HOME_STATES).toContain(s);
    }
  });
});

describe('homeStateOptions', () => {
  it('is the plain list when the current state is one of them or unset', () => {
    expect(homeStateOptions('Lagos')).toEqual([...HOME_STATES]);
    expect(homeStateOptions(undefined)).toEqual([...HOME_STATES]);
    expect(homeStateOptions('')).toEqual([...HOME_STATES]);
  });

  it('adds a saved state that is not in the list, so it still shows', () => {
    expect(homeStateOptions('Kwara State')).toEqual([...HOME_STATES, 'Kwara State']);
  });

  it('matches saved states ignoring case and spacing', () => {
    expect(homeStateOptions('  lagos ')).toEqual([...HOME_STATES]);
  });
});
