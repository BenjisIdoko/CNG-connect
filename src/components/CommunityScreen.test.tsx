import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommunityScreen } from './CommunityScreen';
import type { GasStation } from '../types';

const station = (id: string, name: string, state: string, lat: number, lng: number) =>
  ({ id, name, state, lat, lng, city: state, address: name, operator: name, status: 'unknown', lastUpdated: '', distance: '', reports: [], images: [] }) as unknown as GasStation;

const stations = [
  station('a', 'Wuse Gas Point', 'Abuja FCT', 9.0765, 7.4853),
  station('l', 'Ikeja Gas Point', 'Lagos', 6.6018, 3.3515),
];

const render = (areaPosition?: { lat: number; lng: number } | null) =>
  renderToStaticMarkup(
    <CommunityScreen
      posts={[]}
      stations={stations}
      homeState="Abuja FCT"
      areaPosition={areaPosition}
      onOpenDiscussion={() => undefined}
      onOpenChat={() => undefined}
      onOpenCreatePost={() => undefined}
    />,
  );

describe('CommunityScreen station groups', () => {
  it('follows the driver to where they are', () => {
    const html = render({ lat: 6.6, lng: 3.35 });
    expect(html).toContain('Ikeja Gas Point');
    expect(html).not.toContain('Wuse Gas Point');
  });

  it('shows the home state when the position is unknown', () => {
    const html = render(null);
    expect(html).toContain('Wuse Gas Point');
    expect(html).not.toContain('Ikeja Gas Point');
  });
});
