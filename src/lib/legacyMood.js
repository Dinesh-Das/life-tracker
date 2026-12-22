import { MONTH_HABIT_ID_INDEX, legacyLabelMatchesHabit, normalizeHabitName } from './sheetLayout';

export function legacyMoodValues(rows = [], habits = []) {
    const source = rows.find(row => !row?.[MONTH_HABIT_ID_INDEX] &&
        normalizeHabitName(row?.[0], { legacyLabel: true }) === 'mental state' &&
        !habits.some(habit => legacyLabelMatchesHabit(row?.[0], habit)));
    return source ? source.slice(1, 32) : [];
}

export function validMoodScore(value) {
    const score = Number(value);
    return Number.isInteger(score) && score >= 1 && score <= 10 ? score : null;
}
