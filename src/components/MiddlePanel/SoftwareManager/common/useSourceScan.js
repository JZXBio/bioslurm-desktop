// src/components/MiddlePanel/SoftwareManager/common/useSourceScan.js
import { useEffect, useCallback } from 'react';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';

export function useSourceScan(source) {
    const data = useServerUserSoftwareStore((s) => s.data[source]);
    const pathConfig = useServerUserSoftwareStore((s) => s.pathConfig[source]);
    const ensureScanned = useServerUserSoftwareStore((s) => s.ensureScanned);
    const scan = useServerUserSoftwareStore((s) => s.scan);
    const addPath = useServerUserSoftwareStore((s) => s.addPath);
    const removePath = useServerUserSoftwareStore((s) => s.removePath);

    useEffect(() => {
        ensureScanned(source);
    }, [source, ensureScanned]);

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