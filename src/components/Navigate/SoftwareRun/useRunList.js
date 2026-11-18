import { useCallback, useEffect, useMemo, useState } from 'react';

export default function useRunList({ visible, userUuid, tab }) {
    const [runs, setRuns] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [selectedId, setSelectedId] = useState(null);

    const load = useCallback(async () => {
        if (!userUuid || !window.electronAPI?.softwareRunList) return;
        setLoading(true);
        setError('');
        try {
            const res = await window.electronAPI.softwareRunList(userUuid);
            if (!res?.success) throw new Error(res?.error || '加载作业失败');
            setRuns(res.records || []);
        } catch (e) {
            setError(e.message || '加载作业失败');
        } finally {
            setLoading(false);
        }
    }, [userUuid]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (visible) load();
    }, [visible, load]);

    const visibleRuns = useMemo(
        () => (tab === 'all' ? runs : runs.filter((run) => run.status === tab)),
        [runs, tab]
    );

    return {
        runs,
        loading,
        error,
        setError,
        selectedId,
        setSelectedId,
        load,
        visibleRuns,
    };
}
