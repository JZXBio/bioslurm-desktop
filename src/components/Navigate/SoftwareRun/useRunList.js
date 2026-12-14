import { useCallback, useEffect, useMemo, useState } from 'react';
import i18n from '../../../i18n';

const ACTIVE_RUN_STATUSES = new Set([
    'preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown',
]);

function mergeSessionIntoRun(record, session) {
    if (!session) return record;
    return {
        ...record,
        status: session.status || record.status,
        started_at: session.started_at || record.started_at,
        finished_at: session.finished_at || record.finished_at,
        error_message: session.error || record.error_message,
        session,
        progress: session.progress || null,
    };
}

export default function useRunList({ visible, userUuid, tab }) {
    const [runs, setRuns] = useState([]);
    const [hiddenRuns, setHiddenRuns] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [selectedId, setSelectedId] = useState(null);

    const load = useCallback(async (silent = false) => {
        if (!userUuid || !window.electronAPI?.softwareRunList) return;
        if (!silent) setLoading(true);
        setError('');
        try {
            const [res, sessionRes, hiddenRes] = await Promise.all([
                window.electronAPI.softwareRunList(userUuid),
                window.electronAPI.runList ? window.electronAPI.runList(userUuid) : null,
                window.electronAPI.softwareRunListHidden ? window.electronAPI.softwareRunListHidden(userUuid) : null,
            ]);
            if (!res?.success) throw new Error(res?.error || i18n.t('softwareRunMisc.loadJobsFailed'));
            const records = res.records || [];
            const hiddenRecords = hiddenRes?.success ? (hiddenRes.records || []) : [];
            const sessions = sessionRes?.success ? (sessionRes.runs || []) : [];
            const sessionBySource = new Map();
            const sessionById = new Map();
            for (const session of sessions) {
                if (session.id) sessionById.set(session.id, session);
                if (session.source_run_id && !sessionBySource.has(session.source_run_id)) {
                    sessionBySource.set(session.source_run_id, session);
                }
            }
            setRuns(records.map((record) => mergeSessionIntoRun(
                record,
                sessionBySource.get(record.id) || sessionById.get(record.id) || null
            )));
            setHiddenRuns(hiddenRecords.map((record) => mergeSessionIntoRun(
                { ...record, hidden: true },
                sessionBySource.get(record.id) || sessionById.get(record.id) || null
            )));
        } catch (e) {
            setError(e.message || i18n.t('softwareRunMisc.loadJobsFailed'));
        } finally {
            if (!silent) setLoading(false);
        }
    }, [userUuid]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (visible) load();
    }, [visible, load]);

    useEffect(() => {
        if (!visible) return undefined;
        const timer = setInterval(() => {
            void load(true);
        }, 10000);
        return () => clearInterval(timer);
    }, [visible, load]);

    useEffect(() => {
        if (!visible) return undefined;
        let timer = null;
        const unsubscribe = window.electronAPI?.onRunChanged?.(() => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => { void load(true); }, 400);
        });
        return () => {
            if (timer) clearTimeout(timer);
            unsubscribe?.();
        };
    }, [visible, load]);

    const visibleRuns = useMemo(() => {
        if (tab === 'hidden') return hiddenRuns;
        if (tab === 'all') return runs;
        if (tab === 'running') return runs.filter((run) => ACTIVE_RUN_STATUSES.has(run.status));
        if (tab === 'pending') return runs.filter((run) => run.status === 'pending');
        return runs.filter((run) => run.status === tab);
    }, [runs, hiddenRuns, tab]);

    return {
        runs,
        hiddenRuns,
        loading,
        error,
        setError,
        selectedId,
        setSelectedId,
        load,
        visibleRuns,
    };
}
