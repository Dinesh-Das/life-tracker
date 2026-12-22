import { beforeEach, describe, expect, it } from 'vitest';
import { QUOTE_COUNT, QUOTE_SOURCES, QUOTES, REAL_QUOTES } from '../data/quotes';
import { buildShuffledQuoteDeck, getQuoteForCurrentLogin, resetQuoteForNextLogin } from './quoteDeck';

describe('login quote deck', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it('contains a varied pool of short, useful original quotes', () => {
        expect(REAL_QUOTES).toHaveLength(0);
        expect(QUOTE_COUNT).toBeGreaterThanOrEqual(40);
        expect(new Set(QUOTES.map(quote => quote.id)).size).toBe(QUOTE_COUNT);
        expect(new Set(QUOTES.map(quote => quote.text)).size).toBe(QUOTE_COUNT);
        expect(QUOTE_SOURCES).toHaveLength(1);
        expect(QUOTES.every(quote => quote.text.length >= 15 && quote.text.length <= 36)).toBe(true);
        expect(QUOTES.every(quote => quote.action.length >= 15 && quote.action.length <= 40)).toBe(true);
        expect(QUOTES.every(quote => quote.kind === 'original')).toBe(true);
        expect(new Set(QUOTES.map(quote => quote.topic)).size).toBeGreaterThanOrEqual(8);
    });

    it('builds a complete deck and prevents a boundary repeat', () => {
        const firstId = QUOTES[0].id;
        const deck = buildShuffledQuoteDeck(firstId, () => 0.999999);

        expect(deck).toHaveLength(QUOTE_COUNT);
        expect(new Set(deck).size).toBe(QUOTE_COUNT);
        expect(deck[0]).not.toBe(firstId);

        const quotesById = new Map(QUOTES.map(quote => [quote.id, quote]));
        expect(deck.every((id, index) => (
            index === 0 || quotesById.get(id).topic !== quotesById.get(deck[index - 1]).topic
        ))).toBe(true);
    });

    it('keeps one quote stable during a login and advances after reset', () => {
        const first = getQuoteForCurrentLogin();
        const sameSession = getQuoteForCurrentLogin();

        resetQuoteForNextLogin();
        const nextLogin = getQuoteForCurrentLogin();

        expect(sameSession.id).toBe(first.id);
        expect(nextLogin.id).not.toBe(first.id);
    });
});
