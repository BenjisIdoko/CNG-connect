import { getDistanceInKm, isSameState } from './proximityAlertEngine';

/** How far around the driver counts as "here". */
export const AREA_RADIUS_KM = 50;
/** On a stretch with nothing that close, offer this many of the closest ones instead. */
export const AREA_FALLBACK_COUNT = 5;
/** Beyond this the position says nothing useful (abroad, a bad fix), so use the home state. */
export const AREA_MAX_KM = 300;

interface Placed {
  state: string;
  lat?: number;
  lng?: number;
}

/**
 * The stations a driver should see before they search or pick a city: the ones around where
 * they are now, whatever state that is; without a position, the ones in their home state.
 */
export function areaStations<T extends Placed>(
  stations: T[],
  position: { lat: number; lng: number } | null | undefined,
  homeState: string | undefined,
): T[] {
  if (position) {
    const byDistance = stations
      .filter((st) => st.lat != null && st.lng != null)
      .map((st) => ({ st, km: getDistanceInKm(position.lat, position.lng, st.lat!, st.lng!) }))
      .filter((entry) => entry.km <= AREA_MAX_KM)
      .sort((a, b) => a.km - b.km);
    const around = byDistance.filter((entry) => entry.km <= AREA_RADIUS_KM);
    const shown = around.length > 0 ? around : byDistance.slice(0, AREA_FALLBACK_COUNT);
    if (shown.length > 0) return shown.map((entry) => entry.st);
  }
  if (!homeState) return stations;
  const inHome = stations.filter((st) => isSameState(st.state, homeState));
  return inHome.length > 0 ? inHome : stations;
}

/**
 * Distance and drive time measured from the driver. A reloaded list carries stored values
 * that were measured from nowhere near them, so measure again wherever the list is shown.
 */
export function withDistancesFrom<T extends { lat?: number; lng?: number; distance: string; driveTime: string }>(
  stations: T[],
  position: { lat: number; lng: number } | null | undefined,
): T[] {
  if (!position) return stations;
  return stations.map((st) => {
    if (st.lat == null || st.lng == null) return st;
    const km = getDistanceInKm(position.lat, position.lng, st.lat, st.lng);
    return { ...st, distance: `${km.toFixed(1)} km`, driveTime: `${Math.round(km * 2.5 + 2)} min drive` };
  });
}
