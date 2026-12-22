import { cacheDelete, cacheDeletePrefix, cacheGet, cacheSet } from './localCache';

const SHEETS = () => window.gapi.client.sheets.spreadsheets;

/**
 * Read-through cache for Sheets API calls.
 *
 * - Memory cache (60s TTL) makes page-to-page navigation feel instant
 *   instead of re-fetching every range on every mount.
 * - In-flight promise sharing collapses concurrent identical reads
 *   (several hooks on one page often request the same ranges) into a
 *   single network call.
 * - Every write explicitly invalidates the spreadsheet's cached reads,
 *   so a long TTL never serves data the user just changed.
 * - Successful reads are also persisted to IndexedDB and served as a
 *   fallback when the network fails (offline support, unchanged keys).
 *
 * Memory keys are prefixed (r:/b:/m:) so a single-range batchGet can
 * never collide with a readRange of the same range.
 */
const cache = new Map();    // key -> { data, time }
const inflight = new Map(); // key -> Promise
const generations = new Map(); // spreadsheetId -> invalidation generation
const READ_TTL = 60_000;

/**
 * Google Sheets does not accept an A1 range with a starting row and an
 * unbounded ending column (for example `DailyWins!A2:F` or `Month!A6:AG`).
 * Read the valid whole-column range and remove the leading header rows in
 * memory so callers still receive precisely the rows they asked for.
 */
function normalizeReadRange(range) {
    const match = /^(.*!)([A-Z]+)(\d+):([A-Z]+)$/i.exec(range);
    if (!match) return { apiRange: range, skipRows: 0 };
    return {
        apiRange: `${match[1]}${match[2]}:${match[4]}`,
        skipRows: Number(match[3]) - 1,
    };
}

function trimLeadingRows(values, skipRows) {
    return skipRows > 0 ? (values || []).slice(skipRows) : (values || []);
}

function canUseOfflineFallback(error) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    const status = error?.status ?? error?.result?.error?.code;
    if (status === 0 || status === 408 || status === 429 || status >= 500) return true;
    const message = String(error?.message || '').toLowerCase();
    return error instanceof TypeError
        || message.includes('failed to fetch')
        || message.includes('networkerror')
        || message.includes('network request failed');
}

function fresh(key) {
    const hit = cache.get(key);
    return hit && Date.now() - hit.time < READ_TTL ? hit.data : undefined;
}

/** Drop in-memory reads + metadata for one spreadsheet (called on writes). */
function invalidateSpreadsheet(spreadsheetId) {
    generations.set(spreadsheetId, (generations.get(spreadsheetId) || 0) + 1);
    const marker = `:${spreadsheetId}:`;
    const metaKey = `m:${spreadsheetId}`;
    for (const key of [...cache.keys()]) {
        if (key.includes(marker) || key === metaKey) cache.delete(key);
    }
    for (const key of [...inflight.keys()]) {
        if (key.includes(marker) || key === metaKey) inflight.delete(key);
    }
    // Keep the last persisted snapshot. A write invalidates live in-memory
    // reads, but deleting IndexedDB here would make the next offline restart
    // lose all fallback data. Explicit account/cache clearing handles removal.
}

/** Clear this spreadsheet's in-memory and persisted API read cache. */
export async function clearSpreadsheetCache(spreadsheetId) {
    if (!spreadsheetId) return;
    invalidateSpreadsheet(spreadsheetId);
    await Promise.all([
        cacheDeletePrefix(`read:${spreadsheetId}-`),
        cacheDeletePrefix(`batch:${spreadsheetId}-`),
        cacheDelete(`meta:${spreadsheetId}`),
    ]);
}

/** Share one promise for concurrent identical requests. */
function dedupe(key, fn) {
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().finally(() => {
        if (inflight.get(key) === p) inflight.delete(key);
    });
    inflight.set(key, p);
    return p;
}

/**
 * Read a range from a Google Sheet.
 * Cached for 60s (invalidated on writes); falls back to the last known
 * IndexedDB copy when the network fails.
 * @param {string} spreadsheetId
 * @param {string} range
 * @param {{forceRefresh?: boolean, allowOfflineFallback?: boolean}} [options]
 */
export async function readRange(
    spreadsheetId,
    range,
    { forceRefresh = false, allowOfflineFallback = true } = {},
) {
    const key = `r:${spreadsheetId}:${range}`;
    const offlineKey = `read:${spreadsheetId}-${range}`; // legacy key format — keep
    const hit = forceRefresh ? undefined : fresh(key);
    if (hit !== undefined) return hit;

    const { apiRange, skipRows } = normalizeReadRange(range);
    const generation = generations.get(spreadsheetId) || 0;
    // A network-only mutation precondition must never share an in-flight
    // request whose caller is allowed to recover from persisted stale data.
    const requestKey = `${key}:${forceRefresh ? 'force' : 'cached'}:${allowOfflineFallback ? 'fallback' : 'network-only'}`;
    return dedupe(requestKey, async () => {
        try {
            const res = await SHEETS().values.get({
                spreadsheetId,
                range: apiRange,
                valueRenderOption: 'UNFORMATTED_VALUE'
            });
            const data = trimLeadingRows(res.result.values, skipRows);
            if ((generations.get(spreadsheetId) || 0) === generation) {
                cache.set(key, { data, time: Date.now() });
                void cacheSet(offlineKey, data);
            }
            return data;
        } catch (err) {
            if (allowOfflineFallback && canUseOfflineFallback(err)) {
                const fallback = await cacheGet(offlineKey);
                if (fallback !== undefined) return fallback;
            }
            throw err;
        }
    });
}

/** Read a valid whole-column range and remove its header rows. */
export async function readDataRows(spreadsheetId, range, headerRows = 1, options = {}) {
    const rows = await readRange(spreadsheetId, range, options);
    return (rows || []).slice(headerRows);
}

/**
 * Batch read multiple ranges. Same caching/dedupe/offline behavior as readRange.
 * @param {string} spreadsheetId
 * @param {string[]} ranges
 */
export async function batchRead(spreadsheetId, ranges, { forceRefresh = false, allowOfflineFallback = true } = {}) {
    const key = `b:${spreadsheetId}:${ranges.join(',')}`;
    const offlineKey = `batch:${spreadsheetId}-${ranges.join(',')}`; // legacy key format — keep
    const hit = forceRefresh ? undefined : fresh(key);
    if (hit !== undefined) return hit;

    const normalizedRanges = ranges.map(normalizeReadRange);
    const generation = generations.get(spreadsheetId) || 0;
    const requestKey = `${key}:${forceRefresh ? 'force' : 'cached'}:${allowOfflineFallback ? 'fallback' : 'network-only'}`;
    return dedupe(requestKey, async () => {
        try {
            const res = await SHEETS().values.batchGet({
                spreadsheetId,
                ranges: normalizedRanges.map(item => item.apiRange),
                valueRenderOption: 'UNFORMATTED_VALUE'
            });
            const data = (res.result.valueRanges || []).map((valueRange, index) => ({
                ...valueRange,
                values: trimLeadingRows(valueRange.values, normalizedRanges[index]?.skipRows || 0),
            }));
            if ((generations.get(spreadsheetId) || 0) === generation) {
                cache.set(key, { data, time: Date.now() });
                void cacheSet(offlineKey, data);
            }
            return data;
        } catch (err) {
            if (allowOfflineFallback && canUseOfflineFallback(err)) {
                const fallback = await cacheGet(offlineKey);
                if (fallback !== undefined) return fallback;
            }
            throw err;
        }
    });
}

// Read user-entered values directly so backups retain formulas and literal strings.
export async function readWorkbookCells(spreadsheetId) {
    const response = await SHEETS().get({
        spreadsheetId,
        fields: 'sheets(properties(sheetId,title,gridProperties),data(startRow,startColumn,rowData(values(userEnteredValue))))',
    });
    return response.result;
}

export async function writeWorkbookFormulas(spreadsheetId, formulas) {
    if (!formulas.length) return;
    const metadata = await getSpreadsheet(spreadsheetId, { forceRefresh: true, allowOfflineFallback: false });
    const ids = new Map(metadata.sheets.map(sheet => [sheet.properties.title, sheet.properties.sheetId]));
    const requests = formulas.map(({ sheet, row, column, formula }) => {
        if (!ids.has(sheet)) throw new Error(`Sheet not found: ${sheet}`);
        return { updateCells: {
            start: { sheetId: ids.get(sheet), rowIndex: row, columnIndex: column },
            rows: [{ values: [{ userEnteredValue: { formulaValue: formula } }] }],
            fields: 'userEnteredValue',
        } };
    });
    for (let index = 0; index < requests.length; index += 500) {
        await SHEETS().batchUpdate({ spreadsheetId, resource: { requests: requests.slice(index, index + 500) } });
    }
    invalidateSpreadsheet(spreadsheetId);
}

export async function applySpreadsheetRequests(spreadsheetId, requests) {
    const response = await SHEETS().batchUpdate({ spreadsheetId, resource: { requests } });
    invalidateSpreadsheet(spreadsheetId);
    return response;
}

/**
 * Write a single cell value. Invalidates cached reads for the spreadsheet.
 * @param {string} spreadsheetId
 * @param {string} range
 * @param {any} value
    */
export async function writeCell(spreadsheetId, range, value) {
    const res = await SHEETS().values.update({
        spreadsheetId,
        range,
        valueInputOption: 'RAW',
        resource: { values: [[value]] },
    });
    invalidateSpreadsheet(spreadsheetId);
    return res;
}

/**
 * Batch write multiple ranges. Invalidates cached reads for the spreadsheet.
 * @param {string} spreadsheetId
 * @param {Array<{range: string, values: Array<Array<any>>}>} data
 */
export async function batchWrite(spreadsheetId, data) {
    const res = await SHEETS().values.batchUpdate({
        spreadsheetId,
        resource: {
            valueInputOption: 'RAW',
            data
        },
    });
    invalidateSpreadsheet(spreadsheetId);
    return res;
}

export async function clearRange(spreadsheetId, range) {
    const res = await SHEETS().values.clear({ spreadsheetId, range, resource: {} });
    invalidateSpreadsheet(spreadsheetId);
    return res;
}

export async function batchClear(spreadsheetId, ranges) {
    const res = await SHEETS().values.batchClear({ spreadsheetId, resource: { ranges } });
    invalidateSpreadsheet(spreadsheetId);
    return res;
}

/**
* Append rows to a tab. Invalidates cached reads for the spreadsheet.
 * @param {string} spreadsheetId
 * @param {string} range
 * @param {Array<Array<any>>} rows
 */
export async function appendRows(spreadsheetId, range, rows) {
    const res = await SHEETS().values.append({
        spreadsheetId,
        range,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        resource: { values: rows },
    });
    invalidateSpreadsheet(spreadsheetId);
    return res;
}

/**
 * Create a new spreadsheet.
 * @param {string} title 
 */
export async function createSpreadsheet(title) {
    const res = await SHEETS().create({
        resource: {
            properties: { title }
        }
    });
    return res.result;
}

/**
 * Get spreadsheet details including sheets.
 * Cached for 60s and deduped — several hooks request this on every mount.
 * @param {string} spreadsheetId
 * @param {{forceRefresh?: boolean, allowOfflineFallback?: boolean}} [options]
 */
export async function getSpreadsheet(
    spreadsheetId,
    { forceRefresh = false, allowOfflineFallback = true } = {},
) {
    const key = `m:${spreadsheetId}`;
    const offlineKey = `meta:${spreadsheetId}`;
    const hit = forceRefresh ? undefined : fresh(key);
    if (hit !== undefined) return hit;

    // Sheet tabs can be added/deleted directly in Google Sheets while the app
    // is open. Callers that must verify a tab before reading can bypass cached
    // metadata so a deleted tab is never mistaken for an existing one.
    const generation = generations.get(spreadsheetId) || 0;
    const requestKey = `${key}:${forceRefresh ? 'force' : 'cached'}:${allowOfflineFallback ? 'fallback' : 'network-only'}`;
    return dedupe(requestKey, async () => {
        try {
            const res = await SHEETS().get({ spreadsheetId });
            const data = res.result;
            if ((generations.get(spreadsheetId) || 0) === generation) {
                cache.set(key, { data, time: Date.now() });
                await cacheSet(offlineKey, data);
            }
            return data;
        } catch (error) {
            if (allowOfflineFallback && canUseOfflineFallback(error)) {
                const fallback = await cacheGet(offlineKey);
                if (fallback !== undefined) return fallback;
            }
            throw error;
        }
    });
}

/**
 * Add a new sheet to a spreadsheet. Invalidates cached reads + metadata.
 * @param {string} spreadsheetId
 * @param {string} title
 */
export async function addSheet(spreadsheetId, title, gridProperties = null) {
    const res = await SHEETS().batchUpdate({
        spreadsheetId,
        resource: {
            requests: [{
                addSheet: { properties: { title, ...(gridProperties ? { gridProperties } : {}) } }
            }]
        }
    });
    invalidateSpreadsheet(spreadsheetId);
    return res;
}

export async function ensureSheetGrid(spreadsheetId, title, { rowCount = 1, columnCount = 1 } = {}) {
    const metadata = await getSpreadsheet(spreadsheetId, { forceRefresh: true, allowOfflineFallback: false });
    const properties = metadata.sheets.find(sheet => sheet.properties.title === title)?.properties;
    if (!properties) throw new Error(`Sheet not found: ${title}`);
    const grid = properties.gridProperties || {};
    const rows = Math.max(grid.rowCount || 0, rowCount);
    const columns = Math.max(grid.columnCount || 0, columnCount);
    if (rows === grid.rowCount && columns === grid.columnCount) return;
    await SHEETS().batchUpdate({ spreadsheetId, resource: { requests: [{
        updateSheetProperties: {
            properties: { sheetId: properties.sheetId, gridProperties: { rowCount: rows, columnCount: columns } },
            fields: 'gridProperties.rowCount,gridProperties.columnCount',
        },
    }] } });
    invalidateSpreadsheet(spreadsheetId);
}

/**
 * Find a spreadsheet by name in the user's Google Drive.
 * @param {string} title 
 */
export async function findSpreadsheet(title) {
    const safeTitle = title.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
    const res = await window.gapi.client.drive.files.list({
        q: `name = '${safeTitle}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`,
        fields: 'files(id, name, createdTime)',
        orderBy: 'createdTime',
        pageSize: 10
    });
    return res.result.files?.[0] || null;
}

const escapeDriveQueryValue = value => String(value || '')
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'");

/**
 * Resolve the workbook by a stable Google account identifier. The legacy
 * title fallback migrates existing installations the first time they sign in
 * after this marker was introduced.
 */
export async function findLifeTrackerSpreadsheet(accountId, legacyTitle) {
    if (accountId) {
        const safeAccountId = escapeDriveQueryValue(accountId);
        const tagged = await window.gapi.client.drive.files.list({
            q: `appProperties has { key='lifeTrackerAccount' and value='${safeAccountId}' } and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`,
            fields: 'files(id, name, createdTime)',
            orderBy: 'createdTime',
            pageSize: 10,
        });
        if (tagged.result.files?.length) return tagged.result.files[0];
    }
    if (!legacyTitle) return null;

    const exactLegacyMatch = await findSpreadsheet(legacyTitle);
    if (exactLegacyMatch) return exactLegacyMatch;

    // Before stable account markers existed the profile name was embedded in
    // the title. If that name changed, recover the oldest app-visible tracker
    // workbook in this Google account instead of creating a duplicate.
    const legacyCandidates = await window.gapi.client.drive.files.list({
        q: "name contains 'LifeTracker' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
        fields: 'files(id, name, createdTime)',
        orderBy: 'createdTime',
        pageSize: 100,
    });
    return (legacyCandidates.result.files || []).find(file => /^LifeTracker\s*[—-]/i.test(file.name || '')) || null;
}

/** Attach the stable account marker used by findLifeTrackerSpreadsheet. */
export async function tagLifeTrackerSpreadsheet(spreadsheetId, accountId) {
    if (!spreadsheetId || !accountId) return;
    await window.gapi.client.drive.files.update({
        fileId: spreadsheetId,
        resource: { appProperties: { lifeTrackerAccount: String(accountId) } },
        fields: 'id, appProperties',
    });
}
/**
 * Convert a 0-based column index to a Google Sheets column label (A, B, C... AA, AB...).
 * @param {number} index 
 */
export function colIndexToLabel(index) {
    let label = '';
    while (index >= 0) {
        label = String.fromCharCode((index % 26) + 65) + label;
        index = Math.floor(index / 26) - 1;
    }
    return label;
}
