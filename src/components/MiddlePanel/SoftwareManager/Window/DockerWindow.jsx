// src/components/MiddlePanel/SoftwareManager/Window/DockerWindow.jsx
import { useState, useMemo, useCallback, useEffect } from 'react';
import SourcePanelShell from '../common/SourcePanelShell';
import EmptyState from '../common/EmptyState';
import { useSourceScan } from '../common/useSourceScan';
import { DockerIcon, NoEngineIcon, SoftwarePanelIcon, PackageIcon } from '../../../icons/System/software_scanner';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';

const pkgCache = new Map();

// 自制提示框：白底灰边、向下弹出、右对齐防溢出
function Tooltip({ children, content }) {
    const [show, setShow] = useState(false);
    return (
        <div 
            className="relative inline-block"
            onMouseEnter={() => setShow(true)}
            onMouseLeave={() => setShow(false)}
        >
            {children}
            {show && (
                <div className="absolute top-full right-0 mt-1.5 px-3 py-1.5 bg-white border border-[#e4e7ed] rounded shadow-lg text-[#606266] text-[11px] whitespace-nowrap z-[9999] pointer-events-none">
                    {content}
                </div>
            )}
        </div>
    );
}

function DockerDetail({ details, pkg }) {
    const [copiedText, setCopiedText] = useState(null);

    if (!details) return null;
    
    const imageName = pkg.version === 'latest' ? pkg.name : `${pkg.name}:${pkg.version}`;
    const runCmd = `docker run -it --rm ${imageName}`;
    const mountCmd = `docker run -it --rm -v $PWD:/data ${imageName}`;

    const copyCmd = (text) => {
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(text).then(() => {
            setCopiedText(text);
            setTimeout(() => setCopiedText(null), 1500);
        });
    };

    return (
        <div className="bg-[#fcfdfe] border border-[#e4e7ed] rounded m-1 p-2 text-[11px] text-[#606266]">
            <div className="grid grid-cols-2 gap-2 mb-2">
                <div>底层架构：<span className="font-mono text-[#333]">{details.arch}</span></div>
                {details.cmd && <div className="col-span-2 truncate" title={details.cmd}>默认命令：<span className="font-mono text-[#333]">{details.cmd}</span></div>}
                {details.entrypoint && <div className="col-span-2 truncate" title={details.entrypoint}>入口命令：<span className="font-mono text-[#333]">{details.entrypoint}</span></div>}
                {details.ports && <div className="col-span-2">暴露端口：<span className="font-mono text-[#409eff]">{details.ports}</span></div>}
            </div>

            {/* 🔥 常用运行命令区 */}
            <div className="mb-2">
                <div className="text-[#909399] mb-1">常用运行命令：</div>
                <div className="font-mono text-[10px] text-[#555] bg-white p-1.5 rounded border border-[#f0f0f0] flex flex-col gap-1.5">
                    {/* 进入容器 */}
                    <div className="leading-relaxed break-all">
                        <span className="mr-1">• 进入容器：{runCmd}</span>
                        <button 
                            onClick={() => copyCmd(runCmd)}
                            className={`inline-flex align-middle ml-1 px-1.5 py-0.5 rounded text-[9px] transition-colors ${
                                copiedText === runCmd 
                                    ? 'bg-[#f0f9eb] text-[#67c23a] border border-[#e1f3d8]' 
                                    : 'bg-[#f5f7fa] text-[#4a90d9] hover:bg-[#ecf5ff] border border-transparent'
                            }`}
                        >
                            {copiedText === runCmd ? '已复制' : '复制'}
                        </button>
                    </div>
                    {/* 挂载进入 */}
                    <div className="leading-relaxed break-all">
                        <span className="mr-1">• 挂载进入：{mountCmd}</span>
                        <button 
                            onClick={() => copyCmd(mountCmd)}
                            className={`inline-flex align-middle ml-1 px-1.5 py-0.5 rounded text-[9px] transition-colors ${
                                copiedText === mountCmd 
                                    ? 'bg-[#f0f9eb] text-[#67c23a] border border-[#e1f3d8]' 
                                    : 'bg-[#f5f7fa] text-[#4a90d9] hover:bg-[#ecf5ff] border border-transparent'
                            }`}
                        >
                            {copiedText === mountCmd ? '已复制' : '复制'}
                        </button>
                    </div>
                </div>
            </div>

            {details.envs && details.envs.length > 0 && (
                <div className="mb-2">
                    <div className="text-[#909399] mb-1">环境变量：</div>
                    <div className="font-mono text-[10px] text-[#555] break-all bg-white p-1 rounded border border-[#f0f0f0]">
                        {details.envs.map((env, i) => (
                            <div key={i} className="truncate" title={env}>{env}</div>
                        ))}
                    </div>
                </div>
            )}

            {details.history && details.history.length > 0 && (
                <div>
                    <div className="text-[#909399] mb-1">构建历史（包含部分安装脚本）：</div>
                    <div className="font-mono text-[10px] text-[#555] bg-white p-1.5 rounded border border-[#f0f0f0] max-h-[150px] overflow-auto">
                        {details.history.map((h, i) => (
                            <div key={i} className="truncate mb-0.5" title={h}>• {h}</div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

export function DockerContent({ currentRoot }) {
    const [packages, setPackages] = useState(pkgCache.get(currentRoot.source_root) || []);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [keyword, setKeyword] = useState('');
    const [expandedId, setExpandedId] = useState(null);
    
    const [copiedId, setCopiedId] = useState(null);

    const filteredPackages = useMemo(() => {
        const kw = keyword.trim().toLowerCase();
        if (!kw) return packages;
        return packages.filter(p => p.name.toLowerCase().includes(kw) || (p.version && p.version.toLowerCase().includes(kw)));
    }, [packages, keyword]);

    useEffect(() => {
        if (pkgCache.has(currentRoot.source_root)) {
            setPackages(pkgCache.get(currentRoot.source_root));
            setError('');
            setLoading(false);
            return;
        }
        setPackages([]);
        setError('');
        setLoading(true);

        window.electronAPI.scannerGetEnvPackages({ envPath: currentRoot.source_root, type: 'docker' })
            .then(res => {
                if (res && res.success) {
                    setPackages(res.packages || []);
                    pkgCache.set(currentRoot.source_root, res.packages || []);
                } else setError(res?.error || '获取失败');
            }).catch(e => setError(e.message))
            .finally(() => setLoading(false));
    }, [currentRoot.source_root]);

    const toggleExpand = (id) => {
        setExpandedId(prev => prev === id ? null : id);
    };

    // 🔥 外层按钮直接复制最常用的：挂载进入命令
    const handleCopyDefault = useCallback((e, pkg) => {
        e.stopPropagation(); 
        const imageName = pkg.version === 'latest' ? pkg.name : `${pkg.name}:${pkg.version}`;
        const cmd = `docker run -it --rm -v $PWD:/data ${imageName}`;

        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(cmd).then(() => {
            setCopiedId(pkg.build);
            setTimeout(() => setCopiedId(null), 1200);
        });
    }, []);

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-white border border-[#e4e7ed] rounded-lg shadow-sm">
            <div className="flex-shrink-0 bg-[#f4f7fc] rounded-t-lg border-b border-[#d9e2ef] px-3 pt-2 pb-1.5">
                <div className="flex items-center gap-2">
                    <span className="flex-shrink-0 flex items-center justify-center"><SoftwarePanelIcon className="w-4 h-4" /></span>
                    <div className="flex-1 min-w-0">
                        <span className="text-xs font-semibold text-[#303133] font-mono truncate">{currentRoot.source_root}</span>
                    </div>
                    <span className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded-full ${error ? 'bg-[#fef0f0] text-[#f56c6c]' : 'bg-[#e4e7ed] text-[#606266]'}`}>
                        {loading ? '加载中...' : error ? '获取失败' : `${packages.length} 个镜像`}
                    </span>
                </div>
                <div className="mt-2 mb-1 relative max-w-[280px]">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#a8abb2]"><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
                    <input type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索镜像..." className="w-full pl-7 pr-6 py-1 bg-white border border-[#d9e2ef] rounded text-[11px] focus:outline-none focus:border-[#409eff] transition-all" />
                    {keyword && <button onClick={() => setKeyword('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#c0c4cc]">✕</button>}
                </div>
            </div>
            
            <div className="flex-1 overflow-auto bg-white rounded-b-lg">
                <div className="grid grid-cols-[20px_140px_90px_1fr_60px_80px_170px] items-center gap-1.5 px-3 py-1 bg-[#fafafa] border-b border-[#ebeef5] text-[10px] text-[#909399] font-medium sticky top-0 z-10">
                    <div></div>
                    <div>镜像名称</div>
                    <div>镜像 ID</div>
                    <div>工作目录</div>
                    <div className="text-right pr-1">大小</div>
                    <div className="text-right pr-1">创建时间</div>
                    <div className="text-right pr-1">操作</div>
                </div>

                {loading ? <div className="text-[11px] text-[#909399] p-3">正在读取镜像列表...</div> :
                 error ? <div className="text-[11px] text-red-500 p-3">{error}</div> :
                 filteredPackages.length === 0 ? <div className="text-[11px] text-[#909399] p-3">{keyword ? '没有匹配的镜像' : '没有找到本地镜像'}</div> :
                 <div className="flex flex-col">
                    {filteredPackages.map((pkg, i) => {
                        const isExpanded = expandedId === pkg.build;
                        const shortId = pkg.build?.replace('sha256:', '').slice(0, 10);
                        
                        const isCopied = copiedId === pkg.build;
                        const imageName = pkg.version === 'latest' ? pkg.name : `${pkg.name}:${pkg.version}`;
                        const defaultCmd = `docker run -it --rm -v $PWD:/data ${imageName}`;
                        
                        const createDate = pkg.createdAt ? pkg.createdAt.split(' ')[0] : '';

                        return (
                            <div key={i} className="flex flex-col border-b border-[#f0f0f0]">
                                <div 
                                    className={`grid grid-cols-[20px_140px_90px_1fr_60px_80px_170px] items-center gap-1.5 px-3 py-1 hover:bg-[#f7fbff] transition-colors group cursor-pointer`}
                                    onClick={() => toggleExpand(pkg.build)}
                                >
                                    <div className="flex justify-center text-[10px] text-[#909399]">
                                        <svg viewBox="0 0 16 16" className={`w-3 h-3 ${isExpanded ? 'rotate-90' : ''}`} fill="currentColor">
                                            <path d="M6 4l4 4-4 4V4z" />
                                        </svg>
                                    </div>
                                    
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="flex-shrink-0 flex items-center justify-center"><PackageIcon className="w-3.5 h-3.5" /></span>
                                        <span className="text-xs truncate font-medium text-[#333333]" title={pkg.name}>
                                            {pkg.name}
                                        </span>
                                        {pkg.version !== 'latest' && (
                                            <span className="flex-shrink-0 text-[9px] px-1 py-[1px] rounded bg-[#fdf6ec] text-[#e6a23c] border border-[#faecd8]">
                                                {pkg.version}
                                            </span>
                                        )}
                                    </div>
                                    
                                    <div className="flex items-center justify-start min-w-0">
                                        <span className="text-[10px] font-mono text-[#909399] truncate" title={pkg.build}>
                                            {shortId}
                                        </span>
                                    </div>

                                    <div className="flex items-center min-w-0">
                                        <span 
                                            className="text-[11px] font-mono text-[#606266] select-none truncate"
                                            title={pkg.workDir || '/'}
                                        >
                                            {pkg.workDir || '/'}
                                        </span>
                                    </div>
                                    
                                    <div className="flex items-center justify-end pr-1">
                                        <span className="text-[10px] text-[#909399]">
                                            {pkg.size}
                                        </span>
                                    </div>

                                    <div className="flex items-center justify-end pr-1">
                                        <span className="text-[10px] text-[#909399]" title={pkg.createdAt}>
                                            {createDate}
                                        </span>
                                    </div>

                                    <div className="flex items-center justify-end pr-1">
                                        <Tooltip content={defaultCmd}>
                                            <button 
                                                onClick={(e) => handleCopyDefault(e, pkg)}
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

                                {isExpanded && pkg.details && (
                                    <DockerDetail details={pkg.details} pkg={pkg} />
                                )}
                            </div>
                        );
                    })}
                </div>}
            </div>
        </div>
    );
}

export default function DockerWindow({ active = true, ...props }) {
    const { data, pathConfig, refresh, addPath, removePath } = useSourceScan('docker', { active });
    const [selectedRootId, setSelectedRootId] = useState(null);

    const disabledPaths = useServerUserSoftwareStore((s) => s.disabledPaths?.docker || []);
    const setPathEnabled = useServerUserSoftwareStore((s) => s.setPathEnabled);
    const showAllPaths = useServerUserSoftwareStore((s) => s.showAllPaths);
    const showOnlyDefaults = useServerUserSoftwareStore((s) => s.showOnlyDefaults);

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

    useEffect(() => {
        if (roots.length > 0 && !selectedRootId) setSelectedRootId(roots[0].id);
    }, [roots, selectedRootId]);

    const currentRoot = roots.find(r => r.id === selectedRootId) || roots[0];

    const handleSelectPath = useCallback((pathStr) => {
        const target = roots.find(r => r.source_root === pathStr);
        if (target) {
            setSelectedRootId(target.id);
            showAllPaths('docker');
            setPathEnabled('docker', pathStr, true);
        } else if (roots.length === 1) {
            // module load docker 这类引擎标签解析后只剩一个实际 docker 路径
            setSelectedRootId(roots[0].id);
            showAllPaths('docker');
        }
    }, [roots, showAllPaths, setPathEnabled]);

    const renderContent = () => {
        if (data.loading && !data.scanned) return <EmptyState icon="⏳" title="扫描中..." />;
        if (roots.length === 0) return <EmptyState icon={<NoEngineIcon className="w-10 h-10" />} title="暂无引擎" desc="未找到 Docker，请在「引擎」行添加 docker 路径或 module load docker。" />;

        return (
            <div className="absolute inset-0 flex flex-col overflow-hidden p-2 bg-[#fafafa]" onDoubleClick={(e) => e.stopPropagation()}>
                {currentRoot && <DockerContent currentRoot={currentRoot} />}
            </div>
        );
    };

    return (
        <SourcePanelShell
            title="Docker 镜像"
            icon={<DockerIcon className="w-4 h-4" />}
            data={data}
            pathConfig={{
                ...pathConfig,
                defaults: Array.from(new Set([
                    ...(pathConfig?.defaults || []),
                    ...roots.map((r) => r.source_root),
                ].filter(Boolean))),
            }}
            onRefresh={refresh}
            onAddPath={addPath}
            onRemovePath={removePath}
            disabledPaths={disabledPaths}
            onTogglePath={handleSelectPath}
            onShowAllPaths={() => showAllPaths('docker')}
            onShowOnlyDefaults={() => showOnlyDefaults('docker', roots.map((r) => r.source_root))}
            activeItem={currentRoot}
            {...props}
        >
            {renderContent()}
        </SourcePanelShell>
    );
}