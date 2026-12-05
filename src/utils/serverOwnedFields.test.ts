import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHOTO_BUDGET } from './photoBudget';
import { calculateVerificationMetadata } from '../services/apiService';

/**
 * supabase/server-owned-fields.sql overwrites fields the app also sends. If the two drift apart, honest
 * reports are shown with different words, or refused. Behaviour itself is checked in the database by
 * supabase/verify-server-owned-fields.sql.
 */
const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const sql = () => read('supabase/server-owned-fields.sql');

describe('the database writes the same words and limits as the app (supabase/server-owned-fields.sql)', () => {
  it('labels a report exactly as the report form does, for fuel and electric stations', () => {
    const labels = [...read('src/components/ReportStatusModal.tsx').matchAll(/'(Reported [^']+)'/g)].map((m) => m[1]);
    expect(labels).toHaveLength(6);
    for (const label of labels) expect(sql()).toContain(`'${label}'`);
  });

  it('labels the station as the app does', () => {
    for (const label of ['Full stock', 'Queuing', 'Out of gas']) {
      expect(read('src/services/apiService.ts')).toContain(`'${label}'`);
      expect(sql()).toContain(`'${label}'`);
    }
  });

  it('records the verification the app records for a live photo', () => {
    const { verificationLevel, verificationWeight } = calculateVerificationMetadata({ verified: true, isPhotoVerified: true } as never);
    expect(sql()).toContain(`new.verification_level := '${verificationLevel}';`);
    expect(sql()).toContain(`new.verification_weight := ${verificationWeight.toFixed(1)};`);
  });

  it('leaves plenty of room above the size the phone compresses photos to', () => {
    const cap = Number(/length\(p\) <= (\d+)/.exec(sql())?.[1]);
    expect(cap).toBeGreaterThanOrEqual(PHOTO_BUDGET * 4);
    expect(cap).toBeLessThan(1_000_000);
  });

  it('still accepts the larger camera photos of installed copies that have not updated', () => {
    // Before photos were held to PHOTO_BUDGET, the largest one stored was 605,907 characters.
    const cap = Number(/length\(p\) <= (\d+)/.exec(sql())?.[1]);
    expect(cap).toBeGreaterThanOrEqual(605_907 * 1.5);
  });

  it('can be tried inside a transaction that is rolled back', () => {
    expect(sql()).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(read('supabase/verify-server-owned-fields.sql')).toMatch(/raise exception 'VERIFY \(nothing was saved\):%', r;/);
  });
});
