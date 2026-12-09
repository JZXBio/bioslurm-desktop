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
} from '../../services/ssh/SSHConnectionPool.js';
import { getDb } from '../../services/database/index.js';
import { getServerWithSecrets } from '../../services/database/repositories/ServerConnectRepository.js';
import { decryptSecret } from '../../services/security/credentialStore.js';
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

    // SSH 连接
    ipcMain.handle('ssh:connect', async (event, inputConfig) => {
        let config = { ...(inputConfig || {}) };
        try {
            if (config.id) {
                const saved = await getServerWithSecrets(config.id);
                if (saved) {
                    config = {
                        ...config,
                        name: saved.name || config.name,
                        host: saved.host || config.host,
                        port: saved.port || config.port || 22,
                        username: saved.username || config.username,
                        authType: saved.authType || config.authType,
                        privateKeyPath: saved.privateKeyPath || config.privateKeyPath,
                    };
                    const needsPassword = config.authType === 'password' || config.authType === 'key+password';
                    if (needsPassword) {
                        const savedPassword = decryptSecret(saved.password, 'SSH 密码');
                        if (!config.password && savedPassword) config.password = savedPassword;
                        const savedPassphrase = decryptSecret(saved.passphrase, '私钥密码');
                        if (!config.passphrase && savedPassphrase) config.passphrase = savedPassphrase;
                    } else {
                        // Key-only auth should not silently reuse an old password.
                        config.password = config.password || '';
                    }
                }
            }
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

            console.log(`👤 [${config.host}] 开始探测用户信息...`);
            const userInfo = await detectUserInfo();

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