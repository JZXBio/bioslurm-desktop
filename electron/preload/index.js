// electron/preload/index.js
const { contextBridge, ipcRenderer, webUtils, clipboard } = require('electron');

// ============================================================
// 统一订阅辅助：返回取消函数，避免 removeAllListeners 误伤
// ============================================================
function makeOn(channel) {
    return (callback) => {
        const listener = (event, data) => callback(data);
        ipcRenderer.on(channel, listener);
        return () => {
            try { ipcRenderer.removeListener(channel, listener); } catch (_) {}
        };
    };
}

function makeOnDynamic(channelPrefix) {
    return (suffix, callback) => {
        const channel = `${channelPrefix}${suffix}`;
        const listener = (event, data) => callback(data);
        ipcRenderer.on(channel, listener);
        return () => {
            try { ipcRenderer.removeListener(channel, listener); } catch (_) {}
        };
    };
}

contextBridge.exposeInMainWorld('electronAPI', {
    // ============================================================
    // 拖拽文件路径解析（Electron 28+）
    // ============================================================
    getPathForFile: (file) => {
        try {
            return webUtils.getPathForFile(file);
        } catch (e) {
            console.warn('[preload] getPathForFile 失败:', e.message);
            return '';
        }
    },

    // ============================================================
    // 窗口控制
    // ============================================================
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    getWindowState: () => ipcRenderer.invoke('window:get-state'),
    getWindowLogPath: () => ipcRenderer.invoke('window:get-log-path'),
    windowLogEvent: (label, extra) => ipcRenderer.invoke('window:log-event', label, extra),
    onWindowStateChange: (callback) => {
        const listener = (_event, data) => {
            try { callback(data); } catch { /* ignore */ }
        };
        ipcRenderer.on('window:state-change', listener);
        return () => ipcRenderer.removeListener('window:state-change', listener);
    },
    platform: process.platform,

    // ============================================================
    // 系统剪贴板
    // ============================================================
    clipboardReadText: () => ipcRenderer.invoke('clipboard:read-text'),
    clipboardReadTextSync: () => {
        try { return clipboard.readText() || ''; } catch (_) { return ''; }
    },
    clipboardWriteText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
    clipboardHasText: () => ipcRenderer.invoke('clipboard:has-text'),

    // ============================================================
    // SSH 操作
    // ============================================================
    sshConnect: (config) => ipcRenderer.invoke('ssh:connect', config),
    sshDisconnect: () => ipcRenderer.invoke('ssh:disconnect'),
    sshIsConnected: () => ipcRenderer.invoke('ssh:is-connected'),

    sshExec: (command, stdin, options) => ipcRenderer.invoke('ssh:exec', command, stdin, options),
    sshListFiles: (path, options) => ipcRenderer.invoke('ssh:list-files', path, options),
    sshGetFileSizes: (paths) => ipcRenderer.invoke('ssh:get-file-sizes', paths),
    sshReadLink: (path) => ipcRenderer.invoke('ssh:read-link', path),
    sshGetSysInfoCached: () => ipcRenderer.invoke('ssh:get-sysinfo-cached'),
    sshGetSysInfo: () => ipcRenderer.invoke('ssh:get-sysinfo'),
    sshGetAgentMode: () => ipcRenderer.invoke('ssh:get-agent-mode'),
    sshGetAgentSwitchState: () => ipcRenderer.invoke('ssh:get-agent-switch-state'),
    sshRetryAgent: () => ipcRenderer.invoke('ssh:retry-agent'),
    sshSwitchToExec: () => ipcRenderer.invoke('ssh:switch-to-exec'),
    sshCancelAgentSwitch: () => ipcRenderer.invoke('ssh:cancel-agent-switch'),

    // 1.2.0: read-only import from ~/.ssh/config
    sshConfigList: (filePath) => ipcRenderer.invoke('ssh:config:list', filePath),
    sshConfigResolve: (alias, filePath) => ipcRenderer.invoke('ssh:config:resolve', alias, filePath),
    sshXshList: (filePath) => ipcRenderer.invoke('ssh:xsh:list', filePath),

    // 1.2.0: local / remote / dynamic (SOCKS5) port forwarding
    sshForwardList: () => ipcRenderer.invoke('ssh:forward:list'),
    sshForwardStart: (rule) => ipcRenderer.invoke('ssh:forward:start', rule),
    sshForwardStop: (id) => ipcRenderer.invoke('ssh:forward:stop', id),
    sshForwardStopAll: () => ipcRenderer.invoke('ssh:forward:stop-all'),

    // 1.2.0: keyboard-interactive / OTP prompts
    sshKeyboardInteractiveRespond: (requestId, answers) =>
        ipcRenderer.invoke('ssh:keyboard-interactive-respond', requestId, answers),
    sshKeyboardInteractiveCancel: (requestId) =>
        ipcRenderer.invoke('ssh:keyboard-interactive-cancel', requestId),
    onKeyboardInteractive: makeOn('ssh:keyboard-interactive'),
    offKeyboardInteractive: () => ipcRenderer.removeAllListeners('ssh:keyboard-interactive'),
    onKeyboardInteractiveDone: makeOn('ssh:keyboard-interactive-done'),
    offKeyboardInteractiveDone: () => ipcRenderer.removeAllListeners('ssh:keyboard-interactive-done'),

    sshExecBackground: (command) => ipcRenderer.invoke('ssh:exec-background', command),
    sshCheckProcess: (pid) => ipcRenderer.invoke('ssh:check-process', pid),
    sshKillProcess: (pid) => ipcRenderer.invoke('ssh:kill-process', pid),
    sshKillExec: (execId) => ipcRenderer.invoke('ssh:kill-exec', execId),
    sshGetProcessStderr: (execId) => ipcRenderer.invoke('ssh:get-process-stderr', execId),
    sshGetProcessExitCode: (execId) => ipcRenderer.invoke('ssh:get-process-exitcode', execId),
    sshGetProcessByPid: (pid) => ipcRenderer.invoke('ssh:get-process-by-pid', pid),

    onSshConnectStep: makeOn('ssh:connect-step'),
    offSshConnectStep: () => ipcRenderer.removeAllListeners('ssh:connect-step'),

    onSshDisconnected: makeOn('ssh:disconnected'),
    onSshReconnected: makeOn('ssh:reconnected'),
    offSshReconnected: () => ipcRenderer.removeAllListeners('ssh:reconnected'),
    offSshDisconnected: () => ipcRenderer.removeAllListeners('ssh:disconnected'),

    sshGetSessionId: () => ipcRenderer.invoke('ssh:get-session-id'),
    sshGetBootId: () => ipcRenderer.invoke('ssh:get-boot-id'),

    onAgentModeChanged: makeOn('agent:mode-changed'),
    offAgentModeChanged: () => ipcRenderer.removeAllListeners('agent:mode-changed'),

    onAgentSwitchStateChanged: makeOn('agent:switch-state-changed'),
    offAgentSwitchStateChanged: () => ipcRenderer.removeAllListeners('agent:switch-state-changed'),

    onNodePrepProgress: makeOn('agent:node-prep-progress'),
    offNodePrepProgress: () => ipcRenderer.removeAllListeners('agent:node-prep-progress'),

    // ============================================================
    // 文件查看器
    // ============================================================
    fileViewerReadText: (remotePath, mode) => ipcRenderer.invoke('file-viewer:read-text', remotePath, mode),
    fileViewerReadBinary: (remotePath) => ipcRenderer.invoke('file-viewer:read-binary', remotePath),
    fileViewerReadAuto: (remotePath) => ipcRenderer.invoke('file-viewer:read-auto', remotePath),
    fileViewerStat: (remotePath) => ipcRenderer.invoke('file-viewer:stat', remotePath),

    // 大文件按区间读取（全量模式）和行数统计
    fileViewerReadRange: (remotePath, start, length) => ipcRenderer.invoke('file-viewer:read-range', remotePath, start, length),
    fileViewerCountLines: (remotePath) => ipcRenderer.invoke('file-viewer:count-lines', remotePath),

    // 🔥 新增：按行号读取（跳转到第 N 行，从该行起读 length 字节）
    fileViewerReadRangeByLine: (remotePath, lineNo, length) =>
        ipcRenderer.invoke('file-viewer:read-range-by-line', remotePath, lineNo, length),

    fileViewerCancel: (requestId) => ipcRenderer.invoke('file-viewer:cancel', requestId),
    fileViewerCancelAll: () => ipcRenderer.invoke('file-viewer:cancel-all'),

    onFileViewerProgress: makeOn('file-viewer:progress'),
    offFileViewerProgress: () => ipcRenderer.removeAllListeners('file-viewer:progress'),

    // ============================================================
    // 代码文件历史版本
    // ============================================================
    codeFileHistoryCreate: (payload) => ipcRenderer.invoke('code-file-history:create', payload),
    codeFileHistoryList: (payload) => ipcRenderer.invoke('code-file-history:list', payload),
    codeFileHistoryCount: (payload) => ipcRenderer.invoke('code-file-history:count', payload),
    codeFileHistoryGet: (id) => ipcRenderer.invoke('code-file-history:get', id),
    codeFileHistoryDelete: (id) => ipcRenderer.invoke('code-file-history:delete', id),
    codeFileHistoryClear: (payload) => ipcRenderer.invoke('code-file-history:clear', payload),

    codeLocalfileHistoryCreate: (payload) => ipcRenderer.invoke('code-localfile-history:create', payload),
    codeLocalfileHistoryList: (payload) => ipcRenderer.invoke('code-localfile-history:list', payload),
    codeLocalfileHistoryCount: (payload) => ipcRenderer.invoke('code-localfile-history:count', payload),
    codeLocalfileHistoryGet: (id) => ipcRenderer.invoke('code-localfile-history:get', id),
    codeLocalfileHistoryDelete: (id) => ipcRenderer.invoke('code-localfile-history:delete', id),
    codeLocalfileHistoryClear: (payload) => ipcRenderer.invoke('code-localfile-history:clear', payload),

    // ============================================================
    // SSH 会话管理
    // ============================================================
    sshSessionCurrent:     ()               => ipcRenderer.invoke('ssh-session:current'),
    sshSessionGet:         (id)             => ipcRenderer.invoke('ssh-session:get', id),
    sshSessionListByUser:  (uuid, limit)    => ipcRenderer.invoke('ssh-session:list-by-user', uuid, limit),
    sshSessionBootsByUser: (uuid)           => ipcRenderer.invoke('ssh-session:boots-by-user', uuid),
    sshSessionDelete:      (id)             => ipcRenderer.invoke('ssh-session:delete', id),
    sshSessionCleanup:     (keepCount)      => ipcRenderer.invoke('ssh-session:cleanup', keepCount),

    // ============================================================
    // 终端
    // ============================================================
    sshCreateShell: (terminalId, cwd, displayNumber, cols, rows, options) => ipcRenderer.invoke(
        'ssh:create-shell', terminalId, cwd, displayNumber, cols, rows, options),
    sshResizeShell: (terminalId, cols, rows) => ipcRenderer.send('ssh:resize-shell', { terminalId, cols, rows }),
    sshSendData: (terminalId, data) => ipcRenderer.send('ssh:shell-write', { terminalId, data }),
    sshCloseShell: (terminalId) => ipcRenderer.invoke('ssh:close-shell', terminalId),
    sshGetShells: () => ipcRenderer.invoke('ssh:get-shells'),
    sshCloseAllShells: () => ipcRenderer.invoke('ssh:close-all-shells'),

    onShellData: makeOnDynamic('ssh:shell-data:'),
    offShellData: (terminalId) => {
        try { ipcRenderer.removeAllListeners(`ssh:shell-data:${terminalId}`); } catch (_) {}
    },

    onShellCwdChange: makeOn('ssh:shell-cwd'),
    offShellCwdChange: () => ipcRenderer.removeAllListeners('ssh:shell-cwd'),

    onShellCommandStart: makeOn('ssh:shell-command-start'),
    offShellCommandStart: () => ipcRenderer.removeAllListeners('ssh:shell-command-start'),

    onShellCommandEnd: makeOn('ssh:shell-command-end'),
    offShellCommandEnd: () => ipcRenderer.removeAllListeners('ssh:shell-command-end'),

    onShellReady: makeOn('ssh:shell-ready'),
    offShellReady: () => ipcRenderer.removeAllListeners('ssh:shell-ready'),

    onShellReadyWithType: makeOn('ssh:shell-ready-with-type'),
    offShellReadyWithType: () => ipcRenderer.removeAllListeners('ssh:shell-ready-with-type'),

    onShellFallback: makeOn('ssh:shell-fallback'),
    offShellFallback: () => ipcRenderer.removeAllListeners('ssh:shell-fallback'),

    // ============================================================
    // 服务器
    // ============================================================
    dbGetServers: () => ipcRenderer.invoke('db:get-servers'),
    dbAddServer: (server) => ipcRenderer.invoke('db:add-server', server),
    dbUpdateServer: (id, updates) => ipcRenderer.invoke('db:update-server', id, updates),
    dbDuplicateServer: (id, overrides) => ipcRenderer.invoke('db:duplicate-server', id, overrides),
    dbDeleteServer: (id) => ipcRenderer.invoke('db:delete-server', id),

    serverUserDetectAndGetOrCreate: (serverConnectId) => ipcRenderer.invoke('server-user:detect-and-get-or-create', serverConnectId),
    serverUserDetectCurrent: () => ipcRenderer.invoke('server-user:detect-current'),
    serverUserGetOrCreate: (serverConnectId, userInfo) => ipcRenderer.invoke('server-user:get-or-create', serverConnectId, userInfo),
    serverUserGet: (userId) => ipcRenderer.invoke('server-user:get', userId),
    serverUserGetByUuid: (uuid) => ipcRenderer.invoke('server-user:get-by-uuid', uuid),
    serverUserList: (serverConnectId) => ipcRenderer.invoke('server-user:list', serverConnectId),
    serverUserUpdateLogin: (userId) => ipcRenderer.invoke('server-user:update-login', userId),
    serverUserUpdateLastConnect: (userId, serverConnectId) => ipcRenderer.invoke('server-user:update-last-connect', userId, serverConnectId),

    onUserReady: makeOn('ssh:user-ready'),
    offUserReady: () => ipcRenderer.removeAllListeners('ssh:user-ready'),

    onUserDetected: makeOn('ssh:user-detected'),
    offUserDetected: () => ipcRenderer.removeAllListeners('ssh:user-detected'),

    sshGetUserUuid: () => ipcRenderer.invoke('ssh:get-user-uuid'),
    sshGetUserContext: () => ipcRenderer.invoke('ssh:get-user-context'),

    // ============================================================
    // 收藏夹
    // ============================================================
    serverUserFavoriteList: (serverUserUuid) => ipcRenderer.invoke('server-user-favorite:list', serverUserUuid),
    serverUserFavoriteAdd: (serverUserUuid, path, name) => ipcRenderer.invoke('server-user-favorite:add', serverUserUuid, path, name),
    serverUserFavoriteRemove: (serverUserUuid, payload) => ipcRenderer.invoke('server-user-favorite:remove', serverUserUuid, payload),
    serverUserFavoriteRename: (serverUserUuid, id, newName) => ipcRenderer.invoke('server-user-favorite:rename', serverUserUuid, id, newName),
    serverUserFavoriteReorder: (serverUserUuid, orderedIds) => ipcRenderer.invoke('server-user-favorite:reorder', serverUserUuid, orderedIds),

    // ============================================================
    // 数据库
    // ============================================================
    dbGetPath: () => ipcRenderer.invoke('db:get-path'),
    dbSetPath: (newPath) => ipcRenderer.invoke('db:set-path', newPath),
    dbOpenFolder: () => ipcRenderer.invoke('db:open-folder'),

    // ============================================================
    // 时区
    // ============================================================
    configGetTimezone: () => ipcRenderer.invoke('config:get-timezone'),
    configSetTimezone: (timezone) => ipcRenderer.invoke('config:set-timezone', timezone),

    // ============================================================
    // 终端 Shell 设置
    // ============================================================
    configGetTerminalShell: () => ipcRenderer.invoke('config:get-terminal-shell'),
    configSetTerminalShell: (setting) => ipcRenderer.invoke('config:set-terminal-shell', setting),
    configDetectUserShell: () => ipcRenderer.invoke('config:detect-user-shell'),

    // ============================================================
    // 数据库管理
    // ============================================================
    dbManagerOverview:    ()       => ipcRenderer.invoke('db-manager:overview'),
    dbManagerClearTable:  (table)  => ipcRenderer.invoke('db-manager:clear-table', table),
    dbManagerClearTables: (tables) => ipcRenderer.invoke('db-manager:clear-tables', tables),

    // ============================================================
    // 对话框
    // ============================================================
    selectPrivateKey: () => ipcRenderer.invoke('dialog:select-private-key'),
    selectSshConfigFile: () => ipcRenderer.invoke('dialog:select-ssh-config'),
    selectXshellFile: () => ipcRenderer.invoke('dialog:select-xshell-file'),
    dialogSaveFlowFile: (payload) => ipcRenderer.invoke('dialog:save-flow-file', payload),
    dialogOpenFlowFile: () => ipcRenderer.invoke('dialog:open-flow-file'),
    dialogLoadFlowSample: () => ipcRenderer.invoke('dialog:load-flow-sample'),

    // ============================================================
    // 命令历史
    // ============================================================
    commandHistoryCreate: (data) => ipcRenderer.invoke('command-history:create', data),
    commandHistoryUpdate: (id, updates) => ipcRenderer.invoke('command-history:update', id, updates),
    commandHistoryComplete: (id, message) => ipcRenderer.invoke('command-history:complete', id, message),
    commandHistoryPartial: (id, message) => ipcRenderer.invoke('command-history:partial', id, message),
    commandHistoryFail: (id, error) => ipcRenderer.invoke('command-history:fail', id, error),
    commandHistoryCancel: (id, message) => ipcRenderer.invoke('command-history:cancel', id, message),
    commandHistoryList: (serverUserUuid, options) => ipcRenderer.invoke('command-history:list', serverUserUuid, options),
    commandHistoryGet: (id) => ipcRenderer.invoke('command-history:get', id),
    commandHistoryDelete: (id) => ipcRenderer.invoke('command-history:delete', id),
    commandHistoryCleanup: (serverUserUuid, keepCount) => ipcRenderer.invoke('command-history:cleanup', serverUserUuid, keepCount),
    commandHistoryTree: (serverUserUuid) => ipcRenderer.invoke('command-history:tree', serverUserUuid),
    commandHistoryMergedList: (serverUserUuid, options) => ipcRenderer.invoke('command-history:merged-list', serverUserUuid, options),

    commandHistory2Create: (data) => ipcRenderer.invoke('command-history2:create', data),
    commandHistory2List: (serverUserUuid, options) => ipcRenderer.invoke('command-history2:list', serverUserUuid, options),
    commandHistory2Get: (id) => ipcRenderer.invoke('command-history2:get', id),
    commandHistory2Delete: (id) => ipcRenderer.invoke('command-history2:delete', id),
    commandHistory2Clear: (serverUserUuid) => ipcRenderer.invoke('command-history2:clear', serverUserUuid),
    commandHistory2Cleanup: (serverUserUuid, keepCount) => ipcRenderer.invoke('command-history2:cleanup', serverUserUuid, keepCount),

    // ============================================================
    // 本地文件系统
    // ============================================================
    localFsList: (dirPath) => ipcRenderer.invoke('local-fs:list', dirPath),
    localFsSpecialPaths: () => ipcRenderer.invoke('local-fs:special-paths'),
    localFsDrivesAndShortcuts: () => ipcRenderer.invoke('local-fs:drives-and-shortcuts'),
    localFsDelete: (paths) => ipcRenderer.invoke('local-fs:delete', paths),
    localFsMkdir: (dirPath) => ipcRenderer.invoke('local-fs:mkdir', dirPath),
    localFsOpen: (p) => ipcRenderer.invoke('local-fs:open', p),
    localFsRename: (oldPath, newPath) => ipcRenderer.invoke('local-fs:rename', oldPath, newPath),
    localFsReadFile: (filePath) => ipcRenderer.invoke('local-fs:read-file', filePath),
    localFsWriteFile: (filePath, content) => ipcRenderer.invoke('local-fs:write-file', filePath, content),
    localFsCreateFile: (filePath) => ipcRenderer.invoke('local-fs:create-file', filePath),
    localFsStat: (filePath) => ipcRenderer.invoke('local-fs:stat', filePath),

    // ============================================================
    // 软件扫描
    // ============================================================
    scannerScan: (payload) => ipcRenderer.invoke('scanner:scan', payload),
    scannerScanAll: (config) => ipcRenderer.invoke('scanner:scan-all', config),
    scannerGetPathConfig: (source) => ipcRenderer.invoke('scanner:get-path-config', source),
    scannerAddPath: (payload) => ipcRenderer.invoke('scanner:add-path', payload),
    scannerRemovePath: (payload) => ipcRenderer.invoke('scanner:remove-path', payload),
    scannerCheckPath: (payload) => ipcRenderer.invoke('scanner:check-path', payload),
    scannerGetEnvPackages: (payload) => ipcRenderer.invoke('scanner:env-packages', payload),

    // ============================================================
    // ============================================================
    // 软件命令知识库
    // ============================================================
    softwareCommandList: (options) => ipcRenderer.invoke('software-command:list', options),
    softwareCommandGet: (id) => ipcRenderer.invoke('software-command:get', id),
    softwareCommandSave: (data) => ipcRenderer.invoke('software-command:save', data),
    softwareCommandDelete: (id) => ipcRenderer.invoke('software-command:delete', id),
    softwareCommandCopy: (sourceId, overrides) => ipcRenderer.invoke('software-command:copy', sourceId, overrides),
    softwareCommandDuplicate: (id) => ipcRenderer.invoke('software-command:duplicate', id),
    softwareRunList: (userUuid) => ipcRenderer.invoke('software-run:list', userUuid),
    softwareRunListHidden: (userUuid) => ipcRenderer.invoke('software-run:list-hidden', userUuid),
    softwareRunRestore: (id) => ipcRenderer.invoke('software-run:restore', id),
    softwareRunGet: (id) => ipcRenderer.invoke('software-run:get', id),
    softwareRunSave: (data) => ipcRenderer.invoke('software-run:save', data),
    softwareRunDelete: (id, options) => ipcRenderer.invoke('software-run:delete', id, options),
    softwareRunFolderInfo: (id) => ipcRenderer.invoke('software-run:folder-info', id),
    softwareRunOrphanFolders: () => ipcRenderer.invoke('software-run:orphan-folders'),
    softwareRunStorageInfo: (id) => ipcRenderer.invoke('software-run:storage-info', id),
    softwareRunFileList: (id, scope = '') => ipcRenderer.invoke('software-run:file-list', id, scope),
    softwareRunFilesDelete: (id, paths) => ipcRenderer.invoke('software-run:files-delete', id, paths),
    softwareRunFilesKeep: (id, keepPaths, scope = '') => ipcRenderer.invoke('software-run:files-keep', id, keepPaths, scope),
    softwareRunFilesMove: (id, paths, targetDir, options = {}) => ipcRenderer.invoke('software-run:files-move', id, paths, targetDir, options),
    softwareRunDeleteOrphanFolders: (paths) => ipcRenderer.invoke('software-run:delete-orphan-folders', paths),
    softwareRunClean: (id, runId) => ipcRenderer.invoke('software-run:clean', id, runId),
    slurmPreferenceGet: (serverUserUuid) => ipcRenderer.invoke('slurm-preference:get', serverUserUuid),
    slurmPreferenceSave: (payload) => ipcRenderer.invoke('slurm-preference:save', payload),
    slurmResourceList: (serverUserUuid) => ipcRenderer.invoke('slurm-resource:list', serverUserUuid),
    slurmResourceValidate: (payload) => ipcRenderer.invoke('slurm-resource:validate', payload),
    slurmResourceAdd: (serverUserUuid, payload) => ipcRenderer.invoke('slurm-resource:add', serverUserUuid, payload),
    slurmResourceRemove: (serverUserUuid, id) => ipcRenderer.invoke('slurm-resource:remove', serverUserUuid, id),
    slurmResourceReorder: (serverUserUuid, resourceType, orderedIds) => ipcRenderer.invoke('slurm-resource:reorder', serverUserUuid, resourceType, orderedIds),
    runList: (userUuid) => ipcRenderer.invoke('run:list', userUuid),
    runGet: (id) => ipcRenderer.invoke('run:get', id),
    runStart: (id) => ipcRenderer.invoke('run:start', id),
    runReloadPlan: (id) => ipcRenderer.invoke('run:reload-plan', id),
    runPlanStatus: (id) => ipcRenderer.invoke('run:plan-status', id),
    runDeleteStaleTaskDir: (id, taskKey) => ipcRenderer.invoke('run:delete-stale-task-dir', id, taskKey),
    runCancel: (id) => ipcRenderer.invoke('run:cancel', id),
    runCancelSample: (id, sampleKey) => ipcRenderer.invoke('run:cancel-sample', id, sampleKey),
    runRetrySample: (id, sampleKey) => ipcRenderer.invoke('run:retry-sample', id, sampleKey),
    runRerunSample: (id, sampleKey) => ipcRenderer.invoke('run:rerun-sample', id, sampleKey),
    runRerunTask: (id, sampleKey, taskKey, includeDownstream) => ipcRenderer.invoke('run:rerun-task', id, sampleKey, taskKey, includeDownstream === true),
    runRerunFlow: (id, sampleKey, flowTaskKey) => ipcRenderer.invoke('run:rerun-flow', id, sampleKey, flowTaskKey),
    runCancelFlow: (id, sampleKey, flowTaskKey) => ipcRenderer.invoke('run:cancel-flow', id, sampleKey, flowTaskKey),
    runCancelTask: (id, sampleKey, taskKey) => ipcRenderer.invoke('run:cancel-task', id, sampleKey, taskKey),
    runClearTaskDir: (id, sampleKey, taskKey) => ipcRenderer.invoke('run:clear-task-dir', id, sampleKey, taskKey),
    runRefresh: (id) => ipcRenderer.invoke('run:refresh', id),
    runSchedulerStatus: () => ipcRenderer.invoke('run:scheduler-status'),
    runSchedulerLogs: (lines) => ipcRenderer.invoke('run:scheduler-logs', lines),
    runSchedulerRestart: () => ipcRenderer.invoke('run:scheduler-restart'),
    runConsistencyRepair: () => ipcRenderer.invoke('run:consistency-repair'),
    runSchedulerConfig: () => ipcRenderer.invoke('run:scheduler-config'),
    runSchedulerConfigSave: (patch) => ipcRenderer.invoke('run:scheduler-config-save', patch),
    runSchedulerDiagnostics: () => ipcRenderer.invoke('run:scheduler-diagnostics'),
    runSchedulerDiagnosticsSave: () => ipcRenderer.invoke('run:scheduler-diagnostics-save'),
    runLogs: (runId, taskId) => ipcRenderer.invoke('run:logs', runId, taskId),
    onRunStage: (callback) => {
        const handler = (_event, payload) => callback?.(payload);
        ipcRenderer.on('run:stage', handler);
        return () => ipcRenderer.removeListener('run:stage', handler);
    },
    softwareInterfaceList: (search, userUuid) => ipcRenderer.invoke('software-interface:list', search, userUuid),
    softwareInterfaceGet: (id) => ipcRenderer.invoke('software-interface:get', id),
    softwareInterfaceSave: (data) => ipcRenderer.invoke('software-interface:save', data),
    softwareInterfaceDelete: (id) => ipcRenderer.invoke('software-interface:delete', id),
    softwareInterfaceCheck: (id) => ipcRenderer.invoke('software-interface:check', id),
    softwareInterfaceProbeAddress: (payload) => ipcRenderer.invoke('software-interface:probe-address', payload),
    softwareInterfaceProbeTool: (payload) => ipcRenderer.invoke('software-interface:probe-tool', payload),
    softwareInterfaceDetectDefaultEngines: (payload) => ipcRenderer.invoke('software-interface:detect-default-engines', payload),
    softwareInterfaceProbeEnvCommand: (payload) => ipcRenderer.invoke('software-interface:probe-env-command', payload),
    softwareInterfaceProbeVersion: (payload) => ipcRenderer.invoke('software-interface:probe-version', payload),
    softwareInterfaceProbeBundle: (payload) => ipcRenderer.invoke('software-interface:probe-bundle', payload),
    softwareInterfaceProbeHelp: (payload) => ipcRenderer.invoke('software-interface:probe-help', payload),
    softwareInterfaceDetectHelp: (payload) => ipcRenderer.invoke('software-interface:detect-help', payload),
    softwareManualList: (userUuid, search) => ipcRenderer.invoke('software-manual:list', userUuid, search),
    softwareManualGet: (id) => ipcRenderer.invoke('software-manual:get', id),
    softwareManualSave: (data) => ipcRenderer.invoke('software-manual:save', data),
    softwareManualDelete: (id) => ipcRenderer.invoke('software-manual:delete', id),
    softwareManualSync: (data) => ipcRenderer.invoke('software-manual:sync', data),
    softwareManualGetHelp: (payload) => ipcRenderer.invoke('software-manual:get-help', payload),
    softwareManualSaveHelpContent: (payload) => ipcRenderer.invoke('software-manual:save-help-content', payload),
    softwareEnvPathList: (userUuid, source) => ipcRenderer.invoke('software-envpath:list', userUuid, source),
    softwareEnvPathAdd: (payload) => ipcRenderer.invoke('software-envpath:add', payload),
    softwareEnvPathRemove: (payload) => ipcRenderer.invoke('software-envpath:remove', payload),
    softwareEngineProbeGet: (payload) => ipcRenderer.invoke('software-engine-probe:get', payload),
    softwareEngineProbeSave: (payload) => ipcRenderer.invoke('software-engine-probe:save', payload),
    softwareEngineProbeClear: (payload) => ipcRenderer.invoke('software-engine-probe:clear', payload),
    softwareSourceCacheGet: (payload) => ipcRenderer.invoke('software-source-cache:get', payload),
    softwareSourceCacheSave: (payload) => ipcRenderer.invoke('software-source-cache:save', payload),
    softwareSourceCacheClear: (payload) => ipcRenderer.invoke('software-source-cache:clear', payload),
    
    // ============================================================
    // 文件传输
    // ============================================================
    transferPlanUpload: (payload) => ipcRenderer.invoke('transfer:plan-upload', payload),
    transferPlanDownload: (payload) => ipcRenderer.invoke('transfer:plan-download', payload),
    transferExecute: (payload) => ipcRenderer.invoke('transfer:execute', payload),
    transferGetUnfinished: () => ipcRenderer.invoke('transfer:get-unfinished'),
    transferGetAllTasks: () => ipcRenderer.invoke('transfer:get-all-tasks'),
    transferGetTaskDetail: (payload) => ipcRenderer.invoke('transfer:get-task-detail', payload),
    transferResume: (payload) => ipcRenderer.invoke('transfer:resume', payload),
    transferRetry: (payload) => ipcRenderer.invoke('transfer:retry', payload),
    transferDiscard: (payload) => ipcRenderer.invoke('transfer:discard', payload),
    transferPause: (payload) => ipcRenderer.invoke('transfer:pause', payload),
    transferPauseFile: (payload) => ipcRenderer.invoke('transfer:pause-file', payload),
    transferResumeFile: (payload) => ipcRenderer.invoke('transfer:resume-file', payload),
    transferHideTasks: (payload) => ipcRenderer.invoke('transfer:hide-tasks', payload),
    transferCancel: (taskId) => ipcRenderer.invoke('transfer:cancel', taskId),
    transferCancelFile: (payload) => ipcRenderer.invoke('transfer:cancel-file', payload),

    onTransferProgress: makeOn('transfer:progress'),
    offTransferProgress: () => ipcRenderer.removeAllListeners('transfer:progress'),

    onTransferFileStatus: makeOn('transfer:file-status'),
    offTransferFileStatus: () => ipcRenderer.removeAllListeners('transfer:file-status'),

    onTransferTaskComplete: makeOn('transfer:task-complete'),
    offTransferTaskComplete: () => ipcRenderer.removeAllListeners('transfer:task-complete'),

    // ============================================================
    // 传输历史
    // ============================================================
    transferHistoryList: (options) => ipcRenderer.invoke('transfer-history:list', options),
    transferHistoryListJoined: (options) => ipcRenderer.invoke('transfer-history:list-joined', options),
    transferHistoryListTasks: (options) => ipcRenderer.invoke('transfer-history:list-tasks', options),
    transferHistoryGetDetail: (taskId) => ipcRenderer.invoke('transfer-history:get-detail', taskId),
    transferHistoryDeleteTask: (taskId) => ipcRenderer.invoke('transfer-history:delete-task', taskId),
    transferHistoryDeleteTasks: (taskIds) => ipcRenderer.invoke('transfer-history:delete-tasks', taskIds),
    transferHistoryClear: (options) => ipcRenderer.invoke('transfer-history:clear', options),

    // ============================================================
    // 桌面配置与壁纸保存
    // ============================================================
    desktopConfigRead: () => ipcRenderer.invoke('desktop-config:read'),
    desktopConfigWrite: (config) => ipcRenderer.invoke('desktop-config:write', config),
    desktopConfigWriteLibrary: (customWallpapers) => ipcRenderer.invoke('desktop-config:write-library', customWallpapers),
    saveWallpaper: (payload) => ipcRenderer.invoke('desktop-config:save-wallpaper', payload),
    deleteWallpaper: (filePath) => ipcRenderer.invoke('desktop-config:delete-wallpaper', filePath),

    // ============================================================
    // 软件更新
    // ============================================================
    updaterGetState: () => ipcRenderer.invoke('updater:get-state'),
    updaterSetFeedUrl: (url) => ipcRenderer.invoke('updater:set-feed-url', url),
    updaterCheck: () => ipcRenderer.invoke('updater:check'),
    updaterDownload: () => ipcRenderer.invoke('updater:download'),
    updaterInstall: () => ipcRenderer.invoke('updater:install'),
    onUpdaterStatus: makeOn('updater:status'),
});
