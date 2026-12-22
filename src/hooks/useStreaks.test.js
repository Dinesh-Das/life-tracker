import { describe, expect, it } from 'vitest';
import { calculateHabitStreaks } from './useStreaks';

describe('dated habit streaks', () => {
    it('continues a streak across the month boundary and respects skipped days', () => {
        const habits = [{ id: 'a', name: 'Walk' }];
        const history = { a: { '2026-01-29': true, '2026-01-30': 'skip', '2026-01-31': true } };
        expect(calculateHabitStreaks(habits, { a: { 1: true } }, history, 2026, 1, '2026-02-01'))
            .toEqual({ a: { current: 3, best: 3 } });
    });
    it('uses the selected historical month end as its reference date', () => {
        expect(calculateHabitStreaks([{ id: 'a' }], { a: { 30: true, 31: true } }, {}, 2026, 0, '2026-01-31').a.current).toBe(2);
    });
});
