
import { useEffect, useMemo, useState } from 'react';
import { format, parseISO, subDays } from 'date-fns';
import { CalendarCheck, TrendingUp, TrendingDown } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAppContext } from '../../context/AppContext';
import { useHabits } from '../../hooks/useHabits';
import { useStreaks } from '../../hooks/useStreaks';
import { useProductSettings } from '../../hooks/useProductSettings';
import { buildWeeklyReview } from '../../lib/weeklyReview';
import { earnedMilestones } from '../../lib/milestones';
import { MONTHS } from '../../lib/constants';
import { loadHabitHistory } from '../../lib/habitHistory';
import { readDataRows } from '../../lib/sheetsApi';
import { validMoodScore } from '../../lib/legacyMood';

const Stat = ({ label, children }) => (
    <div className="glass-card-inner" style={{ padding: '12px 14px' }}>
        <p style={{ fontFamily: 'var(--font-body)', fontSize: '9px', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '4px' }}>
            {label}
        </p>
        <p style={{ fontFamily: 'var(--font-body)', fontSize: '14px', fontWeight: 700, color: 'var(--text-heading)', lineHeight: 1.3 }}>
            {children}
        </p>
    </div>
);

const WeeklyReviewSkeleton = () => (
    <div
        className="glass-card animate-pulse"
        aria-hidden="true"
        style={{ padding: '24px 28px', marginBottom: '28px' }}
    >
        <div
            className="rounded-lg"
            style={{ width: '190px', height: '24px', marginBottom: '16px', background: 'var(--surface-inner-strong)' }}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(index => (
                <div key={index} className="glass-card-inner" style={{ height: '61px' }} />
            ))}
        </div>
    </div>
);

/**
 * "Your Last 7 Days" — completion, star habit, needs-attention habit,
 * mood trend vs the previous week, and earned streak badges.
 * Reads are served from the shared sheetsApi cache, so this adds no
 * meaningful load on top of the check-in pages.
 */
function WeeklyReviewCard() {
    const { spreadsheetId } = useAuth();
    const { gender } = useAppContext();
    const [todayKey, setTodayKey] = useState(() => format(new Date(), 'yyyy-MM-dd'));
    const [recent, setRecent] = useState(null);
    useEffect(() => {
        const timer = setInterval(() => setTodayKey(format(new Date(), 'yyyy-MM-dd')), 60_000);
        return () => clearInterval(timer);
    }, []);
    const today = useMemo(() => parseISO(todayKey), [todayKey]);
    const currentMonthIndex = today.getMonth();
    const currentMonth = MONTHS[currentMonthIndex];
    const currentYear = today.getFullYear();
    const { habits, checks, mentalState, daysInMonth, loading } = useHabits(spreadsheetId, currentMonth, currentYear, currentMonthIndex);
    const { settings: productSettings, loading: settingsLoading, error: settingsError } = useProductSettings(spreadsheetId);

    const visibleHabits = useMemo(() => {
        if (gender === 'female') return habits;
        return habits.filter(h => !h.femaleOnly);
    }, [habits, gender]);

    const dates = useMemo(() => Array.from({ length: 14 }, (_, index) =>
        format(subDays(today, 13 - index), 'yyyy-MM-dd')), [today]);
    const recentKey = `${spreadsheetId}:${todayKey}`;
    useEffect(() => {
        if (!spreadsheetId || !habits.length) return;
        let active = true;
        Promise.all([
            loadHabitHistory(spreadsheetId, habits, { from: dates[0], through: todayKey }),
            readDataRows(spreadsheetId, 'DailyState!A:C'),
        ]).then(([history, rows]) => {
            if (!active) return;
            const mood = Object.fromEntries((rows || []).flatMap(row => {
                const score = validMoodScore(row[1]);
                return row[0] && score !== null ? [[String(row[0]), score]] : [];
            }));
            setRecent({ key: recentKey, history, mood });
        }).catch(error => {
            if (active) setRecent({ key: recentKey, error });
        });
        return () => { active = false; };
    }, [spreadsheetId, habits, dates, todayKey, recentKey]);
    const globalPause = useMemo(() => ({
        from: productSettings.pauseFrom || '',
        until: productSettings.pauseUntil || '',
    }), [productSettings.pauseFrom, productSettings.pauseUntil]);
    const { habitStreaks } = useStreaks(visibleHabits, checks, {
        spreadsheetId,
        year: currentYear,
        monthIndex: currentMonthIndex,
        globalPause,
    });

    const review = useMemo(() => {
        if (recent?.key !== recentKey || recent.error) return null;
        const datedChecks = Object.fromEntries(Object.entries(recent.history).map(([id, values]) => [id, { ...values }]));
        for (const [id, values] of Object.entries(checks)) {
            const entries = datedChecks[id] || (datedChecks[id] = {});
            for (const [day, status] of Object.entries(values)) {
                entries[`${todayKey.slice(0, 7)}-${String(day).padStart(2, '0')}`] = status;
            }
        }
        const datedMental = { ...recent.mood };
        for (const [day, score] of Object.entries(mentalState)) {
            datedMental[`${todayKey.slice(0, 7)}-${String(day).padStart(2, '0')}`] = score;
        }
        return buildWeeklyReview(visibleHabits, {}, {}, today.getDate(), 7, {
            dateKeys: dates.slice(7), previousDateKeys: dates.slice(0, 7), datedChecks, datedMental,
            daysInMonth, globalPause,
        });
    }, [recent, recentKey, checks, mentalState, todayKey, today, dates, visibleHabits, daysInMonth, globalPause]);

    const milestones = useMemo(
        () => earnedMilestones(visibleHabits, habitStreaks).slice(0, 3),
        [visibleHabits, habitStreaks]
    );

    if (loading || settingsLoading || (habits.length > 0 && recent?.key !== recentKey)) return <WeeklyReviewSkeleton />;
    if (settingsError) return <p role="status">Weekly review settings could not be loaded.</p>;
    if (recent?.key === recentKey && recent.error) return <p role="status">Weekly review is temporarily unavailable.</p>;
    if (!review) return null;

    const moodDelta = review.moodAvg !== null && review.moodPrevAvg !== null
        ? Math.round((review.moodAvg - review.moodPrevAvg) * 10) / 10
        : null;

    return (
        <div className="glass-card" style={{ padding: '24px 28px', marginBottom: '28px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
                <CalendarCheck size={18} style={{ color: '#4a7a62' }} />
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '20px', fontWeight: 600, color: 'var(--text-heading)' }}>
                    Your Last {review.days} Days
                </h3>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Stat label="Completion">{review.completionPct}%</Stat>
                {review.best && (
                    <Stat label="Star Habit">
                        {review.best.emoji} {review.best.name} ({review.best.pacePct}% of pace)
                    </Stat>
                )}
                {review.worst && (
                    <Stat label="Needs Attention">
                        {review.worst.emoji} {review.worst.name} ({review.worst.pacePct}% of pace)
                    </Stat>
                )}
                <Stat label="Avg Mood">
                    {review.moodAvg !== null ? review.moodAvg : '—'}
                    {moodDelta !== null && moodDelta !== 0 && (
                        <span style={{ marginLeft: '6px', fontSize: '12px', color: moodDelta > 0 ? '#2d7a52' : '#b0563a' }}>
                            {moodDelta > 0 ? <TrendingUp size={12} style={{ display: 'inline' }} /> : <TrendingDown size={12} style={{ display: 'inline' }} />}
                            {' '}{moodDelta > 0 ? '+' : ''}{moodDelta} vs last week
                        </span>
                    )}
                </Stat>
            </div>

            {milestones.length > 0 && (
                <div style={{ marginTop: '14px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {milestones.map(m => (
                        <span key={m.habitId} className="chip chip-green">
                            {m.emoji} {m.label}
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}

export default WeeklyReviewCard;
