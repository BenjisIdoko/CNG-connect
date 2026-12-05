import { describe, expect, it } from 'vitest';
import {
  PHOTO_MAX_AGE_DAYS,
  carryPhotos,
  MEDIA_LIST_COLUMNS,
  REPORT_LIST_COLUMNS,
  mediaListQuery,
  reportListQuery,
  resolveReportPhoto,
  resolveStationMedia,
  stationPhotoQueries,
} from './stationPhotos';
import type { GasStation, StationMedia } from '../types';

describe('the station list never downloads photos', () => {
  it('asks for report columns without the photo, which holds the whole picture as text', () => {
    expect(REPORT_LIST_COLUMNS).not.toContain('photo');
    expect(reportListQuery).not.toMatch(/(^|[=,])photo([,&]|$)/);
    expect(reportListQuery).not.toContain('select=*');
  });

  it('asks for media columns without the picture itself', () => {
    expect(MEDIA_LIST_COLUMNS).not.toContain('media_url');
    expect(mediaListQuery).not.toMatch(/media_url/);
    expect(mediaListQuery).not.toContain('select=*');
  });

  it('still asks for everything the station list shows from a report', () => {
    for (const column of ['id', 'station_id', 'author', 'status', 'status_label', 'created_at', 'cng_price_naira', 'photo_lat', 'photo_lng', 'likes', 'dislikes', 'is_photo_verified']) {
      expect(REPORT_LIST_COLUMNS).toContain(column);
    }
    for (const column of ['id', 'station_id', 'report_id', 'is_verified', 'photo_timestamp', 'perceptual_hash']) {
      expect(MEDIA_LIST_COLUMNS).toContain(column);
    }
  });

  it('never asks for who wrote a report or why it was hidden', () => {
    for (const column of ['user_id', 'hidden', 'hidden_reason', 'hidden_by', 'hidden_at', 'points_awarded']) {
      expect(REPORT_LIST_COLUMNS).not.toContain(column);
    }
  });
});

describe('stationPhotoQueries (what one station page fetches when it opens)', () => {
  const NOW = Date.parse('2026-12-05T08:00:00.000Z');
  const SINCE = encodeURIComponent('2026-11-28T08:00:00.000Z');

  it('keeps pictures on screen for 7 days', () => {
    expect(PHOTO_MAX_AGE_DAYS).toBe(7);
  });

  it('asks only for this station, only rows with a picture, and only from the last 7 days', () => {
    const q = stationPhotoQueries('pci-station-81', NOW);
    expect(q.reports).toBe(`select=id,photo&station_id=eq.pci-station-81&photo=not.is.null&created_at=gte.${SINCE}`);
    // A report's photo is also stored as its media item: those are taken from the report, never downloaded twice.
    expect(q.media).toBe(`select=id,media_url&station_id=eq.pci-station-81&report_id=is.null&media_url=not.is.null&created_at=gte.${SINCE}`);
  });

  it('encodes a station id that has odd characters', () => {
    expect(stationPhotoQueries('a&b=c d').reports).toContain('station_id=eq.a%26b%3Dc%20d');
  });
});

describe('resolveReportPhoto', () => {
  const NOW = Date.parse('2026-12-05T08:00:00.000Z');
  const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

  it('does not show a picture from a report older than 7 days, even one the phone still holds', () => {
    expect(resolveReportPhoto({ id: 'r1', photo: 'data:old', timestamp: daysAgo(8) }, { r1: 'data:old' }, NOW)).toBeUndefined();
  });
  it('shows one from within 7 days, and one whose time is not known', () => {
    expect(resolveReportPhoto({ id: 'r1', photo: 'data:new', timestamp: daysAgo(6.9) }, {}, NOW)).toBe('data:new');
    expect(resolveReportPhoto({ id: 'r1', photo: 'data:new', timestamp: '' }, {}, NOW)).toBe('data:new');
  });

  it('uses the photo the report already carries (a report just made on this phone)', () => {
    expect(resolveReportPhoto({ id: 'r1', photo: 'data:image/jpeg;base64,AAA' }, { r1: 'data:other' })).toBe('data:image/jpeg;base64,AAA');
  });
  it('uses the fetched photo when the report has none yet, and undefined when neither', () => {
    expect(resolveReportPhoto({ id: 'r1' }, { r1: 'data:fetched' })).toBe('data:fetched');
    expect(resolveReportPhoto({ id: 'r2' }, { r1: 'data:fetched' })).toBeUndefined();
  });
});

describe('resolveStationMedia', () => {
  const item = (id: string, mediaUrl = ''): StationMedia => ({ id, stationId: 's', mediaUrl, isVerified: true } as StationMedia);
  it('fills in the picture for each item that was fetched, and leaves the rest empty', () => {
    const result = resolveStationMedia([item('m1'), item('m2'), item('m3', 'data:local')], { media: { m1: 'data:one' }, reports: {} });
    expect(result.map((m) => m.mediaUrl)).toEqual(['data:one', '', 'data:local']);
  });
  it('does not change the items it was given', () => {
    const original = item('m1');
    resolveStationMedia([original], { media: { m1: 'data:one' }, reports: {} });
    expect(original.mediaUrl).toBe('');
  });
  it("uses the report's own photo for the media item made from that report", () => {
    const fromReport = { ...item('m1'), reportId: 'r1' };
    const result = resolveStationMedia([fromReport], { media: {}, reports: { r1: 'data:report' } });
    expect(result[0].mediaUrl).toBe('data:report');
  });
  it('shows nothing for a media item whose report photo is not available (a hidden report)', () => {
    const fromReport = { ...item('m1'), reportId: 'r-hidden' };
    expect(resolveStationMedia([fromReport], { media: {}, reports: {} })[0].mediaUrl).toBe('');
  });
  it('handles a station with no media', () => {
    expect(resolveStationMedia(undefined, { media: {}, reports: {} })).toEqual([]);
  });
});

describe('carryPhotos (a refresh must not lose a picture this phone already has)', () => {
  const station = (id: string, reports: { id: string; photo?: string }[], media: { id: string; mediaUrl: string }[] = []) =>
    ({ id, reports, stationMedia: media }) as unknown as GasStation;

  it('keeps the picture of a report made on this phone when the refreshed list has none', () => {
    const before = [station('s1', [{ id: 'r1', photo: 'data:mine' }, { id: 'r0' }])];
    const after = [station('s1', [{ id: 'r1' }, { id: 'r0' }])];
    const result = carryPhotos(before, after);
    expect(result[0].reports?.map((r) => r.photo)).toEqual(['data:mine', undefined]);
  });

  it('keeps media pictures the same way', () => {
    const before = [station('s1', [], [{ id: 'm1', mediaUrl: 'data:pic' }])];
    const after = [station('s1', [], [{ id: 'm1', mediaUrl: '' }])];
    expect(carryPhotos(before, after)[0].stationMedia?.[0].mediaUrl).toBe('data:pic');
  });

  it('does not overwrite a picture the refreshed list does carry, and ignores stations or reports it never had', () => {
    const before = [station('s1', [{ id: 'r1', photo: 'data:old' }])];
    const after = [station('s1', [{ id: 'r1', photo: 'data:new' }, { id: 'r2' }]), station('s2', [{ id: 'r9' }])];
    const result = carryPhotos(before, after);
    expect(result[0].reports?.map((r) => r.photo)).toEqual(['data:new', undefined]);
    expect(result[1].reports?.[0].photo).toBeUndefined();
  });

  it('uses every earlier copy of a station, so a copy without the picture cannot hide one that has it', () => {
    const withPhoto = station('s1', [{ id: 'r1', photo: 'data:mine' }]);
    const without = station('s1', [{ id: 'r1' }]);
    const after = [station('s1', [{ id: 'r1' }])];
    expect(carryPhotos([withPhoto, without], after)[0].reports?.[0].photo).toBe('data:mine');
    expect(carryPhotos([without, withPhoto], after)[0].reports?.[0].photo).toBe('data:mine');
  });

  it('returns the same station objects when there is nothing to carry', () => {
    const after = [station('s1', [{ id: 'r1' }])];
    expect(carryPhotos([station('s1', [{ id: 'r1' }])], after)[0]).toBe(after[0]);
  });
});
