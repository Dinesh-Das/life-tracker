import { QUICK_QUOTES } from './quickQuotes';

// Keep the public quote exports stable while the Hub uses the smaller,
// purpose-built collection. The older long-form libraries remain available in
// the repository, but are no longer loaded into the app bundle.
export const REAL_QUOTES = Object.freeze([]);
export const QUOTES = QUICK_QUOTES;
export const QUOTE_COUNT = QUOTES.length;

export const QUOTE_SOURCES = Object.freeze([Object.freeze({
    author: 'LifeTracker',
    source: 'Tiny Boosts',
    license: 'Original writing for LifeTracker.',
})]);
