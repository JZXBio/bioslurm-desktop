// electron/modules/transfer/index.js
import { registerTransferIpc } from './ipc/transfer.js';
import { registerTransferPlanIpc } from './ipc/transferPlan.js';

export function registerTransferModule() {
    console.log('🔌 注册文件传输模块...');
    registerTransferPlanIpc();
    registerTransferIpc();
    console.log('✅ 文件传输模块注册完成');
}