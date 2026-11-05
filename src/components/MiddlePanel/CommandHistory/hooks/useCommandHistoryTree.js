// src/components/MiddlePanel/CommandHistory/hooks/useCommandHistoryTree.js
import { useState, useCallback, useEffect } from 'react';

/**
 * 树的展开 + 选中状态（2 层：boot → session）
 */
export function useCommandHistoryTree({ tree = [] } = {}) {
    const [expandedBoots, setExpandedBoots] = useState(() => new Set());
    const [selectedBootId, setSelectedBootId] = useState(null);
    const [selectedSessionId, setSelectedSessionId] = useState(null);

    // 树首次加载时默认展开最近的 boot
    useEffect(() => {
        if (!tree || tree.length === 0) return;
        if (expandedBoots.size > 0) return;

        const firstBoot = tree[0];
        if (firstBoot) {
            setExpandedBoots(new Set([firstBoot.bootId]));
        }
    }, [tree]); // eslint-disable-line react-hooks/exhaustive-deps

    const toggleBoot = useCallback((bootId) => {
        setExpandedBoots((prev) => {
            const next = new Set(prev);
            if (next.has(bootId)) next.delete(bootId);
            else next.add(bootId);
            return next;
        });
    }, []);

    const selectBoot = useCallback((bootId) => {
        setSelectedBootId(bootId);
        setSelectedSessionId(null);
    }, []);

    const selectSession = useCallback((bootId, sessionId) => {
        setSelectedBootId(bootId || null);
        setSelectedSessionId(sessionId || null);

        if (bootId) {
            setExpandedBoots((prev) => {
                if (prev.has(bootId)) return prev;
                const next = new Set(prev);
                next.add(bootId);
                return next;
            });
        }
    }, []);

    const clearSelection = useCallback(() => {
        setSelectedBootId(null);
        setSelectedSessionId(null);
    }, []);

    return {
        expandedBoots,
        selectedBootId,
        selectedSessionId,
        toggleBoot,
        selectBoot,
        selectSession,
        clearSelection,
    };
}