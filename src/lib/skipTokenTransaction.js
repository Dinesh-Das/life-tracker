import { applySpreadsheetRequests, getSpreadsheet } from './sheetsApi';

const CLAIM_KEY = 'lifetracker.skip-token.v1';
const CLAIM_ID_BASE = 1_000_000_000;

function columnIndex(label) {
    return [...label].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

function cellValue(value) {
    if (typeof value === 'number') return { numberValue: value };
    if (typeof value === 'boolean') return { boolValue: value };
    return { stringValue: String(value ?? '') };
}

export function buildSkipTokenRequests(sheetIds, slot, dateKey, writes, appendCounter = false) {
    if (!Number.isSafeInteger(slot) || slot < 1 || slot > 100_000_000) throw new Error('Invalid token slot');
    const requests = [{ createDeveloperMetadata: { developerMetadata: {
        metadataId: CLAIM_ID_BASE + slot, metadataKey: CLAIM_KEY, metadataValue: dateKey,
        location: { spreadsheet: true }, visibility: 'DOCUMENT',
    } } }];
    writes.forEach((write, index) => {
        const split = write.range.lastIndexOf('!');
        const rawTitle = write.range.slice(0, split);
        const title = rawTitle.startsWith("'") ? rawTitle.slice(1, -1).replaceAll("''", "'") : rawTitle;
        const start = /^([A-Z]+)(\d+)/.exec(write.range.slice(split + 1));
        if (!start || !sheetIds.has(title)) throw new Error(`Invalid token write: ${write.range}`);
        const rows = write.values.map(row => ({ values: row.map(value => ({ userEnteredValue: cellValue(value) })) }));
        if (appendCounter && index === writes.length - 1) {
            requests.push({ appendCells: { sheetId: sheetIds.get(title), rows, fields: 'userEnteredValue' } });
        } else {
            requests.push({ updateCells: {
                start: { sheetId: sheetIds.get(title), rowIndex: Number(start[2]) - 1, columnIndex: columnIndex(start[1]) },
                rows, fields: 'userEnteredValue',
            } });
        }
    });
    return requests;
}

// A token slot has a deterministic metadata ID. Sheets rejects duplicate IDs
// atomically, so competing devices cannot both commit the same slot.
export async function commitSkipToken(spreadsheetId, slot, dateKey, writes, appendCounter) {
    const metadata = await getSpreadsheet(spreadsheetId, { forceRefresh: true, allowOfflineFallback: false });
    const ids = new Map(metadata.sheets.map(sheet => [sheet.properties.title, sheet.properties.sheetId]));
    return applySpreadsheetRequests(spreadsheetId, buildSkipTokenRequests(ids, slot, dateKey, writes, appendCounter));
}

export function clearSkipTokenClaims(spreadsheetId) {
    return applySpreadsheetRequests(spreadsheetId, [{ deleteDeveloperMetadata: {
        dataFilter: { developerMetadataLookup: { metadataKey: CLAIM_KEY } },
    } }]);
}
