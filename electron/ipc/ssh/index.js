// electron/ipc/ssh/index.js
import { registerSshConnectionIpc } from './connection.js';
import { registerSshSessionIpc } from './session.js';
import { registerSshExecIpc } from './exec.js';
import { registerSshSftpIpc } from './sftp.js';
import { registerSshProcessIpc } from './process.js';
import { registerSshSysInfoIpc } from './sysinfo.js';

export function registerSshIpc() {
    console.log('🔌 注册 SSH IPC 处理器...');
    registerSshConnectionIpc();
    registerSshSessionIpc();
    registerSshExecIpc();
    registerSshSftpIpc();
    registerSshProcessIpc();
    registerSshSysInfoIpc();
    console.log('✅ SSH IPC 处理器注册完成');
}

// 导出用户上下文相关
export { 
    getSshClient, 
    getConnectedStatus, 
    disconnectSsh,
    getCachedSysInfo,
    getSysInfo,
    getSysInfoStatus,
    getCurrentUserContext,
    getUserUuid,
    getUserId,
    getServerConnectId,
    getUserInfo,
    isUserReady,
    setCurrentUserContext,
    clearUserContext,
} from '../../services/ssh/SSHConnectionPool.js';