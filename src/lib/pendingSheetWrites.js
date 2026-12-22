// Overlay queued cell writes on a cached sheet snapshot without mutating it.
export function applyPendingSheetWrites(rows, title, firstRow, writes) {
    const result = (rows || []).map(row => [...row]);
    for (const write of writes || []) {
        const split = String(write.range || '').lastIndexOf('!');
        if (split < 0) continue;
        const raw = write.range.slice(0, split);
        const sheet = raw.startsWith("'") && raw.endsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw;
        const start = /^([A-Z]+)(\d+)/i.exec(write.range.slice(split + 1));
        if (sheet !== title || !start || !Array.isArray(write.values)) continue;
        const column = [...start[1].toUpperCase()].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0) - 1;
        write.values.forEach((values, offset) => {
            const index = Number(start[2]) + offset - firstRow;
            if (index < 0 || !Array.isArray(values)) return;
            while (result.length <= index) result.push([]);
            values.forEach((value, position) => { result[index][column + position] = value; });
        });
    }
    return result;
}
