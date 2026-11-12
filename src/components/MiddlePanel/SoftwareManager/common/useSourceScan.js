// src/components/MiddlePanel/SoftwareManager/common/useSourceScan.js
import { useEffect, useCallback } from 'react';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';

export function useSourceScan(source, { active = true } = {}) {
    const data = useServerUserSoftwareStore((s) => s.data[source]);
    const pathConfig = useServerUserSoftwareStore((s) => s.pathConfig[source]);
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const scan = useServerUserSoftwareStore((s) => s.scan);
    const addPath = useServerUserSoftwareStore((s) => s.addPath);
    const removePath = useServerUserSoftwareStore((s) => s.removePath);

    // 打开软件入口时强制重新扫描，而不是只在首次扫描后复用旧结果
    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig(source);
            if (!cancelled) await scan(source);
        })();
        return () => { cancelled = true; };
    }, [source, active, loadPathConfig, scan]);

    const refresh = useCallback(() => {
        scan(source);
    }, [source, scan]);

    const handleAddPath = useCallback((p) => addPath(source, p), [source, addPath]);
    const handleRemovePath = useCallback((p) => removePath(source, p), [source, removePath]);

    return {
        data: data || { available: false, items: [], errors: [], loading: false, scanned: false },
        pathConfig: pathConfig || { defaults: [], extra: [] },
        refresh,
        addPath: handleAddPath,
        removePath: handleRemovePath,
    };
}

export default useSourceScan;