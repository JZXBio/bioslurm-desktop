// src/components/MiddlePanel/SoftwareManager/Window/ModuleWindow.jsx
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import SourcePanelShell from '../common/SourcePanelShell';
import EmptyState from '../common/EmptyState';
import { ModuleIcon, NoEngineIcon, SoftwarePanelIcon } from '../../../icons/System/software_scanner';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';

const pkgCache = new Map();

export function ModuleContent({ active = true, engineAvailable = true, engineChecking = false, modulePaths = [], selectedPath = 'module', pathError = '' }) {
    const [packages, setPackages] = useState(pkgCache.get('module_all') || []);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [meta, setMeta] = useState({ version: '', home: '', modulePath: '' });
    const [keyword, setKeyword] = useState('');
    const [copiedId, setCopiedId] = useState(null);
    const requestRef = useRef(0);

    const filteredPackages = useMemo(() => {
        const kw = keyword.trim().toLowerCase();
        if (!kw) return packages;
        return packages.filter(p => p.name.toLowerCase().includes(kw) || (p.version && p.version.toLowerCase().includes(kw)));
    }, [packages, keyword]);

    const modulePathsKey = (modulePaths || []).join('|');

    const fetchPackages = useCallback(async (force = false) => {
        if (!engineAvailable) return;
        if (!force && (packages.length > 0 || loading || error)) return;
        const requestId = requestRef.current + 1;
        requestRef.current = requestId;
        if (force) pkgCache.delete('module_all');
        setLoading(true);
        setError('');
        try {
            const res = await window.electronAPI.scannerGetEnvPackages({
                envPath: 'module',
                type: 'module',
                modulePaths,
                ...(selectedPath && selectedPath !== 'module' ? { moduleFilterPath: selectedPath } : {}),
            });
            // 路径切换很快时，旧请求可能后返回，必须丢弃
            if (requestId !== requestRef.current) return;
            if (res && res.success) {
                // 过滤掉可能出现的 shell 报错拦截
                const invalidNames = ['command', 'not', 'found', 'bash:', 'zsh:', 'sh:', 'fish:'];
                const filtered = (res.packages || []).filter(p => !invalidNames.includes(p.name.toLowerCase()));

                setPackages(filtered);
                setMeta(res.meta || { version: '', home: '', modulePath: '' });
                pkgCache.set('module_all', filtered);
            } else setError(res?.error || '获取失败');
        } catch (e) {
            if (requestId !== requestRef.current) return;
            setError(e.message || '获取异常');
        } finally {
            if (requestId === requestRef.current) setLoading(false);
        }
    }, [packages.length, loading, error, engineAvailable, modulePaths, selectedPath]);

    useEffect(() => {
        if (!active) return undefined;
        requestRef.current += 1;
        pkgCache.delete('module_all');
        const timer = setTimeout(() => {
            setPackages([]);
            setError(pathError || '');
            setLoading(false);
            if (!pathError && engineAvailable) fetchPackages(true);
        }, 0);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, engineAvailable, modulePathsKey, selectedPath, pathError]);

    const handleCopy = (pkgName, version) => {
        const cmd = `module load ${pkgName}${version && version !== '无版本' ? '/' + version : ''}`;
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(cmd).then(() => {
            setCopiedId(pkgName);
            setTimeout(() => setCopiedId(null), 1200);
        });
    };

    if (engineChecking) {
        return <EmptyState title="正在检测引擎..." loading />;
    }
    if (!engineAvailable) {
        return (
            <EmptyState
                icon={<NoEngineIcon className="w-10 h-10" />}
                title="暂无引擎"
                desc="未找到 Environment Modules，请在「引擎」行添加 module 路径或加载命令。"
            />
        );
    }

    const isPathSelected = selectedPath && selectedPath !== 'module';
    const displayHome = isPathSelected ? selectedPath : meta.home;
    const displayPath = isPathSelected ? selectedPath : meta.modulePath;

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-white border border-[#e4e7ed] rounded-lg shadow-sm">
            <div className="flex-shrink-0 bg-[#f4f7fc] rounded-t-lg border-b border-[#d9e2ef] px-3 pt-2 pb-1.5">
                <div className="flex items-center gap-2">
                    <span className="flex-shrink-0 flex items-center justify-center"><SoftwarePanelIcon className="w-4 h-4" /></span>
                    <div className="flex-1 min-w-0 flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-[#303133] font-mono truncate">Environment Modules</span>
                    </div>
                    <span className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded-full ${(error || pathError) ? 'bg-[#fef0f0] text-[#f56c6c]' : 'bg-[#e4e7ed] text-[#606266]'}`}>
                        {(loading && !pathError) ? '加载中...' : (error || pathError) ? '获取失败' : `${packages.length} 个模块`}
                    </span>
                </div>
                <div className="mt-1 pl-7 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    <div className="flex items-center gap-1">
                        <span className="text-[#909399]">引擎:</span>
                        <span className="text-[#303133] font-mono bg-white px-1 rounded border border-[#e4e7ed]">module</span>
                    </div>
                    <div className="flex items-center gap-1">
                        <span className="text-[#909399]">版本:</span>
                        <span className="text-[#606266] font-mono">{meta.version || '未知'}</span>
                    </div>
                </div>
                <div className="mt-1 pl-7 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    <div className="flex items-center gap-1 min-w-0">
                        <span className="text-[#909399] shrink-0">模块根目录:</span>
                        <span className="text-[#606266] font-mono truncate" title={displayHome}>{displayHome || '未知'}</span>
                    </div>
                    <div className="flex items-center gap-1 min-w-0 max-w-full">
                        <span className="text-[#909399] shrink-0">模块路径:</span>
                        <span className="text-[#606266] font-mono truncate" title={displayPath}>{displayPath || '未知'}</span>
                    </div>
                </div>
                <div className="mt-2 mb-1 relative max-w-[280px]">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#a8abb2]"><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
                    <input type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索模块名或版本..." className="w-full pl-7 pr-6 py-1 bg-white border border-[#d9e2ef] rounded text-[11px] focus:outline-none focus:border-[#409eff] transition-all" />
                    {keyword && <button onClick={() => setKeyword('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#c0c4cc]">✕</button>}
                </div>
            </div>
            <div className="flex-1 overflow-auto bg-white rounded-b-lg p-2">
                {pathError ? <div className="text-[11px] text-red-500 p-2">{pathError}</div> :
                 loading ? <div className="text-[11px] text-[#909399] p-2">正在读取模块列表...</div> :
                 error ? <div className="text-[11px] text-red-500 p-2">{error}</div> :
                 filteredPackages.length === 0 ? <div className="text-[11px] text-[#909399] p-2">{keyword ? '没有匹配的模块' : '没有找到可用的 Modules'}</div> :
                 <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-4 gap-y-0">
                    {filteredPackages.map((pkg, i) => (
                        <div key={i} className="flex items-center justify-between border-b border-[#f0f0f0] py-1 px-1.5 hover:bg-[#f7fbff] rounded text-[11px] gap-2 group">
                            <div className="flex-1 min-w-0 flex items-center gap-1.5">
                                <span className="font-medium text-[#333] truncate" title={pkg.name}>{pkg.name}</span>
                                <span className="font-mono text-[#909399] text-[10px] truncate flex-shrink-0">{pkg.version}</span>
                            </div>
                            <button onClick={() => handleCopy(pkg.name, pkg.version)} className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded transition-all opacity-0 group-hover:opacity-100 ${copiedId === pkg.name ? 'bg-[#f0f9eb] text-[#67c23a]' : 'text-[#4a90d9] hover:bg-[#ecf5ff]'}`}>
                                {copiedId === pkg.name ? '已复制' : '复制 load'}
                            </button>
                        </div>
                    ))}
                </div>}
            </div>
        </div>
    );
}

export default function ModuleWindow({ active = true, ...props }) {
    const [engineStatus, setEngineStatus] = useState({ checking: true });
    const [selectedPath, setSelectedPath] = useState('module');
    const [pathError, setPathError] = useState('');
    const moduleConfig = useServerUserSoftwareStore((s) => s.pathConfig?.module);
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const addEnginePath = useServerUserSoftwareStore((s) => s.addPath);
    const removeEnginePath = useServerUserSoftwareStore((s) => s.removePath);

    const checkEngine = async () => {
        try {
            const res = await window.electronAPI.softwareInterfaceProbeTool({ path: 'module', args: '--version' });
            setEngineStatus({ checking: false, found: !!res?.found, message: res?.message || '' });
        } catch (e) {
            setEngineStatus({ checking: false, found: false, message: e.message });
        }
    };

    useEffect(() => {
        if (!active) return undefined;
        loadPathConfig('module');
        checkEngine();
        return undefined;
    }, [active, loadPathConfig]);

    return (
        <SourcePanelShell
            title="Module 模块"
            icon={<ModuleIcon className="w-4 h-4" />}
            data={{ scanned: false, loading: false, items: [] }}
            pathConfig={{
                defaults: (engineStatus?.checking || engineStatus?.found) ? ['module'] : [],
                extra: moduleConfig?.extra || [],
            }}
            pathStatusMap={{ module: engineStatus }}
            pathAddLabel="添加路径"
            pathAddButtonClass="text-xs text-[#7c3aed] hover:underline"
            pathExtraTagClass="bg-transparent border-transparent text-[#7c3aed] hover:border-[#c4b5fd]"
            pathExtraActiveTagClass="bg-[#f3e8ff] border-[#c4b5fd] text-[#6d28d9] font-medium"
            pathPlaceholder="模块路径，如 ~/modulefiles"
            onRefresh={checkEngine}
            onAddPath={async (p) => {
                const ok = await addEnginePath('module', p);
                if (!ok) return false;
                await loadPathConfig('module');
                setSelectedPath(p);
                setPathError('');
                return true;
            }}
            onRemovePath={async (p) => {
                await removeEnginePath('module', p);
                await loadPathConfig('module');
                setSelectedPath((prev) => (prev === p ? 'module' : prev));
                setPathError('');
            }}
            disabledPaths={[]}
            onTogglePath={(p) => { setSelectedPath(p); setPathError(''); }}
            onInvalidPath={(p) => { setSelectedPath(p); setPathError('模块路径不存在或无法访问'); }}
            activeItem={{ source_root: selectedPath }}
            {...props}
        >
            <div className="absolute inset-0 flex flex-col overflow-hidden p-2 bg-[#fafafa]" onDoubleClick={(e) => e.stopPropagation()}>
                <ModuleContent active={active} engineAvailable={engineStatus?.found} engineChecking={engineStatus?.checking} modulePaths={selectedPath === 'module' ? (moduleConfig?.extra || []) : [selectedPath]} selectedPath={selectedPath} pathError={pathError} />
            </div>
        </SourcePanelShell>
    );
}