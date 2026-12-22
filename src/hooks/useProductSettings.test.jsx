import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ loadProductSettings: vi.fn(), saveProductSetting: vi.fn() }));
vi.mock('../lib/productSettings', () => mocks);
import { useProductSettings } from './useProductSettings';

let root;
let current;
function Probe() { current = useProductSettings('settings-test'); return null; }
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => root.unmount()); });
describe('product settings', () => {
    it('surfaces load errors and retains the last known pause settings', async () => {
        mocks.loadProductSettings.mockResolvedValueOnce({ pauseFrom: '2026-01-01' });
        await act(async () => root.render(<Probe />));
        expect(current.settings.pauseFrom).toBe('2026-01-01');
        mocks.loadProductSettings.mockRejectedValueOnce(new Error('offline'));
        await act(async () => current.reload());
        expect(current.error.message).toBe('offline');
        expect(current.settings.pauseFrom).toBe('2026-01-01');
        expect(current.loading).toBe(false);
    });
});
