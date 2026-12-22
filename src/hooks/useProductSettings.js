import { useCallback, useEffect, useRef, useState } from 'react';
import { loadProductSettings, saveProductSetting } from '../lib/productSettings';

const lastKnown = new Map();

export function useProductSettings(spreadsheetId) {
    const [settings, setSettings] = useState(() => lastKnown.get(spreadsheetId) || {});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const generation = useRef(0);
    const reload = useCallback(async () => {
        const request = ++generation.current;
        setSettings(lastKnown.get(spreadsheetId) || {});
        setError(null);
        if (!spreadsheetId) { setLoading(false); return; }
        setLoading(true);
        try {
            const next = await loadProductSettings(spreadsheetId);
            lastKnown.set(spreadsheetId, next);
            if (request === generation.current) setSettings(next);
        } catch (loadError) {
            if (request === generation.current) setError(loadError);
        } finally {
            if (request === generation.current) setLoading(false);
        }
    }, [spreadsheetId]);
    useEffect(() => {
        void reload();
        return () => { generation.current += 1; };
    }, [reload]);
    const save = useCallback(async (key, value) => {
        await saveProductSetting(spreadsheetId, key, value);
        const next = { ...(lastKnown.get(spreadsheetId) || {}), [key]: String(value) };
        lastKnown.set(spreadsheetId, next);
        setSettings(next);
    }, [spreadsheetId]);
    return { settings, loading, error, save, reload };
}
