// src/components/MiddlePanel/SoftwareManager/Window/ModuleWindow.jsx
import { useState, useMemo, useCallback, useEffect } from 'react';
import SourcePanelShell from '../common/SourcePanelShell';
import { ModuleIcon } from '../../../icons/System/software_scanner';

const pkgCache = new Map();

export function ModuleContent() {
    const [packages, setPackages] = useState(pkgCache.get('module_all') || []);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [keyword, setKeyword] = useState('');
    const [copiedId, setCopiedId] = useState(null);

    const filteredPackages = useMemo(() => {
        const kw = keyword.trim().toLowerCase();
        if (!kw) return packages;
        return packages.filter(p => p.name.toLowerCase().includes(kw) || (p.version && p.version.toLowerCase().includes(kw)));
    }, [packages, keyword]);

    const fetchPackages = useCallback(async () => {
        if (packages.length > 0 || loading || error) return;
        if (pkgCache.has('module_all')) { setPackages(pkgCache.get('module_all')); return; }
        setLoading(true);
        try {
            const res = await window.electronAPI.scannerGetEnvPackages({ envPath: 'module', type: 'module' });
            if (res && res.success) {
                // 过滤掉可能出现的 shell 报错拦截
                const invalidNames = ['command', 'not', 'found', 'bash:', 'zsh:', 'sh:', 'fish:'];
                const filtered = (res.packages || []).filter(p => !invalidNames.includes(p.name.toLowerCase()));

                setPackages(filtered);
                pkgCache.set('module_all', filtered);
            } else setError(res?.error || '获取失败');
        } catch (e) { setError(e.message || '获取异常'); } finally { setLoading(false); }
    }, [packages.length, loading, error]);

    useEffect(() => { fetchPackages(); }, [fetchPackages]);

    const handleCopy = (pkgName, version) => {
        const cmd = `module load ${pkgName}${version && version !== '无版本' ? '/' + version : ''}`;
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(cmd).then(() => {
            setCopiedId(pkgName);
            setTimeout(() => setCopiedId(null), 1200);
        });
    };

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-white border border-[#e4e7ed] rounded-lg shadow-sm">
            <div className="flex-shrink-0 bg-[#f4f7fc] rounded-t-lg border-b border-[#d9e2ef] px-3 pt-2 pb-1.5">
                <div className="flex items-center gap-2">
                    <span className="text-sm leading-none">🧩</span>
                    <div className="flex-1 min-w-0">
                        <span className="text-xs font-semibold text-[#303133] font-mono truncate">Environment Modules</span>
                    </div>
                    <span className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded-full ${error ? 'bg-[#fef0f0] text-[#f56c6c]' : 'bg-[#e4e7ed] text-[#606266]'}`}>
                        {loading ? '加载中...' : error ? '获取失败' : `${packages.length} 个模块`}
                    </span>
                </div>
                <div className="mt-2 mb-1 relative max-w-[280px]">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#a8abb2]"><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
                    <input type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索模块名或版本..." className="w-full pl-7 pr-6 py-1 bg-white border border-[#d9e2ef] rounded text-[11px] focus:outline-none focus:border-[#409eff] transition-all" />
                    {keyword && <button onClick={() => setKeyword('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#c0c4cc]">✕</button>}
                </div>
            </div>
            <div className="flex-1 overflow-auto bg-white rounded-b-lg p-2">
                {loading ? <div className="text-[11px] text-[#909399] p-2">正在读取模块列表...</div> :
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

export default function ModuleWindow(props) {
    return (
        <SourcePanelShell
            title="Module 模块"
            icon={<ModuleIcon className="w-4 h-4" />}
            data={{ scanned: true, loading: false, items: [] }}
            pathConfig={{ defaults: [], extra: [] }}
            onRefresh={() => {}}
            disabledPaths={[]}
            onTogglePath={() => {}}
            hidePathBar={true} // 🔥 隐藏路径栏，因为 Module 是全局的
            {...props}
        >
            <div className="absolute inset-0 flex flex-col overflow-hidden p-2 bg-[#fafafa]" onDoubleClick={(e) => e.stopPropagation()}>
                <ModuleContent />
            </div>
        </SourcePanelShell>
    );
}