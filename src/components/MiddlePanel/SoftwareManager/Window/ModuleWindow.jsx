// src/components/MiddlePanel/SoftwareManager/Window/ModuleWindow.jsx
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../i18n';
import SourcePanelShell from '../common/SourcePanelShell';
import EmptyState from '../common/EmptyState';
import { ModuleIcon, NoEngineIcon, SoftwarePanelIcon } from '../../../icons/System/software_scanner';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';
import { getCurrentUserUuid, getCurrentConnectId } from '../../../../services/userService';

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
            } else setError(res?.error || i18n.t('softwareOther.fetchFailed'));
        } catch (e) {
            if (requestId !== requestRef.current) return;
            setError(e.message || i18n.t('softwareCondaPython.fetchError'));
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
        const cmd = `module load ${pkgName}${version && version !== 'No version' ? '/' + version : ''}`;
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(cmd).then(() => {
            setCopiedId(pkgName);
            setTimeout(() => setCopiedId(null), 1200);
        });
    };

    if (engineChecking) {
        return <EmptyState title={i18n.t('softwareOther.checkingEngine')} loading />;
    }
    if (!engineAvailable) {
        return (
            <EmptyState
                icon={<NoEngineIcon className="w-10 h-10" />}
                title={i18n.t('softwareCondaPython.noEngine')}
                desc={i18n.t('softwareOther.noEngineModuleDesc')}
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
                        {(loading && !pathError) ? i18n.t('softwareCondaPython.loadingShort') : (error || pathError) ? i18n.t('softwareOther.fetchFailed') : i18n.t('softwareOther.moduleCount', { count: packages.length })}
                    </span>
                </div>
                <div className="mt-1 pl-7 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    <div className="flex items-center gap-1">
                        <span className="text-[#909399]">{i18n.t('softwareOther.engine')}</span>
                        <span className="text-[#303133] font-mono bg-white px-1 rounded border border-[#e4e7ed]">module</span>
                    </div>
                    <div className="flex items-center gap-1">
                        <span className="text-[#909399]">{i18n.t('softwareOther.version')}</span>
                        <span className="text-[#606266] font-mono">{meta.version || i18n.t('softwareCondaPython.unknown')}</span>
                    </div>
                </div>
                <div className="mt-1 pl-7 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                    <div className="flex items-center gap-1 min-w-0">
                        <span className="text-[#909399] shrink-0">{i18n.t('softwareOther.moduleRoot')}</span>
                        <span className="text-[#606266] font-mono truncate" title={displayHome}>{displayHome || i18n.t('softwareCondaPython.unknown')}</span>
                    </div>
                    <div className="flex items-center gap-1 min-w-0 max-w-full">
                        <span className="text-[#909399] shrink-0">{i18n.t('softwareOther.modulePath')}</span>
                        <span className="text-[#606266] font-mono truncate" title={displayPath}>{displayPath || i18n.t('softwareCondaPython.unknown')}</span>
                    </div>
                </div>
                <div className="mt-2 mb-1 relative max-w-[280px]">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#a8abb2]"><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
                    <input type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={i18n.t('softwareOther.searchModule')} className="w-full pl-7 pr-6 py-1 bg-white border border-[#d9e2ef] rounded text-[11px] focus:outline-none focus:border-[#409eff] transition-all" />
                    {keyword && <button onClick={() => setKeyword('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#c0c4cc]">✕</button>}
                </div>
            </div>
            <div className="flex-1 overflow-auto bg-white rounded-b-lg p-2">
                {pathError ? <div className="text-[11px] text-red-500 p-2">{pathError}</div> :
                 loading ? <div className="text-[11px] text-[#909399] p-2">{i18n.t('softwareOther.readingModules')}</div> :
                 error ? <div className="text-[11px] text-red-500 p-2">{error}</div> :
                 filteredPackages.length === 0 ? <div className="text-[11px] text-[#909399] p-2">{keyword ? i18n.t('softwareOther.noMatchModules') : i18n.t('softwareOther.noModules')}</div> :
                 <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-4 gap-y-0">
                    {filteredPackages.map((pkg, i) => (
                        <div key={i} className="flex items-center justify-between border-b border-[#f0f0f0] py-1 px-1.5 hover:bg-[#f7fbff] rounded text-[11px] gap-2 group">
                            <div className="flex-1 min-w-0 flex items-center gap-1.5">
                                <span className="font-medium text-[#333] truncate" title={pkg.name}>{pkg.name}</span>
                                <span className="font-mono text-[#909399] text-[10px] truncate flex-shrink-0">{pkg.version}</span>
                            </div>
                            <button onClick={() => handleCopy(pkg.name, pkg.version)} className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded transition-all opacity-0 group-hover:opacity-100 ${copiedId === pkg.name ? 'bg-[#f0f9eb] text-[#67c23a]' : 'text-[#4a90d9] hover:bg-[#ecf5ff]'}`}>
                                {copiedId === pkg.name ? i18n.t('softwareOther.copied') : i18n.t('softwareOther.copyLoad')}
                            </button>
                        </div>
                    ))}
                </div>}
            </div>
        </div>
    );
}

export default function ModuleWindow({ active = true, ...props }) {
    const { t } = useTranslation();
    const [engineStatus, setEngineStatus] = useState({ checking: true });
    const [selectedPath, setSelectedPath] = useState('module');
    const [pathError, setPathError] = useState('');
    const moduleConfig = useServerUserSoftwareStore((s) => s.pathConfig?.module);
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const addEnginePath = useServerUserSoftwareStore((s) => s.addPath);
    const removeEnginePath = useServerUserSoftwareStore((s) => s.removePath);

    const getProbeIdentity = () => ({
        userUuid: getCurrentUserUuid() || '',
        connectId: getCurrentConnectId() || '',
    });

    const saveEngineProbe = async (status) => {
        const { userUuid, connectId } = getProbeIdentity();
        if (!userUuid) return;
        try {
            await window.electronAPI?.softwareEngineProbeSave?.({
                userUuid,
                connectId,
                engine: 'module',
                found: !!status.found,
                target: status.target || '',
                message: status.message || '',
                checkedAt: status.checkedAt || new Date().toISOString(),
            });
        } catch { /* cache failure must not break probing */ }
    };

    const checkEngine = async ({ persist = true } = {}) => {
        try {
            const res = await window.electronAPI.softwareInterfaceProbeTool({ path: 'module', args: '--version' });
            const next = {
                checking: false,
                found: !!res?.found,
                message: res?.message || '',
                target: res?.target || '',
                checkedAt: res?.checkedAt || new Date().toISOString(),
            };
            setEngineStatus(next);
            if (persist) await saveEngineProbe(next);
        } catch (e) {
            setEngineStatus({ checking: false, found: false, message: e.message });
        }
    };

    const loadCachedEngine = async () => {
        const { userUuid, connectId } = getProbeIdentity();
        if (!userUuid) return false;
        try {
            const res = await window.electronAPI?.softwareEngineProbeGet?.({ userUuid, connectId, engine: 'module' });
            const record = res?.record;
            if (!res?.success || !record) return false;
            setEngineStatus({
                checking: false,
                found: !!record.found,
                message: record.message || '',
                target: record.target || '',
                checkedAt: record.checked_at || '',
            });
            return true;
        } catch {
            return false;
        }
    };

    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;
        loadPathConfig('module');
        (async () => {
            const cached = await loadCachedEngine();
            if (!cancelled && !cached) await checkEngine();
        })();
        return () => { cancelled = true; };
    }, [active, loadPathConfig]);

    return (
        <SourcePanelShell
            title={t('softwareOther.moduleTitle')}
            icon={<ModuleIcon className="w-4 h-4" />}
            data={{ scanned: false, loading: !!engineStatus?.checking, items: [] }}
            pathConfig={{
                defaults: (engineStatus?.checking || engineStatus?.found) ? ['module'] : [],
                extra: moduleConfig?.extra || [],
            }}
            pathStatusMap={{ module: engineStatus }}
            pathAddLabel={t('softwareOther.addPath')}
            pathAddButtonClass="text-xs text-[#7c3aed] hover:underline"
            pathExtraTagClass="bg-transparent border-transparent text-[#7c3aed] hover:border-[#c4b5fd]"
            pathExtraActiveTagClass="bg-[#f3e8ff] border-[#c4b5fd] text-[#6d28d9] font-medium"
            pathPlaceholder={t('softwareOther.modulePathPlaceholder')}
            onRefresh={() => { checkEngine(); }}
            onAddPath={async (p) => {
                const ok = await addEnginePath('module', p);
                if (!ok) return false;
                await loadPathConfig('module');
                setSelectedPath(p);
                setPathError('');
                await checkEngine();
                return true;
            }}
            onRemovePath={async (p) => {
                await removeEnginePath('module', p);
                await loadPathConfig('module');
                setSelectedPath((prev) => (prev === p ? 'module' : prev));
                setPathError('');
                await checkEngine();
            }}
            disabledPaths={[]}
            onTogglePath={(p) => { setSelectedPath(p); setPathError(''); }}
            onInvalidPath={(p) => { setSelectedPath(p); setPathError(t('softwareOther.invalidModulePath')); }}
            activeItem={{ source_root: selectedPath }}
            {...props}
        >
            <div className="absolute inset-0 flex flex-col overflow-hidden p-2 bg-[#fafafa]" onDoubleClick={(e) => e.stopPropagation()}>
                <ModuleContent active={active} engineAvailable={engineStatus?.found} engineChecking={engineStatus?.checking} modulePaths={selectedPath === 'module' ? (moduleConfig?.extra || []) : [selectedPath]} selectedPath={selectedPath} pathError={pathError} />
            </div>
        </SourcePanelShell>
    );
}