// src/components/Transfer/PanelBody.jsx
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import FilePane from './FilePane';
import TransferQueue from './TransferQueue';

const QUEUE_WIDTH = 320;

function PanelBody({
    // 本地
    localPath,
    localFiles,
    localLoading,
    localSelected,
    localDrives,
    localShortcuts,
    localEditingNew,
    renamingLocalId,
    setRenamingLocalId,
    localPaneRef,
    onLocalSelect,
    onLocalPickDrive,       
    onLocalNavigate,
    onLocalBack,
    onLocalRefresh,
    onLocalNewFolder,
    onLocalCommitNew,
    onLocalCancelNew,
    onLocalRename,
    onLocalDelete,
    onUpload,
    onLocalPaneMouseDown,

    // 远程
    remotePath,
    remoteFiles,
    remoteLoading,
    remoteSelected,
    remoteHomeDir,
    remoteShortcuts,
    remoteEditingNew,
    renamingRemoteId,
    setRenamingRemoteId,
    remotePaneRef,
    onRemoteSelect,
    onRemotePickDrive,     
    onRemoteNavigate,
    onRemoteBack,
    onRemoteRefresh,
    onRemoteNewFolder,
    onRemoteCommitNew,
    onRemoteCancelNew,
    onRemoteRename,
    onRemoteDelete,
    onDownload,
    onRemotePaneMouseDown,
    sshConnected,
    server,

    // 激活面板
    onActivateLocalPane,
    onActivateRemotePane,

    // 队列
    queueOpen,
    panesCollapsed,
    totalTaskCount,
    activeTaskCount,
    onCloseQueue,
}) {
    const { t } = useTranslation();
    const effectiveCollapsed = panesCollapsed && queueOpen;

    return (
        <div className="flex-1 flex overflow-hidden min-h-0">
            <div className="flex-1 flex overflow-hidden min-h-0 p-1.5 gap-1.5 min-w-0">
                {/* 本地列 */}
                {!effectiveCollapsed && (
                    <div className="flex-1 flex flex-col min-w-0 gap-1">
                        <div
                            className="flex items-center gap-1.5 px-1 flex-shrink-0"
                            style={{ height: '20px' }}
                        >
                            <span className="text-sm">💻</span>
                            <span className="text-xs font-semibold text-gray-300">
                                {t('transferFilePane.localHost')}
                            </span>
                            {localSelected.length > 0 && (
                                <span className="text-xs text-[#4a90d9]">
                                    {t('transferFilePane.selectedCount', { count: localSelected.length })}
                                </span>
                            )}
                        </div>

                        <div
                            ref={localPaneRef}
                            tabIndex={0}
                            className="flex-1 flex flex-col overflow-hidden min-h-0 outline-none"
                            onMouseDown={onLocalPaneMouseDown}
                        >
                            <FilePane
                                files={localFiles}
                                currentPath={localPath}
                                loading={localLoading}
                                selectedFiles={localSelected}
                                onSelectFiles={onLocalSelect}
                                onPickDrive={onLocalPickDrive} 
                                onNavigate={onLocalNavigate}
                                onBack={onLocalBack}
                                onRefresh={onLocalRefresh}
                                onNewFolder={onLocalNewFolder}
                                drives={localDrives}
                                shortcuts={localShortcuts}
                                homeDir={
                                    localShortcuts.find((s) => s.key === 'home')?.path || ''
                                }
                                editingNew={localEditingNew}
                                onCommitNew={onLocalCommitNew}
                                onCancelNew={onLocalCancelNew}
                                onRenameRequest={onLocalRename}
                                onDeleteRequest={onLocalDelete}
                                renamingId={renamingLocalId}
                                setRenamingId={setRenamingLocalId}
                                transferLabel={t('transferFilePane.upload')}
                                transferDisabled={
                                    localSelected.length === 0 || !localPath
                                }
                                onTransfer={onUpload}
                                buttonAlign="end"
                                compact={false}
                                onActivatePane={onActivateLocalPane}
                            />
                        </div>
                    </div>
                )}

                {/* 远程列 */}
                {!effectiveCollapsed && (
                    <div className="flex-1 flex flex-col min-w-0 gap-1">
                        <div
                            className="flex items-center gap-1.5 px-1 flex-shrink-0"
                            style={{ height: '20px' }}
                        >
                            <span className="text-sm">🖥️</span>
                            <span className="text-xs font-semibold text-gray-300">
                                {server
                                    ? t('transferFilePane.remoteWithUser', { user: server.username, host: server.host })
                                    : t('transferFilePane.remoteHost')}
                            </span>
                            {remoteSelected.length > 0 && (
                                <span className="text-xs text-[#4a90d9]">
                                    {t('transferFilePane.selectedCount', { count: remoteSelected.length })}
                                </span>
                            )}
                        </div>

                        <div
                            ref={remotePaneRef}
                            tabIndex={0}
                            className="flex-1 flex flex-col overflow-hidden min-h-0 outline-none"
                            onMouseDown={onRemotePaneMouseDown}
                        >
                            <FilePane
                                files={remoteFiles}
                                currentPath={remotePath}
                                loading={remoteLoading}
                                selectedFiles={remoteSelected}
                                onSelectFiles={onRemoteSelect}
                                onPickDrive={onRemotePickDrive} 
                                onNavigate={onRemoteNavigate}
                                onBack={onRemoteBack}
                                onRefresh={onRemoteRefresh}
                                onNewFolder={onRemoteNewFolder}
                                drives={
                                    remoteHomeDir ? [{ name: '/', path: '/' }] : []
                                }
                                shortcuts={remoteShortcuts}
                                homeDir={remoteHomeDir}
                                disabled={!sshConnected}
                                editingNew={remoteEditingNew}
                                onCommitNew={onRemoteCommitNew}
                                onCancelNew={onRemoteCancelNew}
                                onRenameRequest={onRemoteRename}
                                onDeleteRequest={onRemoteDelete}
                                renamingId={renamingRemoteId}
                                setRenamingId={setRenamingRemoteId}
                                transferLabel={t('transferFilePane.download')}
                                transferDisabled={
                                    remoteSelected.length === 0 || !sshConnected
                                }
                                onTransfer={onDownload}
                                buttonAlign="start"
                                compact={false}
                                onActivatePane={onActivateRemotePane}
                            />
                        </div>
                    </div>
                )}

                {/* 队列列 */}
                {queueOpen && (
                    <div
                        className={
                            effectiveCollapsed
                                ? 'flex-1 flex flex-col min-w-0 gap-1'
                                : 'flex-shrink-0 flex flex-col min-w-0 gap-1'
                        }
                        style={
                            effectiveCollapsed
                                ? undefined
                                : { width: `${QUEUE_WIDTH}px` }
                        }
                    >
                        <div
                            className="flex items-center gap-1.5 px-1 flex-shrink-0"
                            style={{ height: '20px' }}
                        >
                            <span className="text-sm flex items-center">
                                <svg viewBox="0 0 1024 1024" className="w-3.5 h-3.5" aria-hidden="true">
                                    <path d="M64 430.72h896v160H64v-160z m0 224.64v160.768h661.12c129.216 0 234.88-28.608 234.88-157.76v-3.008H64z m0-447.552h896V366.08H64V207.808z" fill="#159EE2" />
                                    <path d="M64 655.36v160.768h661.12c129.216 0 234.88-28.608 234.88-157.76v-3.008H64z" fill="#159EE2" opacity="0.75" />
                                    <path d="M64 430.72h896v160H64v-160z m0-222.912h896V366.08H64V207.808z" fill="#159EE2" />
                                </svg>
                            </span>
                            <span className="text-xs font-semibold text-gray-300">
                                {t('transferFilePane.queue')}
                            </span>
                            {totalTaskCount > 0 && (
                                <span className="text-xs text-gray-500">
                                    {t('transferFilePane.totalItems', { count: totalTaskCount })}
                                </span>
                            )}
                            {activeTaskCount > 0 && (
                                <span className="text-xs text-blue-400">
                                    {t('transferFilePane.activeCount', { count: activeTaskCount })}
                                </span>
                            )}
                        </div>

                        <div
                            className="flex-1 flex flex-col overflow-hidden min-h-0
                                       rounded-lg border border-[#3d3d3d] bg-[#232326]"
                        >
                            <TransferQueue
                                onClose={onCloseQueue}
                                showClose={true}
                            />
                        </div>

                        <div
                            className="flex-shrink-0"
                            style={{ height: '30px' }}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}

export default memo(PanelBody);