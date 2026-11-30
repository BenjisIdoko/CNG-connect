import { useEffect, useState } from 'react';
import { apiService } from '../services/apiService';
import type { StationPhotos } from '../utils/stationPhotos';

const NONE: StationPhotos = { reports: {}, media: {} };

/**
 * The pictures for one station's page. The station list leaves them out to save data, so they load here when
 * the page opens: the page shows at once and the pictures fill in a moment later. `changeKey` is anything that
 * changes when the station gains a report or a picture, so a report made just now gets its picture too.
 */
export function useStationPhotos(stationId: string, changeKey: string | number = ''): StationPhotos {
  const [photos, setPhotos] = useState<{ stationId: string; photos: StationPhotos } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void apiService.fetchStationPhotos(stationId).then((fetched) => {
      if (!cancelled) setPhotos({ stationId, photos: fetched });
    });
    return () => {
      cancelled = true;
    };
    // changeKey: the page asks again when the station gains a report or a picture.
  }, [stationId, changeKey]);

  // Never show another station's pictures while this one's are loading.
  return photos && photos.stationId === stationId ? photos.photos : NONE;
}
