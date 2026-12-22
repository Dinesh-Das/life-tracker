import { readWorkbookCells } from './sheetsApi';

export function decodeWorkbookCells(workbook) {
    const sheets = {};
    const formulas = [];
    for (const sheet of workbook.sheets || []) {
        const title = sheet.properties.title;
        const rows = [];
        for (const block of sheet.data || []) {
            (block.rowData || []).forEach((rowData, rowOffset) => {
                const row = (block.startRow || 0) + rowOffset;
                (rowData.values || []).forEach((cell, columnOffset) => {
                    const value = cell.userEnteredValue;
                    if (!value) return;
                    const column = (block.startColumn || 0) + columnOffset;
                    while (rows.length <= row) rows.push([]);
                    while (rows[row].length <= column) rows[row].push('');
                    if (value.formulaValue !== undefined) formulas.push({ sheet: title, row, column, formula: value.formulaValue });
                    else rows[row][column] = value.stringValue ?? value.numberValue ?? value.boolValue ?? '';
                });
            });
        }
        sheets[title] = rows;
    }
    return { sheets, formulas };
}

export async function readWorkbookSnapshot(spreadsheetId) {
    return decodeWorkbookCells(await readWorkbookCells(spreadsheetId));
}
