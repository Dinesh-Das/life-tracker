import { describe, expect, it } from 'vitest';
import { applyPendingSheetWrites } from './pendingSheetWrites';

describe('pending sheet writes', () => {
    it('overlays queued edits in order without mutating cached rows', () => {
        const cached = [['Walk', '']];
        const result = applyPendingSheetWrites(cached, 'Jan 2026', 6, [
            { range: "'Jan 2026'!B6", values: [['✓']] },
            { range: "'Jan 2026'!B6", values: [['S']] },
            { range: "'Feb 2026'!B6", values: [['✓']] },
        ]);
        expect(result).toEqual([['Walk', 'S']]);
        expect(cached).toEqual([['Walk', '']]);
    });
});
