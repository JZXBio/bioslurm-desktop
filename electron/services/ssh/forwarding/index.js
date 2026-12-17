// electron/services/ssh/forwarding/index.js
//
// 端口转发默认单例：把纯 Node 的 PortForwardManager 接到主进程的 SSHConnectionPool。
// 注意：本文件静态 import SSHConnectionPool（会连带 Electron 依赖），只能在 Electron
// 主进程中加载；纯 Node 单测请直接 import ./PortForwardManager.js 并注入假依赖。
//
// 导出的函数供 electron/ipc/ssh/forwarding.js 使用：
//   startForward(rule) / stopForward(id) / stopAllForwards() / listForwards()
// 以及应用退出时释放资源的 disposePortForwardManager()。

import {
    getSshClient,
    getConnectedStatus,
    getCurrentConnectionConfig,
    onConnectionStateChange,
} from '../SSHConnectionPool.js';
import { createPortForwardManager } from './PortForwardManager.js';

export const portForwardManager = createPortForwardManager({
    getSshClient,
    getConnectedStatus,
    getCurrentConnectionConfig,
    onConnectionStateChange,
    // log 缺省使用 console.warn；不打印规则里的 SOCKS5 认证信息。
});

export function startForward(rule) {
    return portForwardManager.startForward(rule);
}

export function stopForward(id) {
    return portForwardManager.stopForward(id);
}

export function stopAllForwards() {
    return portForwardManager.stopAllForwards();
}

export function listForwards() {
    return portForwardManager.listForwards();
}

export function disposePortForwardManager() {
    return portForwardManager.dispose();
}
