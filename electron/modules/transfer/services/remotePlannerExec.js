// electron/modules/transfer/services/remotePlannerExec.js
//
// 传输规划 / 目录创建 / .part 清理的 EXEC 回退辅助（纯逻辑，依赖注入 executeCommand）。
// SFTP 仍是首选路径；只有 SFTP 不可用（建链失败、超时、通道异常）时才走这里。
//
// 远端依赖：POSIX sh（[ -d/-f/-e ]、wc、mkdir、rm）；BioSlurm 远端为 Linux。

import { quoteShellArg } from '../../../services/ssh/connection/execTransfer.js';

/**
 * SFTP 可用性闸门：一次 ensureSftp 失败后，在冷却期内直接返回 null，
 * 避免规划/建目录时对每个文件都重复等待 SFTP 超时。
 *
 * @param {object} params
 * @param {() => Promise<object>} params.ensureSftp
 * @param {number} [params.failureCooldownMs=30000]
 * @param {{warn?: Function}} [params.log]
 * @param {() => number} [params.now]
 */
export function createSftpGate({
    ensureSftp,
    failureCooldownMs = 30 * 1000,
    log = console,
    now = () => Date.now(),
} = {}) {
    if (typeof ensureSftp !== 'function') throw new Error('createSftpGate 需要 ensureSftp');
    let unavailableUntil = 0;
    let lastError = null;
    return {
        async getSftp() {
            if (now() < unavailableUntil) return null;
            try {
                return await ensureSftp();
            } catch (e) {
                lastError = e;
                unavailableUntil = now() + failureCooldownMs;
                try {
                    log.warn?.(
                        `⚠️ [transfer] SFTP 不可用（${e?.message || e}），${Math.round(failureCooldownMs / 1000)}s 内的规划/目录操作改用 EXEC 回退`
                    );
                } catch (_) { /* ignore */ }
                return null;
            }
        },
        markUnavailable(error) {
            if (error) lastError = error;
            unavailableUntil = now() + failureCooldownMs;
        },
        isCoolingDown() {
            return now() < unavailableUntil;
        },
        reset() {
            unavailableUntil = 0;
            lastError = null;
        },
        get lastError() {
            return lastError;
        },
    };
}

// ============================================================
// 远端路径探测（目录 / 文件 / 其他 / 不存在）
// ============================================================
export function buildProbeEntryCommand(remotePath) {
    const q = quoteShellArg(remotePath);
    return (
        `if [ -d ${q} ]; then echo BIOSLURM_DIR; ` +
        `elif [ -f ${q} ]; then printf 'BIOSLURM_FILE '; wc -c < ${q}; ` +
        `elif [ -e ${q} ]; then echo BIOSLURM_OTHER; ` +
        `else echo BIOSLURM_MISSING; fi`
    );
}

export function parseProbeEntryOutput(stdout) {
    const lines = String(stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (line === 'BIOSLURM_DIR') {
            return { exists: true, isDirectory: true, isFile: false, size: 0, marker: 'DIR' };
        }
        if (line === 'BIOSLURM_OTHER') {
            return { exists: true, isDirectory: false, isFile: false, size: 0, marker: 'OTHER' };
        }
        if (line === 'BIOSLURM_MISSING') {
            return { exists: false, isDirectory: false, isFile: false, size: 0, marker: 'MISSING' };
        }
        if (line.startsWith('BIOSLURM_FILE')) {
            const m = line.match(/BIOSLURM_FILE\s+(\d+)/);
            return {
                exists: true,
                isDirectory: false,
                isFile: true,
                size: m ? parseInt(m[1], 10) || 0 : 0,
                marker: 'FILE',
            };
        }
    }
    return { exists: false, isDirectory: false, isFile: false, size: 0, marker: 'NONE' };
}

export async function probeRemoteEntryViaExec(remotePath, { executeCommand, timeoutMs = 30000 } = {}) {
    if (typeof executeCommand !== 'function') {
        throw new Error('probeRemoteEntryViaExec 需要 executeCommand');
    }
    const result = await executeCommand(buildProbeEntryCommand(remotePath), {
        background: false,
        timeout: timeoutMs,
    });
    if (!result || !result.success) {
        throw new Error(result?.error || 'EXEC 探测远端路径失败');
    }
    const stdout = String(result.stdout || '');
    if (!/BIOSLURM_(DIR|FILE|OTHER|MISSING)/.test(stdout)) {
        throw new Error(
            (result.stderr || '').trim() || `EXEC 探测远端路径失败 (code ${result.code})`
        );
    }
    return parseProbeEntryOutput(stdout);
}

// ============================================================
// 递归建目录 / 删除远端 .part（EXEC）
// ============================================================
export async function mkdirRemoteRecursiveViaExec(remoteDir, { executeCommand, timeoutMs = 120000 } = {}) {
    if (typeof executeCommand !== 'function') {
        throw new Error('mkdirRemoteRecursiveViaExec 需要 executeCommand');
    }
    const result = await executeCommand(`mkdir -p -- ${quoteShellArg(remoteDir)}`, {
        background: false,
        timeout: timeoutMs,
    });
    if (!result || !result.success) {
        throw new Error(result?.error || '创建远端目录失败');
    }
    if (result.code !== 0) {
        throw new Error(
            (result.stderr || '').trim() || `创建远端目录失败 (code ${result.code})`
        );
    }
    return true;
}

export async function removeRemoteFilesViaExec(paths, { executeCommand, timeoutMs = 120000 } = {}) {
    if (typeof executeCommand !== 'function') {
        throw new Error('removeRemoteFilesViaExec 需要 executeCommand');
    }
    const list = (paths || []).filter((p) => typeof p === 'string' && p.length > 0);
    if (list.length === 0) return { removed: 0 };
    // 分批，避免单条命令过长
    const batchSize = 50;
    for (let i = 0; i < list.length; i += batchSize) {
        const batch = list.slice(i, i + batchSize);
        const cmd = `rm -f -- ${batch.map(quoteShellArg).join(' ')}`;
        const result = await executeCommand(cmd, { background: false, timeout: timeoutMs });
        if (!result || !result.success) {
            throw new Error(result?.error || '清理远端临时文件失败');
        }
        if (result.code !== 0) {
            throw new Error(
                (result.stderr || '').trim() || `清理远端临时文件失败 (code ${result.code})`
            );
        }
    }
    return { removed: list.length };
}
