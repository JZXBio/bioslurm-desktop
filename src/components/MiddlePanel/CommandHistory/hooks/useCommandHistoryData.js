// src/components/MiddlePanel/CommandHistory/hooks/useCommandHistoryData.js
import { useState, useEffect, useCallback, useMemo } from 'react';
import i18n from '../../../../i18n';
import {
    getCommandHistoryTree,
    getMergedCommandList,
    initTimezoneService,
} from '../../../../services/commandHistory';

// 🔥 展示时排除的命令
const HIDDEN_COMMANDS = new Set(['clear']);

export function useCommandHistoryData({
    serverUserUuid,
    viewMode = 'all',
    selectedBootId = null,
    selectedSessionId = null,
    keyword = '',
}) {
    const [tree, setTree] = useState([]);
    const [rawCommands, setRawCommands] = useState([]);
    const [treeLoading, setTreeLoading] = useState(false);
    const [listLoading, setListLoading] = useState(false);
    const [error, setError] = useState(null);
    const [tzReady, setTzReady] = useState(false);

    useEffect(() => {
        initTimezoneService().then(() => setTzReady(true));
    }, []);

    const reloadTree = useCallback(async () => {
        if (!serverUserUuid) {
            setTree([]);
            return;
        }
        setTreeLoading(true);
        try {
            const res = await getCommandHistoryTree(serverUserUuid);
            if (res.success) {
                setTree(res.tree || []);
                setError(null);
            } else {
                setTree([]);
                setError(res.error || i18n.t('miscUi.loadTreeFailed'));
            }
        } catch (e) {
            setError(e.message);
            setTree([]);
        }
        setTreeLoading(false);
    }, [serverUserUuid]);

    const reloadList = useCallback(async () => {
        if (!serverUserUuid) {
            setRawCommands([]);
            return;
        }
        setListLoading(true);
        try {
            const options = { limit: 500 };
            if (selectedSessionId) options.sessionId = selectedSessionId;

            const res = await getMergedCommandList(serverUserUuid, options);
            if (res.success) {
                setRawCommands(res.records || []);
                setError(null);
            } else {
                setRawCommands([]);
                setError(res.error || i18n.t('miscUi.loadListFailed'));
            }
        } catch (e) {
            setError(e.message);
            setRawCommands([]);
        }
        setListLoading(false);
    }, [serverUserUuid, selectedSessionId]);

    const reload = useCallback(async () => {
        await Promise.all([reloadTree(), reloadList()]);
    }, [reloadTree, reloadList]);

    useEffect(() => {
        reloadTree();
    }, [reloadTree]);

    useEffect(() => {
        reloadList();
    }, [reloadList]);

    // 前端二次过滤：hidden + bootId + viewMode + keyword
    const commands = useMemo(() => {
        let list = rawCommands;

        list = list.filter((r) => {
            if (r.__kind === 'h2') {
                const cmd = (r.command || '').trim();
                if (HIDDEN_COMMANDS.has(cmd)) return false;
            }
            return true;
        });

        if (selectedBootId) {
            list = list.filter((r) => {
                const bid = r.session_boot_id || r.boot_id || '';
                return bid === selectedBootId;
            });
        }

        if (viewMode === 'app') {
            list = list.filter((r) => r.__kind === 'h1');
        } else if (viewMode === 'terminal') {
            list = list.filter((r) => r.__kind === 'h2');
        }

        const kw = (keyword || '').trim().toLowerCase();
        if (kw) {
            list = list.filter((r) => {
                if (r.__kind === 'h1') {
                    const name = (r.operation_name || '').toLowerCase();
                    const src = (r.source_path || '').toLowerCase();
                    const tgt = (r.target_path || '').toLowerCase();
                    const cmd = (r.command || '').toLowerCase();
                    return (
                        name.includes(kw) ||
                        src.includes(kw) ||
                        tgt.includes(kw) ||
                        cmd.includes(kw)
                    );
                } else {
                    const cmd = (r.command || '').toLowerCase();
                    const cwd = (r.cwd || '').toLowerCase();
                    return cmd.includes(kw) || cwd.includes(kw);
                }
            });
        }

        return list;
    }, [rawCommands, viewMode, keyword, selectedBootId]);

    return {
        tree,
        commands,
        treeLoading,
        listLoading,
        loading: treeLoading || listLoading,
        error,
        tzReady,
        reload,
        reloadTree,
        reloadList,
    };
}