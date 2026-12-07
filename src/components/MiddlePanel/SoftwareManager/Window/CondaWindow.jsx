// src/components/MiddlePanel/SoftwareManager/Window/CondaWindow.jsx
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import SourcePanelShell from '../common/SourcePanelShell';
import EmptyState from '../common/EmptyState';
import { useSourceScan } from '../common/useSourceScan';
import { CondaIcon, NoEngineIcon, SoftwarePanelIcon, PackageIcon, CrownIcon } from '../../../icons/System/software_scanner';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';

const pkgCache = new Map();

function isRootDisabled(rootPath, disabledPaths, homeDir) {
    if (!disabledPaths || disabledPaths.length === 0) return false;
    if (disabledPaths.includes(rootPath)) return true;
    if (homeDir && rootPath.startsWith(homeDir)) {
        const rel = '~' + rootPath.slice(homeDir.length);
        if (disabledPaths.includes(rel)) return true;
    }
    return false;
}

// ============================================================
// 子环境行
// ============================================================
function EnvRow({ env }) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [packages, setPackages] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const rowRef = useRef(null);

    const handleCopy = useCallback((e) => {
        e.stopPropagation(); 
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(env.prefix_cmd).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
        });
    }, [env.prefix_cmd]);

    const handleOpenFolder = useCallback((e) => {
        e.stopPropagation(); 
        window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', { detail: { cwd: env.env_path } }));
    }, [env.env_path]);

    const handleToggleExpand = useCallback(async (e) => {
        if (e) e.stopPropagation();
        const nextExpanded = !expanded;
        setExpanded(nextExpanded);

        if (!nextExpanded) {
            requestAnimationFrame(() => { if (rowRef.current) rowRef.current.scrollIntoView({ block: 'nearest' }); });
        }

        if (nextExpanded && packages.length === 0 && !loading && !error) {
            if (pkgCache.has(env.env_path)) { setPackages(pkgCache.get(env.env_path)); return; }
            setLoading(true); setError('');
            try {
                const res = await window.electronAPI.scannerGetEnvPackages({ envPath: env.env_path, type: 'conda' });
                if (res && res.success) {
                    setPackages(res.packages || []); pkgCache.set(env.env_path, res.packages || []);
                } else { setError(res?.error || t('softwareCondaPython.fetchPackagesFailed')); }
            } catch (err) { setError(err.message || t('softwareCondaPython.fetchError')); } finally { setLoading(false); }
        }
    }, [expanded, packages.length, loading, error, env.env_path]);

    return (
        <div ref={rowRef} className="flex flex-col border-b border-[#f0f0f0]">
            <div 
                className="grid grid-cols-[20px_140px_1fr_120px] items-center gap-1.5 px-3 py-1 bg-white hover:bg-[#f7fbff] transition-colors group cursor-pointer"
                onClick={handleToggleExpand}
            >
                <div className="flex justify-center text-[10px] text-[#909399]">
                    <svg viewBox="0 0 16 16" className={`w-3 h-3 ${expanded ? 'rotate-90' : ''}`} fill="currentColor">
                        <path d="M6 4l4 4-4 4V4z" />
                    </svg>
                </div>
                <div className="flex items-center gap-1.5 min-w-0">
                    {env.is_base ? <span className="flex-shrink-0 flex items-center justify-center" title={t('softwareCondaPython.baseEnv')}><CrownIcon className="w-3.5 h-3.5" /></span> : <span className="flex-shrink-0 flex items-center justify-center" title={t('softwareCondaPython.childEnv')}><PackageIcon className="w-3.5 h-3.5" /></span>}
                    <span className={`text-xs truncate font-medium ${env.is_base ? 'text-[#e6a23c]' : 'text-[#333333]'}`} title={env.name}>
                        {env.name}
                    </span>
                    {env.is_base && <span className="flex-shrink-0 text-[9px] px-1 py-[1px] rounded bg-[#fdf6ec] text-[#e6a23c] border border-[#faecd8]">base</span>}
                </div>
                <div className="flex items-center gap-1.5 min-w-0">
                    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-[#a8abb2] flex-shrink-0 cursor-pointer hover:text-[#4a90d9] transition-colors" fill="none" stroke="currentColor" strokeWidth="2" onClick={handleOpenFolder} title={t('softwareCondaPython.openInFM', { path: env.env_path })}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                    </svg>
                    <span className="text-[11px] font-mono text-[#606266] truncate select-none">{env.env_path}</span>
                </div>
                <div className="flex items-center justify-end gap-1 pr-1">
                    <button onClick={handleCopy} className={`text-[11px] px-1.5 py-0.5 rounded transition-all duration-200 flex items-center gap-1 ${copied ? 'bg-[#f0f9eb] text-[#67c23a] border border-[#e1f3d8]' : 'text-[#4a90d9] hover:bg-[#ecf5ff]'}`} title={env.prefix_cmd}>
                        {copied ? t('softwareCondaPython.copied') : t('softwareCondaPython.copyActivate')}
                    </button>
                </div>
            </div>

            {expanded && (
                <div className="bg-[#fafafa] px-4 py-2 border-t border-[#f0f0f0]">
                    {loading ? (
                        <div className="text-[11px] text-[#909399] flex items-center gap-2 py-1">
                            <svg className="animate-spin h-3 w-3 text-[#4a90d9]" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                            {t('softwareCondaPython.readingPackages')}
                        </div>
                    ) : error ? (
                        <div className="text-[11px] text-red-500 py-1">{error}</div>
                    ) : packages.length === 0 ? (
                        <div className="text-[11px] text-[#909399] py-1">{t('softwareCondaPython.noExtraPackages')}</div>
                    ) : (
                        <div className="bg-white border border-[#e4e7ed] rounded">
                            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-4 gap-y-0 p-2">
                                {packages.map((pkg, i) => (
                                    <div key={i} className="flex items-center justify-between border-b border-[#f0f0f0] py-1 px-1.5 hover:bg-[#f7fbff] rounded text-[11px] gap-2" title={`${pkg.name} ${pkg.version} (${pkg.channel})`}>
                                        <div className="flex-1 min-w-0 flex items-center gap-1.5">
                                            <span className="font-medium text-[#333] truncate" title={pkg.name}>{pkg.name}</span>
                                            <span className="font-mono text-[#909399] text-[10px] truncate flex-shrink-0">{pkg.version}</span>
                                        </div>
                                        <span className="text-[10px] text-[#b0b0b0] truncate max-w-[80px] flex-shrink-0 text-right">{pkg.channel}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    <div className="mt-2 flex justify-center pb-1">
                        <button onClick={(e) => { e.stopPropagation(); handleToggleExpand(e); }} className="flex items-center gap-1 text-[11px] text-[#909399] hover:text-[#4a90d9] transition-colors px-4 py-1 rounded hover:bg-[#ecf5ff]">
                            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" /></svg>
                            {t('softwareCondaPython.collapseUp')}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

// ============================================================
// Conda 主窗口
// ============================================================
function CondaWindow({ active = true, ...props }) {
    const { t } = useTranslation();
    const { data, pathConfig, refresh, addPath, removePath } = useSourceScan('conda', { active });
    const [homeDir, setHomeDir] = useState('');
    const [selectedRootId, setSelectedRootId] = useState(null);
    const [keyword, setKeyword] = useState('');

    const disabledPaths = useServerUserSoftwareStore((s) => s.disabledPaths?.conda || []);
    const setPathEnabled = useServerUserSoftwareStore((s) => s.setPathEnabled);
    const showAllPaths = useServerUserSoftwareStore((s) => s.showAllPaths);
    const showOnlyDefaults = useServerUserSoftwareStore((s) => s.showOnlyDefaults);

    useEffect(() => {
        window.electronAPI.sshExec('echo $HOME').then(res => {
            if (res.success && res.stdout) setHomeDir(res.stdout.trim());
        }).catch(() => {});
    }, []);

    const roots = useMemo(() => {
        const rootMap = new Map();
        const envsByRoot = new Map();
        for (const it of data.items) {
            if (it.item_type === 'root') {
                if (isRootDisabled(it.source_root, disabledPaths, homeDir)) continue;
                if (it.exists === false) continue; 
                rootMap.set(it.id, it);
            } else if (it.item_type === 'env') {
                if (isRootDisabled(it.source_root, disabledPaths, homeDir)) continue;
                if (!envsByRoot.has(it.parent_id)) envsByRoot.set(it.parent_id, []);
                envsByRoot.get(it.parent_id).push(it);
            }
        }
        const list = [];
        for (const [rootId, root] of rootMap.entries()) {
            list.push({ root, envs: envsByRoot.get(rootId) || [] });
        }
        return list;
    }, [data.items, disabledPaths, homeDir]);

    useEffect(() => {
        if (roots.length > 0 && !selectedRootId) {
            setSelectedRootId(roots[0].root.id);
        }
    }, [roots, selectedRootId]);

    const currentRootData = roots.find(r => r.root.id === selectedRootId) || roots[0];

    const filteredEnvs = useMemo(() => {
        if (!currentRootData) return [];
        const kw = keyword.trim().toLowerCase();
        if (!kw) return currentRootData.envs;
        return currentRootData.envs.filter((e) => e.name.toLowerCase().includes(kw));
    }, [currentRootData, keyword]);

    const handleSelectPath = useCallback((pathStr) => {
        const target = roots.find(r => r.root.source_root === pathStr || (homeDir && pathStr.startsWith('~') && r.root.source_root === homeDir + pathStr.slice(1)));
        if (target) {
            setSelectedRootId(target.root.id);
            showAllPaths('conda');
            if (pathStr.startsWith('~') && homeDir) {
                setPathEnabled('conda', homeDir + pathStr.slice(1), true);
            } else {
                setPathEnabled('conda', pathStr, true);
            }
        } else if (roots.length === 1) {
            setSelectedRootId(roots[0].root.id);
            showAllPaths('conda');
        }
    }, [roots, homeDir, showAllPaths, setPathEnabled]);

    const dropdownColumns = [
        { key: 'source_root', label: t('softwareCondaPython.path'), flex: 1, render: (it) => <span className="font-mono truncate">{it.source_root}</span> },
        { key: 'conda_version', label: t('softwareCondaPython.conda'), width: '60px', render: (it) => it.info?.conda_version || t('softwareCondaPython.unknown') },
        { key: 'python_version', label: t('softwareCondaPython.python'), width: '60px', render: (it) => it.info?.python_version || t('softwareCondaPython.unknown') },
        { key: 'env_count', label: t('softwareCondaPython.envCount'), width: '50px', render: (it) => it.env_count },
    ];

    const renderContent = () => {
        if (data.loading && !data.scanned) return <EmptyState icon="⏳" title={t('softwareCondaPython.scanning')} loading />;
        if (!data.available) return <EmptyState icon={<NoEngineIcon className="w-10 h-10" />} title={t('softwareCondaPython.noEngine')} desc={t('softwareCondaPython.noEngineCondaDesc')} />;
        if (roots.length === 0) return <EmptyState icon="🚫" title={t('softwareCondaPython.noEnv')} desc={t('softwareCondaPython.noEnvDesc')} />;

        if (!currentRootData) return null;
        const info = currentRootData.root.info || {};

        return (
            <div className="absolute inset-0 flex flex-col overflow-hidden p-2 bg-[#fafafa]" onDoubleClick={(e) => e.stopPropagation()}>
                <div className="flex-1 flex flex-col min-h-0 bg-white border border-[#e4e7ed] rounded-lg shadow-sm">
                    
                    <div className="flex-shrink-0 bg-[#f4f7fc] rounded-t-lg border-b border-[#d9e2ef] px-3 pt-2 pb-1.5">
                        <div className="flex items-center gap-2">
                            <span className="flex-shrink-0 flex items-center justify-center"><SoftwarePanelIcon className="w-4 h-4" /></span>
                            <div className="flex-1 min-w-0 flex items-center gap-1.5 group">
                                <span className="text-xs font-semibold text-[#303133] font-mono truncate">{currentRootData.root.source_root}</span>
                                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-[#a8abb2] flex-shrink-0 cursor-pointer hover:text-[#4a90d9] transition-colors ml-1" fill="none" stroke="currentColor" strokeWidth="2" onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', { detail: { cwd: currentRootData.root.source_root } })); }} title={t('softwareCondaPython.openInFM', { path: currentRootData.root.source_root })}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                                </svg>
                            </div>
                            <span className="flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-[#e4e7ed] text-[#606266]">{t('softwareCondaPython.envCountBadge', { count: info.env_count ?? currentRootData.envs.length })}</span>
                        </div>
                        <div className="mt-1 pl-7 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                            <div className="flex items-center gap-1"><span className="text-[#909399]">Conda:</span><span className="text-[#303133] font-mono bg-white px-1 rounded border border-[#e4e7ed]">{info.conda_version || t('softwareCondaPython.unknown')}</span></div>
                            <div className="flex items-center gap-1"><span className="text-[#909399]">Python:</span><span className="text-[#303133] font-mono bg-white px-1 rounded border border-[#e4e7ed]">{info.python_version || t('softwareCondaPython.unknown')}</span></div>
                            <div className="flex items-center gap-1 min-w-0"><span className="text-[#909399] flex-shrink-0">Bin:</span><span className="text-[#606266] font-mono truncate" title={info.conda_bin}>{info.conda_bin || t('softwareCondaPython.unknown')}</span></div>
                        </div>
                        <div className="mt-2 mb-1 relative max-w-[280px]">
                            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#a8abb2]"><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
                            <input type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={t('softwareCondaPython.searchEnv')} className="w-full pl-7 pr-6 py-1 bg-white border border-[#d9e2ef] rounded text-[11px] focus:outline-none focus:border-[#409eff] transition-all" />
                            {keyword && <button onClick={() => setKeyword('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#c0c4cc]">✕</button>}
                        </div>
                    </div>

                    <div className="flex-1 overflow-auto bg-white rounded-b-lg">
                        <div className="grid grid-cols-[20px_140px_1fr_120px] items-center gap-1.5 px-3 py-1 bg-[#fafafa] border-b border-[#ebeef5] text-[10px] text-[#909399] font-medium">
                            <div></div><div>{t('softwareCondaPython.envName')}</div><div>{t('softwareCondaPython.storagePath')}</div><div className="text-right pr-1">{t('softwareCondaPython.actions')}</div>
                        </div>
                        {filteredEnvs.length === 0 ? (
                            <div className="px-3 py-4 text-center text-[11px] text-[#909399]">{keyword ? t('softwareCondaPython.noMatchEnv') : t('softwareCondaPython.noSubEnv')}</div>
                        ) : (
                            <div>{filteredEnvs.map((env) => <EnvRow key={env.id || env.env_path} env={env} />)}</div>
                        )}
                    </div>
                </div>
            </div>
        );
    };

    const dropdownRootItems = roots.map(r => r.root);

    return (
        <SourcePanelShell
            title={t('softwareCondaPython.condaTitle')}
            icon={<CondaIcon className="w-4 h-4" />}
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
            onShowAllPaths={() => showAllPaths('conda')}
            onShowOnlyDefaults={() => showOnlyDefaults('conda', pathConfig.defaults)}
            dropdownItems={dropdownRootItems}
            dropdownColumns={dropdownColumns}
            onDropdownItemClick={(item) => setSelectedRootId(item.id)}
            activeItem={currentRootData?.root} // 🔥 把当前选中的传给 PathManagerBar 用于高亮
        >
            {renderContent()}
        </SourcePanelShell>
    );
}

export default CondaWindow;