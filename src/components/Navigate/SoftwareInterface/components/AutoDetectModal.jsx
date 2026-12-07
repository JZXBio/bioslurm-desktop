// src/components/Navigate/SoftwareInterface/components/AutoDetectModal.jsx
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

export default function AutoDetectModal({
    root,
    registerOpen,
    registerMinimized,
    registerCloseConfirm,
    setRegisterCloseConfirm,
    registerSection,
    setRegisterSection,
    engineDetect,
    runDefaultEngineDetect,
    deepDetect,
    setDeepDetect,
    deepFlow,
    setDeepFlow,
    deepCommands,
    setDeepCommands,
    deepCheckHelp,
    setDeepCheckHelp,
    deepSkipExisting,
    setDeepSkipExisting,
    deepEnvironments,
    deepChecked,
    setDeepChecked,
    setDeepSubSelected,
    deepSubCount,
    deepEnvStatus,
    openDeepEnvPopup,
    setDeepEnvPopup,
    helpOnlyDetect,
    helpMissingSoftware,
    helpOnlySelected,
    setHelpOnlySelected,
    runHelpOnlyDetect,
    runDeepDetect,
    requestCloseRegister,
    confirmCloseRegister,
    otherDetectionRunning,
    setRegisterMinimized,
    openFlowPicker,
    activationDetail,
}) {
    const { t } = useTranslation();
    const passedPrefix = t('softwareInterfaceDetect.passed', { detail: '\u0000' }).split('\u0000')[0];
    const failedPrefix = t('softwareInterfaceDetect.failedDetail', { detail: '\u0000' }).split('\u0000')[0];
    const helpNotFoundText = t('softwareInterfaceEditor.helpNotFound');
    const statusLabel = (status) => ({
        added: t('autoDetect.added'),
        failed: t('autoDetect.failed'),
        notFound: t('autoDetect.notFound'),
        notWritten: t('statusCodes.autoNotWritten'),
        exists: t('statusCodes.autoExists'),
    }[status] || status || '-');
    const statusClass = (status) => (['added', 'exists'].includes(status) ? 'text-[#2f7d4a]' : ['failed', 'notFound'].includes(status) ? 'text-[#b03030]' : 'text-[#888]');
    if (!registerOpen || registerMinimized || !root) return null;
    return createPortal(
        <div
            className="absolute inset-0 z-[2147483604] bg-black/35 flex items-center justify-center p-4"
        >
            <div className="w-[720px] max-w-full h-[560px] max-h-[88%] bg-white rounded-lg shadow-2xl flex flex-col overflow-hidden">
                <div className="h-10 px-3 flex items-center justify-between border-b border-[#e0e0e0] bg-[#f7f7f7] flex-shrink-0">
                    <span className="text-[13px] font-semibold text-[#333]">{t('autoDetect.title')}</span>
                    <div className="flex items-center gap-1">
                        <button type="button" onClick={() => { setDeepEnvPopup(null); setRegisterMinimized(true); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#666]" title={t('autoDetect.minimize')}>
                            <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                        </button>
                        <button type="button" onClick={requestCloseRegister} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#666]" title={t('autoDetect.close')}>✕</button>
                    </div>
                </div>

                <div className="flex flex-1 min-h-0">
                    <div className="w-[150px] flex-shrink-0 border-r border-[#e6e6e6] bg-[#fafafa] p-2 flex flex-col gap-1">
                        {[
                            ['engine', t('autoDetect.engineDetect')],
                            ['deep', t('autoDetect.envDetect')],
                            ['help', t('autoDetect.helpOnly')],
                        ].map(([id, label]) => (
                            <button
                                key={id}
                                type="button"
                                onClick={() => setRegisterSection(id)}
                                className={`w-full text-left px-2.5 py-2 rounded text-[12px] transition-colors flex items-center justify-between gap-1 ${registerSection === id ? 'bg-[#e8f1fb] text-[#2f6fae] font-medium' : 'text-[#666] hover:bg-[#f0f0f0]'}`}
                            >
                                <span className="truncate">{label}</span>
                                {(id === 'engine' ? engineDetect.loading : id === 'deep' ? deepDetect.loading : helpOnlyDetect.loading) && (
                                    <span className="shrink-0 text-[10px] text-[#4a90d9]">
                                        {(id === 'deep' && deepDetect.stopping) || (id === 'help' && helpOnlyDetect.stopping) ? t('autoDetect.stopping') : t('autoDetect.running')}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>

                    <div className="flex-1 min-w-0 min-h-0 overflow-y-auto thin-scrollbar p-3 flex flex-col gap-2">
                        {registerSection === 'deep' ? (
                            <div className="flex flex-col gap-3">
                                <div className="flex items-center gap-2">
                                    {deepFlow ? (
                                        <span className="px-1 py-1.5 text-[12px] text-[#666]">{t('autoDetect.flowSelected')}</span>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => openFlowPicker('deep')}
                                            className="px-3 py-1.5 rounded border border-[#4a90d9] bg-[#4a90d9] text-white text-[12px] hover:bg-[#3a7bc8] hover:border-[#3a7bc8]"
                                        >{t('autoDetect.chooseFlow')}</button>
                                    )}
                                    {deepFlow && (
                                        <div className="relative inline-flex items-center gap-2 max-w-full pl-2.5 pr-7 py-1.5 rounded border border-[#e0e0e0] bg-[#f4f8fc] min-w-[180px]">
                                            <span className="min-w-0 truncate text-[12px] text-[#333]" title={deepFlow.name}>{deepFlow.name}</span>
                                            <span className={`ml-auto shrink-0 px-1.5 py-0.5 rounded border text-[10px] leading-none ${deepFlow.record?.command_type === 'flow' || Array.isArray(deepFlow.record?.content_json?.nodes) ? 'bg-[#f3e8ff] border-[#e9d5ff] text-[#7c3aed]' : 'bg-[#e8f7ee] border-[#c8e6d3] text-[#2f7d4a]'}`}>
                                                {deepFlow.record?.command_type === 'flow' || Array.isArray(deepFlow.record?.content_json?.nodes) ? 'flow' : 'unit'}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => { setDeepFlow(null); setDeepCommands([]); setDeepChecked({}); setDeepSubSelected({}); setDeepEnvPopup(null); setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null }); }}
                                                className="absolute top-0.5 right-0.5 w-4 h-4 flex items-center justify-center rounded text-[#999] hover:text-[#b03030] hover:bg-[#fdecec]"
                                                title={t('autoDetect.clear')}
                                            >✕</button>
                                        </div>
                                    )}
                                </div>

                                {deepFlow && (
                                    <>
                                        <div className="border border-[#e0e0e0] rounded p-2">
                                            <div className="text-[11px] text-[#888] mb-1.5">{t('autoDetect.mainCommands')}</div>
                                            <div className="flex flex-wrap gap-1 max-h-[120px] overflow-y-auto thin-scrollbar">
                                                {deepCommands.length === 0 ? (
                                                    <span className="text-[11px] text-[#b03030]">{deepFlow.commands.length ? t('autoDetect.removedAll') : t('autoDetect.noMain')}</span>
                                                ) : deepCommands.map((command) => (
                                                    <span key={command} className="relative inline-flex items-center pl-1.5 pr-4 py-0.5 rounded bg-[#f3f6f9] border border-[#e0e8ef] text-[11px] font-mono text-[#444]">
                                                        {command}
                                                        <button
                                                            type="button"
                                                            onClick={() => setDeepCommands((prev) => prev.filter((item) => item !== command))}
                                                            className="absolute top-0.5 right-0.5 w-3 h-3 flex items-center justify-center rounded text-[9px] leading-none text-[#999] hover:text-[#b03030] hover:bg-[#fdecec]"
                                                            title={t('autoDetect.remove')}
                                                        >✕</button>
                                                    </span>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="border border-[#e0e0e0] rounded p-2">
                                            <div className="text-[11px] text-[#888] mb-1.5">{t('autoDetect.detectEnv')}</div>
                                            <div className="grid grid-cols-2 gap-1.5">
                                                {deepEnvironments.map((env) => (
                                                    <div key={env.key} className={`flex items-center gap-2 px-2 py-1.5 rounded border text-[12px] ${env.ready ? 'border-[#e0e0e0] bg-white text-[#333]' : 'border-[#eee] bg-[#f7f7f7] text-[#aaa]'}`}>
                                                        <input
                                                            type="checkbox"
                                                            checked={deepChecked[env.key] !== false}
                                                            disabled={!env.ready}
                                                            onChange={(e) => setDeepChecked((prev) => ({ ...prev, [env.key]: e.target.checked }))}
                                                        />
                                                        <button type="button" onClick={(e) => openDeepEnvPopup(env, e)} className="flex-1 min-w-0 text-left truncate hover:text-[#2f6fae]">
                                                            {env.label} <span className="text-[10px] text-[#999]">({deepSubCount(env.key).selected}/{deepSubCount(env.key).total})</span>
                                                        </button>
                                                        <span className={`shrink-0 text-[10px] ${deepEnvStatus(env).cls}`}>{deepEnvStatus(env).label}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-4 self-start px-1 py-1 text-[11px] text-[#555] select-none">
                                            <label className="flex items-center gap-1.5 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={deepSkipExisting}
                                                    onChange={(e) => setDeepSkipExisting(e.target.checked)}
                                                />
                                                {t('autoDetect.skipExisting')}
                                            </label>
                                            <label className="flex items-center gap-1.5 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={deepCheckHelp}
                                                    onChange={(e) => setDeepCheckHelp(e.target.checked)}
                                                />
                                                {t('autoDetect.detectHelp')}
                                            </label>
                                        </div>
                                    </>
                                )}

                                {deepDetect.progress && (
                                    <div className="text-[11px] text-[#666]">
                                        {deepDetect.loading ? t('autoDetect.detecting') : t('autoDetect.progress')}：{t('autoDetect.progressLine', { done: deepDetect.progress.done, total: deepDetect.progress.total, found: deepDetect.progress.found || 0, saved: deepDetect.progress.saved || 0 })}
                                    </div>
                                )}
                                {deepDetect.logs.length > 0 && (
                                    <div className="h-[190px] overflow-y-auto thin-scrollbar rounded border border-[#2d2d2d] bg-[#1f1f1f] p-2 font-mono text-[10px] leading-5 text-[#c9d6e3]">
                                        {deepDetect.logs.map((line, index) => (
                                            <div key={`${index}_${line}`} className={line.includes(passedPrefix) ? 'text-[#8fd19e]' : line.includes(failedPrefix) ? 'text-[#e6a8a8]' : 'text-[#c9d6e3]'}>{line}</div>
                                        ))}
                                    </div>
                                )}
                                {deepDetect.error && <div className="text-[11px] text-[#b03030]">{deepDetect.error}</div>}
                                {deepDetect.note && <div className="text-[11px] text-[#888]">{deepDetect.note}</div>}
                            </div>
                        ) : registerSection === 'help' ? (
                            <div className="flex flex-col gap-2">
                                <div className="text-[11px] text-[#888]">{t('autoDetect.helpIncomplete')}</div>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setHelpOnlySelected({})}
                                        className="text-[11px] text-[#4a90d9] hover:underline"
                                    >{t('autoDetect.selectAll')}</button>
                                    <button
                                        type="button"
                                        onClick={() => setHelpOnlySelected(Object.fromEntries(helpMissingSoftware.map((record) => [record.id, false])))}
                                        className="text-[11px] text-[#999] hover:text-[#333]"
                                    >{t('autoDetect.clear')}</button>
                                    <span className="ml-auto text-[10px] text-[#999]">
                                        {helpMissingSoftware.filter((record) => helpOnlySelected[record.id] !== false).length}/{helpMissingSoftware.length}
                                    </span>
                                </div>
                                <div className="max-h-[230px] overflow-y-auto thin-scrollbar border border-[#e0e0e0] rounded divide-y divide-[#f0f0f0]">
                                    {helpMissingSoftware.length === 0 ? (
                                        <div className="py-6 text-center text-[11px] text-[#999]">{t('autoDetect.allHelpComplete')}</div>
                                    ) : helpMissingSoftware.map((record) => (
                                        <label key={record.id} className="flex items-center gap-2 px-2.5 py-2 text-[11px] hover:bg-[#f7fbff] cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={helpOnlySelected[record.id] !== false}
                                                onChange={(e) => setHelpOnlySelected((prev) => ({ ...prev, [record.id]: e.target.checked }))}
                                            />
                                            <span className="font-medium text-[#333] truncate">{record.name || t('autoDetect.untitled')}</span>
                                            <span className="ml-auto shrink-0 text-[#999] truncate max-w-[180px]" title={activationDetail(record)}>{activationDetail(record)}</span>
                                            <span className="shrink-0 text-[#999] font-mono">{record.version || t('autoDetect.unknown')}</span>
                                        </label>
                                    ))}
                                </div>
                                {helpOnlyDetect.progress && (
                                    <div className="text-[11px] text-[#666]">
                                        {helpOnlyDetect.loading ? t('autoDetect.detecting') : t('autoDetect.helpDone')}：{t('autoDetect.progressHelp', { done: helpOnlyDetect.progress.done, total: helpOnlyDetect.progress.total, found: helpOnlyDetect.progress.found || 0 })}
                                    </div>
                                )}
                                {helpOnlyDetect.logs.length > 0 && (
                                    <div className="h-[140px] overflow-y-auto thin-scrollbar rounded border border-[#2d2d2d] bg-[#1f1f1f] p-2 font-mono text-[10px] leading-5 text-[#c9d6e3]">
                                        {helpOnlyDetect.logs.map((line, index) => (
                                            <div key={`${index}_${line}`} className={line.includes(helpNotFoundText) ? 'text-[#e6a8a8]' : 'text-[#c9d6e3]'}>{line}</div>
                                        ))}
                                    </div>
                                )}
                                {helpOnlyDetect.error && <div className="text-[11px] text-[#b03030]">{helpOnlyDetect.error}</div>}
                                {helpOnlyDetect.note && <div className="text-[11px] text-[#888]">{helpOnlyDetect.note}</div>}
                            </div>
                        ) : registerSection === 'engine' ? (
                            <div className="flex flex-col gap-2">
                                <div className="text-[11px] text-[#888]">{t('autoDetect.helpOnlyDesc')}</div>
                                {engineDetect.error && <div className="text-[11px] text-[#b03030]">{engineDetect.error}</div>}
                                {engineDetect.loading ? (
                                    <div className="py-10 text-center text-[12px] text-[#777]">{t('autoDetect.detectingEllipsis')}</div>
                                ) : engineDetect.engines.length === 0 ? (
                                    <div className="py-10 text-center text-[12px] text-[#999]">{t('autoDetect.clickStart')}</div>
                                ) : (
                                    <div className="border border-[#e0e0e0] rounded overflow-hidden">
                                        <div className="grid grid-cols-[70px_120px_1fr_100px_80px_70px] bg-[#f5f5f5] px-2 py-1.5 text-[11px] text-[#666] border-b border-[#e0e0e0]">
                                            <span>{t('autoDetect.engine')}</span><span>{t('autoDetect.command')}</span><span>{t('autoDetect.path')}</span><span>{t('autoDetect.version')}</span><span>{t('autoDetect.help')}</span><span>{t('autoDetect.status')}</span>
                                        </div>
                                        {engineDetect.engines.map((engine) => (
                                            <div key={engine.id} className="grid grid-cols-[70px_120px_1fr_100px_80px_70px] items-center px-2 py-2 border-b border-[#f0f0f0] last:border-b-0 text-[11px]">
                                                <span className="font-medium text-[#333]">{engine.label}</span>
                                                <span className={`font-mono truncate ${engine.found ? 'text-[#2f7d4a]' : 'text-[#aaa]'}`} title={engine.command}>{engine.found ? engine.command : t('autoDetect.notFound')}</span>
                                                <span className="font-mono text-[#555] truncate" title={engine.path}>{engine.path || '-'}</span>
                                                <span className="font-mono text-[#555] truncate" title={engine.version}>{engine.version || '-'}</span>
                                                <span className="font-mono text-[#555] truncate" title={(engine.help_commands || []).join(' ')}>{(engine.help_commands || []).join(' ') || '-'}</span>
                                                <span className={`truncate ${statusClass(engine.status)}`}>{statusLabel(engine.status)}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {engineDetect.note && <div className="text-[11px] text-[#2f7d4a]">{engineDetect.note}</div>}
                            </div>
                        ) : null}
                    </div>
                </div>

                <div className="px-3 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center justify-end gap-2 flex-shrink-0">
                    <button type="button" onClick={requestCloseRegister} className="px-3 py-1.5 rounded border border-[#c8c8c8] bg-white text-[12px] text-[#555]">{t('autoDetect.cancel')}</button>
                    <button
                        type="button"
                        onClick={() => {
                            if (otherDetectionRunning) return;
                            if (registerSection === 'deep') runDeepDetect();
                            else if (registerSection === 'help') runHelpOnlyDetect();
                            else runDefaultEngineDetect();
                        }}
                        disabled={otherDetectionRunning || (registerSection === 'engine' && engineDetect.loading) || (registerSection === 'deep' && deepDetect.stopping) || (registerSection === 'help' && helpOnlyDetect.stopping)}
                        className="px-3 py-1.5 rounded bg-[#4a90d9] text-white text-[12px] disabled:opacity-50"
                    >{otherDetectionRunning
                        ? t('autoDetect.inProgress')
                        : registerSection === 'engine' && engineDetect.loading
                            ? t('autoDetect.detectingEllipsis')
                            : registerSection === 'deep' && deepDetect.loading
                                ? (deepDetect.stopping ? t('autoDetect.stopping') : t('autoDetect.terminate'))
                                : registerSection === 'help' && helpOnlyDetect.loading
                                    ? (helpOnlyDetect.stopping ? t('autoDetect.stopping') : t('autoDetect.terminate'))
                                    : t('autoDetect.autoDetect')}</button>
                </div>
            </div>
            {registerCloseConfirm && (
                <div className="absolute inset-0 z-[30] bg-black/40 flex items-center justify-center p-4">
                    <div className="w-[360px] bg-white rounded-lg shadow-2xl p-4">
                        <div className="text-[13px] font-semibold text-[#333]">{t('autoDetect.confirmTitle')}</div>
                        <div className="mt-2 text-[12px] text-[#666] leading-5">{t('autoDetect.confirmMessage')}</div>
                        <div className="mt-4 flex items-center justify-end gap-2">
                            <button type="button" onClick={() => setRegisterCloseConfirm(false)} className="px-3 py-1.5 rounded border border-[#c8c8c8] bg-white text-[12px] text-[#555]">{t('autoDetect.continueDetect')}</button>
                            <button type="button" onClick={confirmCloseRegister} className="px-3 py-1.5 rounded bg-[#d9534f] text-white text-[12px]">{t('autoDetect.terminateClose')}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>,
        root
    );
}
