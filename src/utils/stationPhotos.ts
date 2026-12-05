import type { GasStation, StationMedia } from '../types';

/**
 * A report photo is stored as a data URL (the whole picture as text, 100 to 600 KB) in `station_reports.photo`,
 * and again in `station_media.media_url`. The station list loads every report and media row on every visit and
 * every few minutes, so it must never ask for those two columns: that alone was about 7 MB a refresh and used
 * up the project's monthly data allowance. A station's pictures are fetched when its page opens instead.
 */
export const REPORT_LIST_COLUMNS = [
  'id',
  'station_id',
  'author',
  'author_avatar',
  'verified',
  'is_photo_verified',
  'verification_level',
  'verification_weight',
  'timestamp',
  'status',
  'status_label',
  'wait_minutes',
  'comment',
  'likes',
  'dislikes',
  'created_at',
  'cng_price_naira',
  'photo_lat',
  'photo_lng',
] as const;

export const MEDIA_LIST_COLUMNS = [
  'id',
  'station_id',
  'report_id',
  'is_verified',
  'geo_lat',
  'geo_lng',
  'geo_accuracy_meters',
  'photo_timestamp',
  'perceptual_hash',
] as const;

export const reportListQuery = `select=${REPORT_LIST_COLUMNS.join(',')}&order=created_at.desc`;
export const mediaListQuery = `select=${MEDIA_LIST_COLUMNS.join(',')}`;

/** The two reads a station page makes when it opens: only this station's pictures. */
export function stationPhotoQueries(stationId: string): { reports: string; media: string } {
  const id = encodeURIComponent(stationId);
  return {
    reports: `select=id,photo&station_id=eq.${id}&photo=not.is.null`,
    // A report's photo is stored a second time as its media item; only media with no report is fetched.
    media: `select=id,media_url&station_id=eq.${id}&report_id=is.null&media_url=not.is.null`,
  };
}

/** The picture for a report: the one it already carries (made on this phone), else the one fetched for the page. */
export function resolveReportPhoto(report: { id: string; photo?: string }, fetched: Record<string, string>): string | undefined {
  return report.photo || fetched[report.id] || undefined;
}

/**
 * The station's media with each picture filled in: from the item's own fetch, or from the report it was made
 * from. Items with neither keep an empty `mediaUrl` and are not shown.
 */
export function resolveStationMedia(media: StationMedia[] | undefined, fetched: StationPhotos): StationMedia[] {
  return (media ?? []).map((m) => ({
    ...m,
    mediaUrl: m.mediaUrl || fetched.media[m.id] || (m.reportId ? fetched.reports[m.reportId] : '') || '',
  }));
}

/** Pictures fetched for one station page, keyed by report id and by media id. */
export type StationPhotos = { reports: Record<string, string>; media: Record<string, string> };

/**
 * A refresh brings stations without pictures. A report made on this phone still has its picture in memory, so
 * put those back (by report and media id) instead of letting the thumbnail disappear. Stations with nothing to
 * put back are returned as they are.
 */
export function carryPhotos(previous: GasStation[], next: GasStation[]): GasStation[] {
  // Every earlier copy of a station counts, so a copy that lacks a picture cannot hide one that has it.
  const reportPhotos = new Map<string, Map<string, string>>();
  const mediaUrls = new Map<string, Map<string, string>>();
  for (const old of previous) {
    const reports = reportPhotos.get(old.id) ?? new Map<string, string>();
    for (const r of old.reports ?? []) if (r.photo) reports.set(r.id, r.photo);
    reportPhotos.set(old.id, reports);
    const media = mediaUrls.get(old.id) ?? new Map<string, string>();
    for (const m of old.stationMedia ?? []) if (m.mediaUrl) media.set(m.id, m.mediaUrl);
    mediaUrls.set(old.id, media);
  }
  return next.map((station) => {
    const photos = reportPhotos.get(station.id);
    const urls = mediaUrls.get(station.id);
    if (!photos && !urls) return station;
    const needsReport = (station.reports ?? []).some((r) => !r.photo && photos?.has(r.id));
    const needsMedia = (station.stationMedia ?? []).some((m) => !m.mediaUrl && urls?.has(m.id));
    if (!needsReport && !needsMedia) return station;
    return {
      ...station,
      reports: (station.reports ?? []).map((r) => (!r.photo && photos?.has(r.id) ? { ...r, photo: photos.get(r.id) } : r)),
      stationMedia: (station.stationMedia ?? []).map((m) => (!m.mediaUrl && urls?.has(m.id) ? { ...m, mediaUrl: urls.get(m.id) as string } : m)),
    };
  });
}
