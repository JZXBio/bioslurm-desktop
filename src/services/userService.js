// src/services/userService.js

let currentUserUuid = null;
let currentConnectId = null;
let userInfo = null;
let isReady = false;

const listeners = [];

export function setCurrentUser(uuid, connectId, info) {
    console.log(`👤 [userService] setCurrentUser 被调用:`, { uuid, connectId, info });
    
    if (!uuid) {
        console.warn('⚠️ [userService] UUID 为空，跳过设置');
        return;
    }
    
    currentUserUuid = uuid;
    currentConnectId = connectId || currentConnectId;
    userInfo = info || userInfo;
    isReady = true;
    
    console.log(`👤 [userService] 用户已设置: UUID=${uuid}, connectId=${currentConnectId}`);
    
    // 通知所有监听器
    const callbacks = [...listeners];
    listeners.length = 0;
    callbacks.forEach(cb => {
        try {
            cb({ uuid: currentUserUuid, connectId: currentConnectId, userInfo: userInfo });
        } catch (e) {
            console.error('用户监听器执行失败:', e);
        }
    });
}

export function getCurrentUserUuid() {
    return currentUserUuid;
}

export function getCurrentConnectId() {
    return currentConnectId;
}

export function getUserInfo() {
    return userInfo ? { ...userInfo } : null;
}

export function isUserReady() {
    return isReady && currentUserUuid !== null;
}

export function onUserChange(callback) {
    listeners.push(callback);
    if (isReady && currentUserUuid) {
        setTimeout(() => {
            try {
                callback({ uuid: currentUserUuid, connectId: currentConnectId, userInfo: userInfo });
            } catch (e) {
                console.error('立即回调执行失败:', e);
            }
        }, 0);
    }
    return () => {
        const index = listeners.indexOf(callback);
        if (index !== -1) {
            listeners.splice(index, 1);
        }
    };
}

export function waitForUser(callback) {
    if (isReady && currentUserUuid) {
        callback(currentUserUuid, currentConnectId);
        return () => {};
    }
    return onUserChange(callback);
}

export function initUserService() {
    console.log('👤 [userService] initUserService 被调用');
    
    try {
        const savedUuid = localStorage.getItem('bioslurm_user_uuid');
        const savedConnectId = localStorage.getItem('bioslurm_connect_id');
        if (savedUuid && savedConnectId) {
            currentUserUuid = savedUuid;
            currentConnectId = savedConnectId;
            isReady = true;
            console.log(`👤 [userService] 从缓存恢复用户: ${savedUuid}`);
        }
    } catch (e) {
        // ignore
    }

    window.electronAPI?.onUserReady?.((data) => {
        console.log('👤 [userService] 收到 user-ready 事件:', data);
        if (data.uuid) {
            setCurrentUser(data.uuid, data.serverId, data.userInfo);
            try {
                localStorage.setItem('bioslurm_user_uuid', data.uuid);
                localStorage.setItem('bioslurm_connect_id', data.serverId);
            } catch (e) {
                // ignore
            }
        }
    });

    window.electronAPI?.onUserDetected?.((data) => {
        console.log('👤 [userService] 收到 user-detected 事件:', data);
        if (data.uuid && !currentUserUuid) {
            setCurrentUser(data.uuid, data.userId || data.serverConnectId, data.userInfo);
        }
    });

    if (!isReady) {
        console.log('👤 [userService] 主动获取用户上下文...');
        window.electronAPI?.sshGetUserContext?.().then((result) => {
            console.log('👤 [userService] sshGetUserContext 结果:', result);
            if (result?.success && result.context?.uuid) {
                setCurrentUser(
                    result.context.uuid,
                    result.context.serverConnectId,
                    result.context.userInfo
                );
            }
        }).catch((err) => {
            console.warn('⚠️ [userService] sshGetUserContext 失败:', err);
        });
    }
}