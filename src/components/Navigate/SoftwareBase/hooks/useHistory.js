// src/components/Navigate/softwareBase/hooks/useHistory.js
import { useState, useCallback, useEffect } from 'react';
import i18n from '../../../../i18n';

// ============================================================
// 常量（原 history/constants.js 内联）
// ============================================================
const HISTORY_MAX_GROUPS = 5;
const HISTORY_MAX_PER_GROUP = 5;
const HISTORY_MAX_PATH_LEN = 20;
const HISTORY_MAX_SEG_LEN = 80;
const HISTORY_MAX_TITLE_LEN = 80;
const HISTORY_LS_KEY = 'bioslurm_softwarebase_history';
const HISTORY_LS_VERSION = 3; // 旧数据不兼容（v2 的 rootId 字段名对不上，读完会报"缺少根 id"），升版本号

let lastSavedRaw = null;

function loadHistoryFromLS() {
    try {
        const raw = localStorage.getItem(HISTORY_LS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!parsed || parsed._v !== HISTORY_LS_VERSION) return [];
        if (!Array.isArray(parsed.groups)) return [];
        // 上限调小后，旧数据在读取时也按新上限截断
        return parsed.groups.slice(0, HISTORY_MAX_GROUPS).map((g) => ({
            ...g,
            records: Array.isArray(g.records) ? g.records.slice(0, HISTORY_MAX_PER_GROUP) : [],
        }));
    } catch (e) {
        console.warn('⚠️ [history] 读取 localStorage 失败:', e.message);
        return [];
    }
}

function saveHistoryToLS(groups) {
    try {
        const raw = JSON.stringify({ _v: HISTORY_LS_VERSION, groups });
        if (raw !== lastSavedRaw) {
            lastSavedRaw = raw;
            localStorage.setItem(HISTORY_LS_KEY, raw);
        }
    } catch (e) {
        console.warn('⚠️ [history] 写入 localStorage 失败:', e.message);
    }
}

// ============================================================
// hook
// ============================================================
export function useHistory() {
    const [historyGroups, setHistoryGroups] = useState(() => loadHistoryFromLS());

    useEffect(() => {
        if (!Array.isArray(historyGroups)) {
            setHistoryGroups([]);
            saveHistoryToLS([]);
        }
    }, [historyGroups]);

    useEffect(() => {
        const reload = () => setHistoryGroups(loadHistoryFromLS());
        window.addEventListener('bioslurm-softwarebase-history-changed', reload);
        return () => window.removeEventListener('bioslurm-softwarebase-history-changed', reload);
    }, []);

    const pushHistory = useCallback(({
        rootId, rootName, rootKind,
        path, segments, kind, nodeId, title,
    }) => {
        if (!Array.isArray(path) || path.length === 0) return;

        const safePath = path.slice(0, HISTORY_MAX_PATH_LEN);
        const safeSegments = (Array.isArray(segments) ? segments : []).slice(0, HISTORY_MAX_PATH_LEN);

        const trimmedPath = safePath.map((s) => {
            const str = String(s || i18n.t('sharedUi.untitled'));
            return str.length > HISTORY_MAX_SEG_LEN
                ? str.slice(0, HISTORY_MAX_SEG_LEN - 3) + '...'
                : str;
        });

        const trimmedSegments = safeSegments.map((s) => ({
            name: String(s?.name || i18n.t('sharedUi.untitled')).slice(0, HISTORY_MAX_SEG_LEN),
            nodeId: s?.nodeId || null,
            kind: s?.kind === 'flow' ? 'flow' : 'command',
        }));

        const record = {
            id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            rootId: rootId || null,
            path: trimmedPath,
            segments: trimmedSegments,
            kind,
            nodeId,
            title: String(title || '').slice(0, HISTORY_MAX_TITLE_LEN),
            at: Date.now(),
        };

        const rootKey = rootId || '__unknown__';

        setHistoryGroups((prev) => {
            const safePrev = Array.isArray(prev) ? prev : [];
            const existingIdx = safePrev.findIndex((g) => g.rootId === rootKey);
            let nextGroups;

            if (existingIdx >= 0) {
                const group = safePrev[existingIdx];
                const isSameRecord = (r) => {
                    if (nodeId && r.nodeId === nodeId) return true;
                    if (!nodeId && !r.nodeId && r.path.join('/') === trimmedPath.join('/')) return true;
                    return false;
                };
                const filteredRecords = (group.records || []).filter((r) => !isSameRecord(r));
                const newRecords = [record, ...filteredRecords]
                    .sort((a, b) => b.at - a.at)
                    .slice(0, HISTORY_MAX_PER_GROUP);

                nextGroups = safePrev.map((g, i) =>
                    i === existingIdx
                        ? { ...g, rootName: rootName || g.rootName || trimmedPath[0] || '', records: newRecords, latestAt: newRecords[0]?.at || 0 }
                        : g
                );
            } else {
                nextGroups = [
                    ...safePrev,
                    {
                        rootId: rootKey,
                        rootName: trimmedPath[0] || rootName || '',
                        rootKind: rootKind || (trimmedSegments[0]?.kind || 'flow'),
                        records: [record],
                        latestAt: record.at,
                    },
                ];
            }

            nextGroups.sort((a, b) => (b.latestAt || 0) - (a.latestAt || 0));
            const result = nextGroups.slice(0, HISTORY_MAX_GROUPS);
            saveHistoryToLS(result);
            return result;
        });
    }, []);

    const clearAllHistory = useCallback(() => {
        setHistoryGroups([]);
        saveHistoryToLS([]);
    }, []);

    const removeHistoryRecord = useCallback((recordId) => {
        setHistoryGroups((prev) => {
            const safePrev = Array.isArray(prev) ? prev : [];
            const nextGroups = safePrev
                .map((group) => {
                    // 记录的真实 id 存的是 rootId（r.id 只是历史条目自己的 id）
                    const nextRecords = (group.records || []).filter(
                        (r) => r.id !== recordId && r.rootId !== recordId
                    );
                    if (nextRecords.length === 0) return null;
                    return { ...group, records: nextRecords, latestAt: nextRecords[0]?.at || 0 };
                })
                .filter(Boolean);

            nextGroups.sort((a, b) => (b.latestAt || 0) - (a.latestAt || 0));
            const result = nextGroups.slice(0, HISTORY_MAX_GROUPS);
            saveHistoryToLS(result);
            return result;
        });
    }, []);

    const removeHistoryGroup = useCallback((rootId) => {
        const rootKey = rootId || '__unknown__';
        setHistoryGroups((prev) => {
            const safePrev = Array.isArray(prev) ? prev : [];
            const nextGroups = safePrev.filter((g) => g.rootId !== rootKey);
            const result = nextGroups.slice(0, HISTORY_MAX_GROUPS);
            saveHistoryToLS(result);
            return result;
        });
    }, []);

    const updateHistoryRootName = useCallback((rootId, newName) => {
        if (!rootId || !newName) return;
        const trimmed = String(newName).slice(0, HISTORY_MAX_SEG_LEN);
        if (!trimmed) return;

        setHistoryGroups((prev) => {
            const safePrev = Array.isArray(prev) ? prev : [];
            let changed = false;

            const nextGroups = safePrev.map((group) => {
                if (group.rootId !== rootId) return group;
                let groupChanged = group.rootName !== trimmed;

                const nextRecords = (group.records || []).map((r) => {
                    let rChanged = false;
                    let nextPath = r.path;
                    if (Array.isArray(r.path) && r.path.length > 0 && r.path[0] !== trimmed) {
                        nextPath = [trimmed, ...r.path.slice(1)];
                        rChanged = true;
                    }
                    let nextSegments = r.segments;
                    if (Array.isArray(r.segments) && r.segments.length > 0 && r.segments[0]?.name !== trimmed) {
                        nextSegments = [{ ...r.segments[0], name: trimmed }, ...r.segments.slice(1)];
                        rChanged = true;
                    }
                    if (!rChanged) return r;
                    return { ...r, path: nextPath, segments: nextSegments };
                });

                if (nextRecords !== group.records) groupChanged = true;
                if (!groupChanged) return group;
                changed = true;
                return { ...group, rootName: trimmed, records: nextRecords };
            });

            if (!changed) return safePrev;
            saveHistoryToLS(nextGroups);
            return nextGroups;
        });
    }, []);

    // 🔥 改名：nodeId 为空表示改根记录，否则改对应层级；一起更新 path / segments / title
    const updateHistoryName = useCallback((rootId, nodeId, newName) => {
        if (!rootId || !newName) return;
        const trimmed = String(newName).slice(0, HISTORY_MAX_SEG_LEN);
        if (!trimmed) return;

        setHistoryGroups((prev) => {
            const safePrev = Array.isArray(prev) ? prev : [];
            let changedAny = false;

            const next = safePrev.map((group) => {
                if (group.rootId !== rootId) return group;

                let groupChanged = false;

                const records = (group.records || []).map((r) => {
                    let changed = false;
                    let path = r.path;
                    let segments = r.segments;

                    if (!nodeId) {
                        if (Array.isArray(path) && path[0] !== trimmed) {
                            path = [trimmed, ...path.slice(1)];
                            changed = true;
                        }
                        if (Array.isArray(segments) && segments[0] && segments[0].name !== trimmed) {
                            segments = [{ ...segments[0], name: trimmed }, ...segments.slice(1)];
                            changed = true;
                        }
                    } else {
                        const idx = Array.isArray(segments)
                            ? segments.findIndex(s => s && s.nodeId === nodeId)
                            : -1;
                        if (idx >= 0) {
                            if (Array.isArray(path) && path[idx] !== trimmed) {
                                path = [...path];
                                path[idx] = trimmed;
                                changed = true;
                            }
                            if (segments[idx].name !== trimmed) {
                                segments = segments.map((s, i) => (i === idx ? { ...s, name: trimmed } : s));
                                changed = true;
                            }
                        }
                    }

                    if (!changed) return r;
                    groupChanged = true;
                    return { ...r, path, segments };
                });

                const nextRootName = nodeId ? group.rootName : trimmed;
                if (!nodeId && group.rootName !== trimmed) groupChanged = true;

                if (!groupChanged) return group;
                changedAny = true;
                return { ...group, rootName: nextRootName, records };
            });

            if (!changedAny) return safePrev;
            saveHistoryToLS(next);
            return next;
        });
    }, []);

    return {
        historyGroups,
        pushHistory,
        clearAllHistory,
        removeHistoryRecord,
        removeHistoryGroup,
        updateHistoryRootName,
        updateHistoryName,
    };
}

export default useHistory;