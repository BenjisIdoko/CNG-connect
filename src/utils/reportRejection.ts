import { REPORT_GEOFENCE_METERS } from './geofencePresence';

/**
 * The sentence for a driver whose report the database refused. The database has the last word on where a
 * report may come from (supabase/require-report-proof.sql raises REPORT_TOO_FAR or REPORT_PROOF_REQUIRED).
 */
export function reportRejectionMessage(error: string): string {
  const start = "Your report wasn't posted";
  if (error.includes('REPORT_TOO_FAR')) return `${start}: you need to be within ${REPORT_GEOFENCE_METERS / 1000} km of the station.`;
  if (error.includes('REPORT_PROOF_REQUIRED')) return `${start}: it needs a live photo and your location at the station.`;
  if (/rate limit|too many/i.test(error)) return `${start}: too many reports just now. Try again in a few minutes.`;
  return `${start}. Check your connection and try again.`;
}
