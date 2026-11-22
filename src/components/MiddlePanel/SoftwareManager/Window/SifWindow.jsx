// src/components/MiddlePanel/SoftwareManager/Window/SifWindow.jsx
import { useState, useMemo, useCallback, useEffect } from 'react';
import SourcePanelShell from '../common/SourcePanelShell';
import EmptyState from '../common/EmptyState';
import { useSourceScan } from '../common/useSourceScan';
import { SifIcon, NoEngineIcon, SoftwarePanelIcon, PackageIcon } from '../../../icons/System/software_scanner';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';
import PathManagerBar from '../common/PathManagerBar';

// 自制提示框
function Tooltip({ children, content }) {
    const [show, setShow] = useState(false);
    return (
        <div className="relative inline-block" onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
            {children}
            {show && (
                <div className="absolute top-full right-0 mt-1.5 px-3 py-1.5 bg-white border border-[#e4e7ed] rounded shadow-lg text-[#606266] text-[11px] whitespace-nowrap z-[9999] pointer-events-none">
                    {content}
                </div>
            )}
        </div>
    );
}

function SifDetail({ sif, engine = 'apptainer' }) {
    const [copiedText, setCopiedText] = useState(null);

    const shellCmd = `${engine} shell ${sif.source_root}`;
    const execCmd = `${engine} exec ${sif.source_root} <command>`;

    const copyCmd = (text) => {
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(text).then(() => {
            setCopiedText(text);
            setTimeout(() => setCopiedText(null), 1500);
        });
    };

    return (
        <div className="bg-[#fcfdfe] border border-[#e4e7ed] rounded m-1 p-2 text-[11px] text-[#606266]">
            <div className="mb-2">
                <div className="text-[#909399] mb-1">常用运行命令：</div>
                <div className="font-mono text-[10px] text-[#555] bg-white p-1.5 rounded border border-[#f0f0f0] flex flex-col gap-1.5">
                    <div className="leading-relaxed break-all">
                        <span className="mr-1">• 进入容器：{shellCmd}</span>
                        <button 
                            onClick={() => copyCmd(shellCmd)}
                            className={`inline-flex align-middle ml-1 px-1.5 py-0.5 rounded text-[9px] transition-colors ${
                                copiedText === shellCmd ? 'bg-[#f0f9eb] text-[#67c23a] border border-[#e1f3d8]' : 'bg-[#f5f7fa] text-[#4a90d9] hover:bg-[#ecf5ff] border border-transparent'
                            }`}
                        >
                            {copiedText === shellCmd ? '已复制' : '复制'}
                        </button>
                    </div>
                    <div className="leading-relaxed break-all">
                        <span className="mr-1">• 执行命令：{execCmd}</span>
                        <button 
                            onClick={() => copyCmd(execCmd)}
                            className={`inline-flex align-middle ml-1 px-1.5 py-0.5 rounded text-[9px] transition-colors ${
                                copiedText === execCmd ? 'bg-[#f0f9eb] text-[#67c23a] border border-[#e1f3d8]' : 'bg-[#f5f7fa] text-[#4a90d9] hover:bg-[#ecf5ff] border border-transparent'
                            }`}
                        >
                            {copiedText === execCmd ? '已复制' : '复制'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default function SifWindow({ active = true, ...props }) {
    const { data, pathConfig, refresh, addPath, removePath } = useSourceScan('sif', { active });
    const [selectedRootId, setSelectedRootId] = useState(null);
    const [expandedId, setExpandedId] = useState(null);
    const [copiedId, setCopiedId] = useState(null);
    const [keyword, setKeyword] = useState('');
    const [engine, setEngine] = useState('apptainer');
    const [engineAvailable, setEngineAvailable] = useState(false);
    const [engineChecking, setEngineChecking] = useState(true);
    const [enginePathStatus, setEnginePathStatus] = useState({});
    const [engineRefreshKey, setEngineRefreshKey] = useState(0);

    const disabledPaths = useServerUserSoftwareStore((s) => s.disabledPaths?.sif || []);
    const apptainerConfig = useServerUserSoftwareStore((s) => s.pathConfig?.apptainer);
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const addEnginePath = useServerUserSoftwareStore((s) => s.addPath);
    const removeEnginePath = useServerUserSoftwareStore((s) => s.removePath);
    const setPathEnabled = useServerUserSoftwareStore((s) => s.setPathEnabled);
    const showAllPaths = useServerUserSoftwareStore((s) => s.showAllPaths);
    const showOnlyDefaults = useServerUserSoftwareStore((s) => s.showOnlyDefaults);

    useEffect(() => {
        if (active) loadPathConfig('apptainer');
    }, [active, loadPathConfig]);

    const engineCandidates = useMemo(() => Array.from(new Set([
        ...(apptainerConfig?.extra || []),
        ...(apptainerConfig?.defaults || []),
        'apptainer',
        'singularity',
    ].filter(Boolean))), [apptainerConfig]);
    const engineKey = engineCandidates.join('|');

    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;
        (async () => {
            let foundBin = '';
            for (const path of engineCandidates) {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                if (cancelled) return;
                const found = !!res?.found;
                setEnginePathStatus((prev) => ({
                    ...prev,
                    [path]: { checking: false, found, message: res?.message || '', target: res?.target || '' },
                }));
                if (found && !foundBin) foundBin = res.target || path;
            }
            if (cancelled) return;
            setEngine(foundBin || 'apptainer');
            setEngineAvailable(!!foundBin);
            setEngineChecking(false);
        })();
        return () => { cancelled = true; };
    }, [active, engineKey, engineRefreshKey]);

    const refreshEngines = () => {
        setEngineChecking(true);
        setEnginePathStatus({});
        setEngineRefreshKey((value) => value + 1);
    };

    const engineDefaults = (apptainerConfig?.defaults?.length ? apptainerConfig.defaults : ['apptainer', 'singularity']);
    const engineExtra = (apptainerConfig?.extra || []);
    const visibleEngineDefaults = [];
    const seenEngineTargets = new Set();
    for (const path of engineDefaults) {
        if (engineExtra.includes(path)) continue;
        const st = enginePathStatus[path];
        if (st && !st.checking && !st.found) continue;
        // 默认引擎按显示名去重，避免 apptainer 与 /usr/local/bin/apptainer 重复
        const label = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || path;
        const key = label;
        if (seenEngineTargets.has(key)) continue;
        seenEngineTargets.add(key);
        visibleEngineDefaults.push(path);
    }
    const defaultEngineLabels = new Set(visibleEngineDefaults.map((path) => (
        path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || path
    )));
    const visibleEngineExtra = engineExtra.filter((path) => {
        const label = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || path;
        return !defaultEngineLabels.has(label);
    });

    const roots = useMemo(() => {
        const list = [];
        for (const it of data.items) {
            if (it.item_type === 'root') {
                if (disabledPaths.includes(it.source_root)) continue;
                list.push(it);
            }
        }
        return list;
    }, [data.items, disabledPaths]);

    const currentRoot = roots.find(r => r.id === selectedRootId) || roots[0];

    const filteredRoots = useMemo(() => {
        const kw = keyword.trim().toLowerCase();
        if (!kw) return roots;
        return roots.filter(r => r.name.toLowerCase().includes(kw));
    }, [roots, keyword]);

    const handleSelectPath = useCallback((pathStr) => {
        const target = roots.find(r => r.source_root === pathStr);
        if (target) {
            setSelectedRootId(target.id);
            showAllPaths('sif');
            setPathEnabled('sif', pathStr, true);
        }
    }, [roots, showAllPaths, setPathEnabled]);

    const handleCopy = useCallback((e, sif) => {
        e.stopPropagation(); 
        const cmd = `${engine} shell ${sif.source_root}`;
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(cmd).then(() => {
            setCopiedId(sif.source_root);
            setTimeout(() => setCopiedId(null), 1200);
        });
    }, [engine]);

    const renderContent = () => {
        if (data.loading && !data.scanned) return <EmptyState icon="⏳" title="扫描中..." />;
        if (engineChecking) return <EmptyState icon="⏳" title="正在检测启动引擎..." loading />;
        if (!engineAvailable) return <EmptyState icon={<NoEngineIcon className="w-10 h-10" />} title="暂无引擎" desc="请安装 Apptainer / Singularity，或在「引擎」行添加可执行文件路径。" />;
        if (roots.length === 0) return <EmptyState icon={<PackageIcon className="w-10 h-10" />} title="没有可用的 SIF 文件" desc={`引擎 ${engine.split('/').pop()} 已就绪，请在「SIF 镜像路径」行添加镜像目录。`} />;

        return (
            <div className="absolute inset-0 flex flex-col overflow-hidden p-2 bg-[#fafafa]" onDoubleClick={(e) => e.stopPropagation()}>
                <div className="flex-1 flex flex-col min-h-0 bg-white border border-[#e4e7ed] rounded-lg shadow-sm">
                    <div className="flex-shrink-0 bg-[#f4f7fc] rounded-t-lg border-b border-[#d9e2ef] px-3 pt-2 pb-1.5">
                        <div className="flex items-center gap-2">
                            <span className="flex-shrink-0 flex items-center justify-center"><SoftwarePanelIcon className="w-4 h-4" /></span>
                            <div className="flex-1 min-w-0">
                                <span className="text-xs font-semibold text-[#303133] font-mono truncate">Apptainer SIF 镜像</span>
                            </div>
                            <span className="flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-[#e4e7ed] text-[#606266]">
                                {filteredRoots.length} 个文件
                            </span>
                        </div>
                        <div className="mt-2 mb-1 relative max-w-[280px]">
                            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#a8abb2]"><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
                            <input type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索文件名..." className="w-full pl-7 pr-6 py-1 bg-white border border-[#d9e2ef] rounded text-[11px] focus:outline-none focus:border-[#409eff] transition-all" />
                            {keyword && <button onClick={() => setKeyword('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#c0c4cc]">✕</button>}
                        </div>
                    </div>
                    
                    <div className="flex-1 overflow-auto bg-white rounded-b-lg">
                        <div className="grid grid-cols-[20px_180px_1fr_80px_80px_130px] items-center gap-1.5 px-3 py-1 bg-[#fafafa] border-b border-[#ebeef5] text-[10px] text-[#909399] font-medium sticky top-0 z-10">
                            <div></div>
                            <div>文件名</div>
                            <div>绝对路径</div>
                            <div className="text-right pr-1">大小</div>
                            <div className="text-right pr-1">修改时间</div>
                            <div className="text-right pr-1">操作</div>
                        </div>

                        {filteredRoots.length === 0 ? (
                            <div className="text-[11px] text-[#909399] p-3">{keyword ? '没有匹配的文件' : '没有找到本地镜像'}</div>
                        ) : (
                            <div className="flex flex-col">
                                {filteredRoots.map((sif, i) => {
                                    const isExpanded = expandedId === sif.id;
                                    const isCopied = copiedId === sif.source_root;
                                    const defaultCmd = `${engine} shell ${sif.source_root}`;
                                    const info = sif.info || {};

                                    return (
                                        <div key={i} className="flex flex-col border-b border-[#f0f0f0]">
                                            <div 
                                                className={`grid grid-cols-[20px_180px_1fr_80px_80px_130px] items-center gap-1.5 px-3 py-1 hover:bg-[#f7fbff] transition-colors group cursor-pointer`}
                                                onClick={() => setExpandedId(prev => prev === sif.id ? null : sif.id)}
                                            >
                                                <div className="flex justify-center text-[10px] text-[#909399]">
                                                    <svg viewBox="0 0 16 16" className={`w-3 h-3 ${isExpanded ? 'rotate-90' : ''}`} fill="currentColor">
                                                        <path d="M6 4l4 4-4 4V4z" />
                                                    </svg>
                                                </div>
                                                
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="flex-shrink-0 flex items-center justify-center"><PackageIcon className="w-3.5 h-3.5" /></span>
                                                    <span className="text-xs truncate font-medium text-[#333333]" title={sif.name}>
                                                        {sif.name}
                                                    </span>
                                                </div>
                                                
                                                <div className="flex items-center min-w-0">
                                                    <span className="text-[11px] font-mono text-[#606266] select-none truncate" title={sif.source_root}>
                                                        {sif.source_root}
                                                    </span>
                                                </div>
                                                
                                                <div className="flex items-center justify-end pr-1">
                                                    <span className="text-[10px] text-[#909399]">{info.size || '未知'}</span>
                                                </div>

                                                <div className="flex items-center justify-end pr-1">
                                                    <span className="text-[10px] text-[#909399]">{info.time || '未知'}</span>
                                                </div>

                                                <div className="flex items-center justify-end pr-1">
                                                    <Tooltip content={defaultCmd}>
                                                        <button 
                                                            onClick={(e) => handleCopy(e, sif)}
                                                            className={`text-[10px] px-2 py-0.5 rounded border transition-colors whitespace-nowrap ${
                                                                isCopied 
                                                                    ? 'bg-[#f0f9eb] text-[#67c23a] border-[#e1f3d8]' 
                                                                    : 'bg-white border-[#d9e2ef] text-[#4a90d9] hover:bg-[#ecf5ff] hover:border-[#a0cfff]'
                                                            }`}
                                                        >
                                                            {isCopied ? '已复制' : '复制常用命令'}
                                                        </button>
                                                    </Tooltip>
                                                </div>
                                            </div>

                                            {isExpanded && (
                                                <SifDetail sif={sif} engine={engine} />
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        );
    };

    return (
        <SourcePanelShell
            title="Apptainer/Singularity (.sif)"
            headerContent={(
                <PathManagerBar
                    title="引擎"
                    addLabel="添加引擎"
                    placeholder="引擎名、路径或 module load 命令"
                    statusMap={enginePathStatus}
                    showValidStatus={true}
                    selectable={false}
                    onRefresh={refreshEngines}
                    defaults={visibleEngineDefaults}
                    extra={visibleEngineExtra}
                    onAdd={async (p) => {
                        await addEnginePath('apptainer', p);
                        await loadPathConfig('apptainer');
                    }}
                    onRemove={async (p) => {
                        await removeEnginePath('apptainer', p);
                        await loadPathConfig('apptainer');
                    }}
                />
            )}
            pathTitle="SIF 镜像路径"
            pathAddLabel="添加路径"
            pathPlaceholder="SIF 镜像目录路径"
            icon={<SifIcon className="w-4 h-4" />}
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
            onShowAllPaths={() => showAllPaths('sif')}
            onShowOnlyDefaults={() => showOnlyDefaults('sif', pathConfig.defaults)}
            activeItem={currentRoot}
        >
            {renderContent()}
        </SourcePanelShell>
    );
}