// electron/services/database/index.js
export {
    initDatabase,
    getDb,
    closeDb,
    reopenDb,
    getDefaultDbPath,
    createTables,
} from './connection.js';

export {
    getAllServers,
    getServerWithSecrets,
    addServer,
    updateServer,
    duplicateServer,
    deleteServer,
    migrateServerCredentials,
} from './repositories/ServerConnectRepository.js';

export {
    getOrCreateServerUser,
    getServerUserById,
    getServerUserByUuid,
    getServerUsersByConnectId,
    updateUserLogin,
    updateUserLastConnectId,
} from './repositories/ServerUserRepository.js';

// ============================================================
// 🔥 连接会话
// ============================================================
export {
    generateSessionId,
    createServerUserSession,
    updateServerUserSession,
    backfillBootId,
    backfillServerUserUuid,
    getServerUserSessionById,
    getServerUserSessionsByUser,
    getBootsByUser,
    deleteServerUserSession,
    cleanupOldServerUserSessions,
} from './repositories/ServerUserSessionRepository.js';

// ============================================================
// 应用层文件操作历史
// ============================================================
export {
    createCommandHistory,
    updateCommandHistory,
    completeCommandHistory,
    failCommandHistory,
    cancelCommandHistory,
    partialCommandHistory,
    getCommandHistory,
    getCommandHistoryCount,
    getCommandHistoryById,
    deleteCommandHistory,
    cleanupOldHistory,
    getCommandHistoryGroupedBySession,
    OPERATION_TYPE,
    STATUS,
} from './repositories/CommandHistoryRepository.js';

// ============================================================
// 终端命令历史
// ============================================================
export {
    createCommandHistory2,
    getCommandHistory2List,
    getCommandHistory2Count,
    getCommandHistory2ById,
    deleteCommandHistory2,
    clearCommandHistory2,
    cleanupCommandHistory2,
    getCommandHistory2GroupedByTerminal,
    getCommandHistory2GroupedBySession,
} from './repositories/CommandHistory2Repository.js';

// ============================================================
// 传输任务仓储
// ============================================================
export {
    createTransferTask,
    updateTransferTask,
    getUnfinishedTasks,
    getUnfinishedTasksByServer,
    getAllTasksByServer,
    getAllTasks,
    getTransferTask,
    getAllTransferTasks,
    deleteTransferTask,
    hideTasks,
    unhideTasks,
    markRunningAsPaused,
    createTransferFile,
    createTransferFilesBatch,
    updateTransferFile,
    getActiveFilesByTask,
    cancelUnfinishedTransferFiles,
    updateTransferFileByPath,
    getFilesByTask,
    getPendingFilesByTask,
    getFileByTaskAndPath,
    deleteFilesByTask,
    cleanupOldTransferTasks,
    // 🔥 传输历史相关
    getAllTasksForHistory,
    getTransferHistoryStats,
    getTransferHistoryJoined,
    getTransferTaskOverview,
} from './repositories/TransferRepository.js';

// ============================================================
// 🔥 收藏夹（server_user_favorite）
// ============================================================
export {
    getFavorites,
    addFavorite,
    removeFavorite,
    renameFavorite,
    reorderFavorites,
} from './repositories/ServerUserFavoriteRepository.js';

export {
    getSlurmPreference,
    saveSlurmPreference,
} from './repositories/ServerUserSlurmPreferenceRepository.js';

export {
    listSlurmResources,
    getFirstSlurmResource,
    addSlurmResource,
    removeSlurmResource,
    reorderSlurmResources,
} from './repositories/ServerUserSlurmResourceRepository.js';

// ============================================================
// 🔥 远程代码文件历史版本（内容表 + 事件表）
// ============================================================
export {
    sha256,
    getContentByHash,
    getContentById,
    upsertContent,
    cleanupOrphanContents,
    deleteContentById,
} from './repositories/CodeFileContentRepository.js';

export {
    createCodeFileEvent,
    listCodeFileEvents,
    countCodeFileEvents,
    getCodeFileEventWithContent,
    deleteCodeFileEvent,
    cleanupCodeFileEvents,
    clearCodeFileEvents,
    CODE_FILE_EVENT_SOURCE,
} from './repositories/CodeFileEventRepository.js';

// ============================================================
// 🔥 本地代码文件历史版本（内容表 + 事件表）
// ============================================================
export {
    sha256 as localSha256,
    getContentByHash as getLocalContentByHash,
    getContentById as getLocalContentById,
    upsertContent as upsertLocalContent,
    cleanupOrphanContents as cleanupLocalOrphanContents,
    deleteContentById as deleteLocalContentById,
} from './repositories/CodeLocalfileContentRepository.js';

export {
    createCodeLocalfileEvent,
    listCodeLocalfileEvents,
    countCodeLocalfileEvents,
    getCodeLocalfileEventWithContent,
    deleteCodeLocalfileEvent,
    cleanupCodeLocalfileEvents,
    clearCodeLocalfileEvents,
    CODE_LOCALFILE_EVENT_SOURCE,
} from './repositories/CodeLocalfileEventRepository.js';