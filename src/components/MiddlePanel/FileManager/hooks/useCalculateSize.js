// src/components/MiddlePanel/FileManager/hooks/useCalculateSize.js
import { useCallback } from 'react';

export function useCalculateSize() {
    const calculateSize = useCallback(async (paths, includeSubDir = true, calcCount = false) => {
        if (!paths) return { size: 0, count: 0 };
        const pathArray = Array.isArray(paths) ? paths : [paths];
        if (pathArray.length === 0) return { size: 0, count: 0 };
        try {
            let totalSize = 0;
            let totalCount = 0;
            const escapedPaths = pathArray.map(p => `'${p.replace(/'/g, "'\\''")}'`).join(' ');
            
            // 🔥 使用 du 命令计算大小
            const sizeCmd = `du -sb ${escapedPaths} 2>/dev/null | awk '{sum+=$1} END {print sum}'`;
            const sizeResult = await window.electronAPI.sshExec(sizeCmd);
            if (sizeResult.success && sizeResult.stdout) {
                totalSize = parseInt(sizeResult.stdout.trim()) || 0;
            }
            
            if (calcCount) {
                const countCmd = pathArray
                    .map(p => `find '${p.replace(/'/g, "'\\''")}' -maxdepth 1 2>/dev/null | tail -n +2 | wc -l`)
                    .join('; ');
                const countResult = await window.electronAPI.sshExec(countCmd);
                if (countResult.success && countResult.stdout) {
                    totalCount = countResult.stdout
                        .split('\n')
                        .reduce((sum, line) => sum + (parseInt(line.trim()) || 0), 0);
                }
            }
            return { size: totalSize, count: totalCount };
        } catch (error) {
            console.error('计算大小失败:', error);
            return { size: 0, count: 0 };
        }
    }, []);

    return { calculateSize };
}