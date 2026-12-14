// src/components/Navigate/softwareBase/hooks/useFilterState.js
import { useState, useCallback } from 'react';

export function useFilterState(initial = {}) {
    const [filterTab, setFilterTab] = useState(initial.filterTab || 'all-no-inside');
    const [viewMode, setViewMode] = useState(initial.viewMode || 'card');
    const [keyword, setKeyword] = useState(initial.keyword || '');
    const [depthMode, setDepthMode] = useState(initial.depthMode || 'deep');

    const resetFilters = useCallback(() => {
        setFilterTab('all-no-inside');
        setKeyword('');
        setDepthMode('deep');
    }, []);

    const resetAll = useCallback(() => {
        setFilterTab('all-no-inside');
        setViewMode('card');
        setKeyword('');
        setDepthMode('deep');
    }, []);

    return {
        filterTab, setFilterTab,
        viewMode, setViewMode,
        keyword, setKeyword,
        depthMode, setDepthMode,
        resetFilters, resetAll,
    };
}

export default useFilterState;