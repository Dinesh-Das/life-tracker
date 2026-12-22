import { describe, expect, it } from 'vitest';
import { indexPreviousHabitRows } from './useDecayWarnings';

describe('previous month habit matching', () => {
    it('matches reordered and long lists by ID, with unique legacy labels as fallback', () => {
        const habits = Array.from({ length: 18 }, (_, index) => ({ id: `h${index}`, name: `Habit ${index}`, emoji: '🌿' }));
        const rows = [...habits].reverse().map(habit => {
            const row = Array(33).fill('');
            row[0] = habit.name;
            row[32] = habit.id;
            return row;
        });
        rows.push(['🌿 Legacy']);
        const indexed = indexPreviousHabitRows(rows, [...habits, { id: 'legacy', name: 'Legacy', emoji: '🌿' }]);
        expect(indexed.h0[32]).toBe('h0');
        expect(indexed.h17[32]).toBe('h17');
        expect(indexed.legacy[0]).toBe('🌿 Legacy');
    });
});
