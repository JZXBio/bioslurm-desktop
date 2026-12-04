// src/components/MiddlePanel/FileManager/dialogs/DialogProperties.jsx
import { useState, useEffect, useRef } from 'react';
import { DialogPortal } from './DialogPortal';
import SoftwarePanelIcon from '../../../icons/System/software_scanner/SoftwarePanelIcon';

// 辅助：将符号权限转换为数字权限
function symbolicToNumeric(symbolic) {
    if (!symbolic || symbolic.length < 9) return '';
    const perm = symbolic.slice(-9);
    const map = { 'r': 4, 'w': 2, 'x': 1, '-': 0 };
    let result = '';
    for (let i = 0; i < 9; i += 3) {
        const sum = map[perm[i]] + map[perm[i + 1]] + map[perm[i + 2]];
        result += sum;
    }
    return result;
}

// 检查权限是否一致
function checkPermissionsConsistency(selectedFiles) {
    const permList = selectedFiles
        .map(f => f.permissions || '')
        .filter(p => p.length >= 9)
        .map(p => p.slice(-9));

    if (permList.length === 0) {
        return { allSame: false, display: '', numeric: '' };
    }

    if (permList.length !== selectedFiles.length) {
        return { allSame: false, display: '', numeric: '' };
    }

    const allSame = permList.every(p => p === permList[0]);
    if (allSame) {
        const firstPerm = selectedFiles.find(f => f.permissions && f.permissions.length >= 9)?.permissions || '';
        const numeric = symbolicToNumeric(firstPerm);
        return { allSame: true, display: firstPerm, numeric };
    }

    return { allSame: false, display: '', numeric: '' };
}

function DialogProperties({
    isOpen,
    mode,
    file,
    selectedFiles,
    currentPath,
    files,
    searchResults,
    onClose,
    onCalculateSize,
    onOpenPermissions,
}) {
    const [size, setSize] = useState(0);
    const [subSize, setSubSize] = useState(0);
    const [totalSize, setTotalSize] = useState(0);
    const [itemCount, setItemCount] = useState(0);
    const [isCalculating, setIsCalculating] = useState(false);
    const [isCalculatingSub, setIsCalculatingSub] = useState(false);
    const [refreshingSingle, setRefreshingSingle] = useState(false);
    const [refreshingFileTotal, setRefreshingFileTotal] = useState(false);
    const [refreshingFolderTotal, setRefreshingFolderTotal] = useState(false);

    const [singleDirCalculated, setSingleDirCalculated] = useState(false);
    const [multipleFolderCalculated, setMultipleFolderCalculated] = useState(false);
    const [blankSubCalculated, setBlankSubCalculated] = useState(false);

    const calcCancelledRef = useRef(false);
    const calcGenerationRef = useRef(0);

    const [blankFolderPaths, setBlankFolderPaths] = useState([]);
    const [singleDirPath, setSingleDirPath] = useState('');
    const [multipleFolderPaths, setMultipleFolderPaths] = useState([]);

    // 🔥 软链接目标：按需查询
    const [linkInfo, setLinkInfo] = useState(null);
    const [linkLoading, setLinkLoading] = useState(false);

    const formatSize = (bytes) => {
        if (!bytes || bytes === 0) return '0 B';
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
        if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
        return (bytes / 1073741824).toFixed(2) + ' GB';
    };

    useEffect(() => {
        return () => {
            calcCancelledRef.current = true;
            calcGenerationRef.current += 1;
        };
    }, []);

    // 🔥 软链接目标：按需查询
    useEffect(() => {
        if (!isOpen) {
            setLinkInfo(null);
            setLinkLoading(false);
            return;
        }

        if (!file || !file.isLink) {
            setLinkInfo(null);
            setLinkLoading(false);
            return;
        }

        const fullPath = file.path
            || (currentPath === '/'
                ? `/${file.name}`
                : `${currentPath}/${file.name}`);

        let cancelled = false;
        setLinkLoading(true);

        window.electronAPI.sshReadLink(fullPath)
            .then((res) => {
                if (cancelled) return;
                if (res?.success) {
                    setLinkInfo({
                        linkTarget: res.linkTarget,
                        linkBroken: !!res.linkBroken,
                        linkTargetIsDirectory: !!res.linkTargetIsDirectory,
                    });
                } else {
                    setLinkInfo({ linkTarget: null, linkBroken: true, linkTargetIsDirectory: false });
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setLinkInfo({ linkTarget: null, linkBroken: true, linkTargetIsDirectory: false });
                }
            })
            .finally(() => {
                if (!cancelled) setLinkLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [isOpen, file?.id, file?.isLink, file?.path, file?.name, currentPath]);

    const singleFileKey = `${file?.path || ''}\u0000${file?.name || ''}\u0000${file?.isDirectory ? 1 : 0}`;
    const selectedFilesKey = (selectedFiles || [])
        .map((item) => `${item?.path || ''}\u0000${item?.name || ''}\u0000${item?.isDirectory ? 1 : 0}`)
        .join('|');

    // 关闭、重新打开或切换属性目标时，立即结束上一次计算状态并作废旧请求
    useEffect(() => {
        calcGenerationRef.current += 1;
        calcCancelledRef.current = !isOpen;
        setIsCalculating(false);
        setIsCalculatingSub(false);
        setRefreshingSingle(false);
        setRefreshingFileTotal(false);
        setRefreshingFolderTotal(false);
    }, [isOpen, mode, singleFileKey, selectedFilesKey, currentPath]);

    useEffect(() => {
        if (!isOpen || (mode !== 'single' && mode !== 'searchSingle') || !file) return;

        const isDir = file.isDirectory === true;

        if (!isDir) {
            setSize(file.size || 0);
            setItemCount(0);
            setSingleDirCalculated(false);
            setSingleDirPath('');
            return;
        }

        const fullPath = file.path || (currentPath === '/' ? `/${file.name}` : `${currentPath}/${file.name}`);
        setSingleDirPath(fullPath);
        setSize(0);
        setItemCount(0);
        setSingleDirCalculated(false);
    }, [isOpen, mode, singleFileKey, currentPath]);

    useEffect(() => {
        if (!isOpen || mode !== 'multiple' || !selectedFiles || selectedFiles.length === 0) return;

        const fileObjects = selectedFiles.filter(f => !f.isDirectory);
        const folderObjects = selectedFiles.filter(f => f.isDirectory);

        const directFileSize = fileObjects.reduce((sum, f) => sum + (f.size || 0), 0);
        setSize(directFileSize);

        if (folderObjects.length > 0) {
            const folderPaths = folderObjects.map(f =>
                currentPath === '/' ? `/${f.name}` : `${currentPath}/${f.name}`
            );
            setMultipleFolderPaths(folderPaths);
            setSubSize(0);
            setMultipleFolderCalculated(false);
        } else {
            setMultipleFolderPaths([]);
            setSubSize(0);
            setMultipleFolderCalculated(false);
        }
    }, [isOpen, mode, selectedFilesKey, currentPath]);

    useEffect(() => {
        if (!isOpen || mode !== 'searchMultiple' || !selectedFiles || selectedFiles.length === 0) return;
        const total = selectedFiles.reduce((sum, f) => sum + (f.size || 0), 0);
        setTotalSize(total);
    }, [isOpen, mode, selectedFiles]);

    useEffect(() => {
        if (!isOpen || mode !== 'searchBlank' || !searchResults || searchResults.length === 0) return;
        const total = searchResults.reduce((sum, f) => sum + (f.size || 0), 0);
        setTotalSize(total);
    }, [isOpen, mode, searchResults]);

    useEffect(() => {
        if (!isOpen || mode !== 'blank' || !files) return;

        const fileList = files.filter(f => !f.isDirectory);
        const folderList = files.filter(f => f.isDirectory);

        setItemCount(fileList.length + folderList.length);
        setSize(fileList.reduce((sum, f) => sum + (f.size || 0), 0));

        const folderPaths = folderList.map(f =>
            currentPath === '/' ? `/${f.name}` : `${currentPath}/${f.name}`
        );
        setBlankFolderPaths(folderPaths);
        setSubSize(0);
        setBlankSubCalculated(false);
    }, [isOpen, mode, files, currentPath]);

    useEffect(() => {
        if (mode === 'blank') {
            setTotalSize(size + subSize);
        }
    }, [size, subSize, mode]);

    const handleCalcSingleDir = async () => {
        if (isCalculating || !singleDirPath) return;
        const generation = calcGenerationRef.current;
        setIsCalculating(true);
        try {
            const result = await onCalculateSize?.(singleDirPath, true, true);
            if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
            if (result) {
                setSize(result.size || 0);
                setItemCount(result.count || 0);
            }
            setSingleDirCalculated(true);
        } finally {
            if (generation === calcGenerationRef.current && !calcCancelledRef.current) setIsCalculating(false);
        }
    };

    const handleRefreshSingleSize = async () => {
        if (!file || refreshingSingle || isCalculating) return;
        const generation = calcGenerationRef.current;
        const isDir = file.isDirectory === true;
        const fullPath = file.path
            || (currentPath === '/' ? `/${file.name}` : `${currentPath}/${file.name}`);
        setRefreshingSingle(true);
        try {
            const result = await onCalculateSize?.(fullPath, isDir, isDir);
            if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
            if (result) {
                setSize(result.size || 0);
                if (isDir) setItemCount(result.count || 0);
            }
        } finally {
            if (generation === calcGenerationRef.current && !calcCancelledRef.current) setRefreshingSingle(false);
        }
    };

    const selectedFullPath = (item) =>
        item?.path || (currentPath === '/' ? `/${item?.name || ''}` : `${currentPath}/${item?.name || ''}`);

    const handleRefreshFileTotal = async () => {
        if (refreshingFileTotal || isCalculating) return;
        const generation = calcGenerationRef.current;
        const paths = (selectedFiles || [])
            .filter((item) => !item.isDirectory)
            .map(selectedFullPath)
            .filter(Boolean);
        if (paths.length === 0) {
            setSize(0);
            return;
        }
        setRefreshingFileTotal(true);
        try {
            const result = await onCalculateSize?.(paths, false, false);
            if (generation === calcGenerationRef.current && !calcCancelledRef.current && result) {
                setSize(result.size || 0);
            }
        } finally {
            if (generation === calcGenerationRef.current && !calcCancelledRef.current) setRefreshingFileTotal(false);
        }
    };

    const handleRefreshFolderTotal = async () => {
        if (refreshingFolderTotal || isCalculating || multipleFolderPaths.length === 0) return;
        const generation = calcGenerationRef.current;
        setRefreshingFolderTotal(true);
        try {
            const result = await onCalculateSize?.(multipleFolderPaths, true, false);
            if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
            if (result) setSubSize(result.size || 0);
            setMultipleFolderCalculated(true);
        } finally {
            if (generation === calcGenerationRef.current && !calcCancelledRef.current) setRefreshingFolderTotal(false);
        }
    };

    const handleRefreshMultiTotal = () => {
        handleRefreshFileTotal();
        handleRefreshFolderTotal();
    };

    const handleCalcMultipleFolders = async () => {
        if (isCalculating || !multipleFolderPaths || multipleFolderPaths.length === 0) return;
        const generation = calcGenerationRef.current;
        setIsCalculating(true);
        try {
            const result = await onCalculateSize?.(multipleFolderPaths, true, false);
            if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
            if (result) setSubSize(result.size || 0);
            setMultipleFolderCalculated(true);
        } finally {
            if (generation === calcGenerationRef.current && !calcCancelledRef.current) setIsCalculating(false);
        }
    };

    const handleCalcBlankSub = async () => {
        if (isCalculatingSub || !blankFolderPaths || blankFolderPaths.length === 0) return;
        const generation = calcGenerationRef.current;
        setIsCalculatingSub(true);
        try {
            const result = await onCalculateSize?.(blankFolderPaths, true, false);
            if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
            if (result) setSubSize(result.size || 0);
            setBlankSubCalculated(true);
        } finally {
            if (generation === calcGenerationRef.current && !calcCancelledRef.current) setIsCalculatingSub(false);
        }
    };

    if (!isOpen) return null;

    // ============================================================
    // 单个文件
    // ============================================================
    if ((mode === 'single' || mode === 'searchSingle') && file) {
        const isDir = file.isDirectory === true;
        const fileName = file.name || '未命名';
        const fullPath = file.path || (currentPath === '/' ? `/${fileName}` : `${currentPath}/${fileName}`);
        const modifyTime = file.modifyTime || '未知';
        const permissions = file.permissions || '未知';
        const owner = file.owner || '未知';
        const group = file.group || '未知';

        let typeLabel;
        if (file.isLink) {
            typeLabel = '🔗 软链接';
        } else if (isDir) {
            typeLabel = '📁 文件夹';
        } else {
            typeLabel = '📄 文件';
        }

        const isSearch = mode === 'searchSingle';
        const numericPerm = symbolicToNumeric(permissions);

        return (
            <DialogPortal>
                <div
                    className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        if (e.target === e.currentTarget) onClose();
                    }}
                >
                    <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[440px] p-6 dialog-content select-none">
                        <h3 className="text-lg font-semibold text-[#333333] mb-4 select-none flex items-center gap-1.5">
                            {isSearch ? '🔍 属性' : (
                                <>
                                    <SoftwarePanelIcon className="w-4 h-4" />
                                    属性
                                </>
                            )}
                        </h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">名称</span>
                                <span className="text-sm text-[#333333] truncate select-text">{fileName}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">类型</span>
                                <span className="text-sm text-[#333333]">{typeLabel}</span>
                            </div>

                            {/* 🔥 软链接：链接目标 / 状态 / 目标类型 */}
                            {file.isLink && (
                                <>
                                    <div className="flex items-start">
                                        <span className="text-sm text-[#666666] w-20 flex-shrink-0">链接目标</span>
                                        <span
                                            className="text-sm font-mono select-text break-all"
                                            style={{ color: '#0099cc' }}
                                            title={linkInfo?.linkTarget || '(未知)'}
                                        >
                                            {linkLoading
                                                ? '查询中...'
                                                : (linkInfo?.linkTarget || '(未知)')}
                                        </span>
                                    </div>
                                    {!linkLoading && linkInfo?.linkBroken && (
                                        <div className="flex items-center">
                                            <span className="text-sm text-[#666666] w-20 flex-shrink-0">状态</span>
                                            <span className="text-sm text-red-500">⚠️ 断链（目标不存在）</span>
                                        </div>
                                    )}
                                    {!linkLoading && !linkInfo?.linkBroken && linkInfo?.linkTargetIsDirectory && (
                                        <div className="flex items-center">
                                            <span className="text-sm text-[#666666] w-20 flex-shrink-0">目标类型</span>
                                            <span className="text-sm text-[#333333]">📁 文件夹</span>
                                        </div>
                                    )}
                                </>
                            )}

                            {/* 🔥 普通文件且有硬链接：显示链接数 */}
                            {!file.isLink && !isDir && file.nlink > 1 && (
                                <div className="flex items-center">
                                    <span className="text-sm text-[#666666] w-20 flex-shrink-0">硬链接数</span>
                                    <span className="text-sm text-[#333333]">{file.nlink}</span>
                                </div>
                            )}

                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">位置</span>
                                <span className="text-sm text-[#333333] truncate select-text" title={fullPath}>{fullPath}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">大小</span>
                                {isDir ? (
                                    isCalculating ? (
                                        <span className="text-sm text-[#333333]">计算中...</span>
                                    ) : singleDirCalculated ? (
                                        <>
                                            <button
                                                type="button"
                                                onClick={handleRefreshSingleSize}
                                                className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                                title="点击重新计算大小和子项数量"
                                            >
                                                {formatSize(size)}{refreshingSingle ? '...' : ''}
                                            </button>
                                            <span className="text-xs text-[#888888] ml-2">（递归统计）</span>
                                        </>
                                    ) : (
                                        <button
                                            onClick={handleCalcSingleDir}
                                            className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                            title="点击递归统计文件夹大小"
                                        >
                                            计算
                                        </button>
                                    )
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleRefreshSingleSize}
                                        className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                        title="点击重新计算文件大小"
                                    >
                                        {formatSize(size)}{refreshingSingle ? '...' : ''}
                                    </button>
                                )}
                            </div>
                            {isDir && singleDirCalculated && (
                                <div className="flex items-center">
                                    <span className="text-sm text-[#666666] w-20 flex-shrink-0">子项数量</span>
                                    <span className="text-sm text-[#333333]">{itemCount} 项</span>
                                    <span className="text-xs text-[#888888] ml-2">（仅直接子项）</span>
                                </div>
                            )}
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">权限</span>
                                <span className="text-sm font-mono text-[#333333]">
                                    {permissions}
                                    {numericPerm && (
                                        <span className="text-xs text-[#888888] ml-1.5">
                                            ({numericPerm})
                                        </span>
                                    )}
                                </span>
                                <button
                                    onClick={() => {
                                        if (onOpenPermissions) {
                                            onOpenPermissions([file], currentPath);
                                        }
                                    }}
                                    className="ml-2 w-5 h-5 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#888888] hover:text-[#4a90d9] transition-colors flex-shrink-0"
                                    title="修改权限"
                                >
                                    ⚙️
                                </button>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">所有者</span>
                                <span className="text-sm text-[#333333]">{owner}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">所有组</span>
                                <span className="text-sm text-[#333333]">{group}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">修改时间</span>
                                <span className="text-sm text-[#333333]">{modifyTime}</span>
                            </div>
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">确定</button>
                        </div>
                    </div>
                </div>
            </DialogPortal>
        );
    }

    // ============================================================
    // 多个文件
    // ============================================================
    if (mode === 'multiple' && selectedFiles && selectedFiles.length > 1) {
        const fileCount = selectedFiles.filter(f => !f.isDirectory).length;
        const folderCount = selectedFiles.filter(f => f.isDirectory).length;
        const count = selectedFiles.length;
        const hasFolder = folderCount > 0;

        const { allSame, display, numeric } = checkPermissionsConsistency(selectedFiles);

        let typeStr = `已选 ${count} 项`;
        if (fileCount > 0 && folderCount > 0) {
            typeStr = `已选 ${count} 项（📄 ${fileCount} 个文件，📁 ${folderCount} 个文件夹）`;
        } else if (fileCount > 0) {
            typeStr = `已选 ${count} 项（📄 ${fileCount} 个文件）`;
        } else if (folderCount > 0) {
            typeStr = `已选 ${count} 项（📁 ${folderCount} 个文件夹）`;
        }

        return (
            <DialogPortal>
                <div
                    className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        if (e.target === e.currentTarget) onClose();
                    }}
                >
                    <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[440px] p-6 dialog-content select-none">
                        <h3 className="text-lg font-semibold text-[#333333] mb-4 select-none flex items-center gap-1.5">
                            <SoftwarePanelIcon className="w-4 h-4" />
                            属性
                        </h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">类型</span>
                                <span className="text-sm text-[#333333]">{typeStr}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">位置</span>
                                <span className="text-sm text-[#333333] truncate select-text">{currentPath}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">文件总大小</span>
                                <button
                                    type="button"
                                    onClick={handleRefreshFileTotal}
                                    className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                    title="点击重新计算文件总大小"
                                >
                                    {formatSize(size)}{refreshingFileTotal ? '...' : ''}
                                </button>
                                <span className="text-xs text-[#888888] ml-2">（直接累加）</span>
                            </div>
                            {hasFolder && (
                                <div className="flex items-center">
                                    <span className="text-sm text-[#666666] w-24 flex-shrink-0">文件夹总大小</span>
                                    {isCalculating ? (
                                        <span className="text-sm text-[#333333]">计算中...</span>
                                    ) : multipleFolderCalculated ? (
                                        <>
                                            <button
                                                type="button"
                                                onClick={handleRefreshFolderTotal}
                                                className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                                title="点击重新计算文件夹递归总大小"
                                            >
                                                {formatSize(subSize)}{refreshingFolderTotal ? '...' : ''}
                                            </button>
                                            <span className="text-xs text-[#888888] ml-2">（递归统计）</span>
                                        </>
                                    ) : (
                                        <button
                                            onClick={handleCalcMultipleFolders}
                                            className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                            title="点击递归统计选中文件夹的总大小"
                                        >
                                            计算（{folderCount} 个文件夹）
                                        </button>
                                    )}
                                </div>
                            )}
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">权限</span>
                                <span className="text-sm font-mono text-[#333333]">
                                    {allSame ? (
                                        <>
                                            {display}
                                            {numeric && (
                                                <span className="text-xs text-[#888888] ml-1.5">
                                                    ({numeric})
                                                </span>
                                            )}
                                        </>
                                    ) : (
                                        <span className="text-xs text-[#888888]">（不一致）</span>
                                    )}
                                </span>
                                <button
                                    onClick={() => {
                                        if (onOpenPermissions) {
                                            onOpenPermissions(selectedFiles, currentPath);
                                        }
                                    }}
                                    className="ml-2 w-5 h-5 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#888888] hover:text-[#4a90d9] transition-colors flex-shrink-0"
                                    title="批量修改权限"
                                >
                                    ⚙️
                                </button>
                            </div>
                            <div className="flex items-center border-t border-[#e0e0e0] pt-2">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 font-medium">合计</span>
                                {isCalculating ? (
                                    <span className="text-sm font-medium text-[#333333]">计算中...</span>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleRefreshMultiTotal}
                                        className="text-sm font-medium text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                        title="点击重新计算文件总大小和文件夹递归总大小"
                                    >
                                        {formatSize(size + subSize)}
                                        {(refreshingFileTotal || refreshingFolderTotal) ? '...' : ''}
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">确定</button>
                        </div>
                    </div>
                </div>
            </DialogPortal>
        );
    }

    // 搜索多选（不变）
    if (mode === 'searchMultiple' && selectedFiles && selectedFiles.length > 1) {
        const fileCount = selectedFiles.filter(f => !f.isDirectory).length;
        const folderCount = selectedFiles.filter(f => f.isDirectory).length;
        const totalSize = selectedFiles.reduce((sum, f) => sum + (f.size || 0), 0);

        const { allSame, display, numeric } = checkPermissionsConsistency(selectedFiles);

        const paths = selectedFiles.map(f => f.path || '');
        const dirPaths = paths.map(p => {
            const lastSlash = p.lastIndexOf('/');
            return lastSlash > 0 ? p.substring(0, lastSlash) : '/';
        });
        const allSameDir = dirPaths.every(d => d === dirPaths[0]);
        const commonDir = allSameDir ? dirPaths[0] : '（多个不同目录）';

        let typeStr = `已选 ${selectedFiles.length} 项`;
        if (fileCount > 0 && folderCount > 0) {
            typeStr = `已选 ${selectedFiles.length} 项（📄 ${fileCount} 个文件，📁 ${folderCount} 个文件夹）`;
        } else if (fileCount > 0) {
            typeStr = `已选 ${selectedFiles.length} 项（📄 ${fileCount} 个文件）`;
        } else if (folderCount > 0) {
            typeStr = `已选 ${selectedFiles.length} 项（📁 ${folderCount} 个文件夹）`;
        }

        const hasFiles = fileCount > 0;

        return (
            <DialogPortal>
                <div
                    className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        if (e.target === e.currentTarget) onClose();
                    }}
                >
                    <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[460px] p-6 dialog-content select-none">
                        <h3 className="text-lg font-semibold text-[#333333] mb-4 select-none">🔍 属性</h3>
                        <div className="space-y-3">
                            <div className="flex items-start">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">类型</span>
                                <span className="text-sm text-[#333333] select-text">{typeStr}</span>
                            </div>
                            {hasFiles && (
                                <div className="flex items-start">
                                    <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">总大小</span>
                                    <span className="text-sm text-[#333333] select-text">{formatSize(totalSize)}</span>
                                    <span className="text-xs text-[#888888] ml-2">（仅文件）</span>
                                </div>
                            )}
                            <div className="flex items-start border-t border-[#e0e0e0] pt-2">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">权限</span>
                                <span className="text-sm font-mono text-[#333333] select-text">
                                    {allSame ? (
                                        <>
                                            {display}
                                            {numeric && (
                                                <span className="text-xs text-[#888888] ml-1.5">
                                                    ({numeric})
                                                </span>
                                            )}
                                        </>
                                    ) : (
                                        <span className="text-xs text-[#888888]">（不一致）</span>
                                    )}
                                </span>
                                <button
                                    onClick={() => {
                                        if (onOpenPermissions) {
                                            onOpenPermissions(selectedFiles, currentPath);
                                        }
                                    }}
                                    className="ml-2 w-5 h-5 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#888888] hover:text-[#4a90d9] transition-colors flex-shrink-0"
                                    title="批量修改权限"
                                >
                                    ⚙️
                                </button>
                            </div>
                            <div className="flex items-start">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">是否同目录</span>
                                <span className="text-sm text-[#333333] select-text">
                                    {allSameDir ? '✅ 是' : '❌ 否'}
                                </span>
                            </div>
                            <div className="flex items-start">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">所属目录</span>
                                <div className="flex-1">
                                    <span
                                        className="text-sm text-[#333333] select-text break-all whitespace-pre-wrap"
                                        title={commonDir}
                                    >
                                        {commonDir}
                                    </span>
                                </div>
                            </div>
                            {!allSameDir && (
                                <div className="text-xs text-[#888888] select-none">（文件分布在多个不同目录）</div>
                            )}
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">确定</button>
                        </div>
                    </div>
                </div>
            </DialogPortal>
        );
    }

    // 搜索空白（不变）
    if (mode === 'searchBlank' && searchResults) {
        const fileCount = searchResults.filter(f => !f.isDirectory).length;
        const folderCount = searchResults.filter(f => f.isDirectory).length;

        let typeStr = `${searchResults.length} 项`;
        if (fileCount > 0 && folderCount > 0) {
            typeStr = `${searchResults.length} 项（📄 ${fileCount} 个文件，📁 ${folderCount} 个文件夹）`;
        } else if (fileCount > 0) {
            typeStr = `${searchResults.length} 项（📄 ${fileCount} 个文件）`;
        } else if (folderCount > 0) {
            typeStr = `${searchResults.length} 项（📁 ${folderCount} 个文件夹）`;
        }

        return (
            <DialogPortal>
                <div
                    className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        if (e.target === e.currentTarget) onClose();
                    }}
                >
                    <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[440px] p-6 dialog-content select-none">
                        <h3 className="text-lg font-semibold text-[#333333] mb-4 select-none">🔍 属性</h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">类型</span>
                                <span className="text-sm text-[#333333]">{typeStr}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">总大小</span>
                                <span className="text-sm text-[#333333]">{formatSize(totalSize)}</span>
                                <span className="text-xs text-[#888888] ml-2">（递归统计）</span>
                            </div>
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">确定</button>
                        </div>
                    </div>
                </div>
            </DialogPortal>
        );
    }

    // ============================================================
    // 空白区域
    // ============================================================
    if (mode === 'blank' && files) {
        const fileList = files.filter(f => !f.isDirectory);
        const folderList = files.filter(f => f.isDirectory);
        const fileCount = fileList.length;
        const folderCount = folderList.length;
        const hasSubDir = folderCount > 0;

        return (
            <DialogPortal>
                <div
                    className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        if (e.target === e.currentTarget) onClose();
                    }}
                >
                    <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[440px] p-6 dialog-content select-none">
                        <h3 className="text-lg font-semibold text-[#333333] mb-4 select-none flex items-center gap-1.5">
                            <SoftwarePanelIcon className="w-4 h-4" />
                            目录属性
                        </h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">位置</span>
                                <span className="text-sm text-[#333333] truncate select-text">{currentPath}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">文件</span>
                                <span className="text-sm text-[#333333]">{fileCount} 个</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">文件夹</span>
                                <span className="text-sm text-[#333333]">{folderCount} 个</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">当前目录大小</span>
                                <span className="text-sm text-[#333333]">{formatSize(size)}</span>
                                <span className="text-xs text-[#888888] ml-2">（仅当前目录文件）</span>
                            </div>
                            {hasSubDir && (
                                <>
                                    <div className="flex items-center">
                                        <span className="text-sm text-[#666666] w-28 flex-shrink-0">子目录大小</span>
                                        {isCalculatingSub ? (
                                            <span className="text-sm text-[#333333]">计算中...</span>
                                        ) : blankSubCalculated ? (
                                            <>
                                                <span className="text-sm text-[#333333]">{formatSize(subSize)}</span>
                                                <span className="text-xs text-[#888888] ml-2">（递归统计）</span>
                                            </>
                                        ) : (
                                            <button
                                                onClick={handleCalcBlankSub}
                                                className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                                title={`共 ${blankFolderPaths.length} 个子目录，点击递归统计`}
                                            >
                                                计算（{blankFolderPaths.length} 个子目录）
                                            </button>
                                        )}
                                    </div>
                                    <div className="flex items-center border-t border-[#e0e0e0] pt-2">
                                        <span className="text-sm text-[#666666] w-28 flex-shrink-0 font-medium">合计</span>
                                        <span className="text-sm font-medium text-[#333333]">
                                            {isCalculatingSub ? '计算中...' : formatSize(totalSize)}
                                        </span>
                                        <span className="text-xs text-[#888888] ml-2">（当前目录 + 子目录）</span>
                                    </div>
                                </>
                            )}
                            {!hasSubDir && (
                                <div className="flex items-center border-t border-[#e0e0e0] pt-2">
                                    <span className="text-sm text-[#666666] w-28 flex-shrink-0 font-medium">合计</span>
                                    <span className="text-sm font-medium text-[#333333]">{formatSize(size)}</span>
                                </div>
                            )}
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">确定</button>
                        </div>
                    </div>
                </div>
            </DialogPortal>
        );
    }

    return null;
}

export default DialogProperties;