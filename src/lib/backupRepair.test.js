import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    addSheet: vi.fn(),
    batchClear: vi.fn(),
    batchWrite: vi.fn(),
    ensureSheetGrid: vi.fn(),
    writeWorkbookFormulas: vi.fn(),
    getSpreadsheet: vi.fn(),
    collectAllData: vi.fn(),
    retireQueuedForRestoredSheets: vi.fn(),
    withWorkbookWriteBarrier: vi.fn((_spreadsheetId, operation) => operation()),
}));

vi.mock('./sheetsApi', () => ({
    addSheet: mocks.addSheet,
    batchClear: mocks.batchClear,
    batchWrite: mocks.batchWrite,
    ensureSheetGrid: mocks.ensureSheetGrid,
    writeWorkbookFormulas: mocks.writeWorkbookFormulas,
    colIndexToLabel: index => String.fromCharCode(65 + index),
    getSpreadsheet: mocks.getSpreadsheet,
}));
vi.mock('./exportData', () => ({
    collectAllData: mocks.collectAllData,
    createWorkbookSnapshot: vi.fn(),
    download: vi.fn(),
}));
vi.mock('./habitRepository', () => ({
    ensureHabitsSheet: vi.fn(),
    loadAllHabits: vi.fn(),
    migrateHabitIdsAcrossMonths: vi.fn(),
}));
vi.mock('./sheetScaffold', () => ({
    ensureAppSettingsSheet: vi.fn(),
    ensureDailyStateSheet: vi.fn(),
    ensureFocusSheet: vi.fn(),
    ensureMetricsSheet: vi.fn(),
}));
vi.mock('./syncQueue', () => ({
    retireQueuedForRestoredSheets: mocks.retireQueuedForRestoredSheets,
    withWorkbookWriteBarrier: mocks.withWorkbookWriteBarrier,
}));

import { restoreBackup, validateWorkbook } from './backupRepair';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSpreadsheet.mockResolvedValue({ sheets: [{ properties: { title: 'Habits' } }] });
    mocks.collectAllData.mockResolvedValue({ Habits: [['ID', 'Habit Name']] });
    mocks.batchWrite.mockResolvedValue({});
    mocks.batchClear.mockResolvedValue({});
});

describe('restoreBackup', () => {
    it('accepts the journal header created by the scaffold', async () => {
        mocks.getSpreadsheet.mockResolvedValue({ sheets: [{ properties: { title: 'JournalLogs' } }] });
        mocks.collectAllData.mockResolvedValue({ JournalLogs: [['Date', 'Morning Gratitude', 'Evening Review', 'Primary Focus']] });
        const result = await validateWorkbook('sheet');
        expect(result.issues).not.toContainEqual({ type: 'header', title: 'JournalLogs' });
    });
    it('rejects malformed rows before reading or clearing the workbook', async () => {
        await expect(restoreBackup('sheet', { sheets: { Habits: ['not-a-row'] } })).rejects.toThrow('Invalid row data');
        expect(mocks.getSpreadsheet).not.toHaveBeenCalled();
        expect(mocks.batchClear).not.toHaveBeenCalled();
    });

    it('does not clear current data when replacement writes fail', async () => {
        mocks.batchWrite.mockRejectedValue(new Error('network failed'));
        const backup = { sheets: { Habits: [['ID', 'Habit Name'], ['h1', 'Walk']] } };

        await expect(restoreBackup('sheet', backup)).rejects.toThrow('network failed');

        expect(mocks.batchWrite).toHaveBeenCalledOnce();
        expect(mocks.batchClear).not.toHaveBeenCalled();
        expect(mocks.retireQueuedForRestoredSheets).not.toHaveBeenCalled();
    });

    it('serializes restore with workbook writes and invalidates pre-restore queued operations', async () => {
        const backup = { sheets: { Habits: [['ID', 'Habit Name'], ['h1', 'Walk']] } };

        await restoreBackup('sheet', backup);

        expect(mocks.withWorkbookWriteBarrier).toHaveBeenCalledWith('sheet', expect.any(Function));
        expect(mocks.batchWrite).toHaveBeenCalledOnce();
        expect(mocks.batchClear).toHaveBeenCalledOnce();
        expect(mocks.retireQueuedForRestoredSheets).toHaveBeenCalledWith('sheet', ['Habits']);
    });

    it('restores formulas after writing values and clearing old cells', async () => {
        const formulas = [{ sheet: 'Habits', row: 1, column: 1, formula: '=1+1' }];
        await restoreBackup('sheet', { sheets: { Habits: [['ID', 'Value'], ['h1', '']] }, formulas });
        expect(mocks.writeWorkbookFormulas).toHaveBeenCalledWith('sheet', formulas);
        expect(mocks.ensureSheetGrid).toHaveBeenCalled();
    });

    it('rejects invalid formulas before modifying the workbook', async () => {
        await expect(restoreBackup('sheet', { sheets: { Habits: [['ID']] },
            formulas: [{ sheet: 'Habits', row: 4, column: 0, formula: '=1' }] })).rejects.toThrow('Invalid backup formula');
        expect(mocks.getSpreadsheet).not.toHaveBeenCalled();
    });
});
