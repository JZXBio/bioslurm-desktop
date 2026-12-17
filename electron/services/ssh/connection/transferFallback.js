// electron/services/ssh/connection/transferFallback.js
//
// 纯 Node 的「SFTP 优先、EXEC 回退」编排辅助（不依赖 Electron）。
//
// 只负责决定是否回退、记录两端错误并组合成清晰错误；真正的 SFTP / EXEC
// 传输实现由调用方注入，便于 SSHConnectionPool 使用，也便于用假实现单测。

import { isAbortError, isAbortLikeError } from './execTransfer.js';

export class TransferFallbackError extends Error {
    constructor(message, { label = '', sftpError = null, execError = null } = {}) {
        super(message);
        this.name = 'TransferFallbackError';
        this.code = 'TRANSFER_FALLBACK_FAILED';
        if (label) this.label = label;
        this.sftpError = sftpError;
        this.execError = execError;
    }
}

export { isAbortError, isAbortLikeError };

/**
 * 给 Promise 加超时（不取消底层操作，只让等待方尽快失败/回退）。
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs <=0 表示不限制
 * @param {string} [message]
 * @returns {Promise<T>}
 */
export function withTimeout(promise, timeoutMs, message = '操作超时') {
    const ms = Number(timeoutMs);
    if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve(promise);
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            const err = new Error(message);
            err.code = 'ETIMEDOUT';
            reject(err);
        }, ms);
        Promise.resolve(promise).then(
            (value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(value);
            },
            (err) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(err);
            }
        );
    });
}

const NO_FALLBACK_PATTERNS = [
    /^读取本地文件失败/,
    /^读取失败/,
    /^写入本地失败/,
    /^写入本地文件失败/,
    /^本地 .*不存在/,
];

/**
 * 判断某个 SFTP 阶段错误是否值得尝试 EXEC 回退。
 * 取消/暂停、连接变化、本地读写错误不重试；其余（SFTP 不可用、通道异常、
 * 远端操作失败、校验/重命名失败等）都允许再走一次 EXEC。
 */
export function shouldFallbackToExec(err) {
    if (!err) return false;
    if (isAbortLikeError(err)) return false;
    if (err.noFallback === true || err.local === true) return false;
    const message = String(err.message || err).trim();
    if (NO_FALLBACK_PATTERNS.some((re) => re.test(message))) return false;
    return true;
}

/**
 * 先尝试 SFTP 上传；SFTP 建链失败或上传失败时，用 EXEC 上传重试一次。
 *
 * @param {object} params
 * @param {string} [params.label] 日志标签（不要包含敏感信息）
 * @param {() => Promise<object>|object} params.getSftp 获取 SFTP 通道（必须带超时，避免无限等待）
 * @param {(sftp: object) => Promise<any>} params.uploadViaSftp SFTP 上传实现
 * @param {(ctx: {sftpError: Error, attempt: number}) => Promise<any>} params.uploadViaExec EXEC 上传实现
 * @param {(err: Error) => boolean} [params.shouldFallback] 默认 shouldFallbackToExec
 * @param {{warn?: Function, log?: Function}} [params.log] 默认 console
 * @param {(err: Error) => void} [params.onSftpError] SFTP 失败回调（可用于清理 SFTP 临时文件）
 * @returns {Promise<{via: 'sftp'|'exec', result: any, sftpError?: Error}>}
 */
export async function tryUploadWithFallback({
    label = '上传',
    getSftp,
    uploadViaSftp,
    uploadViaExec,
    shouldFallback = shouldFallbackToExec,
    log = console,
    onSftpError = null,
} = {}) {
    if (typeof uploadViaSftp !== 'function' || typeof uploadViaExec !== 'function') {
        throw new Error('tryUploadWithFallback 需要 uploadViaSftp 与 uploadViaExec');
    }
    const logger = log || console;
    let sftpError = null;

    try {
        let sftp;
        try {
            sftp = typeof getSftp === 'function' ? await getSftp() : getSftp;
        } catch (e) {
            sftpError = e;
            throw e;
        }
        if (!sftp) throw new Error('SFTP 不可用（未获取到通道）');
        const result = await uploadViaSftp(sftp);
        return { via: 'sftp', result };
    } catch (e) {
        if (!sftpError) sftpError = e;
        if (!shouldFallback(sftpError)) throw sftpError;

        try { onSftpError?.(sftpError); } catch (_) { /* ignore */ }
        try {
            logger.warn?.(`⚠️ [${label}] SFTP 不可用/失败: ${sftpError?.message || sftpError}，改用 EXEC 通道重试`);
        } catch (_) { /* ignore */ }

        try {
            const result = await uploadViaExec({ sftpError, attempt: 1 });
            try { logger.log?.(`✅ [${label}] 已通过 EXEC 通道完成`); } catch (_) { /* ignore */ }
            return { via: 'exec', sftpError, result };
        } catch (execError) {
            // 取消/暂停/连接变化：原样抛出，保持调用方语义
            if (!shouldFallback(execError)) throw execError;
            const sftpMsg = sftpError?.message || String(sftpError);
            const execMsg = execError?.message || String(execError);
            throw new TransferFallbackError(
                `SFTP 与 EXEC 传输均失败（${label}）: SFTP: ${sftpMsg}; EXEC: ${execMsg}`,
                { label, sftpError, execError }
            );
        }
    }
}
