import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProfileScreen } from './ProfileScreen';
import type { UserProfile } from '../types';

const user = { name: 'Test Driver', phone: '', email: '', avatar: '', vehicle: '', cngKit: '', cngInstalledDate: '', monthlySavings: 0, reportsCount: 0, reputationScore: 5, communityPoints: 0 } as UserProfile;
const html = renderToStaticMarkup(<ProfileScreen user={user} onOpenOnboarding={() => undefined} />);

/** The opening tags of the Appearance row and of its Auto / Light / Dark group. */
const group = html.match(/<div role="radiogroup" aria-label="Appearance"[^>]*>/)?.[0] ?? '';
const rowStart = html.lastIndexOf('<div class="px-4', html.indexOf(group));
const row = html.slice(rowStart, html.indexOf('>', rowStart) + 1);

describe('ProfileScreen Appearance row', () => {
  it('lets Auto / Light / Dark drop below the label instead of covering it on a narrow phone', () => {
    expect(group).not.toBe('');
    expect(row).toContain('flex-wrap');
  });

  it('stretches the dropped control across the row, with equal choices', () => {
    expect(group).toContain('grow');
    const choices = html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(choices).toHaveLength(3);
    for (const choice of choices) expect(choice).toContain('flex-1');
  });
});
