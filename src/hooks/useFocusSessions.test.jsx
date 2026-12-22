import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ readDataRows: vi.fn() }));
vi.mock('../lib/sheetsApi', () => ({ readDataRows: mocks.readDataRows, batchWrite: vi.fn(), appendRows: vi.fn() }));
vi.mock('../lib/sheetScaffold', () => ({ ensureFocusSheet: vi.fn() }));
vi.mock('react-hot-toast', () => {
    const toast = vi.fn();
    toast.success = vi.fn();
    toast.error = vi.fn();
    return { default: toast };
});
import { useFocusSessions } from './useFocusSessions';
import { pendingWorkbookCount } from '../lib/syncQueue';

let root;
let current;
function Probe() { current = useFocusSessions('sheet'); return null; }
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    mocks.readDataRows.mockResolvedValue([]);
    root = createRoot(document.createElement('div'));
});
afterEach(async () => {
    await act(async () => root.unmount());
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    localStorage.clear();
});
describe('offline focus sessions', () => {
    it('restores pending minutes and queues the linked habit action', async () => {
        await act(async () => root.render(<Probe />));
        await act(async () => current.logSession(25, 'WORK', { id: 'session-1' }));
        expect(current.todayMinutes).toBe(25);
        expect(pendingWorkbookCount('sheet')).toBe(2);
        await act(async () => current.reload());
        expect(current.todayMinutes).toBe(25);
        expect(current.totalSessions).toBe(1);
    });
});
