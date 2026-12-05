import { describe, it, expect } from 'vitest';
import {
  findArrivalStation,
  isStationStale,
  getDistanceInKm,
  isSameState,
  normalizeStateName,
} from './proximityAlertEngine';

describe('Proximity Alert Engine', () => {
  describe('isStationStale', () => {
    it('should return false for recent station updates (e.g. Just now, 4 min ago)', () => {
      expect(isStationStale('Just now', 30)).toBe(false);
      expect(isStationStale('4 min ago', 30)).toBe(false);
      expect(isStationStale('25 min ago', 30)).toBe(false);
    });

    it('should return true for stale station updates (>= 30 min ago, 1 hour ago)', () => {
      expect(isStationStale('30 min ago', 30)).toBe(true);
      expect(isStationStale('35 min ago', 30)).toBe(true);
      expect(isStationStale('1 hour ago', 30)).toBe(true);
      expect(isStationStale('2 hours ago', 30)).toBe(true);
    });
  });

  describe('Haversine distance calculation', () => {
    it('should calculate accurate distance in km between two lat/lng coordinates', () => {
      // Abuja Wuse 2 (9.0765, 7.4853) to Airport Rd (8.9772, 7.3756)
      const dist = getDistanceInKm(9.0765, 7.4853, 8.9772, 7.3756);
      expect(dist).toBeGreaterThan(15);
      expect(dist).toBeLessThan(20);
    });
  });

  describe('State Name Normalization & Matching', () => {
    it('should match "FCT Abuja" with "Abuja FCT"', () => {
      expect(normalizeStateName('FCT Abuja')).toBe('abuja fct');
      expect(normalizeStateName('Abuja FCT')).toBe('abuja fct');
      expect(isSameState('FCT Abuja', 'Abuja FCT')).toBe(true);
    });

    it('should match "Lagos" with "Lagos State"', () => {
      expect(isSameState('Lagos', 'Lagos State')).toBe(true);
    });

    it('should match "Edo" with "Edo State (Benin)"', () => {
      expect(isSameState('Edo', 'Edo State (Benin)')).toBe(true);
    });

    it('should match "Rivers" with "Rivers State (PH)"', () => {
      expect(isSameState('Rivers', 'Rivers State (PH)')).toBe(true);
    });
  });
});

describe('findArrivalStation (the "you are near this station" prompt)', () => {
  const at = (id: string, state: string, lat: number, lng: number, lastUpdated = '') => ({ id, state, lat, lng, lastUpdated });
  const lagos = at('lagos', 'Lagos', 6.6018, 3.3515);
  const never = () => false;

  it('asks about the station the driver is at, in any state', () => {
    expect(findArrivalStation([at('abuja', 'Abuja FCT', 9.0765, 7.4853), lagos], 6.6, 3.351, never)?.id).toBe('lagos');
  });

  it('stays quiet beyond 300 m', () => {
    expect(findArrivalStation([lagos], 6.6058, 3.3515, never)).toBeUndefined();
  });

  it('stays quiet about a station reported in the last 30 minutes, or already asked about', () => {
    const fresh = at('fresh', 'Lagos', 6.6018, 3.3515, new Date().toISOString());
    expect(findArrivalStation([fresh], 6.6018, 3.3515, never)).toBeUndefined();
    expect(findArrivalStation([lagos], 6.6018, 3.3515, (id) => id === 'lagos')).toBeUndefined();
  });
});
