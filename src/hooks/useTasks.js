import { useState, useEffect, useCallback, useRef } from 'react';
import { readDataRows } from '../lib/sheetsApi';
import { getPendingKeyedRows, resilientUpsertKeyedRow } from '../lib/syncQueue';
import toast from 'react-hot-toast';
import { getWeekKey, normalizeWeekKey } from '../lib/dateUtils';

const RANGE = 'Weekly!A:I';
const emptyDays = () => ({ 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] });

export function useTasks(spreadsheetId, year, monthIndex, weekNumber, weekStartDate = null) {
    const [tasks, setTasks] = useState(emptyDays);
    const tasksRef = useRef(tasks);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const generation = useRef(0);
    const legacyWeekKey = `${year}-W${String(weekNumber).padStart(2, '0')}-M${monthIndex}`;
    const weekKey = weekStartDate ? getWeekKey(weekStartDate) : normalizeWeekKey(legacyWeekKey);

    const replaceTasks = useCallback(next => {
        tasksRef.current = next;
        setTasks(next);
    }, []);

    const loadTasks = useCallback(async () => {
        if (!spreadsheetId) return;
        const request = ++generation.current;
        setLoading(true);
        setError(null);
        try {
            const rows = await readDataRows(spreadsheetId, RANGE);
            const byId = new Map();
            rows.forEach((row, index) => {
                if (!row?.[5]) return;
                const id = String(row[4] || `legacy:${row[0]}:${index + 2}`);
                const values = [...row];
                values[4] = id;
                byId.set(id, { id, row: values, legacyRow: row[4] ? null : [...row], sheetRow: index + 2 });
            });
            for (const op of getPendingKeyedRows(spreadsheetId, RANGE)) {
                const id = String(op.row[4]);
                byId.set(id, { id, row: [...op.row], legacyRow: op.legacyRow || null, sheetRow: null });
            }
            const grouped = emptyDays();
            for (const task of byId.values()) {
                const row = task.row;
                const rowWeekKey = normalizeWeekKey(row[0]);
                const day = Number.parseInt(row[3], 10);
                if (rowWeekKey && rowWeekKey !== weekKey) continue;
                if (day >= 0 && day <= 6 && row[5]) {
                    grouped[day].push({ ...task, text: String(row[5]), done: row[6] === true || row[6] === 'TRUE' });
                }
            }
            if (request === generation.current) replaceTasks(grouped);
        } catch (loadError) {
            if (request === generation.current) setError(loadError);
        } finally {
            if (request === generation.current) setLoading(false);
        }
    }, [spreadsheetId, weekKey, replaceTasks]);

    useEffect(() => {
        void loadTasks();
        return () => { generation.current += 1; };
    }, [loadTasks]);

    const saveTask = async (day, task, row, remove = false) => {
        const previous = tasksRef.current;
        const nextTask = { ...task, row, text: String(row[5] || ''), done: row[6] === true || row[6] === 'TRUE' };
        const list = previous[day] || [];
        const next = { ...previous, [day]: remove ? list.filter(item => item.id !== task.id)
            : list.some(item => item.id === task.id) ? list.map(item => item.id === task.id ? nextTask : item)
                : [...list, nextTask] };
        replaceTasks(next);
        try {
            await resilientUpsertKeyedRow(spreadsheetId, RANGE, row, [4], task.legacyRow);
        } catch (_saveError) {
            if (tasksRef.current === next) replaceTasks(previous);
            toast.error('Task could not be saved');
        }
    };

    const toggleTask = (day, id) => {
        const task = tasksRef.current[day]?.find(item => item.id === id);
        if (!task) return;
        const row = [...task.row];
        row[6] = !task.done;
        return saveTask(day, task, row);
    };
    const addTask = (day, text) => {
        const id = crypto.randomUUID();
        const row = [weekKey, String(year), String(monthIndex), String(day), id, text, false,
            new Date().toISOString(), String((tasksRef.current[day]?.length || 0) + 1)];
        return saveTask(day, { id, row }, row);
    };
    const deleteTask = (day, id) => {
        const task = tasksRef.current[day]?.find(item => item.id === id);
        if (!task) return;
        const row = [...task.row];
        row[5] = '';
        return saveTask(day, task, row, true);
    };
    const updateTask = (day, id, updates) => {
        const task = tasksRef.current[day]?.find(item => item.id === id);
        if (!task || updates.text === undefined) return;
        const row = [...task.row];
        row[5] = updates.text;
        return saveTask(day, task, row);
    };

    return { tasks, loading, error, toggleTask, addTask, deleteTask, updateTask, reload: loadTasks };
}
