// electron/ipc/ssh/connection.js
import { ipcMain } from 'electron';
import {
    connectSsh,
    disconnectSsh,
    getConnectedStatus,
    getSshClient,
    setCurrentUserContext,
    getUserUuid,
    getCurrentUserContext,
    sendConnectStep,
    getSessionId,
    getBootId,
    respondKeyboardInteractive,
    cancelKeyboardInteractive,
    waitForBootstrapUserInfo,
    waitForAgentReady,
    checkSshChannelHealth,
} from '../../services/ssh/SSHConnectionPool.js';
import { getDb } from '../../services/database/index.js';
import { resolveConnectionConfig } from '../../services/ssh/connection/serverConfig.js';
import { detectUserInfo } from '../../services/ssh/SSHUserDetector.js';
import { getOrCreateServerUser } from '../../services/database/repositories/ServerUserRepository.js';
import {
    updateServerUserSession,
    backfillServerUserUuid,
} from '../../services/database/repositories/ServerUserSessionRepository.js';

function getNowUTC() {
    return new Date().toISOString();
}


export function registerSshConnectionIpc() {

    ipcMain.handle('ssh:keyboard-interactive-respond', async (_event, requestId, answers) => {
        return respondKeyboardInteractive(requestId, answers);
    });

    ipcMain.handle('ssh:keyboard-interactive-cancel', async (_event, requestId) => {
        return cancelKeyboardInteractive(requestId);
    });

    // SSH 连接
    ipcMain.handle('ssh:connect', async (event, inputConfig) => {
        let config;
        try {
            config = await resolveConnectionConfig(inputConfig || {});
        } catch (error) {
            return { success: false, message: error.message };
        }

        const startTime = Date.now();
        console.log(`🔌 [${config.host}] 开始连接...`);

        try {
            const connectResult = await connectSsh(config);

            if (!connectResult.success) {
                console.error(`❌ [${config.host}] SSH 连接失败:`, connectResult.message);
                return connectResult;
            }

            console.log(`✅ [${config.host}] SSH 连接成功`);

            // 必须先等远端探测/用户信息就绪，再进入桌面。
            // 不能在拿本地缓存立即登录：aTrust 卡住 exec/SFTP 时桌面会“空着”，
            // 文件列表、系统信息全部刷不出来，反而更糟。慢就显示进度/报错，
            // 不要给用户一个不可用的桌面。
            console.log(`👤 [${config.host}] 开始探测用户信息...`);
            const userInfoWaitStartedAt = Date.now();
            let userInfo = await waitForBootstrapUserInfo(60000);
            console.log(`⏱️ [timing] ${config.host} 等待用户信息: ${Date.now() - userInfoWaitStartedAt}ms`);
            if (
                !userInfo ||
                !userInfo.remoteUsername ||
                !userInfo.machineId ||
                !userInfo.homeDir
            ) {
                userInfo = await detectUserInfo();
            } else {
                console.log(`👤 [${config.host}] 用户信息来自合并探测`);
            }

            if (!userInfo || !userInfo.remoteUsername || !userInfo.machineId || !userInfo.homeDir) {
                console.error(`❌ [${config.host}] 无法获取完整的用户信息`);
                return {
                    success: true,
                    message: 'SSH 连接成功，但无法获取用户信息',
                    userReady: false,
                    error: '无法获取用户信息，请检查服务器配置'
                };
            }

            console.log(`👤 [${config.host}] 用户信息:`, {
                username: userInfo.remoteUsername,
                hostname: userInfo.hostname,
                machineId: userInfo.machineId.substring(0, 8) + '...',
                homeDir: userInfo.homeDir,
            });

            // 进入桌面前必须确认远端真的可用：Agent 就绪，或 EXEC 通道健康。
            // 否则 aTrust 卡住通道时会出现“秒进桌面但文件/系统信息全刷不出来”，
            // 比多等几秒更糟。通道不可用时留在连接弹窗并报错，让用户重试。
            console.log(`⏳ [${config.host}] 等待远端运行环境就绪...`);
            const readyWaitStartedAt = Date.now();
            const agentReady = await waitForAgentReady(45000);
            console.log(`⏱️ [timing] ${config.host} 等待终端服务就绪: ${Date.now() - readyWaitStartedAt}ms (agentReady=${agentReady})`);
            if (!agentReady) {
                console.warn(`⚠️ [${config.host}] 终端服务未就绪，检查 SSH EXEC 通道是否可用...`);
                const channelHealthy = await checkSshChannelHealth(8000);
                if (!channelHealthy) {
                    console.error(`❌ [${config.host}] 远端通道不可用，不进入桌面`);
                    try { disconnectSsh(); } catch (_) {}
                    return {
                        success: false,
                        message: 'SSH 已连接，但远端通道暂时不可用',
                        userReady: false,
                        error: '远端通道暂时不可用（aTrust 限流/拒绝），请重试连接',
                    };
                }
                console.log(`✅ [${config.host}] SSH EXEC 通道可用，将以 EXEC 模式进入桌面`);
            }

            const userResult = await getOrCreateServerUser(config.id, userInfo);

            if (!userResult || !userResult.uuid) {
                console.error(`❌ [${config.host}] 创建/获取用户记录失败`);
                return {
                    success: true,
                    message: 'SSH 连接成功，但无法创建用户记录',
                    userReady: false,
                    error: '无法创建用户记录',
                };
            }

            console.log(`👤 [${config.host}] 用户 UUID: ${userResult.uuid} (${userResult.isNew ? '新用户' : '已存在'})`);

            setCurrentUserContext({
                userId: userResult.id,
                uuid: userResult.uuid,
                serverConnectId: config.id,
                userInfo: userInfo,
                isNew: userResult.isNew,
            });

            // 回填 server_user_session 的 user_uuid / 远端身份
            const sessionId = getSessionId();
            if (sessionId) {
                updateServerUserSession(sessionId, {
                    remote_username: userInfo.remoteUsername,
                    host: userInfo.hostname || config.host,
                }).catch((e) => {
                    console.warn('⚠️ 更新 session 身份失败:', e.message);
                });

                backfillServerUserUuid(sessionId, userResult.uuid).catch((e) => {
                    console.warn('⚠️ 回填 session user_uuid 失败:', e.message);
                });
            }

            const db = getDb();
            if (db) {
                db.run(
                    `UPDATE server_connect SET lastConnectTime = ? WHERE id = ?`,
                    [getNowUTC(), config.id],
                    (err) => {
                        if (err) console.error('记录登录时间失败:', err);
                    }
                );
            }

            const mainWindow = event.sender.getOwnerBrowserWindow();
            if (mainWindow) {
                mainWindow.webContents.send('ssh:user-ready', {
                    serverId: config.id,
                    userId: userResult.id,
                    uuid: userResult.uuid,
                    isNew: userResult.isNew,
                    sessionId: sessionId || null,
                    userInfo: {
                        remoteUsername: userInfo.remoteUsername,
                        hostname: userInfo.hostname,
                        machineId: userInfo.machineId,
                        homeDir: userInfo.homeDir,
                    },
                });
            }

            sendConnectStep('ready', config.host);

            const elapsed = Date.now() - startTime;
            console.log(`✅ [${config.host}] 连接完成 (${elapsed}ms), UUID: ${userResult.uuid}, session: ${sessionId}`);

            return {
                success: true,
                message: '连接成功',
                userReady: true,
                userId: userResult.id,
                uuid: userResult.uuid,
                isNew: userResult.isNew,
                serverId: config.id,
                sessionId: sessionId || null,
                bootId: getBootId() || null,
                userInfo: {
                    remoteUsername: userInfo.remoteUsername,
                    hostname: userInfo.hostname,
                    machineId: userInfo.machineId,
                    homeDir: userInfo.homeDir,
                },
            };

        } catch (error) {
            console.error(`❌ [${config.host}] 连接异常:`, error);
            return {
                success: false,
                message: error.message || '连接失败',
                userReady: false,
            };
        }
    });

    ipcMain.handle('ssh:disconnect', () => {
        disconnectSsh();
        return { success: true };
    });

    ipcMain.handle('ssh:is-connected', () => {
        return { success: true, connected: getConnectedStatus() };
    });

    ipcMain.handle('ssh:get-user-uuid', () => {
        const uuid = getUserUuid();
        return { success: !!uuid, uuid };
    });

    ipcMain.handle('ssh:get-user-context', () => {
        const context = getCurrentUserContext();
        return { success: !!context.uuid, context };
    });

    ipcMain.handle('ssh:get-client', () => {
        return { success: true, client: getSshClient() };
    });

    ipcMain.handle('ssh:get-session-id', () => {
        return { success: true, sessionId: getSessionId() };
    });

    ipcMain.handle('ssh:get-boot-id', () => {
        return { success: true, bootId: getBootId() };
    });
}
