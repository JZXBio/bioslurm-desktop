// src/components/MiddlePanel/SoftwareManager/common/useSourceScan.js
import { useEffect, useCallback } from 'react';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';

export function useSourceScan(source, { active = true } = {}) {
    const data = useServerUserSoftwareStore((s) => s.data[source]);
    const pathConfig = useServerUserSoftwareStore((s) => s.pathConfig[source]);
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const scan = useServerUserSoftwareStore((s) => s.scan);
    const loadSourceCache = useServerUserSoftwareStore((s) => s.loadSourceCache);
    const addPath = useServerUserSoftwareStore((s) => s.addPath);
    const removePath = useServerUserSoftwareStore((s) => s.removePath);

    // 打开软件入口时强制重新扫描，而不是只在首次扫描后复用旧结果
    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig(source);
            const scanned = useServerUserSoftwareStore.getState().data?.[source]?.scanned;
            if (!cancelled && !scanned) {
                const cached = await loadSourceCache(source);
                if (!cancelled && !cached) await scan(source);
            }
        })();
        return () => { cancelled = true; };
    }, [source, active, loadPathConfig, scan, loadSourceCache]);

    const refresh = useCallback(() => {
        scan(source);
    }, [source, scan]);

    const handleAddPath = useCallback(async (p) => {
        const ok = await addPath(source, p);
        if (ok) await scan(source);
        return ok;
    }, [source, addPath, scan]);
    const handleRemovePath = useCallback(async (p) => {
        const ok = await removePath(source, p);
        if (ok) await scan(source);
        return ok;
    }, [source, removePath, scan]);

    return {
        data: data || { available: false, items: [], errors: [], loading: false, scanned: false },
        pathConfig: pathConfig || { defaults: [], extra: [] },
        refresh,
        addPath: handleAddPath,
        removePath: handleRemovePath,
    };
}

export default useSourceScan;