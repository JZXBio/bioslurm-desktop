// src/components/MiddlePanel/FileManager/dialogs/DialogProperties.jsx
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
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
    const { t } = useTranslation();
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

    const formatBytesDisplay = (bytes) => {
        const value = Number(bytes) || 0;
        return `${formatSize(value)} (${value})`;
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
            // 先显示缓存值，同时在后台重新获取一次真实大小。
            const generation = calcGenerationRef.current;
            const fullPath = file.path || (currentPath === '/' ? `/${file.name}` : `${currentPath}/${file.name}`);
            setRefreshingSingle(true);
            (async () => {
                try {
                    const result = await onCalculateSize?.(fullPath, false, false);
                    if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
                    if (result) setSize(result.size || 0);
                } catch (error) {
                    console.warn('自动刷新文件大小失败:', error);
                } finally {
                    if (generation === calcGenerationRef.current && !calcCancelledRef.current) {
                        setRefreshingSingle(false);
                    }
                }
            })();
            return;
        }

        const fullPath = file.path || (currentPath === '/' ? `/${file.name}` : `${currentPath}/${file.name}`);
        setSingleDirPath(fullPath);
        setSize(0);
        setItemCount(0);
        setSingleDirCalculated(false);
    }, [isOpen, mode, singleFileKey, currentPath, onCalculateSize]);

    useEffect(() => {
        if (!isOpen || mode !== 'multiple' || !selectedFiles || selectedFiles.length === 0) return;

        const fileObjects = selectedFiles.filter(f => !f.isDirectory);
        const folderObjects = selectedFiles.filter(f => f.isDirectory);

        const directFileSize = fileObjects.reduce((sum, f) => sum + (f.size || 0), 0);
        setSize(directFileSize);

        // 纯文件多选：先显示缓存合计，再自动刷新一次。
        // 含有文件夹时仍保持原来的手动计算逻辑。
        if (folderObjects.length === 0 && fileObjects.length > 0) {
            const generation = calcGenerationRef.current;
            const paths = fileObjects.map((item) => (
                item.path || (currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`)
            )).filter(Boolean);
            if (paths.length > 0) {
                setRefreshingFileTotal(true);
                (async () => {
                    try {
                        const result = await onCalculateSize?.(paths, false, false);
                        if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
                        if (result) setSize(result.size || 0);
                    } catch (error) {
                        console.warn('自动刷新多文件大小失败:', error);
                    } finally {
                        if (generation === calcGenerationRef.current && !calcCancelledRef.current) {
                            setRefreshingFileTotal(false);
                        }
                    }
                })();
            }
        }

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
    }, [isOpen, mode, selectedFilesKey, currentPath, onCalculateSize]);

    useEffect(() => {
        if (!isOpen || mode !== 'searchMultiple' || !selectedFiles || selectedFiles.length === 0) return;
        const total = selectedFiles.reduce((sum, f) => sum + (f.size || 0), 0);
        setTotalSize(total);
        const hasFolder = selectedFiles.some((f) => f.isDirectory);
        if (!hasFolder) {
            const generation = calcGenerationRef.current;
            const paths = selectedFiles.map((f) => f.path || '').filter(Boolean);
            if (paths.length > 0) {
                setRefreshingFileTotal(true);
                (async () => {
                    try {
                        const result = await onCalculateSize?.(paths, false, false);
                        if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
                        if (result) setTotalSize(result.size || 0);
                    } catch (error) {
                        console.warn('自动刷新搜索结果大小失败:', error);
                    } finally {
                        if (generation === calcGenerationRef.current && !calcCancelledRef.current) {
                            setRefreshingFileTotal(false);
                        }
                    }
                })();
            }
        }
    }, [isOpen, mode, selectedFiles, onCalculateSize]);

    useEffect(() => {
        if (!isOpen || mode !== 'searchBlank' || !searchResults || searchResults.length === 0) return;
        const total = searchResults.reduce((sum, f) => sum + (f.size || 0), 0);
        setTotalSize(total);
        const hasFolder = searchResults.some((f) => f.isDirectory);
        if (!hasFolder) {
            const generation = calcGenerationRef.current;
            const paths = searchResults.map((f) => f.path || '').filter(Boolean);
            if (paths.length > 0) {
                setRefreshingFileTotal(true);
                (async () => {
                    try {
                        const result = await onCalculateSize?.(paths, false, false);
                        if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
                        if (result) setTotalSize(result.size || 0);
                    } catch (error) {
                        console.warn('自动刷新搜索结果大小失败:', error);
                    } finally {
                        if (generation === calcGenerationRef.current && !calcCancelledRef.current) {
                            setRefreshingFileTotal(false);
                        }
                    }
                })();
            }
        }
    }, [isOpen, mode, searchResults, onCalculateSize]);

    useEffect(() => {
        if (!isOpen || mode !== 'blank' || !files) return;

        const fileList = files.filter(f => !f.isDirectory);
        const folderList = files.filter(f => f.isDirectory);

        setItemCount(fileList.length + folderList.length);
        setSize(fileList.reduce((sum, f) => sum + (f.size || 0), 0));

        // 当前目录没有子文件夹时，文件大小直接相加；打开属性后自动刷新一次。
        if (folderList.length === 0 && fileList.length > 0) {
            const generation = calcGenerationRef.current;
            const paths = fileList.map((item) => (
                item.path || (currentPath === '/' ? `/${item.name}` : `${currentPath}/${item.name}`)
            )).filter(Boolean);
            if (paths.length > 0) {
                setRefreshingFileTotal(true);
                (async () => {
                    try {
                        const result = await onCalculateSize?.(paths, false, false);
                        if (generation !== calcGenerationRef.current || calcCancelledRef.current) return;
                        if (result) setSize(result.size || 0);
                    } catch (error) {
                        console.warn('自动刷新目录文件大小失败:', error);
                    } finally {
                        if (generation === calcGenerationRef.current && !calcCancelledRef.current) {
                            setRefreshingFileTotal(false);
                        }
                    }
                })();
            }
        }

        const folderPaths = folderList.map(f =>
            currentPath === '/' ? `/${f.name}` : `${currentPath}/${f.name}`
        );
        setBlankFolderPaths(folderPaths);
        setSubSize(0);
        setBlankSubCalculated(false);
    }, [isOpen, mode, files, currentPath, onCalculateSize]);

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
        const fileName = file.name || t('propertiesDialog.unnamed');
        const fullPath = file.path || (currentPath === '/' ? `/${fileName}` : `${currentPath}/${fileName}`);
        const modifyTime = file.modifyTime || t('propertiesDialog.unknown');
        const permissions = file.permissions || t('propertiesDialog.unknown');
        const owner = file.owner || t('propertiesDialog.unknown');
        const group = file.group || t('propertiesDialog.unknown');

        let typeLabel;
        if (file.isLink) {
            typeLabel = t('propertiesDialog.types.link');
        } else if (isDir) {
            typeLabel = t('propertiesDialog.types.folder');
        } else {
            typeLabel = t('propertiesDialog.types.file');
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
                            {isSearch ? `🔍 ${t('propertiesDialog.properties')}` : (
                                <>
                                    <SoftwarePanelIcon className="w-4 h-4" />
                                    {t('propertiesDialog.properties')}
                                </>
                            )}
                        </h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.name')}</span>
                                <span className="text-sm text-[#333333] truncate select-text">{fileName}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.type')}</span>
                                <span className="text-sm text-[#333333]">{typeLabel}</span>
                            </div>

                            {/* 🔥 软链接：链接目标 / 状态 / 目标类型 */}
                            {file.isLink && (
                                <>
                                    <div className="flex items-start">
                                        <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.linkTarget')}</span>
                                        <span
                                            className="text-sm font-mono select-text break-all"
                                            style={{ color: '#0099cc' }}
                                            title={linkInfo?.linkTarget || `(${t('propertiesDialog.unknown')})`}
                                        >
                                            {linkLoading
                                                ? t('fileDialogs.compress.checking')
                                                : (linkInfo?.linkTarget || `(${t('propertiesDialog.unknown')})`)}
                                        </span>
                                    </div>
                                    {!linkLoading && linkInfo?.linkBroken && (
                                        <div className="flex items-center">
                                            <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.status')}</span>
                                            <span className="text-sm text-red-500">{t('propertiesDialog.brokenLink')}</span>
                                        </div>
                                    )}
                                    {!linkLoading && !linkInfo?.linkBroken && linkInfo?.linkTargetIsDirectory && (
                                        <div className="flex items-center">
                                            <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.targetType')}</span>
                                            <span className="text-sm text-[#333333]">{t('propertiesDialog.types.folder')}</span>
                                        </div>
                                    )}
                                </>
                            )}

                            {/* 🔥 普通文件且有硬链接：显示链接数 */}
                            {!file.isLink && !isDir && file.nlink > 1 && (
                                <div className="flex items-center">
                                    <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.hardLinks')}</span>
                                    <span className="text-sm text-[#333333]">{file.nlink}</span>
                                </div>
                            )}

                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.location')}</span>
                                <span className="text-sm text-[#333333] truncate select-text" title={fullPath}>{fullPath}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.size')}</span>
                                {isDir ? (
                                    isCalculating ? (
                                        <span className="text-sm text-[#333333]">{t('propertiesDialog.calculating')}</span>
                                    ) : singleDirCalculated ? (
                                        <>
                                            <button
                                                type="button"
                                                onClick={handleRefreshSingleSize}
                                                className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                                title={t('propertiesDialog.single.recalcSizeTitle')}
                                            >
                                                {formatBytesDisplay(size)}{refreshingSingle ? '...' : ''}
                                            </button>
                                            <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.recursiveStats')}</span>
                                        </>
                                    ) : (
                                        <button
                                            onClick={handleCalcSingleDir}
                                            className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                            title={t('propertiesDialog.single.calcFolderTitle')}
                                        >
                                            {t('propertiesDialog.single.calc')}
                                        </button>
                                    )
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleRefreshSingleSize}
                                        className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                        title={t('propertiesDialog.single.recalcFileSizeTitle')}
                                    >
                                        {formatBytesDisplay(size)}{refreshingSingle ? '...' : ''}
                                    </button>
                                )}
                            </div>
                            {isDir && singleDirCalculated && (
                                <div className="flex items-center">
                                    <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.single.itemCount', { count: itemCount })}</span>
                                    <span className="text-sm text-[#333333]"></span>
                                    <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.directChildren')}</span>
                                </div>
                            )}
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.permissions')}</span>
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
                                    title={t('propertiesDialog.single.modifyPermissions')}
                                >
                                    ⚙️
                                </button>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.owner')}</span>
                                <span className="text-sm text-[#333333]">{owner}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.group')}</span>
                                <span className="text-sm text-[#333333]">{group}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-20 flex-shrink-0">{t('propertiesDialog.modifyTime')}</span>
                                <span className="text-sm text-[#333333]">{modifyTime}</span>
                            </div>
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">{t('propertiesDialog.confirm')}</button>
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

        let typeStr = t('propertiesDialog.multiple.selected', { count });
        if (fileCount > 0 && folderCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedMixed', { count, files: fileCount, folders: folderCount });
        } else if (fileCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedFilesOnly', { count, files: fileCount });
        } else if (folderCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedFoldersOnly', { count, folders: folderCount });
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
                            {t('propertiesDialog.properties')}
                        </h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">{t('propertiesDialog.type')}</span>
                                <span className="text-sm text-[#333333]">{typeStr}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">{t('propertiesDialog.location')}</span>
                                <span className="text-sm text-[#333333] truncate select-text">{currentPath}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">{t('propertiesDialog.multiple.fileTotal')}</span>
                                <button
                                    type="button"
                                    onClick={handleRefreshFileTotal}
                                    className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                    title={t('propertiesDialog.multiple.recalcFileTotal')}
                                >
                                    {formatBytesDisplay(size)}{refreshingFileTotal ? '...' : ''}
                                </button>
                                <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.multiple.directAdd')}</span>
                            </div>
                            {hasFolder && (
                                <div className="flex items-center">
                                    <span className="text-sm text-[#666666] w-24 flex-shrink-0">{t('propertiesDialog.multiple.folderTotal')}</span>
                                    {isCalculating ? (
                                        <span className="text-sm text-[#333333]">{t('propertiesDialog.calculating')}</span>
                                    ) : multipleFolderCalculated ? (
                                        <>
                                            <button
                                                type="button"
                                                onClick={handleRefreshFolderTotal}
                                                className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                                title={t('propertiesDialog.multiple.recalcFolderTotal')}
                                            >
                                                {formatBytesDisplay(subSize)}{refreshingFolderTotal ? '...' : ''}
                                            </button>
                                            <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.recursiveStats')}</span>
                                        </>
                                    ) : (
                                        <button
                                            onClick={handleCalcMultipleFolders}
                                            className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                            title={t('propertiesDialog.multiple.calcSelectedFolders')}
                                        >
                                            {t('propertiesDialog.multiple.calcFolders', { count: folderCount })}
                                        </button>
                                    )}
                                </div>
                            )}
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">{t('propertiesDialog.permissions')}</span>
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
                                        <span className="text-xs text-[#888888]">{t('propertiesDialog.multiple.inconsistent')}</span>
                                    )}
                                </span>
                                <button
                                    onClick={() => {
                                        if (onOpenPermissions) {
                                            onOpenPermissions(selectedFiles, currentPath);
                                        }
                                    }}
                                    className="ml-2 w-5 h-5 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#888888] hover:text-[#4a90d9] transition-colors flex-shrink-0"
                                    title={t('propertiesDialog.multiple.batchPermissions')}
                                >
                                    ⚙️
                                </button>
                            </div>
                            <div className="flex items-center border-t border-[#e0e0e0] pt-2">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 font-medium">{t('propertiesDialog.multiple.total')}</span>
                                {isCalculating ? (
                                    <span className="text-sm font-medium text-[#333333]">{t('propertiesDialog.calculating')}</span>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleRefreshMultiTotal}
                                        className="text-sm font-medium text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                        title={t('propertiesDialog.multiple.recalcAll')}
                                    >
                                        {formatBytesDisplay(size + subSize)}
                                        {(refreshingFileTotal || refreshingFolderTotal) ? '...' : ''}
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">{t('propertiesDialog.confirm')}</button>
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
        const commonDir = allSameDir ? dirPaths[0] : t('propertiesDialog.search.multipleDirs');

        let typeStr = t('propertiesDialog.multiple.selected', { count: selectedFiles.length });
        if (fileCount > 0 && folderCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedMixed', { count: selectedFiles.length, files: fileCount, folders: folderCount });
        } else if (fileCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedFilesOnly', { count: selectedFiles.length, files: fileCount });
        } else if (folderCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedFoldersOnly', { count: selectedFiles.length, folders: folderCount });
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
                        <h3 className="text-lg font-semibold text-[#333333] mb-4 select-none">{t('propertiesDialog.search.title')}</h3>
                        <div className="space-y-3">
                            <div className="flex items-start">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">{t('propertiesDialog.type')}</span>
                                <span className="text-sm text-[#333333] select-text">{typeStr}</span>
                            </div>
                            {hasFiles && (
                                <div className="flex items-start">
                                    <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">{t('propertiesDialog.search.totalSize')}</span>
                                    <span className="text-sm text-[#333333] select-text">{formatBytesDisplay(totalSize)}{refreshingFileTotal ? '...' : ''}</span>
                                    <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.search.onlyFiles')}</span>
                                </div>
                            )}
                            <div className="flex items-start border-t border-[#e0e0e0] pt-2">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">{t('propertiesDialog.permissions')}</span>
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
                                        <span className="text-xs text-[#888888]">{t('propertiesDialog.multiple.inconsistent')}</span>
                                    )}
                                </span>
                                <button
                                    onClick={() => {
                                        if (onOpenPermissions) {
                                            onOpenPermissions(selectedFiles, currentPath);
                                        }
                                    }}
                                    className="ml-2 w-5 h-5 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#888888] hover:text-[#4a90d9] transition-colors flex-shrink-0"
                                    title={t('propertiesDialog.multiple.batchPermissions')}
                                >
                                    ⚙️
                                </button>
                            </div>
                            <div className="flex items-start">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">{t('propertiesDialog.search.sameDir')}</span>
                                <span className="text-sm text-[#333333] select-text">
                                    {allSameDir ? t('propertiesDialog.search.yes') : t('propertiesDialog.search.no')}
                                </span>
                            </div>
                            <div className="flex items-start">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0 mt-0.5">{t('propertiesDialog.search.belongingDir')}</span>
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
                                <div className="text-xs text-[#888888] select-none">{t('propertiesDialog.search.multipleDirsNote')}</div>
                            )}
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">{t('propertiesDialog.confirm')}</button>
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

        let typeStr = t('propertiesDialog.multiple.selected', { count: searchResults.length });
        if (fileCount > 0 && folderCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedMixed', { count: searchResults.length, files: fileCount, folders: folderCount });
        } else if (fileCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedFilesOnly', { count: searchResults.length, files: fileCount });
        } else if (folderCount > 0) {
            typeStr = t('propertiesDialog.multiple.selectedFoldersOnly', { count: searchResults.length, folders: folderCount });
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
                        <h3 className="text-lg font-semibold text-[#333333] mb-4 select-none">{t('propertiesDialog.search.title')}</h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">{t('propertiesDialog.type')}</span>
                                <span className="text-sm text-[#333333]">{typeStr}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-24 flex-shrink-0">{t('propertiesDialog.search.totalSize')}</span>
                                <span className="text-sm text-[#333333]">{formatBytesDisplay(totalSize)}{refreshingFileTotal ? '...' : ''}</span>
                                <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.recursiveStats')}</span>
                            </div>
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">{t('propertiesDialog.confirm')}</button>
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
                            {t('propertiesDialog.blank.title')}
                        </h3>
                        <div className="space-y-3">
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">{t('propertiesDialog.location')}</span>
                                <span className="text-sm text-[#333333] truncate select-text">{currentPath}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">{t('propertiesDialog.blank.files')}</span>
                                <span className="text-sm text-[#333333]">{t('propertiesDialog.blank.countValue', { count: fileCount })}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">{t('propertiesDialog.blank.folders')}</span>
                                <span className="text-sm text-[#333333]">{t('propertiesDialog.blank.countValue', { count: folderCount })}</span>
                            </div>
                            <div className="flex items-center">
                                <span className="text-sm text-[#666666] w-28 flex-shrink-0">{t('propertiesDialog.blank.currentDirSize')}</span>
                                <span className="text-sm text-[#333333]">{formatBytesDisplay(size)}{refreshingFileTotal ? '...' : ''}</span>
                                <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.blank.onlyCurrent')}</span>
                            </div>
                            {hasSubDir && (
                                <>
                                    <div className="flex items-center">
                                        <span className="text-sm text-[#666666] w-28 flex-shrink-0">{t('propertiesDialog.blank.subdirSize')}</span>
                                        {isCalculatingSub ? (
                                            <span className="text-sm text-[#333333]">{t('propertiesDialog.calculating')}</span>
                                        ) : blankSubCalculated ? (
                                            <>
                                                <span className="text-sm text-[#333333]">{formatBytesDisplay(subSize)}</span>
                                                <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.recursiveStats')}</span>
                                            </>
                                        ) : (
                                            <button
                                                onClick={handleCalcBlankSub}
                                                className="text-sm text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer transition-colors"
                                                title={t('propertiesDialog.blank.subdirCountTitle', { count: blankFolderPaths.length })}
                                            >
                                                {t('propertiesDialog.blank.calcSubdirs', { count: blankFolderPaths.length })}
                                            </button>
                                        )}
                                    </div>
                                    <div className="flex items-center border-t border-[#e0e0e0] pt-2">
                                        <span className="text-sm text-[#666666] w-28 flex-shrink-0 font-medium">{t('propertiesDialog.multiple.total')}</span>
                                        <span className="text-sm font-medium text-[#333333]">
                                            {isCalculatingSub ? t('propertiesDialog.calculating') : formatSize(totalSize)}
                                        </span>
                                        <span className="text-xs text-[#888888] ml-2">{t('propertiesDialog.blank.currentPlusSubdirs')}</span>
                                    </div>
                                </>
                            )}
                            {!hasSubDir && (
                                <div className="flex items-center border-t border-[#e0e0e0] pt-2">
                                    <span className="text-sm text-[#666666] w-28 flex-shrink-0 font-medium">{t('propertiesDialog.multiple.total')}</span>
                                    <span className="text-sm font-medium text-[#333333]">{formatBytesDisplay(size)}{refreshingFileTotal ? '...' : ''}</span>
                                </div>
                            )}
                        </div>
                        <div className="flex gap-3 justify-end mt-5">
                            <button onClick={onClose} className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors">{t('propertiesDialog.confirm')}</button>
                        </div>
                    </div>
                </div>
            </DialogPortal>
        );
    }

    return null;
}

export default DialogProperties;
