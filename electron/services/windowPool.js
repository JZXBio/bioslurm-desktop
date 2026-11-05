// electron/services/windowPool.js
//
// 窗口池：用文件槽位给每个正在运行的窗口分配编号。
// - 槽位 1 保留给默认 profile（%APPDATA%\BioSlurm）
// - 槽位 2 起对应 profiles\window-2、window-3 ...
// - 窗口关闭时释放槽位，下一个窗口优先复用最小空闲编号
// - 进程崩溃时靠 pid + 心跳时间回收
//
// 文件位置：%APPDATA%\<appName>\window-slots\<N>.json

import fs from 'fs';
import path from 'path';
import { app } from 'electron';

const HEARTBEAT_MS = 10000;
const STALE_MS = 120000;

let mySlot = null;
let heartbeatTimer = null;

function slotsDir() {
    return path.join(app.getPath('appData'), app.getName(), 'window-slots');
}

function slotPath(slot) {
    return path.join(slotsDir(), `${slot}.json`);
}

function readSlot(slot) {
    try {
        return JSON.parse(fs.readFileSync(slotPath(slot), 'utf8'));
    } catch (_) {
        return null;
    }
}

function pidAlive(pid) {
    if (!pid) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (_) {
        return false;
    }
}

// 判断槽位是否仍被一个活着的进程占用
function slotBusy(slot) {
    const info = readSlot(slot);
    if (!info || !info.pid) return false;
    if (!pidAlive(info.pid)) return false;

    // pid 活着但心跳太久：可能是 pid 复用或进程卡死，允许回收
    try {
        const st = fs.statSync(slotPath(slot));
        if (Date.now() - st.mtimeMs > STALE_MS) return false;
    } catch (_) {
        return false;
    }
    return true;
}

function tryCreate(slot, profile) {
    try {
        const fd = fs.openSync(slotPath(slot), 'wx');
        fs.writeSync(fd, JSON.stringify({
            pid: process.pid,
            slot,
            profile: profile || '',
            startedAt: Date.now(),
        }));
        fs.closeSync(fd);
        return true;
    } catch (_) {
        return false;
    }
}

/**
 * 申请一个槽位。
 * @param {{ start?: number, profile?: string }} opts
 *   start=1：默认窗口可以拿 #1；start=2：显式 profile 从 #2 开始
 * @returns {number|null}
 */
export function acquireSlot(opts = {}) {
    const start = Number.isInteger(opts.start) && opts.start > 0 ? opts.start : 1;
    const profile = opts.profile || '';

    fs.mkdirSync(slotsDir(), { recursive: true });

    let max = start;
    try {
        for (const name of fs.readdirSync(slotsDir())) {
            const n = parseInt(name, 10);
            if (Number.isInteger(n) && n > max) max = n;
        }
    } catch (_) {}

    for (let slot = start; slot <= max + 2; slot++) {
        if (slot === 1 && start > 1) continue;
        if (slotBusy(slot)) continue;

        // 文件存在但判断为空闲：先清掉，再原子创建
        if (readSlot(slot)) {
            try { fs.unlinkSync(slotPath(slot)); } catch (_) {}
        }

        if (tryCreate(slot, profile)) {
            mySlot = slot;
            console.log(`🪟 窗口槽位: #${slot} (${profile || 'default'})`);
            return slot;
        }
    }

    console.warn('⚠️ 没有可用的窗口槽位');
    return null;
}

export function getSlotNo() {
    return mySlot;
}

export function startHeartbeat() {
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
    heartbeatTimer = setInterval(() => {
        if (mySlot === null) return;
        try {
            const now = new Date();
            fs.utimesSync(slotPath(mySlot), now, now);
        } catch (_) {}
    }, HEARTBEAT_MS);
}

export function releaseSlot() {
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
    if (mySlot === null) return;

    const slot = mySlot;
    mySlot = null;

    const info = readSlot(slot);
    if (info && info.pid === process.pid) {
        try { fs.unlinkSync(slotPath(slot)); } catch (_) {}
    }
}
