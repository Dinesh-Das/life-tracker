import { useState, useEffect, useMemo } from 'react';
import { readRange } from '../lib/sheetsApi';
import { MONTHS } from '../lib/constants';
import { habitDecayWarnings, decayDismissedThisWeek, dismissDecayForWeek } from '../lib/decay';
import { legacyLabelMatchesHabit, MONTH_HABIT_ID_INDEX, decodeCheck } from '../lib/sheetLayout';
import { getPendingBatchWrites } from '../lib/syncQueue';
import { applyPendingSheetWrites } from '../lib/pendingSheetWrites';

export function indexPreviousHabitRows(rows, habits) {
    const result = {};
    for (const row of rows || []) {
        const id = String(row?.[MONTH_HABIT_ID_INDEX] || '');
        const matches = id ? habits.filter(habit => habit.id === id)
            : habits.filter(habit => legacyLabelMatchesHabit(row?.[0], habit));
        if (matches.length === 1) result[matches[0].id] = row;
    }
    return result;
}

/**
 * Habit decay warnings — compares each habit's last 7 days against the
 * prior 7 (a 14-day window ending yesterday) and flags sharp drops
 * before the streak actually breaks.
 *
 * Previous-month rows are matched by habit ID, with a unique legacy label fallback.
 */
export function useDecayWarnings(spreadsheetId, habits, checks, isCurrentMonth) {
    const [prevRows, setPrevRows] = useState(null); // null = not resolved yet
    const [dismissed, setDismissed] = useState(() => decayDismissedThisWeek());

    const todayDay = new Date().getDate();
    // The window ends yesterday: yesterday-13 must land inside this month,
    // otherwise the previous month tab is needed.
    const needsPrevMonth = isCurrentMonth && todayDay < 15;

    useEffect(() => {
        if (!spreadsheetId || !isCurrentMonth) return;
        if (!needsPrevMonth) {
            setPrevRows([]);
            return;
        }
        let cancelled = false;
        (async () => {
            try {
                const now = new Date();
                const prevLastDay = new Date(now.getFullYear(), now.getMonth(), 0);
                const tab = `${MONTHS[prevLastDay.getMonth()]} ${prevLastDay.getFullYear()}`;
                const rows = await readRange(spreadsheetId, `'${tab}'!A6:AG`);
                if (!cancelled) setPrevRows(applyPendingSheetWrites(rows, tab, 6, getPendingBatchWrites(spreadsheetId)));
            } catch {
                // Previous month tab missing — treat as no data (no warnings fire)
                if (!cancelled) setPrevRows([]);
            }
        })();
        return () => { cancelled = true; };
    }, [spreadsheetId, isCurrentMonth, needsPrevMonth]);

    const warnings = useMemo(() => {
        if (!isCurrentMonth || dismissed || prevRows === null || habits.length === 0) return [];
        const now = new Date();
        const daysInPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0).getDate();

        const byId = indexPreviousHabitRows(prevRows, habits);
        const valueFor = (habitId, day) => {
            if (day >= 1) {
                const v = checks[habitId]?.[day];
                return v === 'skip' ? 'skip' : v === true;
            }
            return decodeCheck(byId[habitId]?.[daysInPrevMonth + day]);
        };

        const series = {};
        habits.forEach(h => {
            const s = [];
            for (let offset = 13; offset >= 0; offset--) {
                s.push(valueFor(h.id, todayDay - 1 - offset));
            }
            series[h.id] = s;
        });
        return habitDecayWarnings(habits, series);
    }, [habits, checks, prevRows, dismissed, isCurrentMonth, todayDay]);

    const dismissForWeek = () => {
        dismissDecayForWeek();
        setDismissed(true);
    };

    return { warnings, dismissForWeek };
}
