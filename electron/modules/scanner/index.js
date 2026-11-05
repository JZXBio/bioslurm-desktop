// electron/modules/scanner/index.js
import { registerScannerIpc } from './ipc/scanner.js';

export function registerScannerModule() {
    console.log('🔌 注册软件扫描模块...');
    registerScannerIpc();
    console.log('✅ 软件扫描模块注册完成');
}