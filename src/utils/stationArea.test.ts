import { describe, expect, it } from 'vitest';
import { AREA_FALLBACK_COUNT, alertState, areaStations, withDistancesFrom } from './stationArea';

const st = (id: string, state: string, lat?: number, lng?: number) => ({ id, state, lat, lng });

const wuse = st('abuja-wuse', 'FCT Abuja', 9.0765, 7.4853);
const kubwa = st('abuja-kubwa', 'Abuja FCT', 9.1538, 7.3220);
const mararaba = st('nasarawa-mararaba', 'Nasarawa', 9.0330, 7.5930);
const ikeja = st('lagos-ikeja', 'Lagos', 6.6018, 3.3515);
const lekki = st('lagos-lekki', 'Lagos', 6.4474, 3.4723);
const kano = st('kano', 'Kano', 12.0022, 8.5920);
const noPin = st('no-pin', 'Lagos');
const all = [wuse, kubwa, mararaba, ikeja, lekki, kano, noPin];

const ids = (list: { id: string }[]) => list.map((s) => s.id);
const inIkeja = { lat: 6.6, lng: 3.35 };
const inWuse = { lat: 9.08, lng: 7.48 };

describe('areaStations', () => {
  it('shows the stations around a driver who has travelled out of their home state, nearest first', () => {
    expect(ids(areaStations(all, inIkeja, 'Abuja FCT'))).toEqual(['lagos-ikeja', 'lagos-lekki']);
  });

  it('keeps close stations across a state border', () => {
    expect(ids(areaStations(all, inWuse, 'Abuja FCT'))).toEqual(['abuja-wuse', 'nasarawa-mararaba', 'abuja-kubwa']);
  });

  it('offers the closest stations when none is within the area radius', () => {
    // Jos: no station within 50 km.
    const result = areaStations(all, { lat: 9.8965, lng: 8.8583 }, 'Lagos');
    expect(result.length).toBeGreaterThan(0);
    expect(result.length).toBeLessThanOrEqual(AREA_FALLBACK_COUNT);
    expect(ids(result)).not.toContain('lagos-ikeja');
    expect(result[0].id).toBe('nasarawa-mararaba');
  });

  it('falls back to the home state when the position is far from every station', () => {
    // London
    expect(ids(areaStations(all, { lat: 51.5, lng: -0.12 }, 'Lagos'))).toEqual(['lagos-ikeja', 'lagos-lekki', 'no-pin']);
  });

  it('uses the home state when there is no position', () => {
    expect(ids(areaStations(all, null, 'Abuja FCT'))).toEqual(['abuja-wuse', 'abuja-kubwa']);
  });

  it('shows every station when there is no position and no home state, or the home state has none', () => {
    expect(areaStations(all, null, '')).toBe(all);
    expect(areaStations(all, null, undefined)).toBe(all);
    expect(areaStations(all, null, 'Zamfara')).toBe(all);
  });

  it('works for a driver who never chose a home state', () => {
    expect(ids(areaStations(all, inIkeja, undefined))).toEqual(['lagos-ikeja', 'lagos-lekki']);
  });
});

describe('withDistancesFrom', () => {
  // What a freshly loaded list carries: a stored distance that was never measured from this driver.
  const loaded = [{ ...ikeja, distance: '9.9 km', driveTime: '25 min drive' }, { ...noPin, distance: '1.5 km', driveTime: '4 min drive' }];

  it('measures each pinned station from where the driver is', () => {
    const [near, unpinned] = withDistancesFrom(loaded, inIkeja);
    expect(near.distance).toBe('0.3 km');
    expect(near.driveTime).toBe('3 min drive');
    expect(unpinned).toBe(loaded[1]);
  });

  it('shows no distance at all when the position is unknown or blocked', () => {
    for (const station of withDistancesFrom(loaded, null)) {
      expect(station.distance).toBe('');
      expect(station.driveTime).toBe('');
    }
    // The list itself is not changed.
    expect(loaded[0].distance).toBe('9.9 km');
  });
});

describe('alertState (which state push and in-app alerts cover)', () => {
  it('follows a driver who has travelled to another state', () => {
    expect(alertState(all, inIkeja, 'Abuja FCT')).toBe('Lagos');
  });

  it('stays on the home state while any home station is still around, so a border crossing does not flip it', () => {
    // Standing at Mararaba, whose closest station is in Nasarawa.
    expect(alertState(all, { lat: 9.033, lng: 7.593 }, 'Abuja FCT')).toBe('Abuja FCT');
  });

  it('uses the home state with no position, with no station around, and from abroad', () => {
    expect(alertState(all, null, 'Lagos')).toBe('Lagos');
    expect(alertState(all, { lat: 9.8965, lng: 8.8583 }, 'Lagos')).toBe('Lagos');
    expect(alertState(all, { lat: 51.5, lng: -0.12 }, 'Lagos')).toBe('Lagos');
    expect(alertState(all, null, '')).toBeUndefined();
  });

  it('covers where they are when no home state was ever chosen', () => {
    expect(alertState(all, inIkeja, undefined)).toBe('Lagos');
  });
});
