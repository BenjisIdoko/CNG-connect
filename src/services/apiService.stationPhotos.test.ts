import { beforeEach, describe, expect, it, vi } from 'vitest';

const restSelect = vi.fn();
vi.mock('./supabaseClient', () => ({
  isSupabaseConfigured: true,
  getSupabase: vi.fn(async () => null),
  restSelect: (...args: unknown[]) => restSelect(...args),
  restRpc: vi.fn(async () => null),
}));

import { apiService } from './apiService';

beforeEach(() => {
  restSelect.mockReset();
  vi.resetModules();
});

describe('apiService.fetchStationPhotos', () => {
  it('fetches only this station, keyed by report and media id', async () => {
    restSelect.mockImplementation(async (table: string) =>
      table === 'station_reports' ? [{ id: 'r1', photo: 'data:one' }] : [{ id: 'm1', media_url: 'data:two' }],
    );
    const photos = await apiService.fetchStationPhotos('photo-station-a');
    expect(photos).toEqual({ reports: { r1: 'data:one' }, media: { m1: 'data:two' } });
    expect(restSelect).toHaveBeenCalledWith('station_reports', expect.stringMatching(/^select=id,photo&station_id=eq\.photo-station-a&photo=not\.is\.null&created_at=gte\./));
    expect(restSelect).toHaveBeenCalledWith('station_media', expect.stringMatching(/^select=id,media_url&station_id=eq\.photo-station-a&report_id=is\.null&media_url=not\.is\.null&created_at=gte\./));
  });

  it('asks only once for the same station within a few minutes', async () => {
    restSelect.mockResolvedValue([]);
    await apiService.fetchStationPhotos('photo-station-b');
    await apiService.fetchStationPhotos('photo-station-b');
    expect(restSelect).toHaveBeenCalledTimes(2); // one pair of reads, not two
  });

  it('shares one read between two pages opening at the same moment', async () => {
    restSelect.mockResolvedValue([]);
    await Promise.all([apiService.fetchStationPhotos('photo-station-c'), apiService.fetchStationPhotos('photo-station-c')]);
    expect(restSelect).toHaveBeenCalledTimes(2);
  });

  it('returns no pictures, without throwing, when the service refuses, and tries again next time', async () => {
    restSelect.mockResolvedValue(null);
    expect(await apiService.fetchStationPhotos('photo-station-d')).toEqual({ reports: {}, media: {} });
    restSelect.mockClear();
    restSelect.mockResolvedValue([{ id: 'r9', photo: 'data:late' }]);
    const again = await apiService.fetchStationPhotos('photo-station-d');
    expect(again.reports).toEqual({ r9: 'data:late' });
  });
});
