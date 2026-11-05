// src/components/MiddlePanel/FileManager/hooks/useSearch.js
import { useState, useEffect } from 'react';
import { convertToSymbolic } from '../utils/fileHelpers';

export function useSearch({ sshConnected, currentPath, isInitialized, showHiddenFiles }) {
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [isSearching, setIsSearching] = useState(false);

    useEffect(() => {
        const timer = setTimeout(async () => {
            if (!searchQuery || !searchQuery.trim() || !sshConnected || !isInitialized) {
                setSearchResults([]);
                setIsSearching(false);
                return;
            }
            setIsSearching(true);
            try {
                const query = searchQuery.trim();
                const hiddenFilter = showHiddenFiles ? '' : ' ! -path "*/.*"';
                const result = await window.electronAPI.sshExec(
                    `find "${currentPath}" \\( -type f -o -type d \\) -name "*${query}*" ${hiddenFilter} -printf "%y|%p|%s|%u|%g|%m|%T@\\n" 2>/dev/null | head -200`
                );
                if (result.success && result.stdout) {
                    const lines = result.stdout.split('\n').filter(line => line.trim());
                    // 🔥 使用 Map 去重，key 为 path
                    const uniqueResults = new Map();
                    
                    lines.forEach(line => {
                        const parts = line.split('|');
                        if (parts.length < 7) return;
                        const type = parts[0];
                        const path = parts[1];
                        
                        // 跳过重复路径
                        if (uniqueResults.has(path)) return;
                        
                        const size = parseInt(parts[2]) || 0;
                        const owner = parts[3] || 'unknown';
                        const group = parts[4] || 'unknown';
                        const permNum = parts[5] || '';
                        const modifyTimeTs = parseFloat(parts[6]) || 0;
                        const modifyTime = modifyTimeTs ? new Date(modifyTimeTs * 1000).toLocaleString('zh-CN') : '';
                        const name = path.split('/').pop() || path;
                        const isDirectory = type === 'd';
                        const permStr = convertToSymbolic(permNum, isDirectory);
                        
                        uniqueResults.set(path, {
                            id: path,  // 🔥 唯一 ID = 完整路径
                            name,
                            path,
                            isDirectory,
                            isFile: type === 'f',
                            isLink: type === 'l',
                            isSearchResult: true,
                            size: isDirectory ? 0 : size,
                            permissions: permStr,
                            owner,
                            group,
                            modifyTime,
                        });
                    });

                    const results = Array.from(uniqueResults.values());
                    results.sort((a, b) => {
                        if (a.isDirectory && !b.isDirectory) return -1;
                        if (!a.isDirectory && b.isDirectory) return 1;
                        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
                    });
                    setSearchResults(results);
                } else {
                    setSearchResults([]);
                }
            } catch (error) {
                console.error('搜索失败:', error);
                setSearchResults([]);
            }
            setIsSearching(false);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchQuery, sshConnected, currentPath, showHiddenFiles, isInitialized]);

    return {
        searchQuery,
        setSearchQuery,
        searchResults,
        setSearchResults,
        isSearching,
    };
}