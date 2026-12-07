// src/components/MiddlePanel/SoftwareManager/Window/PythonWindow.jsx
import { useState, useMemo, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../i18n';
import SourcePanelShell from '../common/SourcePanelShell';
import EmptyState from '../common/EmptyState';
import { useSourceScan } from '../common/useSourceScan';
import { PythonIcon, NoEngineIcon, SoftwarePanelIcon } from '../../../icons/System/software_scanner';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';

const pkgCache = new Map();

function PythonEnvCard({ root }) {
    const { t } = useTranslation();
    const [packages, setPackages] = useState(pkgCache.get(root.source_root) || []);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [keyword, setKeyword] = useState('');

    const info = root.info || {};

    const filteredPackages = useMemo(() => {
        const kw = keyword.trim().toLowerCase();
        if (!kw) return packages;
        return packages.filter(p => p.name.toLowerCase().includes(kw));
    }, [packages, keyword]);

    const fetchPackages = useCallback(async () => {
        if (packages.length > 0 || loading || error) return;
        if (pkgCache.has(root.source_root)) {
            setPackages(pkgCache.get(root.source_root));
            return;
        }

        setLoading(true);
        try {
            const res = await window.electronAPI.scannerGetEnvPackages({ 
                envPath: root.source_root, 
                type: 'python' 
            });
            if (res && res.success) {
                setPackages(res.packages || []);
                pkgCache.set(root.source_root, res.packages || []);
            } else {
                setError(res?.error || t('softwareCondaPython.fetchPackagesFailed'));
            }
        } catch (e) {
            setError(e.message || t('softwareCondaPython.fetchError'));
        } finally {
            setLoading(false);
        }
    }, [root.source_root, packages.length, loading, error]);

    useEffect(() => {
        fetchPackages();
    }, [fetchPackages]);

    const handleOpenFolder = useCallback((e) => {
        e.stopPropagation();
        const dir = root.source_root.substring(0, root.source_root.lastIndexOf('/'));
        window.dispatchEvent(
            new CustomEvent('bioslurm-open-new-filemanager', {
                detail: { cwd: dir },
            })
        );
    }, [root.source_root]);

    const renderBadge = () => {
        if (loading) return t('softwareCondaPython.loadingShort');
        if (error) return t('softwareCondaPython.fetchFailedShort');
        if (packages.length > 0) return t('softwareCondaPython.packageCount', { count: packages.length });
        return t('softwareCondaPython.notRead');
    };

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-white border border-[#e4e7ed] rounded-lg shadow-sm">
            <div className="flex-shrink-0 bg-[#f4f7fc] rounded-t-lg border-b border-[#d9e2ef] px-3 pt-2 pb-1.5">
                <div className="flex items-center gap-2">
                    <span className="flex-shrink-0 flex items-center justify-center"><SoftwarePanelIcon className="w-4 h-4" /></span>
                    <div className="flex-1 min-w-0 flex items-center gap-1.5 group">
                        <span className="text-xs font-semibold text-[#303133] font-mono truncate">{root.source_root}</span>
                        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-[#a8abb2] flex-shrink-0 cursor-pointer hover:text-[#4a90d9] transition-colors ml-1" fill="none" stroke="currentColor" strokeWidth="2" onClick={handleOpenFolder} title={t('softwareCondaPython.openFolderDir')}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                        </svg>
                    </div>
                    <span className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded-full ${error ? 'bg-[#fef0f0] text-[#f56c6c]' : 'bg-[#e4e7ed] text-[#606266]'}`}>
                        {renderBadge()}
                    </span>
                </div>

                <div className="mt-1 pl-7 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    <div className="flex items-center gap-1">
                        <span className="text-[#909399]">Python:</span>
                        <span className="text-[#303133] font-mono bg-white px-1 rounded border border-[#e4e7ed]">{info.python_version || t('softwareCondaPython.unknown')}</span>
                    </div>
                    <div className="flex items-center gap-1">
                        <span className="text-[#909399]">{t('softwareCondaPython.alias')}</span>
                        <span className="text-[#606266] font-mono">{info.env_name || t('softwareCondaPython.unknown')}</span>
                    </div>
                </div>

                <div className="mt-2 mb-1 relative max-w-[280px]">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#a8abb2]"><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
                    <input type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={t('softwareCondaPython.searchPackage')} className="w-full pl-7 pr-6 py-1 bg-white border border-[#d9e2ef] rounded text-[11px] focus:outline-none focus:border-[#409eff] transition-all" />
                    {keyword && <button onClick={() => setKeyword('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#c0c4cc]">✕</button>}
                </div>
            </div>

            <div className="flex-1 overflow-auto bg-white rounded-b-lg p-2">
                {loading ? (
                    <div className="text-[11px] text-[#909399] flex items-center gap-2 py-1 px-2">
                        <svg className="animate-spin h-3 w-3 text-[#4a90d9]" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        {t('softwareCondaPython.readingPackages')}
                    </div>
                ) : error ? (
                    <div className="text-[11px] text-red-500 py-1 px-2">{error}</div>
                ) : filteredPackages.length === 0 ? (
                    <div className="text-[11px] text-[#909399] py-1 px-2">{keyword ? t('softwareCondaPython.noMatchPackage') : t('softwareCondaPython.noExtraPackages')}</div>
                ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-4 gap-y-0">
                        {filteredPackages.map((pkg, i) => (
                            <div key={i} className="flex items-center justify-between border-b border-[#f0f0f0] py-1 px-1.5 hover:bg-[#f7fbff] rounded text-[11px] gap-2" title={`${pkg.name} ${pkg.version}`}>
                                <div className="flex-1 min-w-0 flex items-center gap-1.5">
                                    <span className="font-medium text-[#333] truncate" title={pkg.name}>{pkg.name}</span>
                                    <span className="font-mono text-[#909399] text-[10px] truncate flex-shrink-0">{pkg.version}</span>
                                </div>
                                <span className="text-[10px] text-[#b0b0b0] truncate max-w-[80px] flex-shrink-0 text-right">{pkg.channel || 'pypi'}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

function PythonWindow({ active = true, ...props }) {
    const { t } = useTranslation();
    const { data, pathConfig, refresh, addPath, removePath } = useSourceScan('python', { active });
    const [selectedRootId, setSelectedRootId] = useState(null);

    const disabledPaths = useServerUserSoftwareStore((s) => s.disabledPaths?.python || []);
    const setPathEnabled = useServerUserSoftwareStore((s) => s.setPathEnabled);
    const showAllPaths = useServerUserSoftwareStore((s) => s.showAllPaths);
    const showOnlyDefaults = useServerUserSoftwareStore((s) => s.showOnlyDefaults);

    const roots = useMemo(() => {
        const list = [];
        for (const it of data.items) {
            if (it.item_type === 'root') {
                const alias = it.info?.env_name || ''; 
                if (disabledPaths.includes(alias) || disabledPaths.includes(it.source_root)) {
                    continue;
                }
                list.push(it);
            }
        }
        return list;
    }, [data.items, disabledPaths]);

    useEffect(() => {
        if (roots.length > 0 && !selectedRootId) {
            setSelectedRootId(roots[0].id);
        }
    }, [roots, selectedRootId]);

    const currentRoot = roots.find(r => r.id === selectedRootId) || roots[0];

    // 🔥 核心修复：点击标签直接切换选中项，不搞启用/禁用状态
    const handleSelectPath = useCallback((pathStr) => {
        const target = roots.find(r => 
            r.info?.env_name === pathStr || 
            r.source_root === pathStr
        );
        
        if (target) {
            setSelectedRootId(target.id);
            // 同时保证这条路径是显示的（以防之前被隐藏）
            showAllPaths('python');
            setPathEnabled('python', pathStr, true);
        } else if (roots.length === 1) {
            // module load python 这类引擎标签解析后只剩一个实际解释器
            setSelectedRootId(roots[0].id);
            showAllPaths('python');
        }
    }, [roots, showAllPaths, setPathEnabled]);

    const dropdownColumns = [
        { key: 'source_root', label: t('softwareCondaPython.interpreterPath'), flex: 1, render: (it) => <span className="font-mono truncate">{it.source_root}</span> },
        { key: 'python_version', label: t('softwareCondaPython.python'), width: '60px', render: (it) => it.info?.python_version || t('softwareCondaPython.unknown') },
        { key: 'env_name', label: t('softwareCondaPython.alias'), width: '60px', render: (it) => it.info?.env_name || t('softwareCondaPython.unknown') },
    ];

    const renderContent = () => {
        if (data.loading && !data.scanned) return <EmptyState icon="⏳" title={t('softwareCondaPython.scanning')} loading />;
        if (!data.available) return <EmptyState icon={<NoEngineIcon className="w-10 h-10" />} title={t('softwareCondaPython.noEngine')} desc={t('softwareCondaPython.noEnginePythonDesc')} />;
        
        if (roots.length === 0) {
            return (
                <EmptyState 
                    icon="🚫" 
                    title={t('softwareCondaPython.allPathsHidden')} 
                    desc={t('softwareCondaPython.allPathsHiddenDesc')} 
                />
            );
        }

        return (
            <div className="absolute inset-0 flex flex-col overflow-hidden p-2 bg-[#fafafa]" onDoubleClick={(e) => e.stopPropagation()}>
                {currentRoot && <PythonEnvCard root={currentRoot} />}
            </div>
        );
    };

    const dropdownRootItems = roots;

    return (
        <SourcePanelShell
            title={t('softwareCondaPython.pythonTitle')}
            icon={<PythonIcon className="w-4 h-4" />}
            data={data}
            pathConfig={pathConfig}
            onRefresh={refresh}
            onAddPath={addPath}
            onRemovePath={removePath}
            onClose={props.onClose}
            onMinimize={props.onMinimize}
            onWindowDragStart={props.onWindowDragStart}
            onWindowDoubleClick={props.onWindowDoubleClick}
            onWindowMaximize={props.onWindowMaximize}
            disabledPaths={disabledPaths}
            onTogglePath={handleSelectPath}
            onShowAllPaths={() => showAllPaths('python')}
            onShowOnlyDefaults={() => showOnlyDefaults('python', pathConfig.defaults)}
            dropdownItems={dropdownRootItems}
            dropdownColumns={dropdownColumns}
            onDropdownItemClick={(item) => setSelectedRootId(item.id)}
            activeItem={currentRoot} // 🔥 把当前选中的传过去，用于顶部高亮
        >
            {renderContent()}
        </SourcePanelShell>
    );
}

export default PythonWindow;