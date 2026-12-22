import { format, getDaysInMonth } from 'date-fns';
import { MONTHS } from './constants';
import { batchRead, getSpreadsheet } from './sheetsApi';
import { decodeCheck, legacyLabelMatchesHabit, MONTH_HABIT_ID_INDEX } from './sheetLayout';
import { inferLegacyMonthYears, legacyMonthTitles } from './yearlyRows';
import { getPendingBatchWrites } from './syncQueue';
import { applyPendingSheetWrites } from './pendingSheetWrites';

// Read only the month tabs intersecting the requested calendar interval.
export async function loadHabitHistory(spreadsheetId, habits, { from = '', through } = {}) {
    if (!spreadsheetId || !through || !habits.length) return {};
    const metadata = await getSpreadsheet(spreadsheetId);
    const titles = (metadata.sheets || []).map(sheet => sheet.properties.title);
    const bare = legacyMonthTitles(titles);
    const headers = bare.length ? await batchRead(spreadsheetId, bare.map(title => `'${title}'!A1`)) : [];
    const legacyYears = inferLegacyMonthYears(titles, headers);
    const months = titles.flatMap(title => {
        const match = title.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})$/);
        const month = match ? match[1] : title;
        const year = match ? Number(match[2]) : legacyYears[month];
        const index = MONTHS.indexOf(month);
        if (index < 0 || !year) return [];
        const start = format(new Date(year, index, 1), 'yyyy-MM-dd');
        const end = format(new Date(year, index, getDaysInMonth(new Date(year, index, 1))), 'yyyy-MM-dd');
        return start <= through && (!from || end >= from) ? [{ title, year, index }] : [];
    });
    const responses = months.length ? await batchRead(spreadsheetId, months.map(({ title }) => `'${title}'!A6:AG`)) : [];
    const ids = new Set(habits.map(habit => habit.id));
    const history = {};
    const pending = getPendingBatchWrites(spreadsheetId);
    months.forEach(({ year, index }, position) => {
        const days = getDaysInMonth(new Date(year, index, 1));
        const title = months[position].title;
        const rows = applyPendingSheetWrites(responses[position]?.values, title, 6, pending);
        for (const row of rows) {
            let id = String(row?.[MONTH_HABIT_ID_INDEX] || '');
            if (id && !ids.has(id)) continue;
            if (!id) {
                const matches = habits.filter(habit => legacyLabelMatchesHabit(row?.[0], habit));
                id = matches.length === 1 ? matches[0].id : '';
            }
            if (!id) continue;
            const entries = history[id] || (history[id] = {});
            for (let day = 1; day <= days; day++) {
                const date = format(new Date(year, index, day), 'yyyy-MM-dd');
                if ((from && date < from) || date > through) continue;
                const status = decodeCheck(row[day]);
                if (status === true || (status === 'skip' && entries[date] !== true)) entries[date] = status;
            }
        }
    });
    return history;
}
