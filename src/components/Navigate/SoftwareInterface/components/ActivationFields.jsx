// src/components/Navigate/SoftwareInterface/components/ActivationFields.jsx
import PathManagerBar from '../../../MiddlePanel/SoftwareManager/common/PathManagerBar';
import { ACTIVATION_OPTIONS } from '../utils/softwareMeta';

export default function ActivationFields({
    win,
    ac,
    patchDraft,
    patchAc,
    updateWindow,
    probeDirectEnv,
    condaData,
    condaPathStatus,
    condaConfig,
    visibleCondaPaths,
    scanConda,
    recheckCondaPath,
    addCondaPath,
    removeCondaPath,
    visiblePythonDefaults,
    pythonExtra,
    pythonPathStatus,
    addPath,
    loadPathConfig,
    recheckPythonEngines,
    visibleRDefaults,
    rExtra,
    rPathStatus,
    recheckREngines,
    moduleEngineStatus,
    moduleUsePaths,
    addModuleUseTag,
    removeModuleUseTag,
    moduleLoading,
    modulePackages,
    modulePackageError,
    visibleApptainerPaths,
    apptainerPathStatus,
    apptainerConfig,
    addApptainerPath,
    removePath,
    recheckAllApptainer,
    sifData,
    addSifDir,
    dockerPaths,
    dockerPathStatus,
    dockerConfig,
    dockerNewPath,
    setDockerNewPath,
    addDockerPath,
    removeDockerPath,
    recheckDockerPath,
    dockerLoading,
    dockerImages,
}) {
    const d = win.draft;
    const condaItems = condaData?.items || [];
    const condaDisplayRoot = ac.conda_root || visibleCondaPaths[0] || '';
    const condaPathOptions = Array.from(new Set([
        ...(ac.conda_root ? [ac.conda_root] : []),
        ...visibleCondaPaths,
    ]));
    const condaRootItem = condaItems.find((it) => it.item_type === 'root' && (
        it.source_root === condaDisplayRoot
        || (condaDisplayRoot.startsWith('~') && it.source_root.endsWith(condaDisplayRoot.slice(1)))
    ));
    const condaEnvs = condaItems.filter((it) => it.item_type === 'env' && (
        condaRootItem ? it.source_root === condaRootItem.source_root : it.source_root === condaDisplayRoot
    ));
    const dockerDisplayRoot = ac.docker_root || dockerPaths[0] || '';
    const apptainerImages = (sifData?.items || [])
        .filter((it) => it.item_type === 'root' && it.source_root)
        .map((it) => it.source_root);
    const apptainerDisplayRoot = (ac.apptainer_bin && visibleApptainerPaths.includes(ac.apptainer_bin))
        ? ac.apptainer_bin
        : (visibleApptainerPaths[0] || '');
    return (
        <div className="border border-[#ddd] rounded-lg p-1.5 bg-white">
            <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-2 gap-y-1.5 items-center">
                <label className="text-[12px] text-[#666]">运行环境</label>
                <div className="flex gap-2">
                    <select
                        value={d.activation_type}
                        onChange={(e) => {
                            const nextType = e.target.value;
                            const previousName = String(d.name || '').trim();
                            patchDraft(win.key, { activation_type: nextType });
                            if (nextType === 'r') {
                                patchDraft(win.key, { name: 'Rscript' });
                            } else if (nextType === 'python') {
                                patchDraft(win.key, { name: 'python3' });
                            } else if (previousName) {
                                patchDraft(win.key, { name: previousName });
                            }
                            if ((nextType === 'docker' || nextType === 'apptainer')
                                && !(Array.isArray(ac.container_mounts) ? ac.container_mounts.length : ac.container_mounts)) {
                                patchAc(win.key, 'container_mounts', ['/data']);
                            }
                        }}
                        className="siw-input w-full min-w-0"
                    >
                        {ACTIVATION_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    {d.activation_type === 'python_module' && <input value={ac.module || ''} onChange={(e) => patchAc(win.key, 'module', e.target.value)} className="siw-input flex-1" placeholder="Python 模块名" />}
                </div>

                {d.activation_type === 'direct' && (
                    <>
                        <label className="text-[12px] text-[#666]">进入环境命令</label>
                        <textarea
                            value={ac.env_command || ''}
                            onChange={(e) => patchAc(win.key, 'env_command', e.target.value)}
                            rows={3}
                            className="siw-input resize-none font-mono"
                            style={{ height: 'auto', padding: '4px 6px' }}
                            placeholder="如 source /etc/profile && conda activate bioinfo"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                disabled={win.envProbing || !String(ac.env_command || '').trim()}
                                onClick={() => probeDirectEnv(win)}
                                className="px-2 py-1 text-[12px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-60"
                            >{win.envProbing ? '检测中...' : (win.envProbe ? '重新检测' : '检测环境')}</button>
                            {win.envProbe && !win.envProbing && (
                                <span className={`text-[11px] ${win.envProbe.found ? 'text-[#2f7d4a]' : 'text-[#b03030]'}`}>
                                    {win.envProbe.found ? '环境命令可用' : (win.envProbe.message || '环境命令不可用')}
                                    {win.envProbe.checkedAt ? ` · ${win.envProbe.checkedAt}` : ''}
                                </span>
                            )}
                        </div>
                    </>
                )}

                {d.activation_type === 'conda' && (
                    <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                        <div className="flex items-start gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666] pt-1">Conda 地址</span>
                            <div className="flex-1 min-w-0 flex flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-1 min-w-0">
                                    {condaPathOptions.map((path) => {
                                        const selected = condaDisplayRoot === path;
                                        const st = condaPathStatus[path]
                                            || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                        const removable = (condaConfig?.extra || []).includes(path);
                                        return (
                                            <div
                                                key={path}
                                                role="button"
                                                tabIndex={0}
                                                onClick={() => {
                                                    if (condaDisplayRoot !== path) patchAc(win.key, 'env', '');
                                                    patchAc(win.key, 'conda_root', path);
                                                    patchAc(win.key, 'conda', `${path.replace(/\/$/, '')}/bin/conda`);
                                                }}
                                                title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                            >
                                                <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                    {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                </span>
                                                {removable && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); removeCondaPath(win, path); }}
                                                        className="opacity-0 group-hover:opacity-100 text-[12px] text-[#b03030] shrink-0"
                                                        title="删除此地址"
                                                    >×</button>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {condaPathOptions.length === 0 && <span className="shrink-0 text-[11px] text-[#999] whitespace-nowrap">未配置地址</span>}
                                    <button
                                        type="button"
                                        onClick={() => updateWindow(win.key, { condaAdding: true })}
                                        className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                    >＋ 添加</button>
                                    <button
                                        type="button"
                                        onClick={() => recheckCondaPath(condaDisplayRoot)}
                                        className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                    >重新检测</button>
                                </div>
                                {win.condaAdding && (
                                    <div className="flex flex-wrap items-center gap-1">
                                        <input
                                            autoFocus
                                            value={win.condaNewPath || ''}
                                            onChange={(e) => updateWindow(win.key, { condaNewPath: e.target.value })}
                                            onKeyDown={(e) => { if (e.key === 'Enter') addCondaPath(win); }}
                                            className="siw-input w-[180px] shrink-0 font-mono"
                                            placeholder="添加 Conda 根目录"
                                        />
                                        <button type="button" onClick={() => addCondaPath(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                        <button type="button" onClick={() => updateWindow(win.key, { condaAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666]">环境</span>
                            <select
                                value={ac.env || ''}
                                onChange={(e) => {
                                    const envName = e.target.value;
                                    if (condaDisplayRoot && !ac.conda_root) {
                                        patchAc(win.key, 'conda_root', condaDisplayRoot);
                                        patchAc(win.key, 'conda', `${condaDisplayRoot.replace(/\/$/, '')}/bin/conda`);
                                    }
                                    patchAc(win.key, 'env', envName);
                                }}
                                className="siw-input flex-1 min-w-0 w-auto"
                                disabled={!condaDisplayRoot || condaData?.loading}
                            >
                                <option value="">{condaData?.loading ? '检测中...' : '选择 Conda 环境'}</option>
                                {ac.env && !condaEnvs.some((env) => env.name === ac.env) && (
                                    <option value={ac.env}>{ac.env}（已保存）</option>
                                )}
                                {condaEnvs.map((env) => (
                                    <option key={env.env_path || env.id} value={env.name}>{env.name}</option>
                                ))}
                            </select>
                            <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                {condaData?.loading ? '正在检测环境...' : (condaEnvs.length ? `${condaEnvs.length} 个环境` : '未检测到环境')}
                            </span>
                            <button
                                type="button"
                                onClick={async () => { await loadPathConfig('conda'); await scanConda('conda'); }}
                                className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                            >刷新</button>
                        </div>
                    </div>
                )}
                {d.activation_type === 'python' && (
                    <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                        <PathManagerBar
                            title="Python 引擎"
                            embedded
                            addButtonClass="text-[11px] text-[#4a90d9] hover:underline"
                            defaults={visiblePythonDefaults}
                            extra={pythonExtra}
                            statusMap={pythonPathStatus}
                            showValidStatus
                            activeItem={{ source_root: ac.python || '' }}
                            onTogglePath={(p) => {
                                patchAc(win.key, 'python', p);
                                patchDraft(win.key, { name: p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'python3' });
                            }}
                            onAdd={async (p) => {
                                const ok = await addPath('python', p);
                                if (!ok) return false;
                                await loadPathConfig('python');
                                await scanConda('python');
                                return true;
                            }}
                            onRemove={async (p) => {
                                const ok = await removePath('python', p);
                                if (!ok) return false;
                                await loadPathConfig('python');
                                await scanConda('python');
                                return true;
                            }}
                            onRefresh={recheckPythonEngines}
                            refreshLabel="重新检测"
                        />
                    </div>
                )}

                {d.activation_type === 'r' && (
                    <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                        <PathManagerBar
                            title="R 引擎"
                            embedded
                            addButtonClass="text-[11px] text-[#4a90d9] hover:underline"
                            defaults={visibleRDefaults}
                            extra={rExtra}
                            statusMap={rPathStatus}
                            showValidStatus
                            activeItem={{ source_root: ac.rscript || '' }}
                            onTogglePath={(p) => patchAc(win.key, 'rscript', p)}
                            onAdd={async (p) => {
                                const ok = await addPath('r', p);
                                if (!ok) return false;
                                await loadPathConfig('r');
                                await scanConda('r');
                                return true;
                            }}
                            onRemove={async (p) => {
                                const ok = await removePath('r', p);
                                if (!ok) return false;
                                await loadPathConfig('r');
                                await scanConda('r');
                                return true;
                            }}
                            onRefresh={recheckREngines}
                            refreshLabel="重新检测"
                        />
                    </div>
                )}

                {d.activation_type === 'module' && (
                    <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666]">引擎</span>
                            <span className="px-1.5 py-0.5 rounded border text-[11px] bg-white border-[#d8d8d8] text-[#444]">
                                module
                            </span>
                            <span className={`px-1 rounded text-[9px] ${moduleEngineStatus.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : moduleEngineStatus.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                {moduleEngineStatus.checking ? '检测中' : moduleEngineStatus.found ? '有效' : '无效'}
                            </span>
                        </div>
                        <div className="flex items-start gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666] mt-1.5">module use</span>
                            <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1 rounded border border-[#d8d8d8] bg-white px-1.5 py-1">
                                {moduleUsePaths.map((path) => (
                                    <span key={path} className="inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded bg-[#edf4fb] border border-[#cfe0f2] text-[11px] text-[#3f6f9f]">
                                        <span className="truncate font-mono" title={path}>{path}</span>
                                        <button
                                            type="button"
                                            onClick={() => removeModuleUseTag(win, path)}
                                            className="shrink-0 text-[#7a9cbd] hover:text-[#b03030]"
                                            title="移除"
                                        >✕</button>
                                    </span>
                                ))}
                                <input
                                    value={win.moduleUseNew || ''}
                                    onChange={(e) => updateWindow(win.key, { moduleUseNew: e.target.value })}
                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addModuleUseTag(win); } }}
                                    className="flex-1 min-w-[140px] border-0 outline-none bg-transparent px-1 py-0.5 text-[11px] font-mono text-[#444]"
                                    placeholder="添加 modulefiles 路径，回车确认"
                                />
                                <button
                                    type="button"
                                    onClick={() => addModuleUseTag(win)}
                                    className="shrink-0 px-1.5 py-0.5 rounded border border-[#cfe0f2] text-[11px] text-[#3f7fbf] hover:bg-[#eef5ff]"
                                >添加</button>
                            </div>
                        </div>
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666]">Module</span>
                            <select
                                value={ac.module || ''}
                                onChange={(e) => patchAc(win.key, 'module', e.target.value)}
                                className="siw-input flex-1 min-w-0 w-auto"
                                disabled={moduleLoading || (!win.editing && !moduleEngineStatus.found && !moduleEngineStatus.checking)}
                            >
                                <option value="">{moduleLoading ? '读取模块中...' : '选择 Environment Module'}</option>
                                {ac.module && !modulePackages.some((pkg) => (
                                    (pkg.version && pkg.version !== '无版本' ? `${pkg.name}/${pkg.version}` : pkg.name) === ac.module
                                )) && (
                                    <option value={ac.module}>{ac.module}（已保存）</option>
                                )}
                                {modulePackages.map((pkg) => {
                                    const value = pkg.version && pkg.version !== '无版本' ? `${pkg.name}/${pkg.version}` : pkg.name;
                                    return <option key={value} value={value}>{value}</option>;
                                })}
                            </select>
                            <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                {moduleEngineStatus.checking
                                    ? '检测 module 引擎...'
                                    : (modulePackageError || `${modulePackages.length} 个模块`)}
                            </span>
                        </div>
                    </div>
                )}

                {d.activation_type === 'apptainer' && (
                    <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                        <div className="flex items-start gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666] pt-1">Apptainer</span>
                            <div className="flex-1 min-w-0 flex flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-1 min-w-0">
                                    {visibleApptainerPaths.map((path) => {
                                        const selected = apptainerDisplayRoot === path;
                                        const st = apptainerPathStatus[path]
                                            || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                        const removable = (apptainerConfig?.extra || []).includes(path);
                                        return (
                                            <div
                                                key={path}
                                                role="button"
                                                tabIndex={0}
                                                onClick={() => patchAc(win.key, 'apptainer_bin', path)}
                                                title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                            >
                                                <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                    {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                </span>
                                                {removable && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); removePath('apptainer', path); }}
                                                        className="opacity-0 group-hover:opacity-100 text-[12px] text-[#b03030] shrink-0"
                                                        title="删除此地址"
                                                    >×</button>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {visibleApptainerPaths.length === 0 && <span className="shrink-0 text-[11px] text-[#999] whitespace-nowrap">未检测到 apptainer / singularity</span>}
                                    <button
                                        type="button"
                                        onClick={() => updateWindow(win.key, { apptainerAdding: true })}
                                        className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                    >＋ 添加</button>
                                    <button
                                        type="button"
                                        onClick={recheckAllApptainer}
                                        className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                    >重新检测</button>
                                </div>
                                {win.apptainerAdding && (
                                    <div className="flex flex-wrap items-center gap-1">
                                        <input
                                            autoFocus
                                            value={win.apptainerNewPath || ''}
                                            onChange={(e) => updateWindow(win.key, { apptainerNewPath: e.target.value })}
                                            onKeyDown={(e) => { if (e.key === 'Enter') addApptainerPath(win); }}
                                            className="siw-input w-[200px] shrink-0 font-mono"
                                            placeholder="apptainer / singularity 或绝对路径"
                                        />
                                        <button type="button" onClick={() => addApptainerPath(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                        <button type="button" onClick={() => updateWindow(win.key, { apptainerAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666]">镜像</span>
                            <select
                                value={ac.image || ''}
                                onChange={(e) => patchAc(win.key, 'image', e.target.value)}
                                className="siw-input flex-1 min-w-0 w-auto"
                            >
                                <option value="">{sifData?.loading ? '读取镜像中...' : '选择 SIF 镜像'}</option>
                                {ac.image && !apptainerImages.includes(ac.image) && (
                                    <option value={ac.image}>{ac.image.split('/').pop() || ac.image}</option>
                                )}
                                {apptainerImages.map((img) => (
                                    <option key={img} value={img}>{img.split('/').pop() || img}</option>
                                ))}
                            </select>
                            <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                {apptainerImages.length ? `${apptainerImages.length} 个镜像` : '未检测到镜像'}
                            </span>
                            <button
                                type="button"
                                onClick={() => scanConda('sif')}
                                className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                            >刷新</button>
                            <button
                                type="button"
                                onClick={() => updateWindow(win.key, { sifAdding: true })}
                                className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                            >＋ 目录</button>
                        </div>
                        {win.sifAdding && (
                            <div className="flex flex-wrap items-center gap-1 pl-[90px]">
                                <input
                                    autoFocus
                                    value={win.sifNewPath || ''}
                                    onChange={(e) => updateWindow(win.key, { sifNewPath: e.target.value })}
                                    onKeyDown={(e) => { if (e.key === 'Enter') addSifDir(win); }}
                                    className="siw-input w-[220px] shrink-0 font-mono"
                                    placeholder="SIF 镜像目录，如 /opt/images"
                                />
                                <button type="button" onClick={() => addSifDir(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                <button type="button" onClick={() => updateWindow(win.key, { sifAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                            </div>
                        )}
                    </div>
                )}
                {d.activation_type === 'docker' && (
                    <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                        <div className="flex items-start gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666] pt-1">Docker 地址</span>
                            <div className="flex-1 min-w-0 flex flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-1">
                                    {dockerPaths.map((path) => {
                                        const selected = dockerDisplayRoot === path;
                                        const st = dockerPathStatus[path]
                                            || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                        const removable = (dockerConfig?.extra || []).includes(path);
                                        return (
                                            <div
                                                key={path}
                                                role="button"
                                                tabIndex={0}
                                                onClick={() => {
                                                    patchAc(win.key, 'docker_root', path);
                                                    patchAc(win.key, 'docker', path);
                                                    patchAc(win.key, 'image', '');
                                                }}
                                                title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                            >
                                                <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                    {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                </span>
                                                {removable && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); removeDockerPath(win, path); }}
                                                        className="opacity-0 group-hover:opacity-100 text-[12px] text-[#b03030] shrink-0"
                                                        title="删除此地址"
                                                    >×</button>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {dockerPaths.length === 0 && <span className="shrink-0 text-[11px] text-[#999] whitespace-nowrap">未检测到 docker</span>}
                                    <button
                                        type="button"
                                        onClick={() => updateWindow(win.key, { dockerAdding: true })}
                                        className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                    >＋ 添加</button>
                                    <button
                                        type="button"
                                        onClick={() => recheckDockerPath(dockerDisplayRoot, win)}
                                        className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                    >重新检测</button>
                                </div>
                                {win.dockerAdding && (
                                    <div className="flex flex-wrap items-center gap-1">
                                        <input
                                            autoFocus
                                            value={dockerNewPath}
                                            onChange={(e) => setDockerNewPath(e.target.value)}
                                            onKeyDown={(e) => { if (e.key === 'Enter') addDockerPath(win); }}
                                            className="siw-input w-[180px] shrink-0 font-mono"
                                            placeholder="添加 docker 路径"
                                        />
                                        <button type="button" onClick={() => addDockerPath(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                        <button type="button" onClick={() => updateWindow(win.key, { dockerAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-[104px] shrink-0 text-[12px] text-[#666]">镜像</span>
                            <select
                                value={ac.image || ''}
                                onChange={(e) => {
                                    patchAc(win.key, 'image', e.target.value);
                                    updateWindow(win.key, { dockerImageMessage: '' });
                                }}
                                className="siw-input flex-1 min-w-0 w-auto"
                                disabled={dockerLoading || !dockerPaths.length}
                            >
                                <option value="">{dockerLoading ? '读取镜像中...' : '选择 Docker 镜像'}</option>
                                {dockerImages.map((img) => (
                                    <option key={`${img.name}:${img.version}:${img.build || ''}`} value={`${img.name}:${img.version}`}>
                                        {img.name}:{img.version}
                                    </option>
                                ))}
                            </select>
                            <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                {dockerLoading ? '检测中...' : (dockerImages.length ? `${dockerImages.length} 个镜像` : '未检测到镜像')}
                            </span>
                        </div>
                        {win.dockerImageMessage && (
                            <div className="text-[11px] text-[#b03030] break-all">{win.dockerImageMessage}</div>
                        )}
                    </div>
                )}

                {(d.activation_type === 'docker' || d.activation_type === 'apptainer') && (
                    <>
                        <label className="text-[12px] text-[#666]">容器挂载路径</label>
                        <input
                            value={((Array.isArray(ac.container_mounts) ? ac.container_mounts : String(ac.container_mounts || '').split(',')).filter(Boolean).length
                                ? (Array.isArray(ac.container_mounts) ? ac.container_mounts : String(ac.container_mounts || '').split(','))
                                : ['/data']).filter(Boolean).join(', ')}
                            onChange={(e) => patchAc(win.key, 'container_mounts', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
                            className="siw-input font-mono"
                            placeholder="/data, /work"
                        />
                    </>
                )}
            </div>
        </div>
    );
}
