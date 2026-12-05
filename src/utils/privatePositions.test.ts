import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEDIA_LIST_COLUMNS, REPORT_LIST_COLUMNS } from './stationPhotos';

/**
 * supabase/private-report-positions.sql takes drivers' positions out of public reads. Installed copies of the
 * app still ask for the position columns by name, so the columns must stay (empty); taking them away would make
 * every report disappear for those drivers. Behaviour itself is checked in the database by
 * supabase/verify-private-report-positions.sql.
 */
const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const sql = () => read('supabase/private-report-positions.sql').replace(/--.*$/gm, '');

describe('private report positions (supabase/private-report-positions.sql)', () => {
  it('keeps every column installed apps ask for, and their right to read it', () => {
    expect([...REPORT_LIST_COLUMNS]).toEqual(expect.arrayContaining(['photo_lat', 'photo_lng']));
    expect([...MEDIA_LIST_COLUMNS]).toEqual(expect.arrayContaining(['geo_lat', 'geo_lng', 'geo_accuracy_meters']));
    expect(sql()).not.toMatch(/drop\s+column/i);
    expect(sql()).not.toMatch(/revoke[^;]*\bon\s+(table\s+)?(public\.)?station_(reports|media)\b/i);
  });

  it('removes the position only after the 1 km rule has seen it', () => {
    const name = /create trigger (\w+) before insert on public\.station_reports/i.exec(sql())?.[1] ?? '';
    // triggers of the same kind run in name order
    expect(name > 'require_report_proof').toBe(true);
    expect(name > 'server_fields_station_reports').toBe(true);
  });

  it('can be tried inside a transaction that is rolled back', () => {
    expect(sql()).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(read('supabase/verify-private-report-positions.sql')).toMatch(/raise exception 'VERIFY \(nothing was saved\):%', r;/);
  });
});
