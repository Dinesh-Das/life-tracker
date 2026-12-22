import { getSpreadsheet, batchRead, colIndexToLabel } from './sheetsApi';
import { format } from 'date-fns';
import { pendingWorkbookCount, withWorkbookWriteBarrier } from './syncQueue';
import { readWorkbookSnapshot } from './workbookSnapshot';

export function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

function escapeCsvCell(c) {
    let s = c === null || c === undefined ? '' : String(c);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Data sovereignty in one click — export every tab of the LifeTracker
 * spreadsheet as a single JSON or CSV download.
 */
export async function exportAllData(spreadsheetId, fmt = 'json') {
    const snapshot = await createWorkbookSnapshot(spreadsheetId);
    const data = snapshot.sheets;
    const titles = Object.keys(data);

    const stamp = format(new Date(), 'yyyy-MM-dd');
    if (fmt === 'json') {
        const payload = { format: 'lifetracker-backup', version: 4, createdAt: new Date().toISOString(), ...snapshot };
        download(`lifetracker-export-${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json');
    } else {
        for (const { sheet, row, column, formula } of snapshot.formulas) data[sheet][row][column] = formula;
        const sections = titles.map(t => {
            const rows = (data[t] || []).map(r => r.map(escapeCsvCell).join(','));
            return `# Sheet: ${t}\n${rows.join('\n')}`;
        });
        download(`lifetracker-export-${stamp}.csv`, sections.join('\n\n'), 'text/csv');
    }
}

export async function createWorkbookSnapshot(spreadsheetId) {
    return withWorkbookWriteBarrier(spreadsheetId, async () => {
        if (pendingWorkbookCount(spreadsheetId)) throw new Error('Sync pending changes before exporting or backing up.');
        return readWorkbookSnapshot(spreadsheetId);
    });
}

export async function collectAllData(spreadsheetId) {
    const options = { forceRefresh: true, allowOfflineFallback: false };
    const spreadsheet = await getSpreadsheet(spreadsheetId, options);
    const titles = spreadsheet.sheets.map(s => s.properties.title);
    const ranges = spreadsheet.sheets.map(({ properties: p }) =>
        `'${p.title.replaceAll("'", "''")}'!A:${colIndexToLabel((p.gridProperties?.columnCount || 26) - 1)}`);
    const results = ranges.length ? await batchRead(spreadsheetId, ranges, options) : [];

    const data = {};
    titles.forEach((t, i) => {
        data[t] = results[i]?.values || [];
    });

    return data;
}
