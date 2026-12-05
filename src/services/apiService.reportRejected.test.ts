import { beforeEach, describe, expect, it, vi } from 'vitest';

const insert = vi.fn();
const rpc = vi.fn(async () => ({ error: null }));
vi.mock('./supabaseClient', () => ({
  isSupabaseConfigured: true,
  getSupabase: vi.fn(async () => ({ from: () => ({ insert }), rpc })),
  restSelect: vi.fn(async () => null),
  restRpc: vi.fn(async () => null),
}));

import { apiService, ReportRejectedError } from './apiService';
import { INITIAL_STATIONS } from '../data/mockData';
import type { DriverReport } from '../types';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  insert.mockReset();
  rpc.mockClear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

const station = INITIAL_STATIONS[0];
const report = { id: 'report-test-1', author: 'A', status: 'full', statusLabel: 'x', comment: '', likes: 0, photo: 'data:image/jpeg;base64,AAAA' } as unknown as DriverReport;

describe('apiService.submitReport when the database refuses the report', () => {
  it('throws instead of pretending it was posted, and does not keep it on the phone or change the status', async () => {
    insert.mockResolvedValue({ error: { message: 'REPORT_TOO_FAR' } });
    await expect(apiService.submitReport(station.id, report, 'full')).rejects.toBeInstanceOf(ReportRejectedError);
    expect([...store.values()].join('')).not.toContain('report-test-1');
    expect(rpc).not.toHaveBeenCalled();
  });
});
