import { format } from 'date-fns';
import { addSheet, batchClear, batchWrite, colIndexToLabel, ensureSheetGrid, getSpreadsheet, writeWorkbookFormulas } from './sheetsApi';
import { collectAllData, createWorkbookSnapshot, download } from './exportData';
import { JOURNAL_HEADERS } from './sheetHeaders';
import { clearSkipTokenClaims } from './skipTokenTransaction';
import { ensureHabitsSheet, loadAllHabits, migrateHabitIdsAcrossMonths } from './habitRepository';
import { ensureAppSettingsSheet, ensureDailyStateSheet, ensureFocusSheet, ensureMetricsSheet } from './sheetScaffold';
import { retireQueuedForRestoredSheets, withWorkbookWriteBarrier } from './syncQueue';

const REQUIRED = {
    Settings: ['ID', 'Habit Name'],
    Habits: ['ID', 'Habit Name'],
    DailyState: ['Date', 'Mental Score', 'Updated At'],
    AppSettings: ['Key', 'Value', 'Updated At'],
    Streaks: ['Habit ID', 'Current Streak', 'Best Streak', 'Last Done Date', 'Total Days'],
    DailyWins: ['Date', 'Physical', 'Mental', 'Social', 'Financial', 'Spiritual'],
    JournalLogs: JOURNAL_HEADERS,
    FocusLogs: ['Date', 'Start Time', 'Minutes', 'Mode', 'Session ID'],
    Weekly: ['Week Key', 'Year', 'Month', 'Day Index', 'Task ID', 'Task Text', '✓ Done', 'Created', 'Order'],
    Female: ['Date', 'Cycle Day', 'Phase', 'Flow Level', 'Mood', 'Energy (1-10)', 'Symptoms', 'Notes', 'Period Start?', 'Period End?', 'Sleep Quality', 'Cramps'],
    SleepLogs: ['Date', 'Bedtime', 'Wake Time', 'Hours', 'Quality (1-5)', 'Nap (min)'],
    MetricsLogs: ['Date', 'Water (L)', 'Weight'],
};

const MAX_RESTORE_COLUMNS = 18278;
const MAX_RESTORE_CELLS = 500_000;
const INVALID_SHEET_TITLE_CHARS = ['\\', '/', '?', '*', '[', ']', ':'];

function validateBackupSheets(sheets) {
    if (!sheets || typeof sheets !== 'object' || Array.isArray(sheets)) {
        throw new Error('Not a LifeTracker backup');
    }
    let cells = 0;
    Object.entries(sheets).forEach(([title, rows]) => {
        if (!title || title.length > 100 || INVALID_SHEET_TITLE_CHARS.some(char => title.includes(char))) {
            throw new Error(`Invalid sheet title in backup: ${title || '(empty)'}`);
        }
        if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row))) {
            throw new Error(`Invalid row data in backup sheet: ${title}`);
        }
        const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
        cells += width * rows.length;
        rows.forEach(row => {
            if (row.length > MAX_RESTORE_COLUMNS) {
            throw new Error(`Backup sheet ${title} has too many columns`);
            }
            row.forEach(cell => {
                const valid = cell === null || cell === undefined ||
                    ['string', 'number', 'boolean'].includes(typeof cell);
                if (!valid) throw new Error(`Unsupported cell value in backup sheet: ${title}`);
            });
        });
    });
    if (cells > MAX_RESTORE_CELLS) throw new Error('Backup is too large to restore safely in one operation');
    return sheets;
}

function validateFormulas(sheets, formulas = []) {
    if (!Array.isArray(formulas)) throw new Error('Invalid backup formulas');
    for (const item of formulas) {
        if (!item || !Object.hasOwn(sheets, item.sheet) || !Number.isInteger(item.row) || item.row < 0 ||
            item.row >= sheets[item.sheet].length || !Number.isInteger(item.column) || item.column < 0 ||
            item.column >= sheets[item.sheet][item.row].length || typeof item.formula !== 'string' || !item.formula.startsWith('=')) {
            throw new Error('Invalid backup formula');
        }
    }
    return formulas;
}

export async function createBackup(spreadsheetId) {
    const snapshot = await createWorkbookSnapshot(spreadsheetId);
    const payload = { format: 'lifetracker-backup', version: 4, createdAt: new Date().toISOString(), ...snapshot };
    download(`lifetracker-backup-${format(new Date(), 'yyyy-MM-dd-HHmm')}.json`, JSON.stringify(payload, null, 2), 'application/json');
    return { tabs: Object.keys(snapshot.sheets).length };
}

export async function validateWorkbook(spreadsheetId) {
    const [metadata, data] = await Promise.all([getSpreadsheet(spreadsheetId, {
        forceRefresh: true,
        allowOfflineFallback: false,
    }), collectAllData(spreadsheetId)]);
    const titles = new Set(metadata.sheets.map(sheet => sheet.properties.title));
    const issues = [];
    Object.entries(REQUIRED).forEach(([title, headers]) => {
        if (!titles.has(title)) issues.push({ type: 'missing-tab', title });
        else if (headers.some((header, index) => String(data[title]?.[0]?.[index] || '') !== header)) issues.push({ type: 'header', title });
    });
    const ids = (data.Habits || []).slice(1).map(row => String(row[0] || '')).filter(Boolean);
    const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (duplicateIds.length) issues.push({ type: 'duplicate-habit-id', count: new Set(duplicateIds).size });
    for (const title of ['DailyState', 'DailyWins', 'JournalLogs']) {
        const dates = (data[title] || []).slice(1).map(row => String(row[0] || '')).filter(Boolean);
        const duplicates = dates.filter((date, index) => dates.indexOf(date) !== index);
        if (duplicates.length) issues.push({ type: 'duplicate-date', title, count: new Set(duplicates).size });
    }
    return { healthy: issues.length === 0, issues, tabs: titles.size, habits: ids.length };
}

export async function repairWorkbook(spreadsheetId) {
    const metadata = await getSpreadsheet(spreadsheetId, {
        forceRefresh: true,
        allowOfflineFallback: false,
    });
    const titles = new Set(metadata.sheets.map(sheet => sheet.properties.title));
    const data = await collectAllData(spreadsheetId);
    const writes = [];
    for (const [title, headers] of Object.entries(REQUIRED)) {
        if (!titles.has(title)) await addSheet(spreadsheetId, title);
        if (!titles.has(title) || headers.some((header, index) => String(data[title]?.[0]?.[index] || '') !== header)) {
            writes.push({ range: `'${title}'!A1:${String.fromCharCode(64 + headers.length)}1`, values: [headers] });
        }
    }
    if (writes.length) await batchWrite(spreadsheetId, writes);
    await Promise.all([ensureHabitsSheet(spreadsheetId), ensureDailyStateSheet(spreadsheetId), ensureAppSettingsSheet(spreadsheetId), ensureFocusSheet(spreadsheetId), ensureMetricsSheet(spreadsheetId)]);
    const habits = await loadAllHabits(spreadsheetId);
    const migration = await migrateHabitIdsAcrossMonths(spreadsheetId, habits);
    return { migration, validation: await validateWorkbook(spreadsheetId) };
}

export function parseBackupFile(file) {
    return file.text().then(text => {
        const parsed = JSON.parse(text);
        const sheets = parsed?.format === 'lifetracker-backup' ? parsed.sheets : parsed;
        validateBackupSheets(sheets);
        const formulas = validateFormulas(sheets, parsed?.format === 'lifetracker-backup' ? parsed.formulas : []);
        return { ...parsed, sheets, formulas };
    });
}

export async function restoreBackup(spreadsheetId, backup) {
    const sheets = validateBackupSheets(backup?.sheets);
    const formulas = validateFormulas(sheets, backup?.formulas);
    return withWorkbookWriteBarrier(spreadsheetId, async () => {
        const metadata = await getSpreadsheet(spreadsheetId, {
            forceRefresh: true,
            allowOfflineFallback: false,
        });
        const existing = new Map(metadata.sheets.map(sheet => [sheet.properties.title, sheet.properties]));
        const dimensions = new Map();
        for (const [title, rows] of Object.entries(sheets)) {
            const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), 1);
            const grid = existing.get(title)?.gridProperties || {};
            const rowCount = Math.max(grid.rowCount || 0, rows.length + 1, 1000);
            const columnCount = Math.max(grid.columnCount || 0, width, 26);
            if (!existing.has(title)) await addSheet(spreadsheetId, title, { rowCount, columnCount });
            else await ensureSheetGrid(spreadsheetId, title, { rowCount: rows.length + 1, columnCount });
            dimensions.set(title, { width, columnCount });
        }

        // Write the snapshot first, then clear cells outside its bounds.
        const writes = Object.entries(sheets).filter(([, rows]) => rows.length).map(([title, rows]) => {
            const { width } = dimensions.get(title);
            return {
                range: `'${title.replaceAll("'", "''")}'!A1:${colIndexToLabel(width - 1)}${rows.length}`,
                values: rows.map(row => [...row.map(cell => cell ?? ''), ...Array(width - row.length).fill('')]),
            };
        });
        if (writes.length) await batchWrite(spreadsheetId, writes);

        const trailingRanges = Object.entries(sheets).flatMap(([title, rows]) => {
            const escaped = title.replaceAll("'", "''");
            const { width, columnCount } = dimensions.get(title);
            const last = colIndexToLabel(columnCount - 1);
            const ranges = [rows.length ? `'${escaped}'!A${rows.length + 1}:${last}` : `'${escaped}'!A:${last}`];
            if (rows.length && width < columnCount) {
                ranges.push(`'${escaped}'!${colIndexToLabel(width)}1:${last}${rows.length}`);
            }
            return ranges;
        });
        if (trailingRanges.length) await batchClear(spreadsheetId, trailingRanges);
        if (formulas.length) await writeWorkbookFormulas(spreadsheetId, formulas);
        if (Object.hasOwn(sheets, 'Streaks')) await clearSkipTokenClaims(spreadsheetId);

        // Only the tabs supplied in this backup have been replaced.
        retireQueuedForRestoredSheets(spreadsheetId, Object.keys(sheets));
        return validateWorkbook(spreadsheetId);
    });
}
