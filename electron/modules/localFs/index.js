// electron/modules/localFs/index.js
import { registerLocalFsIpc } from './ipc/localFs.js';

export function registerLocalFsModule() {
    console.log('🔌 注册本地文件系统模块...');
    registerLocalFsIpc();
    console.log('✅ 本地文件系统模块注册完成');
}