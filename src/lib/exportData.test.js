import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ pendingWorkbookCount: vi.fn(), readWorkbookSnapshot: vi.fn() }));
vi.mock('./syncQueue', () => ({
    pendingWorkbookCount: mocks.pendingWorkbookCount,
    withWorkbookWriteBarrier: (_id, operation) => operation(),
}));
vi.mock('./workbookSnapshot', () => ({ readWorkbookSnapshot: mocks.readWorkbookSnapshot }));
vi.mock('./sheetsApi', () => ({}));
import { createWorkbookSnapshot } from './exportData';

beforeEach(() => vi.clearAllMocks());
describe('workbook exports', () => {
    it('refuses to produce an incomplete snapshot while changes are pending', async () => {
        mocks.pendingWorkbookCount.mockReturnValue(1);
        await expect(createWorkbookSnapshot('sheet')).rejects.toThrow('Sync pending changes');
        expect(mocks.readWorkbookSnapshot).not.toHaveBeenCalled();
    });
    it('reads a fresh snapshot when the workbook has no pending changes', async () => {
        mocks.pendingWorkbookCount.mockReturnValue(0);
        mocks.readWorkbookSnapshot.mockResolvedValue({ sheets: { Logs: [['Date']] }, formulas: [] });
        await expect(createWorkbookSnapshot('sheet')).resolves.toEqual({ sheets: { Logs: [['Date']] }, formulas: [] });
    });
});
