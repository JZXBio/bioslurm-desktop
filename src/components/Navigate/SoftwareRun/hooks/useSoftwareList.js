// src/components/Navigate/softwareBase/hooks/useSoftwareList.js
import { useMemo, useEffect } from 'react';
import useSoftwareCommandStore from '../../../../store/softwareCommandStore';
import { collectTreeRows } from '../utils/tree';
import { filterRowsByTab, filterRowsBySearch } from '../utils/filter';

export function useSoftwareList({ filterTab, keyword, depthMode }) {
    const commands = useSoftwareCommandStore((s) => s.commands);
    const loading = useSoftwareCommandStore((s) => s.loading);
    const fetchCommands = useSoftwareCommandStore((s) => s.fetchCommands);

    useEffect(() => { fetchCommands(); }, [fetchCommands]);

    const refetch = fetchCommands;

    // 列表需要的全部信息都在 content_json_simpletree + 记录列上
    // （脚本数、来源链、content_size），不再把整份 content_json 解析一遍。
    const allRows = useMemo(
        () => collectTreeRows(commands, { includeInside: true }),
        [commands]
    );

    const rowsByTab = useMemo(
        () => filterRowsByTab(allRows, filterTab),
        [allRows, filterTab]
    );

    const rows = useMemo(
        () => filterRowsBySearch(rowsByTab, { keyword, depthMode }),
        [rowsByTab, keyword, depthMode]
    );

    return { allRows, rows, loading, refetch };
}

export default useSoftwareList;
