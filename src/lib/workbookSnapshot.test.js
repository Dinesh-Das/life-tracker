import { describe, expect, it } from 'vitest';
import { decodeWorkbookCells } from './workbookSnapshot';

describe('workbook snapshot', () => {
    it('preserves formulas, literal equals signs, types and distant cells', () => {
        const result = decodeWorkbookCells({ sheets: [{ properties: { title: 'Logs' }, data: [{
            startRow: 1, startColumn: 2, rowData: [{ values: [
                { userEnteredValue: { formulaValue: '=1+1' } },
                { userEnteredValue: { stringValue: '=literal' } },
                { userEnteredValue: { numberValue: 0 } },
                { userEnteredValue: { boolValue: false } },
            ] }],
        }] }] });
        expect(result.sheets.Logs).toEqual([[], ['', '', '', '=literal', 0, false]]);
        expect(result.formulas).toEqual([{ sheet: 'Logs', row: 1, column: 2, formula: '=1+1' }]);
    });
});
