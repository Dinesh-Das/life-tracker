import { describe, expect, it } from 'vitest';
import { buildSkipTokenRequests } from './skipTokenTransaction';

describe('skip token transactions', () => {
    it('claims the same slot on every device and writes markers in the same batch', () => {
        const ids = new Map([['Jan 2026', 42], ['Streaks', 9]]);
        const writes = [
            { range: "'Jan 2026'!B6", values: [['S']] },
            { range: 'Streaks!A3:E3', values: [['_skipTokens', 1, '', '', '']] },
        ];
        const first = buildSkipTokenRequests(ids, 1, '2026-01-01', writes, true);
        const other = buildSkipTokenRequests(ids, 1, '2026-01-02', writes, true);
        expect(first[0].createDeveloperMetadata.developerMetadata.metadataId)
            .toBe(other[0].createDeveloperMetadata.developerMetadata.metadataId);
        expect(first[1].updateCells.start).toEqual({ sheetId: 42, rowIndex: 5, columnIndex: 1 });
        expect(first[2].appendCells.sheetId).toBe(9);
        expect(buildSkipTokenRequests(ids, 2, '2026-01-02', writes)[0].createDeveloperMetadata.developerMetadata.metadataId)
            .not.toBe(first[0].createDeveloperMetadata.developerMetadata.metadataId);
    });
});
