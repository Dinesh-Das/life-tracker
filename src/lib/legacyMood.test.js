import { describe, expect, it } from 'vitest';
import { legacyMoodValues, validMoodScore } from './legacyMood';

describe('legacy mood migration', () => {
    it('rejects blanks, malformed scores and fractions', () => {
        expect(['', null, 'bad', '4.5', '11', '7'].map(validMoodScore)).toEqual([null, null, null, null, null, 7]);
    });
    it('leaves named habits alone and recognizes the old mood row', () => {
        const habit = { id: 'h1', name: 'Mental State', emoji: '🧠' };
        expect(legacyMoodValues([['🧠 Mental State', '7']], [habit])).toEqual([]);
        expect(legacyMoodValues([['🧠 Mental State', '7', '', '9']], [])).toEqual(['7', '', '9']);
    });
});
