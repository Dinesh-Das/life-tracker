import { useEffect, useMemo, useState } from 'react';
import { addDays, format, parseISO, subDays } from 'date-fns';
import { isHabitScheduledForDate } from '../lib/habitSchedule';
import { computeStreaks } from '../lib/streakLogic';
import { loadHabitHistory } from '../lib/habitHistory';

const key = date => format(date, 'yyyy-MM-dd');

export function calculateHabitStreaks(habits, checks, history, year, monthIndex, asOf, globalPause) {
    const result = {};
    const prefix = key(new Date(year, monthIndex, 1)).slice(0, 7);
    for (const habit of habits) {
        const entries = { ...(history[habit.id] || {}) };
        for (const [day, status] of Object.entries(checks[habit.id] || {})) {
            entries[`${prefix}-${String(day).padStart(2, '0')}`] = status;
        }
        const dates = Object.keys(entries).filter(date => date <= asOf && entries[date] === true).sort();
        if (!dates.length) {
            result[habit.id] = { current: 0, best: 0 };
            continue;
        }
        const skipped = [];
        for (let day = parseISO(dates[0]); key(day) <= asOf; day = addDays(day, 1)) {
            const date = key(day);
            if (entries[date] === 'skip' || !isHabitScheduledForDate(habit, date, globalPause)) skipped.push(date);
        }
        const { current, best } = computeStreaks(dates, asOf, skipped);
        result[habit.id] = { current, best };
    }
    return result;
}

export function useStreaks(habits, checks, options = {}) {
    const now = new Date();
    const year = options.year ?? now.getFullYear();
    const monthIndex = options.monthIndex ?? now.getMonth();
    const start = new Date(year, monthIndex, 1);
    const startKey = key(start);
    const end = new Date(year, monthIndex + 1, 0);
    const today = key(now);
    const asOf = key(end) < today ? key(end) : today;
    const previousEnd = key(subDays(start, 1));
    const historyKey = `${options.spreadsheetId || ''}:${previousEnd}`;
    const [loaded, setLoaded] = useState(null);

    useEffect(() => {
        if (!options.spreadsheetId || !habits.length || startKey > today) return;
        let active = true;
        loadHabitHistory(options.spreadsheetId, habits, { through: previousEnd })
            .then(history => { if (active) setLoaded({ key: historyKey, history }); })
            .catch(error => { if (active) console.error('Failed to load streak history', error); });
        return () => { active = false; };
    }, [options.spreadsheetId, habits, previousEnd, historyKey, startKey, today]);

    const habitStreaks = useMemo(() => {
        if (key(new Date(year, monthIndex, 1)) > today) return Object.fromEntries(habits.map(h => [h.id, { current: 0, best: 0 }]));
        return calculateHabitStreaks(habits, checks, loaded?.key === historyKey ? loaded.history : {},
            year, monthIndex, asOf, options.globalPause);
    }, [habits, checks, loaded, historyKey, year, monthIndex, asOf, today, options.globalPause]);
    return { habitStreaks, overallStreak: Math.max(0, ...Object.values(habitStreaks).map(s => s.current)) };
}
