import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reportRejectionMessage } from './reportRejection';
import { REPORT_GEOFENCE_METERS } from './geofencePresence';

describe('reportRejectionMessage', () => {
  it('says why the database refused a report', () => {
    expect(reportRejectionMessage('REPORT_TOO_FAR')).toBe("Your report wasn't posted: you need to be within 1 km of the station.");
    expect(reportRejectionMessage('new row violates: REPORT_PROOF_REQUIRED')).toBe(
      "Your report wasn't posted: it needs a live photo and your location at the station.",
    );
    expect(reportRejectionMessage('Rate limit exceeded, try again later')).toBe("Your report wasn't posted: too many reports just now. Try again in a few minutes.");
  });
  it('says to try again for anything else, including a lost connection', () => {
    const generic = "Your report wasn't posted. Check your connection and try again.";
    expect(reportRejectionMessage('TypeError: Failed to fetch')).toBe(generic);
    expect(reportRejectionMessage('')).toBe(generic);
  });
});

describe('the database enforces the same rule as the app (supabase/require-report-proof.sql)', () => {
  const sql = readFileSync(join(__dirname, '../../supabase/require-report-proof.sql'), 'utf8');
  it('uses the same distance', () => {
    expect(sql).toContain(`v_away > ${REPORT_GEOFENCE_METERS}`);
  });
  it('requires a photo and the position it was taken at, before every insert', () => {
    expect(sql).toMatch(/new\.photo is null or length\(new\.photo\) < 100 or new\.photo_lat is null or new\.photo_lng is null/);
    expect(sql).toMatch(/before insert on public\.station_reports/);
  });
  it('sets the report time itself, so a report cannot be dated into the future to stay live', () => {
    expect(sql).toContain('new.created_at := now();');
  });
});
