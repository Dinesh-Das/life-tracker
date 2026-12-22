import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ readDataRows: vi.fn() }));
vi.mock('../lib/sheetsApi', () => ({
    readDataRows: mocks.readDataRows, batchWrite: vi.fn(), appendRows: vi.fn(),
}));
vi.mock('../lib/sheetScaffold', () => ({
    ensureMetricsSheet: vi.fn(), ensureSleepSheet: vi.fn(), ensureDailyWinsSheet: vi.fn(),
}));
vi.mock('react-hot-toast', () => {
    const toast = vi.fn();
    toast.error = vi.fn();
    return { default: toast };
});

import { useMetrics } from './useMetrics';
import { useSleep } from './useSleep';
import { useWins } from './useWins';
import { getPendingDateRow, resilientUpsertDateRow } from '../lib/syncQueue';

const date = '2026-09-07';
let root;
let latest;
function Probe({ useLog }) {
    latest = useLog('sheet', date);
    return null;
}

beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    root = createRoot(document.createElement('div'));
});
afterEach(async () => {
    await act(async () => root.unmount());
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    localStorage.clear();
});

describe('daily logs with pending offline edits', () => {
    it.each([
        { useLog: useMetrics, range: 'MetricsLogs!A:C', cached: [date, '', ''], pending: [date, '2', ''],
            check: () => latest.data.water, edit: () => latest.saveMetric('weight', '70'), expected: [date, '2', '70'] },
        { useLog: useSleep, range: 'SleepLogs!A:F', cached: [date, '23:00', '06:00', 7, '', ''],
            pending: [date, '22:00', '06:00', 8, '', ''], check: () => latest.data.bedtime,
            edit: () => latest.saveSleep('quality', '4'), expected: [date, '22:00', '06:00', 8, '4', ''] },
        { useLog: useWins, range: 'DailyWins!A:F', cached: [date, '', '', '', '', ''],
            pending: [date, 'walk', '', '', '', ''], check: () => latest.wins.Physical,
            edit: () => latest.saveWin('Mental', 'read'), expected: [date, 'walk', 'read', '', '', ''] },
    ])('preserves pending $range fields on reload and another edit', async ({ useLog, range, cached, pending, check, edit, expected }) => {
        mocks.readDataRows.mockResolvedValue([cached]);
        await resilientUpsertDateRow('sheet', range, pending);
        await act(async () => root.render(<Probe useLog={useLog} />));
        await vi.waitFor(() => expect(latest.loading).toBe(false));
        expect(check()).toBe(pending[1]);
        act(() => edit());
        await act(async () => latest.flushPending());
        expect(getPendingDateRow('sheet', range, date)).toEqual(expected);
    });
});
